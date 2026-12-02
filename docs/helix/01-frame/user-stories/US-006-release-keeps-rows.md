---
ddx:
  id: US-006
  authoring:
    home: repo
  links:
    - FEAT-006
---

# US-006: A release keeps every row

**Feature**: FEAT-006
**Feature Requirements**: REL-03, REL-04, REL-05
**PRD Requirements**: P1.1
**Priority**: P1

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** builder
**I want** to publish a new version of an app without losing any live data
**So that** people using the app keep their work

## Context

The first release makes live data. Later releases move it forward by a migration.

## Walkthrough

1. The builder adds a record, adds a field and retires a field.
2. They publish.
3. The migration adds a table, adds a nullable column, and retires the old column with its data.
4. If a change would lose data, nothing is applied.

## Acceptance Criteria

- [ ] **US-006-AC1** — Given a first release, when published, then live data exists, empty, and the draft's sample data stays apart. (`releases.test.ts`: "the first release creates the live data, empty…")
- [ ] **US-006-AC2** — Given a new record, a new field and a retired field, when published, then no row is lost. (`releases.test.ts`: "a new record, a new field and a retired field migrate…")
- [ ] **US-006-AC3** — Given a change that would lose data, when published, then it is refused and nothing is applied. (`releases.test.ts`: "a change that would lose data is refused…")

## Edge Cases

- **A yes/no field added**: defaults to no.

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Lossy change | US-006-AC3 | a release that changes `hours` to a date type | publish | refused, nothing applied |

## Dependencies

- **Feature Spec**: FEAT-006
- **Feature Requirements**: REL-03, REL-04, REL-05
- **PRD Requirements**: P1.1

## Out of Scope

Rolling back live data.
