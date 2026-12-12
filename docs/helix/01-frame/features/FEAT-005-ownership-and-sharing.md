---
ddx:
  id: FEAT-005
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-005 — Ownership and sharing

**Feature ID**: FEAT-005
**Priority**: P0
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Identity and access
**Covered PRD Requirements**: P0.4
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

An app belongs to the person who made it, and is private until they share it.
Who may change it, who may use it, and who holds each of its roles is decided
here, apart from the app's definition and apart from the data's own rules.

## Ideal Future State

An owner shares an app with people, groups or the whole organisation, and each
sees what their part allows. Nothing is visible to anyone who has not been
given it.

## Diagram

![Who may do what with an app](../../visuals/sharing-matrix.svg)

*What may each kind of person do with an app?* [Text version](../../visuals/sharing-matrix.md) · [Source](../../visuals/src/sharing-matrix.json)

## Problem Statement

- **Current situation**: implemented (`access.ts`); apps made before sign-in existed have no owner, so every builder may change them and everyone may use them.
- **Desired outcome**: the same, with the legacy case written down.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Ownership | Whose is it | The creator is the owner |
| Sharing | Who else may use or edit it | Editors and users: people (`user:<email>`), groups (`group:<id>`) or `everyone` |
| Roles | Who has each of the app's roles | Assignments beyond the groups the definition names; the owner manages them |

## Requirements

### Functional Requirements by Area

#### Ownership

SHR-01. The system must make the creator an app's owner; the owner may open, use and share it, and may change it only if they are a builder.
SHR-02. The system must let only a builder change an app.
SHR-03. Apps must be private to their owner until shared, except to members of the app's release groups (FEAT-006), who may use it at their channel.

#### Sharing

SHR-04. Editors who are builders must be able to change an app; users must be able to open and use it. An editor who is not a builder cannot change it (`access.ts`, `canEdit`).
SHR-05. The system must accept a person, a group or everyone as an editor or user.

#### Roles

SHR-06. On live data, a person's roles must be the groups the definition names together with the owner's assignments.

### Non-Functional Requirements

- **Security**: an app not shared with a person is not found for them (404; `organisation.test.ts:108`). Conversations are private too (HIS-05).
- **Reliability**: an app whose `access.json` is missing or can't be read is closed to everyone, release groups and schedules included. Only an app made before the studio kept sharing (by its first version's date) is open without one. A new app's sharing is written before the app shows anywhere, and one that could not be written whole can be made again. Its owner and the admins see it in their list of apps with the reason, and open it by sharing it again; until they do, nobody is let in by the old rule for apps with no owner (`organisation.test.ts`).

## User Stories

- [US-005 — My apps are private until I share them](../user-stories/US-005-private-until-shared.md)

## Edge Cases and Error Handling

- **App with no owner (made before sign-in)**: every builder may change it and everyone may use it.
- **Someone asks for another person's conversation**: it is not found (404; `agent/index.ts`). Whether apps behave the same is not stated in the sources.

## Constraints and Assumptions

- Group membership comes from sign-in (FEAT-001).

## Dependencies

- **Other features**: FEAT-001.
- **PRD requirements**: P0.4.

## Out of Scope

- What a person may do to catalog data (FEAT-004; the catalog decides).
