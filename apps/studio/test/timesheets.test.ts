/* The timesheets app (the Everhour replacement) is valid UMF, deploys through
   UMF's table compiler, and follows the baseline's rules on its sample data:
   who sees what, quarter hours, projects people are on, no changes once a week
   is submitted, decisions project by project (never on your own time), rates
   and billable value, change requests, month locks; and the week grid, whose
   cells run the app's own actions. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, indexDefinition, readSnapshot, runAction } from "@ux-builder/app-definition";
// @ts-ignore plain JS fixture
import { buildDefinition } from "../fixtures/timesheets.build.mjs";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";
import { appStore, deployApp } from "../server/db.ts";
import { boundParams, createRuntime, placementVisible } from "../../../packages/app-runtime/src/runtime.ts";
import { parseAmount } from "../../../packages/app-runtime/src/format.ts";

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

test("decisions are per project: a lead approves their project's time; finance decides internal time", async () => {
  const w3 = (await snap(alex)).records.timesheet_week.find((w: any) => w.id === "w3");
  assert.equal(w3.status, "partly", "internal admin is approved, the claims platform waits for its lead");
  const lines = (await snap(alex)).records.time_entry.filter((e: any) => e.week_id === "w3");
  assert.ok(lines.filter((e: any) => e.project_id === "int-admin").every((e: any) => e.approval === "approved"));
  assert.ok(lines.filter((e: any) => e.project_id === "nwh-dp").every((e: any) => e.approval === "submitted" && !e.editable));
  const queue = (await snap(priya)).records.timesheet_week.filter((w: any) => w.awaiting_me);
  assert.deepEqual(queue.map((w: any) => [w.id, w.waiting_on_me]), [["w3", "Claims data platform"]], "Priya waits on Alex's claims platform time only");
  const decide = (who: any, action: string, week_id: string, project_id: string, extra: Record<string, unknown> = {}) =>
    run(who, action, { week_id, project_id, decided_on: "2026-11-25", decided_at: NOW, decided_by: who.name, ...extra });
  assert.equal((await decide(priya, "approve-project", "w3", "int-admin") as any).code, "PENDING", "already approved by finance");
  const ok = await decide(priya, "approve-project", "w3", "nwh-dp");
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal((await snap(alex)).records.timesheet_week.find((w: any) => w.id === "w3").status, "approved", "every project approved: the week is");
  assert.equal((await run(alex, "withdraw-week", { target: "w3" }) as any).code, "UNDECIDED", "a decided week can't be withdrawn");
  // This week: Alex submits; Priya can decide the claims platform but not internal admin, which finance decides.
  assert.equal((await run(alex, "submit-week", { person_id: "alex", week_start: "2026-11-23", submitted_on: "2026-11-25", submitted_at: NOW }) as any).ok, true);
  assert.equal((await run(alex, "submit-week", { person_id: "alex", week_start: "2026-11-23", submitted_on: "2026-11-25", submitted_at: NOW }) as any).code, "NOT_YET");
  const thisWeek = (await snap(alex)).records.timesheet_week.find((w: any) => w.person_id === "alex" && w.week_start === "2026-11-23");
  assert.equal((await decide(priya, "approve-project", thisWeek.id, "int-admin") as any).code, "MAY_DECIDE");
  assert.equal((await decide(priya, "return-project", thisWeek.id, "nwh-dp") as any).ok, false, "a return needs a reason");
  // Nobody decides on their own time: Priya leads her projects, so finance decides hers.
  assert.equal((await run(priya, "submit-week", { person_id: "priya", week_start: "2026-11-23", submitted_on: "2026-11-25", submitted_at: NOW }) as any).ok, true);
  const hers = (await snap(priya)).records.timesheet_week.find((w: any) => w.person_id === "priya" && w.week_start === "2026-11-23");
  assert.equal((await decide(priya, "approve-project", hers.id, "nwh-dp") as any).code, "NOT_OWN");
  assert.equal((await decide(jordan, "approve-project", hers.id, "nwh-dp") as any).ok, true);
});

test("a returned project reopens only its own time; submitting again puts it back in review", async () => {
  const w4 = (await snap(sam)).records.timesheet_week.find((w: any) => w.id === "w4");
  assert.equal(w4.status, "returned");
  assert.match(w4.returned_reasons, /Demand forecasting: Thursday/);
  const lines = (await snap(sam)).records.time_entry.filter((e: any) => e.week_id === "w4");
  const forecast = lines.find((e: any) => e.project_id === "har-fc");
  assert.equal(forecast.editable, true, "the returned project's time can change");
  assert.ok(lines.filter((e: any) => e.project_id === "int-pto").every((e: any) => e.approval === "approved" && !e.editable), "approved time off stays approved");
  const base = { person_id: "sam", day: "2026-11-19", billable: false, note: "x", hours: 1 };
  assert.equal((await run(sam, "log-time", { ...base, project_id: "int-pto" }) as any).code, "WEEK_OPEN", "no new time on an approved project");
  const changed = await run(sam, "change-entry", { target: forecast.id, hours: 3.75, billable: true, note: "Forecast model (corrected)", task_id: forecast.task_id });
  assert.equal(changed.ok, true, JSON.stringify(changed));
  const again = await run(sam, "resubmit-week", { target: "w4", submitted_on: "2026-11-25", submitted_at: NOW });
  assert.equal(again.ok, true, JSON.stringify(again));
  const after = (await snap(sam)).records.time_entry.filter((e: any) => e.week_id === "w4");
  assert.ok(after.filter((e: any) => e.project_id === "har-fc").every((e: any) => e.approval === "submitted" && !e.editable), "back in review");
  assert.ok(after.filter((e: any) => e.project_id === "int-pto").every((e: any) => e.approval === "approved"));
  assert.equal((await snap(priya)).records.timesheet_week.find((w: any) => w.id === "w4").awaiting_me, true);
});

test("the week grid: typing into a cell runs the app's own action, with the cell's day, line and amount", async () => {
  assert.equal(parseAmount("1:30"), 1.5);
  assert.equal(parseAmount("2,25"), 2.25);
  assert.equal(parseAmount(""), 0);
  assert.equal(parseAmount("lots"), null);
  const grid = doc.extensions["umf.ux"].screens.find((s: any) => s.id === "my-week").regions.find((r: any) => r.kind === "week-grid");
  const snapshot = await snap(alex);
  const rt = createRuntime(doc, idx, alex as any, snapshot as any);
  const scope = (cell: Record<string, unknown>, row?: any) => ({ ...rt.base, row: row ?? null, week: { start: "2026-11-23", end: "2026-11-29" }, cell });
  // An empty cell on Thursday of the Delivery line: create.
  const thursday = scope({ project_id: "nwh-dp", task_id: "nwh-dp-build", day: "2026-11-26", amount: 2.5 });
  assert.equal(placementVisible(rt, grid.cell.create, thursday), false, "this week is submitted (previous test), so its cells are read-only");
  const sam_ = createRuntime(doc, idx, sam as any, (await snap(sam)) as any);
  const samCell = { ...sam_.base, row: null, week: { start: "2026-11-23", end: "2026-11-29" }, cell: { project_id: "har-fc", task_id: "har-fc-model", day: "2026-11-26", amount: 2.5 } };
  assert.equal(placementVisible(sam_, grid.cell.create, samCell), true, "Sam's week is open");
  const { params } = boundParams(sam_, grid.cell.create, { scope: samCell });
  assert.deepEqual({ ...params }, { person_id: "sam", day: "2026-11-26", project_id: "har-fc", task_id: "har-fc-model", hours: 2.5, billable: true });
  const made = await run(sam, "log-time", params);
  assert.equal(made.ok, true, JSON.stringify(made));
  // A cell with one entry: change keeps the note and task, takes the new amount.
  const entry = (await snap(sam)).records.time_entry.find((e: any) => e.day === "2026-11-26" && e.project_id === "har-fc");
  const one = { ...sam_.base, row: entry, week: { start: "2026-11-23", end: "2026-11-29" }, cell: { project_id: "har-fc", task_id: "har-fc-model", day: "2026-11-26", amount: 3 } };
  const changed = boundParams(sam_, grid.cell.change, { scope: one, row: entry }).params;
  assert.deepEqual({ ...changed }, { target: entry.id, hours: 3 });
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

test("a week grid is checked before it renders: a day field, a number to add up, placements that fit their cell", async () => {
  const broken = structuredClone(doc);
  const grid = broken.extensions["umf.ux"].screens.find((s: any) => s.id === "my-week").regions.find((r: any) => r.kind === "week-grid");
  grid.date = { module: "app", element: "time_entry__note" };
  grid.measure.field = { module: "app", element: "time_entry__note" };
  grid.cell.change = { ...grid.cell.change, action: "log-time" };
  grid.cell.create.when = { ...grid.cell.create.when, expression: JSON.stringify({ "==": [{ var: "cel.day" }, 1] }) };
  const codes = (await validateDefinition(broken)).errors.map((e: any) => e.code);
  for (const c of ["UX_GRID_TYPE", "UX_GRID_MEASURE", "UX_GRID_CELL", "EXPR_INVALID"]) assert.ok(codes.includes(c), `${c} in ${codes.join(", ")}`);
});
