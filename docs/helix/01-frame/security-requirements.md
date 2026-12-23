---
ddx:
  id: security-requirements
  authoring:
    home: repo
  links:
    - prd
    - concerns
---

# Security Requirements

**Project**: UX Builder Studio
**Date**: 2026-12-02
**Security Champion**: not stated; operator to assign

> Backfilled from ADR-002, `README.md`, the code and the tests. Controls the
> sources state are cited; nothing here adds a compliance obligation. No
> regulation or standard is named by the sources.

## Overview

The studio holds people's identities, their access tokens to the organisation's
data and models, secrets for apps' connections, and the apps themselves. The
protection goals are: every access to governed data and models is the
person's own; secrets stay on the server; an app can narrow access, never widen it.

## Required Controls

### Authentication
- People sign in through the organisation's identity provider or the Databricks workspace (FEAT-001). `none` and `local` are not for production.

### Authorization
- Catalog and SQL access are the person's, so grants, row filters and column masks apply (FEAT-004).
- Model calls are the person's (FEAT-002, ADR-002).
- Who may open, change and share an app is decided by the studio (FEAT-005) and composes with, and never replaces, the catalog's rules.

### Data Protection
- A session's access token stays on the server. It is stored on the server's disk (`sessions.json`, mode 0600) for OIDC and local sessions and, with `STUDIO_STATE=database`, copied into the database; Databricks-mode sessions are not stored. **Gap**: no test shows that no route returns it.
- Connection secrets are kept by purpose in the host's secret store and are never returned to a browser or held in a definition (FEAT-007). Any editor may set or clear an app's secrets (`api.ts`).
- Live data only moves forward by migrations that keep rows (FEAT-006).

### Privacy
- Website capture sends nothing to any other service; the browser opens only the website (FEAT-009).

### Input Validation
- An uploaded SVG is served so nothing in it runs (`brand.test.ts`).
- A definition may not reach past its connection's host (`connect.test.ts`).

### Logging and Audit
- Every change to live data is in an audit trail: who, which action, which release, before and after (`releases.test.ts`).
- Model use is recorded by the workspace against the person once calls are made with their token (ADR-002). **Gap**: server errors for model calls are not logged.

## Requirements Matrix

| ID | Requirement | Source | Risk Level | Verification |
|----|-------------|--------|------------|--------------|
| SEC-001 | Every call made for a person to the workspace (catalog, SQL, model serving, other APIs) carries that person's token | ADR-002 | High | Catalog: `organisation.test.ts` shows the outcome (rows filtered and masked) against the local catalog stand-in, not the token on the wire. Model: `model-identity.test.ts` on branch `fix/model-as-signed-in-user` (PR 2). Others: none |
| SEC-002 | With no token, a call for a person is refused, not made as the app | ADR-002 | High | `model-identity.test.ts` on branch `fix/model-as-signed-in-user` (PR 2) |
| SEC-003 | The app's service principal is used only for tasks in ADR-002's maintenance list | ADR-002 | High | None; the list is proposed |
| SEC-004 | An app cannot ask for more than its user has | README | High | `organisation.test.ts` |
| SEC-005 | A secret is never written to a definition, stored in studio state, or sent to a browser | `host.ts` | High | `connect.test.ts` (definition); rest none |
| SEC-006 | An app not shared with a person is not found for them; each person's conversations are not readable by others | README | High | Apps: `organisation.test.ts:108`. Conversations and their files: `conversations.test.ts`, `attachments.test.ts` (one with no owner is the admins') |
| SEC-009 | Brand capture must not fetch internal addresses on the server's behalf | inferred | High | `brand.test.ts`. Everything the browser asks for goes through `brand/guard.ts`, which looks each name up itself and connects to public addresses only. In the Databricks App the browser has no sandbox of its own, so there the guard and the browser's short environment are the protection; `STUDIO_BROWSER=none` turns website reading off |
| SEC-010 | Brand captures and kits are owned, so one person cannot delete another's | inferred | Medium | `brand-access.test.ts` (captures: builders only, each its maker's own); kits are scoped by FEAT-021 |
| SEC-011 | A damaged `access.json` must not widen access | inferred | Medium | `sharing-import.test.ts`. An app whose sharing is damaged or missing has no owner, and is closed until an admin names one |
| SEC-007 | An uploaded SVG cannot run script | `brand.test.ts` | Medium | `brand.test.ts` |
| SEC-008 | No model provider key leaves the workspace when the model is a serving endpoint | README | Medium | None |

## Compliance Requirements

**Applicable Regulations**: none stated in the sources.
**Applicable Standards**: none stated.

## Security Risks

### High-Risk Areas
1. **Service principal use**: code paths that call the workspace as the app (`host.ts` secret writes and reads, `db.ts` Lakebase, `agent/index.ts` start-up probe, `agent/model.ts` model, and `auth.ts` in `databricks-cli` mode through `serviceToken()`) bypass the person's permissions. Mitigation: ADR-002 and its maintenance list; the model path is changed in an open PR.
2. **Token handling**: the session holds a person's token (`catalogToken`) and it is persisted. Mitigation: keep server-side; add a test that no route returns it; decide whether it should be persisted.
3. **Reading websites on the deployed studio** (SEC-009): a page that broke out of the browser would meet no sandbox in a Databricks App. Mitigation: the guard, no secrets in the browser's environment, and `STUDIO_BROWSER=none` to turn it off.

## Security Architecture Requirements

Items the sources do not state are left unchecked and unassumed.

- [ ] Application security testing
- [ ] Dependency vulnerability scanning
- [ ] Patch management

## Assumptions and Dependencies

- A user authorization scope exists that lets a person's token call a serving endpoint (unverified).
- The workspace enforces grants, row filters and masks; the studio relies on it.
