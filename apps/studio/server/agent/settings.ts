/* The App Expert's settings.

   Models: the organisation's admins add the models the App Expert may use. What
   people choose from (a name, the provider, the model) is in the studio's
   records (expert_model, deploy/studio-records.mjs). How this server calls each
   one (provider, model, address and API key) is kept in the host's secret store,
   under the studio's own name, and only this server reads it: the records never
   hold a key, and on Databricks this server can't read the records yet (SD-023),
   so it never takes a model's address from anywhere a person could change.

   Choices: each person's (expert_preference in the records) ride with each of
   their messages, in the turn's context (`expert`). They are that person's own
   word about their own turns, so they are read, checked and used as they come;
   a model is only ever one an admin set up here. */

import { secretStore } from "../host.js";
import { PROVIDERS, type ModelSettings, type Provider } from "./model.js";

export const EXPERT_SECRETS = "studio.expert";
const secretOf = (id: string) => `model-${id}`;
const ID = /^[A-Za-z0-9._-]{1,64}$/;

/* ---------- a person's choices ---------- */

export const WORKING = ["plan-first", "build-now", "interview"] as const;
export const THOROUGHNESS = ["quick", "thorough"] as const;
export type Preferences = { working: (typeof WORKING)[number]; thoroughness: (typeof THOROUGHNESS)[number]; keepGoing: boolean; model: string | null };

/* What someone who has chosen nothing gets: a plan first, built thoroughly, and
   built all the way (the App Expert builds as much as it can at once). */
export const DEFAULT_PREFERENCES: Preferences = { working: "plan-first", thoroughness: "thorough", keepGoing: true, model: null };

const oneOf = <T extends string>(values: readonly T[], v: unknown, d: T): T => (values as readonly unknown[]).includes(v) ? (v as T) : d;

/* The choices a turn's context carries, each one checked; anything else is the default. */
export function preferencesOf(context: unknown): Preferences {
  const raw = context && typeof context === "object" ? (context as any).expert : null;
  if (!raw || typeof raw !== "object") return DEFAULT_PREFERENCES;
  return {
    working: oneOf(WORKING, raw.working, DEFAULT_PREFERENCES.working),
    thoroughness: oneOf(THOROUGHNESS, raw.thoroughness, DEFAULT_PREFERENCES.thoroughness),
    keepGoing: typeof raw.keepGoing === "boolean" ? raw.keepGoing : DEFAULT_PREFERENCES.keepGoing,
    model: typeof raw.model === "string" && ID.test(raw.model) ? raw.model : null,
  };
}

/* What the App Expert is told about working with this person, after its own instructions. */
export function instructions(p: Preferences): string {
  const working = {
    "plan-first": "",
    "build-now": "They asked you to build straight away: don't propose a plan or wait for a go-ahead before building, even for a new app. Say in two or three lines what you are about to build and what you assumed, then build it; ask only what you truly can't build without, and keep building the rest meanwhile.",
    interview: "They asked to be interviewed first: before you plan a new app or a big change, ask them about it, one question at a time with present_options (who uses it, what each person must get done, what they track, what happens when, what must never go wrong), five questions at most, each with the answer you'd recommend first. Then propose the plan as usual.",
  }[p.working];
  const thoroughness = {
    thorough: "",
    quick: "They asked for quick: build the smallest app that does the job (the main records, screens and actions for each role), try the main journey once with read-preview, and write a check for the rules that matter most. Leave the extras (more checks, sample data beyond a few rows, every role's journey) for when they ask, and say in one line what you left out.",
  }[p.thoroughness];
  const going = p.keepGoing
    ? `Keep going until it's done: a turn may take up to ${KEEP_GOING_ROUNDS} rounds, so once they say build it, build the whole plan and check it in this turn without stopping, unless you reach something only they can decide.`
    : `They asked you to stop after ${MAX_ROUNDS} rounds of a turn and say where you are, so they can look before you go on.`;
  const lines = [working, thoroughness, going].filter(Boolean);
  return `# Working with this person\n${lines.join("\n")}`;
}

/* A turn's rounds: the usual, or many more for someone who asked it to keep going. */
export const MAX_ROUNDS = 24;
export const KEEP_GOING_ROUNDS = 96;
export const roundsFor = (p: Preferences) => (p.keepGoing ? KEEP_GOING_ROUNDS : MAX_ROUNDS);

