/* The lasting record of each App Expert reply: who, where, how it ended, and
   each tool call (never what anyone wrote, nor a tool's input or result);
   replies a crash cut off; 30 days kept. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "studio-turn-log-"));
process.env.STUDIO_DATA_DIR = dir;
const { createTurnLog } = await import("../server/agent/turn-log.ts");

let clock = new Date("2026-12-21T02:00:00Z");
const log = createTurnLog(() => clock);

test("a reply is recorded when it ends: who, where, its calls, and how it ended", () => {
  log.start("t1", { conversationId: "c1", person: "pat@example.com", app: "app.pulsereach", model: "databricks:claude" });
  log.observe("agent:tool_call_started", { turnId: "t1", toolUseId: "a", name: "catalog_create_app", input: { name: "secret plans" } });
  clock = new Date("2026-12-21T02:00:02Z");
  log.observe("agent:tool_call_complete", { turnId: "t1", toolUseId: "a", name: "catalog_create_app", success: true, durationMs: 1800, result: { appId: "app.pulsereach" } });
  log.observe("agent:tool_call_started", { turnId: "t1", toolUseId: "b", name: "app_apply_operations" });
  log.observe("agent:tool_call_complete", { turnId: "t1", toolUseId: "b", name: "app_apply_operations", success: true, durationMs: 900, result: { ok: false, error: "The change would make the app invalid (2 problems); nothing was saved" } });
  log.observe("agent:token", { turnId: "t1", text: "words nobody should find in the record" });
  clock = new Date("2026-12-21T02:15:00Z");
  log.end({ status: "completed", turnId: "t1", rounds: 24 });
  const [r] = log.read();
  assert.equal(r.turnId, "t1");
  assert.equal(r.person, "pat@example.com");
  assert.equal(r.app, "app.pulsereach");
  assert.equal(r.end, "completed");
  assert.equal(r.rounds, 24);
  assert.equal(r.ms, 15 * 60_000);
  assert.deepEqual(r.tools, [
    { name: "catalog_create_app", ok: true, ms: 1800 },
    { name: "app_apply_operations", ok: false, ms: 900, error: "The change would make the app invalid (2 problems); nothing was saved" },
  ]);
  const raw = readFileSync(join(dir, "turn-log", "2026-12-21.jsonl"), "utf8");
  assert.ok(!/secret plans|words nobody|app\.pulsereach"\}/.test(raw.replace(/"app":"app\.pulsereach"/, "")), "no input, result or words are kept");
});

test("stopped, failed, stopped by a restart, and a turn the worker never took", () => {
  log.start("t2", { conversationId: "c1", person: "pat@example.com", app: null, model: null });
  log.end({ status: "stopped", turnId: "t2", rounds: 1, stopReason: "user_stop" });
  log.start("t3", { conversationId: "c1", person: "pat@example.com", app: null, model: null });
  log.end({ status: "failed", turnId: "t3", error: { category: "model", message: "The model is not available" } });
  log.start("t4", { conversationId: "c1", person: "pat@example.com", app: null, model: null });
  log.observe("agent:tool_call_started", { turnId: "t4", toolUseId: "x", name: "app_apply_operations" });
  log.end({ status: "stopped", turnId: "t4", rounds: 3, stopReason: "user_stop" }, true);
  log.start("t5", { conversationId: "c1", person: "pat@example.com", app: null, model: null });
  log.forget("t5");
  log.end({ status: "completed", turnId: "t5", rounds: 1 });
  const byId = Object.fromEntries(log.read().map((r) => [r.turnId, r]));
  assert.deepEqual([byId.t2.end, byId.t2.reason], ["stopped", "user_stop"]);
  assert.deepEqual([byId.t3.end, byId.t3.reason], ["failed", "The model is not available"]);
  assert.deepEqual([byId.t4.end, byId.t4.reason], ["cut-off", "the studio stopped"]);
  assert.deepEqual(byId.t4.tools, [{ name: "app_apply_operations", ok: false, ms: 0, error: "still running when it ended" }]);
  assert.equal(byId.t5, undefined, "a turn the worker never took isn't a reply");
});

test("replies a crash cut off are recorded at the next start, and old days are dropped", () => {
  mkdirSync(join(dir, "turn-log"), { recursive: true });
  writeFileSync(join(dir, "turn-log", "2026-11-01.jsonl"), "{}\n");
  writeFileSync(join(dir, "turn-log", "2026-11-30.jsonl"), "{}\n");
  clock = new Date("2026-12-22T09:00:00Z");
  log.cutOff([{ conversationId: "c9", turnId: "t9", owner: "sam@example.com", startedAt: "2026-12-22T08:50:00Z", steps: 3 }]);
  assert.ok(!existsSync(join(dir, "turn-log", "2026-11-01.jsonl")), "more than 30 days old: dropped");
  assert.ok(existsSync(join(dir, "turn-log", "2026-11-30.jsonl")), "within 30 days: kept");
  const [r] = log.read();
  assert.deepEqual([r.turnId, r.person, r.end, r.reason], ["t9", "sam@example.com", "cut-off", "the studio restarted without stopping it (3 steps kept)"]);
  assert.equal(log.read(1).length, 1, "the last day only");
  assert.equal(log.read(2).length, 5, "and the day before");
});
