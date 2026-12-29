# UX Builder Studio

Build business apps by talking to an expert. The **App Expert** asks what the
app is for, builds it in front of you, and keeps working with you as you come
back to add features. Every app is a **UMF definition**, not code: records,
relationships, access rules, actions, screens and navigation, connections to
other services, and checks that say how it must behave. ux-builder's widgets
render it, and its data lives in PostgreSQL tables that UMF deploys. What an
app needs that the studio can't yet express is added to the studio, for every
app; see [docs/apps-as-configuration.md](docs/apps-as-configuration.md).
Everything runs on your machine; only the AI model is remote.

It builds on three open-source projects:

- [UMF](https://github.com/DocumentDrivenDX/umf), the schema fabric. The studio
  registers three vocabularies through UMF's extension API (`umf.app` 0.1 for
  roles, derived values, access, samples and checks; `umf.ux` 0.1 for screens
  and navigation; `umf.connect` 0.1 for connections to other services) and uses
  UMF to validate every change and deploy the tables.
- [Batten](https://github.com/DocumentDrivenDX/batten)'s vocabularies and
  service inventory: the studio's hosts are `batten.host` documents, and each
  app's needs are a `batten.application` document whose requirements name
  capabilities in Batten's inventory. See [docs/batten-alignment.md](docs/batten-alignment.md).
- [ux-builder](https://github.com/DocumentDrivenDX/ux-builder): the tokens,
  themes, widgets, patterns, diagrams, palette engine and UX rules.
- OUI (`@ouispec/*`): the agent operates the studio's own controls and rooms,
  the way a person does.

## Run it

**New here?** Clone the repo and run `./environment-setup.sh`: it checks your Mac or Ubuntu (WSL2 on Windows), installs or updates what is missing, and sets up the repo. [docs/getting-started.md](docs/getting-started.md) walks through setting up a Mac or a Windows machine (WSL2) from nothing, with VS Code and Claude Code, running the studio locally, seeing changes live, the checks, and making a pull request.

Needs Node 22 with npm 11 (`npm install -g npm@11.17.0`), git and `redis-server` on PATH (`brew install redis`).

```sh
git clone --recursive https://github.com/DocumentDrivenDX/ux-builder-studio.git
cd ux-builder-studio
npm ci
npm run setup                                    # patches and builds ux-builder, fetches UMF's SDK
cp apps/studio/.env.example apps/studio/.env     # add ANTHROPIC_API_KEY (or OPENAI_API_KEY)
npm run dev                                      # http://localhost:5173, then sign in
```

Without a model key the App Expert is a scripted builder that replays one
recorded build (a time tracker), which is what the tests use.

### On Databricks, as you

```sh
cp apps/studio/.env.databricks-like.example apps/studio/.env.databricks-like   # once; fill in each <...>
databricks auth login --profile <your profile> --host <workspace address>        # once, or when it has expired
npm run dev:databricks --workspace @ux-builder/studio
```

You are who your Databricks sign-in says, with your groups; the data catalog
is the workspace's Unity Catalog, read as you; the App Expert uses the
workspace's model serving endpoint, the same model as the deployed studio.
Your apps and their data stay on this machine (the embedded database, or a
real PostgreSQL 18 if you set `DATABASE_URL`). Iterate here, run
`npm run check` and the end-to-end test, then deploy.

## Signing in, and apps on the organisation's data

People sign in as themselves, and can build three kinds of app:

- **Reporting** on tables in the organisation's data catalog: dashboards,
  charts and lists, read only.
- **Data management**: look up, add and correct rows in catalog tables.
- **Its own data**: a data model the App Expert designs, with sample data.

Rows in the first two are read and changed **as whoever uses the app**, with
their own token, so the catalog's grants, row filters and column masks always
apply. An app can narrow what the catalog shows, never widen it. Apps are
private to their owner until shared with people or groups.

On this machine the studio runs as **you**, on the real Databricks workspace:
signed in to the Databricks CLI, you are who the workspace says, with your
groups, and the data catalog is its Unity Catalog read with your own token,
exactly as in the deployed studio (`npm run dev:databricks`, see
[docs/getting-started.md](docs/getting-started.md)). Without a Databricks
sign-in, `npm run dev` runs as one local owner with no catalog.

The automated tests use a made-up organisation instead (`STUDIO_AUTH=local`:
its own sign-in and a Unity Catalog stand-in with grants, row filters and
masks), so they never depend on a real workspace. Nobody needs it to run or
build the studio.

All the sign-in settings:

| Setting | What |
|---|---|
| `STUDIO_AUTH=oidc` with `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The organisation's identity provider. `OIDC_GROUPS_CLAIM` names the claim with a person's groups (default `groups`); `STUDIO_BUILDER_GROUPS` names the groups that may build (default `studio-builders`) |
| `STUDIO_CATALOG=unity` with `DATABRICKS_HOST`, `DATABRICKS_WAREHOUSE_ID` | A Databricks workspace's Unity Catalog, read with the token from the person's sign-in |
| `STUDIO_AUTH=databricks-cli` | On this machine, as the person signed in to the Databricks CLI (`DATABRICKS_CONFIG_PROFILE`, `DATABRICKS_HOST`): their workspace identity and groups, and Unity Catalog read as them when `DATABRICKS_WAREHOUSE_ID` is set. The default when `DATABRICKS_CONFIG_PROFILE` is set |
| `STUDIO_AUTH=none` | No sign-in and no catalog: one local owner, building apps on their own data. The default otherwise |
| `STUDIO_AUTH=local` | The made-up organisation the automated tests use |
| `STUDIO_AUTH=databricks` | Running as a Databricks App: people as the workspace signed them in, their groups from the workspace, and Unity Catalog read with their forwarded token (see below) |
| `STUDIO_PUBLIC_URL` | The address people open the studio at (default `http://localhost:5173`); sign-in returns there |

## Run it as a Databricks App

The studio also runs as a Databricks App. The workspace signs people in, its
Unity Catalog is the data catalog (read as each person, through the app's user
authorization), Lakebase is the database, and the App Expert uses a model
serving endpoint in the workspace, so no model key leaves it.

The app needs four resources and five user authorization scopes:

| Resource | What | Permission |
|---|---|---|
| `sql-warehouse` | A SQL warehouse, for catalog queries | CAN_USE |
| `postgres` | A Lakebase database: apps' tables, and the studio's own records (the app's disk does not last) | CAN_CONNECT_AND_CREATE; its Postgres role also needs CREATEROLE, for the roles each app's row-level security uses |
| `model` | A model serving endpoint, such as `databricks-claude-opus-5-5` | CAN_QUERY |
| `files` | A Unity Catalog volume, for the files people attach in conversations | WRITE_VOLUME |

Scopes: `sql`, `catalog.catalogs:read`, `catalog.schemas:read`, `catalog.tables:read`, `serving.serving-endpoints`.

Catalog queries and the App Expert's model calls are made as the signed-in
person with their own token, so their permissions and the workspace's usage
records apply to them (`docs/helix/02-design/adr/ADR-002-act-as-the-signed-in-user.md`).
The service principal is for the maintenance tasks that ADR lists.

Apps' connection secrets are kept in a workspace secret scope
(`STUDIO_SECRET_SCOPE`, default `uxstudio-apps`); the deploy creates it if
missing and gives the app's service principal WRITE on it.

```sh
DATABRICKS_CONFIG_PROFILE=<profile> STUDIO_DATABRICKS_APP=<app> STUDIO_BUILDER_GROUPS=<group> \
  npm run deploy:databricks --workspace @ux-builder/studio
```

`deploy:databricks` checks the app's resources and scopes, builds the bundle
(`build:databricks`: the built UI and a bundled server, every file under the
Apps 10 MB limit), uploads it under your workspace folder and deploys. At
deploy time the app installs Valkey (for OUI's realtime server) and UMF's
Linux SDK, both checksum-verified, and unpacks a self-contained Chromium
(the `@sparticuz/chromium` package, installed by npm at an exact version) for
website brand capture, screenshots included.
`apps/studio/deploy/databricks/app.yaml` lists the app's settings.

The studio's own records host (Batten, which `npm run dev` runs locally) can run
inside the same app, beside the server: `STUDIO_RECORDS_HOST=batten-databricks`,
off by default. The deploy then makes the host's roster from the workspace's people
and groups, builds Batten's Databricks host and the studio's records into the
bundle (it needs `bun` and `uv`), and, with `STUDIO_RECORDS_PROVISION=1`, provisions
the records' store in the app's Lakebase once.
[Apps, versions and sharing on Batten](docs/helix/02-design/apps-on-batten.md#the-records-host-in-the-databricks-app)
says what works there and what still waits on Batten.

## What's here

How an app goes from draft to preview to published in a real environment (Databricks or elsewhere, through Batten): [docs/previews-and-deployments.md](docs/previews-and-deployments.md) (proposal).

What the studio aims to do over the next three months, and what each step waits on: [docs/roadmap.md](docs/roadmap.md).

| Path | What |
|---|---|
| `apps/studio` | The studio: server (UMF, Postgres, Redis, the App Expert) and UI |
| `apps/studio/deploy/hosts` | Host profiles as `batten.host` UMF documents (Batten CONTRACT-004 and CONTRACT-014): which provider serves app data, the catalog, secrets, the model, calls out and the browser, locally and on Databricks |
| `apps/studio/deploy/studio.application.umf.json` | The studio's own needs, as a `batten.application` document; every host binding pins its exact bytes |
| `packages/app-definition` | The `umf.app`, `umf.ux` and `umf.connect` vocabularies, app profile 0.1, the expression language, the engine, connections, checks, the typed operations, and the diagrams read from a definition |
| `examples/apps` | Apps made with the studio, as their UMF documents (no code), e.g. Timesheets |
| `packages/app-runtime` | Renders a definition with ux-builder widgets and patterns only; each screen has its own address (`#screen/key`). `standalone/` is an app on its own page, on its sample data |
| `packages/app-audit` | Opens every screen of a definition and runs ux-builder's audit on it, without the studio: `npm run app:audit -- examples/apps/timesheets.umf.json`. The studio runs it as the design check, and an error stops a release; a deployed studio has the page built ahead (`apps/studio/scripts/design-check-bundle.mjs`) |
| `vendor/ux-builder` | ux-builder, as a submodule pinned to a commit |
| `vendor/batten` | Batten, as a submodule pinned to a commit: its service inventory and its UMF vocabularies, which the studio reads and never copies |
| `patches/` | The studio's own changes to ux-builder, not merged there yet; `npm run setup` applies them |

## ux-builder as a submodule

The studio builds on parts of ux-builder that are not published to npm (the
palette engine, the theme checks and the brand composition), so it uses the
repository itself: `vendor/ux-builder`, pinned to ux-builder's `main`.
`npm run setup` applies the files in `patches/` to it, in order:

| Patch | What |
|---|---|
| `03-ux-builder-ui-replying-phrases.patch` | The studio's change to ux-builder's Conversation: rotating "replying" phrases |
| `04-ux-builder-ui-menubutton-top-layer.patch` | The studio's change to ux-builder's MenuButton: the open menu goes in the browser's top layer, placed against its button (above it when there is no room below), so a table's scroll container or a card never clips a row's "more" menu |
| `05-ux-builder-ui-conversation-attachments.patch` | The studio's change to ux-builder's Conversation: files on a message. With `attachments` (`items`, `onAttach`, `onRemove`, `accept`, `waiting`), the composer takes files from a button, a paste or a drop, shows each as a chip with its upload's progress or why it was refused, and sends a message that is files alone; a user message's `attachments` show as chips. The app does the uploading (the studio through OUI's attachment seam) |
| `06-ux-builder-ui-conversation-file-thumbnails.patch` | The studio's change to ux-builder's Conversation: each file on a message is a card with a thumbnail. A file may carry `thumbnail` (an image URL) and `detail` ("3 pages", "1600×1000"); without a thumbnail the card shows the file's type (PDF, ZIP). The studio makes the thumbnails in the browser when a file is attached (`apps/studio/src/agent/thumbnails.ts`) |
| `07-ux-builder-ui-conversation-open-file.patch` | The studio's change to ux-builder's Conversation: with `onOpenFile(file)`, a file's whole card (in the composer and on sent messages) is a button that opens it; the app shows it. The studio opens it large in a preview (`apps/studio/src/agent/FilePreview.tsx`) |

The studio is a layer on top of ux-builder: ux-builder says what good looks like
(components, themes, rules, checks), `packages/` turns a definition into a running,
audited app with it, and `apps/studio` is the App Expert and the screens for building.
Each layer imports only what those below it publish; ux-builder's unpublished parts
come through one file, `apps/studio/server/ux-builder.ts`. `apps/studio/test/layers.test.ts`
holds this.

To move to a newer ux-builder:

```sh
git -C vendor/ux-builder fetch && git -C vendor/ux-builder checkout <commit>
npm install && npm run setup && npm run check
git add vendor/ux-builder && git commit
```

When a patch lands upstream, delete it in the same commit that moves the
submodule past it.

## Batten as a submodule

Every app's needs are written in Batten's terms: a `batten.application`
document whose requirements name capabilities in Batten's service inventory
(`docs/services.json`) and whose settings follow each capability's settings
schema. The studio's host profiles are `batten.host` documents. UMF validates
all of them against the packages Batten publishes, read from `vendor/batten`
and bundled into the deployed studio, so nothing of Batten's is copied here.

`vendor/batten` follows Batten's `main`. To move it to the latest:

```sh
git -C vendor/batten fetch origin main && git -C vendor/batten checkout origin/main
npm run batten:local -- --setup     # rebuild Batten's local runtime
npm run check
git add vendor/batten && git commit
```

### Run an app on Batten's local host

To see how Batten hosts an app before publishing to Databricks:

```sh
npm run batten:local -- <app id>                  # the app's draft
npm run batten:local -- <app id> --release 3      # one of its releases
npm run batten:local -- --file app.umf.json       # an app exported from another studio
```

It packages the app the way Batten's time-tracker example describes (a
`batten.bundle/2` archive: the app's exact UMF bytes, its
`umf.app.local-postgres/2` preparation, the app engine as Batten's worker and
the studio's renderer). Then it runs `batten run` on `http://127.0.0.1:8820/`
(change the port with `--port`), with Batten's own PostgreSQL and the app's
sample people.

- **Stores.** Each build gets its own store under `apps/studio/.batten/<app>/`.
  A changed app starts fresh; an unchanged one reuses its store. The studio's own
  records (`npm run dev`) keep one store across builds; a build that adds or
  changes their tables sets the old store aside (kept, never deleted) and starts
  from the sample rows.
- **First run.** The first run builds Batten's local runtime in
  `vendor/batten/.cache` with Batten's own prepare script. That needs `uv` and
  `bun`; the script installs a uv-managed Python 3.11. Homebrew's
  `python@3.11` fails on current macOS, because its XML module is linked
  against an older system libexpat. Rebuild with `--setup`.
- **Apps Batten can't run yet.** The script refuses these before starting and
  lists the gaps, the same ones as the app's Batten needs document:
  - actions that send messages;
  - release data steps;
  - catalog sources and connections;
  - more than one module.

  Batten's local host applies at most 256 row changes per action and reads at
  most 1000 rows a table.

## Checks

```sh
npm run check        # typecheck, unit and integration tests, OUI manifest
npm run e2e          # the user test, with Playwright and the scripted App Expert
# Build an app artifact in a running studio, as yourself, and run its checks there
npm run app:build --workspace @ux-builder/studio -- --from ../../examples/apps/timesheets.umf.json --studio <url> --replace [--expert]
```

Every app's own checks (umf.app checks) run in the studio before each release;
`test/app-artifacts.test.ts` runs them for every artifact in `examples/apps`
and every recorded build.

## Licence

MIT or Apache-2.0, at your option.
