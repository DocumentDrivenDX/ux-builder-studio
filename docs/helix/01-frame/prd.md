---
ddx:
  id: prd
  authoring:
    home: repo
  links:
    - product-vision
kind: product
---

# Product Requirements Document

> Backfilled 2026-12-02 from `README.md`, `docs/`, and the test names in
> `apps/studio/test/`. Requirements the sources state are cited. Priorities and
> anything marked **inferred** are not stated by them and need the operator's
> confirmation. Nothing here is a new requirement except where the source says
> "operator direction".

## Summary

UX Builder Studio is an app builder. A person describes an app to an App Expert
and the studio builds it as a UMF definition: records, access rules, actions,
screens, connections and checks. People sign in as themselves; apps read and
change the organisation's catalog data as whoever uses them, so the workspace's
grants, row filters and column masks always apply. The studio runs on a
developer machine or as a Databricks App, where sign-in, catalog, database,
secrets and model are the workspace's. The studio acts as the signed-in person
for everything done on their behalf, and as a service principal only for a
short written list of maintenance tasks (ADR-002).

## Problem and Goals

### Problem

Not stated beyond the README's framing: building business apps over governed
data normally means code and a way around the data's permissions. **Inferred**;
the operator should supply the real problem statement and who has it.

### Goals

1. A person builds, checks and releases an app by conversation, with no app code.
2. Every catalog read and change is made as the person using the app.
3. The studio runs as a Databricks App on the workspace's own services.
4. Every call made on a person's behalf, including model calls, is authorized as
   and recorded against that person (operator direction, ADR-002).

### Success Metrics

No targets are stated in the sources. Hypotheses, for the operator to accept or delete:

| Metric | Target | Measurement Method |
|--------|--------|--------------------|
| Model and catalog calls made with a person's token | 100% of calls made for a person | Compare workspace usage records with signed-in users |
| Apps released with all checks passing | No target | Studio release records |

### Non-Goals

- Hosting apps outside the workspace the studio runs in. **Inferred**: the
  deployment document is marked a proposal.
- Letting an app widen what the catalog shows a person (`README.md`).

## Users and Scope

### Primary Persona: Builder

**Role**: A person in a group named by `STUDIO_BUILDER_GROUPS` (default
`studio-builders`, but `*` in `databricks-cli` mode and in the deployed app; `*` allows everyone).
**Goals**: Build and change an app by conversation.
**Pain Points**: Not stated.

### Secondary Persona: App user

**Role**: A person an app is shared with, directly or through a group.
**Goals**: Use an app over data they are allowed to read or change.
**Pain Points**: Not stated.

### User Needs

| Need | Importance | Evidence | Confidence | Status |
|------|------------|----------|------------|--------|
| Build an app without writing code | high | README | medium | assumed |
| See only the catalog data I may read, in an app | high | README, `organisation.test.ts` | high | assumed |
| Keep my apps private until I share them | high | README, `organisation.test.ts` | high | assumed |
| Have my model use recorded as mine | high | Operator direction, 2026-12-02 | high | assumed |

## Requirements

### Must Have (P0) (**inferred** priorities)

1. People sign in through the organisation's identity provider or the workspace, with their groups.
2. Catalog reads and changes are made with the using person's token.
3. An app cannot widen what the catalog allows its user.
4. Apps are private to their owner until shared.
5. Model calls on a person's behalf use that person's identity.
6. The studio runs as a Databricks App, deployed from CI. Its platform resources and scopes are declared in `databricks.yml`; they are still created outside this repository.

### Should Have (P1) (**inferred**)

1. An app's checks run before every release.
2. Server and browser errors are logged where operators can read them.

### Nice to Have (P2)

1. Previews and published environments (`docs/previews-and-deployments.md`, a proposal).

## Functional Requirements

### Subsystem: Identity and access

- Sign-in modes: `oidc`, `databricks` (as a Databricks App), `databricks-cli` (local), `local` (tests), `none` (`README.md`, "Signing in").
- A person's groups come from the workspace or the identity provider; builder status comes from `STUDIO_BUILDER_GROUPS`.
- Without a person's token, the studio has the person's identity only and cannot read the catalog as them.

