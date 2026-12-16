/* The App Expert's settings in the browser: this person's choices and the models
   the organisation's admins added, both kept in the studio's records on Batten
   (expert_preference, expert_model). The choices ride with each message, in the
   turn's context (`expert`, read by server/agent/settings.ts). How the server
   calls a model (its address and key) is set up through the studio's server,
   which keeps it in the host's secret store; the records never hold a key. */
import { useSyncExternalStore } from "react";
import { change, snapshot } from "../batten";
import type { Me } from "../session";

export type Working = "plan-first" | "build-now" | "interview";
export type Thoroughness = "quick" | "thorough";
export type Preferences = { working: Working; thoroughness: Thoroughness; keepGoing: boolean; model: string | null };
export type Provider = "anthropic" | "openai" | "databricks" | "openai-compatible" | "ollama";
export type ExpertModel = { id: string; label: string; provider: Provider; model: string; base_url?: string | null };
export type ModelStatus = { ready: boolean; keySet: boolean; provider: Provider | null };

/* The same defaults as the server's: a plan first, built thoroughly, and all the way. */
export const DEFAULT_PREFERENCES: Preferences = { working: "plan-first", thoroughness: "thorough", keepGoing: true, model: null };

type State = { loaded: boolean; problem: string | null; row: string | null; preferences: Preferences; models: ExpertModel[] };
let state: State = { loaded: false, problem: null, row: null, preferences: DEFAULT_PREFERENCES, models: [] };
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

export const useExpertSettings = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);

/* The models as last read (for a refresh that must ask about the current ones). */
export const currentModels = () => state.models;

/* What each message carries: this person's choices. */
export const expertContext = (): Preferences => state.preferences;

const rowOf = (r: Record<string, any>): Preferences => ({
  working: r.working ?? DEFAULT_PREFERENCES.working,
  thoroughness: r.thoroughness ?? DEFAULT_PREFERENCES.thoroughness,
  keepGoing: typeof r.keep_going === "boolean" ? r.keep_going : DEFAULT_PREFERENCES.keepGoing,
  model: r.model || null,
});

export async function loadExpertSettings(me: Me): Promise<void> {
  try {
    const records = await snapshot(me);
    const mine = (records.expert_preference ?? [])[0] ?? null;
    const models = (records.expert_model ?? []) as ExpertModel[];
    const preferences = mine ? rowOf(mine) : DEFAULT_PREFERENCES;
    // A model since removed is no longer theirs: the studio's own is used.
    if (preferences.model && !models.some((m) => m.id === preferences.model)) preferences.model = null;
    set({ loaded: true, problem: null, row: mine ? String(mine.id) : null, preferences, models });
  } catch (e: any) {
    set({ loaded: true, problem: e?.message ?? String(e) });
  }
}

/* Shown at once, and put back if the records refuse it. */
export async function savePreferences(me: Me, next: Preferences): Promise<void> {
  const before = state.preferences;
  set({ preferences: next });
  const inputs = { working: next.working, thoroughness: next.thoroughness, keep_going: next.keepGoing, model: next.model ?? "" };
  try {
    if (state.row) await change(me, "change-expert-preference", { target: state.row, ...inputs });
    else {
      const id = crypto.randomUUID();
      await change(me, "set-expert-preference", { id, ...inputs });
      set({ row: id });
    }
  } catch (e) {
    set({ preferences: before });
    throw e;
  }
}

/* ---------- the models (the organisation's admins) ---------- */

async function server(method: string, path: string, body?: unknown) {
  const res = await fetch(path, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message ?? `The studio answered ${res.status}`);
  return data;
}

/* Which models this studio can call (never a key), and the studio's own. */
export const modelStatus = (ids: string[]): Promise<{ studio: { label: string; available: boolean; problem: string | null }; models: Record<string, ModelStatus> }> =>
  server("GET", `/api/expert/models?ids=${encodeURIComponent(ids.join(","))}`);

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "model";

/* Add a model: how the server calls it first (it checks the address and keeps the
   key), then the records' entry people choose from. */
export async function addModel(me: Me, input: { label: string; provider: Provider; model: string; baseUrl?: string; key?: string }): Promise<string> {
  const id = `${slug(input.label)}-${crypto.randomUUID().slice(0, 6)}`;
  await server("PUT", `/api/expert/models/${id}`, { provider: input.provider, model: input.model, baseUrl: input.baseUrl ?? null, key: input.key ?? "" });
  try {
    await change(me, "add-expert-model", { id, label: input.label, provider: input.provider, model: input.model, ...(input.baseUrl ? { base_url: input.baseUrl } : {}) });
  } catch (e) {
    await server("DELETE", `/api/expert/models/${id}`).catch(() => {});
    throw e;
  }
  await loadExpertSettings(me);
  return id;
}

/* A new key for a model (the address and model as they are). */
export const saveModelKey = (m: ExpertModel, key: string) =>
  server("PUT", `/api/expert/models/${m.id}`, { provider: m.provider, model: m.model, baseUrl: m.base_url ?? null, key });

export async function removeModel(me: Me, id: string): Promise<void> {
  await change(me, "remove-expert-model", { target: id });
  await server("DELETE", `/api/expert/models/${id}`);
  await loadExpertSettings(me);
}

export const checkModel = (id: string): Promise<{ ok: boolean; problem: string | null }> => server("POST", `/api/expert/models/${id}/check`);
