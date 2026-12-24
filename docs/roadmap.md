# Roadmap

What UX Builder Studio aims to do over the next three months, in what order,
and what each step waits on. It covers what the team has committed to and the
options worth considering. Where a section links a design or a Batten draft, that
is where the detail lives.

## What we're aiming for

- **The App Expert works as a product team.** Someone describes what they want,
  in a chat or a set of documents. The App Expert works out everything asked for
  and says plainly what it can build, what only partly, and what not yet. It
  builds as much as it can at once, then keeps changing the app with that person.
- **An app is its definition.** Every app is a checked UMF definition with no
  code of its own. When an app needs something the studio can't express, the
  studio gains the capability and every app can use it.
- **Every backend need goes through Batten.** The studio's own server code
  covers only a gap Batten doesn't fill yet. Each gap has a draft pull request to
  Batten, and that server code is deleted once Batten covers it.
- **Apps run on the organisation's platform, as each person.** Databricks is the
  runtime. Sign-in, catalog, database, secrets and model are the workspace's, and
  every read, change and model call is made as the person using the app.
- **Real apps, used for real.** The Time Tracker replaces Everhour for the team.
  It is the first app that has to work end to end, from the first conversation to
  people entering their time every week.

## Where the studio is today

These all work, locally and on the deployed studio (`uxstudio-dev` in the dev
workspace):

- **Building:**
  - the App Expert builds and changes apps by conversation, and asks before it
    builds;
  - it lists what was asked for and whether each item can be built;
  - it refuses too many files at once and says why;
  - its settings let each person choose how it works and let admins add models.
- **Apps can have:**
  - records, roles, access rules, actions and checks;
  - screens with tabs, filters people choose, lists to type into, rows opened
    beside a list, history, charts, schedules and a week grid;
  - imports from CSV, .ics and JSON files;
  - AI steps that fill in fields;
  - connections to other services, including ready-made ones for GitHub, GitLab,
    Jira, Linear and Google Calendar, and people connecting their own accounts;
  - undo.
- **Running:** releases with alpha, beta and GA channels on live data;
  notices; usage; archive, restore and purge; the app's backlog; a requirements
  document made from the app.
- **The studio's own records on Batten:** the organisation's admins and teams,
  app sharing, notices, schedule pauses, release channels and gaps. They run on a
  Batten host inside the studio's Databricks App.

## Themes

Each item is marked **Committed** (the team has asked for it, or it blocks
something that has been asked for) or **Potential** (worth doing, not yet
decided). The horizon is when it would start, counted from now: weeks 1–4,
weeks 5–8 or weeks 9–12.

### 1. A deployed studio people can rely on

The deployed studio is where the team, and soon the Time Tracker's people,
meet the product. Today it can lose its app list on a deploy, and it doesn't
record its failures.

