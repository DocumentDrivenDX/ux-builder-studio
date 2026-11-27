/* The timesheets app (the Everhour replacement) is valid UMF, deploys through
   UMF's table compiler, and follows the baseline's rules on its sample data:
   who sees what, quarter hours, projects people are on, no changes once a week
   is submitted, no approving your own week, rates and billable value, change
   requests, month locks. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, indexDefinition, readSnapshot, runAction } from "@ux-builder/app-definition";
// @ts-ignore plain JS fixture
import { buildDefinition } from "../fixtures/timesheets.build.mjs";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";
import { appStore, deployApp } from "../server/db.ts";

const NOW = "2026-11-25T15:00:00Z";
const alex = { id: "alex", name: "Alex Rivera", roles: ["member"], key: "alex" };
const sam = { id: "sam", name: "Sam Lee", roles: ["member"], key: "sam" };
const priya = { id: "priya", name: "Priya Shah", roles: ["member", "lead"], key: "priya" };
const jordan = { id: "jordan", name: "Jordan Kim", roles: ["member", "finance"], key: "jordan" };
const casey = { id: "casey", name: "Casey Morgan", roles: ["member", "leadership", "admin"], key: "casey" };

let doc: any;
let idx: any;
const snap = (who: any) => readSnapshot(idx, appStore(doc), who, { now: NOW });
const run = (who: any, action: string, params: Record<string, unknown>) => runAction(idx, appStore(doc, { actor: { email: `${who.key}@example.org`, name: who.name, roles: who.roles }, action }), who, action, params, { now: NOW });

test("the app is valid UMF and deploys to PostgreSQL", async () => {
  doc = await buildDefinition(apply, starterDefinition({ id: "app.timesheets-test", name: "Timesheets" }));
  const v = await validateDefinition(doc);
  assert.deepEqual(v.errors, [], JSON.stringify(v.errors, null, 1));
  assert.equal(v.renderable, true);
  idx = indexDefinition(doc);
  const dep = await deployApp(doc);
  assert.equal(dep.steps.filter((s) => s.kind === "table").length > 10, true);
});

test("who sees what: own time, projects led, cost rates only for finance and leadership", async () => {
  const a = await snap(alex);
  assert.ok(a.records.time_entry.length > 0 && a.records.time_entry.every((e: any) => e.person_id === "alex"), "a team member sees only their own time");
  assert.deepEqual(a.records.project.map((p: any) => p.id).sort(), ["int-admin", "int-pto", "nwh-dp"], "the projects they are on, and internal ones");
  assert.equal(a.records.rate.length, 0, "no rates for a team member");
  const p = await snap(priya);
  assert.ok(p.records.time_entry.some((e: any) => e.person_id === "sam"), "a lead sees time on their projects");
  assert.ok(!p.records.time_entry.some((e: any) => e.person_id === "jordan"), "but not time on projects they don't lead");
  assert.ok(p.records.rate.every((r: any) => r.kind === "bill"), "a lead sees bill rates, never cost rates");
  const j = await snap(jordan);
  assert.ok(j.records.rate.some((r: any) => r.kind === "cost"), "finance sees cost rates");
  assert.equal(j.records.change_request.length, 1);
});

test("billable value uses the person's own rate on the project, else the project's", async () => {
  const j = await snap(jordan);
  const alexOnNwh = j.records.time_entry.find((e: any) => e.person_id === "alex" && e.project_id === "nwh-dp");
  assert.equal(alexOnNwh.bill_rate, 190);
  assert.equal(alexOnNwh.amount, alexOnNwh.hours * 190);
  const priyaOnNwh = j.records.time_entry.find((e: any) => e.person_id === "priya" && e.project_id === "nwh-dp");
  assert.equal(priyaOnNwh.bill_rate, 210);
  const admin = j.records.time_entry.find((e: any) => e.project_id === "int-admin");
  assert.equal(admin.amount, 0, "non-billable time has no value");
});

test("logging time: quarter hours, only projects you're on, not into a submitted week", async () => {
  const base = { person_id: "alex", day: "2026-11-25", project_id: "nwh-dp", billable: true, note: "Tests" };
  assert.equal((await run(alex, "log-time", { ...base, hours: 0.3 }) as any).code, "QUARTER_HOURS");
  assert.equal((await run(alex, "log-time", { ...base, project_id: "har-fc", hours: 1 }) as any).code, "ON_PROJECT");
  assert.equal((await run(alex, "log-time", { ...base, project_id: "int-admin", hours: 1 }) as any).code, "BILLABLE_ALLOWED");
  assert.equal((await run(alex, "log-time", { ...base, hours: 20 }) as any).code, "DAY_LIMIT");
  assert.equal((await run(alex, "log-time", { ...base, day: "2026-11-18", hours: 1 }) as any).code, "WEEK_OPEN", "last week is submitted");
  const ok = await run(alex, "log-time", { ...base, hours: 1.25 });
  assert.equal(ok.ok, true, JSON.stringify(ok));
});

test("weeks: submit, approve (never your own), return with a reason, submit again", async () => {
  const lastWeek = (await snap(alex)).records.timesheet_week.find((w: any) => w.week_start === "2026-11-16");
  assert.equal(lastWeek.status, "submitted");
  const own = await run(priya, "approve-week", { target: "w5", decided_on: "2026-11-25", decided_by: "Priya Shah" });
  assert.equal(own.ok, false);
  const approved = await run(priya, "approve-week", { target: "w3", decided_on: "2026-11-25", decided_by: "Priya Shah" });
  assert.equal(approved.ok, true, JSON.stringify(approved));
  assert.equal((await run(alex, "withdraw-week", { target: "w3" }) as any).code, "SUBMITTED", "an approved week is final");
  const again = await run(sam, "resubmit-week", { target: "w4", submitted_on: "2026-11-25" });
  assert.equal(again.ok, true, JSON.stringify(again));
  const thisWeek = await run(alex, "submit-week", { person_id: "alex", week_start: "2026-11-23", submitted_on: "2026-11-25" });
  assert.equal(thisWeek.ok, true, JSON.stringify(thisWeek));
  assert.equal((await run(alex, "submit-week", { person_id: "alex", week_start: "2026-11-23", submitted_on: "2026-11-25" }) as any).code, "NOT_YET");
});

test("change requests: finance asks, the person and their lead see it, finance applies it as a correction", async () => {
  const a = await snap(alex);
  const req = a.records.change_request.find((r: any) => r.id === "c1");
  assert.ok(req, "the person who logged the entry sees the request");
  assert.equal(req.state, "Open");
  assert.equal(req.entry_editable, false, "its week is approved");
  assert.ok((await snap(priya)).records.change_request.some((r: any) => r.id === "c1"), "the entry's lead sees it too");
  assert.equal((await snap(sam)).records.change_request.length, 0, "nobody else does");
  const fixed = await run(jordan, "correct-entry", { target: "e1", hours: 4, billable: true, note: "Discovery: claims feed setup", correction_reason: "Change request: client asked" });
  assert.equal(fixed.ok, true, JSON.stringify(fixed));
  const after = (await snap(jordan)).records.change_request.find((r: any) => r.id === "c1");
  assert.equal(after.state, "Applied");
  const asked = await run(priya, "request-change", { entry_id: "e3", requested_by_id: "priya", reason: "Bill as discovery", proposed_hours: 5, requested_on: "2026-11-25" });
  assert.equal(asked.ok, true, JSON.stringify(asked));
  assert.equal((await run(priya, "request-change", { entry_id: "e3", requested_by_id: "priya", reason: "Again", proposed_hours: 4, requested_on: "2026-11-25" }) as any).code, "ONE_OPEN");
  assert.equal((await run(alex, "request-change", { entry_id: "e3", requested_by_id: "alex", reason: "x", proposed_hours: 1, requested_on: "2026-11-25" }) as any).code, "FORBIDDEN", "team members don't request changes");
});

test("month close: only an ended month, once, with every week approved", async () => {
  assert.equal((await run(jordan, "lock-month", { month: "2026-10", locked_on: "2026-11-25", locked_by: "Jordan Kim" }) as any).code, "NOT_LOCKED");
  assert.equal((await run(jordan, "lock-month", { month: "2026-11", locked_on: "2026-11-25", locked_by: "Jordan Kim" }) as any).code, "PAST");
  assert.equal((await run(jordan, "lock-month", { month: "Nov", locked_on: "2026-11-25", locked_by: "Jordan Kim" }) as any).code, "FORMAT");
  assert.equal((await run(casey, "lock-month", { month: "2026-09", locked_on: "2026-11-25", locked_by: "Casey" }) as any).code, "FORBIDDEN");
  const locked = await run(jordan, "lock-month", { month: "2026-09", locked_on: "2026-11-25", locked_by: "Jordan Kim" });
  assert.equal(locked.ok, true, JSON.stringify(locked));
});
