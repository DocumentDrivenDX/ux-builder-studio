---
ddx:
  id: FEAT-015
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-015 — App use and activity

**Feature ID**: FEAT-015
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App administration
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: None — single subsystem.

## Overview

Builders see how an app is used: how many people, visits and changes, who is
on which release, and how much data it holds. Its owner also sees who.

## Problem Statement

- **Current situation**: implemented (`server/usage.ts`, the Activity panel,
  "N people this month" in the catalog). Batten has no usage capability; this
  is the studio's own operational record (`studio.app_usage`).
- **Desired outcome**: the same numbers from any host.

## Requirements

USE-01. A visit is opening the app, counted again after half an hour away; a change is an action that succeeded.
USE-02. Building and previewing are not use: a draft counts only for people who can't change the app (it was shared with them before it was published).
USE-03. Anyone who may change the app sees people in the last 7 and 30 days, visits and changes in the last 30, people each day, and people on each release.
USE-04. Only the owner sees who used it, by name.
USE-05. The panel shows the rows and size of its live and draft data.
USE-06. The App Expert may report the numbers (its activity observation), never names.

## Dependencies

- **Other features**: FEAT-005, FEAT-006.
