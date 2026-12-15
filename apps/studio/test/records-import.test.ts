/* What each app kept on the studio's server before it moved to the studio's
   Batten host is brought in once, as the studio: its notices (notices.json) with
   who dismissed which (studio.notice_dismissals), its paused schedules
   (studio.schedule_state), and its releases with their channels and release
   groups (releases.json). The notices file is kept, renamed; the paused flag is
   cleared once Batten has the pause. Running the imports again brings in nothing.

   And the Releases and Notices pages' changes (src/app-records.ts): a form that
   says the whole list is saved as the changes from what Batten has. */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-records-import-"));
const { useMemoryRecords } = await import("./records-memory.ts");
const records = useMemoryRecords();
const { fresh, rowsOf, useRecords } = await import("../server/records.ts");
const { registerApp } = await import("../server/sharing.ts");
const { dirOf } = await import("../server/apps.ts");
const { database } = await import("../server/db.ts");
const { importNotices, readNotices } = await import("../server/notices.ts");
const { importPauses, scheduleStatus } = await import("../server/schedules.ts");
const { importReleases, readReleases } = await import("../server/releases.ts");
const { channelSteps, groupSteps, noticeFields } = await import("../src/app-records.ts");

useRecords(true);
const ID = "app.old-notices";
const PRIYA = "priya.shah@harborvale.example";

test("an app's notices and who dismissed them are brought in once; the file is kept", async () => {
  await fresh();
  await registerApp(ID, { owner: PRIYA });
  mkdirSync(dirOf(ID), { recursive: true });
  writeFileSync(join(dirOf(ID), "notices.json"), JSON.stringify([
    { id: "n1", tone: "warning", title: "Desks move", message: "Floor 3 closes", audience: { everyone: true }, dismissible: true, by: PRIYA, at: "2026-12-01T10:00:00Z" },
    { id: "n2", tone: "info", message: "Leads only", audience: { roles: ["lead"], groups: ["litigation"] }, dismissible: false, by: PRIYA, at: "2026-12-02T10:00:00Z", startsAt: "2026-12-03T00:00:00Z" },
    { id: "n3", tone: "info", message: "   ", by: PRIYA, at: "2026-12-02T10:00:00Z" },
  ]));
  const db = await database();
  await db.exec(`CREATE SCHEMA IF NOT EXISTS "studio"; CREATE TABLE IF NOT EXISTS "studio"."notice_dismissals" ("app_id" text, "notice_id" text, "person" text, "at" timestamptz)`);
  await db.query(`INSERT INTO "studio"."notice_dismissals" VALUES ($1, 'n1', 'casey.brooks@harborvale.example', '2026-12-05T09:00:00Z')`, [ID]);

  await importNotices([ID]);
  const notices = readNotices(ID);
  assert.deepEqual(notices.map((n) => n.id).sort(), ["n1", "n2"], "one with no message is left out");
  const n2 = notices.find((n) => n.id === "n2")!;
  assert.deepEqual(n2.audience, { roles: ["lead"], groups: ["litigation"] });
  assert.equal(n2.dismissible, false);
  assert.equal(Date.parse(n2.startsAt!), Date.parse("2026-12-03T00:00:00Z"));
  assert.deepEqual(rowsOf("notice_dismissal").map((d) => [d.notice, d.person]), [["n1", "casey.brooks@harborvale.example"]]);
  assert.ok(!existsSync(join(dirOf(ID), "notices.json")) && existsSync(join(dirOf(ID), "notices.imported.json")), "the file is kept, renamed");
  await importNotices([ID]);
  assert.equal(rowsOf("app_notice").length, 2, "only once");
});

test("a paused schedule is paused on Batten, and no longer marked on the server", async () => {
  const db = await database();
  await scheduleStatus(ID, { extensions: {} } as any); // makes the schedules' tables
  await db.query(`INSERT INTO "studio"."schedule_state" ("app_id", "schedule_id", "checked_at", "paused", "paused_by") VALUES ($1, 'friday', now(), true, $2), ('app.unregistered', 'daily', now(), true, $2)`, [ID, PRIYA]);
  await importPauses([ID, "app.unregistered"]);
  assert.deepEqual(rowsOf("schedule_pause").map((p) => [p.app, p.schedule]), [[ID, "friday"]]);
  const [left] = await db.query<any>(`SELECT "paused" FROM "studio"."schedule_state" WHERE "app_id" = $1`, [ID]);
  assert.equal(left.paused, false);
  await importPauses([ID]);
  assert.equal(rowsOf("schedule_pause").length, 1, "only once");
});

test("an app's releases, channels and release groups are brought in once", async () => {
  const release = (n: number) => ({ release: n, version: n, at: `2026-12-0${n}T10:00:00Z`, by: PRIYA, note: "", digest: "", changes: [], warnings: [] });
  writeFileSync(join(dirOf(ID), "releases.json"), JSON.stringify({ releases: [release(1), release(2)], channels: { alpha: 2, beta: 9, ga: 1 }, groups: { alpha: ["user:casey.brooks@harborvale.example", "not a principal"], beta: ["group:finance"] } }));
  await importReleases([ID], (p) => p.startsWith("user:") || p.startsWith("group:"));
  const state = readReleases(ID);
  assert.deepEqual(state.channels, { alpha: 2, beta: null, ga: 1 }, "a channel on a release there isn't is left out");
  assert.deepEqual(state.groups, { alpha: ["user:casey.brooks@harborvale.example"], beta: ["group:finance"] });
  assert.equal(rowsOf("app_release").length, 2);
  await importReleases([ID], () => true);
  assert.equal(rowsOf("app_release").length, 2, "only once");
});

test("the Releases page saves a whole form as the changes from what Batten has", async () => {
  const run = async (steps: Array<[string, Record<string, unknown>]>) => {
    for (const [action, inputs] of steps) assert.equal((await records.run("priya", action, inputs)).ok, true, action);
    await fresh();
  };
  const channels = channelSteps(ID, rowsOf("release_channel"), { alpha: 1, beta: 2, ga: null });
  assert.deepEqual(channels.map(([a]) => a), ["move-channel", "put-channel", "clear-channel"]);
  await run(channels);
  assert.deepEqual(readReleases(ID).channels, { alpha: 1, beta: 2, ga: null });
  assert.deepEqual(channelSteps(ID, rowsOf("release_channel"), { alpha: 1, beta: 2, ga: null }), [], "nothing to change");

  const groups = groupSteps(ID, rowsOf("release_group_member"), { alpha: ["user:Casey.Brooks@harborvale.example", "group:litigation"], beta: [] });
  assert.deepEqual(groups.map(([a]) => a), ["add-release-group-member", "remove-release-group-member"], "the same person in other letters is the same; new ones first");
  await run(groups);
  assert.deepEqual(readReleases(ID).groups, { alpha: ["user:casey.brooks@harborvale.example", "group:litigation"], beta: [] });
});

test("a notice's form: a new one leaves out what is empty, a change clears it", () => {
  const input = { message: " Hello ", title: "", audience: { roles: ["lead"] } } as any;
  assert.deepEqual(noticeFields(input), { tone: "info", message: "Hello", audience_roles: "lead", dismissible: true });
  assert.deepEqual(noticeFields(input, true), { tone: "info", message: "Hello", title: null, starts_at: null, ends_at: null, audience_roles: "lead", audience_groups: null, dismissible: true });
  assert.equal((noticeFields({ message: "x", audience: { everyone: true } } as any) as any).audience_roles, undefined);
});
