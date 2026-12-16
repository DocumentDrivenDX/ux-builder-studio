---
ddx:
  id: studio-on-batten-plan
  authoring:
    home: repo
---

# Moving the studio's backend onto Batten

The goal for local work: run the studio's Vite app, and have every API call, database
interaction and service answered by a running Batten host. The studio's own Express
server goes away. Where Batten can't answer a need yet, the studio keeps the smallest
piece of server code that can, and that need gets a draft PR to Batten.
[How Batten is an app's backend](batten-backend.md) explains the terms used here.

## What the studio's server does today

An inventory of `apps/studio/server` found **101 routes**: `api.ts` (56),
`account-routes.ts` (16), `auth.ts` (5), `catalog/service.ts` (4), `brand/routes.ts` (8)
and `agent/index.ts` (12). Each route falls into one of three kinds on Batten:

| Kind | On Batten | Routes |
|---|---|---|
| **Host** | Batten's host already does it: sign-in and session, realtime events, static files | 12 |
| **Plain** | A declared UMF operation over records, with row rules and no code | 29 |
| **Hook** | An operation that has to run code | 60 |

The server also runs work with no route of its own:

- a 30-second schedule tick;
- inline inbox delivery;
- the App Expert's worker and its realtime server, which uses Redis;
- a socket.io proxy;
- a model health probe;
- copying the data folder into the database;
- the UMF worker thread;
- the sample organisation's sign-in and catalog servers.

It keeps its state in four places:

- **PostgreSQL**: `studio.*` tables for schedules, inbox, usage and notice dismissals,
  plus a draft schema and a live schema per app;
- **the data folder**: definitions, versions, sharing, releases, lifecycle, notices,
  account, library, brand captures, conversations, sessions and gaps;
- **object storage**: conversation files;
- **a secret store**: the apps' secrets.

### By area

| Area | Kind on Batten | Batten service the code needs | Gap |
|---|---|---|---|
| Sign-in, session, health, themes, directory, events, design systems, assistant session and limits | Host | — | Databricks sign-in is the host's (`DatabricksIdentities`) |
| Notices, gaps, inbox, schedule pause/resume, audits, versions and sharing reads, release channels and groups, conversation create/list/rename/archive | Plain | — | none |
| Account, teams, library reads and renames | Plain, with three invariants as hooks (last admin, team in use, kit in use) | — | none |
| Saving a change, restoring a version, variants, deployment SQL, reset | Hook | compute (engine, UMF) | TypeScript hooks (#38); UMF validation a hook can call |
| Running the draft and live app: snapshot, actions, checks | Hook, then each app becomes its own Batten app | compute, egress, secrets, notify | One host serving many apps; actions that change several rows (#35, #36) |
| Publishing: plan, publish, migrations, data steps | Hook calling platform assets | compute | Migrations with data steps |
| Archive, restore, purge, delete | Hook | compute, secrets | Destroy/purge in platform assets |
| Activity and usage | Hook (aggregation) | compute | Usage records |
| Needs, batten-application, host, services | Hook, or static files | compute | none |
| Secrets set/clear | Operator action | secrets | A person setting a secret's value |
| Requirements document | Data from one route (moves with checks); Markdown and PDF made in the browser | none for the files | none |
| Catalog browsing | Hook | governed data (`batten.data.catalog`) | none known; to check against the governed provider |
| Brand capture and logo | Hook | browser, storage | Browser rendering a URL a person types |
| App Expert: conversations, files, turns | Hook, plus a declared conversation later | model, storage, realtime, jobs | Model streaming and tools; declared conversations (SD-003) |
| Schedule tick and inbox delivery | Batten jobs and notify | jobs, notify | Sending from a declared action (CONTRACT-030); in-app inbox |

## How the dev setup will look

```
npm run dev
 ├─ Batten host (studio)       serves the studio's own records and operations
 │    /api/session, /api/local-session, /api/logout, /api/operations/{op}
 ├─ Batten host (apps)         each studio app, draft and live, as a Batten app
 └─ Vite                       /api → Batten; until a route moves, it goes to the old server
```

The studio's own records (apps, versions, sharing, releases, notices, library, teams,
conversations, inbox, schedule state, usage, gaps) become a UMF application. The studio
already compiles apps for Batten (`scripts/batten-local.mjs`: `prepareLocalApp`, the
bundled worker, `batten run`). So the first version writes the studio's records as a
studio app and runs them the way it already runs the school manager. The studio would
then be built with its own tools.

## Order of work

1. **Done:**
   - `vendor/batten` follows Batten's `main`, with every PR below merged; Batten's local
     runtime rebuilt and checked by serving a studio app. Batten now provisions a store
     only from a build-issued PostgreSQL install plan, which `scripts/batten-local.mjs`
     issues with Batten's `scripts/prepare_postgres_install.py`;
   - PR #37 (hooks run on HTTP calls to the local host);
   - PR #38 (TypeScript hooks design, SD-007).
2. **Done: the studio's records as a Batten app.**
   - `apps/studio/deploy/studio-records.mjs` defines them with the App Expert's typed
     operations. `npm run batten:local -- --studio` serves them from one lasting store,
     `apps/studio/.batten/studio.records/store`.
   - `npm run dev` starts that host first, on `STUDIO_BATTEN_PORT` (8820).
   - Vite sends `/api/session`, `/api/local-session`, `/api/logout` and
     `/api/operations` to it, and sets the origin Batten expects.
   - `src/batten.ts` signs the page in to Batten as the studio's signed-in person and
     runs operations. A call refused because the host is busy is sent again with the
     same key.
3. **Plain routes move** (29): notices, gaps, inbox, schedule state, audits, release
   channels and groups, library, teams, conversation metadata. Each moved route is
   deleted from the old server in the same change.
   - **Moved: gaps** (2 routes). Record `gap`, action `note-gap`, readable by builders
     only. `server/gaps.ts` and `/api/gaps` are gone.
   - **Moved: the organisation's admins and teams** (3 routes: `PUT /api/account/admins`,
     `POST /api/teams`, `PUT /api/teams/:id`, and the change half of `DELETE`). Records
     `studio_admin`, `team` and `team_member`, with actions to add and remove an admin,
     make, change and remove a team, and add, change and remove a member. Their rules
     (no "everyone" admin, at least one admin, an admin doesn't drop themselves, a team
     keeps an admin, only a team's admins change it) are the records' preconditions.
     The account page changes them on Batten (`src/batten.ts`). The studio server reads
     them as `studio-server`, a service identity that sees them and changes nothing
     (`server/records.ts`), before each request it serves, for the checks its other
     routes still make (who may share an app, build in a team, keep a library item).
     `account.json` is no longer read or written. Removing a team asks the server first
     what still belongs to it (`GET /api/teams/:id/use`), since apps and the library are
     still the server's.
   - **Moved: notices, schedule pauses, and release channels and groups** (8 routes:
     post, change and remove a notice, dismiss one, pause and resume a schedule, and
     save the channels and the release groups). Records `app_notice` and
     `notice_dismissal`, `schedule_pause`, and `app_release`, `release_channel` and
     `release_group_member`, each belonging to an app record. Their rules are the
     records' preconditions and access rules: those who may change the app post,
     change and remove its notices and pause its schedules (its owner, its editors, its
     team's builders, the organisation's admins); each person dismisses a notice for
     themselves, once; only the studio posts the archive notice and registers a release;
     a channel gives only a release the app has. The pages change them on Batten
     (`src/app-records.ts`); a form that says a whole list (the channels, the groups) is
     saved as the changes from what Batten has. The studio server registers each
     release it publishes and puts it on its channel, posts and removes the archive
     notice, and reads the rest to work out what each person sees: which notices are
     for them and current, which release they get, whether a schedule fires. Each
     app's `notices.json` (renamed `notices.imported.json`), the dismissals and paused
     schedules in PostgreSQL, and the channels and groups in `releases.json` were
     brought in once. Removing an app removes all of them with it, in one transaction.
   - 16 routes left: the inbox, audits, the library, conversation metadata, and the
     reads the old server still answers.
4. **Hook routes move**, area by area (below).
   - **Moved: app sharing** (`PUT /api/apps/:id/access`). Records `app` (its owner and
     team) and `app_share` (each person, group or everyone it is shared with: as an
     editor, a user, or one of the app's roles). The share dialog, the roles on the
     Releases panel and an admin's "who owns it" change them on Batten
     (`src/sharing.ts`), with the records' rules: only the owner, the team's admins or
     the organisation's admins share or move an app; only the owner or an admin gives it
     away; an app moves only into a team its mover builds in; a team with apps can't be
     removed. The studio server registers each app it makes and unregisters each it
     removes, as `studio-server` (`server/sharing.ts`), since the apps themselves are
     still its own, and reads the rest for its checks. Each app's `access.json` was
     brought in once and kept, renamed `access.imported.json`; nothing writes it.
   The rest, area by area with the records and access rules they depend on,
   starting with apps, versions and sharing (every other area checks sharing):
   [Apps, versions and sharing on Batten](apps-on-batten.md) has the design and the
   gaps it found. Built in
   Batten for this: #42 (TypeScript hooks), #41 (`proceed(inputs)`), #43 (hooks and
   storage in a bundled app), all merged. Still needed before saving can move: UMF
   validation a hook can run, and redeploying an app's draft data through Batten.
5. **Each app on its own Batten host** (draft and live), once one host can serve many
   apps and actions can change several rows (#35, #36).
6. **The App Expert and brand capture**, as their Batten gaps close.
7. **The old server is deleted.**

## Gaps that need draft PRs to Batten

| Gap | PR |
|---|---|
| Hooks on HTTP calls to the local host | #37 |
| TypeScript hooks | #38 (design), #42 (slice 1: `node_hook` on the local host) |
| A hook records what it worked out (`proceed(inputs)`) | #41 |
| A bundled app carries its hooks and declared storage | #43 |
| A lasting local store keeps its rows when the app is rebuilt | #39 |
| The bundled local host serves overlapping calls (it served one at a time) | #40 |
| Actions that change several rows | #35, #36 |
| Reads a bundled app's hook answers | draft [#106](https://github.com/DocumentDrivenDX/batten/pull/106) |
| Larger requests to a bundled app | draft [#108](https://github.com/DocumentDrivenDX/batten/pull/108) |
| One host serving many apps | draft [#134](https://github.com/DocumentDrivenDX/batten/pull/134) (design, SD-013) |
| Migrations with data steps | draft [#135](https://github.com/DocumentDrivenDX/batten/pull/135) (design, SD-014) |
| Destroy/purge in platform assets | draft [#136](https://github.com/DocumentDrivenDX/batten/pull/136) (design, SD-015) |
| Usage records | draft [#137](https://github.com/DocumentDrivenDX/batten/pull/137) (design, SD-016) |
| A person setting a secret's value | draft [#138](https://github.com/DocumentDrivenDX/batten/pull/138) (design, SD-017) |
| Browser rendering a URL a person types | draft [#139](https://github.com/DocumentDrivenDX/batten/pull/139) (design, SD-018) |
| Model streaming and tools in a bundled app (the App Expert) | draft [#140](https://github.com/DocumentDrivenDX/batten/pull/140) (design, SD-019; streaming and tools themselves are ADR-022, CONTRACT-024/032/033, SD-010) |
| An app's in-app inbox | draft [#141](https://github.com/DocumentDrivenDX/batten/pull/141) (design, SD-020; schedules are CONTRACT-020/021, sending CONTRACT-030 and SD-006) |
| UMF validation a hook can call (`batten.umf` is designed, not built) | draft [#107](https://github.com/DocumentDrivenDX/batten/pull/107) (design, SD-011) |

| A person's own account on another service (OAuth sign-in per person) | draft [#153](https://github.com/DocumentDrivenDX/batten/pull/153) (design, SD-021) |
| Groups for the prepared worker, and admitting by group (R11) | draft [#155](https://github.com/DocumentDrivenDX/batten/pull/155) (design, SD-022) |
| A service calling the host over HTTP as itself (the studio's server on Databricks) | draft [#156](https://github.com/DocumentDrivenDX/batten/pull/156) (design, SD-023) |
| Re-admitting a rebuilt app on the Databricks host | draft [#157](https://github.com/DocumentDrivenDX/batten/pull/157) (design, SD-024) |
| Reading a service's answer page by page, and calling once per value | draft [#163](https://github.com/DocumentDrivenDX/batten/pull/163) (design, SD-026) |
| An app signing in to a service as itself with a signed token | draft [#164](https://github.com/DocumentDrivenDX/batten/pull/164) (design, SD-027) |
| Re-admitting a local store whose install plan describes its tables and fields (table and column comments) | draft [#166](https://github.com/DocumentDrivenDX/batten/pull/166) (fix) |
| Undoing an action's run | draft [#158](https://github.com/DocumentDrivenDX/batten/pull/158) (design, SD-025) |

#137, #138, #139 and #141 each add a line to the same sentence of Batten's
SERVICES.md as #107; whichever merges second needs that line rebased.

### What the moved gaps lose until their PRs land

- **Who noted a gap, and when:** worked out when the action runs, from the person
  Batten signed in and the worker's clock (the action's `compute`). An action whose
  values the host works out runs on Batten when it changes one row
  (`singleChange` in `packages/app-definition/src/steps.mjs`).
- **Which app it was noted in:** not checked against the app's sharing, as the old
  route did. Only builders read gaps.
- **How many are kept:** the old file kept 2000. The record has no limit; the page
  shows the newest 200.
### What the organisation loses until its gaps close

- **The first person to sign in becoming the admin**, when nobody is: the store starts
  with the builder group and the studio's owner as admins instead.
- **The sign-in's admin groups** (`STUDIO_ADMIN_GROUPS`, the workspace's `admins` on
  Databricks) still make someone an admin in the studio server's checks, but not in the
  records' rules: such a person can't change the admins or a team on Batten unless the
  list names them too. Rules that read the host's configuration are a Batten gap.
- **The deployed studio** runs a Batten host for its records only when built with
  `STUDIO_RECORDS_HOST=batten-databricks` (gap 7 in apps-on-batten.md; off by
  default). With it, people change admins and teams there on Batten, but the studio's
  server can't read them for its own checks until Batten lets it call the host as
  itself (SD-023). Without one the server reads no records: the sign-in's admin
  groups are the admins, and there are no teams. Locally, `npm run dev` starts one and
  tells the server where it is with `STUDIO_RECORDS_URL`.
- **A team removed while a library item moves into it** isn't refused: the check of
  what belongs to the team and the removal are two calls, until the library is records
  too. (Apps are records: a team with apps is refused by the records' rule.)

### What app sharing loses until its gaps close

- **The app's role ids aren't checked by Batten** when an app is shared as one of its
  roles: the definition is still the studio server's. The Releases panel offers only
  the app's own roles.
- **The deployed studio** can't make apps without a records host (it can't say who
  may use them); a studio of one person's without one owns every app, as before.
- **A store set aside** (a build that changes the records' tables) starts without the
  apps' sharing; the server brings it in again from `access.imported.json`, as it was
  when first brought in.

### What notices, pauses and channels lose until their gaps close

- **Lengths aren't checked by Batten** (the engine has no length operator): a notice's
  message and title, as the old route limited them. The form keeps them short.
- **Who sees which notice, and who gets which release**, are still worked out by the
  studio server from the records it reads, since the audience is the app's roles and
  the sign-in's groups, and the definition and the sign-in are still the server's.
- **The deployed studio** can post notices, pause schedules and set channels only
  with its records host in the app (`STUDIO_RECORDS_HOST=batten-databricks`, gap 7 in
  apps-on-batten.md), and its server can't read them back until SD-023. Publishing
  there puts the release on its channel in `releases.json`, as before.
- **A store set aside** starts with the notices, pauses and channels brought in when
  they first moved, not those changed since (as with sharing).

### Calling the records host

Profile `/2` keeps a receipt for each change by its key and the time it was first sent,
so every change carries `issued_at` along with its `key`, the same on a retry.

- **Restarts:** a rebuild that keeps the tables is re-admitted on the same store (#39).
  One that changes the tables sets the store aside and starts a new one; the old store
  is kept, not deleted. On Databricks a changed build isn't re-admitted yet (SD-024):
  its records host stays down until the store matches the build.
- **Transports:** the studio's server reaches the host through a transport
  (`server/records.ts`): Batten's local session over HTTP locally, and on Databricks the
  companion transport SD-023 designs, a private socket with a token the host issues.

### What apps' newer capabilities lose until their gaps close

- **Files people bring in** run through the studio's `umf.connect` handler, as imports
  from services do. The file never reaches the server whole: the browser sends its
  items in parts, all in one change.
- **AI steps** run on the studio's model (`app-model.ts`) with an hourly token budget
  per app, as the person who ran the action. On Databricks a schedule's AI step has no
  person to call the model as, so it is refused until Batten can call a model as the
  app with a stated exception.
- **A person's own account on another service**: the sign-in, its callback and the
  tokens are the studio server's (SD-021, [#153](https://github.com/DocumentDrivenDX/batten/pull/153)). The callback address must be registered
  with the service, and the studio's `STUDIO_PUBLIC_URL` must be the address people
  reach.
- **Undo** is kept in the server's memory for ten minutes: a restart forgets it, and
  two server processes don't share it (SD-025, [#158](https://github.com/DocumentDrivenDX/batten/pull/158)).
- **Bringing in from services beyond one request** (paging, calling once per chosen
  item, request values read from the person's rows) and **an app installed in an
  organisation signing in as itself** run in the studio's connector code (SD-026,
  [#163](https://github.com/DocumentDrivenDX/batten/pull/163); SD-027,
  [#164](https://github.com/DocumentDrivenDX/batten/pull/164)). A run still writes at
  most 256 rows and says when there is more.
- **Ready-made connections** (GitHub, GitLab, Jira, Linear, Google Calendar) are
  definitions the studio carries (`packages/app-definition/src/services.mjs`); an app
  gets an ordinary `umf.connect` connection from one, so nothing changes on Batten.
- **Bringing data in as a screen opens** (`umf.ux` `onOpen`) is the app's renderer
  running an import action; it needs nothing new from Batten.

