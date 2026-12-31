# Timesheets under `umf.app`: what lowers and what changes

UMF's app vocabulary design (SD-038) asks for a report of what its accepted change lists do to a
real app: C-1 to C-14 for expressions (CONTRACT-091) and D-1 to D-16 for behaviour (CONTRACT-092).
This is that report for the Timesheets example
([timesheets.umf.json](../examples/apps/timesheets.umf.json)), for UMF and Studio engineers.

## Summary

- **24 of 25 access rules become database rules**, six of them after a rewrite. One, a project lead's view of
  weeks, needs a stored field first.
- **14 of 27 actions need a handler**, because of 22 of the 69 preconditions. Most come from two causes: state that is
  worked out rather than stored, and dates.
- **Nobody gains or loses a row**, if a record with no access rules stays readable. The expression
  changes alter nothing that any sample person sees.
- **The project lead sees the biggest change.** Weeks and projects total only the time on projects they lead,
  so a week of 37.5 hours shows as 30.
- **UMF needs to settle one contradiction first.** SD-038 says a record with no access rules is
  visible to nobody; CONTRACT-092 says everyone signed in sees it. If nobody does, tasks and clients disappear, and a
  team member can log time in a locked month.

## How it was worked out

Both versions were evaluated on the app's own samples, for its five sample people: two team
members, a project lead, finance, and one person with the leadership and admin roles. The comparison covers
every value on every screen they can open, 776 recorded action calls, and the app's own seven checks.

UMF doesn't implement the contracts yet, so the "after" side is this repository's reading of them, not a run of UMF. It
assumes that a read returns every row the person may see. Rewritten rules were compared with today's in
2,023 evaluations, with no difference.

The tables below are generated. To update them after changing the app or the plan, run
`node packages/app-definition/migration/report.mjs --write`. A test fails when they are out of date.

## What becomes what

<!-- counts -->
|  | Database rule | Computed on the rows read | Handler | Doesn't lower |
| --- | --- | --- | --- | --- |
| Access rules | 24 | 0 | 0 | 1 |
| Derived values | 0 | 85 | 0 | 0 |
| Preconditions | 47 | 0 | 22 | 0 |
| Actions | 13 | 0 | 14 | 0 |
| Checks | 2 | 0 | 5 | 0 |
<!-- /counts -->

An action counts as a handler when any of its preconditions needs one. A check counts as one when it runs
such an action. The app has no action steps, data steps, messages, sources or schedules, so nothing
is refused under D-11, D-14 or D-16.

### Actions that need a handler

<!-- handlers -->
| Action | Because of | Records it reads |
| --- | --- | --- |
| `log-time` | `DAY_LIMIT`, `WEEK_OPEN`, `MONTH_OPEN` | `assignment`, `month_lock`, `project`, `project_decision`, `task`, `time_entry`, `timesheet_week` |
| `change-entry` | `EDITABLE`, `DAY_LIMIT` | `month_lock`, `project`, `project_decision`, `time_entry`, `timesheet_week` |
| `remove-entry` | `EDITABLE`, `NO_REQUESTS` | `change_request`, `month_lock`, `project_decision`, `time_entry`, `timesheet_week` |
| `submit-week` | `MONDAY`, `NOT_FUTURE`, `HAS_TIME` | `time_entry`, `timesheet_week` |
| `resubmit-week` | `RETURNED` | `project_decision`, `time_entry`, `timesheet_week` |
| `approve-project` | `PENDING` | `project`, `project_decision`, `time_entry`, `timesheet_week` |
| `return-project` | `PENDING` | `project`, `project_decision`, `time_entry`, `timesheet_week` |
| `request-change` | `ONE_OPEN` | `change_request`, `time_entry` |
| `withdraw-request` | `OPEN` | `change_request`, `time_entry` |
| `decline-request` | `OPEN` | `change_request`, `time_entry` |
| `lock-month` | `FORMAT`, `PAST`, `ALL_APPROVED` | `month_lock`, `project_decision`, `time_entry`, `timesheet_week` |
| `add-client` | `UNIQUE` | `client` |
| `add-project` | `UNIQUE` | `project` |
| `add-person` | `UNIQUE` | `person` |
<!-- /handlers -->

### Why those preconditions can't be database rules

