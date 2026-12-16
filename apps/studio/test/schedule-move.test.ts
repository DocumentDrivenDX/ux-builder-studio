/* Moving and resizing events on a schedule region (umf.ux schedule move and
   step): the snapping and keyboard arithmetic of the time grid, the days a
   width shows, and a small app made here with the definition operations whose
   move placement binds the new times to its own update action and is checked
   before it renders. Also the week grid's one-day layout on narrow widths. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, indexDefinition, memoryStore, readSnapshot, rule, runAction } from "@ux-builder/app-definition";
import { describeScreen, runOffer } from "../../../packages/app-runtime/src/agent.ts";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";
import { boundParams, createRuntime, placementVisible } from "../../../packages/app-runtime/src/runtime.ts";
import {
  canResize, columnAt, daysFor, dragSpan, firstDay, inView, keySpan, minuteAt, moveSpan, moveVars, rangeLabel, resizeSpan, snapMinutes, stepOf,
} from "../../../packages/app-runtime/src/time-grid.ts";
import { gridLayout, openingDay } from "../../../packages/app-runtime/src/week-grid.ts";

const at = (iso: string) => new Date(iso);
const span = (s: string, e: string) => ({ start: at(s), end: at(e) });
const iso = (x: { start: Date; end: Date }) => [x.start.toISOString(), x.end.toISOString()];

test("a step is a whole number of minutes, 15 unless the region says", () => {
  assert.equal(stepOf(undefined), 15);
  assert.equal(stepOf(30), 30);
  assert.equal(stepOf(0), 1);
  assert.equal(stepOf(1000), 240);
  assert.equal(stepOf("5"), 15);
  assert.equal(snapMinutes(37, 15), 30);
  assert.equal(snapMinutes(38, 15), 45);
});

test("moving an event keeps its length, lands its start on the step, and stays in the hours allowed", () => {
  const e = span("2026-11-24T09:00:00Z", "2026-11-24T10:30:00Z");
  assert.deepEqual(iso(moveSpan(e, 0, 22, 15)), ["2026-11-24T09:15:00.000Z", "2026-11-24T10:45:00.000Z"]);
  assert.deepEqual(iso(moveSpan(e, 2, -50, 15)), ["2026-11-26T08:15:00.000Z", "2026-11-26T09:45:00.000Z"], "two days on, 50 minutes earlier, snapped");
  // Dragged past the hours shown (8 to 18), it stops at their edge.
  assert.deepEqual(iso(moveSpan(e, 0, 600, 15, { lo: 480, hi: 1080 })), ["2026-11-24T16:30:00.000Z", "2026-11-24T18:00:00.000Z"]);
  assert.deepEqual(iso(moveSpan(e, 0, -600, 15, { lo: 480, hi: 1080 })), ["2026-11-24T08:00:00.000Z", "2026-11-24T09:30:00.000Z"]);
  // An event off the step snaps onto it.
  assert.deepEqual(iso(moveSpan(span("2026-11-24T09:07:00Z", "2026-11-24T10:07:00Z"), 0, 0, 15)), ["2026-11-24T09:00:00.000Z", "2026-11-24T10:00:00.000Z"]);
});

test("resizing moves only the end, on the step, never shorter than a step or past the day", () => {
  const e = span("2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z");
  assert.deepEqual(iso(resizeSpan(e, 40, 15)), ["2026-11-24T09:00:00.000Z", "2026-11-24T10:45:00.000Z"]);
  assert.deepEqual(iso(resizeSpan(e, -120, 15)), ["2026-11-24T09:00:00.000Z", "2026-11-24T09:15:00.000Z"], "at least one step long");
  assert.deepEqual(iso(resizeSpan(e, 900, 30, { lo: 480, hi: 1080 })), ["2026-11-24T09:00:00.000Z", "2026-11-24T18:00:00.000Z"]);
  assert.deepEqual(iso(resizeSpan(e, 2000, 15)), ["2026-11-24T09:00:00.000Z", "2026-11-25T00:00:00.000Z"], "no later than midnight");
  assert.equal(canResize(e), true);
  assert.equal(canResize(span("2026-11-24T22:00:00Z", "2026-11-25T00:00:00Z")), true, "ending at midnight");
  assert.equal(canResize(span("2026-11-24T22:00:00Z", "2026-11-25T02:00:00Z")), false, "overnight: its end is on another day");
});

test("a pointer's position becomes minutes and a column", () => {
  // A column 600px tall showing 8:00 to 18:00: a minute a pixel.
  assert.equal(minuteAt(100, 0, 600, 480, 1080), 580);
  assert.equal(minuteAt(-50, 0, 600, 480, 1080), 480, "above the column: its first minute");
  assert.equal(minuteAt(900, 0, 600, 480, 1080), 1080);
  const cols = [{ left: 50, right: 150 }, { left: 150, right: 250 }, { left: 250, right: 350 }];
  assert.equal(columnAt(160, cols), 1);
  assert.equal(columnAt(10, cols), 0, "left of the grid: the first day");
  assert.equal(columnAt(999, cols), 2);
  const e = span("2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z");
  assert.deepEqual(iso(dragSpan(e, "move", { columns: 1, minutes: 31 }, 15, { lo: 480, hi: 1080 })), ["2026-11-25T09:30:00.000Z", "2026-11-25T10:30:00.000Z"]);
  assert.deepEqual(iso(dragSpan(e, "resize", { columns: 1, minutes: 31 }, 15, { lo: 480, hi: 1080 })), ["2026-11-24T09:00:00.000Z", "2026-11-24T10:30:00.000Z"], "resizing ignores the column");
});

test("the keyboard: arrows move a step or a day, Shift with up or down moves the end", () => {
  const e = span("2026-11-24T09:00:00Z", "2026-11-24T10:00:00Z");
  const k = (key: string, shift = false, s = e) => { const r = keySpan(s, key, shift, 15); return r && { kind: r.kind, span: iso(r.span) }; };
  assert.deepEqual(k("ArrowUp"), { kind: "move", span: ["2026-11-24T08:45:00.000Z", "2026-11-24T09:45:00.000Z"] });
  assert.deepEqual(k("ArrowDown"), { kind: "move", span: ["2026-11-24T09:15:00.000Z", "2026-11-24T10:15:00.000Z"] });
  assert.deepEqual(k("ArrowLeft"), { kind: "move", span: ["2026-11-23T09:00:00.000Z", "2026-11-23T10:00:00.000Z"] });
  assert.deepEqual(k("ArrowRight"), { kind: "move", span: ["2026-11-25T09:00:00.000Z", "2026-11-25T10:00:00.000Z"] });
  assert.deepEqual(k("ArrowDown", true), { kind: "resize", span: ["2026-11-24T09:00:00.000Z", "2026-11-24T10:15:00.000Z"] });
  assert.deepEqual(k("ArrowUp", true), { kind: "resize", span: ["2026-11-24T09:00:00.000Z", "2026-11-24T09:45:00.000Z"] });
  assert.equal(k("ArrowUp", true, span("2026-11-24T09:00:00Z", "2026-11-24T09:15:00Z")), null, "already one step long");
  assert.equal(k("ArrowLeft", true), null);
  assert.equal(k("Enter"), null);
  assert.equal(k("ArrowUp", false, span("2026-11-24T00:00:00Z", "2026-11-24T01:00:00Z")), null, "not before midnight");
  assert.equal(keySpan(e, "ArrowDown", true, 15, false), null, "not resizable");
});

test("what a move placement reads: the new times, day and length", () => {
  assert.deepEqual(moveVars(span("2026-11-24T09:15:00Z", "2026-11-24T10:45:00Z"), "move"), {
    start: "2026-11-24T09:15:00.000Z", end: "2026-11-24T10:45:00.000Z", day: "2026-11-24", minutes: 90, hours: 1.5, kind: "move",
  });
});

test("the days shown fit the schedule's own width: a week, three days or one", () => {
  assert.equal(daysFor(null), 7);
  assert.equal(daysFor(1000), 7);
  assert.equal(daysFor(600), 3);
  assert.equal(daysFor(390), 1);
  const wed = at("2026-11-25T12:00:00Z");
  assert.equal(firstDay(wed, 7).toISOString(), "2026-11-23T00:00:00.000Z");
  assert.equal(firstDay(wed, 3).toISOString(), "2026-11-25T00:00:00.000Z");
  assert.equal(rangeLabel(at("2026-11-25T00:00:00Z"), 1), "Wednesday 25 November 2026");
  assert.equal(rangeLabel(at("2026-11-25T00:00:00Z"), 3), "25–27 Nov 2026");
  assert.equal(rangeLabel(at("2026-11-30T00:00:00Z"), 3), "30 Nov – 2 Dec 2026");
  assert.equal(inView(wed, at("2026-11-25T00:00:00Z"), 1), true);
  assert.equal(inView(wed, at("2026-11-26T00:00:00Z"), 3), false);
});

test("a week grid shows one day at a time where it is narrow, opening on today", () => {
  assert.equal(gridLayout(null), "week");
  assert.equal(gridLayout(900), "week");
  assert.equal(gridLayout(390), "day");
  const week = at("2026-11-23T00:00:00Z");
  assert.equal(openingDay(week, at("2026-11-25T15:00:00Z")), 2);
  assert.equal(openingDay(week, at("2026-12-02T15:00:00Z")), 0, "another week opens on its first day");
});

/* ---------- a small app: meetings people move on a schedule ---------- */

