---
ddx:
  id: ADR-001
  authoring:
    home: repo
---

# ADR-001: An app is its UMF definition and nothing else

**Status**: Accepted. Backfilled from `docs/apps-as-configuration.md`, which
states it as the studio's rule; the operator has not re-confirmed it here.

## Problem

Apps made with the studio need records, access rules, actions, screens and
connections. If each app carries its own code, every app is a separate thing to
review, secure and maintain, and gaps in the studio are patched around in one
app at a time.

## Decision

We will make an app its UMF document and nothing else. The document uses UMF
core for records, fields and relationships, and vocabularies the studio
registers: `umf.app` (roles, derived values, access, samples, checks),
`umf.actions` (what people can do), `umf.ux` (screens, navigation, look), and
`umf.connect` (connections to other services, with secrets named by purpose,
never stored as values). The studio registers `umf.app`, `umf.ux` and
`umf.connect`; `umf.actions` belongs to UMF itself (`docs/batten-alignment.md`).
The app profile requires `umf.app`, `umf.ux` and `umf.actions`; `umf.connect`
is optional (`packages/app-definition/src/profile.mjs`). The README names
three and omits `umf.actions`. Every change is a typed operation and UMF validates every version.
When an app needs something the studio cannot express, the capability is added
to the studio, for every app, and never to one app.

## Why We Chose This

### Over generating code per app
Generated code needs its own review, hosting and upgrades. A definition is
validated by one engine and rendered by one runtime (`packages/app-runtime`).

### Over a studio that allows per-app escape hatches
An escape hatch in one app hides a missing capability. The rule forces the gap
into the studio, where every app benefits.

## Consequences

**Good**: Apps are small, diffable and checkable. Checks run on sample data
before each release (`test/app-artifacts.test.ts` runs them for every artifact
in `examples/apps`).

**Trade-offs**: Anything the vocabularies cannot express waits for a studio
change.

**Drift signals to watch**: App-specific code or configuration outside the
definition. A feature added for a single app and not exposed as a capability.

## Concern Impact

- **No concern impact**: no library concern is overridden.
