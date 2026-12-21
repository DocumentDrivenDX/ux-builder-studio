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

- **Current situation**: implemented (`agent/conversations.ts`, `conversations.test.ts`, which sets no owner): one file per conversation on disk, with the model's history, a title, last activity, the app it is about, and whether it is archived. The architecture states that on Databricks the studio's state is in Lakebase (`STUDIO_STATE=database`) because the app's disk does not last.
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
HIS-06. A reply cut off by a restart must say so, in the conversation and in any tab waiting on it, and never leave a tab saying it is working. When the studio stops, it stops each running reply, keeps what it did, and adds a note that the reply was cut off. A reply still marked as running when the studio starts, because the studio crashed, gets the same note. A tab waiting on a reply asks the server every 45 seconds, and whenever its connection comes back, whether the reply is still being written. If it isn't, the tab stops waiting and says why, offering to continue (`conversations.ts`, `agent/index.ts`, `src/agent/turn-watch.ts`, `turn-cut-off.test.ts`). While a reply runs, the studio keeps its steps in the conversation after each finished tool call or round (`turn-journal.ts`, from the events the turn sends its tab). After a crash, the next start adds those steps before the note, so the conversation shows what the reply did and the model can continue from it. A tool call still running at the crash is left out.

HIS-07. The studio must keep a record of each App Expert reply for finding out what happened, because a host's own logs may last only hours: who asked, in which app, the model, when it started and ended, how it ended (completed, stopped, failed, or cut off by a restart), and each tool call with whether it worked, how long it took and why it was refused. It must never keep what anyone wrote, or a tool's input or result. Records are kept for 30 days, and only the organisation's admins can read them (`turn-log.ts`, `GET /api/agent/turn-log?days=N`, `turn-log.test.ts`).

#### Find

HIS-02. The system must list conversations newest first, filed by app, and leave out conversations with no message.
HIS-03. Search must match every word, in the title or a message, and give an excerpt.

#### Tidy

HIS-04. A person must be able to rename, archive and delete their conversations; a conversation still answering must not be archived or deleted.
HIS-05. A person must see and open only their own conversations. **Gap**: a conversation with no owner is visible to everyone (`conversations.ts`), and nothing tests ownership.

### Non-Functional Requirements

- **Reliability**: conversations go through the studio's file layer, so with `STUDIO_STATE=database` they are copied to the database and survive a restart on a host whose disk does not last. **Gap**: no test shows it.

## User Stories

None yet.

## Edge Cases and Error Handling

- **Conversation still running**: archive and delete return 409 "That conversation is still answering".
- **The studio restarts mid-reply** (a deploy): the reply ends with the note "My reply to this was cut off…", the tab shows "This reply was cut off" with Continue, and while the studio is stopping a new message is refused with "The studio is restarting". A deploy waits while replies are being written (`GET /api/agent/running`, up to 15 minutes), then refuses unless `STUDIO_DEPLOY_FORCE=1`.

## Constraints and Assumptions

- Conversation ids are random UUIDs; ownership is by the creator's email.

## Dependencies

- **Other features**: FEAT-001, FEAT-002.
- **PRD requirements**: none.

## Out of Scope

- Sharing a conversation with another person.
