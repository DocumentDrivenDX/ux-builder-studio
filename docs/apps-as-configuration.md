# Apps are configuration

An app made with UX Builder Studio is its UMF document and nothing else.
Timesheets, the Everhour replacement, is one example among the apps the studio
can make, and it has no code of its own. When building an app shows that the
studio is missing something (a region kind, an operator, a connector, an
infrastructure need), the fix goes into the studio as a capability any app can
use. It never goes into one app.

## What an app is made of

| Part | Vocabulary | What it says |
|---|---|---|
| Records, fields, relationships | UMF core | The data model; UMF deploys it as PostgreSQL tables |
| Roles, derived values, access, samples, **checks** | `umf.app` 0.1 | Who does what, what the app works out, who sees which rows, fabricated data for previews, and how the app must behave |
| Actions | `umf.actions` 0.1 | What people can do. Each action is a recipe that writes records, a handler binding that runs a connection, or a handler binding (profile `umf.app`) whose steps, in `umf.app`, change several rows in one transaction |
| Release data steps | `umf.app` 0.1 (`dataSteps`) | Changes to the rows already in live data that a release needs; the host makes each once, with the release's data model change |
| The app's backlog | `umf.app` 0.1 (`backlog`) | What the app must do and where it stands: requirements with the checks that prove them, open questions, decisions and assumptions. It changes nothing the app does |
| Screens, navigation, look | `umf.ux` 0.1 | What people see, rendered with ux-builder only |
| **Connections** | `umf.connect` 0.1 | Other services' HTTP APIs: how the app signs in (secrets are named by purpose, never stored as values), the operations it may call, sample answers, and imports into records |

Every change is a typed operation, and UMF validates every version.

## Checks: an app's behaviour, declared in the app

A check is a scenario that runs on the app's sample data, as the sample
people. Each step does one of two things:

- runs one of the app's actions and expects an outcome: `ok`, `refused`, or a
  failure code such as `NOT_OWN`;
- asserts a rule that must hold for that person. In an assertion,
  `rows("<record>")` lists only the rows that person may see.

```json
{ "id": "nobody-decides-own-time", "title": "Nobody decides on their own time",
  "steps": [
    { "as": "priya", "action": "submit-week", "params": { "person_id": "priya", "week_start": "2026-11-23", "submitted_on": "2026-11-25" } },
    { "as": "priya", "action": "approve-project", "params": { "project_id": "nwh-dp" }, "bind": { "week_id": "<rule: Priya's week>" }, "outcome": "NOT_OWN" },
    { "as": "jordan", "action": "approve-project", "params": { "project_id": "nwh-dp" }, "bind": { "week_id": "<rule>" } }
  ] }
```

The studio runs checks in three places:

- on demand, with **Run checks** in the Rules panel (the App Expert can press it too);
- in the release plan, where a failing check blocks publishing;
- from the build test.

The App Expert writes checks as part of building an app. Each check runs on a
fresh copy of the samples, so checks never touch live data.

## Where apps live

- **In the studio.** The studio is the source of truth for an app. It keeps
  every version, its releases and its live data.
- **As an exported artifact.** `examples/apps/<app>.umf.json` is a copy of
  exactly what the studio stores. `npm run app:export` writes it, and
  `npm run app:build` builds it in any studio.
- **As a recording.** `apps/studio/fixtures/recordings/*.json` holds the
  operation batches a model sent while building an app. The studio's scripted
  builder replays them through the real agent, rooms and validation. They are
  test data for the studio, not apps people use.

`apps/studio/test/app-artifacts.test.ts` runs the following against every
artifact and every recording. It never names a particular app.

- The artifact folders hold no code, only JSON documents and a README.
- Each one is valid UMF and renders.
- It deploys to PostgreSQL.
- A studio can build it back up, one batch at a time.
- A variant of it is valid.
- Every check it declares passes, both in memory and on PostgreSQL.

## Building an app in a studio, as yourself

```sh
# The Databricks studio, signed in through the Databricks CLI (the app is yours and shows in your catalog)
DATABRICKS_CONFIG_PROFILE=<profile> npm run app:build --workspace @ux-builder/studio -- \
  --from ../../examples/apps/timesheets.umf.json \
  --studio https://<app>.databricksapps.com --replace --publishable [--expert]
```

The script works through these steps:

1. Creates the app.
2. Builds it in six batches (records; roles and rules; actions; screens;
   samples; checks). UMF validates each batch as a version.
3. Confirms the studio holds exactly the artifact.
4. Runs the app's checks in the studio.
5. Reads each sample person's view.
6. Reads what the app needs from the host and its release plan.

With `--expert`, it also asks the App Expert, using its real model, to build
the app from the artifact's use case in a browser signed in as you. It then
reports whether the result is valid and whether its checks pass.

## Connections, secrets and the host

The host is where the studio runs. It is described by a Batten host profile,
a `batten.host` UMF document (`apps/studio/deploy/hosts/*.host.umf.json`),
which names the provider for each requirement of the studio's own
`batten.application` document (`apps/studio/deploy/studio.application.umf.json`):

| Requirement (Batten capability) | Local | Databricks |
|---|---|---|
| `app-data` (`batten.data.relational`) | PGlite or Postgres | Lakebase |
| `governed_data` (`batten.data.catalog`) | the sample organisation's stand-in | Unity Catalog, read as each person |
| `secrets` (`batten.secrets`) | files under the data folder | the workspace secret scope `uxstudio-apps` |
| `connections` (`batten.network.egress`) | this machine | the app's egress |
| `model` (`batten.model`) | Anthropic, OpenAI or scripted | model serving |
| `browser` (`batten.browser`) | Playwright's Chromium | a Chromium build bundled with the app |
| `storage` (`batten.storage.objects`) | a folder under the data folder | the Unity Catalog volume `dev.uxstudio.uxstudio_files` (the app's `files` resource) |

Sign-in is the host's identity: the sample organisation locally, the
workspace's forwarded identity and groups on Databricks.

Each app's needs follow from its definition:

- its own records need relational data;
- its catalog sources need governed data, read as each person;
- each declared secret is a secret purpose;
- each connection needs network egress to its host;
- roles tied to organisation groups need sign-in with groups.

The studio writes these needs as a `batten.application` document
(`GET /api/apps/:id/batten-application`), in the layout Batten's Databricks
Apps host admits, and lists what Batten can't express yet. For people, the
same needs are rows (`GET /api/apps/:id/needs`), each with a status on this
host: ready, missing, or declared. A required need that is missing blocks
publishing.

The app's **Services** panel shows each need under the Batten service it
uses, with the provider that answers it on this host, the services the app
could also use, and what Batten offers that the studio doesn't build with
yet. The studio's **Services** page lists every capability in Batten's
inventory the same way (`GET /api/services`). The App Expert works from the same lists: it
builds with the services apps can use, and when a need calls for a service the
studio can't build with yet, it says so rather than imitating it.

Secrets are set in the app's **Services** panel and go straight to the
host's secret store. The studio never shows them again, the definition never
holds them, and the App Expert cannot set them.

A connection behaves differently on sample data and on live data:

- **On sample data** (drafts, previews, checks), every operation answers with
  its declared sample. Nothing calls out.
- **On live data** (a release), requests go only to the connection's own host,
  over https, signed in with the host's secret for the app. Each request has a
  timeout and a size limit, and one run imports at most 256 rows.

## What is not configuration

An app's notices, its use and its lifecycle (archived, restored, purged) are
its host's operational state, kept beside its sharing and releases, never in
its definition: they change without a release, and every release shows them.
