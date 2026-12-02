---
ddx:
  id: FEAT-001
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-001 — Sign-in and identity

**Feature ID**: FEAT-001
**Priority**: P0
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Identity and access
**Covered PRD Requirements**: P0.1
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

People open the studio and sign in as themselves, with their groups. Everything
else in the studio, and every call made for a person, starts from who they are
and the token that sign-in gives.

## Ideal Future State

Whichever way the studio runs, a person is who the organisation says they are.
Their groups decide whether they may build. The studio holds their token for the
session and uses it for the catalog and the model; no call made for a person is
made as anyone else.

## Diagram

![How the studio learns who you are](../../visuals/sign-in.svg)

*What happens when a person opens the studio as a Databricks App?* [Text version](../../visuals/sign-in.md) · [Source](../../visuals/src/sign-in.json)

## Problem Statement

- **Current situation**: five sign-in modes (`README.md`, "Signing in"): `oidc`, `databricks` (as a Databricks App), `databricks-cli` (on a developer's machine), `local` (tests) and `none`.
- **Pain points**: not stated.
- **Desired outcome**: one identity model across modes; no request as the person without their token.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Who I am | Open the studio and be recognised | Resolve the person, their groups, and whether they may build |
| My token | Have the studio act as me | Keep the sign-in's access token for the session; hand it to the catalog and model calls |
| Modes | Run the studio where I work | The modes above, one identity model |

## Requirements

### Functional Requirements by Area

#### Who I am

ID-01. The system must answer an unauthenticated request to `/api` with only that sign-in is needed (except sign-in, health and `/api/me`).
ID-02. The system must resolve the person's identity and groups from the organisation's identity provider, or from the Databricks workspace when run as a Databricks App.
ID-03. The system must treat a person as a builder when they are in a group named by `STUDIO_BUILDER_GROUPS`; `*` means everyone. The default is `studio-builders`, except `*` in `databricks-cli` mode and in the deployed `app.yaml` the build writes (`build-databricks.mjs`); the deploy workflow in CI has its own default.

#### My token

ID-04. The system must keep the sign-in's access token with the person's session and pass it to catalog and model calls made for that person. **Gap**: catalog calls do; model calls use the service principal until FEAT-002 EXP-04 lands.
ID-05. When the token is missing, the system must refuse the call with a plain message to sign in again, and must not make it as another identity.

#### Modes

ID-06. The system must provide the modes `oidc`, `databricks`, `databricks-cli`, `local` and `none`; `local` is for automated tests only.

### Non-Functional Requirements

- **Security**: a session's token must not be sent to the browser or logged. Tokens are kept on the server's disk (`sessions.json`, mode 0600) for OIDC and local sessions and, with `STUDIO_STATE=database`, copied into the database; Databricks-mode sessions are not stored. **Gap**: no test shows that no route returns one.

## User Stories

- [US-001 — Sign in with the organisation's identity](../user-stories/US-001-sign-in.md)

## Edge Cases and Error Handling

- **Forwarded identity without a token** (Databricks App): the person is known by email only, with no groups, so they count as a builder only if the builder groups are `*`; they have no catalog access, and the studio does not fall back to the app's credentials (`auth.ts`: session with `catalogToken: null`).
- **`none` mode**: one local owner, no catalog.
- **Solo sign-in**: under `local`, `/api/auth/solo` signs in as the one local owner (tested in `organisation.test.ts`).

## Constraints and Assumptions

- On Databricks the workspace proxy forwards the person's token; the app's declared user authorization scopes limit what the token can do.

## Dependencies

- **External services**: the identity provider or Databricks workspace; the exact surface is a Contract (none yet).
- **PRD requirements**: P0.1.

## Out of Scope

- Passwords or accounts of the studio's own. The studio has no sign-in of its own outside the test organisation.
