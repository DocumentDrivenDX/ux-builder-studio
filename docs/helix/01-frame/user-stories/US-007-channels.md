---
ddx:
  id: US-007
  authoring:
    home: repo
  links:
    - FEAT-006
---

# US-007: A release reaches people by channel

**Feature**: FEAT-006
**Feature Requirements**: REL-07, REL-08
**PRD Requirements**: P1.1
**Priority**: P1

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** builder
**I want** to send a release to alpha people first, then beta, then everyone
**So that** a change is tried by a few before it reaches all

## Context

Channels are alpha, beta and GA; a person gets the first open channel that has a release.

## Walkthrough

1. The builder publishes release 2 to alpha.
2. Alpha people and editors who are builders use release 2; everyone else stays on release 1.
3. They promote it to beta, then GA.

## Acceptance Criteria

- [ ] **US-007-AC1** — Given release 2 on alpha only, when an alpha person and a GA person open the app, then the alpha person gets release 2 and the GA person gets release 1. (`releases.test.ts`: "channels: alpha people and editors get alpha, everyone the app is shared with gets GA")
- [ ] **US-007-AC2** (traces to FEAT-005 SHR-06) — Given roles on live data, when a person uses the app, then their roles are the definition's groups together with the owner's assignments. (`releases.test.ts`: "roles on live data…")

## Edge Cases

- **Beta has no release**: beta people get GA, or nothing if GA has none.
- **Publishing**: goes to alpha unless another channel is named.

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Alpha only | US-007-AC1 | release 2 on alpha | alpha and GA person open | release 2; release 1 |

## Dependencies

- **Feature Spec**: FEAT-006
- **Feature Requirements**: REL-07, REL-08
- **PRD Requirements**: P1.1

## Out of Scope

Separate published environments.
