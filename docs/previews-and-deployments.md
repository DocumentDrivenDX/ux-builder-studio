# Previews and deployments (proposal)

An app made with UX Builder Studio goes through three stages: **Draft**, while
it is built; **Preview**, a link the studio hosts so others can review and test
a version on test data; and **Published**, a version deployed to a real
environment, such as a Databricks workspace, with that environment's people,
permissions and data. Previews are the studio's own. Environments are described
in Batten's terms, so the same app can be published to our workspace, a
client's workspace, or another cloud without changing the app.

## The three stages

| Stage | Where it runs | Data | Who can open it | For |
| --- | --- | --- | --- | --- |
| Draft | In the builder | The app's sample data | The app's builders | Building it and trying it as each of its sample people |
| Preview | Hosted by the studio, at a link for one fixed version | Test data: the app's sample data, or a test dataset the builder curates. Never real data | The testers the builder invites (people or groups) | Review, user acceptance testing, demos. Several previews can exist at once, one per version |
| Published | Deployed to an environment (for example, its own Databricks App) | That environment's real data | That environment's people, by its permissions and its role mapping | Real use |

**What changes from today.** The studio's current "releases" (alpha, beta and
GA channels, on live data, inside the studio's own Databricks App) mix the last
two stages: hosted by the studio like a preview, but on real data like a
published app. They split:

- the studio-hosted link becomes **Preview**, on test data;
- real data, and moving versions from one audience to the next, move to
  **environments**.

Timesheets' current live data (its release on the dev studio) becomes the data
of its first environment when that environment exists, so nothing is lost or
re-entered.

## What an environment is

An environment is a place an app can be published to. It is set up once,
outside the app, because one app is published to many places: our dev
workspace, our production workspace, a client's workspace. The app's UMF
document never changes between them; each environment answers its needs.

| An environment says | Example (Synaptiq dev) | Why it belongs to the environment |
| --- | --- | --- |
| Provider | A Databricks App per published app | A client may want a different host |
| Where | The team's development workspace | Each client has its own workspace |
| Resources | Lakebase database, SQL warehouse, secret scope, model serving endpoint | Bound from the app's declared needs |
| Who can open the app | Group `db-dev-users` | Every organisation has its own groups |
| Who manages it | The app's owners | |
| Who may publish to it, and who approves | Builders publish; an owner approves | Production needs a gate, dev may not |
| Role mapping | App role "Project lead" = workspace group `project-leads` | Group names differ by organisation; the app only names roles |
| Secrets | The Everhour key for this environment | Test and production keys differ |
| Data | Its own schema; migrations keep every row | Each environment's data is separate |
| Version | Which app version runs there | Dev runs ahead of production |

In Batten's terms this is a host profile (which provider satisfies each need)
plus the environment's bindings and access policy, kept as typed configuration
outside the app (Batten's host profiles and platform assets contracts). The
studio stores environments, versions them, and shows them on the app's
Publish page.

## Publishing to Databricks

| Setting | Databricks object | Comes from |
| --- | --- | --- |
| The app itself | A Databricks App for the published app (for example `timesheets`), with its own URL | The environment's provider |
| Who can open it | App permission CAN USE for users and groups | The environment's access list |
| Who manages it | App permission CAN MANAGE | The environment's owners |
| Sign-in | Databricks Apps signs people in and forwards who they are; groups come from the workspace | Always |
| Reading the data catalog as each person | App user authorization scopes (`sql`, `catalog.*:read`) | Only when the app reads catalog tables |
| Roles | Each app role resolved from workspace groups at sign-in, plus individual assignments | The environment's role mapping |
| The app's own data | A Lakebase database resource (CAN CONNECT AND CREATE) and the app's schema in it | The app's relational data need |
| Catalog tables | A SQL warehouse resource (CAN USE) | The app's catalog need |
| Secrets | A secret scope resource (READ), one key per purpose | The app's declared secrets |
| A model | A serving endpoint resource (CAN QUERY) and the user scope `serving.serving-endpoints`; called as the signed-in person | Only for apps with agents |
| Schedules | Databricks Jobs, run as a service principal with the schedule's role (Batten `batten.jobs.databricks`) | The app's schedules. The studio fires them itself today |
| How it is deployed | A Databricks Asset Bundle, applied by a deploy service principal after the plan is reviewed | Batten's Databricks platform provider |

Two choices per environment, with a cost trade-off:

- **A Databricks App per published app:** clean isolation, its own URL and
  permissions; each app's compute is billed while it runs.
- **One shared apps host:** a single Databricks App runs every app published to
  that environment, each at its own path with its own permissions; one
  footprint.

## Other environments

The environment model is the same; only the provider changes. Batten's host
profile names the providers (for example, managed PostgreSQL, a scheduler and
a container host on AWS or Azure), and Batten's platform-assets providers turn
the app's needs into infrastructure (CDK or Terraform). The studio supplies the
app's version and its declared needs; Batten deploys. Until those providers
exist, Databricks is the only environment the studio can publish to.

## In the studio

- **Preview** on the app's page: make a preview link from a version, choose
  its test data, invite testers. Testers sign in as themselves and try the app
  as the roles the builder gives them.
- **Publish** on the app's page: choose an environment and a version; the
  studio shows the plan before anything changes: resources it will create,
  permissions it will set, how the data moves, and any need the environment
  can't meet. Someone with the right to approve confirms; the studio deploys,
  then shows the app's URL and status.
- **Environments**, for the studio's administrators: set up and edit
  environments (provider, workspace, access, approvers, role mapping, secrets).
- **The App Expert** knows the environments: it says when an app needs
  something an environment can't provide.

## Where the schemas live

Every piece of configuration here is a UMF document, checked by UMF against a
registered UMF extension package. The studio owns none of these schemas: it
reads and writes documents in vocabularies owned by the project responsible
for their meaning.

| Configuration | Vocabulary (UMF extension package) | Owner |
| --- | --- | --- |
| What an app needs from its host | `batten.application` (requirements) | Batten |
| A host and its providers | `batten.host` (host profile and bindings) | Batten |
| An environment: where, access, approvers, role mapping, version | `batten.environment` | Batten |
| Infrastructure an app needs created | Batten platform assets | Batten |
| The catalog of capabilities an app can require | Batten's service inventory (`docs/services.json`) | Batten |

The three `batten.*` vocabularies are registered UMF extension packages in
Batten (CONTRACT-014), and Batten's Databricks Apps host already admits
documents in them. The studio reads them, with the service inventory, from
the `vendor/batten` submodule. Today:

- every app's needs are a `batten.application` document;
- the studio's host profiles are `batten.host` documents, bound to the
  studio's own `batten.application` document;
- environments, the next step, will be `batten.environment` documents.

## Build order

1. Previews: turn today's studio-hosted releases into previews on test data,
   with invited testers.
2. Environments, and publishing to Databricks with a Databricks App per
   published app: bundle, deploy service principal, plan, approval, status.
   Timesheets' first environment is the dev workspace, taking over its current
   live data.
3. Promotion between environments (dev to production) with approvals, and the
   shared apps host as a second Databricks provider.
4. Other clouds, through Batten's providers.

## Decisions

- The names: Draft, Preview and Published (to an environment).
- What data previews use: the app's sample data only, or also a curated test
  dataset.
- The default Databricks provider: an app per published app, or a shared apps
  host.
- Who approves publishing to production.
- How a shared apps host binds the needs of every app it hosts (Batten binds
  per consumer today).
