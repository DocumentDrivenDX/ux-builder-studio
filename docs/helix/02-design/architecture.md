---
ddx:
  id: architecture
  authoring:
    home: repo
---

# Architecture

> Backfilled 2026-12-02 from `README.md`, `docs/`, `apps/studio/deploy/databricks/app.yaml`,
> `apps/studio/scripts/*-databricks.mjs` and `apps/studio/server/*`. It describes the
> system as it is, including where it departs from ADR-002. It is not a design for
> changes.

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

```mermaid
graph TB
    B[Builder / app user] -->|HTTPS| S[UX Builder Studio]
    S -->|sign-in, SCIM, catalog, SQL as the person| W[Databricks workspace]
    S -->|Postgres| L[(Lakebase)]
    S -->|OpenAI-compatible| M[Model serving endpoint]
    S -->|HTTP| X[Other services]
```

## Level 2: Container Diagram

| Container | Technology | Responsibilities | Communication |
|-----------|------------|------------------|---------------|
| Studio UI | Vite build of `apps/studio/src`, ux-builder widgets | Studio screens; renders apps with `packages/app-runtime` | HTTPS to the API, WebSocket to the realtime server |
| API server | Node 22, `server/main.mjs` | Sign-in, session and catalog access, apps, releases, brand capture | HTTP |
| Realtime server | `@ouispec` realtime, Valkey/Redis | Rooms between tabs and the agent | WebSocket, Redis |
| Agent worker | `@ouispec/agent-worker` 0.25.2 | The App Expert's turns and tool calls | HTTP (loopback), model API |
| UMF worker and SDK | `umf-worker.mjs`, UMF Linux SDK `0.10.10` | Validates every change; deploys app tables | process |
| State and app data | PostgreSQL 18 (Lakebase when deployed; embedded or `DATABASE_URL` locally) | The studio's records and each app's tables | Postgres |
| Catalog | Unity Catalog through a SQL warehouse (or a stand-in under `STUDIO_AUTH=local`) | Tables a reporting or data-management app reads and changes | HTTPS, SQL |

```mermaid
graph TB
    UI[Studio UI] --> API[API server]
    UI --> RT[Realtime server]
    API --> UMF[UMF worker]
    API --> PG[(PostgreSQL / Lakebase)]
    API --> CAT[Unity Catalog via SQL warehouse]
    RT --- REDIS[(Valkey)]
    RT --> AGENT[Agent worker]
    AGENT --> MODEL[Model serving endpoint]
```

## Diagram: the parts and what they call

![The studio and what it talks to](../visuals/studio-context.svg)

*What is the studio made of, and what does it depend on? The studio calls four of the organisation's own services: sign-in, catalog, model and database.* [Text version](../visuals/studio-context.md) · [Source](../visuals/src/studio-context.json)

## Module Boundaries

**Source Applicability**: source; the repository holds the studio's code, and the boundaries below are the README's repository map.

| Module | Responsibility / Owned Types | Public API | Allowed Dependencies | Forbidden Dependencies |
|--------|------------------------------|------------|----------------------|------------------------|
| `apps/studio` | Server and UI | HTTP API, UI | `packages/*`, `vendor/ux-builder` | Not stated |
| `packages/app-definition` | `umf.app`, `umf.ux`, `umf.connect` vocabularies (the app profile also requires UMF's own `umf.actions`), expression language, engine, checks, typed operations | Package exports | UMF | Not stated |
| `packages/app-runtime` | Renders a definition with ux-builder widgets and patterns only | Package exports | `packages/app-definition`, ux-builder | Not stated |
| `apps/studio/deploy/hosts` | Batten host profiles: where data, catalog, secrets, model, calls out and sign-in come from | JSON profiles | Batten CONTRACT-004 | Not stated |

**Integration Owners**: Databricks calls are in `server/auth.ts`, `server/catalog/unity.ts`, `server/host.ts`, `server/db.ts`, `server/agent/model.ts`; credentials come from `server/databricks.ts`.

**Construction Policy**: not stated in the sources; the agent's model is built once at start-up by `pickModel()` in `server/agent/model.ts`.

**Boundary Check**: `npm run check` (typecheck, tests, OUI manifest) is the shared command. It has no rule on which module may call the workspace or use `serviceToken()`; ADR-002 asks for one.

## Level 3: Identity and credentials (the part ADR-002 governs)

| Call | Identity today | Identity required (ADR-002) |
|------|----------------|-----------------------------|
| Who is the person, their groups | Their forwarded token, SCIM `/Me` (`auth.ts`) | Same |
| Catalog and SQL reads and changes | Their forwarded token (`catalog/unity.ts`) | Same |
| App Expert model calls | The person (`agent/model.ts`, per turn through OUI's `modelFactory`) | The person |
| Start-up model health check | None: not called for the Databricks model (`agent/index.ts`) | None: no call without a person |
| App connection secrets (write, and read for live calls) | **Service principal** (`host.ts`) | The person, or a listed exception |
| Identity in `databricks-cli` mode | The signed-in CLI user's token from `serviceToken()`, which is the app's principal when `DATABRICKS_CLIENT_ID` and `_SECRET` are set (`auth.ts`, `databricks.ts`) | The person; a developer-machine mode only |
| Lakebase connection | **Service principal** (`db.ts`) | Exception M1, pending confirmation |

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
| Observability | Not specified. App stdout and HTTP access lines are captured by the platform; server errors for the model are only surfaced as a banner; no frontend error capture. | observed 2026-12-02 |

## Decisions and Tradeoffs

- [ADR-001](adr/ADR-001-apps-are-umf-configuration.md): an app is its UMF definition.
- [ADR-002](adr/ADR-002-act-as-the-signed-in-user.md): act as the signed-in user; service principals for a defined maintenance list only.
