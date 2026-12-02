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

## Diagrams

![From draft to everyone](../../visuals/release-pipeline.svg)

*What stages does a change go through before everyone uses it? A release can sit on one channel while an older one stays on another; migrations only add, so both keep working.* [Text version](../../visuals/release-pipeline.md) · [Source](../../visuals/src/release-pipeline.json)

![Which channels each person may use](../../visuals/channel-visibility.svg)

*Which release channels is a person allowed to take a release from? Openness widens from alpha to GA; a person gets the first open channel that has a release.* [Text version](../../visuals/channel-visibility.md) · [Source](../../visuals/src/channel-visibility.json)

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
REL-05. The system must refuse a change it cannot make without losing data (a column changed to a non-text type, or a key changed), and apply nothing.
REL-06. The release plan must refuse to publish while a required need is missing (secrets, data, catalog and identity needs; an optional secret, or a secret store that cannot be read, does not block), or a check fails.

#### Channels

REL-07. Channels open to a person must widen from alpha to GA: alpha people (the alpha release group, and editors who are builders) may use alpha, beta and GA; beta people (the beta release group) may use beta and GA; people the app is shared with may use GA. A person must get the first of alpha, beta, GA that is open to them and has a release (`releases.ts`, `channelsOpenTo`).
REL-08. A migration must never drop a table or a column, or delete a row, so an older release on one channel keeps working beside a newer one. (It may drop policies, foreign keys and check constraints, widen a column to text, and drop NOT NULL.)
REL-10. Publishing must put the release on alpha unless another channel is named; a first release therefore reaches no GA user until it is promoted.
REL-11. Editors must be able to set channels; only the owner must be able to set the release groups.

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
- **A beta person with no beta release**: gets GA, or nothing if GA has none.
- **A first release**: on alpha only, so GA people have no app until it is promoted.
- **Release group members**: may use the app at their channel even when it is not shared with them (`channelsOpenTo`).

## Constraints and Assumptions

- Live data is in PostgreSQL (Lakebase when deployed).
- `docs/previews-and-deployments.md` is a proposal for previews and published environments; it is not a requirement.

## Dependencies

- **Other features**: FEAT-003 (checks), FEAT-005 (who may use), FEAT-007 (needs).
- **PRD requirements**: P1.1.

## Out of Scope

- Separate published environments and Batten providers (proposal).
- Rolling live data back.
