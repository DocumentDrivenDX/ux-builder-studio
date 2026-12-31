/* How each rule of the Timesheets example is written for UMF's app vocabulary
   (CONTRACT-091 and CONTRACT-092). The routes are chosen by hand; classify.mjs checks that
   every rule has one, that each rewritten rule keeps to the forms its route allows, and
   that it answers as today on the samples and the recorded action cases. */

const v = (path) => ({ var: path });
const eq = (a, b) => ({ "==": [a, b] });
const and = (...a) => ({ and: a });
const or = (...a) => ({ or: a });
const not = (a) => ({ not: [a] });
const present = (a) => ({ present: [a] });
const related = (name, p) => ({ some: [{ related: [name] }, p] });
const exists = (record, p) => ({ some: [{ rows: [record] }, p] });
const isIn = (a, b) => ({ in: [a, b] });

const ME = v("user.key");
const ILead = (relationship) => related(relationship, eq(v("row.lead_id"), ME));
const FINANCE = isIn("finance", v("user.roles"));

/* ---------- access: `when` over stored fields only ---------- */

const requestConcernsMe = related("change_request_entry_id", eq(v("row.person_id"), ME));
const iAsked = eq(v("row.requested_by_id"), ME);
export const ACCESS = {
  "person-lead": { when: or(eq(v("row.id"), ME), related("assignment_person_id", ILead("assignment_project_id"))) },
  "entry-lead": { when: or(eq(v("row.person_id"), ME), ILead("time_entry_project_id")) },
  "week-lead": {
    when: or(eq(v("row.person_id"), ME), exists("time_entry", and(eq(v("row.person_id"), v("outer.person_id")), eq({ "start-of-week": [v("row.day")] }, v("outer.week_start")), ILead("time_entry_project_id")))),
    needs: "a stored `week_start` on time_entry, so that `related` can pair (person_id, week_start) with the week's; the expression subset has no form for a pairing on two fields",
  },
  "decision-member": { when: related("project_decision_week_id", eq(v("row.person_id"), ME)) },
  "decision-lead": { when: or(related("project_decision_week_id", eq(v("row.person_id"), ME)), ILead("project_decision_project_id")) },
  "request-member": { when: or(requestConcernsMe, iAsked) },
  "request-lead": { when: or(requestConcernsMe, iAsked, related("change_request_entry_id", ILead("time_entry_project_id"))) },
};
/* Declared memberships: rules that find these rows use memberIn, which adds no edge
   between policies (CONTRACT-081). */
export const MEMBERSHIPS = { assignment_project_id: { record: "assignment", person: "person_id", key: "project_id" } };

/* ---------- preconditions ----------
   bind        app.bind already refuses it (a required parameter); the precondition goes
   row-rule    the row rule for the action's command refuses it; the code becomes FORBIDDEN
   constraint  a check or unique constraint with the failure code as its refusal code
   assert      one tx/2 assert: some, or none, of a record's rows match
   handler     the action becomes a handler action                                       */

const target = (record, p) => ({ route: "assert", record, expect: "some", where: and(eq(v("row.id"), v("params.target.id")), p) });
const project = (p) => ({ route: "assert", record: "project", expect: "some", where: and(eq(v("row.id"), v("params.project_id")), p) });
const none = (record, where) => ({ route: "assert", record, expect: "none", where });
const check = (record, tree, note) => ({ route: "constraint", record, check: tree, ...(note ? { note } : {}) });
const unique = (record, ...fields) => ({ route: "constraint", record, unique: fields });
const handler = (why, instead) => ({ route: "handler", why, ...(instead ? { instead } : {}) });
const BIND = { route: "bind" };
const rowRule = (record, field) => ({ route: "row-rule", record, field });

const quarters = (from, to) => Array.from({ length: (to - from) * 4 + 1 }, (_, i) => from + i / 4);
const positive = (f) => ({ ">": [v(f), 0] });
const HOURS = check("time_entry", and(positive("row.hours"), { "<=": [v("row.hours"), 24] }));
const QUARTER = check("time_entry", or({ "<=": [v("row.hours"), 0] }, { ">": [v("row.hours"), 24] }, isIn(v("row.hours"), quarters(0, 24).slice(1))), "a list of 96 values, as a check has no arithmetic");
const mine = (record) => target(record, eq(v("row.person_id"), ME));
const DAY_LIMIT = handler("a sum of the day's hours, plus the hours asked for", "an aggregate `assert`, once CONTRACT-912 has one (D-13)");
const EDITABLE = handler("the approval comes from the week found by the entry's date and from the latest decision, and the lock from the entry's month", "stored state on the week and its projects, with the entry locked by rule (D-15)");
const REQUEST_OPEN = handler("a request is open until the entry has the hours and note it proposed, which compares fields of two records", "a stored state on the request, set to applied when the entry changes");
const PENDING = handler("the approval of each entry comes from its week, found by date, and the latest decision", "a stored state for each project of a submitted week");
const CASE = handler("codes and emails are compared without regard to case", "a case-insensitive unique constraint, which SD-035 defers");
const mayDecide = project(or(FINANCE, eq(v("row.lead_id"), ME)));
const notOwn = { route: "assert", record: "timesheet_week", expect: "some", where: and(eq(v("row.id"), v("params.week_id")), { "!=": [v("row.person_id"), ME] }) };

