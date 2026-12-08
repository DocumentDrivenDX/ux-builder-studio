---
ddx:
  id: ADR-002
  authoring:
    home: repo
---

# ADR-002: Act as the signed-in user; service principals only for defined maintenance

**Status**: Accepted (operator direction). The operator has confirmed the
maintenance exceptions M1 to M3 below.

## Problem

The studio runs as a Databricks App, which gives it a service principal. Code
that uses that principal for work done on a person's behalf bypasses the
workspace's permission model and its inference records: the call is authorized
as the app, logged against the app, and succeeds or fails for reasons that have
nothing to do with the person. This happened in the first deployment: the App
Expert's model calls used the app's service principal, the check at start-up
(which has no person) reported "The AI model is not available: Forbidden", and
inference usage would be recorded against the app and not the builder.

## Decision

We will make every call the studio makes for a person with that person's own
identity: their forwarded access token (`X-Forwarded-Access-Token`), under user
authorization scopes the app declares. This covers Unity Catalog and SQL
reads and changes, model serving and AI Gateway calls, and any other workspace
API a person's action triggers.

A service principal may act only for a maintenance task that cannot reasonably
be tied to a person. The list of such tasks is finite and written here. A task
is added to it only by amending this ADR, with its reason. Nothing else runs as
a service principal, and no code path falls back to one when a person's token
is missing: that call fails for the person.

### Maintenance exceptions

| Id | Task | Why it cannot be tied to a person | Evidence of today's use |
|----|------|-----------------------------------|-------------------------|
| M1 | The studio's own state store (apps' definitions, conversations, releases) in Lakebase | It is the studio's own storage, read and written before and outside any one person's request; access to the contents is enforced in the studio by the signed-in person | `server/db.ts` connects as the service principal |
| M2 | One-time provisioning at deploy: creating the connection secret scope and granting the app's principal access to it | A deploy step run by the deploy identity, not a person's request | `scripts/deploy-databricks.mjs` |
| M3 | Keeping files people attach in the App Expert's conversations in the app's Unity Catalog volume (`files`) | Like M1, it is the studio's own storage; access is enforced in the studio (a person reaches only their own conversations' files). With the person's token, every builder would need write access to the whole volume and could read others' files directly ([ADR-004](ADR-004-conversation-files-in-object-storage.md)) | `server/objects.ts` (`volumeObjects`) |

Scheduled runs are not on this list: they act as the app, with the one role
each schedule declares, on the app's own data only, never with a person's or
the service principal's wider authority ([ADR-006](ADR-006-scheduled-runs-act-as-the-app.md)).
They reach the app's data through M1's connection, as every release does.

Open: whether M1 can instead use per-person Lakebase credentials, which needs
an authorization scope for the Postgres endpoint; unverified.

### Diagram

![Which identity each call uses](../../visuals/identity-per-call.svg)

*For each call the studio makes to the workspace, whose identity does it use today, and whose does ADR-002 require? Two of six calls already act as the person; the rest are the work ADR-002 sets.* [Text version](../../visuals/identity-per-call.md) · [Source](../../visuals/src/identity-per-call.json)


### Today's deviations (to be removed)

| Where | What runs as the service principal | Required change |
|-------|------------------------------------|-----------------|
| `server/agent/index.ts` | The model health check at start-up | Done in part: no model call without a person at start-up. Health is not yet reported from a person's first call, so a missing grant shows only when a turn fails |
| `server/host.ts` | Writing, and reading for live calls, an app connection's secrets in the secret scope | Use the person's token if the workspace allows it; otherwise add the task to M-list with the reason |
| `server/db.ts` | The Lakebase connection | Covered by M1 |
| `server/auth.ts` (`databricks-cli` mode) | The identity comes from `serviceToken()`, the app's principal when its client id and secret are set | Keep to developer machines; a rule that bans `serviceToken()` outside the list would flag this line |

## Why We Chose This

### Over running the model as the app
It is simpler (one grant, one token), and it is what the first deployment did.
It loses per-person authorization and per-person inference records, which is
the point of the workspace's permission model. The README already says catalog
data is read "as whoever uses the app, with their own token"; the model call
should follow the same rule.

### Over a wider list of service-principal tasks
Each exception removes a person from the audit trail. A short, written list
keeps those cases reviewable; anything else is a defect.

## Consequences

**Good**: A person's access, quota and inference records are theirs. A
permission failure names the person's access, and the fix is a grant to that
person. Local development with `databricks-cli` already behaves this way.

**Trade-offs**: The app must declare more user authorization scopes (for the
model endpoint at least). Work that has no person present, such as a scheduled
run, acts as the app with a declared role (ADR-006). App Expert model calls use
the person's token: OUI's agent worker builds the model for each turn
(`modelFactory`, agent SDK 0.57), from the token on the turn.

**Drift signals to watch**: A new `serviceToken()` call outside the listed
tasks. A fallback that uses the service principal when the person's token is
absent. A start-up check that calls a workspace API without a person.

## Assumptions

- The app can obtain a user authorization scope that lets the person's token
  query a serving endpoint (`serving.serving-endpoints`): unverified.
- The workspace's AI Gateway attributes calls made with a person's token to
  that person: unverified.

## Validation

**Result**: not tested
**Evidence**: none yet; the first test is the App Expert answering a turn as a
signed-in person, with the call appearing against that person in the
workspace's usage records.

## Concern Impact

- **No concern impact**: no library concern is overridden.
