---
ddx:
  id: US-004
  authoring:
    home: repo
  links:
    - FEAT-002
---

# US-004: The expert uses my own access to the model

**Feature**: FEAT-002
**Feature Requirements**: EXP-04, EXP-05, EXP-06, EXP-08
**PRD Requirements**: P0.5
**Priority**: P0

> Backfilled 2026-12-02. Acceptance criteria are taken from the test named in
> each; "no test" marks a criterion the sources state but nothing exercises.

## Story

**As a** builder
**I want** the App Expert's model calls to be made with my own token
**So that** my permissions and the workspace's usage records apply to me, and a missing grant shows up on my own turn

## Context

ADR-002. The first deployment called the model as the app's service principal; a start-up check reported "Forbidden" for everyone.

## Walkthrough

1. A builder sends a message.
2. The studio asks for the model for that turn with the builder's token.
3. The endpoint is called with that token; usage is recorded against the builder.
4. If it refuses, the builder's turn says why.

## Acceptance Criteria

- [ ] **US-004-AC1** — Given a signed-in builder, when a turn runs, then the endpoint is called with that builder's token. (no test on this branch; `model-identity.test.ts` exists only on branch `fix/model-as-signed-in-user`, PR 2)
- [ ] **US-004-AC2** — Given a request with no token, when the model is asked for, then nothing is sent and the message says to sign in again. (same)
- [ ] **US-004-AC3** — Given start-up, when the studio starts, then it makes no model call. (no test)
- [ ] **US-004-AC4** — Given two builders, when each sends a message, then each call carries its own builder's token. (same as AC1)

## Edge Cases

- **Token expired**: target behaviour, not in the code today: the turn fails with a request to sign in again; the conversation is kept.

## Test Scenarios

| Scenario | AC ID | Input / State | Action | Expected Result |
|---|---|---|---|---|
| Per person | US-004-AC1, AC4 | two tokens | one turn each | two calls, two bearer tokens |
| No token | US-004-AC2 | no token | ask for the model | nothing sent |

## Dependencies

- **Feature Spec**: FEAT-002
- **Feature Requirements**: EXP-04, EXP-05, EXP-06, EXP-08
- **PRD Requirements**: P0.5

## Out of Scope

Which model is used.