<!-- why -->
| Precondition | Actions | Why it can't be a database rule | What would let it |
| --- | --- | --- | --- |
| `DAY_LIMIT` | `log-time`, `change-entry` | a sum of the day's hours, plus the hours asked for | an aggregate `assert`, once CONTRACT-912 has one (D-13) |
| `WEEK_OPEN` | `log-time` | the week is worked out from the date, and a returned week is found through the latest decision | stored state on the week and its projects |
| `MONTH_OPEN` | `log-time` | the month is worked out from the date | a lock that stores its first and last day, so that the date can be compared with both |
| `EDITABLE` | `change-entry`, `remove-entry` | the approval comes from the week found by the entry's date and from the latest decision, and the lock from the entry's month | stored state on the week and its projects, with the entry locked by rule (D-15) |
| `NO_REQUESTS` | `remove-entry` | a request is open until the entry has the hours and note it proposed, which compares fields of two records | a stored state on the request, set to applied when the entry changes |
| `MONDAY` | `submit-week` | the day of the week is worked out from the date | nothing yet |
| `NOT_FUTURE` | `submit-week` | compares with today's date, and the lowering subset has no clock | nothing yet |
| `HAS_TIME` | `submit-week` | each entry's week is worked out from its date | a stored `week_start` on time_entry |
| `RETURNED` | `resubmit-week` | the week's status joins the approvals of its entries | stored state on the week and its projects |
| `PENDING` | `approve-project`, `return-project` | the approval of each entry comes from its week, found by date, and the latest decision | a stored state for each project of a submitted week |
| `ONE_OPEN` | `request-change` | a request is open until the entry has the hours and note it proposed, which compares fields of two records | a stored state on the request, set to applied when the entry changes |
| `OPEN` | `withdraw-request`, `decline-request` | a request is open until the entry has the hours and note it proposed, which compares fields of two records | a stored state on the request, set to applied when the entry changes |
| `FORMAT` | `lock-month` | checks the text by reading it as a date | a pattern on the field |
| `PAST` | `lock-month` | compares with today's month, and the lowering subset has no clock | nothing yet |
| `ALL_APPROVED` | `lock-month` | reads the approval of every entry of the month | nothing yet |
| `UNIQUE` | `add-client`, `add-project`, `add-person` | codes and emails are compared without regard to case | a case-insensitive unique constraint, which SD-035 defers |
<!-- /why -->

With the changes in the last column, including an aggregate `assert` and a case-insensitive unique constraint, only
`submit-week` and `lock-month` would still need a handler.

## What people see

### If records without access rules stay readable (CONTRACT-092)

Every change comes from D-2: a value counts only the rows the person may see.

| Person | What changes on screen |
| --- | --- |
| Team member | The project lead's name becomes "—" on a week, and the name of whoever asked for a change disappears |
| Project lead | A week's hours, status and decisions cover only the projects they lead. Hours used on the two internal projects become 0. Other leads' names, and who asked for a change, disappear |
| Finance | Nothing |
| Leadership and admin | Nothing |

<!-- shown -->
| Who | Where | Places | Today | After |
| --- | --- | --- | --- | --- |
| Team member, data platform | week (one timesheet week) > By project > Lead | 4 | [leadership and admin] | — |
| Team member, data platform | Change requests > Open > Asked by | 1 | [finance] | nothing |
| Team member, forecasting | week (one timesheet week) > By project > Lead | 3 | [project lead] | — |
| Project lead | week (one timesheet week) > Approved > notice | 1 | Claims data platform approved by [project lead]; Internal admin approved by [finance] | Claims data platform approved by [project lead] |
| Project lead | Change requests > Open > Asked by | 1 | [finance] | nothing |
| Project lead | To approve > Waiting for you, oldest first > Hours | 1 | 37.5 | 30 |
| Project lead | To approve > Waiting for you, oldest first > Status | 1 | partly | submitted |
| Project lead | Clients and projects > Projects > Lead | 2 | [leadership and admin] | — |
| Project lead | Clients and projects > Projects > Hours | 2 | 97.5 | 0 |
| Project lead | project (one project) > facts > Hours used | 2 | 97.5 | 0 |
<!-- /shown -->

A status can mislead, not just shrink: a week that is partly approved shows the lead "submitted".

