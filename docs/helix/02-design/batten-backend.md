---
ddx:
  id: batten-backend
  authoring:
    home: repo
---

# How Batten is an app's backend

> Written from Batten's `main` (`a8ae3a9`, 2026-12-12): `packages/batten/src/batten/capabilities/_hooks.py`,
> `docs/services.json`, CONTRACT-003, CONTRACT-015, CONTRACT-030, ADR-009, SD-002 and
> SD-003. The studio's side comes from `apps/studio/server/*` and
> `packages/app-definition`. [Architecture](architecture.md) says what the studio runs
> today; this page explains what Batten does for an app, what a hook is, and what each
> part of the studio would look like with Batten as its backend.

Every diagram here is a `umf.visual` document in [`../visuals/src`](../visuals/src).
Each has a text version beside it.

## Who's who

| Role | Who it is | What they decide |
|---|---|---|
| **Builder** | The person making the app in the studio | What the app is: its records, screens, actions, rules |
| **App owner** | The person responsible for a released app | Who may use it, which release they get |
| **App user** | Anyone using the released app | Nothing about how it runs; they just use it |
| **Operator** | Whoever runs the Batten host the app lives on: on a laptop, the person who started it; on Databricks, the workspace's platform administrators | What the app is allowed to touch in the real world |

The operator answers for the machine, not for any one app. Batten makes them approve
everything an app can reach outside its own tables:

- which provider answers each need (this PostgreSQL, that secret scope);
- which outside hosts an app may call, and which secret it may send there;
- which model, notification channel or job identity it may use;
- any hook code, which they install and review;
- each deployment plan before it changes live tables.

An app's release can ask for these things but can't grant them to itself. That split is
what makes it safe to run an app someone else built.

## The short version

- **An app gives Batten declarations, not a server.** The app's UMF document says what
  records and tables it has, who may see which rows, and which operations (named
  actions) exist. Batten's composition says which capabilities it needs, such as
  secrets, outbound calls, a model or scheduled jobs.
- **The Batten host is the server.** It reads those declarations, makes the tables,
  and serves each operation at `POST /api/operations/{name}`. On every call it checks
  who is calling and whether they may, keeps an audit record, runs the declared
  command against the tables, and returns an outcome.
- **Real services come from the operator, not the app.** A host profile binds each
  capability to a provider: PostgreSQL or Lakebase for tables, a secret store, an
  egress transport, Databricks Jobs, and so on. The same release runs locally and on
  Databricks because only the profile changes.
- **A hook is the one place where code runs.** It is a function the operator installs
  for one named operation. The host calls it with the call, a context and `proceed`.
  The context is the only way it reaches a capability.
- **Batten wants as few hooks as possible.** Its direction (SD-003) is to declare
  more: effects (CONTRACT-030), projections, conversations and workflows. Hooks are
  for what declarations can't say yet.

## What an app is, to Batten

![What an app is, to Batten](../visuals/batten-app-parts.svg)

*What does an app hand Batten, what does the operator add, and what does the host build
from them? The app brings declarations only. Code (hooks) and the real services come
from the operator's side, so a release can never install code or choose its own
credentials.* [Text version](../visuals/batten-app-parts.md) · [Source](../visuals/src/batten-app-parts.json)

The release is the portable half. A `.bab` bundle (CONTRACT-015) is a ZIP of the exact
UMF bytes and a manifest. Its second version adds a digest-pinned `prepared.json`, a
Node `worker.mjs`, and the app's browser files (`app.js`, `app.css`). That worker is
the app's own action logic. It is a pure function: it gets a snapshot of the rows and
returns a read result or a typed row change. It has no capabilities.

Batten is Python, and its table compiler, Weft, is Rust built into a Python package. It
starts Node only for this worker. A studio app's actions mean what the studio's engine
says they mean, and that engine is JavaScript. The studio builds `worker.mjs` from
`packages/app-definition` (`local-postgres-worker.mjs` calls its `indexDefinition` and
`execute`). Batten keeps the parts that must be trusted: who the caller is, the
PostgreSQL connection, the SQL, the transaction and the receipt. The worker only
decides which rows change. Batten runs it only on the local host, only after the
operator admits that exact worker by its digest.

The operator's half is per host:

