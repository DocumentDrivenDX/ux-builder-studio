/* How much of a person's files one reply reads: a whole product's documents, through
   a long build, with the prompt cache marked so that carrying them is cheap. */
process.env.DATABRICKS_HOST = "https://workspace.example";
import test from "node:test";
import assert from "node:assert/strict";
import { generateText } from "ai";
import { AttachmentGuard, PROMPT_CACHE_BREAKPOINTS } from "@ouispec/agent-worker";
import { createReading, readTokensFor, READ_TOKENS, READ_TOKENS_SMALL, TURN_RESENT_TOKENS } from "../server/agent/reading.ts";
import { modelOf } from "../server/agent/model.ts";
import { SET_MAX_TEXT_CHARS } from "../src/attachment-types.ts";

test("a set of 168,000 characters stays with the App Expert through an 80-step build", () => {
  // Read in OUI's pages of 20,000 characters, four a step, then carried.
  const steps = (guard: AttachmentGuard) => {
    let left = 168_000, dropped = 0, refused = 0;
    for (let step = 0; step < 80; step++) {
      dropped += guard.beforeStep().length;
      for (let i = 0; i < 4 && left > 0; i++) {
        const chars = Math.min(20_000, left);
        if (guard.passes(chars / 4)) refused++;
        else guard.add({ key: `${step}.${i}`, attachmentId: "set", kind: "text", tokens: chars / 4, where: { toolCallId: "" }, leftOutLine: "" } as any);
        left -= chars;
      }
    }
    return { dropped, refused };
  };
  assert.deepEqual(steps(new AttachmentGuard({ turnTokens: TURN_RESENT_TOKENS, conversationTokens: TURN_RESENT_TOKENS })), { dropped: 0, refused: 0 });
  const before = steps(new AttachmentGuard());
  assert.ok(before.refused > 0 && before.dropped > 0, "OUI's default refused part of it and dropped the rest");
});

test("a reply reads up to its limit, then is told what to do; another reply starts afresh", () => {
  let turn = { turnId: "t1", settings: { provider: "databricks", model: "databricks-claude-opus-5-5" } as any };
  const reading = createReading((c) => (c === "conv" ? turn : null));
  assert.equal(reading.take("conv", SET_MAX_TEXT_CHARS), null, "the largest set fits in one reply");
  assert.match(reading.take("conv", 300_000)!, /at most 800,000 characters of files, and this one has 200,000 left \(a smaller limit may fit\)/);
  assert.equal(reading.take("conv", 200_000), null, "what was refused wasn't counted");
  assert.match(reading.take("conv", 20_000)!, /has 0 left\. Go on with what you have read/);
  turn = { ...turn, turnId: "t2" };
  assert.equal(reading.take("conv", 20_000), null);
  reading.end("t1");
  assert.equal(reading.take("elsewhere", 9_000_000), null, "no reply is running: nothing to count against");
});

test("a model with a small context, or one the studio doesn't know, reads less", () => {
  const read = (provider: any, model: string) => readTokensFor({ provider, model });
  for (const [p, m] of [["anthropic", "claude-opus-5-5"], ["databricks", "databricks-claude-opus-5-5"], ["databricks", "databricks-claude-sonnet-4-6"], ["anthropic", "claude-haiku-5-5"], ["openai", "gpt-4.1"]]) assert.equal(read(p, m), READ_TOKENS, m);
  for (const [p, m] of [["anthropic", "claude-haiku-4-5"], ["anthropic", "claude-opus-4-20250514"], ["databricks", "my-endpoint"], ["ollama", "llama3"], ["openai-compatible", "claude-opus-5-5"]]) assert.equal(read(p, m), READ_TOKENS_SMALL, m);
});

const reply = () => new Response(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }), { status: 200, headers: { "content-type": "application/json" } });
async function sent(model: string) {
  const real = globalThis.fetch;
  let body: any;
  globalThis.fetch = (async (_: any, init: any) => { body = JSON.parse(init.body); return reply(); }) as typeof fetch;
  const mark = { providerOptions: PROMPT_CACHE_BREAKPOINTS.anthropic } as any;
  try {
    await generateText({
      model: modelOf({ provider: "databricks", model }, "token-ada"),
      instructions: { role: "system", content: "You build apps", ...mark },
      messages: [
        { role: "user", content: [{ type: "text", text: "Read these" }, { type: "text", text: "the document" }], ...mark },
        { role: "assistant", content: [{ type: "tool-call", toolCallId: "a", toolName: "look", input: {} }, { type: "tool-call", toolCallId: "b", toolName: "look", input: {} }] },
        { role: "tool", content: [{ type: "tool-result", toolCallId: "a", toolName: "look", output: { type: "text", value: "one" } }, { type: "tool-result", toolCallId: "b", toolName: "look", output: { type: "text", value: "two" } }], ...mark },
        { role: "user", content: "A note for this step" },
      ],
    } as any);
    return body;
  } finally { globalThis.fetch = real; }
}

test("on a Databricks Claude endpoint the cache marks reach the request, on each marked message's last block", async () => {
  const cache_control = { type: "ephemeral" };
  const { messages } = await sent("databricks-claude-opus-5-5");
  assert.deepEqual(messages.map((m: any) => m.content), [
    [{ type: "text", text: "You build apps", cache_control }],
    [{ type: "text", text: "Read these" }, { type: "text", text: "the document", cache_control }],
    null,
    "one",
    [{ type: "text", text: "two", cache_control }],
    "A note for this step",
  ]);
});

test("another model's endpoint is sent no cache marks", async () => {
  assert.doesNotMatch(JSON.stringify(await sent("databricks-llama-4-maverick")), /cache/);
});
