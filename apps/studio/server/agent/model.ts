/* The agent's model, provider-neutral: any `ai` SDK model. Chosen by
   STUDIO_MODEL ("anthropic:<model>", "openai:<model>", "ollama:<model>",
   "databricks:<serving endpoint>", "scripted"), defaulting to Anthropic when
   ANTHROPIC_API_KEY is set, then OpenAI when OPENAI_API_KEY is set, else the
   scripted model (a fixed, recorded-style builder used for tests and keyless
   demos; it is not an LLM).

   databricks: a model serving endpoint in the workspace (for example
   databricks-claude-opus-5-5), through its OpenAI-compatible API, called as
   the signed-in person, with their own token (ADR-002): the workspace's
   permissions and inference logging then apply to that person. There is no
   fallback to the studio's service principal. No provider key leaves the
   workspace. */

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { PROMPT_CACHE_BREAKPOINTS } from "@ouispec/agent-worker";
import { scriptedModel } from "./scripted.js";
import { needHost } from "../databricks.js";

/* A serving endpoint called with one person's token. With no token the call is
   refused here, in plain words, rather than made as anyone else. */
export function databricksModel(endpoint: string, token: string | null | undefined) {
  const withToken: typeof fetch = async (input, init = {}) => {
    if (!token) throw new Error("The AI model is called as the signed-in person, and this request has no sign-in token. Sign in again.");
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  };
  return createOpenAI({ baseURL: `${needHost()}/serving-endpoints`, apiKey: "databricks", fetch: withToken }).chat(endpoint);
}

/* How to call one model: its provider, the provider's model id (or a Databricks
   serving endpoint), and for some an address and a key. A model with no key of
   its own uses the studio's (ANTHROPIC_API_KEY, OPENAI_API_KEY). */
export const PROVIDERS = ["anthropic", "openai", "databricks", "openai-compatible", "ollama"] as const;
export type Provider = (typeof PROVIDERS)[number];
export type ModelSettings = { provider: Provider; model: string; baseUrl?: string | null; key?: string | null };

/* The model a turn calls; a Databricks one as the signed-in person (userToken). */
export function modelOf(s: ModelSettings, userToken?: string | null): any {
  switch (s.provider) {
    case "anthropic": return createAnthropic({ apiKey: s.key || process.env.ANTHROPIC_API_KEY })(s.model);
    case "openai": return createOpenAI({ apiKey: s.key || process.env.OPENAI_API_KEY }).chat(s.model);
    case "databricks": return databricksModel(s.model, userToken);
    case "openai-compatible": return createOpenAI({ baseURL: s.baseUrl ?? undefined, apiKey: s.key || "none" }).chat(s.model);
    case "ollama": return createOpenAI({ baseURL: s.baseUrl || process.env.OLLAMA_URL || "http://localhost:11434/v1", apiKey: "ollama" }).chat(s.model);
  }
}

/* What every turn is called with, whichever model it uses: none of these models
   takes forced tool choice or (Claude) sampling parameters, and Claude's prompt
   cache is marked (other providers ignore the mark). */
export const TURN_EXTRAS = { promptCacheBreakpoint: PROMPT_CACHE_BREAKPOINTS.anthropic, forcedToolChoice: false, temperature: null, maxTokens: 32000 };

export function pickModel(): { model: any; modelFor?: (turn: { userToken?: string }) => any; settings: ModelSettings | null; label: string } {
  const choice =
    process.env.STUDIO_MODEL ??
    (process.env.ANTHROPIC_API_KEY ? "anthropic:claude-opus-5-5" : process.env.OPENAI_API_KEY ? "openai:gpt-4.1" : "scripted");
  const [provider, ...rest] = choice.split(":");
  const id = rest.join(":");
  const fallback: Record<string, string> = { anthropic: "claude-opus-5-5", openai: "gpt-4.1", databricks: "databricks-claude-opus-5-5" };
  if (!(PROVIDERS as readonly string[]).includes(provider) || provider === "openai-compatible") return { model: scriptedModel(), settings: null, label: "scripted" };
  const settings: ModelSettings = { provider: provider as Provider, model: id || fallback[provider] || "" };
  const label = `${provider}:${settings.model}`;
  // A Databricks endpoint is called as the person whose turn it is (ADR-002).
  if (provider === "databricks") return { model: modelOf(settings, null), modelFor: ({ userToken }) => modelOf(settings, userToken), settings, label };
  return { model: modelOf(settings), settings, label };
}

export function describeModel(label: string) {
  if (label === "scripted") return "Scripted builder (no API key set): a fixed sequence that builds the time tracker, for tests and demos. Set ANTHROPIC_API_KEY or OPENAI_API_KEY in apps/studio/.env for a real model.";
  return `Model: ${label}`;
}
