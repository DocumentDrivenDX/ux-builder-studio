# UX Builder Studio in the DocumentDrivenDX family

UX Builder Studio extends what its sibling projects already define. It does not
duplicate them. This page lists, for each concern that building apps runs
into, which project owns it, how the studio uses it, and what the studio adds
or proposes upstream.

## Concerns, owners and status

| Concern | Owner | How the studio uses it | Status |
|---|---|---|---|
| Schemas and vocabularies | **UMF**: extension packages, `Registry.register(package, semantics)` | `umf.app`, `umf.ux` and `umf.connect` are UMF extension packages, registered the way umf-visual registers `umf.visual` | In use |
| Actions | **UMF** `umf.actions`: recipe and handler bindings | Record changes are recipes (graph-write). Connector actions are handler bindings with profile `umf.connect` | In use |
| Table deployment | **UMF** table deployment | Every app's tables, for both drafts and live data | In use |
| Host and runtime swapping | **Batten** CONTRACT-004: `host{mode, bindings}`, `binding{requirement, provider, placement, ownership, resource}` | The studio's hosts are Batten host profiles (`apps/studio/deploy/hosts/local.host.json`, `databricks.host.json`). Moving the studio to another host means another profile; apps don't change | Secrets and needs come from the profile. Database, model and catalog are still chosen by settings, and the profile reports them |
| An app's platform needs | **Batten** CONTRACT-010: platform-assets `requirements[{id, interface, contract, access, readiness, source}]` | Each app's needs, worked out from its definition and written as a platform-assets declaration, with a status on the current host. Publishing is refused while a required need is missing | The studio checks readiness itself. Batten's `validate`/`plan`/`apply` provider for Databricks is designed (ADR-012) but not built |
| Secrets | **Batten** FR-25 and ADR-006: secrets referenced by purpose and resolved per call | `umf.connect` declares secret purposes. The host resolves them, from files locally or from a Databricks secret scope. Values never enter a definition | In use. The family has no shared secret-reference schema yet (tablespec has `password_secret_ref`) |
| Third-party services | **No owner yet** in the family | `umf.connect` 0.1: HTTP connections, auth by secret purpose, operations whose requests are built from closed expressions, sample answers, imports into records | Defined in the studio, using Batten's shapes (secret by purpose, host binding). Proposed to sit next to Batten's CONTRACT-009 |
| Services between apps | **Batten** CONTRACT-009 (`services.umf.json`: api, table and messaging transports) | Not used yet: studio apps don't call one another | Use CONTRACT-009 once they do, never a studio-only model |
| Schedules, jobs, notifications | **Batten** FR-18–22 and CONTRACT-007 messaging | Not in the studio yet. Scheduled imports and email or Slack notices will bind to these, with `umf.connect` calls as their channel | Next |
| Multi-step flows | **UMF** `umf.actions.saga` | Not used yet. Approval chains are single actions with preconditions | When a flow needs compensation |
| Catalog data sources | **UMF** `umf.dataset-source`, **tablespec** `SourceSpec` | `umf.app` sources name Unity Catalog tables read as the person | Align the source shape with `umf.dataset-source` |
| Reading as the signed-in person | **Arras** (backends, provider routing), **Weft** (SQL for Lakebase and Unity Catalog) | The studio reads Unity Catalog through SQL Statement Execution, with each person's token | Overlaps. Arras or Weft are candidates for the studio's catalog store |
| Local PostgreSQL | **pgserver** | The studio uses PGlite or a local Postgres | Either works. pgserver is Batten's local profile |
| Databricks Apps identity | **Tether** `packages/databricks` (identity from forwarded headers) | The studio reads the same forwarded identity in `auth.ts` | Overlaps. Share one carrier |
| UI binding | **Batten** CONTRACT-005 and ADR-009 (the ux-builder binding; ux-builder keeps authority over blueprints and design) | Apps render with ux-builder widgets and patterns only | Consistent |

## What the studio adds

- **`umf.connect` 0.1**: the family's first declarative connector for
  third-party HTTP APIs. Its rules:
  - secrets by purpose, never values;
  - https only, and only to the connection's own host;
  - sample answers, so drafts and checks never call out;
  - imports are capped at the `umf.actions` write-frame limit.
- **`umf.app` checks**: an app's behaviour as scenarios in the app itself. They
  run before every release.
- **App needs with readiness**: Batten's platform-assets declaration, filled in
  from a definition and checked against the host.
- **Interfaces Batten will need pins for**: `uxbs.app-data/postgres`,
  `uxbs.catalog/unity`, `uxbs.secrets`, `uxbs.model`,
  `uxbs.network/https-out` and `uxbs.identity/groups`. Batten's
  platform-assets work notes model serving, warehouse and secret scope as gaps.

## Decisions for the owners

1. **Where `umf.connect` lives.** One option is in Batten, beside
   CONTRACT-009, as Batten's connector contract. The other is as a UMF
   extension package kept with the studio, like umf-visual. Either way the
   shape stays as it is.
2. **The interface pins above.** Should they become Batten interfaces
   (`batten.*`) so Batten's Databricks provider can satisfy them? That would
   let a studio release deploy through `batten.databricks.platform` instead of
   the studio's own deploy script.
3. **A shared secret-reference schema.** Batten would define one shape for a
   secret named by purpose, used by `umf.connect`, tablespec's
   `password_secret_ref` and Batten's FR-25.
4. **Registering `batten.host`.** Today it is proposed but not registered, so
   the studio's host profiles are validated against Batten's JSON Schema
   rather than through UMF.
5. **Tempo.** Tempo holds design documents for an Everhour replacement.
   Timesheets is a built Everhour replacement, with its rules as checks.
   Tempo's requirements can be checked against those checks, instead of
   being built a second time.
