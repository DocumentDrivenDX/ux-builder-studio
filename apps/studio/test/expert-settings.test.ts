/* The App Expert's settings: a person's choices as their turn carries them, what
   the App Expert is told, and the models admins set up (kept in the secret store). */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "uxbs-expert-"));
const { resetSecretStore, secretStore } = await import("../server/host.ts");
resetSecretStore();
const { DEFAULT_PREFERENCES, EXPERT_SECRETS, instructions, KEEP_GOING_ROUNDS, MAX_ROUNDS, modelSettings, modelStatus, preferencesOf, roundsFor, saveModel, forgetModel, SettingsError } = await import("../server/agent/settings.ts");

test("a turn's choices are read from its context, each checked, else the defaults", () => {
  assert.deepEqual(preferencesOf(null), DEFAULT_PREFERENCES);
  assert.deepEqual(preferencesOf({ expert: { working: "build-now", thoroughness: "quick", keepGoing: false, model: "m1" } }), { working: "build-now", thoroughness: "quick", keepGoing: false, model: "m1" });
  assert.deepEqual(preferencesOf({ expert: { working: "go wild", thoroughness: 3, keepGoing: "yes", model: "../../etc" } }), DEFAULT_PREFERENCES);
  assert.equal(roundsFor(DEFAULT_PREFERENCES), KEEP_GOING_ROUNDS, "it keeps going until done unless asked not to");
  assert.equal(roundsFor({ ...DEFAULT_PREFERENCES, keepGoing: false }), MAX_ROUNDS);
});

test("the App Expert is told how this person asked it to work", () => {
  assert.doesNotMatch(instructions(DEFAULT_PREFERENCES), /straight away|interviewed|quick/);
  assert.match(instructions({ ...DEFAULT_PREFERENCES, working: "build-now" }), /build straight away/);
  assert.match(instructions({ ...DEFAULT_PREFERENCES, working: "interview" }), /one question at a time/);
  assert.match(instructions({ ...DEFAULT_PREFERENCES, thoroughness: "quick" }), /smallest app/);
  assert.match(instructions({ ...DEFAULT_PREFERENCES, keepGoing: false }), new RegExp(`stop after ${MAX_ROUNDS} rounds`));
});

test("a model's address and key are kept in the secret store; a key left out is kept", async () => {
  await assert.rejects(saveModel("m1", { provider: "openai-compatible", model: "qwen" }), (e: any) => e instanceof SettingsError && e.code === "ADDRESS_NEEDED");
  await assert.rejects(saveModel("../x", { provider: "anthropic", model: "claude-opus-5-5" }), (e: any) => e.code === "BAD_ID");
  await assert.rejects(saveModel("m1", { provider: "databricks", model: "x", key: "k" }), (e: any) => e.code === "NO_KEY");
  assert.deepEqual(await saveModel("m1", { provider: "openai-compatible", model: "qwen", baseUrl: "https://llm.example/v1", key: "sk-1" }), { keySet: true });
  assert.deepEqual(await saveModel("m1", { provider: "openai-compatible", model: "qwen-2", baseUrl: "https://llm.example/v1" }), { keySet: true }, "the same service keeps its key");
  assert.deepEqual(await modelSettings("m1"), { provider: "openai-compatible", model: "qwen-2", baseUrl: "https://llm.example/v1", key: "sk-1" });
  assert.deepEqual(await saveModel("m1", { provider: "openai-compatible", model: "qwen-2", baseUrl: "https://other.example/v1" }), { keySet: false }, "a new address never gets the old key");
  assert.ok(await secretStore().has(EXPERT_SECRETS, "model-m1"));
  const status = await modelStatus(["m1", "nope"]);
  assert.deepEqual(status.m1, { ready: true, keySet: false, provider: "openai-compatible" });
  assert.deepEqual(status.nope, { ready: false, keySet: false, provider: null });
  assert.ok(!JSON.stringify(status).includes("sk-"), "never a key");
  await forgetModel("m1");
  assert.equal(await modelSettings("m1"), null);
});
