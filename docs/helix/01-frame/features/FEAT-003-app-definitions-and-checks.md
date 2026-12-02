---
ddx:
  id: FEAT-003
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-003 — App definitions and checks

**Feature ID**: FEAT-003
**Priority**: P0
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Apps and releases
**Covered PRD Requirements**: P1.1 (ADR-001 has no PRD requirement of its own)
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

An app is its UMF definition: records, access, actions, screens, connections
and checks. UMF validates every version. Checks declare how the app must behave
and run before each release.

## Ideal Future State

A builder never writes code. What an app needs that the studio cannot say is
added to the studio for every app. An app that fails its own checks is not
released.

## Diagrams

![The Time tracker's data model](../../visuals/time-tracker-data-model.svg)

*What does the data look like? Drawn from the Time tracker example app, as the studio's Diagrams section shows it.* [Text version](../../visuals/time-tracker-data-model.md)

![The invoice's states](../../visuals/time-tracker-state-invoice-status.svg)

*What states can an invoice be in? Drawn from the Time tracker example app, as the studio's Diagrams section shows it.* [Text version](../../visuals/time-tracker-state-invoice-status.md)

![The Time tracker's access matrix](../../visuals/time-tracker-access.svg)

*Who may run which action? Drawn from the Time tracker example app, as the studio's Diagrams section shows it.* [Text version](../../visuals/time-tracker-access.md)

## Problem Statement

- **Current situation**: three vocabularies (`umf.app`, `umf.ux`, `umf.connect`) plus UMF's own; apps in `examples/apps` hold no code.
- **Desired outcome**: that stays true, and a check that stops holding fails and says which step and why.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Definition | What is the app | The UMF document, typed operations, versions, restore |
| Validation | Is it valid | UMF validates each version; a version that fails is not kept |
| Checks | Does it behave | Scenarios run on sample data as sample people |
| Diagrams | What does it look like at a glance | Data model, states, journey, role flows, access matrix, read from the definition |

## Requirements

### Functional Requirements by Area

#### Definition

DEF-01. The system must store an app as a UMF definition and nothing else; an app artifact must hold no code.
DEF-02. The system must change a definition only by typed operations, and keep each version with the ability to restore an earlier one.
DEF-03. The system must validate every version with UMF and refuse an invalid one.

#### Checks

DEF-04. The system must run an app's checks on its sample data, as the sample people, with each check on a fresh copy of the samples.
DEF-05. When a check fails, the system must report the step and the reason.
DEF-06. A failing check must block publishing.
DEF-07. A person must be able to run checks on demand (any person who can use the app may; `api.ts`).

#### Diagrams

DEF-08. The system must draw the data model, state, journey, role flows and access matrix from the definition, in a theme with no quality findings.

### Non-Functional Requirements

- **Verifiability**: every artifact in `examples/apps` and every recorded build passes validation and its checks, in memory and on PostgreSQL (`app-artifacts.test.ts`).

## User Stories

- [US-008 — A check that stops holding says which step failed](../user-stories/US-008-check-failure.md)

## Edge Cases and Error Handling

- **A definition tries to hold a credential, or to reach past its service**: refused (`connect.test.ts`).
- **Concurrent changes**: applied one after the other (`concurrency.test.ts`).

## Constraints and Assumptions

- UMF `0.10.10`; vocabularies at 0.1.

## Dependencies

- **External services**: UMF and its SDK; ux-builder (rules catalog, widgets).
- **PRD requirements**: P1.1.

## Out of Scope

- Code in an app. Anything an app cannot express goes into the studio (ADR-001).
