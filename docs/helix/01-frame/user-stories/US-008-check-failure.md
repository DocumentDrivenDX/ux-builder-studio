---
ddx:
  id: US-008
  authoring:
    home: repo
  links:
    - FEAT-003
---

# US-008: A check that stops holding says which step failed

**Feature**: FEAT-003
**Feature Requirements**: DEF-04, DEF-05, DEF-06
**PRD Requirements**: P1.1
**Priority**: P1

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** builder
**I want** to know exactly what broke when a check fails
**So that** I can fix the app before it reaches anyone

## Context

Checks run on sample data as sample people before each release.

## Walkthrough

1. The builder changes an app.
2. They run the checks, or publish.
3. A check fails; the studio names the check, the step and the reason.
4. Publishing is blocked until it passes.

## Acceptance Criteria

- [ ] **US-008-AC1** — Given a check that no longer holds, when checks run, then the failure names the step and why. (`app-artifacts.test.ts`: "a check that no longer holds fails, saying which step and why")
- [ ] **US-008-AC2** — Given a failing check, when the builder publishes, then the release plan blocks it. (`releases.test.ts`)

## Edge Cases

- **A check that touches data**: each check runs on a fresh copy of the samples, so live data is never touched.

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Broken rule | US-008-AC1 | an edited rule | run checks | step and reason reported |

## Dependencies

- **Feature Spec**: FEAT-003
- **Feature Requirements**: DEF-04, DEF-05, DEF-06
- **PRD Requirements**: P1.1

## Out of Scope

Writing checks (the App Expert does this).