const v = (n: string) => ({ var: n });
const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const val = (p: string, e: unknown) => ({ parameter: p, from: "value", value: rule(e) });
const ada = { id: "ada", name: "Ada", roles: ["member"], key: "ada" };
const viewer = { id: "vic", name: "Vic", roles: ["viewer"], key: "vic" };

function scheduleApp() {
  let doc: any = starterDefinition({ id: "app.schedule-test", name: "Meetings" });
  const ops: Array<[string, any]> = [
    ["addRole", { id: "viewer", name: "Viewer" }],
    ["addRecord", { id: "meeting", fields: [{ name: "title" }, { name: "starts_at", type: "datetime" }, { name: "ends_at", type: "datetime" }, { name: "hours", type: "hours" }, { name: "locked", type: "boolean" }] }],
    ["addAccess", { record: "meeting", roles: ["member", "viewer"] }],
    ["addAction", {
      id: "reschedule", record: "meeting", kind: "update", inputs: ["starts_at", "ends_at", "hours"], roles: ["member"],
      preconditions: [{ id: "working-hours", when: { ">=": [v("params.starts_at"), { cat: [{ date: [v("params.starts_at")] }, "T07:00"] }] }, message: "Meetings start at 07:00 or later" }],
    }],
    ["addAction", { id: "cancel-meeting", record: "meeting", kind: "delete", roles: ["member"] }],
    ["putScreen", { id: "week", title: "Week", pattern: "schedule", regions: [{
      id: "calendar", kind: "schedule", record: R("meeting"), start: F("meeting", "starts_at"), end: F("meeting", "ends_at"), label: { field: F("meeting", "title") },
      step: 30,
      move: {
        action: "reschedule",
        bind: [{ parameter: "target", from: "row" }, val("starts_at", v("move.start")), val("ends_at", v("move.end")), val("hours", v("move.hours"))],
        when: rule({ not: v("row.locked") }),
        roles: ["member"],
      },
      empty: { title: "No meetings this week" },
    }] }],
    ["setNavigation", { navigation: [{ id: "week", label: "Week", screen: "week" }] }],
    ["setSamples", { record: "meeting", rows: [
      { id: "m1", title: "Planning", starts_at: "2026-11-24T09:00:00Z", ends_at: "2026-11-24T10:00:00Z", hours: 1, locked: false },
      { id: "m2", title: "Board", starts_at: "2026-11-25T14:00:00Z", ends_at: "2026-11-25T15:00:00Z", hours: 1, locked: true },
    ] }],
    ["setIdentities", { identities: [ada, viewer], clock: "2026-11-25T12:00:00Z" }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

test("a schedule's move placement binds the new times to the app's own update", async () => {
  const doc = scheduleApp();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const now = doc.extensions["umf.app"].samples.clock;
  const region = doc.extensions["umf.ux"].screens.find((x: any) => x.id === "week").regions[0];
  const runtime = async (who: any) => createRuntime(doc, idx, who, (await readSnapshot(idx, store, who, { now })) as any);
  const rt = await runtime(ada);
  const [m1, m2] = ["m1", "m2"].map((k) => rt.snapshot.records.meeting.find((r: any) => r.$key === k)!);
  const moved = moveSpan({ start: new Date(m1.starts_at as string), end: new Date(m1.ends_at as string) }, 1, 50, 30);
  const scope = (row: any, s = moved) => ({ ...rt.base, row, move: moveVars(s, "move") });
  assert.equal(placementVisible(rt, region.move, scope(m1)), true);
  assert.equal(placementVisible(rt, region.move, scope(m2)), false, "a locked meeting can't be moved (the placement's when)");
  assert.equal(placementVisible(await runtime(viewer), region.move, scope(m1)), false, "a viewer may not run reschedule");
  const { params } = boundParams(rt, region.move, { scope: scope(m1), row: m1 });
  assert.deepEqual({ ...params }, { target: "m1", starts_at: "2026-11-25T10:00:00.000Z", ends_at: "2026-11-25T11:00:00.000Z", hours: 1 });
  assert.equal((await runAction(idx, store, ada, "reschedule", params, { now })).ok, true);
  const after = (await readSnapshot(idx, store, ada, { now })).records.meeting.find((r: any) => r.id === "m1");
  assert.equal(new Date(after.starts_at).toISOString(), "2026-11-25T10:00:00.000Z");
  // The host checks again: too early is refused, with the action's own message (the runtime toasts it and puts the event back).
  const early = boundParams(rt, region.move, { scope: scope(m1, moveSpan(moved, 0, -240, 30)), row: m1 }).params;
  const refused: any = await runAction(idx, store, ada, "reschedule", early, { now });
  assert.equal(refused.ok, false);
  assert.match(JSON.stringify(refused), /07:00 or later/);
});

test("a schedule's move is checked before it renders: an action that exists, bindings that read the new times, no deleting", async () => {
  const broken = (change: (region: any) => void) => {
    const doc = scheduleApp();
    change(doc.extensions["umf.ux"].screens.find((x: any) => x.id === "week").regions[0]);
    return validateDefinition(doc).then((r: any) => r.errors.map((e: any) => e.code));
  };
  assert.ok((await broken((r) => { r.move.action = "nope"; })).includes("UX_ACTION_UNKNOWN"));
  assert.ok((await broken((r) => { r.move.bind[1] = val("starts_at", v("mov.start")); })).includes("EXPR_INVALID"));
  assert.ok((await broken((r) => { r.move.bind = [{ parameter: "target", from: "row" }]; })).includes("UX_SCHEDULE_MOVE"));
  assert.ok((await broken((r) => { r.move = { action: "cancel-meeting", bind: [{ parameter: "target", from: "row" }, val("target", v("move.start"))], confirm: { title: "Cancel?" } }; })).includes("UX_SCHEDULE_MOVE"));
  assert.ok((await broken((r) => { r.step = 0; })).length > 0, "a step under a minute is refused");
});

test("an agent moves an event as the person would: only the events listed with the move ref, snapped, checked by the host", async () => {
  const doc = scheduleApp();
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const now = doc.extensions["umf.app"].samples.clock;
  const client = { identity: ada, snapshot: async () => ({ ...(await readSnapshot(idx, store, ada, { now })), revision: 0 }) as any, run: (a: string, p: any) => runAction(idx, store, ada, a, p, { now }) as any, subscribe: () => () => {} };
  const rt = async () => createRuntime(doc, idx, ada as any, await client.snapshot());
  const screen: any = describeScreen(await rt(), { screen: "week" });
  const cal = screen.regions[0];
  assert.equal(cal.move.ref, "calendar/move");
  assert.deepEqual(cal.events.map((e: any) => [e.key, e.actions ?? []]), [["m1", ["calendar/move"]], ["m2", []]], "a locked meeting can't be moved");
  const out: any = await runOffer(await rt(), client as any, { screen: "week" }, { ref: "calendar/move", row: "m1", start: "2026-11-26T13:10:00Z", end: "2026-11-26T14:20:00Z" });
  assert.equal(out.ok, true, JSON.stringify(out));
  const after = (await readSnapshot(idx, store, ada, { now })).records.meeting.find((r: any) => r.id === "m1");
  assert.deepEqual([after.starts_at, after.ends_at, after.hours].map((x: any) => (typeof x === "number" ? x : new Date(x).toISOString())), ["2026-11-26T13:00:00.000Z", "2026-11-26T14:30:00.000Z", 1.5], "snapped to 30 minutes");
  const locked: any = await runOffer(await rt(), client as any, { screen: "week" }, { ref: "calendar/move", row: "m2", start: "2026-11-26T09:00:00Z", end: "2026-11-26T10:00:00Z" });
  assert.equal(locked.code, "NOT_OFFERED");
  const early: any = await runOffer(await rt(), client as any, { screen: "week" }, { ref: "calendar/move", row: "m1", start: "2026-11-26T05:00:00Z", end: "2026-11-26T06:00:00Z" });
  assert.equal(early.ok, false);
  assert.match(early.message, /07:00 or later/);
});