More values change than any screen shows today. A team member's own time, for example, has a value of 0, because they can't see
rates. A new screen that used one of these would be wrong.

<!-- values -->
| Who | Value | Rows | Today | After |
| --- | --- | --- | --- | --- |
| Team member, data platform | `project.lead_name` | 3 | [leadership and admin] | — |
| Team member, data platform | `project.hours_used` | 3 | 97.5 | 19.5 |
| Team member, data platform | `project.value_used` | 1 | 21750 | 0 |
| Team member, data platform | `project.budget_hours` | 1 | 600 | 0 |
| Team member, data platform | `project.budget_state` | 1 | Within budget | No budget |
| Team member, data platform | `project.used_share` | 1 | 0.185 | 0 |
| Team member, data platform | `task.project_name` | 2 | Demand forecasting | nothing |
| Team member, data platform | `time_entry.person_rate_from` | 13 | 2026-09-01 | nothing |
| Team member, data platform | `time_entry.project_rate_from` | 13 | 2026-09-01 | nothing |
| Team member, data platform | `time_entry.bill_rate` | 13 | 190 | 0 |
| Team member, data platform | `time_entry.amount` | 13 | 1140 | 0 |
| Team member, data platform | `change_request.requested_by` | 1 | [finance] | nothing |
| Team member, forecasting | `project.lead_name` | 3 | [project lead] | — |
| Team member, forecasting | `project.hours_used` | 2 | 123.5 | 97.5 |
| Team member, forecasting | `project.value_used` | 1 | 27787.5 | 0 |
| Team member, forecasting | `project.budget_money` | 1 | 30000 | 0 |
| Team member, forecasting | `project.budget_state` | 1 | Within budget | No budget |
| Team member, forecasting | `project.used_share` | 1 | 0.926 | 0 |
| Team member, forecasting | `task.project_name` | 2 | Claims data platform | nothing |
| Team member, forecasting | `time_entry.project_rate_from` | 13 | 2026-10-15 | nothing |
| Team member, forecasting | `time_entry.bill_rate` | 13 | 225 | 0 |
| Team member, forecasting | `time_entry.amount` | 13 | 1687.5 | 0 |
| Project lead | `person.hours_this_week` | 1 | 22.5 | 18 |
| Project lead | `person.hours_this_month` | 2 | 97.5 | 78 |
| Project lead | `person.last_week_status` | 1 | partly | submitted |
| Project lead | `project.lead_name` | 2 | [leadership and admin] | — |
| Project lead | `project.hours_used` | 2 | 97.5 | 0 |
| Project lead | `timesheet_week.hours` | 3 | 37.5 | 30 |
| Project lead | `timesheet_week.leads` | 3 | [project lead],[leadership and admin] | [project lead] |
| Project lead | `timesheet_week.projects` | 3 | Claims data platform, Internal admin | Claims data platform |
| Project lead | `timesheet_week.decisions` | 3 | Claims data platform approved by [project lead]; Internal admin approved by [finance] | Claims data platform approved by [project lead] |
| Project lead | `timesheet_week.approvals` | 2 | submitted,approved | submitted |
| Project lead | `timesheet_week.status` | 1 | partly | submitted |
| Project lead | `change_request.requested_by` | 1 | [finance] | nothing |
<!-- /values -->

### If they are visible to nobody (SD-038, section 8)

`client`, `task` and `month_lock` have no access rules. Under this reading, the changes above still apply, and these are added:

