---
ddx:
  id: apps-on-batten
  authoring:
    home: repo
  links:
    - id: studio-on-batten-plan
      kind: derived_from
---

# Apps, versions and sharing on Batten

Stage 4 of [moving the studio's backend onto Batten](studio-on-batten-plan.md) starts
with apps, their versions and their sharing, because every other area checks who may
see or change an app. This document says what that area becomes on Batten, what
Batten can't do for it yet, and the order of work. [How Batten is an app's
backend](batten-backend.md) explains the terms.

## What the area does today

The studio's Node server keeps each app in the data folder
(`apps/studio/.data/apps/<id>/`):

| File | What it holds | Code |
|---|---|---|
| `definition.json` | the app's current UMF document (60–300 KB today) | `server/apps.ts` |
| `versions/NNNN.json` | every saved version, whole | `server/apps.ts` |
| `history.json` | who saved each version, when, why, and the operations applied | `server/apps.ts` |
| `access.json` | owner, team, editors, users, and who has each of the app's roles | `server/access.ts` |

Saving a change does five things in one step: apply the typed operations
(`@ux-builder/app-definition`), check the look, validate the result with UMF's SDK,
redeploy the app's draft PostgreSQL schema when its data model changed, and write
the new version. A change that fails any step saves nothing.

Eleven routes read or change this area: the app list and one app, create, the
operations route, a version, the changes between two versions, restore, variants,
delete, and access get and put. Nearly every other route calls
`readAccess` and `canEdit`/`canUse`/`canShare` first.

## What it becomes on Batten

The studio's records app (`apps/studio/deploy/studio-records.mjs`) gains the area:

- **Record `app`**: one row per app, the fields the app list shows (name,
  description, use case, kind, look, variant of), its owner and team, and its latest
  version, with who saved it and when. The owner, the saver and the time are worked
  out by the host, never sent by the page.
- **Record `app_share`**: one row per person, group or "everyone" the app is shared
  with, and as what: an editor, a user, or a holder of one of the app's roles.
- **Storage resource `versions`**: each saved version as one object,
  `<app>/<NNNN>.json`, holding the definition and the operations that made it.
  Objects are written once (`create_only`), so a version can't be changed after it is
  saved. Version history is a listing of the app's objects.

Definitions go to storage, not to rows, because a bundled app's snapshot is limited
to 1,000 rows a table and 4 MiB in all (CONTRACT-015), and every person's snapshot
would carry every definition they may see.

Who may see what is the records' access rules, run by the studio's own worker:

