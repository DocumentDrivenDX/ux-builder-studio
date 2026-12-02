---
ddx:
  id: FEAT-004
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-004 — Apps on catalog data

**Feature ID**: FEAT-004
**Priority**: P0
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: Identity and access; Apps and releases
**Covered PRD Requirements**: P0.2, P0.3
**Cross-Subsystem Rationale**: The feature is catalog access for apps, which is the intersection of identity and app building; the PRD requirements P0.2 and P0.3 are one outcome.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

A person can build a reporting app, a data-management app, or an app on its own
data. Over catalog tables, rows are read and changed as whoever uses the app.

## Ideal Future State

A person picks catalog tables they may see and has a first working app at once.
Whoever uses the app sees exactly what the catalog lets them see, and changes
what it lets them change.

## Diagram

![A reporting app reads as whoever opens it](../../visuals/catalog-as-person.svg)

*How does an app read catalog rows without giving anyone more than they may see?* [Text version](../../visuals/catalog-as-person.md) · [Source](../../visuals/src/catalog-as-person.json)

## Problem Statement

- **Current situation**: implemented and tested (`organisation.test.ts`). The scaffold builds records, links, roles from grants, list and read screens, a dashboard or Add and Edit (`catalog/scaffold.ts`).
- **Desired outcome**: unchanged; stated so that a regression is a spec failure.

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Browse | What data can I use | A tree of catalogs, schemas and tables the person may read, with what they may change |
| Scaffold | Give me a first app | An app from chosen tables, by kind |
| Run | Use the app | Reads and changes in the catalog, as the user, with grants, row filters and column masks |

## Requirements

### Functional Requirements by Area

#### Browse

CAT-01. The system must show a person only the catalog objects they may read, and say what they may change.

#### Scaffold

CAT-02. The system must be able to make a first version of an app from chosen tables, as a reporting, data-management or own-data app.

#### Run

CAT-03. The system must read and change catalog rows with the token of the person using the app.
CAT-04. An app must not be able to ask for more than the person has; no change access to a table they can only read.
CAT-05. Rows filtered or masked for a person by the catalog must stay filtered or masked in the app.

### Non-Functional Requirements

- **Security**: the studio refuses up front what the catalog says the person lacks when an app is made or a source added (403 `CATALOG_ACCESS`); at run time the catalog itself refuses (422 `FORBIDDEN`, `organisation.test.ts:142`). Browse answers can be up to 30 seconds old, so a grant change shows up within that time.
- **Performance**: browsing answers are cached for 30 seconds per person (`catalog/service.ts`).

## User Stories

- [US-002 — A reporting app shows me what the catalog allows](../user-stories/US-002-reporting-as-me.md)
- [US-003 — An app cannot give me more than I have](../user-stories/US-003-cannot-widen.md)

## Edge Cases and Error Handling

- **No catalog configured**: the studio says there is no data catalog; own-data apps still work.
- **No token**: 401 "Your sign-in carries no access to the data catalog; sign in again".

## Constraints and Assumptions

- The workspace must accept the sign-in's tokens for the SQL warehouse.

## Dependencies

- **Other features**: FEAT-001.
- **External services**: Unity Catalog and a SQL warehouse.
- **PRD requirements**: P0.2, P0.3.

## Out of Scope

- Writing to a catalog table the person may not change, by any route.
- Catalog administration.
