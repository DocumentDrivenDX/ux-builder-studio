/* Timesheets: the time tracker that replaces Everhour, from the team's
   baseline ("Time Tracking App: Baseline Features"), as the studio's agent
   builds it: a request, then batches of operations through the app room, each
   validated by UMF and saved as a version.

   Weekly timesheets against client work: a grid of projects and tasks by day
   (hours in quarter hours, no timers), each week starting with last week's
   lines. A submitted week is decided project by project: each project's lead
   (or finance) approves or returns the person's time on that project, and a
   return reopens only that project's lines. Month locks, bill and cost rates,
   budgets, reports and the billing view; change requests on entries (a
   project lead or finance asks, the person who logged the time and their
   approver see it at once). Five roles, which one person may hold together.
   Not yet here (see LATER): settings, the HubSpot and Xero connections,
   reminders, and the Everhour import. */
import { rule } from "@ux-builder/app-definition";

const M = "app";
const R = (record) => ({ module: M, element: record });
const F = (record, field) => ({ module: M, element: `${record}__${field}` });
const v = (name) => ({ var: name });
const eq = (a, b) => ({ "==": [a, b] });
const ne = (a, b) => ({ "!=": [a, b] });
const and = (...a) => ({ and: a });
const or = (...a) => ({ or: a });
const not = (a) => ({ not: a });
const present = (a) => ({ present: a });
const today = { today: [] };
const thisWeek = { "start-of-week": [today] };
const lastWeek = { "add-days": [thisWeek, -7] };
const thisMonth = { month: [today] };
const lastMonth = { month: [{ "add-days": [{ "start-of-month": [today] }, -1] }] };
const rows = (record, filter) => ({ rows: filter ? [record, filter] : [record] });
const sum = (list, field) => ({ sum: [list, field] });
const round2 = (x) => ({ round: [x, 2] });
const first = (list, field) => ({ first: [{ map: [list, v(`row.${field}`)] }] });
const mine = eq(v("row.person_id"), v("user.key"));
const any = (list) => ({ ">": [{ count: [list] }, 0] });
const quarterHours = (x) => eq({ round: [{ "*": [x, 4] }] }, { "*": [x, 4] });
const editable = (status) => ({ in: [status, ["draft", "returned"]] });

const WEEK_STATUS = {
  draft: { tone: "neutral", label: "Not submitted" },
  submitted: { tone: "evaluation", label: "Submitted" },
  partly: { tone: "purchasing", label: "Partly approved" },
  returned: { tone: "limited", label: "Returned" },
  approved: { tone: "live", label: "Approved" },
};
/* One entry's state: its week not submitted yet (draft), waiting for its project's decision, returned or approved. */
const APPROVAL = {
  draft: { tone: "neutral", label: "Not submitted" },
  submitted: { tone: "evaluation", label: "Waiting" },
  returned: { tone: "limited", label: "Returned" },
  approved: { tone: "live", label: "Approved" },
};
const PROJECT_STATUS = { active: { tone: "live", label: "Active" }, on_hold: { tone: "limited", label: "On hold" }, closed: { tone: "closed", label: "Closed" } };
const REQUEST_STATE = { Open: { tone: "evaluation", label: "Open" }, Applied: { tone: "live", label: "Applied" }, Declined: { tone: "closed", label: "Declined" }, Withdrawn: { tone: "neutral", label: "Withdrawn" } };

const MEMBER = "member", LEAD = "lead", FINANCE = "finance", LEADERSHIP = "leadership", ADMIN = "admin";
const EVERYONE = [MEMBER, LEAD, FINANCE, LEADERSHIP, ADMIN];

/* ---------- batch 1: roles and records ---------- */
const records = [
  { op: "setIdentity", args: { name: "Timesheets", description: "Weekly time against client work, reviewed and approved, with rates, budgets, reports and the billing view. Replaces Everhour.", template: "tracker", tags: ["time", "billing"] } },
  { op: "setLook", args: { theme: "databricks", appearance: "light" } },
  { op: "setShell", args: { frame: "side-nav" } },
  { op: "addRole", args: { id: LEAD, name: "Project lead", description: "Runs projects: approves or returns the time on them, watches their budgets" } },
  { op: "addRole", args: { id: FINANCE, name: "Operations and finance", description: "Clients, projects, rates and budgets; closes months; the billing view; corrections" } },
  { op: "addRole", args: { id: LEADERSHIP, name: "Leadership", description: "Reads every report: utilization, billable value, budgets" } },
  { op: "addRole", args: { id: ADMIN, name: "Administrator", description: "People, their targets and rates, settings, the Everhour import" } },
  { op: "setRoleGroups", args: { id: MEMBER, groups: ["*"] } },
  { op: "addRecord", args: { id: "person", title: "Person", description: "Someone who logs time; their email is their Databricks sign-in", fields: [
    { name: "name", title: "Name" }, { name: "email", type: "email", title: "Email (their sign-in)" }, { name: "team", required: false },
    { name: "target_hours", type: "hours", title: "Target hours per week" }, { name: "active", type: "boolean" },
  ] } },
  { op: "addRecord", args: { id: "client", title: "Client", description: "A client we bill", fields: [{ name: "name", title: "Client" }, { name: "code" }, { name: "active", type: "boolean" }] } },
  { op: "addRecord", args: { id: "project", title: "Project", description: "Client work, or an internal project (sales, admin, training, time off)", fields: [
    { name: "code" }, { name: "name", title: "Project" }, { name: "billable", type: "boolean" }, { name: "internal", type: "boolean" },
    { name: "status", type: "choice", values: ["active", "on_hold", "closed"] },
    { name: "starts_on", type: "date", required: false, title: "Starts" }, { name: "ends_on", type: "date", required: false, title: "Ends" },
  ] } },
  { op: "addRelationship", args: { from: "project", to: "client", field: "client_id", required: false, description: "None for internal projects" } },
  { op: "addRelationship", args: { from: "project", to: "person", field: "lead_id", required: false, description: "The project lead" } },
  { op: "addRecord", args: { id: "task", title: "Task", description: "A category of work on a project, such as Discovery or Delivery", fields: [{ name: "name", title: "Task" }, { name: "active", type: "boolean" }] } },
  { op: "addRelationship", args: { from: "task", to: "project", field: "project_id" } },
  { op: "addRecord", args: { id: "assignment", title: "Assignment", description: "That a person works on a project, and in what role", fields: [{ name: "role_on_project", required: false, title: "Role on the project" }] } },
  { op: "addRelationship", args: { from: "assignment", to: "person", field: "person_id" } },
  { op: "addRelationship", args: { from: "assignment", to: "project", field: "project_id" } },
  { op: "addRecord", args: { id: "rate", title: "Rate", description: "A bill rate (for a project, optionally for one person on it) or a cost rate (for a person), from the date it starts", fields: [
    { name: "kind", type: "choice", values: ["bill", "cost"] }, { name: "amount", type: "money", title: "Per hour" }, { name: "starts_on", type: "date", title: "From" },
  ] } },
  { op: "addRelationship", args: { from: "rate", to: "project", field: "project_id", required: false } },
  { op: "addRelationship", args: { from: "rate", to: "person", field: "person_id", required: false } },
  { op: "addRecord", args: { id: "budget", title: "Budget", description: "Hours or money agreed for a project", fields: [
    { name: "kind", type: "choice", values: ["hours", "money"] }, { name: "amount", type: "number" }, { name: "note", required: false },
  ] } },
  { op: "addRelationship", args: { from: "budget", to: "project", field: "project_id" } },
  { op: "addRecord", args: { id: "time_entry", title: "Time entry", description: "Hours on one day, on a project and task, with a note", fields: [
    { name: "day", type: "date", title: "Date" }, { name: "hours", type: "hours" }, { name: "billable", type: "boolean" },
    { name: "note", type: "longtext", required: false }, { name: "correction_reason", type: "longtext", required: false, title: "Correction reason" },
  ] } },
  { op: "addRelationship", args: { from: "time_entry", to: "person", field: "person_id" } },
  { op: "addRelationship", args: { from: "time_entry", to: "project", field: "project_id" } },
  { op: "addRelationship", args: { from: "time_entry", to: "task", field: "task_id", required: false } },
  { op: "addRecord", args: { id: "timesheet_week", title: "Timesheet week", description: "One person's week once submitted. Its status comes from the decisions on its projects", fields: [
    { name: "week_start", type: "date", title: "Week of" },
    { name: "submitted_on", type: "date", required: false, title: "Submitted" }, { name: "submitted_at", type: "datetime", required: false, title: "Submitted at" },
  ] } },
  { op: "addRelationship", args: { from: "timesheet_week", to: "person", field: "person_id" } },
  { op: "addRecord", args: { id: "project_decision", title: "Project decision", description: "A decision on one person's week, for one project: approved by the project's lead (or finance), or returned with a reason", fields: [
    { name: "status", type: "choice", values: ["approved", "returned"] }, { name: "reason", type: "longtext", required: false, title: "Why it was returned" },
    { name: "decided_on", type: "date", title: "Decided" }, { name: "decided_at", type: "datetime", title: "Decided at" }, { name: "decided_by", title: "Decided by" },
  ] } },
  { op: "addRelationship", args: { from: "project_decision", to: "timesheet_week", field: "week_id" } },
  { op: "addRelationship", args: { from: "project_decision", to: "project", field: "project_id" } },
  { op: "addRecord", args: { id: "month_lock", title: "Month lock", description: "A closed month: its time changes only through a finance correction", fields: [{ name: "month", title: "Month (YYYY-MM)" }, { name: "locked_on", type: "date", title: "Locked" }, { name: "locked_by", title: "Locked by" }] } },
  { op: "addRecord", args: { id: "change_request", title: "Change request", description: "A request to change an entry, from a project lead or finance, seen at once by the person who logged it and their approver", fields: [
    { name: "reason", type: "longtext" }, { name: "proposed_hours", type: "hours", required: false, title: "Proposed hours" }, { name: "proposed_note", type: "longtext", required: false, title: "Proposed note" },
    { name: "status", type: "choice", values: ["open", "declined", "withdrawn"] }, { name: "requested_on", type: "date", title: "Requested" }, { name: "response", type: "longtext", required: false },
  ] } },
  { op: "addRelationship", args: { from: "change_request", to: "time_entry", field: "entry_id" } },
  { op: "addRelationship", args: { from: "change_request", to: "person", field: "requested_by_id" } },
];

