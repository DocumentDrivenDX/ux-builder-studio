/* A reply cut off by a restart: the conversation keeps which turn is running,
   says so when a restart stops it (cleanly, or at the next start), and a tab
   waiting on a turn the server no longer runs stops waiting and says why. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "studio-cut-off-"));
process.env.STUDIO_DATA_DIR = dir;
const { conversations, CUT_OFF_NOTE } = await import("../server/agent/conversations.ts");
const { judgeTurn } = await import("../src/agent/turn-watch.ts");

const reply = [{ role: "assistant", content: "Done." }] as any;

test("a turn is running from the person's message until its messages are kept", () => {
  conversations.create("a", "pat@example.com");
  conversations.appendUser("a", "t1", "Build it", null);
  assert.deepEqual(conversations.turnState("a"), { turn: "t1", cutOff: null });
  conversations.persist("a", "t1", reply);
  assert.deepEqual(conversations.turnState("a"), { turn: null, cutOff: null });
  // A turn that ends with nothing kept (it failed, or the worker never took it) is no longer running.
  conversations.appendUser("a", "t2", "Again", null);
  conversations.turnEnded("a", "t2");
  assert.equal(conversations.turnState("a").turn, null);
  assert.equal(conversations.cutOffAll(), 0, "nothing was running, so nothing was cut off");
});

test("a turn stopped by a restart keeps what it did, then the note", () => {
  conversations.create("b", "pat@example.com");
  conversations.appendUser("b", "t1", "Build it", null);
  conversations.persist("b", "t1", [
    { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "ui_act", arguments: "{}" } }] },
    { role: "tool", content: "{\"ok\":true}", tool_call_id: "c1", name: "ui_act" },
  ] as any, { cutOff: true });
  const m = conversations.get("b").messages;
  assert.deepEqual(m.map((x: any) => x.role), ["user", "assistant", "tool", "assistant"]);
  assert.equal((m.at(-1) as any).content, CUT_OFF_NOTE);
  assert.deepEqual(conversations.turnState("b"), { turn: null, cutOff: "t1" });
  // The model is given the note as its own words, so "continue" picks up from it.
  assert.equal((conversations.historyFor("b", "t2").at(-1) as any).content, CUT_OFF_NOTE);
  // A new reply moves on: the cut-off is no longer the latest.
  conversations.appendUser("b", "t2", "continue", null);
  conversations.persist("b", "t2", reply);
  assert.deepEqual(conversations.turnState("b"), { turn: null, cutOff: null });
});

test("at start-up, a turn still running when the studio stopped is cut off, once", () => {
  conversations.create("c", "pat@example.com");
  conversations.appendUser("c", "t1", "Build it", null);
  // A conversation from before turns were kept, ending on the person's message.
  mkdirSync(join(dir, "conversations"), { recursive: true });
  const at = new Date().toISOString();
  writeFileSync(join(dir, "conversations", "old.json"), JSON.stringify({
    conversationId: "old", title: null, createdAt: at, updatedAt: at, lastActiveAt: at, archivedAt: null, scope: null, owner: "sam@example.com",
    entries: [{ turnId: "t9", at, msg: { role: "user", content: "To answer your questions…" } }],
  }));
  // One from before, answered: left alone.
  writeFileSync(join(dir, "conversations", "old-done.json"), JSON.stringify({
    conversationId: "old-done", title: null, createdAt: at, updatedAt: at, lastActiveAt: at, archivedAt: null, scope: null, owner: "sam@example.com",
    entries: [{ turnId: "t8", at, msg: { role: "user", content: "Hi" } }, { turnId: "t8", at, msg: { role: "assistant", content: "Hello" } }],
  }));
  assert.equal(conversations.cutOffAll(), 2);
  assert.deepEqual(conversations.turnState("c"), { turn: null, cutOff: "t1" });
  assert.deepEqual(conversations.turnState("old"), { turn: null, cutOff: "t9" });
  assert.deepEqual(conversations.turnState("old-done"), { turn: null, cutOff: null });
  assert.equal((conversations.get("old").messages.at(-1) as any).content, CUT_OFF_NOTE);
  assert.equal(conversations.cutOffAll(), 0, "a second start adds nothing");
});

test("a waiting tab stops waiting on a turn the server no longer runs", () => {
  const running = { running: "t1", cutOff: null };
  const gone = { running: null, cutOff: null };
  // Still running: nothing to do.
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: true, check: running, misses: 1, reconnected: false }), { stop: false, notice: null, misses: 0 });
  // Cut off by a restart: stop at once, and say so (also when the tab already stopped waiting).
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: true, check: { running: null, cutOff: "t1" }, misses: 0, reconnected: false }), { stop: true, notice: { kind: "cut-off", turnId: "t1" }, misses: 0 });
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: false, check: { running: null, cutOff: "t1" }, misses: 0, reconnected: true }), { stop: false, notice: { kind: "cut-off", turnId: "t1" }, misses: 0 });
  // Gone without a note: its end may still be on the way, so a second answer decides; a reconnect decides at once.
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: true, check: gone, misses: 0, reconnected: false }), { stop: false, notice: null, misses: 1 });
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: true, check: gone, misses: 1, reconnected: false }), { stop: true, notice: { kind: "ended-unheard", turnId: "t1" }, misses: 0 });
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: true, check: gone, misses: 0, reconnected: true }), { stop: true, notice: { kind: "ended-unheard", turnId: "t1" }, misses: 0 });
  // Not waiting, or no turn of its own: nothing to do.
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: false, check: gone, misses: 0, reconnected: true }), { stop: false, notice: null, misses: 0 });
  assert.deepEqual(judgeTurn({ myTurn: null, busy: true, check: gone, misses: 5, reconnected: true }), { stop: false, notice: null, misses: 0 });
  // A newer turn of the same conversation runs (sent from another tab): this tab's turn is over.
  assert.deepEqual(judgeTurn({ myTurn: "t1", busy: true, check: { running: "t2", cutOff: null }, misses: 1, reconnected: false }), { stop: true, notice: { kind: "ended-unheard", turnId: "t1" }, misses: 0 });
});