- the **host profile**, which binds each capability to a provider;
- the **environment**, which lists the people, their grants and the release in use;
- the **hook code**, if the app names any hooks.

On Databricks the release lists hook names only, and the operator passes the code as
`DatabricksBindings.hooks`. The two sets must match exactly, so a hook can't be added
or dropped without a newly approved descriptor (SD-002).

## One call, step by step

![How Batten serves one operation](../visuals/batten-request-path.svg)

*What happens, step by step, when the browser calls an app's operation on a Batten host?
The host does identity, permission and audit on every call. With no hook, it goes
straight to the declared command. A hook is the only place code runs, and the only way
it reaches a capability is the context the host hands it.* [Text version](../visuals/batten-request-path.md) · [Source](../visuals/src/batten-request-path.json)

Most operations never reach step 5. "Add a time entry", "approve an invoice" or "list
my projects" is a declared UMF command, and the host runs it with the row rules
applied. An app built in the studio should be all calls like these.

## What a hook is

A hook is an async Python function with this signature:

```python
Hook = Callable[[OperationCall, Context, Proceed], Awaitable[OperationOutcome]]
```

- **`call`** is the operation call: its name, inputs, idempotency key, and the actor.
- **`context`** is bound to this call's scope. Each method returns a client for one
  capability, already limited to what the operator approved for this app:
  `secrets()`, `egress()`, `models()`, `jobs()`, `browser()`, `notify()`,
  `messaging()`, `realtime()`, `assets()` (platform assets), `catalog()`,
  `ontology()`, `services()`, `vectors()` and `graph()`.
- **`proceed()`** runs the declared operation underneath. A hook may call it once,
  after its own work, or not at all (for example, to refuse).

The host has already admitted the call, checked identity and opened the audit record
before the hook runs. It still applies its timeout and failure handling afterwards.
A hook can't skip the permission check, and it can't reach a capability the app didn't
declare and the operator didn't bind.

**Who writes it.** The operator installs and reviews hook code. The release never
carries it. For the studio, we are the operator of the studio's own host, so the
studio's hooks would be reviewed code in the studio's host setup, not in any app's
release.

**What hooks can't do today.** These come from Batten's own service inventory
(`docs/services.json`):

