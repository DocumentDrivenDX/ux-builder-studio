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
**I want** my apps and conversations to be mine until I share them
**So that** nobody else sees work in progress

## Context

Each app and conversation has an owner. Sharing is by person, group or everyone.

## Walkthrough

1. A builder makes an app.
2. Only they see it.
3. They share it with a group as users or editors.
4. People in the group then see or change it, by their part.

## Acceptance Criteria

- [ ] **US-005-AC1** — Given two people, when one makes an app and a conversation, then the other cannot open either. (`organisation.test.ts`: "each person's conversations and apps are their own")
- [ ] **US-005-AC2** — Given an app shared with a group as users, when a group member opens it, then they may use but not change it. (no test)

## Edge Cases

- **An app made before sign-in existed**: every builder may change it; everyone may use it.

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
