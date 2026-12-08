---
ddx:
  id: FEAT-018
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-018 — The app's backlog

**Feature ID**: FEAT-018
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App Expert; app definitions
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: The backlog is part of the app's UMF definition (`umf.app`), written by the App Expert and read by people in the studio.

## Overview

The studio acts as a person's product manager and product team. The App
Expert recommends how to meet a need with what the studio and its services
offer, builds as much as it can, and keeps improving the app with the person
over time. To do that across conversations, the app keeps its own backlog:
what it must do, what is built and what proves it, what is blocked and why,
what the person still needs to answer, and what was decided or assumed.

## Problem Statement

- **Current situation**: implemented. `umf.app` has a `backlog`; the App
  Expert keeps it with `putBacklogItem` and `removeBacklogItem`, reads it in
  the definition summary, and the Backlog panel shows it.
- **Before**: what the App Expert understood of a request lived only in one
  conversation. A new conversation started from the definition alone, so
  open questions, assumptions and requirements it couldn't build were lost.

## Requirements

BKL-01. Each app may hold a backlog of up to 500 items: requirements, questions, decisions and assumptions, each with an id, a title in the people's own words, and a status that suits its kind.
BKL-02. A requirement has a priority (now, next or later), a status (proposed, planned, building, built, blocked or dropped), the source it came from (a document's section, or the conversation), and, once built, the checks that prove it. A blocked requirement says why and, when it waits for a platform service, which one.
BKL-03. An open question carries the answer the app is built on meanwhile; an answered one, its answer. A decision says what was decided and why. An assumption is assumed until confirmed or rejected.
BKL-04. Validation refuses a backlog item whose status doesn't suit its kind, whose checks or related items don't exist, or that is blocked without a reason; it warns when a requirement is built and no check proves it.
BKL-05. The App Expert writes the backlog when it starts an app (from a requirements document or the conversation), keeps it true in the same batches as the changes it describes, and picks up from it in every later conversation about the app.
BKL-06. When the App Expert notes a studio gap that blocks a requirement, the gap names the item.
BKL-07. The Backlog panel shows the questions for the person first, then the requirements by priority with their status and whether their checks pass, then the decisions and assumptions. Changes go through the conversation, so the App Expert can act on them.
BKL-08. The backlog changes nothing the app does: a draft that differs from its latest release only in its backlog has nothing to publish.
BKL-09. A requirement may carry a reference of its own (`ref`, such as FR-13, unique in the app and never reused) and the area of the app it belongs to; the app's requirements document numbers and groups requirements by them (FEAT-022).

## Non-Functional Requirements

- **Privacy**: the backlog never holds the app's data, secrets or people's personal details.
- **Portability**: the backlog is part of the app's UMF definition, so it travels with the app to any host and to its variants.

## Edge Cases and Error Handling

- Updating an item keeps the fields not given, so a status change needs only the id and the status.
- Removing an item removes it from the items that pointed at it; a requirement someone asked for is marked dropped, with why, rather than removed.

## Dependencies

- **Other features**: FEAT-002, FEAT-003, FEAT-006; FEAT-022 makes the app's requirements document from the backlog.
- **Decision**: [ADR-005](../../02-design/adr/ADR-005-the-backlog-is-part-of-the-app.md).

## Out of Scope

- Telling an app's owner when a studio gap that blocks one of its requirements is closed (next: the gaps list names the item, so it can).
- Editing the backlog directly in the panel.