<!-- closed -->
| Where | Who | Today | After |
| --- | --- | --- | --- |
| My week > Log time with a note > choices for Task | Everyone | Delivery, Discovery, Discovery, Modelling | none |
| My week > Your week > Task | Team member, data platform; Team member, forecasting; Project lead | Delivery | nothing |
| All my time > Log time > choices for Task | Everyone | Delivery, Discovery, Discovery, Modelling | none |
| All my time > All my time, newest first > under Project | Team member, data platform; Team member, forecasting; Project lead | Delivery | nothing |
| week (one timesheet week) > By project > under Project | Everyone | Northwind Health | Internal |
| week (one timesheet week) > Time on this week > under Project | Everyone | Delivery | nothing |
| Team time > Time on your projects, this month and last > under Project | Project lead; Finance; Leadership and admin | Delivery | nothing |
| Budgets > Budget against actuals > under Project | Project lead; Finance; Leadership and admin | Harbor Logistics | Internal |
| Clients and projects > Clients > rows | Project lead; Finance; Leadership and admin | har, nwh | none |
| Clients and projects > Clients > Client | Project lead; Finance; Leadership and admin | Harbor Logistics | nothing |
| Clients and projects > Clients > Code | Project lead; Finance; Leadership and admin | HAR | nothing |
| Clients and projects > Clients > Active | Project lead; Finance; Leadership and admin | yes | nothing |
| project (one project) > Tasks > rows | Project lead; Finance; Leadership and admin | har-fc-disc, har-fc-model | none |
| project (one project) > Tasks > Task | Project lead; Finance; Leadership and admin | Discovery | nothing |
| project (one project) > Tasks > Active | Project lead; Finance; Leadership and admin | yes | nothing |
| Month close > Locked months > rows | Finance | m1 | none |
| Month close > Locked months > Month | Finance | 2026-10 | nothing |
| Month close > Locked months > Locked by | Finance | [finance] | nothing |
| Month close > Locked months > On | Finance | 2026-11-03 | nothing |
| Reports > Billable value by client, this month | Finance; Leadership and admin | Harbor Logistics 27787.5, Internal 0, Northwind Health 21750 | Internal 49537.5 |
| Clients and projects > Add project > choices for Client | Finance | Harbor Logistics, Northwind Health | none |
<!-- /closed -->

It also changes what is allowed. The rules that look for a lock find none, so they pass:

<!-- probes -->
| Call | Today | If `allow` | If nobody |
| --- | --- | --- | --- |
| A team member logs time to a task | `ok` | `ok` | `TASK_ON_PROJECT` |
| A team member logs time in a locked month | `MONTH_OPEN` | `MONTH_OPEN` | `ok` |
| Finance locks a month that is locked already | `NOT_LOCKED` | `NOT_LOCKED` | `ok` |
<!-- /probes -->

### Refusals

Of the 776 recorded calls, 83 end in a different refusal. None that was refused is now accepted, or the reverse.

<!-- outcomes -->
| Action | Today | After | Cases |
| --- | --- | --- | --- |
| `change-entry` | `NOT_FOUND` | `OWN_TIME` | 19 |
| `remove-entry` | `NOT_FOUND` | `OWN_TIME` | 16 |
| `resubmit-week` | `NOT_FOUND` | `OWN_WEEK` | 11 |
| `withdraw-week` | `NOT_FOUND` | `OWN_WEEK` | 12 |
| `decline-request` | `NOT_FOUND` | `OPEN` | 7 |
| `change-entry` | `NOT_FOUND` | `REQUIRED` | 3 |
| `change-entry` | `NOT_FOUND` | `INVALID` | 2 |
| `resubmit-week` | `NOT_FOUND` | `REQUIRED` | 3 |
| `resubmit-week` | `NOT_FOUND` | `INVALID` | 2 |
| `decline-request` | `NOT_FOUND` | `REQUIRED` | 2 |
| `withdraw-request` | `NOT_FOUND` | `MINE` | 3 |
| `unassign-person` | `NOT_FOUND` | `MAY_UNASSIGN` | 1 |
| `deactivate-person` | `NOT_FOUND` | `ACTIVE` | 1 |
| `reactivate-person` | `NOT_FOUND` | `INACTIVE` | 1 |
<!-- /outcomes -->

- **`REQUIRED` and `INVALID`** come first because `app.bind` checks every input before any row is read.
- **The others** act on a row the person can't see. An `assert` finds no row and fails with its own code, before the effect that
  would give `NOT_FOUND`. Someone may be told "You can only change your own time" about an entry that doesn't exist. For a handler action, the
  answer depends on how the handler is written.

### The app's checks

