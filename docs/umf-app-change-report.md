# Studio change report for `umf.app` 0.2.0: the Timesheets example (A7)

**Status:** first report, 31 Dec 2026. Part of slice A7 of SD-038. The owner started tracks A and A7 on item 510.
**Read from:** UMF `origin/main`: ADR-009, SD-038 (sections 2, 7, 8, 9, 10, 13), CONTRACT-091 (C-1 to C-14), CONTRACT-092 (D-1 to D-17, the lowering subset, handler actions, release data steps) and CONTRACT-093. Studio `origin/main` at `8e75025`.

## Summary

Timesheets is the only example app in this repository (`examples/apps/timesheets.umf.json`). The deploy documents under `apps/studio/deploy/` are Batten documents, not `umf.app` apps.

| What | Count | Unchanged | Changed | Refused |
| --- | ---: | ---: | ---: | ---: |
| Derived values | 85 | 63 (12 read nothing a role sees in part; 51 read such rows and happen to match on the samples) | 22 (D-2, 139 values for 3 of the 5 sample people) | 0 |
| Access rules | 25 | 18 | 0 | 7 (`APP_NOT_LOWERED`; 6 lower after a rewrite, 1 after a rewrite that shows more weeks or a stored week) |
| Preconditions | 69 on 27 actions | 26 lower (10 as written, 16 on a stated reading) | 0 in the first refusal a person sees; 3 give a different yes or no taken alone (D-3), 1 errors (C-13) | 37 not lowered as recipe preconditions (`APP_NOT_LOWERED`); 6 more become unique constraints |
| Check steps | 54 (26 asserts, 28 actions) | 49 | 5 (C-3, C-13, D-3) | 0 |
| Action steps, data steps, `notify`, channels, schedules, sources, `umf.connect` | 0 | | | |
| Rules in `umf.ux` (screens, labels, filters) | 186 | not evaluated here; they move to `expr/2` with the migration | | |

**The handler path is large.** 16 of the 27 actions need a handler action today. 13 of them stay handlers after the aggregate assert (C4). `withdraw-week` becomes a recipe action again at C4 (it is the only one whose precondition is a `count` with equality filters, the shape D-13 names). `add-task` and `assign-person` need more than D-13 states, or a change to their inputs; see "What would shrink the handler path" in section 6. All 28 action steps of the app's 7 checks call a handler action, so none of them can run in `app.preview` without a caller-supplied answer.

- **Access:** 7 of 25 rules do not lower as written. A handler cannot help: visibility is only row rules. The other 6 become `related` paths; `week-lead` lowers only if the rule is widened or the week is stored on the entry (section 5).
- **Derived values:** the number that changes is D-2. A person now sees derived values over the rows they may read. Team members see `—` for a project's lead, and their derived amounts, rates and budgets become `0` (no member screen shows those). Leads see a member's weekly hours counting only entries on their own projects.
- **Expression changes:** C-1 to C-14 change no derived value on the samples. They change 4 date comparisons in the checks (C-3) and 1 precondition input (C-13). C-3 (timestamps), C-7, C-9, C-13 and C-14 change results on inputs I built, listed in section 2.
- **Two readings need a ruling from UMF** (section 10): the text of D-1 differs between SD-038 and CONTRACT-092, and CONTRACT-091 does not say whether a text literal compares with a date field.

## 1. What I ran, and what I did not

`umf-app` does not exist, so nothing here ran UMF. I wrote a scratch evaluator of CONTRACT-091 (typed values, exact decimals, SQL null logic, key order) outside the repository and ran it next to the studio's own engine (`packages/app-definition/src/engine.mjs`, `expr.mjs`). Both read the same document and the same samples (`samples.clock` is `2026-11-25T15:00:00Z`).

- **Derived values and access rules:** for each of the 5 sample people, v1 is `readSnapshot`. v2 first decides which rows the person may read (the access rules evaluated with v2 semantics over every row, the way a row policy would), then computes each derived value over those rows only (D-2), in key order (C-14).
- **Preconditions:** a seeded sweep of 26,160 evaluations over every action's preconditions, for each sample person the action's roles admit, with parameters drawn from the sample data and a few edge values. v1 is `holds` over every row, as `checkAction` does. v2 evaluates as the person.
- **Checks:** the studio's runner passes all 7 checks (v1). I replayed each step against the state v1 reached: asserts and `bind` rules as v2, preconditions as v2.
- **Tests I ran:** `packages/app-definition/test/files.test.mjs` (7 tests, among them the written-values test) and `apps/studio/test/try-expression.test.ts` (4 tests) pass. `apps/studio/test/engine.test.ts` needs a PostgreSQL server and I did not run it; the whole suite was not run for this analysis.
- **Not verified:** that my evaluator agrees with the contracts everywhere, and that a rule I class as lowering does lower. Lowering is read from CONTRACT-092's tables, never run. Where a table does not say, the class says so ("on a stated reading"). The reference adapter of SD-038 section 7 should regenerate this report from `umf-app` and settle each difference.
- The scratch scripts are not committed. The inputs for every concrete example below are given with it, so each can be rerun by hand.

## 2. Expression changes, C-1 to C-14

| Id | Used by the app? | Result |
| --- | --- | --- |
| C-1 exact decimals; no `float` | 5 decimal fields (hours, rates, budgets, targets, proposed hours; no `float`). `*`, `+`, `sum`, `/` and `round` | No derived value changes on the samples. It matters through rounding: see C-7. `0.1 + 0.2` is `0.30000000000000004` in v1 and `0.3` in v2. |
| C-2 declared roots only | `var` roots in the app's rules are `row`, `outer`, `user`, `params`. No default argument, no `$now` | Unchanged. The 186 `umf.ux` rules also read `record`, `week`, `cell` and `input`, the studio's own roots; the contract does not list them. |
| C-3 same-type comparison | 4 binds compare a date field with a text literal: `row.week_start == "2026-11-23"` (check `decisions-per-project`, steps 11, 12, 14, 15). `row.decided_at > row.week_submitted_at` compares instants | **Changed.** The 4 binds give `EXPR_TYPE` on the strict reading of C-3 (v1: the date text matches). Writing `date("2026-11-23")` fixes them. Instants: `2026-11-25T15:00:00.500Z` is after `2026-11-25T15:00:00Z`; v1 says no (text order, `.` before `Z`), v2 says yes. No sample timestamp mixes the two forms. |
| C-4 `and`/`or` over booleans | `and` and `or` in derived values, access rules, preconditions and asserts | Unchanged. Every argument is a boolean or null; no result is used as an operand. |
| C-5 `null in text` | `in` with a list of text, a text, or `user.roles` | Unchanged. `approvals` is always text, never null. |
| C-6 `+`/`*` of text | `params.hours * 4`, `hours * bill_rate`, `target_hours * 4`, `sum + hours` | Unchanged. All operands are numbers; required inputs are never null. |
| C-7 `round` half away from zero | 11 derived values, 4 preconditions | Unchanged on the samples (rates are whole numbers). **Changes** `amount` for other rates: 0.25 h at a rate of 8.54 is 2.135; v1 gives 2.13, v2 gives 2.14. The first examples: 8.54, 8.70, 9.54 and 9.70 per hour at 0.25 h. `rate.amount` allows 2 decimals, so they are legal inputs. |
| C-8 `min`/`max` of mixed types | `max(rates, "starts_on")` over dates | Unchanged. |
| C-9 `distinct` of text | 5 derived values (`projects`, `leads`, `approvals`, `waiting_on`, `waiting_on_me`) | Unchanged on the samples. **Changes** if a project name starts with `[` or `{`: with `nwh-dp` renamed `[Beta] Claims data platform`, v1 gives `null` for `timesheet_week.projects` on every week that has it (3 of 5 weeks for Casey), v2 gives `"[Beta] Claims data platform, Internal admin"`. |
| C-10 `cat` of rows and numbers | `cat` with hours (`7.5`, `8`) | Unchanged. |
| C-11 no host clock | `today()` in 6 derived values, 2 preconditions and 25 `umf.ux` rules; `now()` in 5 | Unchanged, since the studio always passes the samples' clock. A host must pass one. |
| C-12 `parse-date` | Not used (nor `number`, `duration-hours`, `split`, `trim`) | None. The studio's 7 written-values tests are the only cover for them. |
| C-13 invalid date text | `month(cat(params.month, "-01"))` in `lock-month/format`; `start-of-week` of a typed date elsewhere | **Changed.** `month = "Nov"`: v1 false (`FORMAT`), v2 `EXPR_TYPE` (check `month-close` step 3). `month = "2026-13"`: v1 true (the month is accepted and locked), v2 `EXPR_TYPE`. |
| C-14 rows in key order | `first`, `join` and `distinct` over rows | Unchanged on the samples. **Changes** order: two new entries `e2z` (Claims data platform) then `e10z` (Internal admin) on one day: v1 lists `Claims data platform, Internal admin` (insertion order), v2 lists `Internal admin, Claims data platform` (`e10z` sorts before `e2z`). Keys in the samples are `e1`, `e2`, … so text order and insertion order differ from `e10` on; no sample output depends on it. |

## 3. Behaviour changes, D-1 to D-17

