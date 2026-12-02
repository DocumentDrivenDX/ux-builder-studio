---
ddx:
  id: FEAT-007
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-007 — Connections and secrets

**Feature ID**: FEAT-007
**Priority**: P1
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Apps and releases
**Covered PRD Requirements**: none (not in the PRD; inferred from the product)
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

An app can call another service's HTTP API: how it signs in, the operations it
may call, sample answers, and imports into records. The secret the call needs is
named by purpose in the definition and kept by the host.

## Ideal Future State

A builder declares a connection and its secrets by name. On sample data the app
uses the sample answer; on live data it calls only that service, with the host's
secret. No secret is ever in a definition or in a browser.

## Problem Statement

- **Current situation**: implemented (`umf.connect`, `host.ts`, `needs.ts`, `connect.test.ts`). Secret writes use the app's service principal on Databricks, which ADR-002 lists as open.
- **Desired outcome**: secrets written by the person, or a confirmed maintenance exception.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Declare | What does the app call | A connection with operations, sample answers and imports |
| Secrets | Where is the key | Named by purpose, per app, written to the host's secret store, never returned |
| Needs | Can this host run it | The app's needs worked out from its definition, with each need's status |

## Requirements

### Functional Requirements by Area

#### Declare

CON-01. A definition must not hold a credential, and must not reach past its service's host.
CON-02. On sample data the system must use the sample answer and make no call out.

#### Secrets

CON-03. On live data, the system must call the service with the host's secret for that purpose, and only that service's host.
CON-04. The system must keep secrets per app and purpose, and never send a secret value to a browser.
CON-05. A secret write on Databricks must be made as the person, unless ADR-002 lists it as a maintenance exception. **Gap**: today it uses the service principal.

#### Needs

CON-06. The system must work out an app's needs from its definition and show each as ready, missing or unchecked.
CON-07. The release plan must refuse to publish while a required need is missing.

### Non-Functional Requirements

- **Security**: secrets are written to the workspace secret scope (`STUDIO_SECRET_SCOPE`, default `uxstudio-apps`) and never stored in the studio's state.

## User Stories

None yet. Candidates: declare a connection; set a secret; see why a release is refused.

## Edge Cases and Error Handling

- **A secret not set**: the need shows as missing and the release plan refuses to publish (`needs.ts`).

## Constraints and Assumptions

- Secret-scope setup is a one-time deploy step (ADR-002 exception M2, proposed).

## Dependencies

- **Other features**: FEAT-003, FEAT-006.
- **External services**: the target services; the host's secret store; contract detail in the Batten host profile (CONTRACT-004).

## Out of Scope

- Non-HTTP services.
