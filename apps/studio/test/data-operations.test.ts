/* What people do with an app's data, and that the App Expert can build each
   of it with the definition operations: one row at a time (UMF graph-write
   recipes), values the host works out, and several changes, or changes to
   every row a condition keeps, as one all-or-nothing action (umf.app steps).
   Each is built here with the same operations the App Expert calls, checked
   by UMF and the studio's validators, and run by the engine. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { actionWrites, apply, indexDefinition, isStepsAction, MAX_STEP_ROWS, memoryStore, readSnapshot, runAction, runActionEach } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

const v = (n: string) => ({ var: n });
const ann = { id: "ann", name: "Ann", roles: ["member"], key: "ann" };
const bo = { id: "bo", name: "Bo", roles: ["member"], key: "bo" };
const lee = { id: "lee", name: "Lee", roles: ["lead"], key: "lee" };
const NOW = "2026-12-09T12:00:00Z";

/* The things people do with data, each as the operations that build it. */
const CAPABILITIES: Array<{ what: string; ops: Array<[string, any]> }> = [
  { what: "add a row", ops: [["addAction", { id: "add-entry", record: "entry", kind: "create", inputs: ["sheet_id", "person_id", "day", "hours"], set: { approval: "pending" }, roles: ["member"] }]] },
  { what: "change a row", ops: [["addAction", { id: "edit-entry", record: "entry", kind: "update", inputs: ["hours", "note"], optional: ["note"], roles: ["member"] }]] },
  { what: "remove a row", ops: [["addAction", { id: "remove-entry", record: "entry", kind: "delete", roles: ["member"] }]] },
  {
    what: "stamp who did it and when, where nobody can forge it",
    ops: [["addAction", { id: "approve-entry", record: "entry", kind: "update", set: { approval: "approved" }, compute: { approved_by: v("user.key"), approved_at: { now: [] } }, roles: ["lead"],
      preconditions: [{ id: "pending", when: { "==": [v("params.target.approval"), "pending"] }, message: "Only pending time can be approved" }] }]],
  },
  {
    what: "edit with an optional input that keeps its value when left out",
    ops: [["addAction", { id: "edit-hours", record: "entry", kind: "update", inputs: ["hours", "note"], optional: ["note"], compute: { approval: "pending" }, roles: ["member"] }]],
  },
  {
    what: "duplicate a row",
    ops: [["addAction", { id: "duplicate-entry", record: "entry", kind: "steps", target: "target", roles: ["member"], steps: [
      { id: "copy", do: "create", record: "entry", values: { sheet_id: v("params.target.sheet_id"), person_id: v("params.target.person_id"), day: v("params.target.day"), hours: v("params.target.hours"), note: { cat: [{ coalesce: [v("params.target.note"), ""] }, " (copy)"] }, approval: "pending" } },
    ] }]],
  },
  {
    what: "copy last week's entries into this week",
    ops: [["addAction", { id: "copy-last-week", record: "sheet", kind: "steps", target: "target", roles: ["member"],
      preconditions: [{ id: "draft", when: { "==": [v("params.target.status"), "draft"] }, message: "Only a draft week can be filled in" }],
      steps: [{ id: "copy", do: "create", record: "entry", from: "entry",
        where: { and: [{ "==": [v("row.person_id"), v("params.target.person_id")] }, { ">=": [v("row.day"), { "add-days": [v("params.target.week_start"), -7] }] }, { "<": [v("row.day"), v("params.target.week_start")] }] },
        values: { sheet_id: v("params.target.id"), person_id: v("row.person_id"), day: { "add-days": [v("row.day"), 7] }, hours: v("row.hours"), note: v("row.note"), approval: "pending" } }],
    }]],
  },
  {
    what: "approve every pending entry of a week",
    ops: [["addAction", { id: "approve-week", record: "sheet", kind: "steps", target: "target", roles: ["lead"], steps: [
      { id: "approve", do: "update", record: "entry", where: { and: [{ "==": [v("row.sheet_id"), v("params.target.id")] }, { "==": [v("row.approval"), "pending"] }] }, values: { approval: "approved", approved_by: v("user.key"), approved_at: { now: [] } } },
      { id: "close", do: "update", record: "sheet", row: "target", values: { status: "approved" } },
    ] }]],
  },
  {
    what: "a status that cascades to related rows",
    ops: [["addAction", { id: "submit-week", record: "sheet", kind: "steps", target: "target", roles: ["member"], steps: [
      { id: "submit", do: "update", record: "sheet", row: "target", values: { status: "submitted" } },
      { id: "entries", do: "update", record: "entry", where: { "==": [v("row.sheet_id"), v("params.target.id")] }, values: { approval: "pending" } },
    ] }]],
  },
  {
    what: "remove every row a condition keeps",
    ops: [["addAction", { id: "clear-week", record: "sheet", kind: "steps", target: "target", roles: ["member"], steps: [
      { id: "clear", do: "delete", record: "entry", where: { and: [{ "==": [v("row.sheet_id"), v("params.target.id")] }, { "==": [v("row.approval"), "pending"] }] } },
    ] }]],
  },
  {
    what: "create a row and the rows that belong to it",
    ops: [["addAction", { id: "start-week", record: "sheet", kind: "steps", inputs: ["week_start"], roles: ["member"], steps: [
      { id: "sheet", do: "create", record: "sheet", values: { person_id: v("user.key"), week_start: v("params.week_start"), status: "draft" } },
      { id: "first-day", do: "create", record: "entry", values: { sheet_id: v("created.sheet.id"), person_id: v("user.key"), day: v("params.week_start"), hours: 0, approval: "pending" } },
    ] }]],
  },
];

