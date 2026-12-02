---
ddx:
  id: FEAT-006
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-006 — Releases and live data

**Feature ID**: FEAT-006
**Priority**: P1
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Apps and releases
**Covered PRD Requirements**: P1.1
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

A builder previews the draft on sample data. Publishing makes a numbered
release and moves the app's live data forward by a migration that keeps every
row. Channels (alpha, beta, GA) decide which release each person gets.

## Ideal Future State

A release goes to alpha, then beta, then everyone, and an older release on one
channel keeps working beside a newer one on another. Nobody loses a row, and
each live change is in an audit trail.

## Problem Statement

- **Current situation**: implemented and tested (`releases.test.ts`).
- **Desired outcome**: unchanged; stated so that a regression is a spec failure.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Draft | Try changes safely | Draft schema `app_<id>`, rebuilt with sample data when the data model changes |
| Release | Make it live | Numbered release, a fixed copy of one version, migration of `live_<id>` |
| Channels | Who gets which release | alpha, beta, ga; first open channel that has a release |
| Audit | Who changed what | Trail of who, which action, which release, before and after |

## Requirements

### Functional Requirements by Area

#### Draft

REL-01. The system must keep the draft apart from live data; sample data must never reach live data.

#### Release

REL-02. The system must number releases 1, 2, 3… and keep each as a fixed copy.
REL-03. The first release must create live data, empty.
REL-04. A migration must keep every row: a new record is a new table, a new field a new, nullable column, a removed field or record is retired with its data kept.
REL-05. The system must refuse a change that would lose data, and apply nothing.
REL-06. The release plan must refuse to publish while a required need is missing, or a check fails.

#### Channels

REL-07. A person must get the first channel open to them that has a release: alpha people and editors get alpha; beta people get beta, and alpha when beta has none; everyone the app is shared with gets GA.
REL-08. Migrations must only add, so an older release on one channel keeps working beside a newer one.

#### Audit

REL-09. The system must record, for every change to live data, who, which action, which release, and before and after.

### Non-Functional Requirements

- **Reliability**: a migration is applied all or nothing (`releases.test.ts`: "nothing is applied").

## User Stories

- [US-006 — A release keeps every row](../user-stories/US-006-release-keeps-rows.md)
- [US-007 — A release reaches people by channel](../user-stories/US-007-channels.md)

## Edge Cases and Error Handling

- **A new field on a release already on GA**: the column is nullable so GA's older release stays valid.
- **A yes/no field added**: defaults to no.

## Constraints and Assumptions

- Live data is in PostgreSQL (Lakebase when deployed).
- `docs/previews-and-deployments.md` is a proposal for previews and published environments; it is not a requirement.

## Dependencies

- **Other features**: FEAT-003 (checks), FEAT-005 (who may use), FEAT-007 (needs).
- **PRD requirements**: P1.1; P2.1 (proposal).

## Out of Scope

- Separate published environments and Batten providers (proposal).
- Rolling live data back.
