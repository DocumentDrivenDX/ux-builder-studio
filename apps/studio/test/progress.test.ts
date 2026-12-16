/* The line at the foot of the App Expert's conversation: what it is doing,
   the plan step, how long so far and about how long is left. */
import test from "node:test";
import assert from "node:assert/strict";
import { clock, describeProgress, estimate, operationsPhrase, toolPhrase } from "../src/agent/progress";

const T0 = 1_000_000;

test("a running step reads as what it does; between steps it is thinking", () => {
  const ops = [{ op: "addRecord" }, { op: "addField" }, { op: "putScreen" }];
  assert.equal(operationsPhrase(ops), "Building the data model");
  assert.equal(toolPhrase("ui_act", { action: "app_apply_operations", input: { operations: [{ op: "putScreen" }, { op: "putScreen" }, { op: "addAction" }] } }), "Laying out the screens");
  assert.equal(toolPhrase("ui_act", { action: "catalog_create_app", input: {} }), "Creating the app");
  assert.equal(toolPhrase("ui_act", { action: "app_capture_brand" }), "Capturing your brand");
  assert.equal(toolPhrase("something_new", {}), "Working");
  const p = describeProgress({ busy: true, state: "working", startedAt: T0, lastEventAt: T0, now: T0 + 75_000 });
  assert.deepEqual(p, { text: "Thinking", lines: ["1:15 so far"], state: "working" });
  assert.equal(describeProgress({ busy: true, state: "working", writing: true, startedAt: T0, lastEventAt: T0, now: T0 })?.text, "Writing the reply");
});

test("building a plan: the step, the time so far and an estimate from the steps done", () => {
  const building = { step: 3, of: 8, title: "Invoice workflow", planMinutes: 12, before: 0 };
  const p = describeProgress({ busy: true, state: "working", building, startedAt: T0, lastEventAt: T0 + 170_000, now: T0 + 180_000 });
  // 3 steps in 3 minutes: about a minute each, 5 to go.
  assert.deepEqual(p?.lines, ["Step 3 of 8: Invoice workflow", "3:00 so far · about 5 min left"]);
  // Before two steps are done, the plan's own guess.
  assert.equal(estimate({ elapsed: 60, done: 1, total: 8, planMinutes: 12 }), "about 11 min left");
  assert.equal(estimate({ elapsed: 900, done: 1, total: 8, planMinutes: 12 }), "taking a little longer than estimated");
  assert.equal(estimate({ elapsed: 900, done: 8, total: 8 }), "finishing up: checking what it built");
  assert.equal(describeProgress({ busy: true, state: "working", building: { step: 0, of: 5, title: "", nextTitle: "Records and roles", before: 0 }, startedAt: T0, lastEventAt: T0, now: T0 })?.lines[0], "Starting step 1 of 5: Records and roles");
});

test("a turn that goes quiet says so, and how to stop it", () => {
  const p = describeProgress({ busy: true, state: "working", startedAt: T0, lastEventAt: T0, now: T0 + 4 * 60_000 });
  assert.match(p!.lines.at(-1)!, /^Nothing new for 4 min\. .*Stop ends the turn/);
});

test("not working: waiting for the person, a problem, done, or done without a reply", () => {
  assert.equal(describeProgress({ busy: false, state: "needs-you", offered: true, startedAt: null, lastEventAt: null, now: T0 })?.text, "Waiting for you");
  assert.deepEqual(describeProgress({ busy: false, state: "problem", problem: "The model refused the request", startedAt: null, lastEventAt: null, now: T0 }), { text: "Stopped by a problem", lines: ["The model refused the request"], state: "problem" });
  assert.deepEqual(describeProgress({ busy: false, state: "done", startedAt: null, lastEventAt: null, now: T0, last: { ms: 482_000, replied: true } }), { text: "Done in 8:02", lines: [], state: "done" });
  assert.match(describeProgress({ busy: false, state: "done", startedAt: null, lastEventAt: null, now: T0, last: { ms: null, replied: false } })!.lines[0], /finished without a reply/);
  // A conversation reopened later, whose last turn replied, needs no line.
  assert.equal(describeProgress({ busy: false, state: "idle", startedAt: null, lastEventAt: null, now: T0, last: { ms: null, replied: true } }), null);
  assert.equal(clock(3725), "1:02:05");
});
