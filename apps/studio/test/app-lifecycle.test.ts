/* An app's use, notices and lifecycle, through the studio's API, as the
   sample organisation's people: use is recorded (building is not), owners see
   who and editors only how many; notices reach the people they are for and
   go when dismissed; archiving makes an app read-only and hides it from the
   catalog, after a notice; purging removes everything once it is archived and
   idle, after the owner types its id; a never-published app is deleted with
   its draft data. */
process.env.STUDIO_PG_MEMORY = "1";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signInAs } from "./sign-in.ts";

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); }); });
const [apiPort, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
process.env.STUDIO_DATA_DIR = join(mkdtempSync(join(tmpdir(), "studio-lifecycle-")), ".data");
process.env.STUDIO_AUTH = "local";
process.env.STUDIO_IDP_PORT = String(idpPort);
process.env.STUDIO_CATALOG_PORT = String(catalogPort);
process.env.STUDIO_PUBLIC_URL = `http://127.0.0.1:${apiPort}`;
// The studio's records (admins, teams) from memory, not a Batten host (test/records-memory.ts).
const { useMemoryRecords, shareAs } = await import("./records-memory.ts");
const records = useMemoryRecords();
const { noticeFields } = await import("../src/app-records.ts");
const { createApi } = await import("../server/api.ts");
const { startOrganisation } = await import("../server/organisation.ts");
const { database, liveSchemaFor, schemaFor } = await import("../server/db.ts");
const org = await startOrganisation();
const api = createApi({ agent: null, auth: org.auth }).listen(apiPort, "127.0.0.1");
await new Promise((r) => api.once("listening", r));
const API = `http://127.0.0.1:${apiPort}`;
after(async () => { api.close(); await org.close(); });

const signIn = (person: string) => signInAs(API, idpPort, person);

const [alex, priya, casey] = [await signIn("alex"), await signIn("priya"), await signIn("casey")];
const CASEY = "casey.brooks";
let ID = "";
const schemaThere = async (s: string) => (await (await database()).query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [s])).length > 0;