### Subsystem: App Expert

- Builds and changes an app by typed operations; UMF validates every version.
- The model is `anthropic:`, `openai:`, `ollama:`, `databricks:<endpoint>`, or `scripted` (`server/agent/model.ts`).
- On Databricks the model is a serving endpoint in the workspace. The identity it is called with is governed by ADR-002.

### Subsystem: Apps and releases

- An app is a UMF definition (ADR-001). Releases deploy its tables and run its checks.
- Reporting, data management and own-data apps are supported (`README.md`).

### Subsystem: Databricks deployment

- The app needs resources `sql-warehouse`, `postgres`, `model` and `files` and user scopes `sql`, `catalog.catalogs:read`, `catalog.schemas:read`, `catalog.tables:read`, `serving.serving-endpoints`, plus a secret scope its principal may write.
- Deploy is `npm run deploy:databricks`; it checks that the four resources and the five scopes exist and fails if one is missing (permission levels are not checked).
- The studio's own records that moved to Batten (today: the gaps list) work in the deployed studio too. Its server runs the same definition with the same engine, as the signed-in person with their groups; a test compares its answers with Batten's, refusals included.
- The deployed studio does not run Batten's own Databricks host yet: that host admits only people listed by hand (a group can add roles to them, not let anyone in), needs an operator to make its database roles, and Batten's installation of an app's own tables is refused on Lakebase today ([the plan](../02-design/studio-on-batten-plan.md#the-deployed-studio) says what remains to be tried).
- Who may open, change and share an app is still kept in the studio's files, in both builds. It moves next, once, with teams and admins; the [design](../02-design/studio-on-batten-plan.md#stage-4-sharing) keeps every rule of today and waits for Batten's local host to take callers the studio's server signed in, and to keep its rows when a table gains a field. It already keeps them across builds with the same tables. The deployed studio loses nothing by waiting.

## Acceptance Test Sketches

Existing tests that already pin behaviour (names from `apps/studio/test/organisation.test.ts`):

| Requirement | Scenario | Test |
|-------------|----------|------|
| P0.1 | People sign in through the organisation's identity provider, with their groups | existing |
| P0.2, P0.3 | A reporting app on the catalog: rows are the catalog's, filtered and masked for whoever is looking; an app can't ask for more than the person has | existing |
| P0.4 | Each person's conversations and apps are their own | existing |
| P0.5 | The App Expert's model call carries the signed-in person's token | **missing** |
| P0.6 | A deploy to a workspace whose app lacks a resource or a scope fails with it named | `deploy.test.ts`, with a stand-in command line |

## Technical Context

Node 22, TypeScript, Vite, PostgreSQL 18, Valkey/Redis, UMF 0.10.10, `@ouispec/agent-worker` 0.25.2, ux-builder as a submodule with local patches. See the architecture.

## Constraints, Assumptions, Dependencies

### Constraints

- Every deployed file is under Databricks Apps' 10 MB limit.

### Assumptions

- A user authorization scope exists that lets a person's token call a serving endpoint (**unverified**).

### Dependencies

UMF, Batten, ux-builder, OUI, and a Databricks workspace with Unity Catalog, a SQL warehouse, Lakebase and model serving.

## Risks

| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|------------|
| The agent worker takes one model at start-up, so per-person model credentials need a design change | high | high | Resolve in a design, then test (P0.5) |
| The platform resources are created outside this repository and can drift from what the deploy script checks | medium | medium | Declare them in a bundle spec |
| Failures are not logged (model errors, browser errors) | high | medium | P1.2 |

## Open Questions

1. Who is the product for, what do they use today, and what is the target? (vision)
2. Which maintenance tasks, if any, beyond M1 and M2 in ADR-002?
3. Can the Lakebase connection be per person?
4. Can secret writes be per person?

## Success Criteria

Hypotheses only: P0.1 to P0.6 hold, each with a passing test, and no code path
calls the workspace as a service principal outside the ADR-002 list.
