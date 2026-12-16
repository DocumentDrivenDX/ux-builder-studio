/* Action steps on PostgreSQL, as an app's draft and live data run them: every
   step in the action's one transaction, as the app's person role (so the
   database's own row policies apply), each changed row in the audit trail,
   and a refusal part way leaving nothing behind. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-steps-"));
const { applyOperations, createAppRecord, getApp } = await import("../server/apps.ts");
const { appStore, readAudit, schemaFor } = await import("../server/db.ts");
const { indexDefinition, readSnapshot, runAction, runActionEach } = await import("@ux-builder/app-definition");

const ID = "app.steps-pg";
const v = (n: string) => ({ var: n });
const lee = { id: "lee", name: "Lee", roles: ["lead"], key: "lee" };
const NOW = "2026-12-09T12:00:00Z";

const ops = [
  { op: "addRole", args: { id: "lead", name: "Lead" } },
  { op: "addRecord", args: { id: "sheet", fields: [{ name: "person_id" }, { name: "status", type: "choice", values: ["draft", "approved"] }] } },
  { op: "addRecord", args: { id: "entry", fields: [{ name: "hours", type: "hours" }, { name: "approval", type: "choice", values: ["pending", "approved"] }, { name: "approved_by", required: false }] } },
  { op: "addRelationship", args: { from: "entry", to: "sheet", field: "sheet_id" } },
  { op: "addAction", args: { id: "approve-week", record: "sheet", kind: "steps", target: "target", roles: ["lead"], steps: [
    { do: "update", record: "entry", where: { "==": [v("row.sheet_id"), v("params.target.id")] }, values: { approval: "approved", approved_by: v("user.key") } },
    { do: "update", record: "sheet", row: "target", values: { status: "approved" } },
  ] } },
  { op: "addAction", args: { id: "break-week", record: "sheet", kind: "steps", target: "target", roles: ["lead"], steps: [
    { do: "update", record: "entry", where: { "==": [v("row.sheet_id"), v("params.target.id")] }, values: { approval: "approved" } },
    { do: "update", record: "sheet", row: "target", values: { status: { cat: ["not-", "a-status"] } } },
  ] } },
  { op: "addAction", args: { id: "approve-entry", record: "entry", kind: "update", set: { approval: "approved" }, compute: { approved_by: v("user.key") }, roles: ["lead"],
    preconditions: [{ id: "pending", when: { "==": [v("params.target.approval"), "pending"] }, message: "Already approved" }] } },
  { op: "setSamples", args: { record: "sheet", rows: [{ id: "s1", person_id: "bo", status: "draft" }] } },
  { op: "setSamples", args: { record: "entry", rows: [
    { id: "e1", sheet_id: "s1", hours: 8, approval: "pending", approved_by: null },
    { id: "e2", sheet_id: "s1", hours: 4, approval: "approved", approved_by: "kim" },
  ] } },
  { op: "setIdentities", args: { identities: [lee], clock: NOW } },
];

test("steps run in one Postgres transaction, as the person role, audited row by row; a refusal leaves nothing", async () => {
  await createAppRecord({ id: ID, name: "Steps", kind: "own-data" });
  const applied: any = await applyOperations(ID, ops);
  assert.deepEqual(applied.verdict.errors, []);
  const { definition: doc } = await getApp(ID);
  const idx = indexDefinition(doc);
  const actor = { email: "lee@example.com", name: "Lee", roles: ["lead"] };
  const read = async () => (await readSnapshot(idx, appStore(doc), lee, { now: NOW })).records;

  const broken = await runAction(idx, appStore(doc, { actor, action: "break-week" }), lee, "break-week", { target: "s1" }, { now: NOW });
  assert.equal(broken.ok, false);
  assert.equal((broken as any).code, "STEP_INVALID");
  assert.equal((await read()).entry.find((e: any) => e.id === "e1").approval, "pending", "the first step's update was rolled back");

  const r = await runAction(idx, appStore(doc, { actor, action: "approve-week" }), lee, "approve-week", { target: "s1" }, { now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  const after = await read();
  assert.deepEqual(after.entry.map((e: any) => [e.id, e.approval, e.approved_by]), [["e1", "approved", "lee"], ["e2", "approved", "lee"]]);
  assert.equal(after.sheet[0].status, "approved");
  const audit = await readAudit(schemaFor(ID), {});
  const mine = audit.filter((a: any) => a.action === "approve-week");
  assert.equal(mine.length, 3, "two entries and the sheet, each in the audit trail");
  assert.ok(mine.every((a: any) => a.actor.email === actor.email));

  // A selection on Postgres: all or none.
  const each = await runActionEach(idx, appStore(doc, { actor, action: "approve-entry" }), lee, "approve-entry", [{ target: "e1" }], { now: NOW });
  assert.equal(each.ok, false, "e1 is already approved");
});

test("undo on Postgres: the steps' changes put back in one transaction, stale ones refused", async () => {
  const { recordingStore, undoChanges } = await import("@ux-builder/app-definition");
  const { runUndoable, takeUndo } = await import("../server/undo.ts");
  const { definition: doc } = await getApp(ID);
  const idx = indexDefinition(doc);
  const actor = { email: "lee@example.com", name: "Lee", roles: ["lead"] };
  const read = async () => (await readSnapshot(idx, appStore(doc), lee, { now: NOW })).records;
  // Back to a pending entry and a draft sheet first, through the store.
  const store = appStore(doc, { actor, action: "setup" });
  await store.transaction(async () => { await store.update("entry", "e1", { approval: "pending", approved_by: null }); await store.update("sheet", "s1", { status: "draft" }); });
  const start = await read();
  const who = { appId: ID, data: "draft" as const, person: "lee@example.com/lee" };
  const r: any = await runUndoable(idx, appStore(doc, { actor, action: "approve-week" }), idx.actions.get("approve-week"), (st) => runAction(idx, st, lee, "approve-week", { target: "s1" }, { now: NOW }), who);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.undo, "an undo is offered");
  const kept = takeUndo(r.undo, who)!;
  assert.deepEqual(kept.changes.map((c: any) => c.key).sort(), ["e1", "s1"], "e2 was already approved by Lee: rewritten the same, it isn't a change");
  const back: any = await undoChanges(idx, appStore(doc, { actor, action: "undo" }), kept.changes);
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.deepEqual(await read(), start);
  const rec = recordingStore(appStore(doc, { actor, action: "approve-entry" }), idx);
  await runAction(idx, rec, lee, "approve-entry", { target: "e1" }, { now: NOW });
  const changes = await rec.changes();
  await store.transaction(() => store.update("entry", "e1", { hours: 9 }));
  assert.equal((await undoChanges(idx, appStore(doc), changes) as any).code, "UNDO_STALE");
});
