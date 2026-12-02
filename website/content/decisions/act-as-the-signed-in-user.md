---
title: Act as the signed-in user
weight: 1
---

**Status**: accepted. The list of maintenance exceptions below is a proposal.

A Databricks App has a service principal. Using it for work done on a person's behalf bypasses the workspace's permission model and its inference records. The call is authorised as the app, logged against the app, and succeeds or fails for reasons unrelated to the person.

## The decision

Every call the studio makes for a person uses that person's own forwarded access token, under user authorisation scopes the app declares. This covers Unity Catalog and SQL, model serving and any other workspace API a person's action triggers.

A service principal may act only for a maintenance task that cannot reasonably be tied to a person. The list is finite and written in the decision record. Nothing else runs as a service principal, and no code path falls back to one when a token is missing: that call fails for the person.

## Proposed maintenance exceptions

| Id | Task | Why it has no person |
|----|------|----------------------|
| M1 | The studio's own state store in Lakebase | It is read and written outside any one person's request; the studio enforces access to its contents |
| M2 | One-time provisioning at deploy: the connection secret scope | A deploy step run by the deploy identity |

{{< diagram name="identity-per-call" alt="Which identity each call to the workspace uses today and which the decision requires" caption="Two of six calls already act as the person. The rest are the work this decision sets." >}}

The full record is [ADR-002](https://github.com/DocumentDrivenDX/ux-builder-studio/blob/main/docs/helix/02-design/adr/ADR-002-act-as-the-signed-in-user.md).