export const PRECONDITIONS = {
  "log-time": {
    OWN_TIME: rowRule("time_entry", "person_id"),
    POSITIVE_HOURS: HOURS,
    QUARTER_HOURS: QUARTER,
    ON_PROJECT: project(or(eq(v("row.internal"), true), exists("assignment", and(eq(v("row.project_id"), v("params.project_id")), eq(v("row.person_id"), ME))))),
    ACTIVE_PROJECT: project(eq(v("row.status"), "active")),
    TASK_ON_PROJECT: project(or(not(present(v("params.task_id"))), exists("task", and(eq(v("row.id"), v("params.task_id")), eq(v("row.project_id"), v("params.project_id")))))),
    BILLABLE_ALLOWED: project(or(eq(v("params.billable"), false), eq(v("row.billable"), true))),
    DAY_LIMIT,
    WEEK_OPEN: handler("the week is worked out from the date, and a returned week is found through the latest decision", "stored state on the week and its projects"),
    MONTH_OPEN: handler("the month is worked out from the date", "a lock that stores its first and last day, so that the date can be compared with both"),
  },
  "change-entry": {
    OWN_TIME: mine("time_entry"),
    EDITABLE,
    POSITIVE_HOURS: HOURS,
    QUARTER_HOURS: QUARTER,
    BILLABLE_ALLOWED: target("time_entry", or(eq(v("params.billable"), false), exists("project", and(eq(v("row.id"), v("outer.project_id")), eq(v("row.billable"), true))))),
    DAY_LIMIT,
  },
  "remove-entry": { OWN_TIME: mine("time_entry"), EDITABLE, NO_REQUESTS: REQUEST_OPEN },
  "submit-week": {
    OWN_WEEK: rowRule("timesheet_week", "person_id"),
    MONDAY: handler("the day of the week is worked out from the date"),
    NOT_FUTURE: handler("compares with today's date, and the lowering subset has no clock"),
    NOT_YET: unique("timesheet_week", "person_id", "week_start"),
    HAS_TIME: handler("each entry's week is worked out from its date", "a stored `week_start` on time_entry"),
  },
  "resubmit-week": { OWN_WEEK: mine("timesheet_week"), RETURNED: handler("the week's status joins the approvals of its entries", "stored state on the week and its projects") },
  "withdraw-week": { OWN_WEEK: mine("timesheet_week"), UNDECIDED: none("project_decision", eq(v("row.week_id"), v("params.target.id"))) },
  "approve-project": { PENDING, NOT_OWN: notOwn, MAY_DECIDE: mayDecide },
  "return-project": { PENDING, NOT_OWN: notOwn, MAY_DECIDE: mayDecide, HAS_REASON: BIND },
  "request-change": {
    KNOWN: rowRule("change_request", "requested_by_id"),
    HAS_REASON: BIND,
    PROPOSES: check("change_request", or(present(v("row.proposed_hours")), present(v("row.proposed_note")))),
    QUARTER_HOURS: { ...check("change_request", or(not(present(v("row.proposed_hours"))), isIn(v("row.proposed_hours"), quarters(0, 24))), "a list of 97 values, as a check has no arithmetic"), narrower: "a proposal over 24 hours is refused too; today it is accepted, though no entry can then have it" },
    ONE_OPEN: REQUEST_OPEN,
  },
  "withdraw-request": { MINE: target("change_request", iAsked), OPEN: REQUEST_OPEN },
  "decline-request": {
    OPEN: REQUEST_OPEN,
    MAY_DECLINE: target("change_request", or(FINANCE, exists("time_entry", and(eq(v("row.id"), v("outer.entry_id")), eq(v("row.person_id"), ME))))),
    HAS_RESPONSE: BIND,
  },
  "correct-entry": { POSITIVE_HOURS: HOURS, QUARTER_HOURS: QUARTER, HAS_REASON: BIND },
  "lock-month": {
    FORMAT: handler("checks the text by reading it as a date", "a pattern on the field"),
    PAST: handler("compares with today's month, and the lowering subset has no clock"),
    NOT_LOCKED: unique("month_lock", "month"),
    ALL_APPROVED: handler("reads the approval of every entry of the month"),
  },
  "add-client": { UNIQUE: CASE },
  "add-project": {
    UNIQUE: CASE,
    CLIENT_OR_INTERNAL: check("project", or(present(v("row.client_id")), eq(v("row.internal"), true))),
    DATES: check("project", or(not(present(v("row.ends_on"))), not(present(v("row.starts_on"))), { ">=": [v("row.ends_on"), v("row.starts_on")] }), "change-project is held to it too, which it is not today"),
  },
  "add-task": { MAY_ADD: mayDecide },
  "assign-person": { MAY_ASSIGN: mayDecide, NOT_YET: unique("assignment", "person_id", "project_id") },
  "unassign-person": { MAY_UNASSIGN: target("assignment", or(FINANCE, exists("project", and(eq(v("row.id"), v("outer.project_id")), eq(v("row.lead_id"), ME))))) },
  "add-rate": {
    POSITIVE: check("rate", positive("row.amount")),
    BILL_ON_PROJECT: check("rate", or(eq(v("row.kind"), "cost"), present(v("row.project_id")))),
    COST_FOR_PERSON: check("rate", or(eq(v("row.kind"), "bill"), and(present(v("row.person_id")), not(present(v("row.project_id")))))),
  },
  "add-budget": { POSITIVE: check("budget", positive("row.amount")) },
  "change-budget": { POSITIVE: check("budget", positive("row.amount")) },
  "add-person": { UNIQUE: CASE, TARGET: check("person", and({ ">=": [v("row.target_hours"), 0] }, { "<=": [v("row.target_hours"), 80] })) },
  "deactivate-person": { ACTIVE: target("person", eq(v("row.active"), true)) },
  "reactivate-person": { INACTIVE: target("person", eq(v("row.active"), false)) },
};
