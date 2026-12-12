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
- A session's access token stays on the server. It is stored on the server's disk (`sessions.json`, mode 0600) for OIDC and local sessions and, with `STUDIO_STATE=database`, copied into the database; Databricks-mode sessions are not stored. No route returns it (`organisation.test.ts` asks every one that answers a GET, except sign-in's and the App Expert's own).
- Connection secrets are kept by purpose in the host's secret store and are never returned to a browser or held in a definition (FEAT-007). Any editor may set or clear an app's secrets (`api.ts`).
- Live data only moves forward by migrations that keep rows (FEAT-006).

### Privacy
- Website capture sends nothing to any other service; the browser opens only the website (FEAT-009). A capture is its maker's own; whoever may see a kit made from it sees its source through the kit.

### Input Validation
- The browser that reads websites reaches the public internet only. All its traffic goes through one proxy in the studio (`brand/guard.ts`), which looks each name up, refuses addresses that are not public, and connects to the address it checked (`brand.test.ts`).
- An IPv6 address that carries an IPv4 one is public only if the address it carries is. A network's own translation prefix can't be recognised as one.
- The proxy serves only the browser it was started for: each reading has its own random secret, asked for on every request and every tunnel, and never passed on to a website.
- A reading has limits (`LIMITS` in `brand/guard.ts`): its time, the bytes as they cross the network (not as unpacked), its open connections, and how many readings may wait. At the end, or on failure, its connections and browser are closed and nothing half-written is kept.
- In a deployed studio that browser runs only in a working sandbox of its own. Every browser there is tried; when none starts in one, website reading is off, the person reads why, and a logo file still works. Only on a developer's own machine (`STUDIO_AUTH` `none`, `local` or `databricks-cli`, no bundled browser, not `NODE_ENV=production`) may it go on without, and the log says so; `STUDIO_BROWSER=sandboxed` rules that out there too. `STUDIO_BROWSER=none` turns website reading off. **Unverified**: whether Databricks Apps allows the sandbox.
- **What rests on the browser's settings, not the operating system**: that the browser uses the proxy at all, for this machine's own addresses too; that it looks no names up itself; that calls (WebRTC) and QUIC don't go around the proxy. It runs as the studio's own user on the studio's own network, and nothing outside it stops it connecting directly. A page is held by these settings, and one that takes over the part of the browser that runs pages by the browser's sandbox; one that gets out of both could reach what the studio can. Closing that needs a container or a network rule for the browser alone. **Gap**.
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
| SEC-006 | An app not shared with a person is not found for them; each person's conversations are not readable by others | README | High | Apps: `organisation.test.ts:108`. Conversations: `conversations.test.ts`, and their files `attachments.test.ts`; one with no owner opens for a chosen admin alone |
| SEC-009 | Brand capture must not fetch internal addresses on the server's behalf | inferred | High | `brand.test.ts` |
| SEC-010 | Brand captures and kits are owned, so one person cannot open or use another's capture, or delete another's kit; only builders capture | inferred | Medium | Captures: `brand-access.test.ts`. Kits: `account-library.test.ts` |
| SEC-011 | A damaged `access.json` must not widen access | inferred | Medium | `organisation.test.ts`, `releases.test.ts`: the app is closed, and its owner and the admins are told; `schedules.test.ts`: its schedules don't run |
| SEC-012 | A damaged `account.json` must not make anyone an admin: only the admins named in `STUDIO_ADMIN_GROUPS` count, and the account says it is damaged | review | High | `account-library.test.ts` |
| SEC-013 | Names of apps, and versions of a brand kit, are shown only to people who may use the app or see the kit | review | Medium | `brand-access.test.ts`, `conversations.test.ts` |
| SEC-007 | An uploaded SVG cannot run script | `brand.test.ts` | Medium | `brand.test.ts` |
| SEC-008 | No model provider key leaves the workspace when the model is a serving endpoint | README | Medium | None |

## Compliance Requirements

**Applicable Regulations**: none stated in the sources.
**Applicable Standards**: none stated.

## Security Risks

### High-Risk Areas
1. **Service principal use**: code paths that call the workspace as the app (`host.ts` secret writes and reads, `db.ts` Lakebase, `agent/index.ts` start-up probe, `agent/model.ts` model, and `auth.ts` in `databricks-cli` mode through `serviceToken()`) bypass the person's permissions. Mitigation: ADR-002 and its maintenance list; the model path is changed in an open PR.
2. **Token handling**: the session holds a person's token (`catalogToken`) and it is persisted. Mitigation: keep server-side (tested); decide whether it should be persisted.
3. **The browser that reads websites** runs pages chosen by whoever builds (SEC-009). Mitigation: the proxy and the sandbox above. What is left rests on the browser's own settings (see Input Validation).

## Security Architecture Requirements

Items the sources do not state are left unchecked and unassumed.

- [ ] Application security testing
- [ ] Dependency vulnerability scanning
- [ ] Patch management

## Assumptions and Dependencies

- A user authorization scope exists that lets a person's token call a serving endpoint (unverified).
- The workspace enforces grants, row filters and masks; the studio relies on it.
