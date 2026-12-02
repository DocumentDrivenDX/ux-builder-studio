---
ddx:
  id: US-002
  authoring:
    home: repo
  links:
    - FEAT-004
---

# US-002: A reporting app shows me what the catalog allows

**Feature**: FEAT-004
**Feature Requirements**: CAT-01, CAT-03, CAT-05
**PRD Requirements**: P0.2
**Priority**: P0

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** app user
**I want** a reporting app on catalog tables to show me only the rows and columns I may see
**So that** I see what I am allowed to, and nobody sees more through the app than through the catalog

## Context

The app reads rows with the token of whoever opens it, so grants, row filters and column masks apply to each person.

## Walkthrough

1. Two people open the same reporting app.
2. The studio reads the catalog for each with their own token.
3. Each sees rows filtered and columns masked for them.

## Acceptance Criteria

- [ ] **US-002-AC1** — Given two people with different grants, when each opens the app, then each sees the rows and masked columns the catalog gives them. (`organisation.test.ts`: "a reporting app on the catalog: rows are the catalog's, filtered and masked for whoever is looking")
- [ ] **US-002-AC2** — Given a person, when they browse, then the catalog tree shows only what they may read and says what they may change. (`organisation.test.ts`: "the catalog shows each person only what they may read…")

## Edge Cases

- **No catalog token**: 401, sign in again.

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Different grants | US-002-AC1 | two sample people | open the app | different rows and masks |

## Dependencies

- **Feature Spec**: FEAT-004
- **Feature Requirements**: CAT-01, CAT-03, CAT-05
- **PRD Requirements**: P0.2

## Out of Scope

Writing rows.
