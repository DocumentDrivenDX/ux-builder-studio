/* Schedules and messages to people (umf.app schedules, channels and the
   notify step; Batten batten.jobs.schedules/1 and batten.notify/1).

   An app declares a channel with a template, an action whose notify step
   messages every person whose week is short, and a schedule that runs it on
   Fridays at 16:00 in New York, as the app with the admin role. On the draft
   the builder can run the schedule now on the sample data: each sample
   person it names gets the message in their inbox, and someone who is not
   one of the sample people is refused. Published, the studio fires it on the
   live data at the right instant, once however often it looks, never while
   it is paused; the run is recorded with what it sent. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-schedules-"));
const { applyOperations, createAppRecord, getApp } = await import("../server/apps.ts");
const { publish } = await import("../server/releases.ts");
const { appStore, liveSchemaFor } = await import("../server/db.ts");
const { inboxOf } = await import("../server/notifications.ts");
const { scheduleStatus, tick, tryScheduleOnDraft } = await import("../server/schedules.ts");
// Pauses are on the studio's Batten host (record schedule_pause): here its records from memory.
const { useMemoryRecords } = await import("./records-memory.ts");
const { fresh, useRecords } = await import("../server/records.ts");
const { registerApp } = await import("../server/sharing.ts");
const records = useMemoryRecords();
useRecords(true);
/* Pause or resume as the Schedules page does (src/app-records.ts), as the studio. */
const setPaused = async (appId: string, schedule: string, paused: boolean) => {
  if (paused) assert.equal((await records.run("studio-server", "pause-schedule", { id: crypto.randomUUID(), app: appId, schedule })).ok, true);
  else {
    const row = ((await records.snapshot("studio-server")).schedule_pause ?? []).find((r) => r.app === appId && r.schedule === schedule)!;
    assert.equal((await records.run("studio-server", "resume-schedule", { target: String(row.id) })).ok, true);
  }
  await fresh();
};
const { battenRequirements, indexDefinition, runChecks } = await import("@ux-builder/app-definition");

const ID = "app.reminders";
const at = (iso: string) => Date.parse(iso);
const refused = async (ops: any[]) => {
  try {
    await applyOperations(ID, ops);
  } catch (e: any) {
    return { message: e.message, code: e.code, details: e.details };
  }
  assert.fail("the change was saved");
};

const short = { "<": [{ sum: [{ filter: [{ rows: ["entry"] }, { "==": [{ var: "row.person_id" }, { var: "outer.id" }] }] }, "hours"] }, 40] };

