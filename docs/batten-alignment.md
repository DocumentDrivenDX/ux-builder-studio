# UX Builder Studio in the DocumentDrivenDX family

UX Builder Studio extends what its sibling projects already define. It does not
duplicate them. This page lists, for each concern that building apps runs
into, which project owns it, how the studio uses it, and what the studio adds
or proposes upstream.

The studio reads Batten from the `vendor/batten` submodule: Batten's service
inventory (`docs/services.json`, from Batten's pull request #11) and its UMF
vocabularies (`batten.application`, `batten.host`, `batten.environment`,
CONTRACT-014). Nothing of Batten's is copied into the studio.

## Concerns, owners and status

| Concern | Owner | How the studio uses it | Status |
|---|---|---|---|
| Schemas and vocabularies | **UMF**: extension packages, `Registry.register(package, semantics)` | `umf.app`, `umf.ux` and `umf.connect` are UMF extension packages, registered the way umf-visual registers `umf.visual`. Batten's three packages are registered the same way | In use |
| Actions | **UMF** `umf.actions`: recipe and handler bindings | Record changes are recipes (graph-write). Connector actions are handler bindings with profile `umf.connect` | In use |
| Table deployment | **UMF** table deployment | Every app's tables, for both drafts and live data | In use |
| What an app needs from its host | **Batten** `batten.application` (CONTRACT-014) and the service inventory | Each app's needs are a `batten.application` document written from its definition. Requirements name capabilities in the inventory (`batten.data.relational`, `batten.data.catalog`, `batten.secrets`, `batten.network.egress`), with settings that pass each capability's settings schema, in the layout Batten's Databricks Apps host admits. It pins the app's exact exported bytes. What Batten can't express yet is reported as a gap. Publishing is refused while a required need is missing on the studio's host | In use. Shown, with readiness, in the app's Services panel; download from there, or `GET /api/apps/:id/batten-application` |
| Which services there are | **Batten** service inventory (`docs/services.json`) | The studio's Services page lists every capability in the inventory: Batten's status, summary, providers and known limits, what in an app declares it (`BATTEN_BUILDS_WITH` in `@ux-builder/app-definition`), and the provider that answers it on this host. Capabilities apps can't declare yet are shown as such. The App Expert knows the same lists from the inventory: it builds with the services apps can use, through the operations that declare each, and says plainly when a need calls for one the studio can't build with yet (scheduled jobs, notifications, object storage for an app's own files) instead of faking it. Its rooms observe which provider answers each service on this host, and which of the open app's needs are ready | In use. `GET /api/services` |
| Host and runtime swapping | **Batten** `batten.host` (CONTRACT-004, CONTRACT-014) | The studio's hosts are `batten.host` documents (`apps/studio/deploy/hosts/*.host.umf.json`). They bind the requirements of the studio's own `batten.application` document (`apps/studio/deploy/studio.application.umf.json`) and pin its bytes. UMF validates all three | In use. Database, model and catalog are still chosen by settings; the profile reports them |
| Environments | **Batten** `batten.environment` (CONTRACT-014) | Not used yet: the studio publishes into itself. Environments come with publishing to a real environment ([previews and deployments](previews-and-deployments.md)) | Next |
| Secrets | **Batten** `batten.secrets/1`: secrets by purpose, resolved per call | `umf.connect` declares secret purposes. They become Batten secret requirements (`purpose`, `description`, `required`), with underscores written as hyphens. The host resolves them, from files locally or from a Databricks secret scope. Values never enter a definition | In use |
| Calls to other services | **Batten** `batten.network.egress/1` for where an app may connect; nothing yet for what it sends | Each `umf.connect` connection becomes a Batten egress connection (host, methods, auth by secret purpose, timeout). The rest of `umf.connect` (operations, requests built from expressions, sample answers, imports into records) is the studio's own | Egress in use. The rest is a candidate for Batten's declarative effects (CONTRACT-030, proposed) |
| Data catalog, read as each person | **Batten** `batten.data.catalog/1` (governed data) | Each `umf.app` source becomes a governed-data source: `catalog.schema.table`, read or write, and its catalog columns. The studio reads Unity Catalog with each person's own token, as Batten's provider does | In use |
| Sign-in and groups | **Batten** `batten.identity/1`; Databricks forwarded identity (Batten's `DatabricksIdentities`, Tether) | The studio reads the same forwarded identity in `auth.ts`, with the person's workspace groups | Overlaps. Batten's Databricks host admits listed users only; group claims are not built in Batten |
| AI model | **Batten** `batten.model/1` | The studio's own need (`model`, alias `app-expert`). The App Expert calls Databricks model serving as the signed-in person through OUI, with streaming and tools | The studio keeps OUI's model path: Batten's version 1 is text only, with no streaming or tool use |
| Headless browser | **Batten** `batten.browser/1` (CONTRACT-025, ADR-019), designed; local provider `batten.chromium` | The studio's own need (`browser`, source `brand`, PNG). Website brand capture runs Chromium inside the studio's Databricks App today | See the decision below |
| Services between apps | **Batten** CONTRACT-009 service binding | Not used yet: studio apps don't call one another | Use CONTRACT-009 once they do, never a studio-only model |
| Schedules and notifications | **Batten** `batten.jobs.schedules/1` (CONTRACT-020), `batten.notify/1` (CONTRACT-022); runs as CONTRACT-021 says | Apps declare `schedules` and `channels` in `umf.app`, and send with a `notify` action step; the app's needs document carries them as `schedules` and `channels` requirements in Batten's settings schemas. The studio is the host that binds them: `schedules.ts` fires each app's newest release (idempotent per firing, catch-up none or latest, pause, access rechecked at firing) as the app with the schedule's role ([ADR-006](helix/02-design/adr/ADR-006-scheduled-runs-act-as-the-app.md)); `notifications.ts` delivers to each person's Inbox, to people the app knows, idempotent by firing and held to a rate per recipient | In use. Template text is the app's here, where Batten has the operator bind it; this host binds no mail relay or chat service yet, so both kinds reach the Inbox. Batten's Databricks host refuses notification channels until it has a durable send ledger, and doesn't build owner confirmation of a schedule; the studio's publishing is that confirmation. Background runs started by an action (`batten.jobs.runs/1`) are not used |
| Multi-step flows | **UMF** `umf.actions.saga`; Batten ADR-020 (UMF workflow declarations) | Not used yet. Approval chains are single actions with preconditions | When a flow needs compensation |
| Local PostgreSQL | **pgserver** | The studio uses PGlite or a local Postgres | Either works. pgserver is Batten's local profile |
| Running an app locally | **Batten** local host: `batten run` with a `batten.bundle/2` archive (CONTRACT-015), preparation profile `umf.app.local-postgres/2` | `npm run batten:local -- <app id>` packages an app and runs it on Batten's local host, with Batten's PostgreSQL, as a check before publishing to Databricks | In use. Since profile `/2` (Batten SD-006) an action may make several row changes in one transaction, so actions carried out in steps run there, with at most 256 row changes and messages together. An action may change one row more than once (the host gets one change for each row), and links between rows are checked once, at the end. Each channel an app sends on is a Batten queue, and nothing delivers from it there yet. Every write carries `issued_at`, sent unchanged on a retry. Release data steps are Batten gaps |
| Changing live data in a release | **UMF** declares the data model and the data steps (`umf.app` `dataSteps`). The **host** migrates the data and makes the data steps | The studio is the host today: `migrate.ts` keeps every row, and `data-steps.ts` makes each data step once, in the migration's transaction. Batten's platform-assets gaps include schema migration and migration phases | The studio's own until Batten has migration phases. See [proposals for Batten and UMF](upstream-proposals.md) |
| Object storage | **Batten** `batten.storage.objects/1` (CONTRACT-006); providers `batten.storage.local`, `batten.databricks.volumes` | The studio's own need (`storage`, resource `conversation-files`): files people attach in the App Expert's conversations. Each host profile binds it: a folder locally, a Unity Catalog volume on Databricks. The studio's TypeScript adapters keep to CONTRACT-006 for the operations it asks for ([ADR-004](helix/02-design/adr/ADR-004-conversation-files-in-object-storage.md)) | In use by the studio. Batten's providers are Python and in-process; the studio would use them through a Node or remote surface. Apps can't declare object storage yet |
| Row history an app's people read | **Batten** keeps an audit record of calls (`batten.postgres.audit`), not of the rows a call changed, and nothing lets an app's people read it | Draft and live data write each row change, before and after, to the schema's `_audit` table in the action's transaction. An app's history regions read it through the studio (`GET /api/apps/:id/runtime/history`, `/live/history`): only records a history region shows the person, and only rows they may see now (`packages/app-definition/src/history.mjs`). Apps on Batten's hosts say they keep no history yet | The studio's own until Batten has it. Draft PR [#172](https://github.com/DocumentDrivenDX/batten/pull/172) designs it (SD-029) |
| How an app is used | No Batten capability | The studio records visits and changes per person, day and release (`studio.app_usage`) and shows them in the Activity panel | The studio's own operational record. A candidate for Batten's host diagnostics |
| Notices to an app's people | **Batten** `batten.notify/1` for messages sent out; nothing for notices inside an app | In-app notices are the app's operational state, kept beside its sharing (`notices.json`), with dismissals per person. Messages to one person are notifications (above) | The studio's own |
| Retiring an app | **Batten** platform assets: no destroy ("removing an app retains its assets") | Archive (read-only, out of the catalog, after a notice), restore, and purge after an idle period with the owner's typed confirmation: the studio drops the app's schemas and exactly the roles UMF made for them | The studio's own until Batten has a destroy operation. See [proposals for Batten and UMF](upstream-proposals.md) |
| UI binding | **Batten** CONTRACT-005 and ADR-009 (the ux-builder binding; ux-builder keeps authority over blueprints and design) | Apps render with ux-builder widgets and patterns only | Consistent |

## What the studio adds

- **`umf.connect` 0.1**: declarative calls to third-party HTTP APIs. Its rules:
  - secrets by purpose, never values;
  - https only, and only to the connection's own host;
  - sample answers, so drafts and checks never call out;
  - imports are capped at the `umf.actions` write-frame limit.
- **`umf.app` checks**: an app's behaviour as scenarios in the app itself. They
  run before every release.
- **Needs with readiness**: an app's `batten.application` document, written
  from its definition, with each need checked against the host and every gap
  said in plain words.

## Decisions for the owners

1. **A shared apps host.** Batten binds a requirement per consumer
   (CONTRACT-004). The studio hosts many apps, so its host profile binds the
   studio's own application, and each app's needs are met through it. Batten
   would need either host-wide bindings or a binding per app written when an
   app is published to an environment.
2. **Website capture and `batten.browser/1`.**
   - ADR-019 records headless Chromium on Databricks Apps as not yet verified.
     The studio runs it there today (a self-contained Chromium build, its own
     fonts configuration, software rendering), which shows the place works.
   - The studio's launch is not sandboxed, and CONTRACT-025 requires a
     sandbox. So this is evidence for a Databricks provider, not one.
   - CONTRACT-025 version 1 renders only hosts an operator has approved. Brand
     capture renders whatever public website a person types. Batten would need
     a source kind for a person-supplied public URL, behind the same
     address checks, before the studio can use `batten.browser`.
3. **Where `umf.connect` lives.** Batten's egress and secrets now cover where
   an app connects and how it signs in. What it sends, and what it does with
   the answers, is declarative effects. One option is to fold `umf.connect`'s
   operations and imports into Batten's CONTRACT-030. The other is to keep it
   as a UMF extension package with the studio, like umf-visual.
4. **Roles from groups.** Apps give roles to workspace groups. Batten's
   environments can name groups, but its Databricks host admits only users it
   lists one by one.
5. **Tempo.** Tempo holds design documents for an Everhour replacement.
   Timesheets is a built Everhour replacement, with its rules as checks.
   Tempo's requirements can be checked against those checks, instead of
   being built a second time.
