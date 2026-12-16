---
ddx:
  id: FEAT-023
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-023 — App Expert settings

**Feature ID**: FEAT-023
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: The App Expert
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: None — single subsystem.

## Overview

Each person chooses how the App Expert works with them, and the
organisation's admins choose which AI models it may use. The settings open
from the gear at the top of the App Expert panel.

## Problem Statement

- **Current situation**: implemented (`apps/studio/src/agent/ExpertSettings.tsx`,
  `server/agent/settings.ts`, the `expert_model` and `expert_preference`
  records in `deploy/studio-records.mjs`).
- **Desired outcome**: Batten's `batten.model` binding names the models a host
  offers; the studio's model list then comes from there.

## Requirements

EXP-01. A person chooses how the App Expert works with them: plan first, then build (the default); build straight away, saying what it assumed; or interview them first, one question at a time, then plan.
EXP-02. A person chooses how thorough it is: thorough (the default: every role's journey tried and a check for each rule) or quick (the smallest app that does the job, with the extras left for when they ask).
EXP-03. A person chooses whether it keeps going until the plan is built and checked (the default: up to 96 steps in a turn) or stops every 24 steps to say where it is.
EXP-04. A person chooses the model it uses for them: the studio's own, or one their organisation's admins added. A model that can't be called on this studio can't be chosen, and a message sent with one is refused with the reason.
EXP-05. A person's choices are theirs alone: only they (and the studio's server) see them, and they apply to their own conversations from their next message.
EXP-06. The organisation's admins add, rename and remove models: a name people see, the provider (Anthropic, OpenAI, a Databricks serving endpoint, an OpenAI-compatible service, Ollama), the provider's model id, and for some an address and an API key. They can check that a model answers, and change its key.
EXP-07. A model's address and key are kept in the host's secret store and read only by the studio's server. The records never hold a key; nobody can read a key back. A Databricks serving endpoint is called as the person using it, with no key of its own.

## Design notes

- The studio's server can't read the studio's records on Databricks yet
  (SD-023, Batten draft #156). So how the server calls each model is kept
  only in the secret store, set through the studio's server by an admin, and
  a person's message names a model only by its id: the server never takes an
  address or key from a person.
- A person's choices ride with each message in the turn's context
  (`context.expert`); OUI hands the context to the system prompt and to the
  turn policy, which sets the turn's steps.

## Dependencies

- **Other features**: FEAT-020 (who the organisation's admins are).
