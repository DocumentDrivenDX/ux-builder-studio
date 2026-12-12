/* Releases keep live data: publishing creates the live schema; changing the
   data model and publishing again migrates it without losing a row; changes
   that would lose data are refused with nothing applied; every change is in
   the audit trail; channels decide who gets which release. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-releases-"));
const { applyOperations, createAppRecord, getApp, getVersion, restoreVersion } = await import("../server/apps.ts");
const { appStore, database, liveSchemaFor, readAudit, schemaFor } = await import("../server/db.ts");
const { planRelease, publish, readReleases, releaseDefinition, releaseFor, setChannels, setReleaseGroups, liveRoles, identityRecord } = await import("../server/releases.ts");
const { planSteps, parseTable } = await import("../server/migrate.ts");
const { indexDefinition, readSnapshot, runAction } = await import("@ux-builder/app-definition");

const ID = "app.hours";
const wes = { id: "1", name: "Wes", email: "wes@example.com", groups: ["staff"], builder: true };
const ana = { id: "2", name: "Ana", email: "ana@example.com", groups: ["staff"], builder: false };
const bo = { id: "3", name: "Bo", email: "bo@example.com", groups: ["contractors"], builder: false };
const access = { owner: wes.email, editors: [], users: ["group:staff", "user:bo@example.com"], roles: { lead: ["user:ana@example.com"] } };

const v1 = [
  { op: "addRole", args: { id: "lead", name: "Lead" } },
  { op: "setRoleGroups", args: { id: "member", groups: ["*"] } },
  { op: "addRecord", args: { id: "person", title: "Person", fields: [{ name: "name" }, { name: "email", type: "email" }] } },
  { op: "addRecord", args: { id: "entry", title: "Entry", fields: [{ name: "hours", type: "hours" }, { name: "note", required: false }, { name: "billable", type: "boolean" }] } },
  { op: "addRelationship", args: { from: "entry", to: "person" } },
  { op: "setIdentities", args: { record: "person", identities: [{ id: "p1", name: "Pat", roles: ["member"], key: "p1" }] } },
  { op: "setSamples", args: { record: "person", rows: [{ id: "p1", name: "Pat", email: "pat@example.com" }] } },
  { op: "addAction", args: { id: "log-time", name: "Log time", record: "entry", kind: "create", inputs: ["hours", "note", "billable", "person_id"], optional: ["note"], roles: ["member"] } },
  { op: "addAction", args: { id: "add-person", name: "Add person", record: "person", kind: "create", inputs: ["name", "email"], roles: ["lead", "member"] } },
];

const live = (doc: any, release: number, actor = { email: wes.email, name: wes.name, roles: ["member"] }, action?: string) =>
  appStore(doc, { schema: liveSchemaFor(ID), release, actor, action });

test("the first release creates the live data, empty, and keeps the draft's sample data apart", async () => {
  await createAppRecord({ id: ID, name: "Hours", kind: "own-data" });
  await applyOperations(ID, v1);
  const plan = await planRelease(ID);
  assert.equal(plan.migration.first, true);
  assert.deepEqual(plan.blocked, []);
  const { release } = await publish(ID, { by: wes.email, note: "First" });
  assert.equal(release.release, 1);
  const doc = releaseDefinition(ID, 1);
  const idx = indexDefinition(doc);
  const draft = await readSnapshot(idx, appStore(doc), { id: "p1", name: "Pat", roles: ["member"], key: "p1" }, {});
  assert.equal(draft.records.person.length, 1, "the draft has its sample person");
  const store = live(doc, 1);
  assert.deepEqual(await store.all("person"), [], "live data starts empty");
  const added = await runAction(idx, live(doc, 1, undefined, "add-person"), { id: "me", name: "Wes", roles: ["member"] }, "add-person", { name: "Wes", email: wes.email });
  assert.equal(added.ok, true, JSON.stringify(added));
  const people = await store.all("person");
  const logged = await runAction(idx, live(doc, 1, undefined, "log-time"), { id: "me", name: "Wes", roles: ["member"], key: String(people[0].id) }, "log-time", { hours: 7.5, billable: true, person_id: String(people[0].id), note: "Discovery" });
  assert.equal(logged.ok, true, JSON.stringify(logged));
  assert.equal((await store.all("entry")).length, 1);
});

test("every change is in the audit trail: who, which action, the release, before and after", async () => {
  const entries = await readAudit(liveSchemaFor(ID));
  assert.equal(entries.length, 2);
  const [entry, person] = entries;
  assert.equal(entry.record, "entry");
  assert.equal(entry.change, "insert");
  assert.equal(entry.action, "log-time");
  assert.equal(entry.release, 1);
  assert.equal(entry.actor.email, wes.email);
  assert.equal(entry.after?.hours, 7.5);
  assert.equal(entry.before, null);
  assert.equal(person.record, "person");
  const doc = releaseDefinition(ID, 1);
  const [row] = await live(doc, 1).all("entry");
  await live(doc, 1, undefined, "fix").update("entry", String(row.id), { hours: 8 });
  const [changed] = await readAudit(liveSchemaFor(ID), { record: "entry", key: String(row.id) });
  assert.equal(changed.change, "update");
  assert.equal(changed.before?.hours, 7.5);
  assert.equal(changed.after?.hours, 8);
  // Seeding the draft's samples writes no audit rows.
  assert.deepEqual(await readAudit(schemaFor(ID), { record: "person" }), []);
});

test("a new record, a new field and a retired field migrate the live data without losing a row", async () => {
  await applyOperations(ID, [
    { op: "addRecord", args: { id: "project", title: "Project", fields: [{ name: "code" }] } },
    { op: "addField", args: { record: "entry", field: { name: "task", required: false } } },
    { op: "addField", args: { record: "entry", field: { name: "approved", type: "boolean" } } },
    { op: "removeAction", args: { id: "log-time" } },
    { op: "removeField", args: { record: "entry", name: "note" } },
    { op: "addAction", args: { id: "log-time", name: "Log time", record: "entry", kind: "create", inputs: ["hours", "task", "billable", "approved", "person_id"], optional: ["task"], roles: ["member"] } },
  ]);
  const plan = await planRelease(ID);
  assert.equal(plan.migration.first, false);
  assert.deepEqual(plan.blocked, []);
  assert.ok(plan.migration.changes.some((c) => c.startsWith("New table project")), plan.migration.changes.join("; "));
  assert.ok(plan.migration.changes.some((c) => c.startsWith("New field entry.task")));
  assert.ok(plan.migration.warnings.some((w) => w.startsWith("entry.note is retired")));
  assert.ok(!plan.migration.statements.some((s) => /DROP (TABLE|COLUMN|SCHEMA)/.test(s.sql)), "nothing that holds data is dropped");
  const { release } = await publish(ID, { by: wes.email, channel: "alpha" });
  assert.equal(release.release, 2);
  const doc = releaseDefinition(ID, 2);
  const [row] = await live(doc, 2).all("entry");
  assert.equal(row.hours, 8, "the row is still there");
  assert.equal(row.task, null, "the new field is empty on rows already there");
  assert.equal(row.approved, false, "a new yes/no field is no on rows already there");
  const kept = await (await database()).query<any>(`SELECT "note" FROM "${liveSchemaFor(ID)}"."entry"`);
  assert.equal(kept[0].note, "Discovery", "the retired field's values stay in the database");
  // The older release still writes its rows beside the newer one.
  const old = releaseDefinition(ID, 1);
  const people = await live(old, 1).all("person");
  const r = await runAction(indexDefinition(old), live(old, 1, undefined, "log-time"), { id: "me", name: "Wes", roles: ["member"] }, "log-time", { hours: 1, billable: false, person_id: String(people[0].id), note: "Old release" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const p3 = await planRelease(ID);
  assert.equal(p3.upToDate, true);
  assert.deepEqual(p3.migration.statements, [], "nothing more to do");
});

test("a change that would lose data is refused, and nothing is applied", async () => {
  await applyOperations(ID, [{ op: "updateField", args: { record: "entry", name: "hours", changes: { type: "date" } } }]);
  const plan = await planRelease(ID);
  assert.ok(plan.blocked.some((b) => b.startsWith("entry.hours changes type")), plan.blocked.join("; "));
  await assert.rejects(publish(ID, { by: wes.email }), (e: any) => e.code === "RELEASE_BLOCKED");
  assert.equal(readReleases(ID).releases.length, 2);
  const rows = await (await database()).query<any>(`SELECT "release" FROM "${liveSchemaFor(ID)}"."_migrations" ORDER BY 1`);
  assert.deepEqual(rows.map((x) => Number(x.release)), [1, 2]);
  await applyOperations(ID, [{ op: "updateField", args: { record: "entry", name: "hours", changes: { type: "hours" } } }]);
});

test("a failing check blocks publishing; restoring the version before it, as a new version, brings the app back", async () => {
  const before = await getApp(ID);
  await applyOperations(ID, [{ op: "putCheck", args: { id: "nobody-logs", title: "Nobody logs time", steps: [{ as: "p1", action: "log-time", params: { hours: 1, billable: true, approved: false, person_id: "p1" }, outcome: "refused" }] } }]);
  const plan = await planRelease(ID);
  assert.deepEqual(plan.checks.failing.map((c) => c.id), ["nobody-logs"]);
  assert.ok(plan.blocked.some((b) => b.includes("Nobody logs time")), plan.blocked.join("; "));
  await assert.rejects(publish(ID, { by: wes.email }), (e: any) => e.code === "RELEASE_BLOCKED");
  assert.equal(readReleases(ID).releases.length, 2);

  const back = await restoreVersion(ID, before.version, wes.email);
  assert.equal(back.version, before.version + 2);
  assert.equal(back.history.at(-1)!.summary, `Restored version ${before.version}`);
  assert.deepEqual((await getApp(ID)).definition, before.definition);
  assert.equal((await getVersion(ID, before.version + 1)).extensions["umf.app"].checks.length, 1, "what was replaced is still in the history");
  assert.deepEqual((await planRelease(ID)).blocked, []);
});

test("channels: alpha people and editors get alpha, everyone the app is shared with gets GA", async () => {
  await setReleaseGroups(ID, { alpha: ["user:ana@example.com"] }, () => true);
  await setChannels(ID, { alpha: 2, ga: 1 });
  const state = readReleases(ID);
  assert.deepEqual(releaseFor(wes as any, access, state), { channel: "alpha", release: 2 }, "the owner gets alpha");
  assert.deepEqual(releaseFor(ana as any, access, state), { channel: "alpha", release: 2 });
  assert.deepEqual(releaseFor(bo as any, access, state), { channel: "ga", release: 1 });
  assert.equal(releaseFor({ ...bo, email: "x@example.com", groups: [] } as any, access, state), null, "not shared, not in a group: nothing");
  assert.equal(releaseFor(ana as any, { ...access, damaged: true }, state), null, "nor anything, when the app's sharing can't be read");
  await setChannels(ID, { ga: null });
  assert.equal(releaseFor(bo as any, access, readReleases(ID)), null, "nothing on GA yet");
  await assert.rejects(setChannels(ID, { beta: 9 }), (e: any) => e.code === "RELEASE_NOT_FOUND");
});

test("roles on live data: the definition's groups and the owner's assignments, together", async () => {
  const doc = (await getApp(ID)).definition;
  assert.deepEqual(liveRoles(ana as any, doc, access).sort(), ["lead", "member"]);
  assert.deepEqual(liveRoles(bo as any, doc, access), ["member"]);
  assert.deepEqual(identityRecord(doc), { record: "person", emailField: "email", keyName: "id" });
});

test("UMF's table SQL is read column by column", () => {
  const t = parseTable(`CREATE TABLE "s"."rate" (\n  "id" pg_catalog."text" COLLATE pg_catalog."C" NOT NULL,\n  "hourly_rate" pg_catalog."numeric"(12,2) NOT NULL,\n  "note" pg_catalog."text",\n  CONSTRAINT "umf_k_1" PRIMARY KEY ("id"),\n  CONSTRAINT "umf_d_2" CHECK ("hourly_rate" NOT IN ('NaN'::pg_catalog.numeric, 'Infinity'::pg_catalog.numeric))\n)`);
  assert.ok(t);
  assert.deepEqual([...t!.columns.keys()], ["id", "hourly_rate", "note"]);
  assert.equal(t!.columns.get("hourly_rate")!.type, `pg_catalog."numeric"(12,2)`);
  assert.equal(t!.columns.get("note")!.notNull, false);
  assert.deepEqual([...t!.constraints.keys()], ["umf_k_1", "umf_d_2"]);
  const key = planSteps("s", [{ id: "1", kind: "table", sql: t!.sql }], [{ id: "1", kind: "table", sql: t!.sql.replace(`PRIMARY KEY ("id")`, `PRIMARY KEY ("note")`) }]);
  assert.ok(key.blocked.some((b) => b.startsWith("rate's key changes")));
});
