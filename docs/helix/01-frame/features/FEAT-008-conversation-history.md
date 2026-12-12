---
ddx:
  id: FEAT-008
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-008 — Conversation history

**Feature ID**: FEAT-008
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App Expert
**Covered PRD Requirements**: none (not in the PRD; inferred from the product)
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

The App Expert's conversations are kept so they survive a reload, a restart and
a new tab, and a person can return to them.

## Ideal Future State

A builder finds an earlier conversation by app or by words, renames or archives
it, and sees only their own.

## Problem Statement

- **Current situation**: implemented (`agent/conversations.ts`, `conversations.test.ts`): one file per conversation on disk, with the model's history, a title, last activity, the app it is about, and whether it is archived. The architecture states that on Databricks the studio's state is in Lakebase (`STUDIO_STATE=database`) because the app's disk does not last.
- **Desired outcome**: the same on every host.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Keep | Do not lose my conversation | Persist each turn's messages as the worker returns them |
| Find | Get back to one | List newest first, filed by app; search every word in title or message, with an excerpt |
| Tidy | Rename, archive, delete | Per person |

## Requirements

### Functional Requirements by Area

#### Keep

HIS-01. The system must keep each conversation with the model's history so it restores as text, tool calls with their arguments, and their results.

#### Find

HIS-02. The system must list conversations newest first, filed by app, and leave out conversations with no message.
HIS-03. Search must match every word, in the title or a message, and give an excerpt.

#### Tidy

HIS-04. A person must be able to rename, archive and delete their conversations; a conversation still answering must not be archived or deleted.
HIS-05. A person must see and open only their own conversations. One with no owner (from before sign-in) opens for an admin someone chose (or the studio's settings name) alone, and becomes theirs if they go on with it.

### Non-Functional Requirements

- **Reliability**: conversations go through the studio's file layer, so with `STUDIO_STATE=database` they are copied to the database and survive a restart on a host whose disk does not last. **Gap**: no test shows it.

## User Stories

None yet.

## Edge Cases and Error Handling

- **Conversation still running**: archive and delete return 409 "That conversation is still answering".

## Constraints and Assumptions

- Conversation ids are random UUIDs; ownership is by the creator's email.

## Dependencies

- **Other features**: FEAT-001, FEAT-002.
- **PRD requirements**: none.

## Out of Scope

- Sharing a conversation with another person.
