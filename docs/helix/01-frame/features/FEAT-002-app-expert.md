---
ddx:
  id: FEAT-002
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-002 — App Expert

**Feature ID**: FEAT-002
**Priority**: P0
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App Expert
**Covered PRD Requirements**: P0.5
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

A person describes an app to the App Expert, which builds and changes it
through typed operations and shows the result as it goes. The expert's model is
called as the person.

## Ideal Future State

A builder talks to the expert and watches the app change. Each model call is
authorized as that builder and recorded against them. If the model is not
available to them, they are told why in plain words on their own turn.

## Diagram

![A turn calls the model as the person](../../visuals/model-as-person.svg)

*What happens, step by step, when a builder sends the App Expert a message?* [Text version](../../visuals/model-as-person.md) · [Source](../../visuals/src/model-as-person.json)

## Problem Statement

- **Current situation**: the model was called as the app's service principal. A start-up check, which has no person, reported "The AI model is not available: Forbidden", and usage would have been recorded against the app. A change that calls the model with the person's token is open (PR 2 on this repository).
- **Desired outcome**: ADR-002 holds for the model.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Conversation | Ask for an app and refine it | Turns, tools, history; changes through typed operations |
| Model | Which model answers me | A provider chosen by `STUDIO_MODEL` (`anthropic:`, `openai:`, `ollama:`, `databricks:<endpoint>`, `scripted`) |
| Availability | Why is the expert not answering | A plain reason on the person's own turn |

## Requirements

### Functional Requirements by Area

#### Conversation

EXP-01. The system must let a signed-in person start a conversation, send messages, and stop a turn that is running. (No builder check is made today; changing an app still needs one.)
EXP-02. The expert must change an app only through typed operations that UMF validates.
EXP-03. A new message must supersede a turn still running in the same conversation.

#### Model

EXP-04. When the model is a Databricks serving endpoint, the system must call it with the signed-in person's token.
EXP-05. When the person's token is missing, the system must not call the model and must not use the app's service principal.
EXP-06. The system must not probe the model at start-up with the app's credentials.
EXP-07. Without a model key, the expert must be a scripted builder that replays one recorded build; it is not a language model.

#### Availability

EXP-08. When a turn fails because the model refuses or is unavailable to the person, the system must say so on that turn, in words that name the cause where it can tell. **Gap**: today a global banner distinguishes only credits and a rejected key (`agent/index.ts`); a grant or scope cause, and per-turn reporting, are target behaviour.

### Non-Functional Requirements

- **Security**: no model provider key leaves the workspace when the model is a serving endpoint.
- **Observability**: a model failure must be written to the server log with the turn and the person's identity. **Gap**: today it is only shown as a banner (architecture, "Quality Attributes").

## User Stories

- [US-004 — The expert uses my own access to the model](../user-stories/US-004-model-as-me.md)

## Edge Cases and Error Handling

- **Token expired mid-conversation**: target behaviour, not in the code today: the turn fails with a request to sign in again and the conversation is kept.
- **Worker takes one model**: until `@ouispec/agent-worker` offers a per-turn model, a Databricks model cannot be called as the person. External, not in this repository: a per-turn `modelFactory` in `@ouispec/agent-worker` is proposed upstream (wesreid/oui#124, open), with the studio change on branch `fix/model-as-signed-in-user` (PR 2).

## Constraints and Assumptions

- A user authorization scope lets a person's token call a serving endpoint (`serving.serving-endpoints`; **unverified** in the sources).

## Dependencies

- **Other features**: FEAT-001 (the token), FEAT-003 (operations).
- **External services**: the model provider; the agent worker and realtime rooms (`@ouispec`).
- **PRD requirements**: P0.5.

## Out of Scope

- Choosing or evaluating models.
- The agent worker's own behaviour.