- an `app` row is seen by its owner, its team's members, and anyone a share names;
- a share row is seen by whoever sees its app;
- only someone who may share the app (its owner, its team's admins, the
  organisation's admins) may add or remove a share.

Operations, by kind:

| Operation | Kind | What it does |
|---|---|---|
| `create-app` | hook | make the first version from a name and a starting look, validate it, store it, add the `app` row |
| `change-app` | hook | apply operations to the latest version, check the look, validate, store the new version, update the `app` row |
| `restore-version`, `make-variant` | hook | the same, starting from a stored version |
| `open-app`, `open-version`, `list-versions` | hook, reading | read an app's definition, a version, or its history from storage |
| `share-app`, `unshare-app` | plain | add or remove a share row, under the rule above |
| `move-app` | plain | change an app's owner or team |
| `delete-app` | hook | refuse a published app; remove its objects, shares and row |

As built for sharing (the first step below): the `app` row holds only its owner and
team, until saving moves; `app` and share rows are seen by those who may share the app
and by the studio server, which answers who may use it; changing the team (`move-app`)
and the owner (`give-app`) are separate operations with their own rules; and the studio
server adds and removes the `app` row (`register-app`, `unregister-app`) for the apps it
still makes and deletes, until `create-app` and `delete-app` move.

Each hook is TypeScript (SD-007), bundled from the same library the browser uses,
so the rules the studio shows and the rules it enforces stay one implementation.

## What Batten can't do for it yet

Working through the operations above against Batten's `main` found these gaps. Each
gets a draft PR to Batten when the slice that needs it starts.

| # | Gap | Why the area needs it | Where it shows |
|---|---|---|---|
| 1 | **UMF validation a hook can call** | Saving must refuse an invalid app. UMF's SDK is a native module (or a 44 MB WebAssembly build), which a hook's Node process may not load. Batten's own `batten.umf` is designed, not built. Draft PR [#107](https://github.com/DocumentDrivenDX/batten/pull/107) designs it (SD-011): the hook asks the host to validate, and the studio's own JavaScript semantics run in the hook on the places the host hands back. | `change-app`, `create-app`, `restore-version`, `make-variant` |
| 2 | **Reads a hook answers** | Opening an app reads one definition by id. A bundled app's only read is the whole snapshot; every other operation is an action that changes something. Draft PR [#106](https://github.com/DocumentDrivenDX/batten/pull/106): reads declared in `capabilities.json`, answered by a hook that may read storage but not write it. | `open-app`, `open-version`, `list-versions` |
| 3 | **Larger requests to a bundled app** | The bundled host takes request bodies up to 16 KiB. One batch of the App Expert's operations is often larger. The plain local host has file transfer (#89) for large inputs; the bundled host has neither. Draft PR [#108](https://github.com/DocumentDrivenDX/batten/pull/108): the operator raises the limit (`batten run --max-request-bytes`, up to 1 MiB); a hook may take the large inputs and pass the worker less than 64 KiB. | `change-app`, importing an app |
| 4 | **Each app's draft data on Batten** | A save that changes the data model redeploys the app's draft schema. That is stage 5 (each app as its own Batten app); until then it stays a small Node step after a save. | `change-app` |
| 5 | **Several row changes in the studio's own worker** | `create-app` and `delete-app` change more than one row. Batten has multi-row actions (#36, profile `/2`), and the studio's local program now prepares apps as `/2`. Done. | `create-app`, `delete-app` |
| 6 | **New records on a lasting store** | Re-admission refuses new tables, so the studio's own store is set aside and starts again each time an area moves in. Acceptable while moving; the set-aside store is kept. | each slice |
| 7 | **The studio's records host on Databricks** | The deployed studio needs a Batten host for its own records. The studio can now run Batten's Databricks host inside its own Databricks App, behind a setting that is off by default ([below](#the-records-host-in-the-databricks-app)). The records have no hooks yet, so the host runs them as they are; hooks there are SD-007 slice 3. Still waiting on Batten: groups and admitting by group ([#155](https://github.com/DocumentDrivenDX/batten/pull/155), SD-022), the studio's server calling the host as itself ([#156](https://github.com/DocumentDrivenDX/batten/pull/156), SD-023), and re-admitting a changed build ([#157](https://github.com/DocumentDrivenDX/batten/pull/157), SD-024). | deployment |

## The records host in the Databricks App

Gap 7 is built on the studio's side, behind `STUDIO_RECORDS_HOST=batten-databricks`
(unset by default; unset, the deployed studio is what it was). With it set,
`npm run deploy:databricks`:

1. makes the roster from the workspace: its active people (or only those in
   `STUDIO_RECORDS_GROUPS`), each a `builder` when one of their groups is in
   `STUDIO_BUILDER_GROUPS` and a `person` otherwise (`deploy/databricks/roster.mjs`).
   Only a workspace admin may list its people: anyone else names them in a file,
   `STUDIO_RECORDS_PEOPLE`, as `[{ "email", "id" }]`, where each person's `id` is what the
   studio shows them at `/api/me`. Give the same file at every deploy;
2. finds the app's Lakebase endpoint, its host and its database (or takes
   `STUDIO_RECORDS_LAKEBASE`);
3. builds the records into the app's bundle (`scripts/databricks-app.mjs`): the
   studio's records as a Batten bundle, as `npm run batten:local -- --studio` builds
   them; Batten's hosted worker and renderer; Batten's wheels in `requirements.txt`;
   and the reviewed deployment documents, made by Batten's own preparation script
   for that roster and the app's Lakebase;
4. with `STUDIO_RECORDS_PROVISION=1`, provisions the records' store in the app's
   Lakebase (Batten's `--provision`, as the person deploying, for the app's service
   principal), once for a new store.

The app then starts with `start.mjs`: Batten's Databricks host on
`STUDIO_RECORDS_PORT` (8821) inside the app, then the studio server, which passes
`/api/session` and `/api/operations/<op>` to it with every header kept, so the host
knows each person from the identity the workspace forwards (`server/proxy.ts`). The
page signs in by that identity, with no local session (`src/batten.ts`; `/api/me`
says which). The admins, teams, sharing, notices and gaps the pages change on Batten
work there as they do locally, within the limits below.

What still waits on Batten, and how the studio says so:

| Waits on | What it blocks | What the studio does meanwhile |
|---|---|---|
| Groups for the worker, and admitting by group ([#155](https://github.com/DocumentDrivenDX/batten/pull/155), SD-022) | Rules that name a group (`group:<id>`) never match, since the worker gets no groups; someone who joins the workspace after a deploy isn't admitted | The roster is made from the workspace's people at each deploy. Only the workspace's admins may list its people: deployed by anyone else, the roster is the person deploying. A person not on it is told the records host doesn't admit them and why |
| The studio's server calling its host as itself (SD-023: design [#156](https://github.com/DocumentDrivenDX/batten/pull/156), built in draft [#168](https://github.com/DocumentDrivenDX/batten/pull/168); `vendor/batten` follows #168 until it merges) | Nothing, with #168: the server is the records host's companion. It calls the host as itself over a private socket in the app's container, with the token the host writes beside the socket at each start (`server/records.ts`, `companionTransport`). The release lists the operations it may call, worked out from the records (`serverOperations`), and the roster binds its socket and gives it the `service` role (`deploy/databricks/roster.mjs`) | — |
| Re-admitting a changed build ([#157](https://github.com/DocumentDrivenDX/batten/pull/157), SD-024) | Deploying records whose build changed onto the store provisioned for an earlier one | The records host doesn't start, the studio starts without it, and the records paths answer why |

The first admins of a new store are seeded by the studio's server from
`STUDIO_FIRST_ADMINS` (the person deploying, by default), with the records' service
action `seed-admin`, on Databricks too (as the host's companion).

## Order of work

1. **Batten PRs for gaps 1–3**, as drafts from the fork: a design for UMF validation
   on a hook's context (validating against the vocabularies the release declares);
   reads a bundled app's hook answers; and the bundled host's request limit with file
   transfer, as the plain host has.
2. **Profile `/2` in the studio's local program** (gap 5), so the records app can
   declare actions that change several rows.
3. **Sharing first**: `app` and `app_share` rows, the plain share operations, and
   the access rules, with the teams and organisation admins those rules read (today
   in `server/account.ts`) moving in as records too. The Node server reads sharing from the Batten host for its own
   checks, as the signed-in person, until each of its routes has moved. `access.json`
   and `server/access.ts` go in the same change.
   - **Done: the organisation's admins and teams** are records on the studio's Batten
     host; the studio server reads them as `studio-server` before each request
     (studio-on-batten-plan.md, stage 3).
   - **Done: sharing.** Records `app` and `app_share` with the share operations
     (`share-app`, `unshare-app`, `move-app`, `give-app`) and their access rules; the
     studio server registers and unregisters apps (`register-app`, `unregister-app`)
     and reads the rest. `access.json` was brought in once and is no longer written
     (studio-on-batten-plan.md, stage 4).
4. **Versions and saving**, once gaps 1–3 are in Batten: the hooks above, versions in
   storage, and the draft-schema step left in Node (gap 4). `definition.json`,
   `versions/` and `history.json` go in the same change, with a one-time import of
   the existing apps.
5. The other areas follow, each checking sharing on Batten.