| Id | In this app |
| --- | --- |
| D-1 no rule, no rows without an identity | 3 of 12 records have no access rule: `client`, `task`, `month_lock`. **The two documents disagree.** CONTRACT-092 says "allow for the person audience" (every signed-in person sees them; unchanged for the 5 samples). SD-038 section 8 says "visible to nobody". On that reading the client name on every time entry is `Internal`, the task list is empty, and `time_entry.locked` is always false, so a locked month stops being locked. |
| D-2 derived values over the person's rows | **22 of 85 derived values change** (section 4). Finance, leadership and administrator see every row, so Jordan and Casey see no change. |
| D-3 preconditions as the person | 3 preconditions give a different yes or no taken alone (`log-time/active-project` on 55 of 600 sampled calls, `log-time/billable-allowed` 24 of 600, `withdraw-week/undecided` 20 of 600). In each, an earlier precondition already refuses, so no person sees a different code in the sweep. One check step does: `decisions-per-project` step 11 (Priya approves for Casey's project) used to get `MAY_DECIDE` and now gets `PENDING`, because the entries she must count are hidden from her. Putting `may-decide` first restores it. 6 preconditions are hidden-row uniqueness and become constraints (section 6). |
| D-4 dependency order | No change. The longest chain (`entry.approval`, then `week.approvals`, then `week.status`) needs exactly v1's 3 passes. v1 and v2 agree on every such value. |
| D-5 `user` is the identity | `user.key` and `user.roles` only in `umf.app`. `umf.ux` also reads `user.name` (3 binds) and `user.row.target_hours`. All 5 sample identities have a `person` row with the same name. Unchanged. |
| D-6 constraint codes | The 6 uniqueness preconditions keep their codes as constraint codes (`UNIQUE`, `NOT_YET`, `NOT_LOCKED`). No check expects `DUPLICATE_KEY`. |
| D-7 facets, RFC 3339 | 5 decimal fields have precision and scale (`hours`: 7, 2). `hours = 0.125` used to get `QUARTER_HOURS`; it now gets `INVALID` on `hours`, before any precondition. `0.3` still gets `QUARTER_HOURS`. Timestamps in the samples are valid RFC 3339. |
| D-8 optional inputs | No change. The `graph-write/2` actions already leave them out. |
| D-9 composite keys | None. Every record's key is `id`. |
| D-10 keys from the host | 13 actions create a row, each with an `id` input; the host passes it. |
| D-11 steps, notify, batches | None used. No `actionSteps`, `dataSteps`, `notify` or channels, and no `umf.ux` action runs on selected rows. |
| D-12 handler actions | 16 of 27 actions (section 6). |
| D-13 aggregate `assert` | 15 preconditions have an aggregate-like shape. Only 2 use the forms D-13 names (`sum` or `count` over `rows` with equality filters: `day-limit`, `undecided`). The other 13 depend on forms D-13 does not name: `some` or `not(some)` over `rows` (12 of them, including `active-project`), `or`, `!=` filters, or a bound that is a function of an input. Whether C4 accepts them is my assumption; see question 5. |
| D-14 notify as `emit` | No messages in the app. |
| D-15 week lock by rule | **Not available as the app is built.** Submitting writes a `timesheet_week` row. The entries lock because derived `editable` turns false, and `EDITABLE` is a precondition on `change-entry` and `remove-entry`. No relationship joins an entry to its week (`week_id` is derived). Storing the week on the entry (a `week_id` foreign key) would not by itself give lock by rule, and would not remove `EDITABLE` as a handler check: `editable` also reads the approval per project (a `project_decision` per week and project, effective only when `decided_at > week_submitted_at`, compared across rows) and the month lock (a `month_lock` row for the entry's month). A `where` through `via` follows a relationship to a parent row; none of those three conditions is that. The lock stays handler-only unless all three lower. |
| D-16 sources, schedules, connect | None. The document has only `umf.app`, `umf.ux` and `umf.actions`. |
| D-17 release data steps | None. |
| Team creation | No action creates a scope record, so there is no `bootstrap` membership. This answers SD-038 section 13. |

## 4. Derived values (85)

`Changed (D-2)` rows list the people whose values differ and one example. `Latent` names an item that changes the value on other inputs. "Reads X, which some roles see in part" means the value is exposed to D-2 even though the five sample people see the same number as before.

The formulas are shortened to 130 characters. The full text is in the example document.

| # | Record.value | Formula | Result |
|---|---|---|---|
| 1 | person.hours_this_week | `round(sum(related("time_entry_person_id", (row.week == start-of-week(today()))), "hours"), 2)` | **Changed (D-2).** priya 1 values differ. e.g. priya sees alex: 22.5 → 18. Latent: C-7, C-11 (clock passed in). |
| 2 | person.billable_this_week | `round(sum(related("time_entry_person_id", (row.week == start-of-week(today()))), "billable_hours"), 2)` | Unchanged on the samples. D-2 can change it: it reads time_entry, which some roles see in part. Latent: C-7, C-11 (clock passed in). |
| 3 | person.hours_this_month | `round(sum(related("time_entry_person_id", (row.month == month(today()))), "hours"), 2)` | **Changed (D-2).** priya 2 values differ. e.g. priya sees alex: 97.5 → 78. Latent: C-7, C-11 (clock passed in). |
| 4 | person.billable_last_4_weeks | `sum(related("time_entry_person_id", and((row.day >= add-days(start-of-week(today()), -28)), (row.day < start-of-week(today())))),…` | Unchanged on the samples. D-2 can change it: it reads time_entry, which some roles see in part. Latent: C-11 (clock passed in). |
| 5 | person.utilization | `if((row.target_hours > 0), round((row.billable_last_4_weeks / (row.target_hours * 4)), 3), 0)` | Unchanged on the samples. D-2 can change it: it reads person, time_entry, which some roles see in part. Latent: C-7, C-1 (16 places). |
| 6 | person.last_week_status | `coalesce(first(map(rows("timesheet_week", and((row.person_id == outer.id), (row.week_start == add-days(start-of-week(today()), -7…` | **Changed (D-2).** priya 1 values differ. e.g. priya sees alex: "partly" → "submitted". Latent: C-11 (clock passed in). |
| 7 | person.on_my_projects | `some(rows("assignment", (row.person_id == outer.id)), row.i_lead)` | Unchanged on the samples. D-2 can change it: it reads assignment, project, which some roles see in part. |
| 8 | person.status_label | `if(row.active, "Active", "Deactivated")` | Unchanged. Reads only its own row. |
| 9 | project.client_name | `coalesce(first(map(related("project_client_id"), row.name)), "Internal")` | Unchanged. Reads only client, which every signed-in person sees in full (no access rules). |
| 10 | project.lead_name | `coalesce(first(map(related("project_lead_id"), row.name)), "—")` | **Changed (D-2).** alex 3, sam 3, priya 2 values differ. e.g. priya sees int-admin: "Casey Morgan" → "—". |
| 11 | project.i_lead | `(row.lead_id == user.key)` | Unchanged. Reads only its own row. |
| 12 | project.on_it | `some(related("assignment_project_id"), (row.person_id == user.key))` | Unchanged on the samples. D-2 can change it: it reads assignment, which some roles see in part. |
| 13 | project.hours_used | `round(sum(related("time_entry_project_id"), "hours"), 2)` | **Changed (D-2).** alex 3, sam 2, priya 2 values differ. e.g. priya sees int-admin: 97.5 → 0. Latent: C-7. |
| 14 | project.value_used | `round(sum(related("time_entry_project_id"), "amount"), 2)` | **Changed (D-2).** alex 1, sam 1 values differ. e.g. alex sees nwh-dp: 21750 → 0. Latent: C-7. |
| 15 | project.budget_hours | `sum(related("budget_project_id", (row.kind == "hours")), "amount")` | **Changed (D-2).** alex 1 values differ. e.g. alex sees nwh-dp: 600 → 0. |
| 16 | project.budget_money | `sum(related("budget_project_id", (row.kind == "money")), "amount")` | **Changed (D-2).** sam 1 values differ. e.g. sam sees har-fc: 30000 → 0. |
| 17 | project.over_budget | `or(and((row.budget_hours > 0), (row.hours_used > row.budget_hours)), and((row.budget_money > 0), (row.value_used > row.budget_mon…` | Unchanged on the samples. D-2 can change it: it reads project, budget, time_entry, rate, which some roles see in part. |
| 18 | project.budget_state | `if(row.over_budget, "Over budget", if(or((row.budget_hours > 0), (row.budget_money > 0)), "Within budget", "No budget"))` | **Changed (D-2).** alex 1, sam 1 values differ. e.g. alex sees nwh-dp: "Within budget" → "No budget". |
| 19 | project.used_share | `if((row.budget_hours > 0), round((row.hours_used / row.budget_hours), 3), if((row.budget_money > 0), round((row.value_used / row.…` | **Changed (D-2).** alex 1, sam 1 values differ. e.g. alex sees nwh-dp: 0.185 → 0. Latent: C-7, C-1 (16 places). |
| 20 | project.label | `cat(row.code, " · ", row.name)` | Unchanged. Reads only its own row. |
| 21 | task.project_name | `first(map(related("task_project_id"), row.name))` | **Changed (D-2).** alex 2, sam 2 values differ. e.g. alex sees har-fc-disc: "Demand forecasting" → null. |
| 22 | assignment.person_name | `first(map(related("assignment_person_id"), row.name))` | Unchanged on the samples. D-2 can change it: it reads person, which some roles see in part. |
| 23 | assignment.project_name | `first(map(related("assignment_project_id"), row.name))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 24 | assignment.i_lead | `some(related("assignment_project_id"), (row.lead_id == user.key))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 25 | rate.applies_to | `if((row.kind == "cost"), cat("Cost of ", coalesce(first(map(related("rate_person_id"), row.name)), "—")), cat(coalesce(first(map(…` | Unchanged on the samples. D-2 can change it: it reads person, project, which some roles see in part. |
| 26 | rate.on_my_project | `some(related("rate_project_id"), (row.lead_id == user.key))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 27 | budget.project_name | `first(map(related("budget_project_id"), row.name))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 28 | budget.on_my_project | `some(related("budget_project_id"), (row.lead_id == user.key))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 29 | time_entry.week | `start-of-week(row.day)` | Unchanged. Reads only its own row. |
| 30 | time_entry.month | `month(row.day)` | Unchanged. Reads only its own row. |
| 31 | time_entry.person_name | `first(map(related("time_entry_person_id"), row.name))` | Unchanged on the samples. D-2 can change it: it reads person, which some roles see in part. |
| 32 | time_entry.project_name | `first(map(related("time_entry_project_id"), row.name))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 33 | time_entry.project_code | `first(map(related("time_entry_project_id"), row.code))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 34 | time_entry.client_id | `first(map(related("time_entry_project_id"), row.client_id))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 35 | time_entry.client_name | `coalesce(first(map(rows("client", (row.id == outer.client_id)), row.name)), "Internal")` | Unchanged on the samples. D-2 can change it: it reads time_entry, project, which some roles see in part. |
| 36 | time_entry.task_name | `coalesce(first(map(related("time_entry_task_id"), row.name)), "")` | Unchanged. Reads only task, which every signed-in person sees in full (no access rules). |
| 37 | time_entry.lead_id | `first(map(related("time_entry_project_id"), row.lead_id))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 38 | time_entry.week_id | `first(map(rows("timesheet_week", and((row.person_id == outer.person_id), (row.week_start == outer.week))), row.id))` | Unchanged on the samples. D-2 can change it: it reads timesheet_week, time_entry, which some roles see in part. |
| 39 | time_entry.approval | `if(not(present(row.week_id)), "draft", coalesce(first(map(rows("project_decision", and((row.week_id == outer.week_id), (row.proje…` | Unchanged on the samples. D-2 can change it: it reads time_entry, timesheet_week, project_decision, which some roles see in part. |
| 40 | time_entry.locked | `some(rows("month_lock"), (row.month == outer.month))` | Unchanged on the samples. D-2 can change it: it reads time_entry, which some roles see in part. |
| 41 | time_entry.editable | `and(in(row.approval, ["draft", "returned"]), not(row.locked))` | Unchanged on the samples. D-2 can change it: it reads time_entry, timesheet_week, project_decision, which some roles see in part. |
| 42 | time_entry.person_rate_from | `max(rows("rate", and((row.kind == "bill"), (row.project_id == outer.project_id), (row.person_id == outer.person_id), (row.starts_…` | **Changed (D-2).** alex 13 values differ. e.g. alex sees e1: "2026-09-01" → null. |
| 43 | time_entry.project_rate_from | `max(rows("rate", and((row.kind == "bill"), (row.project_id == outer.project_id), not(present(row.person_id)), (row.starts_on <= o…` | **Changed (D-2).** alex 13, sam 13 values differ. e.g. alex sees e1: "2026-09-01" → null. |
| 44 | time_entry.bill_rate | `coalesce(first(map(rows("rate", and((row.kind == "bill"), (row.project_id == outer.project_id), (row.person_id == outer.person_id…` | **Changed (D-2).** alex 13, sam 13 values differ. e.g. alex sees e1: 190 → 0. |
| 45 | time_entry.amount | `if(row.billable, round((row.hours * row.bill_rate), 2), 0)` | **Changed (D-2).** alex 13, sam 13 values differ. e.g. alex sees e1: 1140 → 0. Latent: C-7. |
| 46 | time_entry.billable_hours | `if(row.billable, row.hours, 0)` | Unchanged. Reads only its own row. |
| 47 | time_entry.billable_label | `if(row.billable, "Billable", "Non-billable")` | Unchanged. Reads only its own row. |
| 48 | time_entry.open_requests | `count(related("change_request_entry_id", (row.state == "Open")))` | Unchanged on the samples. D-2 can change it: it reads change_request, time_entry, which some roles see in part. |
| 49 | time_entry.summary | `cat(short-date(row.day), " · ", row.project_name, " · ", row.hours, " h")` | Unchanged on the samples. D-2 can change it: it reads time_entry, project, which some roles see in part. Latent: C-11 (clock passed in). |
| 50 | timesheet_week.person_name | `first(map(related("timesheet_week_person_id"), row.name))` | Unchanged on the samples. D-2 can change it: it reads person, which some roles see in part. |
| 51 | timesheet_week.label | `cat("Week of ", short-date(row.week_start))` | Unchanged. Reads only its own row. Latent: C-11 (clock passed in). |
| 52 | timesheet_week.hours | `round(sum(rows("time_entry", and((row.person_id == outer.person_id), (row.week == outer.week_start))), "hours"), 2)` | **Changed (D-2).** priya 3 values differ. e.g. priya sees w1: 37.5 → 30. Latent: C-7. |
| 53 | timesheet_week.billable_hours | `round(sum(rows("time_entry", and((row.person_id == outer.person_id), (row.week == outer.week_start))), "billable_hours"), 2)` | Unchanged on the samples. D-2 can change it: it reads time_entry, which some roles see in part. Latent: C-7. |
| 54 | timesheet_week.leads | `join(distinct(map(rows("time_entry", and((row.person_id == outer.person_id), (row.week == outer.week_start))), row.lead_id)), ",")` | **Changed (D-2).** priya 3 values differ. e.g. priya sees w1: "priya,casey" → "priya". Latent: C-9, C-14. |
| 55 | timesheet_week.i_lead | `some(rows("time_entry", and((row.person_id == outer.person_id), (row.week == outer.week_start))), (row.lead_id == user.key))` | Unchanged on the samples. D-2 can change it: it reads time_entry, project, which some roles see in part. |
| 56 | timesheet_week.is_mine | `(row.person_id == user.key)` | Unchanged. Reads only its own row. |
| 57 | timesheet_week.projects | `join(distinct(map(rows("time_entry", and((row.person_id == outer.person_id), (row.week == outer.week_start))), row.project_name)))` | **Changed (D-2).** priya 3 values differ. e.g. priya sees w1: "Claims data platform, Internal admin" → "Claims data platform". Latent: C-9, C-14. |
| 58 | timesheet_week.approvals | `join(distinct(map(rows("time_entry", and((row.person_id == outer.person_id), (row.week == outer.week_start))), row.approval)), ",…` | **Changed (D-2).** priya 2 values differ. e.g. priya sees w3: "submitted,approved" → "submitted". Latent: C-9, C-14. |
| 59 | timesheet_week.status | `if(in("returned", row.approvals), "returned", if((row.approvals == "approved"), "approved", if(in("approved", row.approvals), "pa…` | **Changed (D-2).** priya 1 values differ. e.g. priya sees w3: "partly" → "submitted". |
| 60 | timesheet_week.waiting_on | `join(distinct(map(rows("time_entry", and((row.week_id == outer.id), (row.approval == "submitted"))), row.project_name)))` | Unchanged on the samples. D-2 can change it: it reads time_entry, timesheet_week, project_decision, project, which some roles see in part. Latent: C-9, C-14. |
| 61 | timesheet_week.waiting_on_me | `join(distinct(map(rows("time_entry", and((row.week_id == outer.id), (row.approval == "submitted"), or((row.lead_id == user.key), …` | Unchanged on the samples. D-2 can change it: it reads time_entry, timesheet_week, project_decision, project, which some roles see in part. Latent: C-9, C-14. |
| 62 | timesheet_week.awaiting_me | `and(not(row.is_mine), present(row.waiting_on_me))` | Unchanged on the samples. D-2 can change it: it reads timesheet_week, time_entry, project_decision, project, which some roles see in part. |
| 63 | timesheet_week.returned_reasons | `join(map(rows("project_decision", and((row.week_id == outer.id), (row.status == "returned"), row.effective)), cat(row.project_nam…` | Unchanged on the samples. D-2 can change it: it reads project_decision, timesheet_week, project, which some roles see in part. Latent: C-14. |
| 64 | timesheet_week.decisions | `join(map(rows("project_decision", and((row.week_id == outer.id), row.effective)), cat(row.project_name, " ", if((row.status == "a…` | **Changed (D-2).** priya 3 values differ. e.g. priya sees w1: "Claims data platform approved by Priya Shah; Internal admin approved by Jordan Kim" → "Claims data platform approved by Priya Shah". Latent: C-14. |
| 65 | project_decision.week_person_id | `first(map(related("project_decision_week_id"), row.person_id))` | Unchanged on the samples. D-2 can change it: it reads timesheet_week, which some roles see in part. |
| 66 | project_decision.week_start | `first(map(related("project_decision_week_id"), row.week_start))` | Unchanged on the samples. D-2 can change it: it reads timesheet_week, which some roles see in part. |
| 67 | project_decision.week_submitted_at | `first(map(related("project_decision_week_id"), row.submitted_at))` | Unchanged on the samples. D-2 can change it: it reads timesheet_week, which some roles see in part. |
| 68 | project_decision.effective | `or((row.status == "approved"), not(present(row.week_submitted_at)), (row.decided_at > row.week_submitted_at))` | Unchanged on the samples. D-2 can change it: it reads project_decision, timesheet_week, which some roles see in part. |
| 69 | project_decision.project_name | `first(map(related("project_decision_project_id"), row.name))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 70 | project_decision.is_mine | `(row.week_person_id == user.key)` | Unchanged on the samples. D-2 can change it: it reads project_decision, timesheet_week, which some roles see in part. |
| 71 | project_decision.i_lead | `some(related("project_decision_project_id"), (row.lead_id == user.key))` | Unchanged on the samples. D-2 can change it: it reads project, which some roles see in part. |
| 72 | change_request.entry_person_id | `first(map(related("change_request_entry_id"), row.person_id))` | Unchanged on the samples. D-2 can change it: it reads time_entry, which some roles see in part. |
| 73 | change_request.entry_person | `first(map(related("change_request_entry_id"), row.person_name))` | Unchanged on the samples. D-2 can change it: it reads time_entry, person, which some roles see in part. |
| 74 | change_request.entry_summary | `first(map(related("change_request_entry_id"), row.summary))` | Unchanged on the samples. D-2 can change it: it reads time_entry, project, which some roles see in part. |
| 75 | change_request.entry_hours | `first(map(related("change_request_entry_id"), row.hours))` | Unchanged on the samples. D-2 can change it: it reads time_entry, which some roles see in part. |
| 76 | change_request.entry_note | `first(map(related("change_request_entry_id"), row.note))` | Unchanged on the samples. D-2 can change it: it reads time_entry, which some roles see in part. |
| 77 | change_request.entry_editable | `first(map(related("change_request_entry_id"), row.editable))` | Unchanged on the samples. D-2 can change it: it reads time_entry, timesheet_week, project_decision, which some roles see in part. |
| 78 | change_request.entry_lead_id | `first(map(related("change_request_entry_id"), row.lead_id))` | Unchanged on the samples. D-2 can change it: it reads time_entry, project, which some roles see in part. |
| 79 | change_request.requested_by | `first(map(related("change_request_requested_by_id"), row.name))` | **Changed (D-2).** alex 1, priya 1 values differ. e.g. priya sees c1: "Jordan Kim" → null. |
| 80 | change_request.applied | `and(or(present(row.proposed_hours), present(row.proposed_note)), or(not(present(row.proposed_hours)), (row.entry_hours == row.pro…` | Unchanged on the samples. D-2 can change it: it reads change_request, time_entry, which some roles see in part. |
| 81 | change_request.state | `if((row.status == "declined"), "Declined", if((row.status == "withdrawn"), "Withdrawn", if(row.applied, "Applied", "Open")))` | Unchanged on the samples. D-2 can change it: it reads change_request, time_entry, which some roles see in part. |
| 82 | change_request.proposal | `join([if(present(row.proposed_hours), cat(row.entry_hours, " h → ", row.proposed_hours, " h"), ""), if(present(row.proposed_note)…` | Unchanged on the samples. D-2 can change it: it reads change_request, time_entry, which some roles see in part. |
| 83 | change_request.concerns_me | `(row.entry_person_id == user.key)` | Unchanged on the samples. D-2 can change it: it reads change_request, time_entry, which some roles see in part. |
| 84 | change_request.i_asked | `(row.requested_by_id == user.key)` | Unchanged. Reads only its own row. |
| 85 | change_request.i_lead | `(row.entry_lead_id == user.key)` | Unchanged on the samples. D-2 can change it: it reads change_request, time_entry, project, which some roles see in part. |

## 5. Access rules (25)

Visibility is only row rules (CONTRACT-092, "Access"). A rule lowers when, after every derived value it reads is replaced by its formula, it is in CONTRACT-091's lowering subset. A rule that does not lower stops the release at `app.lower` with `APP_NOT_LOWERED`; there is no fallback, and a handler action cannot serve rows.

All 25 rules give the same rows to all 5 sample people in v1 and v2 (my evaluator, read as if every rule lowered). That is a statement about the samples, not about lowering.

| # | Rule | Record | Roles | `when` (as written) | Lowers? | Why | On the samples |
|---|---|---|---|---|---|---|---|
| 1 | person-member | person | member | `(row.id == user.key)` | Yes | owner on `id` | Unchanged (same rows for all five sample people) |
| 2 | person-lead | person | lead | `or((row.id == user.key), row.on_my_projects)` | No, as written: `APP_NOT_LOWERED`. Yes after rewriting to a `related` path | `rows("assignment")` joined on `outer.id`; derived `on_my_projects` and `i_lead` inlined | Refused as written (`APP_NOT_LOWERED`); with the rewrite, same rows for all five sample people |
| 3 | person-all | person | finance, leadership, admin | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 4 | project-member | project | member | `or(row.on_it, row.internal)` | Yes | `some(related(assignment_project_id), person_id == user.key)` or `internal` | Unchanged (same rows for all five sample people) |
| 5 | project-lead | project | lead | `or(row.i_lead, row.on_it, row.internal)` | Yes | `lead_id == user.key` (owner), the same existential, `internal` | Unchanged (same rows for all five sample people) |
| 6 | project-all | project | finance, leadership, admin | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 7 | assignment-member | assignment | member | `(row.person_id == user.key)` | Yes | owner on `person_id` | Unchanged (same rows for all five sample people) |
| 8 | assignment-lead | assignment | lead | `or((row.person_id == user.key), row.i_lead)` | Yes | owner, or `some(related(assignment_project_id), lead_id == user.key)` | Unchanged (same rows for all five sample people) |
| 9 | assignment-all | assignment | finance, leadership, admin | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 10 | rate-lead | rate | lead | `and((row.kind == "bill"), row.on_my_project)` | Yes | `kind == "bill"` and `some(related(rate_project_id), lead_id == user.key)` | Unchanged (same rows for all five sample people) |
| 11 | rate-all | rate | finance, leadership, admin | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 12 | budget-lead | budget | lead | `row.on_my_project` | Yes | `some(related(budget_project_id), lead_id == user.key)` | Unchanged (same rows for all five sample people) |
| 13 | budget-all | budget | finance, leadership | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 14 | entry-member | time_entry | member | `(row.person_id == user.key)` | Yes | owner on `person_id` | Unchanged (same rows for all five sample people) |
| 15 | entry-lead | time_entry | lead | `or((row.person_id == user.key), (row.lead_id == user.key))` | No, as written: `APP_NOT_LOWERED`. Yes after rewriting to a `related` path | derived `lead_id` is `first(map(related(project), lead_id))`: `first` and `map` are outside the subset | Refused as written (`APP_NOT_LOWERED`); with the rewrite, same rows for all five sample people |
| 16 | entry-all | time_entry | finance, leadership, admin | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 17 | week-member | timesheet_week | member | `(row.person_id == user.key)` | Yes | owner on `person_id` | Unchanged (same rows for all five sample people) |
| 18 | week-lead | timesheet_week | lead | `or((row.person_id == user.key), row.i_lead)` | No, as written: `APP_NOT_LOWERED`. Lowers with a wider rule (see Counts), or if the week is stored on the entry | derived `i_lead` is `some(rows("time_entry", person and week match))`: a join on a derived value, not a relationship | Refused as written (`APP_NOT_LOWERED`); with the rewrite, same rows for all five sample people |
| 19 | week-all | timesheet_week | finance, leadership, admin | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 20 | decision-member | project_decision | member | `row.is_mine` | No, as written: `APP_NOT_LOWERED`. Yes after rewriting to a `related` path | derived `is_mine` reads `first(map(related(week), person_id))` | Refused as written (`APP_NOT_LOWERED`); with the rewrite, same rows for all five sample people |
| 21 | decision-lead | project_decision | lead | `or(row.is_mine, row.i_lead)` | No, as written: `APP_NOT_LOWERED`. Yes after rewriting to a `related` path | `is_mine` as above; `i_lead` lowers | Refused as written (`APP_NOT_LOWERED`); with the rewrite, same rows for all five sample people |
| 22 | decision-all | project_decision | finance, leadership, admin | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |
| 23 | request-member | change_request | member | `or(row.concerns_me, row.i_asked)` | No, as written: `APP_NOT_LOWERED`. Yes after rewriting to a `related` path | `concerns_me` reads `first(map(related(entry), person_id))`; `i_asked` is owner | Refused as written (`APP_NOT_LOWERED`); with the rewrite, same rows for all five sample people |
| 24 | request-lead | change_request | lead | `or(row.concerns_me, row.i_asked, row.i_lead)` | No, as written: `APP_NOT_LOWERED`. Yes after rewriting to a `related` path | `concerns_me` as above; `i_lead` reads `first(map(related(entry), lead_id))` and that derived value reads the project | Refused as written (`APP_NOT_LOWERED`); with the rewrite, same rows for all five sample people |
| 25 | request-all | change_request | finance, leadership | `(none)` | Yes | role only | Unchanged (same rows for all five sample people) |

**Counts.** 18 lower as written. 7 do not: `person-lead`, `entry-lead`, `decision-member`, `decision-lead`, `request-member`, `request-lead` (each lowers if the author rewrites the inlined formula as a `some(related(...), ...)` path, possibly two hops) and `week-lead`, which joins time entries to a week by person and a derived date. `week-lead` has two ways to lower. Dropping the week match lowers: a path from the week to its person to that person's time entries (and the project) with `lead_id == user.key`, using `related` only. It shows a lead all of a person's weeks when she leads any of that person's entries, not only the weeks that have entries on her projects, so it widens visibility and is the author's call. The other way is to store the week on the entry (a foreign key), which keeps the narrow rule. Handlers do not help either way.

A lowering that turned `first(map(related(r), f)) == user.key` into `some(related(r), f == user.key)` for a to-one relationship would remove 5 of the 7 refusals with no change to the document. That is a question for UMF (section 10).

## 6. Preconditions (69) and the handler path

CONTRACT-092 lowers a precondition to `assert` when it is in the subset. It also admits `sum` and `count` over `rows` filtered by equality, compared with a bound, once CONTRACT-912 has an aggregate `assert` (D-13, C4). Anything else is `APP_NOT_LOWERED`, and an action with such a precondition must be a handler action. The brief's "27 preconditions" is the 27 actions; 69 preconditions sit on them, and 27 of the 69 use `rows(`.

**Classes**

| Class | Meaning | Count |
| --- | --- | ---: |
| Lowers | In the subset as written | 10 |
| Lowers, on a stated reading | In the subset if `present` on an input, or a stored field of an entity parameter (`params.target.x`), counts as the subset's "field" or "input". The contract does not say | 16 |
| Refusal-coded constraint (D-3) | A condition that must see hidden rows (a unique code, email, month, week, assignment). It becomes a unique index or check with the same code and leaves the action. `lower(code)` and `lower(email)` need a case-insensitive unique form; I did not check that SD-035 has one | 6 |
| Handler now; aggregate assert (C4) later | `sum` or `count` over `rows` with equality filters, the forms D-13 names: `day-limit`, `undecided` (`undecided` also reads `params.target.id`, open on question 3) | 2 |
| Handler now; C4 only if the aggregate form is wider than D-13 states | `some(rows(...))` or `not(some(rows(...)))` (12 preconditions, including `active-project`: D-13 and CONTRACT-091 name `sum` and `count` only, so this is my assumption), and the same with an `or`, a `!=` filter or a function of an input as the bound (`month(params.day)`) | 13 |
| Handler, and still a handler after C4 | Reads derived values, uses `round` or `*`, `today()`, `start-of-week`, or text turned into a date | 22 |

Of the 27 preconditions that use `rows(`: 6 are constraints, 2 wait for C4 as D-13 states it, 13 wait for C4 only if its aggregate form is wider than D-13 states, and 6 stay handlers. None lowers today.

Eight of the 22 permanent handlers read only the inputs and the clock: `quarter-hours` (4 actions), `monday`, `not-future`, `format`, `past`. If `app.bind` could check them, `correct-entry` would stay a recipe action. That is a question for UMF (section 10).

"v1 against v2" compares the single precondition's yes or no on a seeded sweep over the sample data (5 people, the actions' roles, 120 calls per person and action, edge values included).

| # | Action / precondition | Code | Rule (as written) | Class | Why | v1 against v2 |
|---|---|---|---|---|---|---|
| 1 | log-time/own-time | OWN_TIME | `(params.person_id == user.key)` | Lowers |  | Same result on all 600 sampled calls |
| 2 | log-time/positive-hours | POSITIVE_HOURS | `and((params.hours > 0), (params.hours <= 24))` | Lowers |  | Same result on all 600 sampled calls |
| 3 | log-time/quarter-hours | QUARTER_HOURS | `(round((params.hours * 4)) == (params.hours * 4))` | Handler, and still a handler after C4 | `round` and `*` are outside the subset; a function of the input alone | Same result on all 600 sampled calls |
| 4 | log-time/on-project | ON_PROJECT | `or(some(rows("assignment"), and((row.person_id == user.key), (row.project_id == params.project_id))), some(ro…` | Handler now; C4 only if the aggregate form allows the stated shape | `or` of two `some(rows(...))` with equality filters | Same result on all 600 sampled calls |
| 5 | log-time/active-project | ACTIVE_PROJECT | `some(rows("project"), and((row.id == params.project_id), (row.status == "active")))` | Handler now; C4 only if the aggregate form allows the stated shape | `some(rows(project))` with equality filters; `some` is not one of D-13's forms (question 5); also a key lookup (option in section 6) | Same result on 545 of 600 sampled calls; **differs on 55** (D-3: the row it looks for is hidden from that person) |
| 6 | log-time/task-on-project | TASK_ON_PROJECT | `or(not(present(params.task_id)), some(rows("task"), and((row.id == params.task_id), (row.project_id == params…` | Handler now; C4 only if the aggregate form allows the stated shape | `or` with `present`; `some(rows(task))` | Same result on all 600 sampled calls |
| 7 | log-time/billable-allowed | BILLABLE_ALLOWED | `or(not(params.billable), some(rows("project"), and((row.id == params.project_id), row.billable)))` | Handler now; C4 only if the aggregate form allows the stated shape | `or` with `not`; `some(rows(project))` | Same result on 576 of 600 sampled calls; **differs on 24** (D-3: the row it looks for is hidden from that person) |
| 8 | log-time/day-limit | DAY_LIMIT | `((sum(rows("time_entry", and((row.person_id == user.key), (row.day == params.day), true)), "hours") + params.…` | Handler now; aggregate assert (C4) later | `sum(rows(time_entry))` plus the input, at most 24: the standing example of D-13 | Same result on all 600 sampled calls |
| 9 | log-time/week-open | WEEK_OPEN | `or((count(rows("timesheet_week", and((row.person_id == user.key), (row.week_start == start-of-week(params.day…` | Handler, and still a handler after C4 | filters on derived values (`week_person_id`, `week_start`, `effective`) and `start-of-week(params.day)`; `or` of two counts | Same result on all 600 sampled calls |
| 10 | log-time/month-open | MONTH_OPEN | `not(some(rows("month_lock"), (row.month == month(params.day))))` | Handler now; C4 only if the aggregate form allows the stated shape | filter value is `month(params.day)`, a function of an input | Same result on all 600 sampled calls |
| 11 | change-entry/own-time | OWN_TIME | `(params.target.person_id == user.key)` | Lowers, on a stated reading | `params.target.person_id`: a stored field of the entity row | Same result on all 600 sampled calls |
| 12 | change-entry/editable | EDITABLE | `params.target.editable` | Handler, and still a handler after C4 | `params.target.editable` is derived; it reads `approval` (project_decision rows) and `locked` (month_lock rows) | Same result on all 600 sampled calls |
| 13 | change-entry/positive-hours | POSITIVE_HOURS | `and((params.hours > 0), (params.hours <= 24))` | Lowers |  | Same result on all 600 sampled calls |
| 14 | change-entry/quarter-hours | QUARTER_HOURS | `(round((params.hours * 4)) == (params.hours * 4))` | Handler, and still a handler after C4 | as log-time | Same result on all 600 sampled calls |
| 15 | change-entry/billable-allowed | BILLABLE_ALLOWED | `or(not(params.billable), some(rows("project"), and((row.id == params.target.project_id), row.billable)))` | Handler now; C4 only if the aggregate form allows the stated shape | as log-time | Same result on all 600 sampled calls |
| 16 | change-entry/day-limit | DAY_LIMIT | `((sum(rows("time_entry", and((row.person_id == user.key), (row.day == params.target.day), (row.id != params.t…` | Handler now; C4 only if the aggregate form allows the stated shape | filter has `!=` (`row.id != params.target.id`), not only equality | Same result on all 600 sampled calls |
| 17 | remove-entry/own-time | OWN_TIME | `(params.target.person_id == user.key)` | Lowers, on a stated reading | as change-entry | Same result on all 600 sampled calls |
| 18 | remove-entry/editable | EDITABLE | `params.target.editable` | Handler, and still a handler after C4 | derived `editable` | Same result on all 600 sampled calls |
| 19 | remove-entry/no-requests | NO_REQUESTS | `(params.target.open_requests == 0)` | Handler, and still a handler after C4 | derived `open_requests` counts change requests by derived `state` | Same result on all 600 sampled calls |
| 20 | submit-week/own-week | OWN_WEEK | `(params.person_id == user.key)` | Lowers |  | Same result on all 600 sampled calls |
| 21 | submit-week/monday | MONDAY | `(start-of-week(params.week_start) == params.week_start)` | Handler, and still a handler after C4 | `start-of-week` of an input | Same result on all 600 sampled calls |
| 22 | submit-week/not-future | NOT_FUTURE | `(params.week_start <= today())` | Handler, and still a handler after C4 | `today()`: the clock is not in the subset | Same result on all 600 sampled calls |
| 23 | submit-week/not-yet | NOT_YET | `(count(rows("timesheet_week", and((row.person_id == user.key), (row.week_start == params.week_start)))) == 0)` | Refusal-coded constraint (D-3) | unique (person_id, week_start): hidden-row or uniqueness condition (D-3); an aggregate `assert` also fits | Same result on all 600 sampled calls |
| 24 | submit-week/has-time | HAS_TIME | `(count(rows("time_entry", and((row.person_id == user.key), (row.week == params.week_start)))) > 0)` | Handler, and still a handler after C4 | filter on derived `week` (`start-of-week(day)`) | Same result on all 600 sampled calls |
| 25 | resubmit-week/own-week | OWN_WEEK | `(params.target.person_id == user.key)` | Lowers, on a stated reading | as change-entry | Same result on all 600 sampled calls |
| 26 | resubmit-week/returned | RETURNED | `(params.target.status == "returned")` | Handler, and still a handler after C4 | derived `status` joins the week's entries' approvals | Same result on all 600 sampled calls |
| 27 | withdraw-week/own-week | OWN_WEEK | `(params.target.person_id == user.key)` | Lowers, on a stated reading | as change-entry | Same result on all 600 sampled calls |
| 28 | withdraw-week/undecided | UNDECIDED | `(count(rows("project_decision", (row.week_id == params.target.id))) == 0)` | Handler now; aggregate assert (C4) later | `count(rows(project_decision, week_id == target.id)) == 0`; reads `params.target.id` (open on question 3) | Same result on 580 of 600 sampled calls; **differs on 20** (D-3: the row it looks for is hidden from that person) |
| 29 | approve-project/pending | PENDING | `(count(rows("time_entry", and((row.week_id == params.week_id), (row.project_id == params.project_id), (row.ap…` | Handler, and still a handler after C4 | filter on derived `approval` | Same result on all 240 sampled calls |
| 30 | approve-project/not-own | NOT_OWN | `some(rows("timesheet_week"), and((row.id == params.week_id), (row.person_id != user.key)))` | Handler now; C4 only if the aggregate form allows the stated shape | filter has `!=` | Same result on all 240 sampled calls |
| 31 | approve-project/may-decide | MAY_DECIDE | `or(in("finance", user.roles), some(rows("project"), and((row.id == params.project_id), (row.lead_id == user.k…` | Handler now; C4 only if the aggregate form allows the stated shape | `or` of a role test and `some(rows(project))` | Same result on all 240 sampled calls |
| 32 | return-project/pending | PENDING | `(count(rows("time_entry", and((row.week_id == params.week_id), (row.project_id == params.project_id), (row.ap…` | Handler, and still a handler after C4 | as approve-project | Same result on all 240 sampled calls |
| 33 | return-project/not-own | NOT_OWN | `some(rows("timesheet_week"), and((row.id == params.week_id), (row.person_id != user.key)))` | Handler now; C4 only if the aggregate form allows the stated shape | as approve-project | Same result on all 240 sampled calls |
| 34 | return-project/may-decide | MAY_DECIDE | `or(in("finance", user.roles), some(rows("project"), and((row.id == params.project_id), (row.lead_id == user.k…` | Handler now; C4 only if the aggregate form allows the stated shape | as approve-project | Same result on all 240 sampled calls |
| 35 | return-project/has-reason | HAS_REASON | `present(params.reason)` | Lowers, on a stated reading | `present` on an input | Same result on all 240 sampled calls |
| 36 | request-change/known | KNOWN | `(params.requested_by_id == user.key)` | Lowers |  | Same result on all 360 sampled calls |
| 37 | request-change/has-reason | HAS_REASON | `present(params.reason)` | Lowers, on a stated reading | `present` on an input | Same result on all 360 sampled calls |
| 38 | request-change/proposes | PROPOSES | `or(present(params.proposed_hours), present(params.proposed_note))` | Lowers, on a stated reading | `or` of two `present` on inputs | Same result on all 360 sampled calls |
| 39 | request-change/quarter-hours | QUARTER_HOURS | `or(not(present(params.proposed_hours)), and((params.proposed_hours >= 0), (round((params.proposed_hours * 4))…` | Handler, and still a handler after C4 | `round`, `*` | Same result on all 360 sampled calls |
| 40 | request-change/one-open | ONE_OPEN | `not(some(rows("change_request"), and((row.entry_id == params.entry_id), (row.state == "Open"))))` | Handler, and still a handler after C4 | filter on derived `state` | Same result on all 360 sampled calls |
| 41 | withdraw-request/mine | MINE | `params.target.i_asked` | Lowers, on a stated reading | derived `i_asked` is `requested_by_id == user.key`, a stored field, after inlining | Same result on all 360 sampled calls |
| 42 | withdraw-request/open | OPEN | `(params.target.state == "Open")` | Handler, and still a handler after C4 | derived `state` reads `applied`, which reads the entry | Same result on all 360 sampled calls |
| 43 | decline-request/open | OPEN | `(params.target.state == "Open")` | Handler, and still a handler after C4 | derived `state` | Same result on all 480 sampled calls |
| 44 | decline-request/may-decline | MAY_DECLINE | `or(params.target.concerns_me, in("finance", user.roles))` | Handler, and still a handler after C4 | derived `concerns_me` reads `first(map(related(entry), person_id))` | Same result on all 480 sampled calls |
| 45 | decline-request/has-response | HAS_RESPONSE | `present(params.response)` | Lowers, on a stated reading | `present` on an input | Same result on all 480 sampled calls |
| 46 | correct-entry/positive-hours | POSITIVE_HOURS | `and((params.hours > 0), (params.hours <= 24))` | Lowers |  | Same result on all 120 sampled calls |
| 47 | correct-entry/quarter-hours | QUARTER_HOURS | `(round((params.hours * 4)) == (params.hours * 4))` | Handler, and still a handler after C4 | `round`, `*` | Same result on all 120 sampled calls |
| 48 | correct-entry/has-reason | HAS_REASON | `present(params.correction_reason)` | Lowers, on a stated reading | `present` on an input | Same result on all 120 sampled calls |
| 49 | lock-month/format | FORMAT | `(month(cat(params.month, "-01")) == params.month)` | Handler, and still a handler after C4 | `month(cat(params.month, "-01"))`: text turned into a date; no exact form | Same result on 87 of 120 sampled calls; **error `EXPR_TYPE` on 33** (C-13) |
| 50 | lock-month/past | PAST | `(params.month < month(today()))` | Handler, and still a handler after C4 | `month(today())` | Same result on all 120 sampled calls |
| 51 | lock-month/not-locked | NOT_LOCKED | `not(some(rows("month_lock"), (row.month == params.month)))` | Refusal-coded constraint (D-3) | unique `month_lock.month`; an aggregate `assert` also fits | Same result on all 120 sampled calls |
| 52 | lock-month/all-approved | ALL_APPROVED | `all(rows("time_entry", (row.month == params.month)), (row.approval == "approved"))` | Handler, and still a handler after C4 | `all(rows(time_entry), approval == ...)` over derived `approval` | Same result on all 120 sampled calls |
| 53 | add-client/unique | UNIQUE | `not(some(rows("client"), (lower(row.code) == lower(params.code))))` | Refusal-coded constraint (D-3) | unique `lower(code)`: hidden-row uniqueness (D-3); needs a case-insensitive unique constraint | Same result on all 120 sampled calls |
| 54 | add-project/unique | UNIQUE | `not(some(rows("project"), (lower(row.code) == lower(params.code))))` | Refusal-coded constraint (D-3) | unique `lower(code)` | Same result on all 120 sampled calls |
| 55 | add-project/client-or-internal | CLIENT_OR_INTERNAL | `or(present(params.client_id), params.internal)` | Lowers, on a stated reading | `or` of `present` and a boolean input | Same result on all 120 sampled calls |
| 56 | add-project/dates | DATES | `or(not(present(params.ends_on)), not(present(params.starts_on)), (params.ends_on >= params.starts_on))` | Lowers, on a stated reading | comparison of two date inputs under `present` guards | Same result on all 120 sampled calls |
| 57 | add-task/may-add | MAY_ADD | `or(in("finance", user.roles), some(rows("project"), and((row.id == params.project_id), (row.lead_id == user.k…` | Handler now; C4 only if the aggregate form allows the stated shape | `or` of a role test and `some(rows(project))` | Same result on all 240 sampled calls |
| 58 | assign-person/may-assign | MAY_ASSIGN | `or(in("finance", user.roles), some(rows("project"), and((row.id == params.project_id), (row.lead_id == user.k…` | Handler now; C4 only if the aggregate form allows the stated shape | as add-task | Same result on all 240 sampled calls |
| 59 | assign-person/not-yet | NOT_YET | `not(some(rows("assignment"), and((row.person_id == params.person_id), (row.project_id == params.project_id))))` | Refusal-coded constraint (D-3) | unique (person_id, project_id) | Same result on all 240 sampled calls |
| 60 | unassign-person/may-unassign | MAY_UNASSIGN | `or(in("finance", user.roles), params.target.i_lead)` | Handler, and still a handler after C4 | `params.target.i_lead` is derived from `related(project)`; the contract does not say how a relationship of the entity row lowers (open on question 3) | Same result on all 240 sampled calls |
| 61 | add-rate/positive | POSITIVE | `(params.amount > 0)` | Lowers |  | Same result on all 240 sampled calls |
| 62 | add-rate/bill-on-project | BILL_ON_PROJECT | `or((params.kind == "cost"), present(params.project_id))` | Lowers, on a stated reading | `or` of a comparison and `present` | Same result on all 240 sampled calls |
| 63 | add-rate/cost-for-person | COST_FOR_PERSON | `or((params.kind == "bill"), and(present(params.person_id), not(present(params.project_id))))` | Lowers, on a stated reading | `present` and `not` on inputs | Same result on all 240 sampled calls |
| 64 | add-budget/positive | POSITIVE | `(params.amount > 0)` | Lowers |  | Same result on all 120 sampled calls |
| 65 | change-budget/positive | POSITIVE | `(params.amount > 0)` | Lowers |  | Same result on all 120 sampled calls |
| 66 | add-person/unique | UNIQUE | `not(some(rows("person"), (lower(row.email) == lower(params.email))))` | Refusal-coded constraint (D-3) | unique `lower(email)` | Same result on all 120 sampled calls |
| 67 | add-person/target | TARGET | `and((params.target_hours >= 0), (params.target_hours <= 80))` | Lowers |  | Same result on all 120 sampled calls |
| 68 | deactivate-person/active | ACTIVE | `params.target.active` | Lowers, on a stated reading | `params.target.active`: a stored boolean of the entity row | Same result on all 120 sampled calls |
| 69 | reactivate-person/inactive | INACTIVE | `not(params.target.active)` | Lowers, on a stated reading | `not` of a stored boolean of the entity row | Same result on all 120 sampled calls |

### The handler actions the app needs

An action is a handler action when any of its preconditions is not lowered; the handler then does everything the recipe did. 16 of 27 actions. The reads are the records its non-lowered preconditions look at, directly or through derived values (counted by hand from the formulas). The write frame is the recipe's own effect.

| Action | Preconditions that force it | Read sets to declare | Write frame | After C4 |
| --- | --- | --- | --- | --- |
| log-time | quarter-hours, week-open (handler); on-project, task-on-project, billable-allowed, month-open (C4*); day-limit (C4); active-project (C4*) | assignment, project, task, time_entry, timesheet_week, project_decision, month_lock (7) | creates `time_entry` | handler |
| change-entry | editable, quarter-hours; billable-allowed, day-limit (C4*) | time_entry, timesheet_week, project_decision, month_lock, project (5) | sets `time_entry` | handler |
| remove-entry | editable, no-requests | time_entry, timesheet_week, project_decision, month_lock, change_request (5) | deletes `time_entry` | handler |
| submit-week | monday, not-future, has-time | time_entry (1) | creates `timesheet_week` | handler |
| resubmit-week | returned | timesheet_week, time_entry, project_decision (3) | sets `timesheet_week` | handler |
| approve-project | pending; not-own, may-decide (C4*) | time_entry, timesheet_week, project_decision, project (4) | creates `project_decision` | handler |
| return-project | the same | the same (4) | creates `project_decision` | handler |
| request-change | quarter-hours, one-open | change_request, time_entry (2) | creates `change_request` | handler |
| withdraw-request | open | change_request, time_entry (2) | sets `change_request` | handler |
| decline-request | open, may-decline | change_request, time_entry (2) | sets `change_request` | handler |
| correct-entry | quarter-hours | none | sets `time_entry` | handler (recipe if `bind` checks quarter hours) |
| lock-month | format, past, all-approved | time_entry, timesheet_week, project_decision (3) | creates `month_lock` | handler |
| unassign-person | may-unassign | assignment, project (2) | deletes `assignment` | handler |
| withdraw-week | undecided (C4) | project_decision (1) | deletes `timesheet_week` | recipe |
| add-task | may-add (C4*) | project (1) | creates `task` | recipe now if `project` is an entity parameter (option, section 6); else after C4 only if it accepts `some` and `or` |
| assign-person | may-assign (C4*) | project (1) | creates `assignment` | recipe now if `project` is an entity parameter (option, section 6); else after C4 only if it accepts `some` and `or` |

`C4*` is the "only if the aggregate form is wider than D-13 states" class. 43 read sets in all, at most 7 for one action (the limit is 16). Two things I could not settle from the contracts: whether a read set can be narrowed by the action's inputs (the `day-limit` check needs one person's entries for one day, and the `time_entry` read set for a lead or finance person is every entry they may read, against the 10,000-row bound that gives `HANDLER_READ_INCOMPLETE`), and whether a relationship of the entity parameter (`unassign-person`) lowers.

The 11 actions that stay recipes are `add-client`, `change-client`, `add-project`, `change-project`, `add-rate`, `add-budget`, `change-budget`, `add-person`, `change-person`, `deactivate-person` and `reactivate-person`. Three of them (`add-client`, `add-project`, `add-person`) need a unique constraint written first.

### What would shrink the handler path

16 actions need a handler today. Each row below is one option on its own, against that baseline of 16. The cumulative line follows the table. A row counts an action as moved only if every precondition that holds it as a handler lowers under that option.

| Option | Who decides | Actions moved back to recipes | Handlers left (this option alone) |
| --- | --- | --- | ---: |
| C4 as D-13 states it (`sum` and `count` over `rows`, equality filters, compared with a bound) | UMF, CONTRACT-912 | `withdraw-week` (1) | 15 |
| Make the looked-up record an entity parameter instead of a `some(rows(...), id == params.x and ...)` test. 10 preconditions are such key lookups: `active-project`, `billable-allowed` (2), `may-decide` (2), `may-add`, `may-assign`, `not-own` (2, on the week) and `task-on-project`. Each becomes `params.project.x`, `params.week.x` or `params.task.x`, which lowers on the entity-field reading (question 3). `may-add` and `may-assign` also test `in("finance", user.roles)`, so `add-task` and `assign-person` need question 4 to resolve as well | The studio, in the document, and UMF for questions 3 and 4 | `add-task`, `assign-person` (2). The other actions that look up a project or week (`log-time`, `change-entry`, `approve-project`, `return-project`) keep a derived-value or arithmetic precondition | 14 |
| C4 accepts `some(rows(...))` and `not(some(rows(...)))` (my assumption, question 5) | UMF | None: the two actions it would help also use an `or` | 16 |
| C4 accepts an `or` of a role test and an aggregate, together with `some` | UMF | `add-task`, `assign-person` (2). `!=` filters and the `month(params.day)` bound move no further action, because each sits in an action that also has a derived-value precondition | 14 |
| `app.bind` or a field facet checks conditions on the inputs alone (question 7) | UMF | `correct-entry` (1). Every other action with a quarter-hours, `monday`, `not-future`, `format` or `past` precondition also has a derived-value one | 15 |
| A relationship of an entity parameter lowers (question 3), and `in("finance", user.roles)` lowers (question 4) | UMF | `unassign-person` (1) | 15 |
| State stored by actions (below) | The studio, in the document, and UMF for questions 3 and 4 | `withdraw-request`, `decline-request` (2); also `remove-entry` if C4 is as D-13 states it (3) | 14 (13 with C4) |

**All options except stored state, together:** `withdraw-week`, `add-task`, `assign-person`, `correct-entry` and `unassign-person` return to recipes, and **11** actions stay handlers: `log-time`, `change-entry`, `remove-entry`, `submit-week`, `resubmit-week`, `approve-project`, `return-project`, `request-change`, `withdraw-request`, `decline-request` and `lock-month`.

**What holds those 11.** Each holds a precondition that reads a cross-row derived value: the effective decision (`effective`, which compares `decided_at` with the week's `submitted_at`), `applied` and the request `state` it feeds, the entry's `approval`, `week_id`, the week's `status` and `open_requests`. Others are `start-of-week` bounds, `all(...)` over rows, and an `or` of two counts (`week-open`). I found no widening of the contracts that lowers them, and lowering the derived values to SQL would not by itself do it. CONTRACT-092 never stores a derived value ("Derived values are never stored"), so a derived value read inside an `assert` would have to be inlined as its own query. That would also need C4 over derived columns, date functions in `where`, `all` or a count of non-approved rows, and text aggregates. The only way I found to move them is to change the schema so the preconditions read stored fields, which is the last option.

The entity-parameter option changes the action's inputs and the order of refusals (question 8), so it is an authoring choice, not a lowering result.

#### Option: state stored by actions

The app's actions would write workflow state as plain fields when it changes, so a precondition reads a field of its own row. Derived values stay for display. This is a design change to the app, not a contract change, and I did not build it. Everything below is read from the formulas and CONTRACT-092.

**Fields and who writes them**

| Stored field | Replaces | Written by | Write shape |
| --- | --- | --- | --- |
| `time_entry.week` (start of the entry's week), `time_entry.month` | derived `week`, `month` | `log-time` (computes them from `day`) | one insert; `log-time` is already a handler, and a recipe value can only be a parameter or a literal, so it must compute them |
| `time_entry.week_id` | derived `week_id` | `submit-week` (every entry of the week), `log-time` (an entry logged into a returned week), `withdraw-week` (cleared) | many rows; selector `set` |
| `time_entry.approval` | derived `approval` | `log-time` (`draft`, or `returned`), `submit-week` (`submitted`), `approve-project` and `return-project` (`approved`, `returned`, for one week and project), `resubmit-week` (`returned` back to `submitted`), `withdraw-week` (`draft`) | many rows; selector `set` |
| `time_entry.locked` | derived `locked` | `lock-month` (every entry of the month) | many rows; selector `set` |
| `project_decision.effective` | derived `effective` | `approve-project` and `return-project` (insert, `true`); `resubmit-week` (`false` on the week's returned decisions) | one insert; many rows on resubmit |
| `timesheet_week.status` | derived `status` | `submit-week`, `approve-project`, `return-project`, `resubmit-week` | one exact-key `set`, but `approve-project` and `return-project` would compute it from every entry's approval |
| `change_request.state` | derived `state` | `request-change` (insert, `Open`), `withdraw-request`, `decline-request` (exact-key `set`) | one row |
| `change_request.entry_person_id` | derived `entry_person_id` | `request-change` (copied from the entry; reading the entry makes it a handler) | one insert |

**Are the writes recipe effects?** CONTRACT-092 lowers recipe `create`, `set` and `delete` to exact-key effects and `insert/1`. Selector `set` and `delete` with `where` and `limit` appear only in a handler action's write frame (D-15, CONTRACT-912, and C5, which SD-038 does not size). So every write marked "many rows" makes its action a handler itself, whatever its preconditions. Only the single-row writes (the `change_request` ones, and the `project_decision` insert) are recipe effects.

**Per action, of the 11**

| Action | Precondition now | With stored state | Lowers? | Still a handler because |
| --- | --- | --- | --- | --- |
| `log-time` | `week-open` (derived decisions, `start-of-week(params.day)`, an `or` of two counts); `quarter-hours` | `week-open` reads `week_start` and `effective` as fields, but its filter value is a function of an input and it is an `or` of two counts | Not under the subset or C4 as stated; with C4 widened (`or`, function bound) and question 7, yes | It computes `week`, `month`, `week_id` and `approval` for the new row from the week row, so it reads and decides in code |
| `change-entry` | `editable`, `quarter-hours`, `billable-allowed`, `day-limit` | `editable` becomes `params.target.approval in [draft, returned]` and `not(params.target.locked)` | With question 3, question 7, and C4 widened for `billable-allowed` (`or`, `some`) and `day-limit` (`!=`): yes. Not under the subset or C4 as stated | Nothing else: it writes one entry |
| `remove-entry` | `editable`, `no-requests` | `editable` as above; `no-requests` becomes `count(rows(change_request, entry_id == target.id and state == "Open")) == 0` | With question 3 and C4 as D-13 states: yes. Under the subset alone: no | Nothing else: it deletes one entry |
| `submit-week` | `monday`, `not-future`, `has-time` | `has-time` becomes a count over stored `week` with an equality filter | `has-time`: with C4 as stated. `monday` and `not-future`: question 7 | It writes `week_id` and `approval` on every entry of the week: a handler |
| `resubmit-week` | `returned` | `returned` becomes `params.target.status == "returned"`, or a count of effective returned decisions | Yes, with question 3 or C4 | It flips `approval` on the week's returned entries and `effective` on its returned decisions: a handler |
| `approve-project`, `return-project` | `pending` | `pending` becomes a count over stored `week_id`, `project_id`, `approval == "submitted"`; `not-own`, `may-decide` as before | `pending`: with C4 as stated. The other two: C4 widened, or the entity-parameter option | They set `approval` for the week's project entries and recompute the week's `status`: a handler |
| `request-change` | `quarter-hours`, `one-open` | `one-open` becomes `not(some(rows(change_request, entry_id == param and state == "Open")))`, or a partial unique constraint on `entry_id` where `state` is `Open` (SD-035 not read) | With C4 accepting `some` and question 7: yes. Under the subset alone: no | It copies `entry_person_id` from the entry, which is a handler step; if `decline-request` reaches the entry through question 3 instead, no |
| `withdraw-request` | `open` | `params.target.state == "Open"` | Yes under the subset, on the entity-field reading (question 3) | Nothing |
| `decline-request` | `open`, `may-decline` | `open` as above; `may-decline` becomes `params.target.entry_person_id == user.key` or `in("finance", user.roles)` | Yes under the subset, with questions 3 and 4 | Nothing, given `request-change` stores `entry_person_id` |
| `lock-month` | `format`, `past`, `all-approved` | `all-approved` becomes `count(rows(time_entry, month == param and approval != "approved")) == 0` | `format`, `past`: question 7 (the clock reaches `app.bind`). `all-approved`: C4 with a `!=` filter | It sets `locked` on every entry of the month: a handler. If `locked` stays derived and the month-lock test is `not(some(rows(month_lock, ...)))` instead, it is a recipe |

**Resulting count.**
- This option alone, on today's subset: `withdraw-request` and `decline-request` lower, so 14 handlers. With C4 as D-13 states it, `remove-entry` too: 13.
- `withdraw-week` was the one recipe in the baseline that stored state turns back into a handler: it would have to reset `week_id` and `approval` on the week's entries. In the cumulative line it is counted as a handler again.
- Together with every other option, and with C4 widened to accept `some`, `or`, `!=` and function-of-input bounds, question 3 for relationships and question 7: `remove-entry`, `withdraw-request`, `decline-request`, `change-entry` and `request-change` move back, `withdraw-week` moves in. **7 handlers stay**: `log-time`, `submit-week`, `resubmit-week`, `approve-project`, `return-project`, `lock-month` and `withdraw-week`. Each writes many rows or computes the new state from other rows. Leaving `locked` derived makes `lock-month` a recipe: 6.

**Meaning that changes**
- *A decision made before a resubmission.* Derived `effective` compares `decided_at` with the week's current `submitted_at` on every read: a returned decision stops counting when the week is submitted again, and an approved one always counts. A stored `effective` is set `true` on insert and flipped to `false` by `resubmit-week`. They agree when the actions run in order. They differ for a return and a resubmission in the same second (the derived rule uses a strict `>`; the stored flag follows the order the actions ran), for decisions or submissions written outside the actions (sample data, an import, an administrator's correction), and for any later change to `submitted_at`.
- *A request that has been applied.* `Applied` today follows the entry: it appears as soon as the entry's hours and note match the proposal, however the entry was changed. A stored `state` changes only when an action writes it. Either a request stays `Open` after the entry matches (a visible change), or `change-entry` and `correct-entry` must also close the matching request, which is a selector `set` with a condition on the proposal: both would become handlers, and `correct-entry` would give up the move counted for question 7.
- *Two sources of truth.* Derived values stay for display, so a screen can show a derived `approval` while the stored one decides. They agree only if every write goes through the actions.
- *Existing rows.* Stored fields on rows already there must be filled from other rows. A release data step cannot do that (D-17 refuses a step that reads other rows, `APP_DATASTEP_NOT_SET_BASED`), so it needs the host's own migration or a handler. The samples would be rewritten.
- *Hidden rows.* A stored `approval` is read from the entry itself, so these preconditions no longer depend on which entries or decisions the person may read (D-3).

## 7. Checks (7 checks, 54 steps)

| Check | Steps | Result under v2 |
| --- | ---: | --- |
| who-sees-what | 8 asserts | All hold. |
| billable-value | 3 asserts | All hold. |
| logging-rules | 6 actions | Same codes. All six are `log-time`, a handler action. |
| decisions-per-project | 10 actions, 5 asserts | **Changes.** Steps 11, 12, 14 and 15 bind `week_id` with `row.week_start == "2026-11-23"`: `EXPR_TYPE` on the strict reading of C-3 (fix: `date("2026-11-23")`). Step 11 then gets `PENDING` where it expects `MAY_DECIDE` (D-3); moving `may-decide` first in `approve-project` restores it. The 5 asserts hold. |
| return-reopens-one-project | 3 actions, 6 asserts | Same. |
| change-requests | 4 actions, 4 asserts | Same. |
| month-close | 5 actions | **Changes.** Step 3 (`month = "Nov"`) expects `FORMAT` and gets an `EXPR_TYPE` error (C-13). The rule needs rewriting, or the handler returns `FORMAT`. |

The 26 asserts all hold under v2, as the person who asks. All 28 action steps call a handler action; today `app.preview` runs none of them (CONTRACT-092, "Handler actions"), so the studio's checks panel can run only the 26 asserts until D2 and D3 of SD-038 (a caller-supplied handler answer, and `app.run_case`) exist.

## 8. What a person would see change

Finance, leadership and administrator (Jordan, Casey) see no change: their access rules give them every row. The changes are for members and leads, and every one is D-2 unless marked.

| Screen | Roles | What changes |
| --- | --- | --- |
| Week (By project) | all | The Lead column shows `—` where the lead is a person the viewer may not read. Team members see only themselves, so Alex and Sam see `—` for every project (v1: `Priya Shah`, `Casey Morgan`). Priya sees `—` for the two projects Casey leads. |
| Week (header), as the lead | lead | A lead who opens a member's week counts only entries she may read. Priya on Alex's week of 9 Nov: 30 hours (v1: 37.5); Alex's week of 16 Nov: 30 (37.5); Sam's week of 16 Nov: 37.5 (45.5). Alex's week of 16 Nov reads `submitted` where v1 said `partly`, because the approved Internal admin entries are hidden from her. |
| To approve | lead, finance | The same hours, billable hours and status, and `Last week` for Alex: `submitted` (v1: `partly`). The "To approve" count in the navigation does not change on the samples. |
| Change requests | all | `Requested by` is empty when the requester is not readable by the viewer: request `c1` was made by Jordan Kim; Alex and Priya see a blank. |
| Clients and projects, Budgets, Reports | lead, finance, leadership | For a lead, a project's hours count only the entries she may read: Internal admin shows 0 hours for Priya (v1: 97.5) and Time off 0 (8). Finance and leadership see the same numbers as before. |
| (no screen) | member | These derived values change for a member but no screen a member can open shows them: project hours used, value used, budget hours and money, budget state and share, bill rate and amount, task project name. Alex's entry `e1` has `amount` 0 (v1: 1,140) and bill rate 0 (190); Sam's `e15` has 0 (1,687.50). If a member screen ever shows them, they read as no budget and no billing. |
| Everyone | all | D-7: hours with 3 decimals are refused as `INVALID` on `hours`. `lock-month` shows an error for a month that is not a date. |

By person (derived values that differ on the samples): Alex 65, Sam 50, Priya 24, Jordan 0, Casey 0. The `umf.ux` rules (186) were not run; the numbers above are the derived values they read.

## 9. What the migration to 0.2.0 must change in this document

1. Raise the version of all 388 rules from `"1"` to `"2"` (85 derived values, 16 access `when` rules, 69 preconditions, 26 check asserts, 6 check binds, 186 in `umf.ux`) and `umf.app` to 0.2.0.
2. Replace the 4 text-literal date comparisons with `date("2026-11-23")` (or the contract's ruling, section 10).
3. Rewrite 6 access rules as `related` paths, and choose the `week-lead` option (widen the rule, or store the week; section 5).
4. Write 6 constraints with their codes and remove the 6 preconditions.
5. Bind 16 actions to handlers (13 permanent), with declared reads and write frames (section 6). `EDITABLE` stays a handler check even if an entry stores its week (D-15).
6. Rewrite or re-expect 2 check steps (section 7).
7. Add access rules to `client`, `task` and `month_lock` if SD-038's reading of D-1 stands.
8. Keep `umf.ux`'s 186 rules on `expr/2`; they read the studio's own roots (`record`, `week`, `cell`, `input`).

## 10. Questions for UMF or the owner

1. **D-1.** SD-038 section 8 says a record with no rules is visible to nobody. CONTRACT-092 "Access" says `allow` for the person audience and nothing without an identity. Which is it? It decides what 3 records show (section 3).
2. **Text against a date.** Is `row.week_start == "2026-11-23"` a type error (CONTRACT-091 C-3, "different types") or does a text literal read as a date next to a date field? It decides 4 check binds, and any author who types a date as text.
3. **Entity parameters in preconditions.** The contract says an entity parameter becomes a key input, and does not say how `params.target.person_id` or `params.target.i_lead` lowers. 18 preconditions read them. `may-unassign` (a relationship of the entity row, through a derived value) and `undecided` (`params.target.id` as the equality value) are open on this question too; the 16 counted as lowering on a stated reading include the entity-field ones.
4. **`in` over `user.roles` and `present` on an input.** The subset lists `in` with a list of literals and `present` on a field. 6 preconditions use `in("finance", user.roles)`; 11 use `present(params.x)`. `add-task` and `assign-person` need this to resolve even under the entity-parameter option.
5. **Aggregate form.** Will CONTRACT-912's aggregate `assert` accept an `or`, a `!=` filter, or a bound that is a function of an input? It decides 13 preconditions and 2 actions.
   - Sub-item: will it accept `some(rows(...))` and `not(some(rows(...)))`? D-13 and CONTRACT-091 name `sum` and `count` over `rows` with equality filters only. I put 12 preconditions in the C4 class on the assumption that `some` counts as a `count` above zero, `active-project` among them.
6. **A lowering that folds `first(map(related(r), f)) == x`** into `some(related(r), f == x)` for to-one relationships would remove 5 access refusals.
7. **Checks on inputs alone.** 8 preconditions read only inputs and the clock. Can `app.bind` or a field facet carry them?
8. **Order of refusals.** A recipe's `NOT_FOUND` comes from the exact-key effect, after the asserts, so an entity the person cannot read could now report a precondition code before `NOT_FOUND`. I derived this from the contract text and did not test it.
9. **Read sets for handlers.** Can a read set be narrowed by the action's inputs?
10. **Case-insensitive uniqueness** (`lower(code)`, `lower(email)`) as a refusal-coded constraint.

## 11. Not verified

- No `umf-app` ran. The v2 values are my reading of CONTRACT-091 and 092, in a scratch evaluator. Where the contracts are silent (section 10) I took the strict reading and said so.
- No lowering ran. The classes in sections 5 and 6 are from the contract tables.
- The sweep for section 6 uses the sample data and a seeded grid of 26,160 evaluations. It shows no difference where it finds none; it does not prove there is none. A check step that depends on earlier writes can differ where the sweep, which starts from the samples, does not (step 11 is one).
- Visibility used my evaluator over every row. How a row policy treats a related table that has its own rules (SD-035) was not read.
- `umf.ux` rules, history regions, undo and the design check were not evaluated.
- `apps/studio/test/engine.test.ts` was not run (it needs PostgreSQL). Only the two small expression test files named in section 1 ran.
