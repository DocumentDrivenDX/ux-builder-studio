---
ddx:
  id: FEAT-013
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-013 — Release data steps

**Feature ID**: FEAT-013
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Releases and live data
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: None — single subsystem.

## Overview

A release can change the rows already in an app's live data: fill a new field,
move values to a new shape. The builder sees how many rows each step changes
before publishing; the host makes each step once.

## Problem Statement

- **Current situation**: implemented. `umf.app` `dataSteps` (`[{id, name, why, steps}]`)
  use the action steps' language with no parameters. `server/data-steps.ts`
  makes them in the release's migration transaction; the release plan dry-runs
  them to count rows; the Releases panel shows "Changes to the rows already there".
- **Desired outcome**: migration phases in Batten's platform assets, so any
  host can make them (a Batten gap today).

## Requirements

RDS-01. Each data step must be made once per live data, when the first release that has it is published, in the same transaction as that release's data model change.
RDS-02. Data steps act on every row (not only one person's), as the person role, with `user` as the person publishing; each change is in the audit trail as `data:<id>`.
RDS-03. The host must record which data steps it has made (`_data_steps`) and never make one again.
RDS-04. A refusal, or more than 10,000 rows in one step, must publish nothing: neither the data model change nor any step.
RDS-05. The release plan must say, before publishing, how many rows each pending data step would change.

## Dependencies

- **Other features**: FEAT-006, FEAT-012.

## Out of Scope

- Undoing a data step after it is published (a later release's data step does that).
