---
ddx:
  id: architecture
  authoring:
    home: repo
---

# Architecture

> Written from `README.md`, `docs/`, `apps/studio/deploy/` (the host profiles and
> `studio.application.umf.json`), `apps/studio/scripts/*-databricks.mjs` and
> `apps/studio/server/*`. It describes the system as it is, including where it departs
> from ADR-002 and from the rule that every backend need is met by Batten (see
> [Batten boundary](#batten-boundary)). It is not a design for changes.

Every diagram here is a `umf.visual` document in [`../visuals/src`](../visuals/src),
drawn by `@ux-builder/visuals` (see [the visuals README](../visuals/README.md)).
Change the source JSON, never the SVG.

## Scope

The studio server and UI, the packages it renders and validates apps with, and the
deployment as a Databricks App. Outside it: UMF, Batten, ux-builder and OUI (separate
projects this one builds on), and the Databricks workspace itself.

## Level 1: System Context

| Element | Type | Purpose | Protocol |
|---------|------|---------|----------|
| Builder | User | Describes an app to the App Expert and edits it | HTTPS |
| App user | User | Uses a released app; sees only what the catalog allows them | HTTPS |
| Databricks workspace | External | Sign-in and groups, Unity Catalog, SQL warehouse, Lakebase, secret scope, model serving | HTTPS, SQL, Postgres |
| Model serving endpoint | External | The App Expert's model (`STUDIO_MODEL=databricks:<endpoint>`) | HTTPS, OpenAI-compatible API |
| Other services | External | Targets of an app's `umf.connect` connections | HTTP |


## Level 2: Container Diagram

| Container | Technology | Responsibilities | Communication |
|-----------|------------|------------------|---------------|
| Studio UI | Vite build of `apps/studio/src`, ux-builder widgets | Studio screens; renders apps with `packages/app-runtime` | HTTPS to the API, WebSocket to the realtime server |
| Studio server | Node 22, Express (`server/main.ts`, `server/api.ts`) | Every route and service: sign-in, apps, releases and migrations, sharing, teams and library, catalog access, schedules and messages, brand capture, the requirements document, usage, notices, lifecycle | HTTP, server-sent events |
| Headless Chromium | Playwright (local), a bundled Chromium (Databricks App) | Brand capture | child process |
| Object storage | A folder (local), a Unity Catalog volume (Databricks) | Files people give the App Expert | in-process, Files API |
| Realtime server | `@ouispec` realtime, Valkey/Redis | Rooms between tabs and the agent | WebSocket, Redis |
| Agent worker | `@ouispec/agent-worker` 0.58.0 | The App Expert's turns and tool calls | HTTP (loopback), model API |
| UMF worker and SDK | `umf-worker.mjs`, UMF Linux SDK `0.10.10` | Validates every change; deploys app tables | process |
| State and app data | PostgreSQL 18 (Lakebase when deployed; embedded or `DATABASE_URL` locally) | The studio's records and each app's tables | Postgres |
| Batten local host | `batten run` (Python), started by `npm run batten:local` | Runs one published app as a trial before Databricks; nothing else | process |
| Catalog | Unity Catalog through a SQL warehouse (or a stand-in under `STUDIO_AUTH=local`) | Tables a reporting or data-management app reads and changes | HTTPS, SQL |


## Diagram: the parts and what they call

![What the studio runs, and where Batten is](../visuals/studio-context.svg)

*Which processes make up the studio, what do they call, and which of them is Batten? Every process in the studio is its own Node code. Batten's host runs only in the local trial of a published app.* [Text version](../visuals/studio-context.md) · [Source](../visuals/src/studio-context.json)

## Module Boundaries

**Source Applicability**: source; the repository holds the studio's code, and the boundaries below are the README's repository map.

| Module | Responsibility / Owned Types | Public API | Allowed Dependencies | Forbidden Dependencies |
|--------|------------------------------|------------|----------------------|------------------------|
| `apps/studio` | Server and UI | HTTP API, UI | `packages/*`, `vendor/ux-builder` | Not stated |
| `packages/app-definition` | `umf.app`, `umf.ux`, `umf.connect` vocabularies (the app profile also requires UMF's own `umf.actions`), expression language, engine, checks, typed operations | Package exports | UMF | Not stated |
| `packages/app-runtime` | Renders a definition with ux-builder widgets and patterns only | Package exports | `packages/app-definition`, ux-builder | Not stated |
| `apps/studio/deploy/hosts` | Batten host profiles: where data, catalog, secrets, model, calls out and sign-in come from | JSON profiles | Batten CONTRACT-004 | Not stated |

![Inside the studio server](../visuals/studio-server-modules.svg)

*What does the studio's own server do, and where does it keep it? One Express process holds every route and every service, and keeps its state in its own database, data folder, object store and secret store.* [Text version](../visuals/studio-server-modules.md) · [Source](../visuals/src/studio-server-modules.json)

**Integration Owners**: Databricks calls are in `server/auth.ts`, `server/catalog/unity.ts`, `server/host.ts`, `server/db.ts`, `server/agent/model.ts`; credentials come from `server/databricks.ts`.

**Construction Policy**: not stated in the sources; the agent's model is built once at start-up by `pickModel()` in `server/agent/model.ts`.

**Boundary Check**: `npm run check` (typecheck, tests, OUI manifest) is the shared command. It has no rule on which module may call the workspace or use `serviceToken()`; ADR-002 asks for one.

## Batten boundary

**Rule**: every backend and service need is met by Batten. The studio's own server code
is allowed only where Batten has no service for the need yet, and each such gap has a
draft pull request to Batten to create or extend the service or contract.

[How Batten is an app's backend](batten-backend.md) explains what the host does on
each call, what a hook is, and each part of the studio today and on Batten.
[Moving the studio's backend onto Batten](studio-on-batten-plan.md) maps all 101 server
routes to Batten and sets the order of work.

**Today**: the studio declares its needs and each app's needs in Batten's documents
(`batten.application`, `batten.host`), but none of its host profiles binds a Batten
provider. Every binding is the studio's own adapter (`uxbs.*`, `playwright.chromium`) or
a direct platform service (`databricks.*`):

| Requirement (`deploy/studio.application.umf.json`) | Local profile | Databricks profile |
|---|---|---|
| app-data | `uxbs.postgres` | `databricks.lakebase` |
| governed_data | `uxbs.local-catalog` | `databricks.unity-catalog` |
| secrets | `uxbs.file-secrets` | `databricks.secret-scope` |
| storage | `uxbs.objects.local` | `uxbs.objects.volumes` |
| model | `uxbs.model-provider` | `databricks.model-serving` |
| connections | `uxbs.machine-network` | `databricks.apps.egress` |
| browser | `playwright.chromium` | `sparticuz.chromium` |

Batten's providers are Python and run in Batten's host; the studio is a Node process, so it
carries its own copies of the contracts it uses (`server/objects.ts` says so). Batten's
runtime is used only by `npm run batten:local`, to try one app.

![Who answers each backend need today](../visuals/batten-boundary.svg)

*For each thing the studio's backend does, which Batten capability covers it, and does Batten's runtime answer it today? The studio writes its needs in Batten's documents, but its own Node code answers every one of them.* [Text version](../visuals/batten-boundary.md) · [Source](../visuals/src/batten-boundary.json)

**Needs Batten already has a service for** (the studio's own code here breaks the rule and
is to be replaced, with no Batten change needed for the capability itself):
relational data, identity, governed data, secrets, network egress, scheduled jobs and
background runs, notifications and messaging, object storage, realtime. The studio's own
records (releases and channels, sharing, teams, the library, notices, conversations) are
data, kept through relational data and object storage, not services of their own.

**Gaps: no Batten service or contract covers the need yet** (each needs a draft pull
request to Batten; the status column says which exist):

| Gap | What the studio does meanwhile | Batten pull request |
|---|---|---|
| A Node host using Batten's services (or the studio's server running as a Batten application) | Its own Node adapters of each contract | To open |
| One host for many apps: a binding per app, written when an app is published | The studio's own profile binds its needs, and each app's are met through it | To open |
| `batten.browser`: render a public address a person types (and, only if PDFs must be made with no person present, a document the application supplies, which is out of CONTRACT-025 version 1) | Playwright Chromium in the studio server: brand capture | To open |
| `batten.model`: streaming and tool use (version 1 is text only) | OUI's agent worker calls the model | To open |
| Live data migrations with data steps | `migrate.ts`, `data-steps.ts` | To open ([proposal 1](../../upstream-proposals.md)) |
| Several row changes in one action | The studio's engine | [#35](https://github.com/DocumentDrivenDX/batten/pull/35) design, [#36](https://github.com/DocumentDrivenDX/batten/pull/36) slice 1 |
| Destroying an app's assets | `lifecycle.ts` purge | To open ([proposal 3](../../upstream-proposals.md)) |
| Usage records for an app's host | `usage.ts` | To open ([proposal 4](../../upstream-proposals.md)) |
| Groups as principals on the Databricks host | `auth.ts` reads groups from SCIM | To open |
| A person's own account on another service (OAuth sign-in per person, tokens kept per person) for an app's `umf.connect` connections | `person-connections.ts`: the sign-in, the callback and the tokens, in the studio's secrets | draft [#153](https://github.com/DocumentDrivenDX/batten/pull/153) (design, SD-021) |
| Reading a service's answer page by page, calling an operation once per value, and requests built from the person's rows | The studio's connector code (`packages/app-definition/src/connect.mjs`) | draft [#163](https://github.com/DocumentDrivenDX/batten/pull/163) (design, SD-026) |
| An app signing in to a service as itself with a signed token (a GitHub App installed in the organisation) | The studio's connector code (`jwt-exchange`) | draft [#164](https://github.com/DocumentDrivenDX/batten/pull/164) (design, SD-027) |
| Re-admitting the studio's records store on a rebuild when the records have descriptions (UMF writes them as table and column comments, which local re-admission refuses) | `scripts/batten-local.mjs` sets the old store aside and starts a new one from the sample rows | draft [#166](https://github.com/DocumentDrivenDX/batten/pull/166) (fix) |
| Undoing an action's run (the rows before and after, put back while unchanged since) | `undo.ts` keeps each run's changes for ten minutes in the server's memory; the engine's `undo.mjs` does the work | draft [#158](https://github.com/DocumentDrivenDX/batten/pull/158) (design, SD-025) |

Some things apps do need no new Batten service, only the studio's handler running where
Batten's would:

- **Files people bring in** (`umf.connect` imports with `file`: CSV, calendar `.ics`,
  JSON). The browser reads the file and sends its items in parts of 256; the import
  runs as an action like any other. On Batten it is the same `umf.connect` handler gap
  as imports and calls from services.
- **AI steps inside an app** (`umf.connect` asks). They call `batten.model`
  (CONTRACT-024) through an alias the app declares (structured output, a token
  limit), so the app's host needs a model binding. In the studio they run through
  `app-model.ts`, with an hourly token budget per app.

The vendored Batten (`vendor/batten`) is pinned behind the tip of its integration branch
(pull request #11's branch); the inventory above is read from that branch.

## Level 3: Identity and credentials (the part ADR-002 governs)

| Call | Identity today | Identity required (ADR-002) |
|------|----------------|-----------------------------|
| Who is the person, their groups | Their forwarded token, SCIM `/Me` (`auth.ts`) | Same |
| Catalog and SQL reads and changes | Their forwarded token (`catalog/unity.ts`) | Same |
| App Expert model calls | The person (`agent/model.ts`, per turn through OUI's `modelFactory`) | The person |
| An app's AI steps (`umf.connect` asks) | The person who ran the action (`app-model.ts`); a schedule's AI step on Databricks has no person and is refused in plain words | The person |
| An app's calls with a person's own account (`oauth2-user`) | That person's token on the other service, refreshed by the studio (`person-connections.ts`) | The person |
| Start-up model health check | None: not called for the Databricks model (`agent/index.ts`) | None: no call without a person |
| App connection secrets (write, and read for live calls) | **Service principal** (`host.ts`) | The person, or a listed exception |
| Identity in `databricks-cli` mode | The signed-in CLI user's token from `serviceToken()`, which is the app's principal when `DATABRICKS_CLIENT_ID` and `_SECRET` are set (`auth.ts`, `databricks.ts`) | The person; a developer-machine mode only |
| Lakebase connection | **Service principal** (`db.ts`) | Exception M1 (ADR-002) |

## Diagram: which identity each call uses

![Which identity each call uses](../visuals/identity-per-call.svg)

*For each call the studio makes to the workspace, whose identity does it use today, and whose does ADR-002 require? Two of six calls already act as the person; the rest are the work ADR-002 sets.* [Text version](../visuals/identity-per-call.md) · [Source](../visuals/src/identity-per-call.json)

## Deployment

| Component | Infrastructure | Instances | Scaling | Backup / Recovery |
|-----------|----------------|-----------|---------|-------------------|
| Studio | Databricks App, `node server/main.mjs`, port 8000, source built by `build-databricks.mjs` and uploaded by `deploy-databricks.mjs` | Not stated | Not stated | State in Lakebase (`STUDIO_STATE=database`); the app's disk does not last |
| Lakebase | A Postgres project, branch and endpoint | Not stated | Not stated | Not stated |
| Resources the app needs | `sql-warehouse` (CAN_USE), `postgres` (CAN_CONNECT_AND_CREATE; role needs CREATEROLE), `model` (CAN_QUERY); user scopes `sql`, `catalog.catalogs:read`, `catalog.schemas:read`, `catalog.tables:read` | n/a | n/a | n/a |

The deploy is `npm run deploy:databricks`: it checks the app has resources named
those and the scopes (not their permission levels), builds, uploads with `databricks workspace import-dir`, and runs
`databricks apps deploy`. The platform side (the app, its resources and scopes) is
created outside this repository.

## Data Flow

1. A person opens the app URL. The workspace proxy signs them in and forwards their
   token and identity headers; the API resolves who they are and their groups.
2. The builder sends a message. The agent worker takes the turn, calls the model, and
   operates the studio through the realtime rooms.
3. Each proposed change is a typed operation; the UMF worker validates it, and a
   release deploys the app's tables to PostgreSQL and runs the app's checks.
4. A reporting or data-management app reads or changes catalog rows with the using
   person's token, so grants, row filters and column masks apply.

## Quality Attributes

| Attribute | Requirement | Source |
|-----------|-------------|--------|
| Security | Catalog access is the person's; an app can narrow it, never widen it | `README.md` |
| Security | No model key leaves the workspace | `README.md` |
| Size | Every deployed file under the Apps 10 MB limit | `build-databricks.mjs` |
| Verifiability | An app's checks run before each release | `README.md` |
| Observability | Not specified. App stdout and HTTP access lines are captured by the platform; server errors for the model are only surfaced as a banner; no frontend error capture. | observed |

## Decisions and Tradeoffs

- [ADR-001](adr/ADR-001-apps-are-umf-configuration.md): an app is its UMF definition.
- [ADR-002](adr/ADR-002-act-as-the-signed-in-user.md): act as the signed-in user; service principals for a defined maintenance list only.
