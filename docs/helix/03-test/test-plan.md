---
ddx:
  id: TP-001
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Test Plan

> Backfilled 2026-12-02 from `apps/studio/test/*.test.ts`, `package.json` scripts
> and the README. It states what exists and what is missing; it adds no new
> framework. Counts are not recorded: re-measure with `npm test`.

## Strategy

**Goal**: a change to the studio is safe to deploy when typecheck, the unit and integration tests, the OUI manifest check and the end-to-end test pass, and the acceptance criteria of the P0 stories are each exercised by a test.

**Out of scope**: tests against a real workspace. The automated tests use a made-up organisation (`STUDIO_AUTH=local`) so they never depend on one.

## Framework Selection & Cost

| Layer | Framework | Justification | CI Time Impact | Maintenance Burden |
|-------|-----------|---------------|---------------|--------------------|
| Unit and integration | Node test runner with `tsx` (`npm test`) | In use; real PostgreSQL (embedded) for data tests | not measured | Low |
| E2E | Playwright, with the scripted App Expert (`npm run e2e`) | In use | not measured | Medium |
| Static | `tsc --noEmit` and the OUI manifest (`npm run check`) | In use | not measured | Low |

**Cost/benefit summary**: not stated in the sources.

## Diagram

![How the acceptance criteria are tested](../visuals/criteria-coverage.svg)

*How many of the P0 and P1 acceptance criteria does a test exercise?* [Text version](../visuals/criteria-coverage.md) · [Source](../visuals/src/criteria-coverage.json)

## Critical Paths (P0)

1. Sign in through an identity provider and be known with groups (US-001).
2. A reporting app and a data-management app act as the user; an app cannot widen access (US-002, US-003).
3. The App Expert's model call carries the signed-in person's token (US-004).
4. Apps and conversations are private to their owner (US-005).
5. A release keeps every row and refuses a lossy change (US-006).
6. The deploy fails, naming the missing resource or scope (FEAT-010).

## Acceptance Criteria Layer Allocation

| AC class / source | Story Test Plan | Primary Layer | Why this layer |
|-------------------|-----------------|---------------|----------------|
| Identity, catalog as the person, app privacy (US-001 to US-003, US-005) | existing: `organisation.test.ts` | Integration | Needs the sample identity provider and the Postgres-backed catalog stand-in, so a refusal comes from the catalog |
| Model identity (US-004) | `model-identity.test.ts` (branch `fix/model-as-signed-in-user`, PR 2) | Unit with a fake `fetch` | Proves the token on the wire without a model |
| Releases and channels (US-006, US-007) | existing: `releases.test.ts` | Integration | Needs a live schema and migrations |
| Checks (US-008) | existing: `app-artifacts.test.ts` | Integration | Runs on real Postgres |
| Deploy checks (FEAT-010) | none | Unit on the script with a stubbed CLI | **Gap** |

## Secondary Paths (P1-P2)

- **P1**: connections and secrets (`connect.test.ts`); conversation history (`conversations.test.ts`); concurrent changes (`concurrency.test.ts`); diagrams (`diagrams.test.ts`); expressions, week grid and moving schedule events (`engine.test.ts`, `week-grid.test.ts`, `schedule-move.test.ts`, `chart.test.ts`).
- **P2**: brand capture and kits (`brand.test.ts`); rules catalog (`rules.test.ts`).

## Test Data Strategy

The sample organisation, Harbor & Vale LLP (fictional), with people, groups and a catalog stand-in with grants, row filters and masks. Apps in `examples/apps` and recorded builds in `apps/studio/fixtures/recordings` are replayed through the real agent, rooms and validation.

## Known Gaps

- No test that the deploy script refuses a missing resource or scope.
- No test that no route returns a session token.
- No test that start-up makes no workspace call as the app.
- No test that a non-builder cannot edit an existing app, or that conversations are private to their owner.
- No test that a failing check blocks publishing (US-008-AC2).
- No observability test: there is no error logging to test (RISK-003).

Also without a feature or test-plan entry: the studio UI (`src/pages`, `src/panels`, `src/rooms`), the sample organisation (`server/org`), and the scripts `app:build`, `app:export`, `dev:databricks-like`, `diagrams:docs` and `bench-validation`. Charts, the week grid, moving schedule events and the engine are tested (`chart.test.ts`, `week-grid.test.ts`, `schedule-move.test.ts`, `engine.test.ts`) but belong to no feature here.

## Build Commands

```bash
npm run check   # typecheck, tests, OUI manifest
npm run e2e     # Playwright, scripted App Expert (CI runs `node scripts/user-test.mjs --scripted`)
```

**Blocking gate**: `npm run check` and `npm run e2e` pass.