function app(extra: Array<[string, any]> = []) {
  let doc: any = starterDefinition({ id: "app.data-ops", name: "Hours" });
  const ops: Array<[string, any]> = [
    ["addRole", { id: "lead", name: "Lead" }],
    ["addRecord", { id: "sheet", fields: [{ name: "person_id" }, { name: "week_start", type: "date" }, { name: "status", type: "choice", values: ["draft", "submitted", "approved"] }] }],
    ["addRecord", { id: "entry", fields: [{ name: "person_id" }, { name: "day", type: "date" }, { name: "hours", type: "hours" }, { name: "note", required: false },
      { name: "approval", type: "choice", values: ["pending", "approved"] }, { name: "approved_by", required: false }, { name: "approved_at", type: "datetime", required: false }] }],
    ["addRelationship", { from: "entry", to: "sheet", field: "sheet_id" }],
    ["addAccess", { id: "own-entries", record: "entry", roles: ["member"], when: { "==": [v("row.person_id"), v("user.key")] } }],
    ["addAccess", { id: "all-entries", record: "entry", roles: ["lead"] }],
    ...CAPABILITIES.flatMap((c) => c.ops),
    ["setSamples", { record: "sheet", rows: [
      { id: "s1", person_id: "ann", week_start: "2026-11-30", status: "approved" },
      { id: "s2", person_id: "ann", week_start: "2026-12-07", status: "draft" },
      { id: "s3", person_id: "bo", week_start: "2026-12-07", status: "draft" },
    ] }],
    ["setSamples", { record: "entry", rows: [
      { id: "e1", sheet_id: "s1", person_id: "ann", day: "2026-11-30", hours: 7.5, note: "Discovery", approval: "approved", approved_by: null, approved_at: null },
      { id: "e2", sheet_id: "s1", person_id: "ann", day: "2026-12-02", hours: 6, note: null, approval: "approved", approved_by: null, approved_at: null },
      { id: "e3", sheet_id: "s3", person_id: "bo", day: "2026-12-07", hours: 8, note: null, approval: "pending", approved_by: null, approved_at: null },
      { id: "e4", sheet_id: "s3", person_id: "bo", day: "2026-12-08", hours: 4, note: null, approval: "pending", approved_by: null, approved_at: null },
    ] }],
    ["setIdentities", { identities: [ann, bo, lee], clock: NOW }],
    ...extra,
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

const rows = async (idx: any, store: any, who: any, record: string) => (await readSnapshot(idx, store, who, { now: NOW })).records[record];

test("every everyday data operation can be built, and the app stays valid UMF", async () => {
  const doc = app();
  const verdict = await validateDefinition(doc);
  assert.deepEqual(verdict.errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  assert.deepEqual(verdict.unaccepted.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const idx = indexDefinition(doc);
  for (const c of CAPABILITIES) for (const [, args] of c.ops) assert.ok(idx.actions.get(args.id), `${c.what}: ${args.id} is declared`);
  // Plain row changes stay UMF graph-write recipes; the rest are bound to umf.app steps, with frames that bound them.
  assert.equal(isStepsAction(idx.actions.get("add-entry")), false);
  assert.equal(isStepsAction(idx.actions.get("approve-entry")), true);
  const approveWeek = idx.actions.get("approve-week");
  assert.deepEqual(approveWeek.binding, { kind: "handler", profile: { id: "umf.app", version: "0.1.0" }, handler: { id: "steps:approve-week", version: "1" } });
  assert.deepEqual(approveWeek.writes.map((w: any) => [w.record.element, w.maxEntities]), [["entry", MAX_STEP_ROWS], ["sheet", 1]]);
  assert.deepEqual(actionWrites(idx, approveWeek), [{ record: "entry", kind: "update", many: true }, { record: "sheet", kind: "update", many: false }]);
});

test("values the host works out: who approved, and when", async () => {
  const idx = indexDefinition(app());
  const store = memoryStore(idx);
  assert.equal((await runAction(idx, store, lee, "approve-entry", { target: "e3" }, { now: NOW })).ok, true);
  const e3 = (await rows(idx, store, lee, "entry")).find((e: any) => e.id === "e3");
  assert.deepEqual([e3.approval, e3.approved_by, e3.approved_at], ["approved", "lee", NOW]);
  const again = await runAction(idx, store, lee, "approve-entry", { target: "e3" }, { now: NOW });
  assert.equal(again.ok, false);
  assert.equal((again as any).code, "PENDING");
});

test("an optional input left out keeps its field; given, it changes it", async () => {
  const idx = indexDefinition(app());
  const store = memoryStore(idx);
  assert.equal((await runAction(idx, store, ann, "edit-hours", { target: "e1", hours: 8 }, { now: NOW })).ok, true);
  let e1 = (await rows(idx, store, ann, "entry")).find((e: any) => e.id === "e1");
  assert.deepEqual([e1.hours, e1.note, e1.approval], [8, "Discovery", "pending"]);
  assert.equal((await runAction(idx, store, ann, "edit-hours", { target: "e1", hours: 8, note: "" }, { now: NOW })).ok, true);
  e1 = (await rows(idx, store, ann, "entry")).find((e: any) => e.id === "e1");
  assert.equal(e1.note, null);
});

test("copy last week's entries into this week, a week later, as the person", async () => {
  const idx = indexDefinition(app());
  const store = memoryStore(idx);
  const r = await runAction(idx, store, ann, "copy-last-week", { target: "s2" }, { now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  const copied = (await rows(idx, store, ann, "entry")).filter((e: any) => e.sheet_id === "s2");
  assert.deepEqual(copied.map((e: any) => [e.day, e.hours, e.note, e.approval]).sort(), [["2026-12-07", 7.5, "Discovery", "pending"], ["2026-12-09", 6, null, "pending"]]);
  assert.equal((r as any).changed.length, 2);
  // Only Ann's own rows are copied: Bo's week stays untouched, and Bo sees none of Ann's.
  assert.equal((await rows(idx, store, bo, "entry")).filter((e: any) => e.sheet_id === "s2").length, 0);
});

test("approve a whole week and close it, as one change", async () => {
  const idx = indexDefinition(app());
  const store = memoryStore(idx);
  const r = await runAction(idx, store, lee, "approve-week", { target: "s3" }, { now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  const week = (await rows(idx, store, lee, "entry")).filter((e: any) => e.sheet_id === "s3");
  assert.deepEqual(week.map((e: any) => [e.approval, e.approved_by]), [["approved", "lee"], ["approved", "lee"]]);
  assert.equal((await rows(idx, store, lee, "sheet")).find((s: any) => s.id === "s3").status, "approved");
  // A member may not run it at all.
  assert.equal((await runAction(idx, store, bo, "approve-week", { target: "s3" }, { now: NOW }) as any).code, "FORBIDDEN");
});

test("a status cascades; a condition removes only matching rows; a create links its own rows", async () => {
  const idx = indexDefinition(app());
  const store = memoryStore(idx);
  assert.equal((await runAction(idx, store, bo, "submit-week", { target: "s3" }, { now: NOW })).ok, true);
  assert.equal((await rows(idx, store, bo, "sheet")).find((s: any) => s.id === "s3").status, "submitted");
  assert.equal((await runAction(idx, store, lee, "approve-entry", { target: "e4" }, { now: NOW })).ok, true);
  assert.equal((await runAction(idx, store, bo, "clear-week", { target: "s3" }, { now: NOW })).ok, true);
  assert.deepEqual((await rows(idx, store, bo, "entry")).map((e: any) => e.id), ["e4"], "only the pending entry went");

  const started = await runAction(idx, store, ann, "start-week", { week_start: "2026-12-14" }, { now: NOW });
  assert.equal(started.ok, true, JSON.stringify(started));
  const sheet = (await rows(idx, store, ann, "sheet")).find((s: any) => s.week_start === "2026-12-14");
  assert.equal((started as any).created.key, sheet.id);
  assert.deepEqual((await rows(idx, store, ann, "entry")).filter((e: any) => e.sheet_id === sheet.id).map((e: any) => [e.day, e.hours]), [["2026-12-14", 0]]);

  const dup = await runAction(idx, store, ann, "duplicate-entry", { target: "e1" }, { now: NOW });
  assert.equal(dup.ok, true, JSON.stringify(dup));
  assert.equal((await rows(idx, store, ann, "entry")).find((e: any) => e.id === (dup as any).created.key).note, "Discovery (copy)");
});

test("all or nothing: a refusal part way undoes every step, and a selection runs as one change", async () => {
  // A step that leaves a required field empty, after a step that already changed rows.
  const doc = app([["addAction", { id: "break-week", record: "sheet", kind: "steps", target: "target", roles: ["lead"], steps: [
    { id: "approve", do: "update", record: "entry", where: { "==": [v("row.sheet_id"), v("params.target.id")] }, values: { approval: "approved" } },
    { id: "oops", do: "update", record: "entry", where: { "==": [v("row.sheet_id"), v("params.target.id")] }, values: { hours: v("row.nothing_here") } },
  ] }]]);
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const r = await runAction(idx, store, lee, "break-week", { target: "s3" }, { now: NOW });
  assert.equal(r.ok, false);
  assert.equal((r as any).code, "REQUIRED");
  assert.deepEqual((await rows(idx, store, lee, "entry")).filter((e: any) => e.sheet_id === "s3").map((e: any) => e.approval), ["pending", "pending"], "the first step was undone");

  // A selection: every row, or none.
  const each = await runActionEach(idx, store, lee, "approve-entry", [{ target: "e3" }, { target: "e4" }], { now: NOW });
  assert.equal(each.ok, true, JSON.stringify(each));
  assert.equal((each as any).runs, 2);
  const store2 = memoryStore(idx);
  const half = await runActionEach(idx, store2, lee, "approve-entry", [{ target: "e3" }, { target: "e1" }], { now: NOW });
  assert.equal(half.ok, false, "e1 is already approved");
  assert.match((half as any).message, /^Nothing was changed/);
  assert.equal((await rows(idx, store2, lee, "entry")).find((e: any) => e.id === "e3").approval, "pending", "e3's approval was undone");
});

test("a step is bounded: more than 256 rows refuses the action and changes nothing", async () => {
  const many = Array.from({ length: MAX_STEP_ROWS + 1 }, (_, i) => ({ id: `m${i}`, sheet_id: "s3", person_id: "bo", day: "2026-12-07", hours: 1, note: null, approval: "pending", approved_by: null, approved_at: null }));
  const idx = indexDefinition(app([["setSamples", { record: "entry", rows: many }]]));
  const store = memoryStore(idx);
  const r = await runAction(idx, store, lee, "approve-week", { target: "s3" }, { now: NOW });
  assert.equal((r as any).code, "TOO_MANY_ROWS");
  assert.equal((await rows(idx, store, lee, "entry")).filter((e: any) => e.approval === "approved").length, 0);
});

test("steps that can't run are refused before anything runs", async () => {
  const bad = (steps: any[], extra: any = {}) => () => app([["addAction", { id: "bad", record: "sheet", kind: "steps", roles: ["member"], steps, ...extra }]]);
  assert.throws(bad([{ do: "update", record: "entry", values: { hours: 1 } }]), /either one row/);
  assert.throws(bad([{ do: "update", record: "entry", row: "target", values: { hours: 1 } }]), /neither a row parameter/);
  assert.throws(bad([{ do: "delete", record: "entry", where: true, values: { hours: 1 } }]), /sets no values/);
  assert.throws(bad([{ do: "create", record: "entry", values: { nope: 1 } }]), /has no field nope/);
  // A create missing a required field is valid to write down, and the validator says what is missing.
  const doc = app([["addAction", { id: "half-create", record: "entry", kind: "steps", roles: ["member"], steps: [{ do: "create", record: "entry", values: { hours: 1 } }] }]]);
  const verdict = await validateDefinition(doc);
  assert.ok(verdict.errors.some((e: any) => e.code === "APP_STEP_REQUIRED" && /without person_id/.test(e.message)), JSON.stringify(verdict.errors));
  // A placement of an action that deletes asks for confirmation, whether the delete is a recipe or a step.
  const placed = app([["putScreen", { id: "weeks", title: "Weeks", pattern: "collection", regions: [{ id: "list", kind: "collection", record: { module: "app", element: "sheet" }, columns: [{ field: { module: "app", element: "sheet__week_start" } }],
    rowActions: [{ action: "clear-week", bind: [{ parameter: "target", from: "row" }] }], empty: { title: "No weeks" } }] }], ["setNavigation", { navigation: [{ id: "weeks", label: "Weeks", screen: "weeks" }] }]]);
  assert.ok((await validateDefinition(placed)).errors.some((e: any) => e.code === "UX_CONFIRM_MISSING"));
});

test("removing an action removes its steps", () => {
  const doc = apply(app(), "removeAction", { id: "approve-week" });
  assert.equal(doc.extensions["umf.app"].actionSteps.some((s: any) => s.action === "approve-week"), false);
});
