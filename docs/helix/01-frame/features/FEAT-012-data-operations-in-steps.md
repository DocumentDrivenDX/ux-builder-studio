---
ddx:
  id: FEAT-012
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-012 — Data operations in steps

**Feature ID**: FEAT-012
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App definitions; app runtime
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: None — single subsystem.

## Overview

An action can change more than one row: several changes in order, values the
host works out, and every row a condition keeps, all or nothing. Bulk approve,
carry last week forward, duplicate an invoice with its lines, cascade a status.

## Problem Statement

- **Current situation**: implemented. `umf.app` `actionSteps` carry out a
  `umf.actions` action bound to the handler profile `umf.app 0.1.0`
  (`handler: steps:<action id>`). The engine runs the steps in the action's one
  store transaction (`packages/app-definition/src/engine.mjs`, `carryOut`).
- **Desired outcome**: the same behaviour on every host that runs `umf.app`
  apps. Batten's local host runs them in one transaction since profile
  `umf.app.local-postgres/2` (see
  [Batten alignment](../../../batten-alignment.md)).

## Requirements

DOP-01. An action bound to `steps:<action id>` must run its steps in order, in one transaction: any refusal undoes every step.
DOP-02. A step creates, updates or deletes rows of one record: one row (a parameter or an earlier create), a copy per matching row (`from`), or every row its `where` keeps; values are `umf.app.expr` expressions over `params`, `user`, `today`, `now`, `row` and `created.<step id>`.
DOP-03. A step sees only the rows the person may see, and refuses the action (TOO_MANY_ROWS) past 256 rows.
DOP-04. The action's write and read frames must declare each step's record and fields; validation refuses steps that write outside them.
DOP-05. A collection's bulk actions bound from the selection run the action on every selected row as one change.
DOP-06. Values a person must not forge (who approved, when) are computed by the host (`compute`), never asked for.

## Edge Cases and Error Handling

- A step that would touch more than 256 rows refuses the whole action, with nothing changed.
- A refused precondition or access rule on any step refuses the action.

## Dependencies

- **Other features**: FEAT-003, FEAT-006.
- **Decision**: [ADR-003](../../02-design/adr/ADR-003-action-steps-as-a-handler-profile.md).

## Out of Scope

- Calls to other services inside steps (`umf.connect` actions stay their own).
- Multi-step flows with compensation (`umf.actions.saga`).
