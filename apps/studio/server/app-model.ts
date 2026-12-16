/* The AI model apps' AI steps (umf.connect asks) call on this host: the same
   model the App Expert uses (agent/model.ts), asked for a structured answer
   that follows the step's JSON Schema. On Databricks it is called as the
   person running the step, with their own token, never the studio's.

   This is a stopgap for Batten's batten.model (CONTRACT-024): an alias per
   step, structured output checked against the schema, and a token budget.
   The budget here is a simple per-app, per-hour count kept in memory, as
   Batten keeps one per alias and window until its stores binding lists
   `model`. Nothing about any app is here. */

import { generateText, jsonSchema, Output } from "ai";
import { pickModel } from "./agent/model.js";

type Ask = { system: string; prompt: string; schema: Record<string, unknown>; alias: string; appId: string };

let chosen: ReturnType<typeof pickModel> | null = null;
const choice = () => (chosen ??= pickModel());

/** Which model answers AI steps here, or null when there is none (only the scripted builder). */
export function appModelLabel(): string | null {
  if (process.env.STUDIO_APP_MODEL === "none") return null;
  const c = choice();
  return c.label === "scripted" ? null : c.label;
}

/* Tokens each app may spend in an hour on AI steps (STUDIO_APP_MODEL_TOKENS_PER_HOUR). */
const BUDGET = Number(process.env.STUDIO_APP_MODEL_TOKENS_PER_HOUR ?? 400_000);
const spent = new Map<string, { hour: number; tokens: number }>();
const spend = (appId: string, tokens: number) => {
  const hour = Math.floor(Date.now() / 3_600_000);
  const s = spent.get(appId);
  const now = s && s.hour === hour ? s : { hour, tokens: 0 };
  now.tokens += tokens;
  spent.set(appId, now);
  return now.tokens;
};

class BudgetError extends Error {
  code = "ASK_BUDGET";
}

/* For tests: answer every ask with this function instead of a model. */
let fake: ((ask: Ask) => Promise<unknown> | unknown) | null = null;
export const fakeAppModel = (f: typeof fake) => { fake = f; };

/** The model function connectorHandlers({mode: "live", model}) calls, as one person. */
export function appModelFor(userToken: string | null | undefined) {
  return async (ask: Ask): Promise<unknown> => {
    if (fake) return fake(ask);
    const label = appModelLabel();
    if (!label) throw Object.assign(new Error("this host has no AI model set up"), { code: "ASK_UNBOUND" });
    const estimate = Math.ceil((ask.system.length + ask.prompt.length) / 4) + 4096;
    if (spend(ask.appId, 0) + estimate > BUDGET) throw new BudgetError(`this app's AI steps have used their budget for this hour (${BUDGET} tokens)`);
    const c = choice();
    const model = c.modelFor ? c.modelFor({ userToken: userToken ?? undefined }) : c.model;
    const result: any = await generateText({
      model,
      system: ask.system,
      prompt: ask.prompt,
      output: Output.object({ schema: jsonSchema(ask.schema as any) }),
      maxOutputTokens: 4096,
      abortSignal: AbortSignal.timeout(90_000),
    } as any);
    const usage = result.usage ?? result.totalUsage ?? {};
    spend(ask.appId, Number(usage.inputTokens ?? 0) + Number(usage.outputTokens ?? 0) || estimate);
    return result.output ?? result.experimental_output;
  };
}