test("an app declares a channel, a notify step and a schedule", async () => {
  await createAppRecord({ id: ID, name: "Reminders", kind: "own-data" });
  await registerApp(ID, { owner: "ada@example.com" });
  const built: any = await applyOperations(ID, [
    { op: "addRole", args: { id: "admin", name: "Administrator" } },
    { op: "addRecord", args: { id: "person", fields: [{ name: "name" }, { name: "email", type: "email" }] } },
    { op: "addRecord", args: { id: "entry", fields: [{ name: "person_id" }, { name: "day", type: "date" }, { name: "hours", type: "hours" }] } },
    { op: "putChannel", args: { id: "reminders", kind: "email", title: "Timesheet reminders", templates: [{ id: "short-week", subject: "Your timesheet", text: "Hi $name, you have $hours hours this week." }] } },
    { op: "addAction", args: { id: "send-reminders", name: "Send reminders", record: "person", kind: "steps", roles: ["admin"], steps: [
      { id: "remind", do: "notify", record: "person", where: short, channel: "reminders", template: "short-week", to: { var: "row.email" }, values: { name: { var: "row.name" }, hours: { sum: [{ filter: [{ rows: ["entry"] }, { "==": [{ var: "row.person_id" }, { var: "outer.id" }] }] }, "hours"] } } },
    ] } },
    { op: "putSchedule", args: { id: "friday-reminder", title: "Friday reminder", action: "send-reminders", when: "0 16 * * 5", timezone: "America/New_York", role: "admin" } },
    { op: "setSamples", args: { record: "person", rows: [{ id: "p-lee", name: "Lee", email: "lee@example.com" }, { id: "p-sam", name: "Sam", email: "sam@example.com" }, { id: "p-kim", name: "Kim", email: "kim@example.com" }] } },
    { op: "setSamples", args: { record: "entry", rows: [{ id: "e1", person_id: "p-lee", day: "2026-12-07", hours: 40 }, { id: "e2", person_id: "p-sam", day: "2026-12-07", hours: 8 }] } },
    { op: "setIdentities", args: { record: "person", clock: "2026-12-11T15:00:00Z", identities: [{ id: "lee", name: "Lee", email: "lee@example.com", key: "p-lee", roles: ["member"] }, { id: "sam", name: "Sam", email: "sam@example.com", key: "p-sam", roles: ["member"] }, { id: "ada", name: "Ada", email: "ada@example.com", roles: ["admin"] }] } },
    { op: "putCheck", args: { id: "reminds-short-weeks", title: "Everyone with a short week is reminded", steps: [{ as: "ada", action: "send-reminders", notified: 2 }, { as: "lee", action: "send-reminders", outcome: "refused" }] } },
  ]);
  assert.deepEqual(built.verdict.errors, []);
  const { definition } = await getApp(ID);
  const checks = await runChecks(definition, {});
  assert.equal(checks.failed, 0, JSON.stringify(checks.checks));
  // In Batten's terms: a schedules requirement and a channels requirement.
  const { requires } = battenRequirements(definition);
  const sched = requires.find((r: any) => r.interface.id === "batten.jobs.schedules");
  assert.deepEqual(sched?.settings, { schedules: [{ id: "friday-reminder", function: "send-reminders", when: "0 16 * * 5", timezone: "America/New_York", catch_up: "none" }] });
  const notify = requires.find((r: any) => r.interface.id === "batten.notify");
  assert.deepEqual(notify?.settings, { channels: [{ id: "reminders", kind: "email", templates: ["short-week"] }] });
});

test("validation refuses schedules and messages that can't work", async () => {
  assert.match(JSON.stringify(await refused([{ op: "putSchedule", args: { id: "bad", action: "send-reminders", when: "0 16 * * FRI", timezone: "America/New_York", role: "admin" } }])), /names such as MON/);
  assert.match(JSON.stringify(await refused([{ op: "putSchedule", args: { id: "bad", action: "send-reminders", when: "0 16 * * 5", timezone: "Mars/Olympus", role: "admin" } }])), /time zone/);
  assert.match(JSON.stringify(await refused([{ op: "putSchedule", args: { id: "bad", action: "send-reminders", when: "0 16 * * 5", timezone: "UTC", role: "nobody" } }])), /nobody/);
  assert.match(JSON.stringify(await refused([{ op: "addAction", args: { id: "bad-notify", record: "person", kind: "steps", roles: ["admin"], steps: [{ do: "notify", record: "person", where: true, channel: "reminders", template: "short-week", to: { var: "row.email" }, values: { name: { var: "row.name" } } }] } }])), /\$hours/);
  assert.match(JSON.stringify(await refused([{ op: "addAction", args: { id: "bad-notify", record: "person", kind: "steps", roles: ["admin"], steps: [{ do: "notify", record: "person", where: true, channel: "reminders", template: "nope", to: { var: "row.email" }, values: {} }] } }])), /nope/);
});