/* ---------- the models admins set up ---------- */

export class SettingsError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

type Stored = { provider: Provider; model: string; baseUrl: string | null; key: string | null };

function storedOf(raw: string | null): Stored | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    return (PROVIDERS as readonly string[]).includes(s?.provider) && typeof s?.model === "string" ? { provider: s.provider, model: s.model, baseUrl: s.baseUrl ?? null, key: s.key ?? null } : null;
  } catch {
    return null;
  }
}

const needsAddress = (p: Provider) => p === "openai-compatible" || p === "ollama";

/* How this server calls a model an admin set up; null when there is none by that id. */
export async function modelSettings(id: string): Promise<ModelSettings | null> {
  if (!ID.test(id)) return null;
  const s = storedOf(await secretStore().get(EXPERT_SECRETS, secretOf(id)));
  return s && { provider: s.provider, model: s.model, baseUrl: s.baseUrl, key: s.key };
}

/* Set up (or set up again) how a model is called. A key left out keeps the one
   saved before, when the provider and address are the same; an empty key removes it. */
export async function saveModel(id: string, input: { provider?: unknown; model?: unknown; baseUrl?: unknown; key?: unknown }): Promise<{ keySet: boolean }> {
  if (!ID.test(id)) throw new SettingsError(400, "BAD_ID", "A model's id is letters, digits, dots, dashes and underscores");
  const provider = input.provider as Provider;
  if (!(PROVIDERS as readonly string[]).includes(provider)) throw new SettingsError(400, "BAD_PROVIDER", `The provider is one of ${PROVIDERS.join(", ")}`);
  const model = typeof input.model === "string" ? input.model.trim() : "";
  if (!model) throw new SettingsError(400, "MODEL_NEEDED", "Say which model (the provider's model id, or the serving endpoint)");
  const baseUrl = typeof input.baseUrl === "string" && input.baseUrl.trim() ? input.baseUrl.trim() : null;
  if (needsAddress(provider) && !baseUrl) throw new SettingsError(400, "ADDRESS_NEEDED", "An OpenAI-compatible service or Ollama needs its address");
  if (baseUrl && !/^https?:\/\/[^\s]+$/.test(baseUrl)) throw new SettingsError(400, "BAD_ADDRESS", "The address is a web address (https://…)");
  if (provider === "databricks" && typeof input.key === "string" && input.key) throw new SettingsError(400, "NO_KEY", "A Databricks serving endpoint is called as the person using it, with no key of its own");
  const before = storedOf(await secretStore().get(EXPERT_SECRETS, secretOf(id)));
  const sameService = before && before.provider === provider && before.baseUrl === baseUrl;
  const key = typeof input.key === "string" ? input.key.trim() || null : sameService ? before.key : null;
  const stored: Stored = { provider, model, baseUrl, key: provider === "databricks" ? null : key };
  await secretStore().put(EXPERT_SECRETS, secretOf(id), JSON.stringify(stored));
  return { keySet: !!stored.key };
}

export const forgetModel = (id: string) => (ID.test(id) ? secretStore().remove(EXPERT_SECRETS, secretOf(id)) : Promise.resolve());

/* For the settings dialog: whether this server can call each model, and whether
   it has a key of its own (never the key). */
export async function modelStatus(ids: string[]): Promise<Record<string, { ready: boolean; keySet: boolean; provider: Provider | null }>> {
  const out: Record<string, { ready: boolean; keySet: boolean; provider: Provider | null }> = {};
  for (const id of ids.filter((i) => ID.test(i)).slice(0, 50)) {
    const s = await modelSettings(id).catch(() => null);
    out[id] = { ready: !!s && keyAvailable(s), keySet: !!s?.key, provider: s?.provider ?? null };
  }
  return out;
}

/* Whether a model has what it needs to be called: its own key, or the studio's for its provider. */
export function keyAvailable(s: ModelSettings) {
  if (s.provider === "anthropic") return !!(s.key || process.env.ANTHROPIC_API_KEY);
  if (s.provider === "openai") return !!(s.key || process.env.OPENAI_API_KEY);
  return true;
}
