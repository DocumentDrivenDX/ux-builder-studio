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

## The deployed studio

The deployed studio is one Node process in a Databricks App. Batten's host does not run
there, so a record moved to Batten needs an answer there too.

**What answers.** The studio's server answers the same paths as Batten's host
(`apps/studio/server/records.ts`): the same definition (`studioRecords()`), the same
engine (`packages/app-definition/src/postgres-worker.mjs` decides every rule on both) and
the same answers, as the person Databricks signed in, with their own groups. It holds no
rule about the records, only what a host does: who is asking, one transaction per change,
and a receipt per key. A test sends the same requests to both hosts, refusals included,
and compares the answers (`apps/studio/test/studio-records.test.ts`). The routes exist
only where the server serves the built page; in development the paths go to Batten.

**What each build can do with the moved records.**

| | Development | Deployed |
|---|---|---|
| Gaps: note one, read them as a builder | Yes, on Batten | Yes, on the studio's server |
| Who is asking | Sample people, listed in the definition | The person the workspace signed in, builder by their groups |
| Where the rows are | Batten's lasting store, on this machine | The studio's database, schema `studio_records`, with an audit trail |
| Most rows a record may hold | 1000; then Batten refuses the operation | No limit; every row is read on each call, so a large record needs a narrower read first |

Between the move to Batten and this change, a deployed build had no gaps list at all. Gaps
a studio noted before the move stay in its old file (`gaps.jsonl` in the data folder) and
are not carried over.

**Why not Batten's own Databricks host yet.** A Databricks App offers Python as well as
Node, so a second process could start. But that host:

- lets in only the people named one by one in its deployment document, and has no groups,
  where the studio lets in whoever the workspace signs in;
- needs an operator to make its database roles first. Their names are fixed, so one
  database branch holds one Batten app;
- needs PostgreSQL 18 and its own pinned Python packages in the app's bundle;
- has, by its own documents, not yet served a request on a workspace.

What remains to be tried there, with a real workspace: both processes inside one app;
the studio's server passing on who is signed in and the page's origin; making the
database roles as the app's own service principal; and a list of people that follows the
workspace. When it works, `records.ts` goes and the paths point at Batten.

## Order of work

1. **Done:**
   - `vendor/batten` moved to the integration branch tip; Batten's local runtime rebuilt
     and checked by serving a studio app;
   - draft PR #37 (hooks run on HTTP calls to the local host);
   - draft PR #38 (TypeScript hooks design, SD-007).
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
     only. `server/gaps.ts` and `/api/gaps` are gone. The deployed studio keeps the
     gaps list ([how](#the-deployed-studio)).
   - 27 routes left. None can move alone: each one checks an app's sharing, a team or a
     conversation's owner, and those are still files the old server reads. So sharing
     moves first (stage 4), once, as the only source; the others follow it.
4. **Hook routes move**, area by area with the records and access rules they depend on,
   starting with apps, versions and sharing (every other area checks sharing). Built in
   Batten for this: #42 (TypeScript hooks), #41 (`proceed(inputs)`), #43 (hooks and
   storage in a bundled app), all draft. Still needed before saving can move: UMF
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
| Actions that change several rows | #35, #36 (open) |
| One host serving many apps | to open |
| Migrations with data steps | to open |
| Destroy/purge in platform assets | to open |
| Usage records | to open |
| A person setting a secret's value | to open |
| Browser rendering a URL a person types | to open |
| Model streaming and tools | to open |
| UMF validation a hook can call (`batten.umf` is designed, not built) | to open |

Each "to open" row gets its draft PR when the stage that needs it starts.

### What the moved gaps lose until their PRs land

- **Who noted a gap, and when:** worked out when the action runs, from the person
  Batten signed in and the worker's clock (the action's `compute`). An action whose
  values the host works out runs on Batten when it changes one row
  (`singleChange` in `packages/app-definition/src/steps.mjs`).
- **Which app it was noted in:** not checked against the app's sharing, as the old
  route did. Only builders read gaps.
- **How many are kept:** the old file kept 2000. The record has no limit; the page
  shows the newest 200.
- **Restarts:** until #39 is in `vendor/batten`, a rebuild that changes the engine
  sets the store aside and starts a new one. The old store is kept, not deleted.