| Limit | Effect on us |
|---|---|
| TypeScript hooks run on the local host only (#42). They reach calls out, storage and jobs, not the model, the browser, notifications or realtime, and need Node 25 for their network to be closed. | The studio's logic is JavaScript: the hooks it needs first can be written, for development only. |
| Hooks can't wrap an execution with request-scoped selection, which Batten's generated table binding has. | Whether an operation can take a hook depends on how the host serves its tables. Check it for the studio's profile. |
| On Databricks, a background run can't start from a hook until a durable permission ledger exists. | Runs start only from schedules or an operator there. |
| The bundled Node worker has no capabilities and can't be started as a run. | Batten runs our JavaScript, but only as pure row logic. |

## Two kinds of app on Batten

**Apps built in the studio should need no code.** The time tracker, school manager and
the rest are records, tables, row rules, operations, schedules and connections. Their
remaining gaps on Batten are declarations Batten has not built yet, not hooks:

- calling a connection and importing its answer, and sending a message from an action
  (effects, CONTRACT-030, proposed);
- an action that changes several rows: Batten's local host does it (#35, #36); the
  studio doesn't prepare apps for that profile yet;
- an in-app inbox (records plus realtime, or a Batten construct).

**The studio itself is different.** It is a builder. Saving a version means applying
typed edits to a UMF document and validating it. Running checks means running an app's
actions on sample data. Publishing means planning a migration. Capturing a brand means
rendering a website and measuring its colours. None of that is a table write, so on
Batten each of those operations needs a hook. The studio would be the first Batten app
whose hooks do real work.

## The seven parts of the studio, today and on Batten

Each pair shows what the studio's own Node server does today, then the same job with
the studio as a Batten app. Steps Batten can't do yet are drawn as placeholders, and
each diagram lists its gaps below it.

### Saving a change to an app

![Today: saving a change to an app](../visuals/area-definition-today.svg)

*What happens today when the builder or the App Expert changes an app?* [Text version](../visuals/area-definition-today.md) · [Source](../visuals/src/area-definition-today.json)

![On Batten: saving a change to an app](../visuals/area-definition-batten.svg)

*How would saving a change work with the studio as a Batten application?* [Text version](../visuals/area-definition-batten.md) · [Source](../visuals/src/area-definition-batten.json)

**Gaps:** Batten has no UMF validation a hook can call. `batten.umf`, its UMF validation
module, is designed but not built: it appears in the module table of Batten's
`docs/helix/02-design/architecture.md`, as the `novirhyza-batten-umf` package in ADR-003,
in ADR-008, and as `umf-validation` ("designed", "not built") in `docs/services.json`.
It is planned for the host's own validation of an app it admits, using UMF's public
validator, and not as a capability on a hook's context. Batten also applies table deployments only as an operator's planned step, never on every
change to a draft.

### Running an app's checks

![Today: running an app's checks](../visuals/area-checks-today.svg)

*What happens today when the app's checks run?* [Text version](../visuals/area-checks-today.md) · [Source](../visuals/src/area-checks-today.json)

![On Batten: running an app's checks](../visuals/area-checks-batten.svg)

*How would the checks run with the studio on Batten?* [Text version](../visuals/area-checks-batten.md) · [Source](../visuals/src/area-checks-batten.json)

**Gap:** hooks and a run's function are Python, and the engine that runs an app's
actions (`packages/app-definition/src/checks.mjs`) is JavaScript. Batten already runs
that kind of engine as the bundled worker, but the worker can't be started as a run or
call capabilities.

### Publishing a release

![Today: publishing a release](../visuals/area-publish-today.svg)

*What happens today when someone publishes an app?* [Text version](../visuals/area-publish-today.md) · [Source](../visuals/src/area-publish-today.json)

![On Batten: publishing a release](../visuals/area-publish-batten.svg)

*How would publishing work, with Batten hosting each released app?* [Text version](../visuals/area-publish-batten.md) · [Source](../visuals/src/area-publish-batten.json)

**Gaps:** migrations with data steps, alpha/beta/GA channels, one host serving many
apps, and the platform-assets call a hook would make. Bundles already run on the local
host and on Databricks Apps (Batten #13). A release whose actions make several changes
needs the studio to prepare it for Batten's profile `/2` (#35, #36).

### The App Expert and its files

![Today: the App Expert](../visuals/area-expert-today.svg)

*How does the App Expert work today?* [Text version](../visuals/area-expert-today.md) · [Source](../visuals/src/area-expert-today.json)

![On Batten: the App Expert](../visuals/area-expert-batten.svg)

*What would the App Expert need from Batten?* [Text version](../visuals/area-expert-batten.md) · [Source](../visuals/src/area-expert-batten.json)

**Gaps:** `batten.model` version 1 is text only, with no streaming and no tools. The
declared conversation in SD-003 is not designed yet. OUI's agent worker and rooms have
no Batten equivalent.

### Connections and secrets

![Today: an app's connection and its secret](../visuals/area-connect-today.svg)

*How does an app call another service today, and where is its secret?* [Text version](../visuals/area-connect-today.md) · [Source](../visuals/src/area-connect-today.json)

![On Batten: an app's connection and its secret](../visuals/area-connect-batten.svg)

*How would an app's connection work on Batten?* [Text version](../visuals/area-connect-batten.md) · [Source](../visuals/src/area-connect-batten.json)

**Gaps:** an app with no code needs declared effects (CONTRACT-030, proposed) to call a
connection and import its answer. Today only a hook can. Batten also has no way for a
person to set a secret's value from the app: values are the operator's to bind.

### Schedules and messages

![Today: a schedule and its messages](../visuals/area-schedules-today.svg)

*How does a schedule fire and send messages today?* [Text version](../visuals/area-schedules-today.md) · [Source](../visuals/src/area-schedules-today.json)

![On Batten: a schedule and its messages](../visuals/area-schedules-batten.svg)

*How would a schedule and its messages run on Batten?* [Text version](../visuals/area-schedules-batten.md) · [Source](../visuals/src/area-schedules-batten.json)

**Gaps:** sending from a declared action needs effects (CONTRACT-030). Several row
changes in one action is in Batten (#35, #36), not used by the studio yet. An in-app inbox is not a Batten construct;
it could be records plus realtime.

### Brand capture

![Today: capturing a brand from a website](../visuals/area-brand-today.svg)

*How does brand capture work today?* [Text version](../visuals/area-brand-today.md) · [Source](../visuals/src/area-brand-today.json)

![On Batten: capturing a brand from a website](../visuals/area-brand-batten.svg)

*How would brand capture work on Batten?* [Text version](../visuals/area-brand-batten.md) · [Source](../visuals/src/area-brand-batten.json)

**Gaps:** `batten.browser` version 1 renders only hosts the operator approved, not one a
person types. The colour analysis is JavaScript, and hooks are Python. (The requirements
document's PDF no longer needs a server: the browser prints it.)

## Why a draft PR to Batten for TypeScript hooks

Four of the seven parts need studio code to run in a hook: saving, checks, publishing
and brand capture. That code is JavaScript today, in one library,
`packages/app-definition`. A hook runs only on the Batten host, never in the browser.
But this library is used on both sides:

- **The server** runs apps with it: `runChecks`, `runAction`, `runDataStep`,
  `connectorHandlers`, `renderMessage`.
- **The browser** reads and describes apps with it: `indexDefinition` (how a definition
  is read), `parseRule` (what a rule means), `appDiagrams`, `prdOf`, `describeWhen`.

The running half is built on the reading half. So the question is which language the
studio's hooks are written in.

**Option A: write the studio's hooks in Python.** This works with Batten as it is,
once the local host opens a scope on HTTP calls. The running half moves to Python, and
it needs its own Python copy of the reading half. The browser keeps the JavaScript
reading half. Two copies of "how a definition is read and what a rule means" must then
agree. If they drift, the rules panel shows one thing and the checks enforce another.

**Option B: let Batten run TypeScript hooks.** Batten's own design already allows
this. CONTRACT-003 says *"Local Python/TypeScript hooks and controls MAY add detailed
behavior using language standard facilities and the selected platform's public APIs."*
ADR-009 and FEAT-002 (UI-10) say the same, and Batten's concerns list "local
Python/TypeScript hooks" as something to preserve. The runtime has built only the
Python half. A PR here would build what Batten has already decided, not a new idea.

**What argues against B.** A hook runs inside the host's process with a context bound
to the call's scope. A JavaScript hook runs in a Node process, so the context must
cross a process boundary and keep the same scope, audit, timeout and permission rules.
That is real work for Batten, and its maintainers may want declarations (CONTRACT-030)
to shrink the need first. It also matters mostly to the studio: apps built in the
studio should need no hooks at all.

**Recommendation.** Open the draft PR for B, scoped narrowly:

1. Batten already starts Node for the bundled worker (`AppWorkerPostgres` runs
   `worker.mjs`). Extend that path so an operator-installed TypeScript hook receives the
   same `Context` as a Python hook, with each capability call sent back to the host
   over the worker's channel and checked there. Nothing in the hook touches a provider
   directly.
2. Let a background run's function be a TypeScript hook, so checks can run as a run.
3. Keep every existing rule: the release names hooks, the operator supplies the code,
   CONTRACT-003's digest and dependency rules apply, and no new third-party library is
   allowed without approval.

**Since built in Batten.** B's first slice is merged (#42), with hooks in a bundled app
(#43) and inputs a hook worked out (#41). So is the second, smaller change either way
needed: the local host's HTTP route opens an execution scope for each call (#37), so hooks
run on browser calls locally. The studio uses none of it yet.

## Getting there locally

The target setup is: run the studio's Vite app, and have every API call, database
interaction and service answered by a running Batten host. In that setup the studio is
a Batten app. Its UMF document declares the studio's own records (apps, versions,
releases, captures, conversations) and operations. Vite proxies `/api` to the host, and
the host profile binds the studio's local providers. The studio's Express server
shrinks to nothing, except where a gap has no Batten answer yet. Each such gap is
listed above and gets a draft PR to Batten.

The steps, in order:

1. Done: `vendor/batten` is on Batten's `main`.
2. Done: the two hook changes above are merged (local HTTP scope; TypeScript hooks).
3. Write the studio's own UMF document and host profile, and start the host with
   `npm run dev`.
4. Move each part of the studio onto Batten operations, simplest first: plain records
   first, then the parts that need hooks.
