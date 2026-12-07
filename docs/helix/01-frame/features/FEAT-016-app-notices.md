---
ddx:
  id: FEAT-016
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-016 — App notices

**Feature ID**: FEAT-016
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App administration
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: None — single subsystem.

## Overview

An app's builders tell its people something above the app, for a while:
a deadline, downtime, a change, good news.

## Problem Statement

- **Current situation**: implemented (`server/notices.ts`, the Notices panel,
  the notice bar above a running app). A notice is the app's operational
  state, not its definition: it changes without a release.
- **Desired outcome**: Batten `batten.notify/1` for notices that go out by
  email or chat; in-app notices stay the host's.

## Requirements

NOT-01. A notice has a tone (information, warning, good news, problem), a message and optional title, optional start and end times, an audience (everyone, or roles and groups), and whether people may dismiss it.
NOT-02. Anyone who may change the app may post, change or remove its notices; an app shows at most 20.
NOT-03. People see the notices that are current and for them; a dismissal is per person.
NOT-04. The App Expert drafts a notice (`draft-notice`); a person checks and posts it.
NOT-05. Archiving on a date posts its own notice; restoring removes it; once archived, the notice says so and can't be dismissed.

## Dependencies

- **Other features**: FEAT-005, FEAT-017.
