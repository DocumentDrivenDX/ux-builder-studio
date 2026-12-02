---
ddx:
  id: US-003
  authoring:
    home: repo
  links:
    - FEAT-004
---

# US-003: An app cannot give me more than I have

**Feature**: FEAT-004
**Feature Requirements**: CAT-03, CAT-04
**PRD Requirements**: P0.3
**Priority**: P0

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** data owner
**I want** an app never to show or change more than the catalog allows its user
**So that** governed data stays governed however an app is built

## Context

An app may narrow what the catalog shows, never widen it.

## Walkthrough

1. A builder asks for a change to a table the person can only read.
2. The studio refuses; the change is not made.
3. For a person who may change the table, a data-management app changes it, in the catalog, as them.

## Acceptance Criteria

- [ ] **US-003-AC1** — Given a person with read-only access, when an app asks to change the table, then it is refused. (`organisation.test.ts`: "an app can't ask for more than the person has…")
- [ ] **US-003-AC2** — Given a person who may change the table, when they use a data-management app, then the change is made in the catalog as them. (`organisation.test.ts`: "a data management app: …")

## Edge Cases

- **A grant removed after the app is built**: the next call is refused by the catalog (not shown by a test).

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Read-only | US-003-AC1 | read-only person | change a row | refused |
| May change | US-003-AC2 | writer | add a row | row in the catalog, as the writer |

## Dependencies

- **Feature Spec**: FEAT-004
- **Feature Requirements**: CAT-03, CAT-04
- **PRD Requirements**: P0.3

## Out of Scope

Catalog administration.
