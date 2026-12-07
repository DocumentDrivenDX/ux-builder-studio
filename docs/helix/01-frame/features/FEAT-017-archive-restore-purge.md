---
ddx:
  id: FEAT-017
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-017 — Archive, restore and purge

**Feature ID**: FEAT-017
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App administration
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: None — single subsystem.

## Overview

An app nobody needs any more is archived, then, once nobody has used it for a
while, purged with everything it holds. An app never published is simply
deleted.

## Problem Statement

- **Current situation**: implemented (`server/lifecycle.ts`, the Activity
  panel's Lifecycle card). Batten's platform assets have no destroy ("removing
  an app retains its assets"), so purging is the studio's own.
- **Desired outcome**: a Batten destroy operation the studio calls.

## Requirements

LIF-01. The owner archives an app now or on a date; until the date, a notice tells its people when.
LIF-02. An archived app is read-only (every action and change is refused with ARCHIVED; its data can still be read), hidden from the catalog for everyone who can't change it, and can't be published.
LIF-03. The owner restores an archived app, as it was.
LIF-04. The owner purges an archived app once nobody has used or changed it for `STUDIO_PURGE_AFTER_DAYS` (default 30), by typing its id: its draft and live data, the database roles made for them, definition, versions, releases, sharing, notices, secrets and usage all go; its conversations stay their people's, no longer filed under it; the studio's lifecycle log records it.
LIF-05. An app never published keeps its one-step delete, with its draft data.
LIF-06. The App Expert explains these steps and never takes them.

## Edge Cases and Error Handling

- A purge before the idle period refuses with the date it becomes possible.
- A database role that can't be dropped is reported, and the rest still goes.

## Dependencies

- **Other features**: FEAT-005, FEAT-006, FEAT-011, FEAT-015, FEAT-016.
