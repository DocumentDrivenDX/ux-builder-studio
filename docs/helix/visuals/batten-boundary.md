**Who answers each backend need today**

The studio writes its needs in Batten's documents, but its own Node code answers every one of them. Batten's runtime is used only to try one app locally.

|  | App tables, drafts and live data | Sign-in and groups | Catalog data, as the person | Connection secrets | Calls to other services | Schedules | Messages to people | Files in conversations | Live updates | App Expert model | Brand capture, PRD PDF | Live data migrations, data steps | Releases, sharing, teams, library, usage, notices, purge | Declaring needs and hosts | Running one app locally |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Batten capability | relational-data | identity | governed-data | secrets | network-egress | scheduled-jobs | notifications | object-storage | realtime | ai-model | headless-browser | none yet | none | batten.application, batten.host | local host |
| Answered today by | db.ts on PGlite, Postgres or Lakebase | auth.ts: OIDC, forwarded headers, SCIM | catalog/unity.ts, SQL warehouse | host.ts: files, or a secret scope | connectors, called from the server | schedules.ts fires each release | notifications.ts, the Inbox | objects.ts: Node copies of the contract | OUI realtime; SSE in api.ts | OUI agent worker | Playwright Chromium in the server | migrate.ts, data-steps.ts | the studio's files and tables | needs.ts, host profiles | npm run batten:local |
| Batten runtime | No | No | No | No | No | No | No | No | No | No | No | No | No | Yes | Partly |
