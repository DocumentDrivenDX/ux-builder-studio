---
ddx:
  id: US-005
  authoring:
    home: repo
  links:
    - FEAT-005
---

# US-005: My apps are private until I share them

**Feature**: FEAT-005
**Feature Requirements**: SHR-01, SHR-03, SHR-04, SHR-05
**PRD Requirements**: P0.4
**Priority**: P0

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** builder
**I want** my apps to be mine until I share them
**So that** nobody else sees work in progress

## Context

Each app has an owner. Sharing is by person, group or everyone.

## Walkthrough

1. A builder makes an app.
2. Only they see it.
3. They share it with a group as users or editors.
4. People in the group then see or change it, by their part.

## Acceptance Criteria

- [ ] **US-005-AC1** — Given two people, when one makes an app, then the other gets 404 for it until it is shared. (`organisation.test.ts:108`) Conversation privacy is not tested (FEAT-008 HIS-05).
- [ ] **US-005-AC2** — Given an app shared with a group as users, when a group member opens it, then they may use but not change it. (`organisation.test.ts:109-115`: a litigation-group member reads the snapshot; her change request is refused with 403)

## Edge Cases

- **An app with no owner** (from before sign-in, or whose sharing was damaged): closed to everyone until an admin names its owner.
- **Release group members**: may use the app at their channel without it being shared with them.

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Private | US-005-AC1 | two people | the second opens the first's app | not allowed |

## Dependencies

- **Feature Spec**: FEAT-005
- **Feature Requirements**: SHR-01, SHR-03, SHR-04, SHR-05
- **PRD Requirements**: P0.4

## Out of Scope

Sharing conversations.
