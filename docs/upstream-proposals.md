# Proposals for Batten and UMF

UX Builder Studio hosts `umf.app` apps today. Where an app needs something
Batten or UMF doesn't define yet, the studio does it itself, in a way that
can move upstream unchanged. Each proposal below says what the studio needs,
what it does now, and what it asks the owners to consider. None changes
anything Batten or UMF already decided; each adds to them. The decisions are
the owners'.

## For Batten

### 1. Migration phases with data steps

**Need**: a release that changes an app's data model sometimes needs to change
the rows already there (fill a new field, move values to a new shape), once,
together with the model change.

**Today in the studio**: `umf.app` `dataSteps` declare those changes in UMF
expressions. When a release is published, the studio migrates the tables
(keeping every row) and makes each data step that hasn't been made, in the
same transaction, recording it in a `_data_steps` table in the app's schema.
A refusal publishes nothing. The release plan dry-runs the steps to show how
many rows each changes.

**Proposal**: Batten's platform assets gain migration phases (its listed gap
"no schema migration / migration phases"): before, the model change, after.
A data step is an "after" phase action, run once per environment, recorded by
the host, in the same transaction where the backend allows it. The studio's
`dataSteps` would be how a `umf.app` app declares them.

### 2. Running `umf.app` action steps on Batten's local host

**Need**: actions that change several rows in one transaction (bulk approve,
carry forward, duplicate with children), with values the host works out.

**Today in the studio**: such an action is a `umf.actions` action bound to the
handler profile `umf.app 0.1.0` (`handler: steps:<action id>`), with its
steps in the `umf.app` extension and its write and read frames declared as
usual ([ADR-003](helix/02-design/adr/ADR-003-action-steps-as-a-handler-profile.md)).
The studio prepares apps for the local host's profile `/1`, which applies exactly
one effect per action, so these apps are refused there today (`npm run
batten:local` reports it).

**In Batten since 2026-12-09** (#35, #36): profile `umf.app.local-postgres/2`
applies an ordered list of effects in one transaction. The studio's worker already
returns such a list. What is left is on the studio's side: preparing apps for `/2`
and testing their steps there.

**Proposal**: Batten's host runs a handler profile it is given an executor
for, inside the action's transaction and frames. The studio's engine
(`carryOut` in `@ux-builder/app-definition`) is one such executor, with its
row limits (256 a step for actions, 10,000 for data steps).

### 3. Destroy

**Need**: retiring an app for good, with everything it holds.

**Today in the studio**: the owner archives an app (read-only, out of the
catalog, after a notice to its people), and once nobody has used it for an
idle period, purges it by typing its id. The studio drops the app's schemas
and exactly the database roles UMF's table deployment made for them, its
secrets, usage records and notices, and logs the purge.

**Proposal**: Batten's platform assets gain a destroy operation (its listed
gap "removing an app retains its assets"), with the host deciding when it is
allowed. The studio's archive-then-idle rule would be one such policy.

### 4. Usage records

**Need**: builders see how many people use an app and on which release;
owners see who.

**Today in the studio**: visits (again after half an hour away) and successful
actions, per person, day and release, in `studio.app_usage`.

**Proposal**: Batten's host diagnostics record per-application use in the same
shape, so any host can answer "who uses this, how much, on which release".

### 5. Object storage from a Node host

**Need**: the studio keeps files people attach in conversations in the host's
object storage. It declares `batten.storage.objects/1` and binds it on each
host ([ADR-004](helix/02-design/adr/ADR-004-conversation-files-in-object-storage.md)).

**Today in the studio**: two TypeScript adapters keep to CONTRACT-006 for
read, stat, write (create-only), delete and list, over a local folder and a
Unity Catalog volume through the Files API. The volume adapter has run on a
workspace.

**Proposal**: a way for a Node host to use Batten's providers (a remote
surface, or a TypeScript port Batten owns), and the volume adapter's behaviour
as evidence for `batten.databricks.volumes` qualification.

## For UMF

### 6. Move `umf.app` into UMF

`umf.app` (roles, derived values, access rules, sample data, checks, action
steps, data steps, catalog sources, the app's backlog and its product section) is a UMF extension package registered by
the studio, as umf-visual registers `umf.visual`. It is general to any app
host. Proposal: UMF takes ownership of the package and its semantics, with the
studio as its first host and its test suite as the conformance tests.

The product section (`umf.app` `product`: summary, problem, goals, metrics,
non-goals, personas, segments, needs, constraints, dependencies, risks and
success criteria) and each backlog requirement's `ref` and `area` follow
HELIX's PRD template, so any host can write an app's PRD from the app
(`prdOf`, `prdMarkdown`; [FEAT-022](helix/01-frame/features/FEAT-022-requirements-document.md)).
They move with the package.

## For ux-builder

### 7. A brand kit pinned by version in `umf.ux`

**Need**: an app that wears a shared brand kit keeps the version it was
designed with, and is offered newer ones rather than changed silently.

**Today in the studio**: `umf.ux` `look` names the kit (`brandKit`) and the
version it wears (`brandKitVersion`, an integer from 1). Kits live in the
studio's library, kept for a person, a team or the organisation, each with
numbered versions ([ADR-007](helix/02-design/adr/ADR-007-library-assets-are-scoped-and-versioned.md)).
The studio saves every look with a version; an older look with none wears the
newest version the app's owner may see.

**Proposal**: `umf.ux` is a studio-registered package today; when ux-builder
takes it, the look keeps `brandKitVersion` beside `brandKit`, so a renderer
can ask its host for one exact set of tokens.
