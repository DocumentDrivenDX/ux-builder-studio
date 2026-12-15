---
ddx:
  id: ADR-003
  authoring:
    home: repo
---

# ADR-003: Actions in steps are a `umf.actions` handler profile

**Status**: Accepted for the studio; proposed to UMF's and Batten's owners.

## Problem

Apps need actions that change more than one row (approve every pending line,
carry last week forward, duplicate an invoice with its lines) and values the
host works out. A `umf.actions` graph-write recipe says one change with given
values. A new action language would compete with `umf.actions`.

## Decision

An action that changes several rows stays a `umf.actions` action. Its binding
is a handler, `{kind: handler, profile: umf.app 0.1.0, handler: steps:<action id>}`,
and its steps are in the `umf.app` extension (`actionSteps`), in `umf.app.expr`
expressions. The action's write and read frames declare what the steps touch,
so `umf.actions` authorization and frames still decide what it may do.

Release data steps (`dataSteps`) use the same steps, with no parameters, for
rows already in live data. One engine (`carryOut`) runs both.

## Why We Chose This

- **Over extending graph-write recipes**: recipes belong to UMF; a studio
  change to them would be a fork.
- **Over code in the host**: apps stay configuration (ADR-001).
- **Over `umf.actions.saga`**: steps are one transaction; sagas are for flows
  that span transactions with compensation.

## Consequences

**Good**: every action is still a `umf.actions` action, authorized and framed the
same way. A host that knows the profile runs it; one that doesn't refuses it.

**Trade-offs**: Batten's local host runs steps in one transaction since profile
`umf.app.local-postgres/2`; steps that send messages don't run there yet. The profile is the studio's until UMF adopts it.

**Next**: propose the profile to UMF (as part of moving `umf.app` there) and its
execution to Batten.
