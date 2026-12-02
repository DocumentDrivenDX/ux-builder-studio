/* The App Expert's model is called as the signed-in person (ADR-002): their
   token goes to the serving endpoint, and with no token nothing is sent. */
process.env.DATABRICKS_HOST = "https://workspace.example";
import test from "node:test";
import assert from "node:assert/strict";
import { generateText } from "ai";
import { pickModel } from "../server/agent/model.ts";

const reply = () => new Response(JSON.stringify({
  id: "x", object: "chat.completion", created: 0, model: "m",
  choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
  usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
}), { status: 200, headers: { "content-type": "application/json" } });

async function withFetch<T>(fn: (calls: Array<{ url: string; auth: string | null }>) => Promise<T>) {
  const real = globalThis.fetch;
  const calls: Array<{ url: string; auth: string | null }> = [];
  globalThis.fetch = (async (input: any, init: any = {}) => {
    calls.push({ url: String(input), auth: new Headers(init.headers).get("authorization") });
    return reply();
  }) as typeof fetch;
  try { return await fn(calls); } finally { globalThis.fetch = real; }
}

test("each turn's model calls the endpoint with that person's token", async () => {
  process.env.STUDIO_MODEL = "databricks:databricks-claude-opus-5-5";
  const picked = pickModel();
  assert.ok(picked.modelFor, "a databricks model is chosen per turn");
  await withFetch(async (calls) => {
    await generateText({ model: picked.modelFor!({ userToken: "token-ada" }), prompt: "hi" });
    await generateText({ model: picked.modelFor!({ userToken: "token-grace" }), prompt: "hi" });
    assert.deepEqual(calls.map((c) => c.auth), ["Bearer token-ada", "Bearer token-grace"]);
    assert.match(calls[0].url, /^https:\/\/workspace\.example\/serving-endpoints\//);
  });
});

test("with no person's token nothing is sent, and no service principal steps in", async () => {
  process.env.STUDIO_MODEL = "databricks:databricks-claude-opus-5-5";
  const picked = pickModel();
  await withFetch(async (calls) => {
    await assert.rejects(generateText({ model: picked.modelFor!({}), prompt: "hi", maxRetries: 0 }), /no sign-in token/);
    await assert.rejects(generateText({ model: picked.model, prompt: "hi", maxRetries: 0 }), /no sign-in token/);
    assert.equal(calls.length, 0);
  });
});
