---
ddx:
  id: US-001
  authoring:
    home: repo
  links:
    - FEAT-001
---

# US-001: Sign in with the organisation's identity

**Feature**: FEAT-001
**Feature Requirements**: ID-01, ID-02, ID-03
**PRD Requirements**: P0.1
**Priority**: P0

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** builder
**I want** to sign in through my organisation's identity provider and be known with my groups
**So that** the studio treats me as me and lets me build only if my groups say so

## Context

Today a person signs in through an OIDC provider or, as a Databricks App, through the workspace. The studio needs their identity and groups before anything else.

## Walkthrough

1. A person opens the studio without signing in.
2. The studio answers only that sign-in is needed.
3. They sign in; the studio knows who they are and their groups.
4. If a group is named by `STUDIO_BUILDER_GROUPS`, they may build.

## Acceptance Criteria

- [ ] **US-001-AC1** — Given no sign-in, when any `/api` call is made (other than sign-in and health), then the answer says only that sign-in is needed (sign-in, health and `/api/me` are open). (`organisation.test.ts`: "without signing in…")
- [ ] **US-001-AC2** — Given the organisation's identity provider, when a person signs in, then the studio knows them and their groups. (`organisation.test.ts`: "people sign in through the organisation's identity provider, with their groups")
- [ ] **US-001-AC3** — Given a person not in a builder group, when they try to change an app, then it is refused. (`organisation.test.ts:76` shows a non-builder has `builder: false`; `:122` shows a non-builder's POST `/api/apps` is refused with 403. A non-builder editing an existing app has no test.)

## Edge Cases

- **Forwarded identity without a token**: the person is known by email only, with no groups; catalog access is refused with a request to sign in again.

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Not signed in | US-001-AC1 | no session | GET /api/apps | sign-in required |
| Signed in | US-001-AC2 | local identity provider | sign in as a sample person | identity and groups known |

## Dependencies

- **Feature Spec**: FEAT-001
- **Feature Requirements**: ID-01, ID-02, ID-03
- **PRD Requirements**: P0.1

## Out of Scope

Accounts of the studio's own.