test("use is recorded as people use the app, not while it is built; owners see who, editors how many", async () => {
  const made = await alex("POST", "/api/apps", { name: "Desk bookings", kind: "own-data" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  ID = made.body.definition.id;
  const ops = [
    { op: "addRole", args: { id: "lead", name: "Lead" } },
    { op: "setRoleGroups", args: { id: "member", groups: ["*"] } },
    { op: "addRecord", args: { id: "booking", fields: [{ name: "desk" }, { name: "day", type: "date" }] } },
    { op: "addAction", args: { id: "book", record: "booking", kind: "create", inputs: ["desk", "day"], roles: ["member"] } },
    { op: "setIdentities", args: { identities: [{ id: "m1", name: "Mo", roles: ["member"] }] } },
  ];
  assert.equal((await alex("POST", `/api/apps/${ID}/operations`, { operations: ops })).status, 200);
  // Shared as the share dialog does, on Batten.
  const shared = await shareAs(records, "alex", ID, { editors: ["group:litigation"], users: ["group:corporate"] });
  assert.equal(shared.ok, true, JSON.stringify(shared));

  // Alex builds (previews the draft): not use. Casey uses the shared draft: use.
  assert.equal((await alex("GET", `/api/apps/${ID}/runtime/snapshot?as=m1`)).status, 200);
  assert.equal((await casey("GET", `/api/apps/${ID}/runtime/snapshot?as=m1`)).status, 200);
  const booked = await casey("POST", `/api/apps/${ID}/runtime/actions/book`, { as: "m1", params: { desk: "D1", day: "2026-12-08" } });
  assert.equal(booked.status, 200, JSON.stringify(booked.body));

  const pub = await alex("POST", `/api/apps/${ID}/releases`, { channel: "ga" });
  assert.equal(pub.status, 201, JSON.stringify(pub.body));
  // On the release, everyone's use counts, its builders' too.
  assert.equal((await casey("GET", `/api/apps/${ID}/live/snapshot`)).status, 200);
  assert.equal((await casey("GET", `/api/apps/${ID}/live/snapshot`)).status, 200, "a second visit within half an hour is the same visit");
  assert.equal((await casey("POST", `/api/apps/${ID}/live/actions/book`, { params: { desk: "D2", day: "2026-12-09" } })).status, 200);
  assert.equal((await alex("GET", `/api/apps/${ID}/live/snapshot`)).status, 200);

  const a = await alex("GET", `/api/apps/${ID}/activity`);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const u = a.body.usage;
  assert.equal(u.people30, 2);
  assert.equal(u.people7, 2);
  assert.equal(u.visits30, 3, "casey's draft visit, casey's release visit, alex's release visit");
  assert.equal(u.changes30, 2);
  assert.deepEqual(u.releases.map((r: any) => [r.release, r.people]), [[1, 2], [0, 1]]);
  assert.equal(u.days.length, 30);
  assert.equal(u.people.length, 2, "the owner sees who");
  assert.ok(u.people.some((p: any) => p.person.startsWith(CASEY)));
  assert.equal(a.body.data.live.rows, 1);
  assert.equal(a.body.data.live.tables[0].record, "booking");
  assert.ok(a.body.data.live.bytes > 0);

  const asEditor = await priya("GET", `/api/apps/${ID}/activity`);
  assert.equal(asEditor.status, 200);
  assert.equal(asEditor.body.usage.people30, 2);
  assert.equal(asEditor.body.usage.people, undefined, "an editor sees how many, not who");
  assert.equal((await casey("GET", `/api/apps/${ID}/activity`)).status, 403);

  const catalog = await casey("GET", "/api/apps");
  assert.equal(catalog.body.apps.find((x: any) => x.id === ID).peopleThisMonth, 2);
});

test("notices reach the people they are for, between their dates, until dismissed; those who change the app post them", async () => {
  // Posted, dismissed and removed on Batten as the pages do (src/app-records.ts); read through the studio's API.
  const post = async (person: string, input: any) => {
    const id = crypto.randomUUID();
    const r = await records.run(person, "post-notice", { id, app: ID, ...noticeFields(input) });
    return r.ok ? { ok: true as const, id } : r;
  };
  const lead = await post("alex", { tone: "info", message: "Leads: review bookings Fridays", audience: { roles: ["lead"] } });
  assert.equal(lead.ok, true, JSON.stringify(lead));
  const all = await post("priya", { tone: "warning", title: "Desks move", message: "Floor 3 closes next week", dismissible: true });
  assert.equal(all.ok, true, "an editor posts too");
  const later = await post("alex", { message: "Not yet", startsAt: new Date(Date.now() + 86_400_000).toISOString() });
  assert.equal(later.ok, true);
  const byCasey: any = await post("casey", { message: "Hi" });
  assert.equal(byCasey.ok, false, "only those who may change the app post");
  assert.equal(((await post("alex", { message: "x", startsAt: "2026-12-10", endsAt: "2026-12-09" })) as any).code, "ENDS_BEFORE_START");
  assert.equal(((await post("alex", { message: "  " })) as any).code, "REQUIRED", "a message of spaces is no message");

  const seen = await casey("GET", `/api/apps/${ID}/notices`);
  assert.deepEqual(seen.body.notices.map((n: any) => n.message), ["Floor 3 closes next week"], "not the leads' notice, not the future one");
  assert.equal((await records.run("casey", "dismiss-notice", { id: crypto.randomUUID(), notice: (all as any).id })).ok, true);
  assert.equal(((await records.run("casey", "dismiss-notice", { id: crypto.randomUUID(), notice: (all as any).id })) as any).code, "DISMISSED");
  assert.deepEqual((await casey("GET", `/api/apps/${ID}/notices`)).body.notices, []);
  const manage = await alex("GET", `/api/apps/${ID}/notices?all`);
  assert.equal(manage.body.notices.length, 3);
  assert.equal(manage.body.notices.find((n: any) => n.id === (later as any).id).current, false);
  assert.equal((await records.run("alex", "remove-notice", { target: (all as any).id })).ok, true);
  assert.equal((await records.run("alex", "remove-notice", { target: (later as any).id })).ok, true);
  const left = await records.snapshot("studio-server");
  assert.equal(left.app_notice.length, 1);
  assert.equal((left.notice_dismissal ?? []).length, 0, "a notice's dismissals go with it");
});

test("archiving: a notice first, then read-only and out of the catalog; restoring undoes it", async () => {
  assert.equal((await priya("POST", `/api/apps/${ID}/archive`, {})).status, 403, "only the owner archives");
  const soon = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const planned = await alex("POST", `/api/apps/${ID}/archive`, { at: soon, reason: "Replaced by the new booking tool." });
  assert.equal(planned.status, 200, JSON.stringify(planned.body));
  assert.equal(planned.body.state, "archiving");
  const warned = (await casey("GET", `/api/apps/${ID}/notices`)).body.notices;
  assert.equal(warned.length, 1, JSON.stringify(warned));
  assert.match(warned[0].title, /will be archived on/);
  assert.equal((await casey("POST", `/api/apps/${ID}/live/actions/book`, { params: { desk: "D3", day: "2026-12-10" } })).status, 200, "still usable until then");

  const now = await alex("POST", `/api/apps/${ID}/archive`, { reason: "Replaced by the new booking tool." });
  assert.equal(now.body.state, "archived");
  const refused = await casey("POST", `/api/apps/${ID}/live/actions/book`, { params: { desk: "D4", day: "2026-12-11" } });
  assert.equal(refused.status, 423);
  assert.equal(refused.body.code, "ARCHIVED");
  assert.equal((await alex("POST", `/api/apps/${ID}/operations`, { operations: [{ op: "setIdentity", args: { description: "x" } }] })).status, 423);
  assert.equal((await alex("POST", `/api/apps/${ID}/releases`, {})).status, 423);
  assert.equal((await casey("GET", `/api/apps/${ID}/live/snapshot`)).status, 200, "still readable");
  const shown = (await casey("GET", `/api/apps/${ID}/notices`)).body.notices;
  assert.equal(shown[0].title, "This app is archived");
  assert.equal(shown[0].dismissible, false);
  assert.ok(!(await casey("GET", "/api/apps")).body.apps.some((x: any) => x.id === ID), "hidden from the catalog");
  assert.equal((await alex("GET", "/api/apps")).body.apps.find((x: any) => x.id === ID).lifecycle.state, "archived", "its owner still sees it");

  assert.equal((await alex("POST", `/api/apps/${ID}/restore`, {})).body.state, "active");
  assert.deepEqual((await casey("GET", `/api/apps/${ID}/notices`)).body.notices, [], "the archive notice went with it");
  assert.equal((await casey("POST", `/api/apps/${ID}/live/actions/book`, { params: { desk: "D4", day: "2026-12-11" } })).status, 200);
});

test("purging: only archived and idle, only the owner, only with its id typed; then everything is gone", async () => {
  assert.equal((await alex("POST", `/api/apps/${ID}/purge`, { confirm: ID })).body.code, "NOT_PURGEABLE", "not archived");
  await alex("POST", `/api/apps/${ID}/archive`, {});
  const early = await alex("POST", `/api/apps/${ID}/purge`, { confirm: ID });
  assert.equal(early.status, 409, "archived, but used today");
  assert.match(early.body.message, /30 days/);

  process.env.STUDIO_PURGE_AFTER_DAYS = "0";
  try {
    assert.equal((await alex("GET", `/api/apps/${ID}/activity`)).body.purge.canPurge, true);
    assert.equal((await priya("POST", `/api/apps/${ID}/purge`, { confirm: ID })).status, 403);
    assert.equal((await alex("POST", `/api/apps/${ID}/purge`, { confirm: "desk bookings" })).body.code, "CONFIRM_PURGE");
    const roleNames = async () => (await (await database()).query<{ rolname: string }>(`SELECT rolname FROM pg_roles WHERE rolname LIKE $1 OR rolname LIKE $2`, [`${schemaFor(ID)}\\_%`, `${liveSchemaFor(ID)}\\_%`])).map((r) => r.rolname);
    assert.ok((await roleNames()).length > 0);
    const purged = await alex("POST", `/api/apps/${ID}/purge`, { confirm: ID });
    assert.equal(purged.status, 200, JSON.stringify(purged.body));
    assert.deepEqual(purged.body.schemas.sort(), [liveSchemaFor(ID), schemaFor(ID)].sort());
    assert.deepEqual(purged.body.kept, []);
    assert.equal(await schemaThere(liveSchemaFor(ID)), false);
    assert.equal(await schemaThere(schemaFor(ID)), false);
    assert.deepEqual(await roleNames(), []);
    assert.equal((await alex("GET", `/api/apps/${ID}`)).status, 404);
    const [usage] = await (await database()).query<any>(`SELECT count(*) AS n FROM "studio"."app_usage" WHERE "app_id" = $1`, [ID]);
    assert.equal(Number(usage.n), 0);
  } finally {
    delete process.env.STUDIO_PURGE_AFTER_DAYS;
  }
});

test("an app never published is deleted in one step, with its draft data", async () => {
  const made = await alex("POST", "/api/apps", { name: "Scratch", kind: "own-data" });
  const id = made.body.definition.id;
  await alex("POST", `/api/apps/${id}/operations`, { operations: [{ op: "addRecord", args: { id: "note", fields: [{ name: "text" }] } }] });
  assert.equal(await schemaThere(schemaFor(id)), true);
  assert.equal((await priya("DELETE", `/api/apps/${id}`)).status, 404, "not shared with them");
  assert.equal((await alex("DELETE", `/api/apps/${id}`)).status, 204);
  assert.equal(await schemaThere(schemaFor(id)), false);
});