<!-- checks -->
| Check | Steps | Handler actions it needs | Steps with a date written as text | Steps that no longer hold |
| --- | --- | --- | --- | --- |
| `who-sees-what` | 8 | none | none | none |
| `billable-value` | 3 | none | none | none |
| `logging-rules` | 6 | `log-time` | none | none |
| `decisions-per-project` | 15 | `approve-project`, `submit-week`, `return-project` | 11, 12, 14, 15 | 11: `MAY_DECIDE` becomes `PENDING` |
| `return-reopens-one-project` | 9 | `log-time`, `change-entry`, `resubmit-week` | none | none |
| `change-requests` | 8 | `request-change` | none | none |
| `month-close` | 5 | `lock-month` | none | none |
<!-- /checks -->

Step 11 is D-3: the project lead can't see the team member's internal time, so the action finds nothing to approve before it reaches the
rule about who may decide.

Four steps compare a date with text, such as `"2026-11-09"`. Version 2 makes that `EXPR_TYPE`, so they fail
until they are rewritten. The table shows their result with the date read as a date.

### Not determined

- **Stricter inputs (D-7).** The recorded calls were checked with today's input rules, so new refusals for impossible
  dates or too many decimal places aren't counted.
- **Pages of rows.** A total over a partial read would be too small. How often that happens depends on the read sets, which aren't designed.
- **Screens' own expressions.** `umf.ux` stays with the studio, so these were evaluated with version 1 on both sides.
- **People other than the samples,** and data larger than the samples.

## What to change in the definition

1. **Give `client`, `task` and `month_lock` access rules** that admit every member. This is safe under either reading.
2. **Store `week_start` on time entries.** The `week-lead` rule can't lower without it, and `HAS_TIME` stops needing a handler.
3. **Declare project assignments as a membership.** Project rules read assignments and assignment rules read projects, and
   the database refuses that cycle. `memberIn` adds no edge between the two policies.
4. **Rewrite six access rules** to test related rows directly: `person-lead`, `entry-lead`, `decision-member`,
   `decision-lead`, `request-member` and `request-lead`. The rewrites are in [plan.mjs](../packages/app-definition/migration/plan.mjs).
5. **Move 19 preconditions to constraints,** three to row rules, and drop four that a required input already covers. Three effects to know about:
   - A constraint holds for every action. `change-project` would start refusing an end date before the start date.
   - Quarter hours become a list of values, so a proposed change over 24 hours is refused. Today it is accepted.
   - The three row rules answer `FORBIDDEN` instead of `OWN_TIME`, `OWN_WEEK` or `KNOWN`.
6. **Write handlers for the 14 actions,** or store the state that removes the need. Storing a status for each project of a submitted week, and for each change
   request, does the most.
7. **Decide what a project lead should see.** Either relabel the totals as "on your projects", or give leads access to
   the whole week.
8. **Write dates in checks with `parse-date`,** and change the expected result of step 11.
9. **Use `version: "2"`** in every rule outside `umf.ux`.
10. **Set each person's key to their sign-in subject.** See gap 4.

## Gaps and contradictions for UMF

**These block this app:**

1. **Records with no access rules.** SD-038 section 8 says "visible to nobody (D-1)". CONTRACT-092 "Access" says
   `allow` for the person audience, and its D-1 row says only "no identity, no rows". The studio suggests keeping CONTRACT-092's rule, with a warning from
   `app.validate`. If nobody can see the rows, a precondition that looks for a blocking row passes without warning.
2. **Preconditions have no way to name another record's row.** `rows` isn't in the lowering subset, so read strictly, no
   precondition that reads data lowers. Those that use only inputs lower as expressions, but `assert` needs a record. The 21 marked `assert` here assume that
   `some(rows(R), P)` and a `count` compared with zero become an `assert` on R. The contract should say so, and say whether
   `params.<entity>.<field>` is allowed.
3. **The policy cycle.** `app.lower` should report it with its path, and the vocabulary needs a place to declare a
   membership. The studio's documents have none.
4. **`user.key` is the signed subject, but the host mints new keys (D-10).** Today the studio finds a person's row by email. A person added
   through `add-person` would get a key that never matches their sign-in, and would see nothing. The vocabulary needs a way to
   link the two.

**These need a clearer rule:**

5. **Which rows a derived value reads.** `app.lower` emits read sets "for the records the app shows". They must also include the records that
   derived values reach, or client names and totals come back empty. A partial response should be refused or marked, as it is for handlers.
