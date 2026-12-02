---
ddx:
  id: concerns
  authoring:
    home: repo
  links:
    - prd
---

# Project Concerns

> Backfilled 2026-12-02 from `package.json`, `README.md`, `apps/studio/deploy/`
> and ADR-001 / ADR-002. A concern is listed only where the repository shows it
> changing work in more than one area. Library concerns were matched by reading
> the HELIX concern library; project-local entries cover what the library does
> not. Slot fillers marked **assumption** are inferred, not stated.

## Active Concerns

| Concern | Source | Areas | Why Active | Key Practices |
|---------|--------|-------|------------|---------------|
| `databricks-apps` | library | `area:infra`, `area:api` | The deployed studio is a Databricks App: `app.yaml`, resources, user authorization scopes, a service principal for the app. Fills the `deploy-target` slot. | Declare resources and scopes (today only commented in `app.yaml`; a `databricks.yml` is proposed in PR 2); the deploy script refuses an app that lacks a named resource or scope; code deploys from CI. |
| `unity-catalog` | library | `area:data`, `area:api` | Apps read and change catalog tables; the rule is that they go through Unity Catalog grants, never around them. | Every catalog read and change carries the person's token, so grants, row filters and column masks apply. |
| `databricks-ai-gateway` | library | `area:api`, `area:infra` | The App Expert's model is a workspace serving endpoint. | Call the endpoint as the signed-in person (ADR-002). Not yet in place: send `traceparent` on model calls so the studio's spans and the gateway's join (not stated in the sources; open). |
| `authorization-model` | library | `area:api` | Who may open, change, share and release each app (`server/access.ts`) is separate from what the catalog allows (`server/catalog/`). The two compose; neither replaces the other. | Deny by default; owner, editor and user; every handler asks; a test shows an unauthorized person is refused. |
| `security-owasp` | library | `area:api`, `area:ui` | The studio accepts a website address to capture, uploaded images, and secrets for connections. | Validate input at the edge; serve an uploaded SVG so nothing in it runs (`brand.test.ts`); secrets never leave the server. |
| `testing` | library | all | `npm run check` and `npm run e2e` gate changes; tests use a made-up organisation so they never need a real workspace. | Put a test next to each behaviour; the sample organisation (`STUDIO_AUTH=local`) is the test double. |
| `act-as-the-signed-in-user` | project-local | `area:api`, `area:data`, `area:infra` | ADR-002. Changes every call to the workspace made for a person, and the list of what may use the app's service principal. | A call for a person carries that person's token; with none it is refused, never made as the app. A service principal is used only for a listed maintenance task. A static check that forbids `serviceToken()` outside the list is wanted (see Open decisions). |
| `apps-are-configuration` | project-local | `area:api`, `area:ui` | ADR-001. An app is its UMF definition and nothing else; a need the studio can't express is added to the studio. | No code in an app artifact (`app-artifacts.test.ts`); new capability goes in a vocabulary, widget or connector for every app. |

## Slots

| Slot | Filler | Source | Note |
|------|--------|--------|------|
| `deploy-target` | `databricks-apps` | `README.md` | Local runs are the other target. |
| `language-runtime` | Node 22 and TypeScript, not Bun | assumption from `package.json`, `README.md` ("Needs Node 22") | The library default is `typescript-bun`; the studio departs from it. See Project Overrides. |
| `frontend-framework` | React 19 with Vite and ux-builder widgets | `apps/studio/package.json` | Library has `react-vite`; the UI also depends on the vendored ux-builder. |
| `datastore` | PostgreSQL 18 (embedded PGlite, any Postgres, or Lakebase) | `server/db.ts` | |
| `e2e-framework` | Playwright | `npm run e2e` | |
| `auth-provider` | OIDC, or the Databricks workspace's forwarded identity | `server/auth.ts` | The library default `auth-local-sessions` is not used; `STUDIO_AUTH=local` is a test double only. |
| `architecture-style` | none selected | | Not stated; do not infer. |

## Project Overrides

| Concern | Practice | Override | Authority |
|---------|----------|----------|-----------|
| `language-runtime` | Library default Bun | Node 22 with `tsx` and the Node test runner | Needs ADR (not recorded; stated only in `README.md`) |
| `databricks-apps` | Library reference backend is Python (FastAPI) | Node server (`server/main.mjs`) | Needs ADR (as above) |
| `databricks-ai-gateway` | The app's service principal is granted the gateway service | The person is granted it; the app's principal is not used for model calls | ADR-002 |

## Area Labels

- `area:ui` — the studio UI (`apps/studio/src`) and `packages/app-runtime`
- `area:api` — the studio server (`apps/studio/server`)
- `area:data` — Postgres/Lakebase state, app data, catalog access
- `area:infra` — Databricks App deployment, `deploy/`, `scripts/`, CI
- `area:agent` — the App Expert, its model and its tools (`server/agent`)

## Concern Conflicts

| Conflict | Resolution |
|----------|------------|
| `databricks-ai-gateway` (grant to the app's principal) vs. `act-as-the-signed-in-user` | The person's access governs. Follow ADR-002; override recorded above. |
| `unity-catalog` read as the person vs. the studio's own state store, which has no person at start-up | The state store is a maintenance exception (M1 in ADR-002, pending confirmation). |

## Open decisions

1. Whether to enforce "no `serviceToken()` outside the maintenance list" with a test or lint rule.
2. Whether to add a `traceparent` header on model calls.
3. An ADR for the Node runtime departure, if the operator wants one.
