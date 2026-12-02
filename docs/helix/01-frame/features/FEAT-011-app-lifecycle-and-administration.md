---
ddx:
  id: FEAT-011
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-011 — App lifecycle and administration

**Feature ID**: FEAT-011
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Apps and releases
**Covered PRD Requirements**: none (not in the PRD; inferred from the routes in `server/api.ts`)
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the routes in `apps/studio/server/api.ts`,
> `apps.ts`, `access.ts` and `releases.ts`, found missing by the first review.
> Behaviour is read from code; most of it has no test (marked **Gap**).

## Overview

The everyday operations on an app that are not building it or releasing it:
creating, listing, trying a variant, restoring a version, trying the app as a
role, watching changes live, and deleting it.

## Ideal Future State

A builder keeps their apps tidy and safe: they can branch an idea as a variant,
go back to a version, try the app as each role before sharing, and delete an
app that was never published.

## Problem Statement

- **Current situation**: implemented across `api.ts` routes; only some paths are tested.
- **Desired outcome**: each operation has a stated rule and a test.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Directory | Which apps can I see; who are the people and groups | List the person's apps; a directory of people and groups for sharing |
| Versions | Go back, or branch | Version history, restore, variants |
| Try | See it as someone else | Run the draft as a sample person or a role ("try as role", editors) |
| Live view | See changes as they happen | Server-sent events when an app changes |
| Delete | Remove an app | Owner only, and refused once the app is published |

## Requirements

### Functional Requirements by Area

#### Directory

LIF-01. The system must list only the apps the person may open.
LIF-02. The system must offer a directory of people and groups for sharing.

#### Versions

LIF-03. The system must keep every version of an app, and let an editor restore an earlier one as a new version. **Gap**: restore has no test.
LIF-04. The system must let an editor make a variant of an app.

#### Try

LIF-05. The system must let editors run the draft as a role ("try as role"), and reset the draft's sample data and read its audit.
LIF-06. Once an app is published, the draft runtime must be closed to people who are not editors.

#### Live view

LIF-07. The system must tell open tabs when an app changes, so a preview refreshes (`/api/events`).

#### Delete

LIF-08. Only the owner must be able to delete an app, and not once it has been published.

### Non-Functional Requirements

- **Verifiability**: **Gap**: LIF-03 to LIF-08 are not exercised by tests named in the sources.

## User Stories

None yet.

## Edge Cases and Error Handling

- **Delete of a published app**: refused (`apps.ts`).
- **Draft runtime by a non-editor after publish**: refused.

## Constraints and Assumptions

- Group and people directory content comes from sign-in (FEAT-001).

## Dependencies

- **Other features**: FEAT-003, FEAT-005, FEAT-006.

## Out of Scope

- Release channels and groups (FEAT-006); sharing (FEAT-005).