6. **Hidden rows.** Should an `assert` on an entity the person can't see give `NOT_FOUND`? And may a handler return it without declaring it?
7. **`in` with `user.roles`.** `user.roles` is an allowed `var`, but `in` allows only a list of literals. Six
   preconditions ask whether the person has the finance role.
8. **Refusal codes.** SD-035 requires lower case, and the app's failure codes are upper case.
9. **Date literals.** JSON has none, and comparing a date with text is `EXPR_TYPE`. Either let validation read a text literal beside a date
   field as a date, or document `parse-date` as the way to write one.
10. **Declared types of derived values.** `project_decision.week_submitted_at` is declared `string`, and its value is an
    instant. The contract doesn't say which wins.

**These would remove handlers:**

11. **The aggregate `assert` (D-13)** needs to take an input into the bound: `DAY_LIMIT` compares a sum plus the new hours with 24.
12. **Case-insensitive unique constraints,** which SD-035 defers, are the only reason three actions need handlers.
13. **Today's date as an input.** `submit-week` and `lock-month` compare with it. The host already gives `app.bind` the clock.
14. **A two-field pairing in expressions.** The database rules allow `related` on several fields, but no expression reaches it. `week-lead` needs it.

## Other apps

- **Time Tracker** isn't kept in this repository. A local copy has no `sources`, but it has two `schedules`, ten
  actions bound to `umf.connect` handlers and 15 actions with steps, and it sends messages. A host would refuse it as it stands (D-11, D-14 and D-16).
- **PulseReach Workspace** has no local definition, so it wasn't checked.

## Every rule

### Access rules

<!-- access -->
| Rule | Record | Goes to | As written | Clause |
| --- | --- | --- | --- | --- |
| `person-member` | `person` | Database rule | yes | CONTRACT-092 Access: `owner` |
| `person-lead` | `person` | Database rule | no: `rows`, `some`, a field of the enclosing row | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `person-all` | `person` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `project-member` | `project` | Database rule | yes | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `project-lead` | `project` | Database rule | yes | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `project-all` | `project` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `assignment-member` | `assignment` | Database rule | yes | CONTRACT-092 Access: `owner` |
| `assignment-lead` | `assignment` | Database rule | yes | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `assignment-all` | `assignment` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `rate-lead` | `rate` | Database rule | yes | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `rate-all` | `rate` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `budget-lead` | `budget` | Database rule | yes | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `budget-all` | `budget` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `entry-member` | `time_entry` | Database rule | yes | CONTRACT-092 Access: `owner` |
| `entry-lead` | `time_entry` | Database rule | no: `first`, `map`, `related` | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `entry-all` | `time_entry` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `week-member` | `timesheet_week` | Database rule | yes | CONTRACT-092 Access: `owner` |
| `week-lead` | `timesheet_week` | Doesn't lower | no: `first`, `map`, `related`, `rows`, `some`, `start-of-week`, a field of the enclosing row | CONTRACT-092 Access: `APP_NOT_LOWERED` |
| `week-all` | `timesheet_week` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `decision-member` | `project_decision` | Database rule | no: `first`, `map`, `related` | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `decision-lead` | `project_decision` | Database rule | no: `first`, `map`, `related` | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `decision-all` | `project_decision` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
| `request-member` | `change_request` | Database rule | no: `first`, `map`, `related` | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `request-lead` | `change_request` | Database rule | no: `first`, `map`, `related` | CONTRACT-092 Access: `via` or `related`; `where` for the row's own fields |
| `request-all` | `change_request` | Database rule | yes | CONTRACT-092 Access: `memberOfRole` |
<!-- /access -->

"No" lists the forms that keep a rule out of the lowering subset.

### Preconditions

