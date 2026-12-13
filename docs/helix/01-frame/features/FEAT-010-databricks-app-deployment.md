---
ddx:
  id: FEAT-010
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-010 — Databricks App deployment

**Feature ID**: FEAT-010
**Priority**: P0
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Databricks deployment
**Covered PRD Requirements**: P0.6
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

The studio runs as a Databricks App. Its code deploys from CI. The workspace
resources and user authorization scopes it needs are declared, and a deploy
fails, naming what is missing, when the app lacks one.

## Ideal Future State

Everything the app needs is declared in this repository and checked before each
deploy, so a missing grant is found at deploy and not by a person in production.

## Diagram

![What a deploy does](../../visuals/deploy-pipeline.svg)

*What steps does npm run deploy:databricks take, in order?* [Text version](../../visuals/deploy-pipeline.md) · [Source](../../visuals/src/deploy-pipeline.json)

## Problem Statement

- **Current situation**: `npm run deploy:databricks` checks the app's resources (`sql-warehouse`, `postgres`, `model`, `files`) and user authorization scopes, builds, uploads the source with `databricks workspace import-dir`, and runs `databricks apps deploy`. The platform side (the app, its resources and scopes) is created outside this repository. `docs/previews-and-deployments.md` is a proposal.
- **Pain points**: the first deployment failed at runtime on a missing grant (ADR-002, FEAT-002).
- **Desired outcome**: the platform side is declared here (PRD P0.6; `databricks.yml` at the repo root declares the app, its resources and its scopes, and `databricks bundle validate` checks it) and the scope list includes what the person's calls need.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Check | Is the app ready | The deploy refuses an app that lacks a resource or scope, naming it |
| Build | Make the bundle | `build-databricks.mjs`; every deployed file under the Apps 10 MB limit |
| Deploy | Put it live | Upload and deploy; run from CI |
| State | Where does it keep data | Lakebase (`STUDIO_STATE=database`); the app's disk does not last |

## Requirements

### Functional Requirements by Area

#### Check

DEP-01. The deploy must fail when the app has no resource named `sql-warehouse`, `postgres`, `model` or `files`, naming it, before it changes anything in the workspace. **Gap**: permission levels (CAN_USE, CAN_CONNECT_AND_CREATE, CAN_QUERY, WRITE_VOLUME) are declared in `app.yaml` comments but not checked.
DEP-02. The deploy must fail when the app lacks a required user authorization scope (`sql`, `catalog.catalogs:read`, `catalog.schemas:read`, `catalog.tables:read`, `serving.serving-endpoints`), naming it, before it changes anything in the workspace.

#### Build

DEP-03. The build must fail when a deployed file exceeds the Databricks Apps size limit.

#### Deploy

DEP-04. Production deploys must run from CI, not from a person's shell.
DEP-05. A deploy identity without rights on the connection secret scope must warn, leave it as it is, and carry on; the scope is set up once by someone who may manage it (ADR-002 exception M2, proposed).
DEP-07. The deploy expects the app to exist already, and starts its compute if it is stopped.

#### State

DEP-06. On Databricks, the studio's own state must be in Lakebase, not on the app's disk.

### Non-Functional Requirements

- **Verifiability**: `deploy.test.ts` runs the deploy script's refusals against a stand-in command line, and holds `databricks.yml` to the same resources and scopes. **Gap**: no deploy has run from CI, so the steps after the checks are untested.
- **Observability**: **Gap**: server errors for the model and the browser are not logged where an operator reads them.

## User Stories

None yet.

## Edge Cases and Error Handling

- **The Lakebase role cannot create roles**: apps' row-level security cannot be set up; the role needs CREATEROLE.
- **The first deploy**: the app's service principal exists only after the app is created; grants to it follow.

## Constraints and Assumptions

- The platform side is managed outside this repository today.

## Dependencies

- **Other features**: FEAT-001, FEAT-002, FEAT-004 (scopes).
- **External services**: a Databricks workspace with Unity Catalog, a SQL warehouse, Lakebase and model serving; GitHub Actions.
- **PRD requirements**: P0.6.

## Out of Scope

- Previews and published environments (proposal).
- Creating the workspace.