/* ---------- batch 2: what the app works out ---------- */
const entriesOfWeek = (personVar, weekVar) => rows("time_entry", and(eq(v("row.person_id"), v(personVar)), eq(v("row.week"), v(weekVar))));
const latestRate = (personSpecific) => ({ max: [rows("rate", and(eq(v("row.kind"), "bill"), eq(v("row.project_id"), v("outer.project_id")), personSpecific ? eq(v("row.person_id"), v("outer.person_id")) : not(present(v("row.person_id"))), { "<=": [v("row.starts_on"), v("outer.day")] })), "starts_on"] });
const rateOn = (personSpecific, dateVar) => first(rows("rate", and(eq(v("row.kind"), "bill"), eq(v("row.project_id"), v("outer.project_id")), personSpecific ? eq(v("row.person_id"), v("outer.person_id")) : not(present(v("row.person_id"))), eq(v("row.starts_on"), v(dateVar)))), "amount");
const derived = [
  // Time entries
  { op: "addDerived", args: { record: "time_entry", name: "week", type: "date", title: "Week of", expression: { "start-of-week": [v("row.day")] } } },
  { op: "addDerived", args: { record: "time_entry", name: "month", type: "text", expression: { month: [v("row.day")] } } },
  { op: "addDerived", args: { record: "time_entry", name: "person_name", type: "text", title: "Person", expression: first({ related: "time_entry_person_id" }, "name") } },
  { op: "addDerived", args: { record: "time_entry", name: "project_name", type: "text", title: "Project", expression: first({ related: "time_entry_project_id" }, "name") } },
  { op: "addDerived", args: { record: "time_entry", name: "project_code", type: "text", title: "Code", expression: first({ related: "time_entry_project_id" }, "code") } },
  { op: "addDerived", args: { record: "time_entry", name: "client_id", type: "text", expression: first({ related: "time_entry_project_id" }, "client_id") } },
  { op: "addDerived", args: { record: "time_entry", name: "client_name", type: "text", title: "Client", expression: { coalesce: [first(rows("client", eq(v("row.id"), v("outer.client_id"))), "name"), "Internal"] } } },
  { op: "addDerived", args: { record: "time_entry", name: "task_name", type: "text", title: "Task", expression: { coalesce: [first({ related: "time_entry_task_id" }, "name"), ""] } } },
  { op: "addDerived", args: { record: "time_entry", name: "lead_id", type: "text", expression: first({ related: "time_entry_project_id" }, "lead_id") } },
  { op: "addDerived", args: { record: "time_entry", name: "week_id", type: "text", expression: first(rows("timesheet_week", and(eq(v("row.person_id"), v("outer.person_id")), eq(v("row.week_start"), v("outer.week")))), "id") } },
  { op: "addDerived", args: { record: "time_entry", name: "approval", type: "text", title: "Approval", expression: { if: [not(present(v("row.week_id"))), "draft", { coalesce: [first(rows("project_decision", and(eq(v("row.week_id"), v("outer.week_id")), eq(v("row.project_id"), v("outer.project_id")), v("row.effective"))), "status"), "submitted"] }] } } },
  { op: "addDerived", args: { record: "time_entry", name: "locked", type: "boolean", expression: { some: [rows("month_lock"), eq(v("row.month"), v("outer.month"))] } } },
  { op: "addDerived", args: { record: "time_entry", name: "editable", type: "boolean", expression: and(editable(v("row.approval")), not(v("row.locked"))) } },
  { op: "addDerived", args: { record: "time_entry", name: "person_rate_from", type: "date", expression: latestRate(true) } },
  { op: "addDerived", args: { record: "time_entry", name: "project_rate_from", type: "date", expression: latestRate(false) } },
  { op: "addDerived", args: { record: "time_entry", name: "bill_rate", type: "money", title: "Rate", expression: { coalesce: [rateOn(true, "outer.person_rate_from"), rateOn(false, "outer.project_rate_from"), 0] } } },
  { op: "addDerived", args: { record: "time_entry", name: "amount", type: "money", title: "Billable value", expression: { if: [v("row.billable"), round2({ "*": [v("row.hours"), v("row.bill_rate")] }), 0] } } },
  { op: "addDerived", args: { record: "time_entry", name: "billable_hours", type: "hours", expression: { if: [v("row.billable"), v("row.hours"), 0] } } },
  { op: "addDerived", args: { record: "time_entry", name: "billable_label", type: "text", title: "Billable", expression: { if: [v("row.billable"), "Billable", "Non-billable"] } } },
  { op: "addDerived", args: { record: "time_entry", name: "open_requests", type: "integer", expression: { count: [{ related: ["change_request_entry_id", eq(v("row.state"), "Open")] }] } } },
  { op: "addDerived", args: { record: "time_entry", name: "summary", type: "text", expression: { cat: [{ "short-date": v("row.day") }, " · ", v("row.project_name"), " · ", v("row.hours"), " h"] } } },
  // Timesheet weeks
  { op: "addDerived", args: { record: "timesheet_week", name: "person_name", type: "text", title: "Person", expression: first({ related: "timesheet_week_person_id" }, "name") } },
  { op: "addDerived", args: { record: "timesheet_week", name: "label", type: "text", title: "Week", expression: { cat: ["Week of ", { "short-date": v("row.week_start") }] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "hours", type: "hours", expression: round2(sum(entriesOfWeek("outer.person_id", "outer.week_start"), "hours")) } },
  { op: "addDerived", args: { record: "timesheet_week", name: "billable_hours", type: "hours", title: "Billable", expression: round2(sum(entriesOfWeek("outer.person_id", "outer.week_start"), "billable_hours")) } },
  { op: "addDerived", args: { record: "timesheet_week", name: "leads", type: "text", expression: { join: [{ distinct: [{ map: [entriesOfWeek("outer.person_id", "outer.week_start"), v("row.lead_id")] }] }, ","] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "i_lead", type: "boolean", expression: { some: [entriesOfWeek("outer.person_id", "outer.week_start"), eq(v("row.lead_id"), v("user.key"))] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "is_mine", type: "boolean", expression: mine } },
  { op: "addDerived", args: { record: "timesheet_week", name: "projects", type: "text", title: "Projects", expression: { join: [{ distinct: [{ map: [entriesOfWeek("outer.person_id", "outer.week_start"), v("row.project_name")] }] }] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "approvals", type: "text", expression: { join: [{ distinct: [{ map: [entriesOfWeek("outer.person_id", "outer.week_start"), v("row.approval")] }] }, ","] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "status", type: "text", title: "Status", expression: { if: [{ in: ["returned", v("row.approvals")] }, "returned", { if: [eq(v("row.approvals"), "approved"), "approved", { if: [{ in: ["approved", v("row.approvals")] }, "partly", "submitted"] }] }] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "waiting_on", type: "text", title: "Waiting on", expression: { join: [{ distinct: [{ map: [rows("time_entry", and(eq(v("row.week_id"), v("outer.id")), eq(v("row.approval"), "submitted"))), v("row.project_name")] }] }] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "waiting_on_me", type: "text", title: "Waiting on you", expression: { join: [{ distinct: [{ map: [rows("time_entry", and(eq(v("row.week_id"), v("outer.id")), eq(v("row.approval"), "submitted"), or(eq(v("row.lead_id"), v("user.key")), { in: [FINANCE, v("user.roles")] }))), v("row.project_name")] }] }] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "awaiting_me", type: "boolean", expression: and(not(v("row.is_mine")), present(v("row.waiting_on_me"))) } },
  { op: "addDerived", args: { record: "timesheet_week", name: "returned_reasons", type: "text", title: "Returned", expression: { join: [{ map: [rows("project_decision", and(eq(v("row.week_id"), v("outer.id")), eq(v("row.status"), "returned"), v("row.effective"))), { cat: [v("row.project_name"), ": ", v("row.reason")] }] }, "; "] } } },
  { op: "addDerived", args: { record: "timesheet_week", name: "decisions", type: "text", title: "Decided", expression: { join: [{ map: [rows("project_decision", and(eq(v("row.week_id"), v("outer.id")), v("row.effective"))), { cat: [v("row.project_name"), " ", { if: [eq(v("row.status"), "approved"), "approved", "returned"] }, " by ", v("row.decided_by")] }] }, "; "] } } },
  // Project decisions: a return counts until the week is submitted again; an approval is final.
  { op: "addDerived", args: { record: "project_decision", name: "week_person_id", type: "text", expression: first({ related: "project_decision_week_id" }, "person_id") } },
  { op: "addDerived", args: { record: "project_decision", name: "week_start", type: "date", title: "Week of", expression: first({ related: "project_decision_week_id" }, "week_start") } },
  { op: "addDerived", args: { record: "project_decision", name: "week_submitted_at", type: "text", expression: first({ related: "project_decision_week_id" }, "submitted_at") } },
  { op: "addDerived", args: { record: "project_decision", name: "effective", type: "boolean", expression: or(eq(v("row.status"), "approved"), not(present(v("row.week_submitted_at"))), { ">": [v("row.decided_at"), v("row.week_submitted_at")] }) } },
  { op: "addDerived", args: { record: "project_decision", name: "project_name", type: "text", title: "Project", expression: first({ related: "project_decision_project_id" }, "name") } },
  { op: "addDerived", args: { record: "project_decision", name: "is_mine", type: "boolean", expression: eq(v("row.week_person_id"), v("user.key")) } },
  { op: "addDerived", args: { record: "project_decision", name: "i_lead", type: "boolean", expression: { some: [{ related: "project_decision_project_id" }, eq(v("row.lead_id"), v("user.key"))] } } },
  // People
  { op: "addDerived", args: { record: "person", name: "hours_this_week", type: "hours", title: "This week", expression: round2(sum({ related: ["time_entry_person_id", eq(v("row.week"), thisWeek)] }, "hours")) } },
  { op: "addDerived", args: { record: "person", name: "billable_this_week", type: "hours", expression: round2(sum({ related: ["time_entry_person_id", eq(v("row.week"), thisWeek)] }, "billable_hours")) } },
  { op: "addDerived", args: { record: "person", name: "hours_this_month", type: "hours", title: "This month", expression: round2(sum({ related: ["time_entry_person_id", eq(v("row.month"), thisMonth)] }, "hours")) } },
  { op: "addDerived", args: { record: "person", name: "billable_last_4_weeks", type: "hours", expression: sum({ related: ["time_entry_person_id", and({ ">=": [v("row.day"), { "add-days": [thisWeek, -28] }] }, { "<": [v("row.day"), thisWeek] })] }, "billable_hours") } },
  { op: "addDerived", args: { record: "person", name: "utilization", type: "number", title: "Utilization (last 4 weeks)", format: "percent", expression: { if: [{ ">": [v("row.target_hours"), 0] }, { round: [{ "/": [v("row.billable_last_4_weeks"), { "*": [v("row.target_hours"), 4] }] }, 3] }, 0] } } },
  { op: "addDerived", args: { record: "person", name: "last_week_status", type: "text", title: "Last week", expression: { coalesce: [first(rows("timesheet_week", and(eq(v("row.person_id"), v("outer.id")), eq(v("row.week_start"), lastWeek))), "status"), "draft"] } } },
  { op: "addDerived", args: { record: "person", name: "on_my_projects", type: "boolean", expression: { some: [rows("assignment", eq(v("row.person_id"), v("outer.id"))), v("row.i_lead")] } } },
  { op: "addDerived", args: { record: "person", name: "status_label", type: "text", title: "Status", expression: { if: [v("row.active"), "Active", "Deactivated"] } } },
  // Assignments
  { op: "addDerived", args: { record: "assignment", name: "person_name", type: "text", title: "Person", expression: first({ related: "assignment_person_id" }, "name") } },
  { op: "addDerived", args: { record: "assignment", name: "project_name", type: "text", title: "Project", expression: first({ related: "assignment_project_id" }, "name") } },
  { op: "addDerived", args: { record: "assignment", name: "i_lead", type: "boolean", expression: { some: [{ related: "assignment_project_id" }, eq(v("row.lead_id"), v("user.key"))] } } },
  // Projects
  { op: "addDerived", args: { record: "project", name: "client_name", type: "text", title: "Client", expression: { coalesce: [first({ related: "project_client_id" }, "name"), "Internal"] } } },
  { op: "addDerived", args: { record: "project", name: "lead_name", type: "text", title: "Lead", expression: { coalesce: [first({ related: "project_lead_id" }, "name"), "—"] } } },
  { op: "addDerived", args: { record: "project", name: "i_lead", type: "boolean", expression: eq(v("row.lead_id"), v("user.key")) } },
  { op: "addDerived", args: { record: "project", name: "on_it", type: "boolean", expression: { some: [{ related: "assignment_project_id" }, eq(v("row.person_id"), v("user.key"))] } } },
  { op: "addDerived", args: { record: "project", name: "hours_used", type: "hours", title: "Hours used", expression: round2(sum({ related: "time_entry_project_id" }, "hours")) } },
  { op: "addDerived", args: { record: "project", name: "value_used", type: "money", title: "Value used", expression: round2(sum({ related: "time_entry_project_id" }, "amount")) } },
  { op: "addDerived", args: { record: "project", name: "budget_hours", type: "hours", title: "Budget (hours)", expression: sum({ related: ["budget_project_id", eq(v("row.kind"), "hours")] }, "amount") } },
  { op: "addDerived", args: { record: "project", name: "budget_money", type: "money", title: "Budget (money)", expression: sum({ related: ["budget_project_id", eq(v("row.kind"), "money")] }, "amount") } },
  { op: "addDerived", args: { record: "project", name: "over_budget", type: "boolean", expression: or(and({ ">": [v("row.budget_hours"), 0] }, { ">": [v("row.hours_used"), v("row.budget_hours")] }), and({ ">": [v("row.budget_money"), 0] }, { ">": [v("row.value_used"), v("row.budget_money")] })) } },
  { op: "addDerived", args: { record: "project", name: "budget_state", type: "text", title: "Budget", expression: { if: [v("row.over_budget"), "Over budget", { if: [or({ ">": [v("row.budget_hours"), 0] }, { ">": [v("row.budget_money"), 0] }), "Within budget", "No budget"] }] } } },
  { op: "addDerived", args: { record: "project", name: "used_share", type: "number", title: "Used", format: "percent", expression: { if: [{ ">": [v("row.budget_hours"), 0] }, { round: [{ "/": [v("row.hours_used"), v("row.budget_hours")] }, 3] }, { if: [{ ">": [v("row.budget_money"), 0] }, { round: [{ "/": [v("row.value_used"), v("row.budget_money")] }, 3] }, 0] }] } } },
  { op: "addDerived", args: { record: "project", name: "label", type: "text", expression: { cat: [v("row.code"), " · ", v("row.name")] } } },
  // Tasks, rates, budgets
  { op: "addDerived", args: { record: "task", name: "project_name", type: "text", title: "Project", expression: first({ related: "task_project_id" }, "name") } },
  { op: "addDerived", args: { record: "rate", name: "applies_to", type: "text", title: "Applies to", expression: { if: [eq(v("row.kind"), "cost"), { cat: ["Cost of ", { coalesce: [first({ related: "rate_person_id" }, "name"), "—"] }] }, { cat: [{ coalesce: [first({ related: "rate_project_id" }, "name"), "—"] }, { if: [present(v("row.person_id")), { cat: [", for ", first({ related: "rate_person_id" }, "name")] }, ", everyone"] }] }] } } },
  { op: "addDerived", args: { record: "rate", name: "on_my_project", type: "boolean", expression: { some: [{ related: "rate_project_id" }, eq(v("row.lead_id"), v("user.key"))] } } },
  { op: "addDerived", args: { record: "budget", name: "project_name", type: "text", title: "Project", expression: first({ related: "budget_project_id" }, "name") } },
  { op: "addDerived", args: { record: "budget", name: "on_my_project", type: "boolean", expression: { some: [{ related: "budget_project_id" }, eq(v("row.lead_id"), v("user.key"))] } } },
  // Change requests
  { op: "addDerived", args: { record: "change_request", name: "entry_person_id", type: "text", expression: first({ related: "change_request_entry_id" }, "person_id") } },
  { op: "addDerived", args: { record: "change_request", name: "entry_person", type: "text", title: "Logged by", expression: first({ related: "change_request_entry_id" }, "person_name") } },
  { op: "addDerived", args: { record: "change_request", name: "entry_summary", type: "text", title: "Entry", expression: first({ related: "change_request_entry_id" }, "summary") } },
  { op: "addDerived", args: { record: "change_request", name: "entry_hours", type: "hours", expression: first({ related: "change_request_entry_id" }, "hours") } },
  { op: "addDerived", args: { record: "change_request", name: "entry_note", type: "text", expression: first({ related: "change_request_entry_id" }, "note") } },
  { op: "addDerived", args: { record: "change_request", name: "entry_editable", type: "boolean", expression: first({ related: "change_request_entry_id" }, "editable") } },
  { op: "addDerived", args: { record: "change_request", name: "entry_lead_id", type: "text", expression: first({ related: "change_request_entry_id" }, "lead_id") } },
  { op: "addDerived", args: { record: "change_request", name: "requested_by", type: "text", title: "Asked by", expression: first({ related: "change_request_requested_by_id" }, "name") } },
  { op: "addDerived", args: { record: "change_request", name: "applied", type: "boolean", expression: and(or(present(v("row.proposed_hours")), present(v("row.proposed_note"))), or(not(present(v("row.proposed_hours"))), eq(v("row.entry_hours"), v("row.proposed_hours"))), or(not(present(v("row.proposed_note"))), eq(v("row.entry_note"), v("row.proposed_note")))) } },
  { op: "addDerived", args: { record: "change_request", name: "state", type: "text", title: "Status", expression: { if: [eq(v("row.status"), "declined"), "Declined", { if: [eq(v("row.status"), "withdrawn"), "Withdrawn", { if: [v("row.applied"), "Applied", "Open"] }] }] } } },
  { op: "addDerived", args: { record: "change_request", name: "proposal", type: "text", title: "Proposed", expression: { join: [[{ if: [present(v("row.proposed_hours")), { cat: [v("row.entry_hours"), " h → ", v("row.proposed_hours"), " h"] }, ""] }, { if: [present(v("row.proposed_note")), { cat: ["note: ", v("row.proposed_note")] }, ""] }], "; "] } } },
  { op: "addDerived", args: { record: "change_request", name: "concerns_me", type: "boolean", expression: eq(v("row.entry_person_id"), v("user.key")) } },
  { op: "addDerived", args: { record: "change_request", name: "i_asked", type: "boolean", expression: eq(v("row.requested_by_id"), v("user.key")) } },
  { op: "addDerived", args: { record: "change_request", name: "i_lead", type: "boolean", expression: eq(v("row.entry_lead_id"), v("user.key")) } },
];

/* ---------- batch 3: who sees what ---------- */
const access = [
  { op: "addAccess", args: { id: "person-member", record: "person", roles: [MEMBER], when: eq(v("row.id"), v("user.key")), description: "Team members see themselves" } },
  { op: "addAccess", args: { id: "person-lead", record: "person", roles: [LEAD], when: or(eq(v("row.id"), v("user.key")), v("row.on_my_projects")), description: "Project leads see the people on their projects" } },
  { op: "addAccess", args: { id: "person-all", record: "person", roles: [FINANCE, LEADERSHIP, ADMIN], description: "Operations, finance, leadership and administrators see everyone" } },
  { op: "addAccess", args: { id: "project-member", record: "project", roles: [MEMBER], when: or(v("row.on_it"), v("row.internal")), description: "Team members see the projects they are on, and internal projects" } },
  { op: "addAccess", args: { id: "project-lead", record: "project", roles: [LEAD], when: or(v("row.i_lead"), v("row.on_it"), v("row.internal")), description: "Project leads see their projects" } },
  { op: "addAccess", args: { id: "project-all", record: "project", roles: [FINANCE, LEADERSHIP, ADMIN], description: "Everything, for operations, finance, leadership and administrators" } },
  { op: "addAccess", args: { id: "assignment-member", record: "assignment", roles: [MEMBER], when: mine } },
  { op: "addAccess", args: { id: "assignment-lead", record: "assignment", roles: [LEAD], when: or(mine, v("row.i_lead")) } },
  { op: "addAccess", args: { id: "assignment-all", record: "assignment", roles: [FINANCE, LEADERSHIP, ADMIN] } },
  { op: "addAccess", args: { id: "rate-lead", record: "rate", roles: [LEAD], when: and(eq(v("row.kind"), "bill"), v("row.on_my_project")), description: "Project leads see the bill rates on their projects" } },
  { op: "addAccess", args: { id: "rate-all", record: "rate", roles: [FINANCE, LEADERSHIP, ADMIN], description: "Cost rates are seen only by finance, leadership and the administrators who set them" } },
  { op: "addAccess", args: { id: "budget-lead", record: "budget", roles: [LEAD], when: v("row.on_my_project") } },
  { op: "addAccess", args: { id: "budget-all", record: "budget", roles: [FINANCE, LEADERSHIP] } },
  { op: "addAccess", args: { id: "entry-member", record: "time_entry", roles: [MEMBER], when: mine, description: "Team members see their own time" } },
  { op: "addAccess", args: { id: "entry-lead", record: "time_entry", roles: [LEAD], when: or(mine, eq(v("row.lead_id"), v("user.key"))), description: "Project leads see all time on their projects" } },
  { op: "addAccess", args: { id: "entry-all", record: "time_entry", roles: [FINANCE, LEADERSHIP, ADMIN], description: "Operations, finance, leadership and administrators see all time" } },
  { op: "addAccess", args: { id: "week-member", record: "timesheet_week", roles: [MEMBER], when: mine } },
  { op: "addAccess", args: { id: "week-lead", record: "timesheet_week", roles: [LEAD], when: or(mine, v("row.i_lead")) } },
  { op: "addAccess", args: { id: "week-all", record: "timesheet_week", roles: [FINANCE, LEADERSHIP, ADMIN] } },
  { op: "addAccess", args: { id: "decision-member", record: "project_decision", roles: [MEMBER], when: v("row.is_mine"), description: "People see the decisions on their own weeks" } },
  { op: "addAccess", args: { id: "decision-lead", record: "project_decision", roles: [LEAD], when: or(v("row.is_mine"), v("row.i_lead")), description: "Leads see the decisions on their projects" } },
  { op: "addAccess", args: { id: "decision-all", record: "project_decision", roles: [FINANCE, LEADERSHIP, ADMIN] } },
  { op: "addAccess", args: { id: "request-member", record: "change_request", roles: [MEMBER], when: or(v("row.concerns_me"), v("row.i_asked")), description: "The person who logged the entry sees requests about it" } },
  { op: "addAccess", args: { id: "request-lead", record: "change_request", roles: [LEAD], when: or(v("row.concerns_me"), v("row.i_asked"), v("row.i_lead")), description: "The approver (the project's lead) sees them too" } },
  { op: "addAccess", args: { id: "request-all", record: "change_request", roles: [FINANCE, LEADERSHIP], description: "Finance sees every request" } },
];

/* ---------- batch 4: what people can do ---------- */
const weekRow = (person, week) => rows("timesheet_week", and(eq(v("row.person_id"), person), eq(v("row.week_start"), week)));
/* Time can go on a (week, project) line while the week is not submitted, or when that project was returned on it. */
const lineOpen = (week, projectId) => or(
  eq({ count: [weekRow(v("user.key"), week)] }, 0),
  any(rows("project_decision", and(eq(v("row.week_person_id"), v("user.key")), eq(v("row.week_start"), week), eq(v("row.project_id"), projectId), eq(v("row.status"), "returned"), v("row.effective")))),
);
const weekIs = (idVar, cond) => ({ some: [rows("timesheet_week"), and(eq(v("row.id"), v(idVar)), cond)] });
const linePending = (weekVar, projectVar) => any(rows("time_entry", and(eq(v("row.week_id"), v(weekVar)), eq(v("row.project_id"), v(projectVar)), eq(v("row.approval"), "submitted"))));
const monthOpen = (day) => not({ some: [rows("month_lock"), eq(v("row.month"), { month: [day] })] });
const projectIs = (idVar, cond) => ({ some: [rows("project"), and(eq(v("row.id"), v(idVar)), cond)] });
const assignedOrInternal = (idVar) => or({ some: [rows("assignment"), and(eq(v("row.person_id"), v("user.key")), eq(v("row.project_id"), v(idVar)))] }, projectIs(idVar, v("row.internal")));
const dayTotal = (dayVar, exceptVar) => sum(rows("time_entry", and(eq(v("row.person_id"), v("user.key")), eq(v("row.day"), v(dayVar)), exceptVar ? ne(v("row.id"), v(exceptVar)) : true)), "hours");
const hoursChecks = (hoursVar) => [
  { id: "positive-hours", when: and({ ">": [v(hoursVar), 0] }, { "<=": [v(hoursVar), 24] }), message: "Enter the hours: more than 0, at most 24." },
  { id: "quarter-hours", when: quarterHours(v(hoursVar)), message: "Enter hours in quarter hours: 0.25, 0.5, 0.75 and so on." },
];
const actions = [
  // Team members
  { op: "addAction", args: { id: "log-time", name: "Log time", record: "time_entry", kind: "create", inputs: ["person_id", "day", "project_id", "task_id", "hours", "billable", "note"], optional: ["task_id", "note"], roles: [MEMBER], preconditions: [
    { id: "own-time", when: eq(v("params.person_id"), v("user.key")), message: "You can only log your own time." },
    ...hoursChecks("params.hours"),
    { id: "on-project", when: assignedOrInternal("params.project_id"), message: "You can only log time to projects you are on, or internal projects." },
    { id: "active-project", when: projectIs("params.project_id", eq(v("row.status"), "active")), message: "That project is not active." },
    { id: "task-on-project", when: or(not(present(v("params.task_id"))), { some: [rows("task"), and(eq(v("row.id"), v("params.task_id")), eq(v("row.project_id"), v("params.project_id")))] }), message: "Choose a task of that project." },
    { id: "billable-allowed", when: or(not(v("params.billable")), projectIs("params.project_id", v("row.billable"))), message: "That project is not billable: log this time as non-billable." },
    { id: "day-limit", when: { "<=": [{ "+": [dayTotal("params.day"), v("params.hours")] }, 24] }, message: "That would be more than 24 hours on one day." },
    { id: "week-open", when: lineOpen({ "start-of-week": [v("params.day")] }, v("params.project_id")), message: "That week is submitted. Withdraw it (if nothing on it is decided yet), or wait: if its lead returns this project, you can change it." },
    { id: "month-open", when: monthOpen(v("params.day")), message: "That month is locked. Ask finance for a correction." },
  ] } },
  { op: "addAction", args: { id: "change-entry", name: "Change entry", record: "time_entry", kind: "update", inputs: ["hours", "billable", "note", "task_id"], optional: ["note", "task_id"], roles: [MEMBER], preconditions: [
    { id: "own-time", when: eq(v("params.target.person_id"), v("user.key")), message: "You can only change your own time." },
    { id: "editable", when: v("params.target.editable"), message: "This entry is submitted, approved or in a locked month. Withdraw the week (if nothing on it is decided yet), or ask finance for a correction." },
    ...hoursChecks("params.hours"),
    { id: "billable-allowed", when: or(not(v("params.billable")), projectIs("params.target.project_id", v("row.billable"))), message: "That project is not billable." },
    { id: "day-limit", when: { "<=": [{ "+": [dayTotal("params.target.day", "params.target.id"), v("params.hours")] }, 24] }, message: "That would be more than 24 hours on one day." },
  ] } },
  { op: "addAction", args: { id: "remove-entry", name: "Remove entry", record: "time_entry", kind: "delete", roles: [MEMBER], preconditions: [
    { id: "own-time", when: eq(v("params.target.person_id"), v("user.key")), message: "You can only remove your own time." },
    { id: "editable", when: v("params.target.editable"), message: "This week is submitted, approved or in a locked month." },
    { id: "no-requests", when: eq(v("params.target.open_requests"), 0), message: "There is an open change request on this entry: make the change or decline it first." },
  ] } },
  { op: "addAction", args: { id: "submit-week", name: "Submit week", record: "timesheet_week", kind: "create", inputs: ["person_id", "week_start", "submitted_on", "submitted_at"], roles: [MEMBER], preconditions: [
    { id: "own-week", when: eq(v("params.person_id"), v("user.key")), message: "You can only submit your own week." },
    { id: "monday", when: eq({ "start-of-week": [v("params.week_start")] }, v("params.week_start")), message: "Choose the Monday the week starts on." },
    { id: "not-future", when: { "<=": [v("params.week_start"), today] }, message: "That week hasn't started yet." },
    { id: "not-yet", when: eq({ count: [weekRow(v("user.key"), v("params.week_start"))] }, 0), message: "That week is already submitted. If it was returned, submit it again from My timesheets." },
    { id: "has-time", when: { ">": [{ count: [entriesOfWeek("user.key", "params.week_start")] }, 0] }, message: "There is no time on that week yet." },
  ] } },
  { op: "addAction", args: { id: "resubmit-week", name: "Submit again", record: "timesheet_week", kind: "update", inputs: ["submitted_on", "submitted_at"], roles: [MEMBER], preconditions: [
    { id: "own-week", when: eq(v("params.target.person_id"), v("user.key")), message: "You can only submit your own week." },
    { id: "returned", when: eq(v("params.target.status"), "returned"), message: "Only a week with a returned project can be submitted again." },
  ] } },
  { op: "addAction", args: { id: "withdraw-week", name: "Withdraw week", record: "timesheet_week", kind: "delete", roles: [MEMBER], preconditions: [
    { id: "own-week", when: eq(v("params.target.person_id"), v("user.key")), message: "You can only withdraw your own week." },
    { id: "undecided", when: eq({ count: [rows("project_decision", eq(v("row.week_id"), v("params.target.id")))] }, 0), message: "A lead has already decided on part of this week, so it can't be withdrawn. Ask them to return the project you need to change." },
  ] } },
  // Project leads (finance too): a decision on one project's time in one person's week.
  ...[["approve-project", "Approve project time", "approved", []], ["return-project", "Return project time", "returned", ["reason"]]].map(([id, name, status, extra]) => (
    { op: "addAction", args: { id, name, record: "project_decision", kind: "create", inputs: ["week_id", "project_id", ...extra, "decided_on", "decided_at", "decided_by"], set: { status }, roles: [LEAD, FINANCE], preconditions: [
      { id: "pending", when: linePending("params.week_id", "params.project_id"), message: "Nothing on that project is waiting for a decision this week." },
      { id: "not-own", when: weekIs("params.week_id", ne(v("row.person_id"), v("user.key"))), message: "You can't decide on your own time: another lead or finance does." },
      { id: "may-decide", when: or({ in: [FINANCE, v("user.roles")] }, projectIs("params.project_id", eq(v("row.lead_id"), v("user.key")))), message: "Only the project's lead, or finance, decides on its time." },
      ...(status === "returned" ? [{ id: "has-reason", when: present(v("params.reason")), message: "Say what needs to change." }] : []),
    ] } })),
  { op: "addAction", args: { id: "request-change", name: "Request a change", description: "Asks for a change to an entry; the person who logged it, their project lead and finance see it at once", record: "change_request", kind: "create", inputs: ["entry_id", "requested_by_id", "reason", "proposed_hours", "proposed_note", "requested_on"], optional: ["proposed_hours", "proposed_note"], set: { status: "open" }, roles: [LEAD, FINANCE, LEADERSHIP], preconditions: [
    { id: "known", when: eq(v("params.requested_by_id"), v("user.key")), message: "You need to be in the app's people list to request changes." },
    { id: "has-reason", when: present(v("params.reason")), message: "Say why the entry should change." },
    { id: "proposes", when: or(present(v("params.proposed_hours")), present(v("params.proposed_note"))), message: "Propose new hours, a new note, or both." },
    { id: "quarter-hours", when: or(not(present(v("params.proposed_hours"))), and({ ">=": [v("params.proposed_hours"), 0] }, quarterHours(v("params.proposed_hours")))), message: "Propose hours in quarter hours." },
    { id: "one-open", when: not({ some: [rows("change_request"), and(eq(v("row.entry_id"), v("params.entry_id")), eq(v("row.state"), "Open"))] }), message: "There is already an open request on this entry." },
  ] } },
  { op: "addAction", args: { id: "withdraw-request", name: "Withdraw request", record: "change_request", kind: "update", set: { status: "withdrawn" }, roles: [LEAD, FINANCE, LEADERSHIP], preconditions: [
    { id: "mine", when: v("params.target.i_asked"), message: "Only the person who asked can withdraw it." },
    { id: "open", when: eq(v("params.target.state"), "Open"), message: "This request is no longer open." },
  ] } },
  { op: "addAction", args: { id: "decline-request", name: "Decline request", record: "change_request", kind: "update", inputs: ["response"], set: { status: "declined" }, roles: [MEMBER, FINANCE], preconditions: [
    { id: "open", when: eq(v("params.target.state"), "Open"), message: "This request is no longer open." },
    { id: "may-decline", when: or(v("params.target.concerns_me"), { in: [FINANCE, v("user.roles")] }), message: "Only the person who logged the entry, or finance, can decline it." },
    { id: "has-response", when: present(v("params.response")), message: "Say why you are declining it." },
  ] } },
  // Operations and finance
  { op: "addAction", args: { id: "correct-entry", name: "Correct entry", description: "Changes approved or locked time; the reason stays on the entry and in the audit trail", record: "time_entry", kind: "update", inputs: ["hours", "billable", "note", "correction_reason"], optional: ["note"], roles: [FINANCE], preconditions: [
    ...hoursChecks("params.hours"),
    { id: "has-reason", when: present(v("params.correction_reason")), message: "Give the reason for the correction: it stays on record." },
  ] } },
  { op: "addAction", args: { id: "lock-month", name: "Lock month", record: "month_lock", kind: "create", inputs: ["month", "locked_on", "locked_by"], roles: [FINANCE], preconditions: [
    { id: "format", when: eq({ month: [{ cat: [v("params.month"), "-01"] }] }, v("params.month")), message: "Enter the month as YYYY-MM, for example 2026-11." },
    { id: "past", when: { "<": [v("params.month"), thisMonth] }, message: "Only a month that has ended can be locked." },
    { id: "not-locked", when: not({ some: [rows("month_lock"), eq(v("row.month"), v("params.month"))] }), message: "That month is already locked." },
    { id: "all-approved", when: { all: [rows("time_entry", eq(v("row.month"), v("params.month"))), eq(v("row.approval"), "approved")] }, message: "Some time in that month is not approved yet: see Month close." },
  ] } },
  { op: "addAction", args: { id: "add-client", name: "Add client", record: "client", kind: "create", inputs: ["name", "code"], set: { active: true }, roles: [FINANCE], preconditions: [
    { id: "unique", when: not({ some: [rows("client"), eq({ lower: v("row.code") }, { lower: v("params.code") })] }), message: "There is already a client with that code." },
  ] } },
  { op: "addAction", args: { id: "change-client", name: "Change client", record: "client", kind: "update", inputs: ["name", "code", "active"], roles: [FINANCE] } },
  { op: "addAction", args: { id: "add-project", name: "Add project", record: "project", kind: "create", inputs: ["code", "name", "client_id", "lead_id", "billable", "internal", "starts_on", "ends_on"], optional: ["client_id", "lead_id", "starts_on", "ends_on"], set: { status: "active" }, roles: [FINANCE], preconditions: [
    { id: "unique", when: not({ some: [rows("project"), eq({ lower: v("row.code") }, { lower: v("params.code") })] }), message: "There is already a project with that code." },
    { id: "client-or-internal", when: or(present(v("params.client_id")), v("params.internal")), message: "Choose the client, or mark the project internal." },
    { id: "dates", when: or(not(present(v("params.ends_on"))), not(present(v("params.starts_on"))), { ">=": [v("params.ends_on"), v("params.starts_on")] }), message: "The end date can't be before the start." },
  ] } },
  { op: "addAction", args: { id: "change-project", name: "Change project", record: "project", kind: "update", inputs: ["name", "lead_id", "billable", "status", "ends_on"], optional: ["lead_id", "ends_on"], roles: [FINANCE] } },
  { op: "addAction", args: { id: "add-task", name: "Add task", record: "task", kind: "create", inputs: ["project_id", "name"], set: { active: true }, roles: [FINANCE, LEAD], preconditions: [
    { id: "may-add", when: or({ in: [FINANCE, v("user.roles")] }, projectIs("params.project_id", eq(v("row.lead_id"), v("user.key")))), message: "Leads add tasks to their own projects." },
  ] } },
  { op: "addAction", args: { id: "assign-person", name: "Put on project", record: "assignment", kind: "create", inputs: ["person_id", "project_id", "role_on_project"], optional: ["role_on_project"], roles: [FINANCE, LEAD], preconditions: [
    { id: "may-assign", when: or({ in: [FINANCE, v("user.roles")] }, projectIs("params.project_id", eq(v("row.lead_id"), v("user.key")))), message: "Leads put people on their own projects." },
    { id: "not-yet", when: not({ some: [rows("assignment"), and(eq(v("row.person_id"), v("params.person_id")), eq(v("row.project_id"), v("params.project_id")))] }), message: "That person is already on the project." },
  ] } },
  { op: "addAction", args: { id: "unassign-person", name: "Take off project", record: "assignment", kind: "delete", roles: [FINANCE, LEAD], preconditions: [
    { id: "may-unassign", when: or({ in: [FINANCE, v("user.roles")] }, v("params.target.i_lead")), message: "Leads change their own projects' teams." },
  ] } },
  { op: "addAction", args: { id: "add-rate", name: "Add rate", record: "rate", kind: "create", inputs: ["kind", "amount", "starts_on", "project_id", "person_id"], optional: ["project_id", "person_id"], roles: [FINANCE, ADMIN], preconditions: [
    { id: "positive", when: { ">": [v("params.amount"), 0] }, message: "Enter a rate above 0." },
    { id: "bill-on-project", when: or(eq(v("params.kind"), "cost"), present(v("params.project_id"))), message: "A bill rate is for a project (and, optionally, one person on it)." },
    { id: "cost-for-person", when: or(eq(v("params.kind"), "bill"), and(present(v("params.person_id")), not(present(v("params.project_id"))))), message: "A cost rate is for one person, not a project." },
  ] } },
  { op: "addAction", args: { id: "add-budget", name: "Add budget", record: "budget", kind: "create", inputs: ["project_id", "kind", "amount", "note"], optional: ["note"], roles: [FINANCE], preconditions: [
    { id: "positive", when: { ">": [v("params.amount"), 0] }, message: "Enter an amount above 0." },
  ] } },
  { op: "addAction", args: { id: "change-budget", name: "Change budget", record: "budget", kind: "update", inputs: ["amount", "note"], optional: ["note"], roles: [FINANCE], preconditions: [
    { id: "positive", when: { ">": [v("params.amount"), 0] }, message: "Enter an amount above 0." },
  ] } },
  // Administrators
  { op: "addAction", args: { id: "add-person", name: "Add person", record: "person", kind: "create", inputs: ["name", "email", "team", "target_hours"], optional: ["team"], set: { active: true }, roles: [ADMIN], preconditions: [
    { id: "unique", when: not({ some: [rows("person"), eq({ lower: v("row.email") }, { lower: v("params.email") })] }), message: "Someone with that email is already here." },
    { id: "target", when: and({ ">=": [v("params.target_hours"), 0] }, { "<=": [v("params.target_hours"), 80] }), message: "Enter target hours between 0 and 80." },
  ] } },
  { op: "addAction", args: { id: "change-person", name: "Change person", record: "person", kind: "update", inputs: ["name", "team", "target_hours"], optional: ["team"], roles: [ADMIN] } },
  { op: "addAction", args: { id: "deactivate-person", name: "Deactivate", description: "They can no longer log time; their history stays", record: "person", kind: "update", set: { active: false }, roles: [ADMIN], preconditions: [{ id: "active", when: v("params.target.active"), message: "Already deactivated." }] } },
  { op: "addAction", args: { id: "reactivate-person", name: "Reactivate", record: "person", kind: "update", set: { active: true }, roles: [ADMIN], preconditions: [{ id: "inactive", when: not(v("params.target.active")), message: "Already active." }] } },
];

/* ---------- batch 5: the screens ---------- */
const bindRow = [{ parameter: "target", from: "row" }];
const bindParam = [{ parameter: "target", from: "param" }];
const todayValue = (parameter) => ({ parameter, from: "value", value: rule(today) });
const userName = (parameter) => ({ parameter, from: "value", value: rule(v("user.name")) });
const myProjects = { record: R("project"), label: F("project", "name"), filter: rule(and(eq(v("row.status"), "active"), or(v("row.on_it"), v("row.internal")))) };
const entryColumns = (who) => [
  { field: F("time_entry", "day"), label: "Date", format: "date", priority: true },
  ...(who !== "member" ? [{ derived: "time_entry_person_name", label: "Person", priority: true }] : []),
  { derived: "time_entry_project_name", label: "Project", secondary: rule(v("row.task_name")), priority: true },
  { field: F("time_entry", "hours"), label: "Hours", format: "hours", numeric: true, priority: true },
  { derived: "time_entry_billable_label", label: "Billable" },
  { field: F("time_entry", "note"), label: "Note", wide: true },
  { derived: "time_entry_approval", label: "Approval", format: "status", status: APPROVAL },
];
const changeEntryInputs = [
  { parameter: "hours", label: "Hours", control: "hours", default: rule(v("row.hours")) },
  { parameter: "billable", label: "Billable", control: "switch", default: rule(v("row.billable")) },
  { parameter: "note", label: "Note", control: "textarea", default: rule(v("row.note")) },
  { parameter: "task_id", label: "Task", control: "select", options: { record: R("task"), label: F("task", "name"), filter: rule(v("row.active")) }, default: rule(v("row.task_id")) },
];
const memberEntryActions = [
  { action: "change-entry", label: "Change", bind: bindRow, when: rule(and(v("row.editable"), eq(v("row.person_id"), v("user.key")))), inputs: changeEntryInputs, success: { toast: "Entry changed." } },
  { action: "remove-entry", label: "Remove", emphasis: "destructive", bind: bindRow, when: rule(and(v("row.editable"), eq(v("row.person_id"), v("user.key")))), confirm: { title: rule({ cat: ["Remove ", v("row.summary"), "?"] }), message: "The entry is removed; the audit trail keeps a record of it.", confirmLabel: "Remove" }, success: { toast: "Entry removed." } },
];
const requestChange = { action: "request-change", label: "Request a change", bind: [{ parameter: "entry_id", from: "row" }, { parameter: "requested_by_id", from: "user" }, todayValue("requested_on")], when: rule(ne(v("row.person_id"), v("user.key"))), roles: [LEAD, FINANCE, LEADERSHIP], inputs: [
  { parameter: "reason", label: "Why it should change", control: "textarea", hint: "The person who logged it, their project lead and finance all see this." },
  { parameter: "proposed_hours", label: "Hours it should be", control: "hours", default: rule(v("row.hours")) },
  { parameter: "proposed_note", label: "Note it should have", control: "textarea", default: rule(v("row.note")) },
], success: { toast: "Change requested: the person, their lead and finance can see it now." } };
const correctEntry = { action: "correct-entry", label: "Correct", bind: bindRow, roles: [FINANCE], inputs: [
  { parameter: "hours", label: "Hours", control: "hours", default: rule(v("row.hours")) },
  { parameter: "billable", label: "Billable", control: "switch", default: rule(v("row.billable")) },
  { parameter: "note", label: "Note", control: "textarea", default: rule(v("row.note")) },
  { parameter: "correction_reason", label: "Reason for the correction", control: "textarea", hint: "Kept on the entry and in the audit trail." },
], success: { toast: "Entry corrected. The reason is on record." } };
const logTime = { action: "log-time", label: "Log time", emphasis: "primary", bind: [{ parameter: "person_id", from: "user" }], roles: [MEMBER], inputs: [
  { parameter: "day", label: "Date", control: "date", default: rule(today) },
  { parameter: "project_id", label: "Project", control: "select", options: myProjects },
  { parameter: "task_id", label: "Task", control: "select", options: { record: R("task"), label: F("task", "name"), filter: rule(v("row.active")) } },
  { parameter: "hours", label: "Hours", control: "hours", hint: "In quarter hours, e.g. 1.5" },
  { parameter: "billable", label: "Billable", control: "switch", default: rule(true) },
  { parameter: "note", label: "What you did", control: "textarea" },
], success: { toast: "Time logged." } };
const nowValue = (parameter) => ({ parameter, from: "value", value: rule({ now: [] }) });
const submitWeek = (week, label) => ({ action: "submit-week", label, emphasis: "primary", bind: [{ parameter: "person_id", from: "user" }, { parameter: "week_start", from: "value", value: rule(week) }, todayValue("submitted_on"), nowValue("submitted_at")], roles: [MEMBER],
  when: rule(and({ some: [rows("time_entry"), and(eq(v("row.person_id"), v("user.key")), eq(v("row.week"), week))] }, eq({ count: [weekRow(v("user.key"), week)] }, 0), { "<=": [week, today] })),
  confirm: { title: rule({ cat: ["Submit the week of ", { "short-date": week }, "?"] }), message: "Each project's lead reviews the time on their project. You can withdraw the week until someone decides on it.", confirmLabel: "Submit" },
  success: { toast: "Week submitted for review." } });
const myWeekId = (week) => rule(first(weekRow(v("user.key"), week), "id"));
const myWeekStatus = (week) => ({ coalesce: [first(weekRow(v("user.key"), week), "status"), "draft"] });
const resubmitWeek = (week) => ({ action: "resubmit-week", label: "Submit again", emphasis: "primary", roles: [MEMBER], bind: [{ parameter: "target", from: "value", value: myWeekId(week) }, todayValue("submitted_on"), nowValue("submitted_at")],
  when: rule(eq(myWeekStatus(week), "returned")),
  confirm: { title: rule({ cat: ["Submit the week of ", { "short-date": week }, " again?"] }), message: "The leads of the returned projects review your changes. Approved projects stay approved.", confirmLabel: "Submit again" },
  success: { toast: "Week submitted again." } });
const withdrawWeek = (week) => ({ action: "withdraw-week", label: "Withdraw week", roles: [MEMBER], bind: [{ parameter: "target", from: "value", value: myWeekId(week) }],
  when: rule(and(eq(myWeekStatus(week), "submitted"), eq({ count: [rows("project_decision", eq(v("row.week_id"), { first: [{ map: [weekRow(v("user.key"), week), v("row.id")] }] }))] }, 0))),
  confirm: { title: rule({ cat: ["Withdraw the week of ", { "short-date": week }, "?"] }), message: "It comes back to you to change, and leaves your leads' review list.", confirmLabel: "Withdraw" },
  success: { toast: "Week withdrawn: you can change it now." } });
const reqColumns = [
  { derived: "change_request_state", label: "Status", format: "status", status: REQUEST_STATE, priority: true },
  { derived: "change_request_entry_summary", label: "Entry", priority: true, secondary: rule(v("row.entry_person")) },
  { derived: "change_request_proposal", label: "Proposed", wide: true },
  { field: F("change_request", "reason"), label: "Why", wide: true },
  { derived: "change_request_requested_by", label: "Asked by", secondary: rule({ "short-date": v("row.requested_on") }) },
  { field: F("change_request", "response"), label: "Response" },
];
const reqActions = [
  { action: "change-entry", label: "Make this change", emphasis: "primary", roles: [MEMBER], bind: [{ parameter: "target", from: "value", value: rule(v("row.entry_id")) }],
    when: rule(and(v("row.concerns_me"), eq(v("row.state"), "Open"), v("row.entry_editable"))), inputs: [
      { parameter: "hours", label: "Hours", control: "hours", default: rule({ coalesce: [v("row.proposed_hours"), v("row.entry_hours")] }) },
      { parameter: "billable", label: "Billable", control: "switch", default: rule({ first: [{ map: [{ related: "change_request_entry_id" }, v("row.billable")] }] }) },
      { parameter: "note", label: "Note", control: "textarea", default: rule({ coalesce: [v("row.proposed_note"), v("row.entry_note")] }) },
    ], success: { toast: "Entry changed: the request shows as applied." } },
  { action: "correct-entry", label: "Apply as a correction", emphasis: "primary", roles: [FINANCE], bind: [{ parameter: "target", from: "value", value: rule(v("row.entry_id")) }],
    when: rule(and(eq(v("row.state"), "Open"), not(v("row.entry_editable")))), inputs: [
      { parameter: "hours", label: "Hours", control: "hours", default: rule({ coalesce: [v("row.proposed_hours"), v("row.entry_hours")] }) },
      { parameter: "billable", label: "Billable", control: "switch", default: rule({ first: [{ map: [{ related: "change_request_entry_id" }, v("row.billable")] }] }) },
      { parameter: "note", label: "Note", control: "textarea", default: rule({ coalesce: [v("row.proposed_note"), v("row.entry_note")] }) },
      { parameter: "correction_reason", label: "Reason for the correction", control: "textarea", default: rule({ cat: ["Change request: ", v("row.reason")] }) },
    ], success: { toast: "Corrected: the request shows as applied." } },
  { action: "decline-request", label: "Decline", bind: bindRow, roles: [MEMBER, FINANCE], when: rule(and(eq(v("row.state"), "Open"), or(v("row.concerns_me"), { in: [FINANCE, v("user.roles")] }))), inputs: [{ parameter: "response", label: "Why not", control: "textarea" }], success: { toast: "Request declined." } },
  { action: "withdraw-request", label: "Withdraw", emphasis: "text", bind: bindRow, roles: [LEAD, FINANCE, LEADERSHIP], when: rule(and(v("row.i_asked"), eq(v("row.state"), "Open"))), success: { toast: "Request withdrawn." } },
];
const openRequestsFor = (cond) => ({ count: [rows("change_request", and(eq(v("row.state"), "Open"), cond))] });
const weekColumns = [
  { derived: "timesheet_week_person_name", label: "Person", priority: true, link: { screen: "week", param: rule(v("row.id")) } },
  { derived: "timesheet_week_label", label: "Week", priority: true },
  { derived: "timesheet_week_hours", label: "Hours", format: "hours", numeric: true, priority: true },
  { derived: "timesheet_week_billable_hours", label: "Billable", format: "hours", numeric: true },
  { derived: "timesheet_week_waiting_on_me", label: "Waiting on you", wide: true, priority: true },
  { derived: "timesheet_week_status", label: "Status", format: "status", status: WEEK_STATUS },
];
/* On the week screen, one row per project with time on the week: the project's hours and its decision. */
const weekLines = (cond) => rows("time_entry", and(eq(v("row.person_id"), v("record.person_id")), eq(v("row.week"), v("record.week_start")), eq(v("row.project_id"), v("outer.id")), cond ?? true));
const projectApproval = { if: [any(weekLines(eq(v("row.approval"), "returned"))), "returned", { if: [any(weekLines(eq(v("row.approval"), "submitted"))), "submitted", "approved"] }] };
const mayDecide = and(not(v("record.is_mine")), or(v("row.i_lead"), { in: [FINANCE, v("user.roles")] }), any(weekLines(eq(v("row.approval"), "submitted"))));
const decide = (action, label, emphasis, extra) => ({ action, label, emphasis, roles: [LEAD, FINANCE], bind: [{ parameter: "week_id", from: "param" }, { parameter: "project_id", from: "row" }, todayValue("decided_on"), nowValue("decided_at"), userName("decided_by")],
  when: rule(mayDecide), ...extra });
const approveProject = decide("approve-project", "Approve", "primary", { success: { toast: rule({ cat: ["Approved: ", v("row.name"), "."] }) } });
const returnProject = decide("return-project", "Return", "secondary", { inputs: [{ parameter: "reason", label: "What needs to change", control: "textarea", hint: "They see this on their week, and can change only this project's time." }], success: { toast: rule({ cat: ["Returned: ", v("row.name"), ", with your reason."] }) } });

const screens = [
  { op: "removeScreen", args: { id: "home" } },
  { op: "putScreen", args: {
    id: "my-week", title: "My week", pattern: "dashboard", roles: [MEMBER],
    description: "Type hours into each day, in quarter hours. Each week starts with last week's lines; submit the week when it's done.",
    actions: [{ ...logTime, label: "Log time with a note", emphasis: "secondary" }],
    regions: [
      { id: "not-in-list", kind: "notice", tone: "warning", title: "You are not in this app's people list yet", message: "Ask the app's administrator to add you with your sign-in email.", when: rule(not(present(v("user.key")))) },
      { id: "returned", kind: "notice", tone: "warning", title: "Time came back to you: change that project's time, then submit the week again", message: rule({ join: [{ map: [rows("timesheet_week", and(mine, eq(v("row.status"), "returned"))), { cat: [v("row.label"), " · ", v("row.returned_reasons")] }] }, "; "] }), when: rule({ some: [rows("timesheet_week"), and(mine, eq(v("row.status"), "returned"))] }) },
      { id: "requests", kind: "notice", tone: "info", title: "Someone asked for a change to your time", message: "See Change requests: make the change, or decline it with a reason.", when: rule({ ">": [openRequestsFor(v("row.concerns_me")), 0] }) },
      { id: "grid", kind: "week-grid", title: "Your week", record: R("time_entry"), filter: rule(mine),
        date: F("time_entry", "day"), measure: { aggregate: "sum", field: F("time_entry", "hours"), format: "hours", label: "Hours" },
        rowBy: [
          { field: F("time_entry", "project_id"), label: "Project", options: myProjects },
          { field: F("time_entry", "task_id"), label: "Task", options: { record: R("task"), label: F("task", "name"), filter: rule(and(v("row.active"), eq(v("row.project_id"), v("input.project_id")))) } },
        ],
        label: { derived: "time_entry_project_name" }, detail: { derived: "time_entry_task_name" }, carryWeeks: 1,
        cell: {
          create: { action: "log-time", roles: [MEMBER], when: rule(and(present(v("user.key")), lineOpen(v("week.start"), v("cell.project_id")))), bind: [
            { parameter: "person_id", from: "user" }, { parameter: "day", from: "value", value: rule(v("cell.day")) },
            { parameter: "project_id", from: "value", value: rule(v("cell.project_id")) }, { parameter: "task_id", from: "value", value: rule(v("cell.task_id")) },
            { parameter: "hours", from: "value", value: rule(v("cell.amount")) },
            { parameter: "billable", from: "value", value: rule({ coalesce: [first(rows("project", eq(v("row.id"), v("cell.project_id"))), "billable"), false] }) },
          ] },
          change: { action: "change-entry", roles: [MEMBER], when: rule(and(v("row.editable"), eq(v("row.person_id"), v("user.key")))), bind: [...bindRow, { parameter: "hours", from: "value", value: rule(v("cell.amount")) }],
            inputs: changeEntryInputs.filter((c) => c.parameter !== "hours") },
          remove: { ...memberEntryActions[1], confirm: { title: rule({ cat: ["Remove ", v("row.summary"), "?"] }), message: "You cleared the cell: the entry is removed. The audit trail keeps a record of it.", confirmLabel: "Remove" } },
        },
        columns: [{ derived: "time_entry_task_name", label: "Task" }, { derived: "time_entry_billable_label", label: "Billable" }, { field: F("time_entry", "note"), label: "Note" }, { derived: "time_entry_approval", label: "Approval", format: "status", status: APPROVAL }],
        rowActions: memberEntryActions,
        weekStatus: { value: rule(myWeekStatus(v("week.start"))), format: "status", status: WEEK_STATUS },
        weekActions: [submitWeek(v("week.start"), "Submit week"), resubmitWeek(v("week.start")), withdrawWeek(v("week.start"))],
        empty: { title: "No time on this week yet", message: "Add a line for a project you're on, then type hours into each day. Next week starts with this week's lines." } },
      { id: "totals", kind: "stats", tiles: [
        { label: "This week", format: "hours", value: rule({ coalesce: [{ first: [{ map: [rows("person", eq(v("row.id"), v("user.key"))), v("row.hours_this_week")] }] }, 0] }) },
        { label: "Target", format: "hours", value: rule({ coalesce: [v("user.row.target_hours"), 0] }) },
        { label: "Billable this week", format: "hours", value: rule({ coalesce: [{ first: [{ map: [rows("person", eq(v("row.id"), v("user.key"))), v("row.billable_this_week")] }] }, 0] }) },
        { label: "This month", format: "hours", value: rule({ coalesce: [{ first: [{ map: [rows("person", eq(v("row.id"), v("user.key"))), v("row.hours_this_month")] }] }, 0] }) },
      ] },
    ],
  } },
  { op: "putScreen", args: {
    id: "my-time", title: "All my time", pattern: "collection", roles: [MEMBER],
    actions: [logTime],
    regions: [{ id: "all", kind: "collection", title: "All my time, newest first", record: R("time_entry"), filter: rule(mine), sort: [{ by: { field: F("time_entry", "day") }, direction: "descending" }],
      groupBy: { derived: "time_entry_week", format: "date", label: "Week of" }, search: [F("time_entry", "note")], columns: entryColumns("member"), rowActions: memberEntryActions,
      totals: [{ field: F("time_entry", "hours"), label: "Hours", format: "hours" }],
      empty: { title: "No time yet", message: "Log your first entry from My week." } }],
  } },
  { op: "putScreen", args: {
    id: "my-timesheets", title: "My timesheets", pattern: "collection", roles: [MEMBER],
    regions: [{ id: "weeks", kind: "collection", title: "Weeks you submitted", record: R("timesheet_week"), filter: rule(mine), sort: [{ by: { field: F("timesheet_week", "week_start") }, direction: "descending" }],
      columns: [
        { derived: "timesheet_week_label", label: "Week", priority: true, link: { screen: "week", param: rule(v("row.id")) } },
        { derived: "timesheet_week_status", label: "Status", format: "status", status: WEEK_STATUS, priority: true, secondary: rule({ coalesce: [v("row.returned_reasons"), ""] }) },
        { derived: "timesheet_week_hours", label: "Hours", format: "hours", numeric: true, priority: true },
        { derived: "timesheet_week_waiting_on", label: "Waiting on" },
        { derived: "timesheet_week_decisions", label: "Decided", wide: true },
      ],
      rowActions: [
        { action: "resubmit-week", label: "Submit again", emphasis: "primary", bind: [...bindRow, todayValue("submitted_on"), nowValue("submitted_at")], when: rule(eq(v("row.status"), "returned")), success: { toast: "Week submitted again." } },
        { action: "withdraw-week", label: "Withdraw", bind: bindRow, when: rule(and(eq(v("row.status"), "submitted"), eq({ count: [rows("project_decision", eq(v("row.week_id"), v("outer.id")))] }, 0))), confirm: { title: rule({ cat: ["Withdraw the ", { lower: v("row.label") }, "?"] }), message: "It goes back to you to change, and leaves your leads' review list.", confirmLabel: "Withdraw" }, success: { toast: "Week withdrawn: you can change it now." } },
      ],
      empty: { title: "Nothing submitted yet", message: "Submit a week from My week." } }],
  } },
  { op: "putScreen", args: {
    id: "week", title: rule({ cat: [v("record.person_name"), " · ", v("record.label")] }), description: rule({ cat: [v("record.hours"), " hours, ", v("record.billable_hours"), " billable"] }), pattern: "record", roles: EVERYONE,
    param: { id: "week", record: R("timesheet_week") }, back: { screen: "my-timesheets" },
    regions: [
      { id: "returned", kind: "notice", tone: "warning", title: "Returned", message: rule(v("record.returned_reasons")), when: rule(eq(v("record.status"), "returned")) },
      { id: "approved", kind: "notice", tone: "success", title: "Approved", message: rule(v("record.decisions")), when: rule(eq(v("record.status"), "approved")) },
      { id: "projects", kind: "collection", title: "By project", description: "Each project's lead (or finance) approves or returns the time on their project. A return reopens only that project's time.",
        record: R("project"), filter: rule(any(weekLines())), sort: [{ by: { field: F("project", "name") }, direction: "ascending" }],
        columns: [
          { field: F("project", "name"), label: "Project", priority: true, secondary: rule(v("row.client_name")) },
          { derived: "project_lead_name", label: "Lead" },
          { value: rule(round2(sum(weekLines(), "hours"))), label: "Hours", format: "hours", numeric: true, priority: true },
          { value: rule(projectApproval), label: "Decision", format: "status", status: APPROVAL, priority: true },
        ],
        rowActions: [approveProject, returnProject],
        empty: { title: "No time you can see on this week", message: "Project leads see the time on their own projects." } },
      { id: "entries", kind: "collection", title: "Time on this week", record: R("time_entry"), filter: rule(and(eq(v("row.person_id"), v("record.person_id")), eq(v("row.week"), v("record.week_start")))), sort: [{ by: { field: F("time_entry", "day") }, direction: "ascending" }],
        groupBy: { derived: "time_entry_project_name", label: "Project" },
        columns: entryColumns("lead"), rowActions: [requestChange], totals: [{ field: F("time_entry", "hours"), label: "Hours", format: "hours" }],
        empty: { title: "No time you can see on this week", message: "Project leads see the time on their own projects." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "requests", title: "Change requests", pattern: "queue", roles: EVERYONE,
    description: "Requests to change an entry. The person who logged it, their project lead and finance see each one as soon as it is made.",
    regions: [
      { id: "open", kind: "collection", title: "Open", record: R("change_request"), filter: rule(eq(v("row.state"), "Open")), sort: [{ by: { field: F("change_request", "requested_on") }, direction: "ascending" }],
        columns: reqColumns, rowActions: reqActions, empty: { title: "No open requests", message: "Leads and finance ask for changes from an entry's row." } },
      { id: "closed", kind: "collection", title: "Done", record: R("change_request"), filter: rule(ne(v("row.state"), "Open")), sort: [{ by: { field: F("change_request", "requested_on") }, direction: "descending" }],
        columns: reqColumns, empty: { title: "Nothing done yet", message: "Applied, declined and withdrawn requests are listed here." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "approve", title: "To approve", pattern: "queue", roles: [LEAD, FINANCE],
    description: "Weeks with time on your projects that is waiting for your decision (finance sees every project). Open a week to approve or return each project's time.",
    regions: [
      { id: "queue", kind: "collection", title: "Waiting for you, oldest first", record: R("timesheet_week"), filter: rule(v("row.awaiting_me")), sort: [{ by: { field: F("timesheet_week", "week_start") }, direction: "ascending" }],
        columns: weekColumns, empty: { title: "Nothing waiting", message: "Every project's time on submitted weeks has a decision." } },
      { id: "missing", kind: "collection", title: "Not submitted for last week", record: R("person"), filter: rule(and(v("row.active"), ne(v("row.id"), v("user.key")), { in: [v("row.last_week_status"), ["draft", "returned"]] })),
        columns: [{ field: F("person", "name"), label: "Person", priority: true }, { field: F("person", "team"), label: "Team" }, { derived: "person_last_week_status", label: "Last week", format: "status", status: WEEK_STATUS, priority: true }],
        empty: { title: "Everyone has submitted", message: "Every active person on your projects submitted last week." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "team-time", title: "Team time", pattern: "collection", roles: [LEAD, FINANCE, LEADERSHIP],
    regions: [{ id: "time", kind: "collection", title: "Time on your projects, this month and last", record: R("time_entry"), filter: rule({ in: [v("row.month"), [thisMonth, lastMonth]] }), sort: [{ by: { field: F("time_entry", "day") }, direction: "descending" }],
      groupBy: { derived: "time_entry_project_name", label: "Project" }, search: [F("time_entry", "note")], columns: entryColumns("lead"), rowActions: [requestChange, correctEntry],
      totals: [{ field: F("time_entry", "hours"), label: "Hours", format: "hours" }, { derived: "time_entry_amount", label: "Billable value", format: "currency" }],
      empty: { title: "No time this month", message: "Time logged to your projects appears here." } }],
  } },
  { op: "putScreen", args: {
    id: "budgets", title: "Budgets", pattern: "collection", roles: [LEAD, FINANCE, LEADERSHIP],
    actions: [{ action: "add-budget", label: "Add budget", emphasis: "secondary", roles: [FINANCE], inputs: [
      { parameter: "project_id", label: "Project", control: "select", options: { record: R("project"), label: F("project", "name") } },
      { parameter: "kind", label: "In", control: "select" }, { parameter: "amount", label: "Amount", control: "number" }, { parameter: "note", label: "Note" },
    ], success: { toast: "Budget added." } }],
    regions: [{ id: "projects", kind: "collection", title: "Budget against actuals", record: R("project"), filter: rule(and(not(v("row.internal")), or(v("row.i_lead"), { in: [FINANCE, v("user.roles")] }, { in: [LEADERSHIP, v("user.roles")] }))), sort: [{ by: { derived: "project_used_share" }, direction: "descending" }],
      columns: [
        { derived: "project_label", label: "Project", priority: true, secondary: rule(v("row.client_name")) },
        { derived: "project_lead_name", label: "Lead" },
        { derived: "project_hours_used", label: "Hours used", format: "hours", numeric: true, priority: true },
        { derived: "project_budget_hours", label: "Budget (hours)", format: "hours", numeric: true },
        { derived: "project_value_used", label: "Value used", format: "currency", numeric: true },
        { derived: "project_budget_money", label: "Budget (money)", format: "currency", numeric: true },
        { derived: "project_used_share", label: "Used", format: "percent", numeric: true, priority: true },
        { derived: "project_budget_state", label: "Budget", format: "status", status: { "Over budget": { tone: "closed", label: "Over budget" }, "Within budget": { tone: "live", label: "Within budget" }, "No budget": { tone: "neutral", label: "No budget" } } },
      ],
      empty: { title: "No projects to show", message: "Projects you lead, with their budgets, appear here." } }],
  } },
  { op: "putScreen", args: {
    id: "close", title: "Month close", pattern: "dashboard", roles: [FINANCE],
    description: "Check every week is approved, lock the month, then use the billing view for its billable hours and amounts.",
    actions: [{ action: "lock-month", label: "Lock last month", emphasis: "primary", bind: [todayValue("locked_on"), userName("locked_by")], inputs: [{ parameter: "month", label: "Month (YYYY-MM)", default: rule(lastMonth) }],
      confirm: { title: "Lock this month?", message: "Its time can then change only through a finance correction, with a reason.", confirmLabel: "Lock month" }, success: { toast: "Month locked." } }],
    regions: [
      { id: "counts", kind: "stats", tiles: [
        { label: "Last month: hours not approved", format: "hours", value: rule(round2(sum(rows("time_entry", and(eq(v("row.month"), lastMonth), ne(v("row.approval"), "approved"))), "hours"))) },
        { label: "Last month: billable value", format: "currency", value: rule(round2(sum(rows("time_entry", eq(v("row.month"), lastMonth)), "amount"))) },
        { label: "Weeks waiting for a decision", format: "number", value: rule({ count: [rows("timesheet_week", { in: [v("row.status"), ["submitted", "partly"]] })] }) },
        { label: "Open change requests", format: "number", value: rule(openRequestsFor(true)) },
      ] },
      { id: "unapproved", kind: "collection", title: "Last month's time not approved yet", record: R("time_entry"), filter: rule(and(eq(v("row.month"), lastMonth), ne(v("row.approval"), "approved"))),
        groupBy: { derived: "time_entry_person_name", label: "Person" }, columns: entryColumns("finance"), totals: [{ field: F("time_entry", "hours"), label: "Hours", format: "hours" }],
        empty: { title: "Everything is approved", message: "Last month can be locked." } },
      { id: "locks", kind: "collection", title: "Locked months", record: R("month_lock"), sort: [{ by: { field: F("month_lock", "month") }, direction: "descending" }],
        columns: [{ field: F("month_lock", "month"), label: "Month", priority: true }, { field: F("month_lock", "locked_by"), label: "Locked by", priority: true }, { field: F("month_lock", "locked_on"), label: "On", format: "date" }],
        empty: { title: "No month locked yet", message: "Lock a month once its weeks are approved." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "billing", title: "Billing", pattern: "collection", roles: [FINANCE, LEADERSHIP],
    description: "Approved billable hours times the rate, by client and project (each project's time counts once its lead approves it). Corrections made after a month was locked show with their reason.",
    regions: [
      { id: "last-month", kind: "collection", title: "Last month", record: R("time_entry"), filter: rule(and(eq(v("row.month"), lastMonth), v("row.billable"), eq(v("row.approval"), "approved"))), sort: [{ by: { derived: "time_entry_project_name" }, direction: "ascending" }, { by: { field: F("time_entry", "day") }, direction: "ascending" }],
        groupBy: { derived: "time_entry_client_name", label: "Client" },
        columns: [
          { derived: "time_entry_project_name", label: "Project", priority: true, secondary: rule(v("row.project_code")) },
          { derived: "time_entry_person_name", label: "Person", priority: true },
          { field: F("time_entry", "day"), label: "Date", format: "date" },
          { field: F("time_entry", "hours"), label: "Hours", format: "hours", numeric: true, priority: true },
          { derived: "time_entry_bill_rate", label: "Rate", format: "currency", numeric: true },
          { derived: "time_entry_amount", label: "Amount", format: "currency", numeric: true, priority: true },
          { field: F("time_entry", "correction_reason"), label: "Correction" },
        ],
        totals: [{ field: F("time_entry", "hours"), label: "Hours", format: "hours" }, { derived: "time_entry_amount", label: "Amount", format: "currency" }],
        empty: { title: "Nothing approved and billable last month", message: "Approved billable time appears here." } },
      { id: "this-month", kind: "collection", title: "This month so far (approved)", record: R("time_entry"), filter: rule(and(eq(v("row.month"), thisMonth), v("row.billable"), eq(v("row.approval"), "approved"))),
        groupBy: { derived: "time_entry_client_name", label: "Client" },
        columns: [
          { derived: "time_entry_project_name", label: "Project", priority: true },
          { derived: "time_entry_person_name", label: "Person", priority: true },
          { field: F("time_entry", "hours"), label: "Hours", format: "hours", numeric: true, priority: true },
          { derived: "time_entry_amount", label: "Amount", format: "currency", numeric: true, priority: true },
        ],
        totals: [{ field: F("time_entry", "hours"), label: "Hours", format: "hours" }, { derived: "time_entry_amount", label: "Amount", format: "currency" }],
        empty: { title: "Nothing approved yet this month", message: "Approved billable time appears here." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "reports", title: "Reports", pattern: "dashboard", roles: [LEADERSHIP, FINANCE],
    regions: [
      { id: "kpis", kind: "stats", tiles: [
        { label: "Billable value this month", format: "currency", value: rule(round2(sum(rows("time_entry", eq(v("row.month"), thisMonth)), "amount"))) },
        { label: "Billable hours this month", format: "hours", value: rule(round2(sum(rows("time_entry", eq(v("row.month"), thisMonth)), "billable_hours"))) },
        { label: "All hours this month", format: "hours", value: rule(round2(sum(rows("time_entry", eq(v("row.month"), thisMonth)), "hours"))) },
        { label: "Projects over budget", format: "number", value: rule({ count: [rows("project", v("row.over_budget"))] }) },
      ] },
      { id: "by-client", kind: "chart", chart: "bar", title: "Billable value by client, this month", record: R("time_entry"), filter: rule(eq(v("row.month"), thisMonth)), groupBy: { derived: "time_entry_client_name", label: "Client" }, measure: { aggregate: "sum", derived: "time_entry_amount", label: "Billable value", format: "currency" }, limit: 10 },
      { id: "by-week", kind: "chart", chart: "column", title: "Hours by week", record: R("time_entry"), groupBy: { field: F("time_entry", "day"), label: "Week" }, bucket: "week", measure: { aggregate: "sum", field: F("time_entry", "hours"), label: "Hours", format: "hours" } },
      { id: "utilization", kind: "collection", title: "Utilization: billable hours over target, last 4 weeks", record: R("person"), filter: rule(v("row.active")), sort: [{ by: { derived: "person_utilization" }, direction: "descending" }],
        columns: [{ field: F("person", "name"), label: "Person", priority: true }, { field: F("person", "team"), label: "Team" }, { derived: "person_billable_last_4_weeks", label: "Billable hours", format: "hours", numeric: true }, { field: F("person", "target_hours"), label: "Target per week", format: "hours", numeric: true }, { derived: "person_utilization", label: "Utilization", format: "percent", numeric: true, priority: true }],
        empty: { title: "No people yet", message: "The administrator adds people." } },
      { id: "over", kind: "collection", title: "Projects over budget", record: R("project"), filter: rule(v("row.over_budget")),
        columns: [{ derived: "project_label", label: "Project", priority: true }, { derived: "project_lead_name", label: "Lead" }, { derived: "project_hours_used", label: "Hours used", format: "hours", numeric: true }, { derived: "project_budget_hours", label: "Budget (hours)", format: "hours", numeric: true }, { derived: "project_used_share", label: "Used", format: "percent", numeric: true, priority: true }],
        empty: { title: "No project is over budget", message: "Projects whose hours or value pass their budget appear here." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "projects", title: "Clients and projects", pattern: "collection", roles: [FINANCE, LEAD, LEADERSHIP],
    actions: [
      { action: "add-project", label: "Add project", emphasis: "primary", roles: [FINANCE], inputs: [
        { parameter: "code", label: "Code" }, { parameter: "name", label: "Name" },
        { parameter: "client_id", label: "Client", control: "select", options: { record: R("client"), label: F("client", "name"), filter: rule(v("row.active")) } },
        { parameter: "internal", label: "Internal (sales, admin, training, time off)", control: "switch", default: rule(false) },
        { parameter: "billable", label: "Billable", control: "switch", default: rule(true) },
        { parameter: "lead_id", label: "Lead", control: "select", options: { record: R("person"), label: F("person", "name"), filter: rule(v("row.active")) } },
        { parameter: "starts_on", label: "Starts", control: "date" }, { parameter: "ends_on", label: "Ends", control: "date" },
      ], success: { toast: "Project added. Put people on it so they can log time." } },
      { action: "add-client", label: "Add client", emphasis: "secondary", roles: [FINANCE], inputs: [{ parameter: "name", label: "Name" }, { parameter: "code", label: "Code" }], success: { toast: "Client added." } },
    ],
    regions: [
      { id: "projects", kind: "collection", title: "Projects", record: R("project"), sort: [{ by: { field: F("project", "status") }, direction: "ascending" }, { by: { field: F("project", "code") }, direction: "ascending" }], search: [F("project", "name"), F("project", "code")],
        groupBy: { derived: "project_client_name", label: "Client" },
        columns: [
          { field: F("project", "code"), label: "Code", priority: true, link: { screen: "project", param: rule(v("row.id")) } },
          { field: F("project", "name"), label: "Project", priority: true },
          { derived: "project_lead_name", label: "Lead" },
          { field: F("project", "billable"), label: "Billable" },
          { field: F("project", "status"), label: "Status", format: "status", status: PROJECT_STATUS, priority: true },
          { derived: "project_hours_used", label: "Hours", format: "hours", numeric: true },
        ],
        empty: { title: "No projects yet", message: "Add a client, then its projects. A won deal in HubSpot will add them later." } },
      { id: "clients", kind: "collection", title: "Clients", record: R("client"), sort: [{ by: { field: F("client", "name") }, direction: "ascending" }],
        columns: [{ field: F("client", "name"), label: "Client", priority: true }, { field: F("client", "code"), label: "Code", priority: true }, { field: F("client", "active"), label: "Active" }],
        rowActions: [{ action: "change-client", label: "Change", bind: bindRow, roles: [FINANCE], inputs: [{ parameter: "name", label: "Name", default: rule(v("row.name")) }, { parameter: "code", label: "Code", default: rule(v("row.code")) }, { parameter: "active", label: "Active", control: "switch", default: rule(v("row.active")) }], success: { toast: "Client changed." } }],
        empty: { title: "No clients yet", message: "Add the clients we bill." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "project", title: rule({ cat: [v("record.code"), " · ", v("record.name")] }), description: rule({ cat: [v("record.client_name"), " · lead ", v("record.lead_name")] }), pattern: "record", roles: [FINANCE, LEAD, LEADERSHIP],
    param: { id: "project", record: R("project") }, back: { screen: "projects" },
    actions: [
      { action: "change-project", label: "Change project", emphasis: "secondary", bind: bindParam, roles: [FINANCE], inputs: [
        { parameter: "name", label: "Name", default: rule(v("record.name")) },
        { parameter: "lead_id", label: "Lead", control: "select", options: { record: R("person"), label: F("person", "name"), filter: rule(v("row.active")) }, default: rule(v("record.lead_id")) },
        { parameter: "billable", label: "Billable", control: "switch", default: rule(v("record.billable")) },
        { parameter: "status", label: "Status", control: "select", default: rule(v("record.status")) },
        { parameter: "ends_on", label: "Ends", control: "date", default: rule(v("record.ends_on")) },
      ], success: { toast: "Project changed." } },
      { action: "assign-person", label: "Put someone on it", emphasis: "primary", bind: [{ parameter: "project_id", from: "param" }], roles: [FINANCE, LEAD], inputs: [
        { parameter: "person_id", label: "Person", control: "select", options: { record: R("person"), label: F("person", "name"), filter: rule(v("row.active")) } },
        { parameter: "role_on_project", label: "Role on the project" },
      ], success: { toast: "They can log time to this project now." } },
      { action: "add-task", label: "Add task", emphasis: "secondary", bind: [{ parameter: "project_id", from: "param" }], roles: [FINANCE, LEAD], inputs: [{ parameter: "name", label: "Task" }], success: { toast: "Task added." } },
      { action: "add-rate", label: "Add bill rate", emphasis: "secondary", bind: [{ parameter: "project_id", from: "param" }, { parameter: "kind", from: "value", value: rule("bill") }], roles: [FINANCE, ADMIN], inputs: [
        { parameter: "amount", label: "Per hour", control: "currency" }, { parameter: "starts_on", label: "From", control: "date", default: rule(today) },
        { parameter: "person_id", label: "For one person (optional)", control: "select", options: { record: R("person"), label: F("person", "name") }, hint: "Leave empty for everyone on the project" },
      ], success: { toast: "Rate added." } },
    ],
    regions: [
      { id: "facts", kind: "record", fields: [
        { field: F("project", "status"), label: "Status", format: "status", status: PROJECT_STATUS }, { field: F("project", "billable"), label: "Billable" },
        { field: F("project", "starts_on"), label: "Starts", format: "date" }, { field: F("project", "ends_on"), label: "Ends", format: "date" },
        { derived: "project_hours_used", label: "Hours used", format: "hours" }, { derived: "project_budget_hours", label: "Budget (hours)", format: "hours" },
        { derived: "project_value_used", label: "Value used", format: "currency" }, { derived: "project_budget_state", label: "Budget" },
      ] },
      { id: "team", kind: "related", title: "Team", relationship: "assignment_project_id", columns: [{ derived: "assignment_person_name", label: "Person", priority: true }, { field: F("assignment", "role_on_project"), label: "Role" }],
        rowActions: [{ action: "unassign-person", label: "Take off", emphasis: "text", bind: bindRow, roles: [FINANCE, LEAD], confirm: { title: rule({ cat: ["Take ", v("row.person_name"), " off this project?"] }), message: "Their time stays; they can no longer log new time to it.", confirmLabel: "Take off" }, success: { toast: "Taken off the project." } }],
        empty: { title: "Nobody is on this project yet", message: "Put people on it so they can log time." } },
      { id: "tasks", kind: "related", title: "Tasks", relationship: "task_project_id", columns: [{ field: F("task", "name"), label: "Task", priority: true }, { field: F("task", "active"), label: "Active" }], empty: { title: "No tasks", message: "Time is logged to the project as a whole." } },
      { id: "rates", kind: "related", title: "Bill rates", relationship: "rate_project_id", roles: [FINANCE, LEAD, LEADERSHIP, ADMIN], columns: [{ derived: "rate_applies_to", label: "Applies to", priority: true }, { field: F("rate", "amount"), label: "Per hour", format: "currency", numeric: true, priority: true }, { field: F("rate", "starts_on"), label: "From", format: "date" }], empty: { title: "No bill rate yet", message: "Its time has no billable value until it has one." } },
      { id: "budgets", kind: "related", title: "Budgets", relationship: "budget_project_id", roles: [FINANCE, LEAD, LEADERSHIP], columns: [{ field: F("budget", "kind"), label: "In", priority: true }, { field: F("budget", "amount"), label: "Amount", numeric: true, priority: true }, { field: F("budget", "note"), label: "Note" }],
        rowActions: [{ action: "change-budget", label: "Change", bind: bindRow, roles: [FINANCE], inputs: [{ parameter: "amount", label: "Amount", control: "number", default: rule(v("row.amount")) }, { parameter: "note", label: "Note", default: rule(v("row.note")) }], success: { toast: "Budget changed." } }],
        empty: { title: "No budget", message: "Finance adds budgets from Budgets." } },
    ],
  } },
  { op: "putScreen", args: {
    id: "people", title: "People", pattern: "collection", roles: [ADMIN, FINANCE],
    description: "Everyone who logs time. Their email is their Databricks sign-in. What each person may do (their roles) is set in the studio, from Databricks groups or by name.",
    actions: [
      { action: "add-person", label: "Add person", emphasis: "primary", roles: [ADMIN], inputs: [
        { parameter: "name", label: "Name" }, { parameter: "email", label: "Email (their sign-in)", control: "email" }, { parameter: "team", label: "Team" },
        { parameter: "target_hours", label: "Target hours per week", control: "hours", default: rule(40) },
      ], success: { toast: "Person added: they can log time once they are on a project." } },
      { action: "add-rate", label: "Add cost rate", emphasis: "secondary", roles: [ADMIN, FINANCE], bind: [{ parameter: "kind", from: "value", value: rule("cost") }], inputs: [
        { parameter: "person_id", label: "Person", control: "select", options: { record: R("person"), label: F("person", "name") } },
        { parameter: "amount", label: "Cost per hour", control: "currency" }, { parameter: "starts_on", label: "From", control: "date", default: rule(today) },
      ], success: { toast: "Cost rate added: only finance and leadership see it." } },
    ],
    regions: [
      { id: "people", kind: "collection", title: "People", record: R("person"), sort: [{ by: { field: F("person", "active") }, direction: "descending" }, { by: { field: F("person", "name") }, direction: "ascending" }], search: [F("person", "name"), F("person", "email")],
        columns: [
          { field: F("person", "name"), label: "Name", priority: true, secondary: rule(v("row.email")) }, { field: F("person", "team"), label: "Team" },
          { field: F("person", "target_hours"), label: "Target", format: "hours", numeric: true }, { derived: "person_hours_this_week", label: "This week", format: "hours", numeric: true },
          { derived: "person_status_label", label: "Status", format: "status", status: { Active: { tone: "live", label: "Active" }, Deactivated: { tone: "closed", label: "Deactivated" } }, priority: true },
        ],
        rowActions: [
          { action: "change-person", label: "Change", bind: bindRow, roles: [ADMIN], inputs: [{ parameter: "name", label: "Name", default: rule(v("row.name")) }, { parameter: "team", label: "Team", default: rule(v("row.team")) }, { parameter: "target_hours", label: "Target hours per week", control: "hours", default: rule(v("row.target_hours")) }], success: { toast: "Saved." } },
          { action: "deactivate-person", label: "Deactivate", emphasis: "destructive", bind: bindRow, roles: [ADMIN], when: rule(v("row.active")), confirm: { title: rule({ cat: ["Deactivate ", v("row.name"), "?"] }), message: "They can no longer log time. Their history stays.", confirmLabel: "Deactivate" }, success: { toast: "Deactivated: their history stays." } },
          { action: "reactivate-person", label: "Reactivate", bind: bindRow, roles: [ADMIN], when: rule(not(v("row.active"))), success: { toast: "Reactivated." } },
        ],
        empty: { title: "No people yet", message: "Add everyone who logs time, with the email they sign in with." } },
      { id: "costs", kind: "collection", title: "Cost rates", roles: [FINANCE, ADMIN], record: R("rate"), filter: rule(eq(v("row.kind"), "cost")), sort: [{ by: { field: F("rate", "starts_on") }, direction: "descending" }],
        columns: [{ derived: "rate_applies_to", label: "Person", priority: true }, { field: F("rate", "amount"), label: "Cost per hour", format: "currency", numeric: true, priority: true }, { field: F("rate", "starts_on"), label: "From", format: "date" }],
        empty: { title: "No cost rates yet", message: "Add each person's cost per hour; only finance and leadership see them." } },
    ],
  } },
  { op: "setNavigation", args: {
    navigation: [
      { id: "my-week", label: "My week", icon: "calendar", screen: "my-week", roles: [MEMBER] },
      { id: "my-time", label: "All my time", icon: "view", screen: "my-time", roles: [MEMBER] },
      { id: "my-timesheets", label: "My timesheets", icon: "check", screen: "my-timesheets", roles: [MEMBER] },
      { id: "requests", label: rule({ cat: ["Change requests", { if: [{ ">": [openRequestsFor(true), 0] }, { cat: [" (", openRequestsFor(true), ")"] }, ""] }] }), icon: "edit", screen: "requests", roles: EVERYONE },
      { id: "approve", label: rule({ cat: ["To approve", { if: [{ ">": [{ count: [rows("timesheet_week", v("row.awaiting_me"))] }, 0] }, { cat: [" (", { count: [rows("timesheet_week", v("row.awaiting_me"))] }, ")"] }, ""] }] }), icon: "check-circle", screen: "approve", roles: [LEAD, FINANCE] },
      { id: "team-time", label: "Team time", icon: "user", screen: "team-time", roles: [LEAD, FINANCE, LEADERSHIP] },
      { id: "budgets", label: "Budgets", icon: "info", screen: "budgets", roles: [LEAD, FINANCE, LEADERSHIP] },
      { id: "projects", label: "Clients and projects", icon: "filter", screen: "projects", roles: [FINANCE, LEAD, LEADERSHIP] },
      { id: "close", label: "Month close", icon: "lock", screen: "close", roles: [FINANCE] },
      { id: "billing", label: "Billing", icon: "download", screen: "billing", roles: [FINANCE, LEADERSHIP] },
      { id: "reports", label: "Reports", icon: "search", screen: "reports", roles: [LEADERSHIP, FINANCE] },
      { id: "people", label: "People", icon: "settings", screen: "people", roles: [ADMIN, FINANCE] },
    ],
    home: [{ roles: [MEMBER], screen: "my-week" }, { roles: [LEAD], screen: "approve" }, { roles: [FINANCE], screen: "close" }, { roles: [LEADERSHIP], screen: "reports" }, { roles: [ADMIN], screen: "people" }],
  } },
];

/* ---------- batch 6: sample data and people (fabricated) ---------- */
const CLOCK = "2026-11-25T15:00:00Z";
const week = (offset, day) => { const d = new Date("2026-11-23T00:00:00Z"); d.setUTCDate(d.getUTCDate() + offset * 7 + day); return d.toISOString().slice(0, 10); };
const entries = [];
let n = 0;
const log = (person, project, task, offset, day, hours, billable, note) => entries.push({ id: `e${++n}`, person_id: person, project_id: project, task_id: task, day: week(offset, day), hours, billable, note, correction_reason: null });
for (const [offset, days] of [[-2, 5], [-1, 5], [0, 3]]) {
  for (let d = 0; d < days; d++) {
    log("alex", "nwh-dp", "nwh-dp-build", offset, d, 6, true, d === 0 ? "Pipeline for claims feed" : "Data platform build");
    log("alex", "int-admin", null, offset, d, 1.5, false, "Internal admin");
    log("sam", "har-fc", d % 2 ? "har-fc-model" : "har-fc-disc", offset, d, 7.5, true, d % 2 ? "Forecast model" : "Discovery workshops");
    if (d < 4) log("priya", "nwh-dp", "nwh-dp-disc", offset, d, 3, true, "Architecture reviews");
    log("priya", "har-fc", "har-fc-disc", offset, d, 2, true, "Steering");
    log("jordan", "int-admin", null, offset, d, 6, false, "Billing and month-end");
  }
}
log("sam", "int-pto", null, -1, 4, 8, false, "Time off");
const SAMPLES = {
  person: [
    { id: "alex", name: "Alex Rivera", email: "alex.rivera@example.org", team: "Data engineering", target_hours: 40, active: true },
    { id: "sam", name: "Sam Lee", email: "sam.lee@example.org", team: "Data science", target_hours: 40, active: true },
    { id: "priya", name: "Priya Shah", email: "priya.shah@example.org", team: "Delivery", target_hours: 40, active: true },
    { id: "jordan", name: "Jordan Kim", email: "jordan.kim@example.org", team: "Operations", target_hours: 32, active: true },
    { id: "casey", name: "Casey Morgan", email: "casey.morgan@example.org", team: "Leadership", target_hours: 20, active: true },
    { id: "riley", name: "Riley Chen", email: "riley.chen@example.org", team: "Data engineering", target_hours: 40, active: false },
  ],
  client: [{ id: "nwh", name: "Northwind Health", code: "NWH", active: true }, { id: "har", name: "Harbor Logistics", code: "HAR", active: true }],
  project: [
    { id: "nwh-dp", code: "NWH-001", name: "Claims data platform", billable: true, internal: false, status: "active", starts_on: "2026-09-01", ends_on: "2027-02-28", client_id: "nwh", lead_id: "priya" },
    { id: "har-fc", code: "HAR-002", name: "Demand forecasting", billable: true, internal: false, status: "active", starts_on: "2026-10-15", ends_on: null, client_id: "har", lead_id: "priya" },
    { id: "int-admin", code: "INT-ADM", name: "Internal admin", billable: false, internal: true, status: "active", starts_on: null, ends_on: null, client_id: null, lead_id: "casey" },
    { id: "int-pto", code: "INT-PTO", name: "Time off", billable: false, internal: true, status: "active", starts_on: null, ends_on: null, client_id: null, lead_id: "casey" },
  ],
  task: [
    { id: "nwh-dp-disc", name: "Discovery", active: true, project_id: "nwh-dp" }, { id: "nwh-dp-build", name: "Delivery", active: true, project_id: "nwh-dp" },
    { id: "har-fc-disc", name: "Discovery", active: true, project_id: "har-fc" }, { id: "har-fc-model", name: "Modelling", active: true, project_id: "har-fc" },
  ],
  assignment: [
    { id: "a1", role_on_project: "Data engineer", person_id: "alex", project_id: "nwh-dp" }, { id: "a2", role_on_project: "Data scientist", person_id: "sam", project_id: "har-fc" },
    { id: "a3", role_on_project: "Lead", person_id: "priya", project_id: "nwh-dp" }, { id: "a4", role_on_project: "Lead", person_id: "priya", project_id: "har-fc" },
  ],
  rate: [
    { id: "r1", kind: "bill", amount: 210, starts_on: "2026-09-01", project_id: "nwh-dp", person_id: null },
    { id: "r2", kind: "bill", amount: 190, starts_on: "2026-09-01", project_id: "nwh-dp", person_id: "alex" },
    { id: "r3", kind: "bill", amount: 225, starts_on: "2026-10-15", project_id: "har-fc", person_id: null },
    { id: "r4", kind: "cost", amount: 95, starts_on: "2026-01-01", project_id: null, person_id: "alex" },
    { id: "r5", kind: "cost", amount: 105, starts_on: "2026-01-01", project_id: null, person_id: "sam" },
  ],
  budget: [{ id: "b1", kind: "hours", amount: 600, note: "Phase 1", project_id: "nwh-dp" }, { id: "b2", kind: "money", amount: 30000, note: "Discovery and first model", project_id: "har-fc" }],
  time_entry: entries,
  timesheet_week: [
    { id: "w1", week_start: week(-2, 0), submitted_on: week(-2, 4), submitted_at: `${week(-2, 4)}T17:00:00Z`, person_id: "alex" },
    { id: "w2", week_start: week(-2, 0), submitted_on: week(-2, 4), submitted_at: `${week(-2, 4)}T17:30:00Z`, person_id: "sam" },
    { id: "w3", week_start: week(-1, 0), submitted_on: week(-1, 4), submitted_at: `${week(-1, 4)}T17:00:00Z`, person_id: "alex" },
    { id: "w4", week_start: week(-1, 0), submitted_on: week(-1, 4), submitted_at: `${week(-1, 4)}T16:45:00Z`, person_id: "sam" },
    { id: "w5", week_start: week(-2, 0), submitted_on: week(-2, 4), submitted_at: `${week(-2, 4)}T18:00:00Z`, person_id: "priya" },
  ],
  // Decisions, project by project. Priya leads both client projects; internal time is decided by finance (Jordan).
  // Alex's last week is partly approved: internal admin is, the claims platform waits for Priya. Sam's forecasting time came back.
  project_decision: [
    { id: "d1", week_id: "w1", project_id: "nwh-dp", status: "approved", reason: null, decided_on: week(-1, 0), decided_at: `${week(-1, 0)}T09:00:00Z`, decided_by: "Priya Shah" },
    { id: "d2", week_id: "w1", project_id: "int-admin", status: "approved", reason: null, decided_on: week(-1, 0), decided_at: `${week(-1, 0)}T10:00:00Z`, decided_by: "Jordan Kim" },
    { id: "d3", week_id: "w2", project_id: "har-fc", status: "approved", reason: null, decided_on: week(-1, 0), decided_at: `${week(-1, 0)}T09:05:00Z`, decided_by: "Priya Shah" },
    { id: "d4", week_id: "w5", project_id: "nwh-dp", status: "approved", reason: null, decided_on: week(-1, 0), decided_at: `${week(-1, 0)}T11:00:00Z`, decided_by: "Jordan Kim" },
    { id: "d5", week_id: "w5", project_id: "har-fc", status: "approved", reason: null, decided_on: week(-1, 0), decided_at: `${week(-1, 0)}T11:01:00Z`, decided_by: "Jordan Kim" },
    { id: "d6", week_id: "w3", project_id: "int-admin", status: "approved", reason: null, decided_on: week(0, 0), decided_at: `${week(0, 0)}T10:00:00Z`, decided_by: "Jordan Kim" },
    { id: "d7", week_id: "w4", project_id: "har-fc", status: "returned", reason: "Thursday's forecast hours look doubled: please check.", decided_on: week(0, 0), decided_at: `${week(0, 0)}T09:30:00Z`, decided_by: "Priya Shah" },
    { id: "d8", week_id: "w4", project_id: "int-pto", status: "approved", reason: null, decided_on: week(0, 0), decided_at: `${week(0, 0)}T10:05:00Z`, decided_by: "Jordan Kim" },
  ],
  month_lock: [{ id: "m1", month: "2026-10", locked_on: "2026-11-03", locked_by: "Jordan Kim" }],
  change_request: [{ id: "c1", entry_id: "e1", requested_by_id: "jordan", reason: "The client asked us to bill the claims feed setup as discovery, at 4 hours.", proposed_hours: 4, proposed_note: "Discovery: claims feed setup", status: "open", requested_on: week(0, 1), response: null }],
};
const samples = [
  ...Object.keys(SAMPLES).map((record) => ({ op: "setSamples", args: { record, rows: SAMPLES[record] } })),
  { op: "setIdentities", args: { record: "person", clock: CLOCK, identities: [
    { id: "alex", name: "Alex Rivera", email: "alex.rivera@example.org", roles: [MEMBER], key: "alex", note: "Team member" },
    { id: "sam", name: "Sam Lee", email: "sam.lee@example.org", roles: [MEMBER], key: "sam", note: "Forecasting time came back" },
    { id: "priya", name: "Priya Shah", email: "priya.shah@example.org", roles: [MEMBER, LEAD], key: "priya", note: "Leads both client projects" },
    { id: "jordan", name: "Jordan Kim", email: "jordan.kim@example.org", roles: [MEMBER, FINANCE], key: "jordan", note: "Operations and finance" },
    { id: "casey", name: "Casey Morgan", email: "casey.morgan@example.org", roles: [MEMBER, LEADERSHIP, ADMIN], key: "casey", note: "Leadership and administrator" },
  ] } },
];

const apply = (summary, operations) => ({ action: "app_apply_operations", input: { summary, operations } });

export const REQUEST = "We want to replace Everhour with our own time tracking app: weekly timesheets against client projects (no timers, quarter hours), submitted and approved by project leads, with clients, projects, tasks, bill and cost rates, budgets, month locks, a billing view, reports for leadership, and change requests on entries. Roles: team member, project lead, operations and finance, leadership, administrator.";

export const BUILD = {
  match: /everhour|timesheets?\b.*(approv|lead)|replace .*time track/i,
  app: { name: "Timesheets", description: "Weekly time against client work, reviewed and approved, with rates, budgets, reports and the billing view." },
  steps: [
    { say: "I'll create the app, then build it in batches you can watch in the preview.", action: "catalog_create_app", input: { name: "Timesheets", useCase: REQUEST, description: "Weekly time against client work, reviewed and approved, with rates, budgets, reports and the billing view.", kind: "own-data" } },
    { say: "First the five roles and the records: people, clients, projects, tasks, assignments, rates, budgets, time entries, timesheet weeks, decisions on each project's time, month locks and change requests.", ...apply("Roles and records", records) },
    { say: "Now what the app works out: weeks and months, each entry's rate and billable value, each project's decision and the week's status, budgets used, utilization, and each change request's state.", ...apply("Derived values: weeks, rates, values, decisions, budgets, utilization, request state", derived) },
    { say: "Next, who sees what: team members their own time; leads their projects; finance and leadership everything; cost rates only finance and leadership.", ...apply("Access: own time, projects led, finance and leadership see all, cost rates hidden", access) },
    { say: "Then what each role can do, with the rules: quarter hours, at most 24 a day, only projects you're on, no changes once submitted or locked, each project's lead decides on its time, nobody decides on their own.", ...apply("Actions: logging, submitting, per-project approval, change requests, month close, setup", actions) },
    { say: "Now the screens for each role, starting with the week grid, and the navigation.", ...apply("Screens and navigation for every role", screens) },
    { say: "Finally, fabricated sample data and five people to preview as.", ...apply("Sample data and people to preview as", samples) },
    { say: "Here it is as a team member.", action: "app_set_preview", input: { person: "alex", screen: "my-week" } },
    { say: "And as a project lead.", action: "app_set_preview", input: { person: "priya", screen: "approve" } },
    { action: "app_show_panel", input: { panel: "rules" } },
  ],
  summary:
    "Your timesheets app is ready, and UMF validated every version.\n\n" +
    "- **Team members** fill in a grid of their projects and tasks by day, in quarter hours; each week starts with last week's lines. They submit the week, and fix and resubmit a returned project.\n" +
    "- **Project leads** approve or return each person's time on their own projects (a return reopens only that project), see their budgets, and ask for changes to entries.\n" +
    "- **Operations and finance** set up clients, projects, rates and budgets, close months, correct approved time with a reason, and use the billing view.\n" +
    "- **Leadership** reads utilization, billable value and budgets. **Administrators** add and deactivate people.\n\n" +
    "Every change is in the audit trail. Publish it from **Releases** when you are ready to use it on live data.",
};

/* What the baseline asks for that this version does not do yet. */
export const LATER = [
  "Settings (work week, submission deadline, lock day) are fixed: Monday weeks, targets per person.",
  "The HubSpot deal → project connection, the Xero invoice push, reminders and email or Slack notices.",
  "The Everhour import, and CSV download of the billing view.",
];

/* Apply the build to a starter definition (tests and the seed script). */
export function buildDefinition(apply, starter) {
  let doc = starter;
  for (const step of BUILD.steps) if (step.action === "app_apply_operations") for (const o of step.input.operations) doc = apply(doc, o.op, o.args);
  return doc;
}