test("on the draft, a schedule runs now on the sample data and its messages reach the sample people", async () => {
  const r = await tryScheduleOnDraft(ID, "friday-reminder");
  assert.equal(r.ok, true);
  // Sam (8 hours) is one of the sample people; Kim (0 hours) is in the sample rows but is not one of them, so is refused.
  assert.equal(r.delivery.sent, 1);
  assert.deepEqual(r.delivery.refused.map((x: any) => x.to), ["kim@example.com"]);
  const sam = await inboxOf(ID, "draft", "sam");
  assert.equal(sam.unread, 1);
  assert.equal(sam.messages[0].body, "Hi Sam, you have 8 hours this week.");
  assert.equal(sam.messages[0].subject, "Your timesheet");
  assert.equal((await inboxOf(ID, "draft", "lee")).messages.length, 0);
  // Nothing reached the live inbox.
  assert.equal((await inboxOf(ID, "live", "sam@example.com")).messages.length, 0);
});

test("published, it fires on the live data at its instant, once, and not while paused", async () => {
  await publish(ID, { by: "ada@example.com" });
  const { definition } = await getApp(ID);
  const store = appStore(definition, { schema: liveSchemaFor(ID), audit: false });
  await store.insert("person", { id: "p-sam", name: "Sam", email: "sam@example.com" });
  await store.insert("person", { id: "p-lee", name: "Lee", email: "lee@example.com" });
  await store.insert("entry", { id: "e1", person_id: "p-lee", day: "2026-12-07", hours: 40 });
  await store.insert("entry", { id: "e2", person_id: "p-sam", day: "2026-12-07", hours: 12 });

  assert.equal(await tick(at("2026-12-11T20:58:00Z")), 0, "first sight starts the clock");
  assert.equal(await tick(at("2026-12-11T20:59:30Z")), 0, "15:59 in New York");
  assert.equal(await tick(at("2026-12-11T21:00:20Z")), 1, "16:00 in New York");
  assert.equal(await tick(at("2026-12-11T21:00:40Z")), 0, "the same firing never fires twice");
  const sam = await inboxOf(ID, "live", "sam@example.com");
  assert.equal(sam.messages.length, 1);
  assert.equal(sam.messages[0].body, "Hi Sam, you have 12 hours this week.");
  assert.equal(sam.messages[0].sender, "Friday reminder");
  assert.equal((await inboxOf(ID, "live", "lee@example.com")).messages.length, 0);

  const status = await scheduleStatus(ID, definition, at("2026-12-11T21:01:00Z"));
  const s = status.schedules.find((x: any) => x.schedule.id === "friday-reminder")!;
  assert.equal(s.released, true);
  assert.equal(s.next[0], "2026-12-18T21:00:00.000Z");
  const live = s.runs.find((x: any) => x.data === "live")!;
  assert.equal(live.outcome, "ok");
  assert.equal(live.sent, 1);

  await setPaused(ID, "friday-reminder", true);
  assert.equal((await scheduleStatus(ID, definition, at("2026-12-18T20:00:00Z"))).schedules[0].paused, true);
  assert.equal(await tick(at("2026-12-18T21:00:10Z")), 0, "paused");
  await setPaused(ID, "friday-reminder", false);
  // Missed while paused, and catch-up is none: the next Friday fires, not the one missed.
  assert.equal(await tick(at("2026-12-18T21:30:00Z")), 0);
  assert.equal(await tick(at("2026-12-25T21:00:05Z")), 1);
  assert.equal(indexDefinition(definition).app.schedules.length, 1);
});

test("an app with no owner is closed, so its schedule doesn't fire until it has one", async () => {
  const { configureAccount } = await import("../server/account.ts");
  configureAccount({ solo: false, name: "Sample organisation" }); // one person's studio owns what nobody does
  let owned = false;
  const { snapshot } = records;
  records.snapshot = async (actor) => { const s = await snapshot(actor); return owned ? s : { ...s, app: s.app.map((r: any) => ({ ...r, owner: null })) }; };
  await tick(at("2027-01-15T20:59:00Z"));
  assert.equal(await tick(at("2027-01-15T21:00:20Z")), 0);
  owned = true;
  assert.equal(await tick(at("2027-01-15T21:00:30Z")), 1);
});