<!-- preconditions -->
| Action | Precondition | Goes to | Clause |
| --- | --- | --- | --- |
| `log-time` | `OWN_TIME` | Row rule | CONTRACT-092 Authorization: row rules for each command |
| `log-time` | `POSITIVE_HOURS` | Constraint on `time_entry` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `log-time` | `QUARTER_HOURS` | Constraint on `time_entry` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `log-time` | `ON_PROJECT` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `log-time` | `ACTIVE_PROJECT` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `log-time` | `TASK_ON_PROJECT` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `log-time` | `BILLABLE_ALLOWED` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `log-time` | `DAY_LIMIT` | Handler | CONTRACT-092 Preconditions over aggregates [D-13] |
| `log-time` | `WEEK_OPEN` | Handler | CONTRACT-092 Handler actions [D-12] |
| `log-time` | `MONTH_OPEN` | Handler | CONTRACT-092 Handler actions [D-12] |
| `change-entry` | `OWN_TIME` | `assert` on `time_entry` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `change-entry` | `EDITABLE` | Handler | CONTRACT-092 Handler actions [D-12] |
| `change-entry` | `POSITIVE_HOURS` | Constraint on `time_entry` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `change-entry` | `QUARTER_HOURS` | Constraint on `time_entry` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `change-entry` | `BILLABLE_ALLOWED` | `assert` on `time_entry` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `change-entry` | `DAY_LIMIT` | Handler | CONTRACT-092 Preconditions over aggregates [D-13] |
| `remove-entry` | `OWN_TIME` | `assert` on `time_entry` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `remove-entry` | `EDITABLE` | Handler | CONTRACT-092 Handler actions [D-12] |
| `remove-entry` | `NO_REQUESTS` | Handler | CONTRACT-092 Handler actions [D-12] |
| `submit-week` | `OWN_WEEK` | Row rule | CONTRACT-092 Authorization: row rules for each command |
| `submit-week` | `MONDAY` | Handler | CONTRACT-092 Handler actions [D-12] |
| `submit-week` | `NOT_FUTURE` | Handler | CONTRACT-092 Handler actions [D-12] |
| `submit-week` | `NOT_YET` | Constraint on `timesheet_week` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `submit-week` | `HAS_TIME` | Handler | CONTRACT-092 Handler actions [D-12] |
| `resubmit-week` | `OWN_WEEK` | `assert` on `timesheet_week` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `resubmit-week` | `RETURNED` | Handler | CONTRACT-092 Handler actions [D-12] |
| `withdraw-week` | `OWN_WEEK` | `assert` on `timesheet_week` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `withdraw-week` | `UNDECIDED` | `assert` on `project_decision` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `approve-project` | `PENDING` | Handler | CONTRACT-092 Handler actions [D-12] |
| `approve-project` | `NOT_OWN` | `assert` on `timesheet_week` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `approve-project` | `MAY_DECIDE` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `return-project` | `PENDING` | Handler | CONTRACT-092 Handler actions [D-12] |
| `return-project` | `NOT_OWN` | `assert` on `timesheet_week` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `return-project` | `MAY_DECIDE` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `return-project` | `HAS_REASON` | `REQUIRED` already refuses it | CONTRACT-092 Parameters: `REQUIRED` |
| `request-change` | `KNOWN` | Row rule | CONTRACT-092 Authorization: row rules for each command |
| `request-change` | `HAS_REASON` | `REQUIRED` already refuses it | CONTRACT-092 Parameters: `REQUIRED` |
| `request-change` | `PROPOSES` | Constraint on `change_request` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `request-change` | `QUARTER_HOURS` | Constraint on `change_request` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `request-change` | `ONE_OPEN` | Handler | CONTRACT-092 Handler actions [D-12] |
| `withdraw-request` | `MINE` | `assert` on `change_request` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `withdraw-request` | `OPEN` | Handler | CONTRACT-092 Handler actions [D-12] |
| `decline-request` | `OPEN` | Handler | CONTRACT-092 Handler actions [D-12] |
| `decline-request` | `MAY_DECLINE` | `assert` on `change_request` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `decline-request` | `HAS_RESPONSE` | `REQUIRED` already refuses it | CONTRACT-092 Parameters: `REQUIRED` |
| `correct-entry` | `POSITIVE_HOURS` | Constraint on `time_entry` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `correct-entry` | `QUARTER_HOURS` | Constraint on `time_entry` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `correct-entry` | `HAS_REASON` | `REQUIRED` already refuses it | CONTRACT-092 Parameters: `REQUIRED` |
| `lock-month` | `FORMAT` | Handler | CONTRACT-092 Handler actions [D-12] |
| `lock-month` | `PAST` | Handler | CONTRACT-092 Handler actions [D-12] |
| `lock-month` | `NOT_LOCKED` | Constraint on `month_lock` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `lock-month` | `ALL_APPROVED` | Handler | CONTRACT-092 Handler actions [D-12] |
| `add-client` | `UNIQUE` | Handler | CONTRACT-092 Handler actions [D-12] |
| `add-project` | `UNIQUE` | Handler | CONTRACT-092 Handler actions [D-12] |
| `add-project` | `CLIENT_OR_INTERNAL` | Constraint on `project` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `add-project` | `DATES` | Constraint on `project` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `add-task` | `MAY_ADD` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `assign-person` | `MAY_ASSIGN` | `assert` on `project` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `assign-person` | `NOT_YET` | Constraint on `assignment` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `unassign-person` | `MAY_UNASSIGN` | `assert` on `assignment` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `add-rate` | `POSITIVE` | Constraint on `rate` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `add-rate` | `BILL_ON_PROJECT` | Constraint on `rate` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `add-rate` | `COST_FOR_PERSON` | Constraint on `rate` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `add-budget` | `POSITIVE` | Constraint on `budget` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `change-budget` | `POSITIVE` | Constraint on `budget` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `add-person` | `UNIQUE` | Handler | CONTRACT-092 Handler actions [D-12] |
| `add-person` | `TARGET` | Constraint on `person` | CONTRACT-092 Preconditions: a refusal-coded constraint (SD-035) |
| `deactivate-person` | `ACTIVE` | `assert` on `person` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
| `reactivate-person` | `INACTIVE` | `assert` on `person` | CONTRACT-092 Preconditions: `assert` [D-3] (CONTRACT-912) |
<!-- /preconditions -->

