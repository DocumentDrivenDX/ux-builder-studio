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
- [Batten](https://github.com/DocumentDrivenDX/batten)'s contracts: the studio's
  hosts are Batten host profiles, and each app's needs are a Batten
  platform-assets declaration. See [docs/batten-alignment.md](docs/batten-alignment.md).
- [ux-builder](https://github.com/DocumentDrivenDX/ux-builder): the tokens,
  themes, widgets, patterns, diagrams, palette engine and UX rules.
- OUI (`@ouispec/*`): the agent operates the studio's own controls and rooms,
  the way a person does.

## Run it

**New here?** [docs/getting-started.md](docs/getting-started.md) walks through setting up a Mac or a Windows machine (WSL2) from nothing, with VS Code and Claude Code, running the studio locally, seeing changes live, the checks, and making a pull request.

Needs Node 22, git and `redis-server` on PATH (`brew install redis`).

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

### As close to the Databricks deployment as a laptop allows

```sh
cp apps/studio/.env.databricks-like.example apps/studio/.env.databricks-like   # once; defaults suit dbw-dev-eus2
databricks auth login --profile dbw-dev-eus2                                     # once, or when it has expired
npm run dev:databricks-like --workspace @ux-builder/studio
```

This runs a real PostgreSQL 18 (Docker, started for you) instead of the
embedded one, and the App Expert on the workspace's model serving endpoint, the
same model the deployed studio uses, called as you with a token the CLI keeps
fresh. Sign-in, groups and the data catalog are the sample organisation's
stand-ins. Iterate here, run `npm run check` and `npm run e2e`, then deploy.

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

By default everything runs on this machine, against a made-up law firm,
Harbor & Vale LLP:

- **Sign-in** through its own OpenID Connect provider (port 8790). You choose
  one of five people, each in different groups.
- **Data catalog**: a Unity Catalog stand-in (port 8791) that answers Unity
  Catalog's REST API and SQL Statement Execution API. Its people are
  PostgreSQL roles, its grants are PostgreSQL grants, its row filters are
  row-level security, and its masks are applied by a view.

| Person | Groups | What the catalog lets them do |
|---|---|---|
| Alex Morgan, managing partner | partners, studio-builders | Every matter; finance; may change matters |
| Priya Shah, litigation associate | litigation, studio-builders | Litigation matters and their time only; budgets masked |
| Sam Okafor, finance operations | finance, data-stewards, studio-builders | Every matter; finance; may change invoices and clients |
| Jordan Lee, head of people | hr, studio-builders | Employees, with pay; may change them |
| Casey Brooks, corporate paralegal | corporate | Not a builder: uses the apps shared with them |

To use the organisation's own systems instead:

| Setting | What |
|---|---|
| `STUDIO_AUTH=oidc` with `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | The organisation's identity provider. `OIDC_GROUPS_CLAIM` names the claim with a person's groups (default `groups`); `STUDIO_BUILDER_GROUPS` names the groups that may build (default `studio-builders`) |
| `STUDIO_CATALOG=unity` with `DATABRICKS_HOST`, `DATABRICKS_WAREHOUSE_ID` | A Databricks workspace's Unity Catalog, read with the token from the person's sign-in, so the workspace must be the sign-in's issuer, or accept its tokens. Not yet tried against a live workspace |
| `STUDIO_AUTH=none` | No sign-in and no catalog: one local owner, building apps on their own data |
| `STUDIO_AUTH=databricks` | Running as a Databricks App: people as the workspace signed them in, their groups from the workspace, and Unity Catalog read with their forwarded token (see below) |
| `STUDIO_PUBLIC_URL` | The address people open the studio at (default `http://localhost:5173`); sign-in returns there |

## Run it as a Databricks App

The studio also runs as a Databricks App. The workspace signs people in, its
Unity Catalog is the data catalog (read as each person, through the app's user
authorization), Lakebase is the database, and the App Expert uses a model
serving endpoint in the workspace, so no model key leaves it.

The app needs three resources and four user authorization scopes:

| Resource | What | Permission |
|---|---|---|
| `sql-warehouse` | A SQL warehouse, for catalog queries | CAN_USE |
| `postgres` | A Lakebase database: apps' tables, and the studio's own records (the app's disk does not last) | CAN_CONNECT_AND_CREATE; its Postgres role also needs CREATEROLE, for the roles each app's row-level security uses |
| `model` | A model serving endpoint, such as `databricks-claude-opus-5-5` | CAN_QUERY |

Scopes: `sql`, `catalog.catalogs:read`, `catalog.schemas:read`, `catalog.tables:read`.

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
Linux SDK, both checksum-verified. Website brand capture needs a browser, so
in the app brand starts from a logo or image file instead.
`apps/studio/deploy/databricks/app.yaml` lists the app's settings.

## What's here

| Path | What |
|---|---|
| `apps/studio` | The studio: server (UMF, Postgres, Redis, the App Expert) and UI |
| `apps/studio/deploy/hosts` | Host profiles (Batten CONTRACT-004): which provider serves app data, the catalog, secrets, the model, calls out and sign-in, locally and on Databricks |
| `packages/app-definition` | The `umf.app`, `umf.ux` and `umf.connect` vocabularies, app profile 0.1, the expression language, the engine, connections, checks, the typed operations, and the diagrams read from a definition |
| `examples/apps` | Apps made with the studio, as their UMF documents (no code), e.g. Timesheets |
| `packages/app-runtime` | Renders a definition with ux-builder widgets and patterns only |
| `vendor/ux-builder` | ux-builder, as a submodule pinned to a commit |
| `patches/` | ux-builder's open pull requests and the studio's own change to it, not merged yet; `npm run setup` applies them |

## ux-builder as a submodule

The studio builds on parts of ux-builder that are not published to npm (the
palette engine, the theme checks and the UX rules catalog), so it uses the
repository itself: `vendor/ux-builder`, pinned to ux-builder's `main`.
`npm run setup` applies the files in `patches/` to it, in order:

| Patch | What |
|---|---|
| `01-ux-builder-prs-80-81-82.patch` | ux-builder's open PRs #80 (the original themes restored beside the vk- themes), #81 (theme checks: ten theme and colour rules measured on every theme) and #82 (blue accents on the original themes) |
| `02-ux-builder-pr-83.patch` | ux-builder's open PR #83 (e2e cold-start fix, licence records) |
| `03-ux-builder-ui-replying-phrases.patch` | The studio's change to ux-builder's Conversation: rotating "replying" phrases |
| `04-ux-builder-ui-menubutton-top-layer.patch` | The studio's change to ux-builder's MenuButton: the open menu goes in the browser's top layer, placed against its button (above it when there is no room below), so a table's scroll container or a card never clips a row's "more" menu |

To move to a newer ux-builder:

```sh
git -C vendor/ux-builder fetch && git -C vendor/ux-builder checkout <commit>
npm install && npm run setup && npm run check
git add vendor/ux-builder && git commit
```

When a patch lands upstream, delete it in the same commit that moves the
submodule past it.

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
