/* Undo for the people using an app: what a run changed is put back, in one
   change, while nobody has changed those rows since; a run that reached
   outside the app (messages sent, a call to another service) offers none.
   The host keeps each run's changes for the person who made it. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, connectorHandlers, indexDefinition, memoryStore, readSnapshot, recordingStore, runAction, runActionEach, undoable, undoChanges } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { runUndoable, takeUndo } from "../server/undo.ts";

const v = (n: string) => ({ var: n });
const ann = { id: "ann", name: "Ann", roles: ["member"] };

function build() {
  let doc: any = starterDefinition({ id: "app.undo-test", name: "Undo" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "entry", title: "Entry", fields: [{ name: "day", type: "date" }, { name: "hours", type: "hours" }, { name: "note", required: false }] }],
    ["addAction", { id: "add", record: "entry", kind: "create", inputs: ["day", "hours"], roles: ["member"] }],
    ["addAction", { id: "edit", record: "entry", kind: "update", inputs: ["hours", "note"], optional: ["note"], roles: ["member"] }],
    ["addAction", { id: "remove", record: "entry", kind: "delete", roles: ["member"] }],
    ["putImport", { id: "sheet", title: "Time from a spreadsheet", file: { formats: ["csv"] }, record: "entry", key: "id", map: {
      id: { cat: ["e-", v("item.day")] }, day: { "parse-date": [v("item.day")] }, hours: { number: v("item.hours") },
    } }],
    ["addConnectorAction", { id: "bring", name: "Bring in time", record: "entry", run: "import:sheet", roles: ["member"] }],
    ["setSamples", { record: "entry", rows: [{ id: "e-1", day: "2026-12-07", hours: 2, note: "Workshop" }, { id: "e-2", day: "2026-12-08", hours: 1 }] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

const rows = async (idx: any, store: any) => (await readSnapshot(idx, store, ann)).records.entry.map((r: any) => [r.id, r.day, r.hours, r.note ?? null]).sort();

test("adding, changing and removing are each put back as they were", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  const start = await rows(idx, store);
  for (const [action, params] of [["add", { day: "2026-12-09", hours: 3 }], ["edit", { target: "e-1", hours: 4, note: "Longer" }], ["remove", { target: "e-2" }]] as const) {
    const rec = recordingStore(store, idx);
    const r: any = await runAction(idx, rec, ann, action, params, {});
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(undoable(idx.actions.get(action), r), true);
    const changes = await rec.changes();
    assert.equal(changes.length, 1, action);
    assert.notDeepEqual(await rows(idx, store), start);
    const back: any = await undoChanges(idx, store, changes);
    assert.equal(back.ok, true, JSON.stringify(back));
    assert.deepEqual(await rows(idx, store), start, `${action} undone`);
  }
});

test("a whole file brought in, in parts, is taken back out in one change", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  const start = await rows(idx, store);
  const rec = recordingStore(store, idx);
  const parts = [[{ day: "2026-12-07", hours: "5" }, { day: "2026-12-10", hours: "1" }], [{ day: "2026-12-11", hours: "2" }]];
  const r: any = await runActionEach(idx, rec, ann, "bring", parts.map((items) => ({ file: { name: "t.csv", items } })), { handlers: connectorHandlers() });
  assert.equal(r.ok, true, JSON.stringify(r));
  const changes = await rec.changes();
  assert.equal(changes.length, 3, "one row changed, two added");
  assert.equal((await undoChanges(idx, store, changes)).ok, true);
  assert.deepEqual(await rows(idx, store), start);
});

test("an undo is refused once someone has changed those rows since, and changes nothing", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  const rec = recordingStore(store, idx);
  await runAction(idx, rec, ann, "edit", { target: "e-1", hours: 4 }, {});
  const changes = await rec.changes();
  await runAction(idx, store, ann, "edit", { target: "e-1", hours: 6 }, {});
  const before = await rows(idx, store);
  const back: any = await undoChanges(idx, store, changes);
  assert.equal(back.ok, false);
  assert.equal(back.code, "UNDO_STALE");
  assert.deepEqual(await rows(idx, store), before);
});

test("a run that reached outside the app offers no undo", () => {
  const idx = indexDefinition(build());
  assert.equal(undoable(idx.actions.get("edit"), { ok: true, changed: [], notifications: [{ to: ["x"] }] }), false, "messages went out");
  assert.equal(undoable({ binding: { kind: "handler", handler: { id: "call:crm.update" } } }, { ok: true, changed: [] }), false, "another service was changed");
  assert.equal(undoable(idx.actions.get("edit"), { ok: false, code: "X", message: "" }), false);
});

test("the host keeps a run's changes for the person who made it, once", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  const who = { appId: "app.undo-test", data: "draft" as const, person: "ann@example.com/ann" };
  const r: any = await runUndoable(idx, store, idx.actions.get("edit"), (st) => runAction(idx, st, ann, "edit", { target: "e-1", hours: 4 }, {}), who);
  assert.equal(typeof r.undo, "string");
  assert.equal(takeUndo(r.undo, { ...who, person: "bo@example.com/bo" }), null, "someone else can't undo it");
  assert.equal(takeUndo(r.undo, { ...who, data: "live" }), null, "nor on the other data");
  const kept = takeUndo(r.undo, who);
  assert.equal(kept?.changes.length, 1);
  assert.equal(takeUndo(r.undo, who), null, "an undo is used once");
  const refused: any = await runUndoable(idx, store, idx.actions.get("edit"), (st) => runAction(idx, st, ann, "edit", { target: "nope", hours: 4 }, {}), who);
  assert.equal(refused.ok, false);
  assert.equal(refused.undo, undefined);
});