### Derived values

None lowers: `app.derive` computes all of them on the rows read (CONTRACT-092 "Derived values", D-2 and D-4). The app has no
cycle between them.

<!-- derived -->
| What it reads | How many | Values |
| --- | --- | --- |
| Its own row | 26 | `time_entry_week`, `time_entry_month`, `time_entry_editable`, `time_entry_amount`, `time_entry_billable_hours`, `time_entry_billable_label`, `time_entry_summary`, `timesheet_week_label`, `timesheet_week_is_mine`, `timesheet_week_status`, `timesheet_week_awaiting_me`, `project_decision_effective`, `project_decision_is_mine`, `person_utilization`, `person_status_label`, `project_i_lead`, `project_over_budget`, `project_budget_state`, `project_used_share`, `project_label`, `change_request_applied`, `change_request_state`, `change_request_proposal`, `change_request_concerns_me`, `change_request_i_asked`, `change_request_i_lead` |
| Looks up another row | 31 | `time_entry_person_name`, `time_entry_project_name`, `time_entry_project_code`, `time_entry_client_id`, `time_entry_client_name`, `time_entry_task_name`, `time_entry_lead_id`, `time_entry_week_id`, `time_entry_approval`, `time_entry_bill_rate`, `timesheet_week_person_name`, `project_decision_week_person_id`, `project_decision_week_start`, `project_decision_week_submitted_at`, `project_decision_project_name`, `person_last_week_status`, `assignment_person_name`, `assignment_project_name`, `project_client_name`, `project_lead_name`, `task_project_name`, `rate_applies_to`, `budget_project_name`, `change_request_entry_person_id`, `change_request_entry_person`, `change_request_entry_summary`, `change_request_entry_hours`, `change_request_entry_note`, `change_request_entry_editable`, `change_request_entry_lead_id`, `change_request_requested_by` |
| Summarises other rows | 28 | `time_entry_locked`, `time_entry_person_rate_from`, `time_entry_project_rate_from`, `time_entry_open_requests`, `timesheet_week_hours`, `timesheet_week_billable_hours`, `timesheet_week_leads`, `timesheet_week_i_lead`, `timesheet_week_projects`, `timesheet_week_approvals`, `timesheet_week_waiting_on`, `timesheet_week_waiting_on_me`, `timesheet_week_returned_reasons`, `timesheet_week_decisions`, `project_decision_i_lead`, `person_hours_this_week`, `person_billable_this_week`, `person_hours_this_month`, `person_billable_last_4_weeks`, `person_on_my_projects`, `assignment_i_lead`, `project_on_it`, `project_hours_used`, `project_value_used`, `project_budget_hours`, `project_budget_money`, `rate_on_my_project`, `budget_on_my_project` |
<!-- /derived -->
