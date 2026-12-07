/* Release data steps: a release that changes the data model can fill the rows
   already there. The plan says how many rows each data step changes (tried on
   the live data and undone); publishing makes it in the migration's
   transaction, as the person role, audited under the person publishing; it is
   made once and never again; a data step that refuses publishes nothing. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-data-steps-"));
const { applyOperations, createAppRecord } = await import("../server/apps.ts");
const { appStore, database, liveSchemaFor, readAudit } = await import("../server/db.ts");
const { planRelease, publish, readReleases, releaseDefinition } = await import("../server/releases.ts");
const { madeDataSteps } = await import("../server/data-steps.ts");
const { indexDefinition, runAction } = await import("@ux-builder/app-definition");

const ID = "app.fill";
const BY = "lee@example.com";
const v = (n: string) => ({ var: n });
const lee = { id: "lee", name: "Lee", roles: ["member"] };
const live = (doc: any, release: number, action?: string) => appStore(doc, { schema: liveSchemaFor(ID), release, actor: { email: BY, name: "Lee", roles: ["member"] }, action });
const rows = async (doc: any, record: string) => (await live(doc, 0).all(record)).sort((a: any, b: any) => String(a.note).localeCompare(String(b.note)));

test("a data step fills a new field on the rows already there, once, in the release's transaction", async () => {
  await createAppRecord({ id: ID, name: "Fill", kind: "own-data" });
  const first: any = await applyOperations(ID, [
    { op: "addRecord", args: { id: "entry", fields: [{ name: "hours", type: "hours" }, { name: "note" }] } },
    { op: "addAction", args: { id: "log", record: "entry", kind: "create", inputs: ["hours", "note"], roles: ["member"] } },
  ]);
  assert.deepEqual(first.verdict.errors, []);
  await publish(ID, { by: BY });
  const doc1 = releaseDefinition(ID, 1);
  const idx1 = indexDefinition(doc1);
  for (const [hours, note] of [[2, "a"], [6, "b"], [9, "c"]] as const) {
    const r = await runAction(idx1, live(doc1, 1, "log"), lee, "log", { hours, note });
    assert.equal(r.ok, true, JSON.stringify(r));
  }

  // Version 2: a size every entry needs, filled from its hours for the entries already there.
  const second: any = await applyOperations(ID, [
    { op: "addField", args: { record: "entry", field: { name: "size", type: "choice", values: ["short", "long"], required: false } } },
    { op: "putDataStep", args: { id: "size-entries", name: "Size the entries already there", why: "Size is new", steps: [
      { do: "update", record: "entry", where: { not: [{ present: [v("row.size")] }] }, values: { size: { if: [{ ">": [v("row.hours"), 4] }, "long", "short"] } } },
    ] } },
  ]);
  assert.deepEqual(second.verdict.errors, [], JSON.stringify(second.verdict.errors));

  const plan = await planRelease(ID, BY);
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(plan.dataSteps, [{ id: "size-entries", name: "Size the entries already there", why: "Size is new", changes: 3 }]);
  // The plan only tried it: nothing changed, nothing recorded.
  assert.equal((await (await database()).query(`SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'entry' AND column_name = 'size'`, [liveSchemaFor(ID)])).length, 0, "the plan undid the new field too");
  assert.equal((await madeDataSteps(await database(), liveSchemaFor(ID))).size, 0);

  const { release } = await publish(ID, { by: BY, note: "Sizes" });
  assert.deepEqual(release.dataSteps, [{ id: "size-entries", name: "Size the entries already there", changed: 3 }]);
  const doc2 = releaseDefinition(ID, 2);
  assert.deepEqual((await rows(doc2, "entry")).map((r: any) => [r.note, r.size]), [["a", "short"], ["b", "long"], ["c", "long"]]);
  const audit = (await readAudit(liveSchemaFor(ID))).filter((a) => a.action === "data:size-entries");
  assert.equal(audit.length, 3);
  assert.ok(audit.every((a) => a.actor.email === BY && a.release === 2 && a.change === "update"));

  // Version 3 changes nothing about the data: the data step is not made again.
  await live(doc2, 2).update("entry", String((await rows(doc2, "entry"))[0].id), { size: null });
  await applyOperations(ID, [{ op: "setIdentity", args: { description: "Hours, sized" } }]);
  const p3 = await planRelease(ID, BY);
  assert.deepEqual(p3.dataSteps, []);
  await publish(ID, { by: BY });
  assert.equal((await rows(doc2, "entry"))[0].size, null, "made once, never again");
  assert.equal(readReleases(ID).releases.at(-1)?.dataSteps, undefined);
});

test("a data step that refuses blocks publishing, and nothing is applied", async () => {
  await applyOperations(ID, [
    { op: "addField", args: { record: "entry", field: { name: "minutes", type: "integer", required: false } } },
    { op: "putDataStep", args: { id: "bad-minutes", steps: [{ do: "update", record: "entry", where: true, values: { minutes: { cat: ["not ", "a number"] } } }] } },
  ]);
  const plan = await planRelease(ID, BY);
  assert.equal(plan.blocked.length, 1, JSON.stringify(plan.blocked));
  assert.match(plan.blocked[0], /Data step Bad minutes can't be made/);
  const before = readReleases(ID).releases.length;
  await assert.rejects(publish(ID, { by: BY }), /can't be published|can't be made/);
  assert.equal(readReleases(ID).releases.length, before);
  const cols = await (await database()).query(`SELECT 1 FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'entry' AND column_name = 'minutes'`, [liveSchemaFor(ID)]);
  assert.equal(cols.length, 0, "the new field was not added either");
});

test("data steps are checked: no inputs, records and fields that exist", async () => {
  const { getApp } = await import("../server/apps.ts");
  const { validateDefinition } = await import("../server/umf.ts");
  const { definition } = await getApp(ID);
  const doc = structuredClone(definition) as any;
  const entryRef = doc.extensions["umf.app"].dataSteps[0].steps[0].record;
  doc.extensions["umf.app"].dataSteps.push({ id: "no-record", steps: [{ id: "s", kind: "update", record: { module: entryRef.module, element: "nope" }, where: { language: "umf.app.expr", version: "1", expression: "true", references: [] }, values: [] }] });
  doc.extensions["umf.app"].dataSteps.push({ id: "uses-input", steps: [{ id: "s", kind: "delete", record: entryRef, row: { parameter: "target" } }] });
  const verdict: any = await validateDefinition(doc);
  const codes = verdict.errors.map((e: any) => e.code);
  assert.ok(codes.includes("APP_REF"), codes.join());
  const badId = structuredClone(definition) as any;
  badId.extensions["umf.app"].dataSteps[0].id = "Bad Id";
  assert.equal((await validateDefinition(badId)).valid, false, "a data step id is lowercase with dashes");
  assert.ok(codes.includes("APP_STEP_ROW"), codes.join());
});
