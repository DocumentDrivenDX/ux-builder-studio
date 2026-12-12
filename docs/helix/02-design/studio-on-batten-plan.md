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
| Saving a change, restoring a version, variants, deployment SQL, reset | Hook | compute (engine, UMF) | UMF validation a hook can call |
| Running the draft and live app: snapshot, actions, checks | Hook, then each app becomes its own Batten app | compute, egress, secrets, notify | One host serving many apps. Actions that change several rows are in Batten (#35, #36); the studio has to prepare apps for them |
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

- lets in only the people named one by one in its deployment document, where the studio
  lets in whoever the workspace signs in. A workspace group can add roles to a person who
  is named there (#62); it lets nobody in;
- needs an operator to make its database roles first. Their names are fixed, so one
  database branch holds one Batten app;
- needs PostgreSQL 18 and its own pinned Python packages in the app's bundle;
- has served requests on a workspace (2026-12-09), by its own documents, but not yet an
  app's operations on its own tables: the installation of those tables is refused on
  Lakebase today.

What remains to be tried there, with a real workspace, once Batten can install an app's
tables on Lakebase: both processes inside one app;
the studio's server passing on who is signed in and the page's origin; making the
database roles as the app's own service principal; and a list of people that follows the
workspace. When it works, `records.ts` goes and the paths point at Batten.

## Order of work

1. **Done:**
   - `vendor/batten` on Batten's `main` (`a8ae3a9`, 2026-12-12), with the local runtime
     built from it;
   - merged in Batten: hooks run on HTTP calls to the local host (#37); TypeScript hooks,
     designed (#38) and their first slice (#42).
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
4. **Sharing, then hook routes move**, area by area with the records they depend on,
   starting with sharing, teams and the admins ([design](#stage-4-sharing)), which every
   other area checks; then apps and versions. Built in
   Batten for this: #42 (TypeScript hooks), #41 (`proceed(inputs)`), #43 (hooks and
   storage in a bundled app), all merged. Still needed before saving can move: UMF
   validation a hook can run, and redeploying an app's draft data through Batten.
5. **Each app on its own Batten host** (draft and live), once one host can serve many
   apps and the studio prepares actions that change several rows for Batten's profile
   `/2` (#35, #36, merged).
6. **The App Expert and brand capture**, as their Batten gaps close.
7. **The old server is deleted.**

## Stage 4: sharing

**Status: designed, not built.** The rules need nothing new from Batten. Development
does: three things Batten's local host lacks ([below](#what-batten-lacks-for-it)) have to
come first, or a studio in development would lose its sharing or close to people it lets
in today.

Sharing moves once and is then the only source of who may open, change and share what.
Nothing keeps a copy beside it. The teams and the organisation's admins move in the same
step, because three of sharing's rules are about them.

### The records

Three more records in `deploy/studio-records.mjs`. A list of people (`user:<email>`,
`group:<id>`, `everyone`) is one field of the row, so a change of sharing is one row, and
so one change on Batten.

| Record | Row | Fields |
|---|---|---|
| `sharing` | One per app, its key is the app's id | `owner` (email, may be empty), `editors`, `users`, `team`, `roles` (who has each of the app's roles), `revision` (goes up by one with each change, and never starts again within a generation), `generation` (the move that wrote the row) |
| `team` | One per team, its key is never used again | `title`, `description`, `admins`, `builders`, `members`, `created_by`, `created_at`, `revision`, `generation` |
| `organisation` | One | `admins`, `state`: `new` (a builder chooses the first admins), `older` (only those listed may), `chosen`, or `damaged` (nobody may); `source` (`records`, or `moving` while a move is under way); `revision`, `generation` (the current one) |

An empty `owner` is an app closed to everyone. That is a row like any other, written on
purpose; it never comes from a missing one.

**A list stays a list.** An app's record has no field that holds a list, so the field is
text: the entries as JSON strings with a comma between them
(`"user:casey@x.example","group:finance"`). Each entry keeps its own beginning and end,
whatever characters are in it. A rule matches a whole entry, its quotes and the commas
around it included, so part of an entry never counts as one.

- **Every entry is checked by itself** (`validPrincipal`), when a file is moved, when a
  change is sent, and each time the server reads a row.
- **One damaged entry closes the app**, for its owner too, until an organisation admin
  opens it again. It is never repaired, left out or split, so it can't open the app for
  anyone. A damaged entry in a team means that team counts for nobody. One among the
  organisation's admins makes `state` `damaged`.
- **`everyone` is never in a team**, in any of its lists, as today (`cleanMembers` in
  `account.ts`). A team's admin could otherwise open all of the team's apps to the whole
  organisation. A file that says so when it is moved holds a damaged entry, so that team
  counts for nobody. A change that says so is refused. And a rule that looks in a team's
  lists never counts `everyone`, whatever the row says. An app is shared with everyone by
  its own `users`.
- **A person whose own email or group id holds a quote or a backslash** matches no list.

### Who may write them

The host decides, from the person signed in and the rows as they are in the same
transaction. The server adds no rule of its own to a change a person makes.

| Action | Who, and what is refused |
|---|---|
| `change-sharing`: editors, users, roles, owner, team, in one change | The owner, the team's admins, the organisation's admins. A new owner: only from the owner or an organisation admin. Into a team: only someone who builds there, or an organisation admin, and only a team there is. An app with no owner: refused until it is given one, which only an organisation admin may do |
| `change-team` | The team's admins and the organisation's. A team keeps one admin, and a team admin stays one. `everyone` in any of its lists: refused, whoever asks |
| `choose-admins` | An admin; before any is chosen, whoever `state` says. The list is never empty, and whoever changes it stays on it, unless the studio's setting makes them one |
| `add-sharing`, `add-team`, `remove-sharing`, `remove-team` | Only the studio's server, as itself, after today's checks. The host still refuses to remove a team that apps name; its library items are the server's to check until the library moves |

A person reads the rows of apps they may use or share; an app with no owner is shown only
to the organisation's admins. A row they may not read can't be named in a change either:
the answer is the same as for an app there isn't.

**A change made from something old is refused.** Every change, the server's own too, names
the `generation` and the `revision` it was made from. In the transaction that writes it,
the host requires that:

- the records are the source (`organisation.source` is `records`);
- the generation named is the current one, and the row's;
- the revision named is the row's.

So a change that arrives late, or is sent again, can't bring back access that somebody else
has taken away since: not in the same move, and not after going back and moving forward
again, when a row's revision may be the same number as before.

- **The revision never starts again within a generation.** `remove-sharing` keeps the row,
  closed and with its next revision. An app made later with the same id takes that row
  over. Such rows count towards the 1000; a later move leaves them out.
- **A receipt belongs to one generation.** The generation is one of the change's inputs and
  is kept with the receipt. A key from another generation is refused, and never answered
  with what happened then.
- **On the files too.** The release that can stop ([below](#moving-the-files-over)) sends
  the page the generation and the file's digest, and refuses a change that doesn't name
  both as they are now. So a page opened before a move can't change the files after
  going back.

`add-sharing` is the server's own because Batten can't tell a new app from one whose row
was lost. If a person could add the row, they could become the owner of an app that has
none.

`STUDIO_ADMIN_GROUPS` is the server's setting. Whoever it names arrives with `admin` on
their identity.

### How the server reads them

The server checks access in about 25 places, today by reading a file each time.

- **One read per request.** After sign-in, the server reads the three records once, as
  itself, and every check in that request uses that reading. `readAccess`, `teamRole` and
  `isAdmin` keep their names and take it from there. Outside a request with a reading
  they throw, so a path that was missed refuses.
- **Nothing is kept between requests.** Requests that arrive together may share one read,
  if it started after the last of them arrived.
- **Work with no request** (the schedule tick, inbox delivery, each tool call of an App
  Expert turn) reads again each time it starts something for an app.
- **Open streams** (`GET /api/events`, an App Expert turn's answer) have a request that
  lasts, so one reading isn't enough. Before each event is sent, the server works out
  again who the person is and reads the sharing again. If they may no longer see that app,
  the event isn't sent. If the server can't tell, it closes the stream, and the page opens
  a new one as a new request.
- **Development:** the server calls Batten over HTTP. It reads as itself and sends a
  person's change as that person.
- **Deployed:** the same calls go to `records.ts` in the same process, as the person
  Databricks signed in. The check and the change are in one transaction, under one lock.

**How soon a change counts.** A change made in the studio (sharing, a team, the
organisation's admins) counts at once: for the next request, and for the next event on an
open stream. A change to a *group*, made in the workspace, may take up to ten minutes. That
is today's behaviour and stays so: the server asks Databricks for a person's groups and
keeps the answer for ten minutes. With the organisation's own sign-in (OIDC), the groups
are those of the sign-in, until that session ends. And today an open event stream keeps the
groups from when it was opened, for as long as it stays open; checking again at each event,
as above, ends that. To take access away at once, change the sharing or the team in the
studio.

One module (`server/sharing.ts`) has the two ways to reach the records and nothing else
differs between the builds. The test that compares the two hosts gets every action above.

### When something is wrong

| Case | What happens |
|---|---|
| Access taken away in the studio | The next request no longer has it, nor the next event on an open stream. An App Expert turn under way stops at its next tool call. An event already sent is not called back |
| A person taken out of a group in the workspace | The same, up to ten minutes later |
| The host doesn't answer, answers late, or says something the server can't read | Refused: 503, "The studio can't check who may open this now". Never the last known answer. Schedules don't run, and run at the next tick |
| A change whose outcome is unknown | Shown as not confirmed, and sent again: [below](#a-removal-that-could-not-be-confirmed) |
| A list with a damaged entry | Closed, as if the row had no owner. The organisation's admins see which app it is and write its sharing anew |
| An app with no row | Closed, as with no file today. An organisation admin sees it and names an owner; the server first adds a row with no owner |
| A row with no owner | Closed, whatever else the row says |
| The organisation's row missing in a studio with apps | Nobody is an admin except through the setting, and no team counts, as with a damaged `account.json` today |

### A removal that could not be confirmed

Somebody takes a person's access away, and the host doesn't say whether it did.

1. **The server tries first.** It asks for the outcome with the change's key. If the host
   knows none, it sends the same change with the same key, which is applied once at most.
   It does this for ten seconds.
2. **Then the person is told.** The sharing panel keeps the name in the list, marked
   "Removal not confirmed. Casey may still be able to open this app", with "Try again". It
   never shows the name as gone, and never says "Saved".
3. **"Try again" sends the same change with the same key.** The page also does so by itself
   while the panel is open, every thirty seconds. If somebody changed the sharing in the
   meantime, or the studio moved, the revision or the generation no longer fits: the
   change is refused, and the panel shows the list as it is now, to decide again.
4. **After closing the panel or reloading**, the app's card shows "A removal is not
   confirmed" to the person who asked for it. The server keeps the request (app, name, key,
   who, when) until the host says what happened to it, or a move makes it too old.
5. **It ends with a fresh reading.** The host's answer to a key says only what happened
   when that change was made; somebody may have given the access again since. So after
   every removal, confirmed at once or later, the panel reads the sharing as it is now
   before it says who has access. It says "Removed" when the person is no longer in that
   list. If they can still open the app another way (their team, a group, everyone), it
   says which. If they were added again, it says that. If the reading fails, it says that
   it can't tell.

While the host doesn't answer at all, nobody can open the app, the removed person
included, because a check that can't be made refuses. The other cases, adding a person or a
new owner, are shown and sent again the same way.

### Moving the files over

There is one handover, the same in both directions. At any moment one side is the source,
and only that side may write. `sharing-source.json` in the data folder says which:
`files`, `records`, or `moving` (neither may write). It is the journal of the moves, and
holds:

| Entry | What |
|---|---|
| `source` | `files`, `records` or `moving` |
| `generation` | The number of the move. Each start takes the next number, and none is used twice |
| `direction` | While moving: `to-records` or `to-files` |
| `last` | The last complete source: which side, and its generation. It changes only when a move hands over |

A move always reads from `last`, so one that was interrupted, in either direction, starts
again from the same complete source. Deployed, the server waits until the database has that file before it goes
on, as for every file below (`files.ts` copies a file only after it changed on disk).

**First, a release that can stop.** The release before the move still works on the files,
but knows `sharing-source.json`: it changes sharing, teams and admins, and makes and
deletes apps, only while that says `files`. It is also the release to go back to.

**From the files to the records:**

1. **Stop the writers.** The source becomes `moving`, with a new generation. Changes under
   way finish, and every changed file is in the database. The studio answers 503 to
   everything that needs access. Only one server process runs: the one before is seen to
   have ended.
2. **Export everything.** Every app's `access.json` and `account.json` is read and written
   as rows of this generation. A missing or damaged file, or one with a damaged entry,
   becomes a closed row, as [above](#the-records). The files are not touched.
3. **Verify.** The rows are read back from the host and compared with the files again:
   every app has one row, every entry is the same, and the files are still those of step 1
   (their count and digest).
4. **Put the files away**, as `access.moved-<generation>.json`, and check in the database
   that they are away. From here a release from before all this finds no files, and keeps
   every app closed.
5. **Hand over.** The source becomes `records`. Only now may the records be changed, and
   only now does the new side let anybody in. `last` becomes the records of this
   generation, in the same write.

Until step 5 is done and durable, the new side serves nobody and the files are the source.
An interrupted move starts again at step 1 with a new generation, from the files,
wherever their names got to: nothing can have changed them, because neither side could
write. To give up instead, the files get their names back, that is checked, and the source
becomes `files` again, as `last` says.

**Going back** runs the same way, with `npm run sharing:back`:

1. **Stop the writers.** The source becomes `moving`, with a new generation and the
   direction `to-files`. `organisation.source` becomes `moving` too, so the host refuses
   every change, also one sent earlier that arrives now.
2. **Export everything** from the records of the generation in `last`, as they are now, never from the files put away:
   those would bring back access taken away since. The new files are written to a folder of
   their own, where no release looks for them.
3. **Verify** them against the records, read back from the database where there is one.
4. **Put them in place**, all of them, and check that in the same way.
5. **Hand over.** The source becomes `files`, `last` becomes the files of this generation,
   and the release before may start.

An interrupted one starts again at step 1 and exports the same records, which nobody could
change. To give up instead, the new files are removed, that is checked, and the source
becomes `records` again, with the generation in `last`.

It must not be started before step 5: the command says when that is. If somebody does so
all the same, it sees `moving`, changes nothing and lets nobody in.

**Moving forward again later** is a new move from step 1, from the files as they are then.
Rows left from an earlier generation count as missing, which is closed, until this move
has written them again. In development each row is one call to Batten, and its key is made
from the generation and the app's id, so the answer to an earlier move's call is never
taken for this one's. Deployed, all rows are written in one transaction.

If `sharing-source.json` is missing while there are rows or files put away, or can't be
read, the studio doesn't guess: it stays closed and says what to check.

**To be tested when this is built:** stopping the process after each step, in both
directions, and starting either release then; and a change held back since before a move,
sent after going back and moving forward again. No access taken away before may come back,
and nobody may be let in who wasn't before.

### What Batten lacks for it

Tried on Batten's local host, with the first rules above written as a studio app. The
engine's part, read and change, was also compared with the code of today in 4000 random
cases (owners, editors, groups, teams, admins chosen or not), with lists kept as above and
damaged entries in a fifth of them: the same answer each time, and closed for a damaged
one. The cases include teams whose lists say `everyone` (in a file, in a row, and in a
change), and changes that name an earlier revision or generation or arrive while a move is
under way: nobody got in through such a team, and every such change was refused. Not tried
yet: those checks on a running Batten host, removed rows that stay, receipts by generation,
and the handover.

**Needed before sharing can move in development:**

| What | Smallest request that shows it | Could a declared rule do it? |
|---|---|---|
| **A caller vouched for by the studio's server**: a person's id, email, roles and groups, for a person who isn't in the app's sample people | `POST /api/local-session {"actor": "<a person not listed>"}`: 403. The people are fixed when the app is built, so a studio in development with real sign-in (Databricks, the organisation's own) has nobody Batten knows | No. A rule only judges the identity Batten already has |
| **The app's own server as a caller**, which a page can't be | `snapshot` of all sharing, for the schedule tick, with no person signed in. Batten has such an actor for its own jobs, but not over HTTP. One listed as a sample person can be chosen by any page | No, for the same reason. One piece of work with the row above: a credential the host is started with, for calls that say who they are for |
| **A store that keeps its rows when a table gains a field** | Add a field to `sharing`, then `batten run --readmit` the new bundle on the old store: refused, because the release changes the tables. The studio sets the store aside and starts an empty one: for gaps a nuisance, for sharing every app closed | No. Asked for: additive changes, as the studio's `migrate.ts` makes them |

A store now keeps its rows when the app is rebuilt with the same tables (#39, merged);
`apps/studio/test/studio-records.test.ts` shows it for the gaps.

**Not needed; a declared rule or the server does it instead:**

| What | Smallest request | Instead |
|---|---|---|
| Several rows in one action (in Batten since #36, in a profile the studio doesn't use yet) | A team and its members; an owner named for several apps at once | Lists in one row; one call per app, each complete in itself, stopping at the first refusal |
| Checking how a principal is written | `change-sharing` with `users: "nonsense"`: accepted | The server refuses it, with a clear message. Sent past the server, by somebody who may share the app, it opens nothing: the server finds an entry it can't read and closes the app |
| Records Batten doesn't have yet: an app's roles, a team's library items | `change-sharing` with a role the app doesn't have | A role nobody declared gives nothing. Removing a team is the server's action until the library moves |
| More than 1000 rows | The 1001st `add-sharing` succeeds; after it every call on the host fails, also one that would remove a row | `add-sharing` requires fewer than 1000 rows. The limit is the local host's only |
| More than 16 KB in a request | A list of 450 people: 400 | Groups and teams; or an action that adds one person to the list, worked out by the host |
| More than four calls at the same time | The host answers four at once (#40, merged) and refuses a fifth with `limit_exceeded` | The server shares a read between requests, and sends a refused call again, as the page does |

## Gaps that need draft PRs to Batten

Merged, and on Batten's `main`, which `vendor/batten` is pinned to (`a8ae3a9`; no release
holds them yet):

| What | PR | Used by the studio |
|---|---|---|
| A lasting local store keeps its rows when the app is rebuilt with the same tables | #39 | Yes: the studio's own records |
| The bundled local host answers calls that overlap, four at a time | #40 | Yes |
| Hooks on HTTP calls to the local host | #37 | Not yet |
| TypeScript hooks on the local host | #38 (design), #42 | Not yet |
| A hook records what it worked out (`proceed(inputs)`) | #41 | Not yet |
| A bundled app carries its hooks and declared storage | #43 | Not yet |
| Actions that change several rows, in one transaction | #35 (design), #36 | Not yet: the studio prepares apps for profile `/1`. `/2` also records receipts differently, so a `/1` store can't be used with it, and the studio's worker hasn't been tried on it |

Open:

| Gap | PR |
|---|---|
| A lasting local store keeps its rows when a table gains a field | Asked for; stage 4 waits for it |
| The local host takes a caller the app's own server vouches for: a person it signed in, or the server itself | Asked for; stage 4 waits for it |
| One host serving many apps | to open |
| Migrations with data steps | to open |
| Destroy/purge in platform assets | to open |
| Usage records | to open |
| A person setting a secret's value | to open |
| Browser rendering a URL a person types | to open |
| Model streaming and tools | to open |
| UMF validation a hook can call (`batten.umf` is designed, not built) | to open |

Each "to open" row gets its draft PR when the stage that needs it starts.

### What the moved gaps lose

- **Who noted a gap, and when:** worked out when the action runs, from the person
  Batten signed in and the worker's clock (the action's `compute`). An action whose
  values the host works out runs on Batten when it changes one row
  (`singleChange` in `packages/app-definition/src/steps.mjs`).
- **Which app it was noted in:** not checked against the app's sharing, as the old
  route did. Only builders read gaps.
- **How many are kept:** the old file kept 2000. The record has no limit; the page
  shows the newest 200.
- **Restarts:** a rebuild keeps the rows as long as the records' tables stay the same. One
  that changes the tables sets the store aside and starts a new one, and so does the first
  start on this Batten with a store made by an older one. The old store is kept, not
  deleted.