| Item | Status | Horizon | Waits on |
|---|---|---|---|
| **Deploys keep the records store.** A build that changes the studio's engine can't start on the existing store, so the app list, sharing and model settings start over. Re-admitting a build whose tables are unchanged fixes this | Committed | 1–4 | Batten [#157](https://github.com/DocumentDrivenDX/batten/pull/157) (SD-024), designed. Its build, as a draft like [#168](https://github.com/DocumentDrivenDX/batten/pull/168) |
| **Failures are recorded.** Log model and server failures with the person and turn, and capture errors in the browser (risk RISK-003) | Committed | 1–4 | — |
| **The app being stopped is noticed.** A check on the deployed studio that alerts when it is down, and says who stopped it | Potential | 1–4 | — |
| **Deploy from CI.** A deploy service principal, so main deploys itself after its checks pass | Committed | 1–4 | A workspace admin to create the principal |
| **Everyone who should be let in is.** Admit people by group, not from a list made at deploy time. Today only the person deploying is admitted, because only workspace admins can list its people | Committed | 5–8 | A decision between Entra and Databricks groups; Batten [#155](https://github.com/DocumentDrivenDX/batten/pull/155) (SD-022) |
| **Platform resources declared in the repo** (risk RISK-002), so drift shows up in review, not at deploy time | Potential | 9–12 | — |
| **Tidy up:** remove the unused Lakebase project `uxstudio-dev` (PostgreSQL 17) and the old records store that was set aside, once nothing needs them | Potential | 1–4 | — |

### 2. The App Expert as a product team

A teammate's test showed what happens when the App Expert gets a full product
document set (52 discovery and framing documents): files past the fifth were
refused without a clear message, and the message never went. That is fixed:
it now refuses with the reason, every plan says what can and can't be
built, and a folder of documents now goes as one document set. The rest of
this theme is about doing well with big inputs.

| Item | Status | Horizon | Waits on |
|---|---|---|---|
| **A document set as one thing.** Accept a folder or zip of product documents (HELIX or similar). The App Expert reads the index first (vision, requirements, feature list) and opens the rest as it needs them, within the per-turn text budget rather than the five-file limit. Built: "Attach a folder", a .zip, or the offer on a refusal; up to 200 documents and 600,000 characters | Committed | 1–4 | — |
| **Large requests in priority order.** The App Expert still builds as much as it can at once, but highest priority first (P0 before P1), so a long build that stops early leaves the most important parts working. The fit list carries over between turns, so nothing asked for is dropped | Potential | 1–4 | — |
| **A message that can't go keeps its text in the chat box itself**, not only in the studio's workaround (ux-builder patch 11) | Potential | 1–4 | — |
| **The gap list drives the studio's work.** The App Expert records each "can't build yet" as a studio gap. Review them every few weeks and feed the most-requested into theme 4 | Committed | ongoing | — |
| **A second real app.** Rebuild the product from that test (a market-intelligence tool) with the App Expert, as the Time Tracker was built. Expected gaps: reading text from screenshots, a network or graph view, web search (needs a search service connection) | Potential | 5–8 | The document-set item above |
| **The App Expert tested with the real model in CI**, not only in scripted runs. A nightly run of the full browser test | Potential | 5–8 | A model key for CI |

### 3. The Time Tracker in real use

The Time Tracker is built and checked. What's left is getting it to the team.

| Item | Status | Horizon | Waits on |
|---|---|---|---|
| **Bring in Everhour's history** from its CSV export, through the app's file import (Everhour is import only; nothing is sent back) | Committed | 1–4 | An export from Everhour |
| **Set up the connections' secrets** (GitHub and the others it reads activity from) on the deployed studio | Committed | 1–4 | Registering the GitHub App; the secrets |
| **Add the team** and give them roles | Committed | 1–4 | Theme 1's admission by group, or a list for now |
| **Publish it to its first environment** (below), taking over its live data | Committed | 5–8 | Theme 5 |
| **Switch off Everhour** after a few weeks of both | Committed | 9–12 | The items above |

### 4. What apps can do

What apps get of ux-builder's design system is tracked in
[design system coverage](helix/02-design/design-system-coverage.md). Its
"next" list, in the order real apps are most likely to need it:

| Item | Status | Horizon |
|---|---|---|
| Board (records in columns by status). Built: the board region, a column for each value of a choice or key field, cards that open their row, moved by dragging or a Move to menu through the app's own update | Committed | 1–4 |
| WorkQueue (deciding waiting items one at a time). Built: the queue region, the rows still waiting in order, approve, reject with a comment its action keeps, and assign to one of a key's rows, each offered only on the items the person may decide, the next item following | Committed | 1–4 |
| Dashboard filters and a date range above tiles and charts. Built: a screen's filters, a choice or a period under its heading that narrows every region on it at once, read by expressions as filters.<id> | Committed | 1–4 |
| Export (taking rows out to a file). Built: a collection's Export button, CSV or JSON with the fields chosen, of the rows the list shows (every page, as filtered, searched and sorted), made in the browser; numbers stay numbers, dates ISO, keys and statuses as the words shown | Committed | 1–4 |
| Wizard (a task in checked steps). Built: a form region's steps, each checked before the next, ending with every answer and a Change link to its step. Next: Attachments (a record's files) | Committed | 5–8 |
| Calendar month view; Timeline (a record's history in time order) | Committed | 5–8 |
| PivotTable, DrillDown, PeriodComparison, ReportViewer | Committed | 9–12 |
| EditableGrid (rows edited in place); the brand's logo in the app's frame | Potential | 9–12 |

Capabilities apps can't declare yet, from the App Expert's gap list and
Batten's inventory:

| Item | Status | Horizon | Waits on |
|---|---|---|---|
| An app's own files in object storage (attachments need this). Specified: [FEAT-024](helix/01-frame/features/FEAT-024-files-on-an-apps-rows.md), with two decisions for the operator | Committed | 5–8 | Batten object storage from a Node host ([proposal 5](upstream-proposals.md)); the decisions |
| Email or chat messages from an app, not only its inbox | Potential | 5–8 | Batten's notification channels on the Databricks host |
| Reading text from pictures and PDFs in an import | Potential | 9–12 | A Batten capability (none yet) |
| A network or graph view. Built: the graph region, a record's rows as nodes and its recorded links as edges, drawn by `@ux-builder/visuals`, with a list of the nodes; on a record's screen, only its neighbours. Next: moving nodes by hand, and more than one record as nodes | Committed | 1–4 | — |
| Multi-step flows with compensation (approval chains beyond one action) | Potential | 9–12 | UMF `umf.actions.saga`; Batten ADR-020 |

### 5. From draft to preview to published

The proposal is in [previews and deployments](previews-and-deployments.md).
Today a release on live data runs inside the studio's own app. That mixes a
preview with a published app.

| Item | Status | Horizon | Waits on |
|---|---|---|---|
| **Previews:** a link for one version on test data, with invited testers | Committed | 5–8 | The decisions below |
| **Environments** (`batten.environment` documents) and **publishing to Databricks**, a Databricks App per published app, with a plan to review before anything changes | Committed | 5–8 | The deploy service principal (theme 1); the decisions below |
| **Promotion between environments** (dev to production) with an approver | Potential | 9–12 | Environments |
| **A shared apps host** as a second Databricks option, for cost | Potential | 9–12 | Batten [#134](https://github.com/DocumentDrivenDX/batten/pull/134) (SD-013) |
| Other clouds through Batten's providers | Potential | after 12 | Batten's platform-assets providers |

### 6. The studio's backend on Batten

The plan is in [moving the studio's backend onto Batten](helix/02-design/studio-on-batten-plan.md)
and [apps, versions and sharing on Batten](helix/02-design/apps-on-batten.md).
Each step deletes the server code it replaces.

| Item | Status | Horizon | Waits on |
|---|---|---|---|
| **Versions and saving** on Batten: opening, saving and restoring an app's definition | Committed | 5–8 | Batten [#106](https://github.com/DocumentDrivenDX/batten/pull/106), [#107](https://github.com/DocumentDrivenDX/batten/pull/107), [#108](https://github.com/DocumentDrivenDX/batten/pull/108) |
| **The remaining plain routes:** inbox, audits, library, conversation metadata | Committed | 5–8 | [#141](https://github.com/DocumentDrivenDX/batten/pull/141) for the inbox |
| **Each app on its own Batten host**, draft and live | Committed | 9–12 | [#134](https://github.com/DocumentDrivenDX/batten/pull/134), [#135](https://github.com/DocumentDrivenDX/batten/pull/135) |
| **Apps' newer capabilities on Batten:** history, undo, person accounts, paging, signed tokens | Committed | 9–12 | [#172](https://github.com/DocumentDrivenDX/batten/pull/172), [#158](https://github.com/DocumentDrivenDX/batten/pull/158), [#153](https://github.com/DocumentDrivenDX/batten/pull/153), [#163](https://github.com/DocumentDrivenDX/batten/pull/163), [#164](https://github.com/DocumentDrivenDX/batten/pull/164) |
| **The App Expert and brand capture on Batten** | Potential | after 12 | [#140](https://github.com/DocumentDrivenDX/batten/pull/140), [#139](https://github.com/DocumentDrivenDX/batten/pull/139) |
| **The old server deleted** | Potential | after 12 | All of the above |

### 7. The rest of the family

| Item | Status | Horizon |
|---|---|---|
| Move `umf.app`, `umf.ux` and `umf.connect` to the projects that own their meaning (UMF, ux-builder, Batten), so the studio defines no vocabulary of its own ([proposal 6](upstream-proposals.md)) | Committed | 9–12 |
| Check Tempo's Everhour-replacement requirements against the Time Tracker's checks, instead of building them twice | Potential | 5–8 |
| The studio takes over what ux-builder does, so ux-builder can be retired | Potential | after 12 |

## The order, month by month

| Weeks | Main work | Done when |
|---|---|---|
| 1–4 | Deploys keep the store; failures recorded; CI deploys; document sets and large requests in priority order; the Time Tracker's import, secrets and people; Board, WorkQueue, dashboard filters, export | A deploy keeps every app, and the team uses the Time Tracker on the deployed studio |
| 5–8 | Admission by group; previews and the first environment; versions and saving on Batten; Wizard, attachments, calendar month, timeline; a second real app | The Time Tracker is published to its own environment, and a second app is built from a document set |
| 9–12 | Promotion with approval; each app on its own Batten host; the analysis widgets; vocabularies moved out; Everhour switched off | Everhour is off, and the studio's server keeps only what Batten can't do yet |

## What the plan depends on

- **Batten reviews.** 21 draft pull requests to Batten are open (#106–#172), and
  most of themes 1, 5 and 6 waits on some of them. The most urgent are #157
  (deploys keep the store), #155 (admission by group), #106–#108 (versions and
  saving) and #168 (already in use from the fork). Agreeing with Batten's
  maintainers which to take first, and when, matters more than anything else
  here.
- **A workspace admin**, for the deploy service principal and for listing the
  workspace's people.
- **Decisions the team needs to make:**
  - Entra or Databricks groups as the source of who belongs to which group;
  - for previews and publishing: the names (Draft, Preview, Published), what
    data previews use, a Databricks App per published app or a shared host, and
    who approves publishing to production;
  - whether a second real app is the right next test, and which one.
