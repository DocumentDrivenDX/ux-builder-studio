---
ddx:
  id: ADR-007
  authoring:
    home: repo
---

# ADR-007: Shared assets are scoped, versioned and shared on purpose

**Status**: Accepted for the studio. It extends ADR-001 (apps are UMF
configuration) with configuration kept outside any one app, and FEAT-005's
ownership model with teams.

## Problem

People want to reuse a brand, a connection to another service or a message
channel across apps. The first library was one shared list: anything chosen
for one app was offered to every app, for everyone. Who may see an asset,
what happens to apps when it changes, and how do secrets travel?

## Decision

- **Scope.** Every asset is kept for one person, one team or the organisation
  (FEAT-020), or is an app's own. Who sees and changes it follows the scope.
  The default is the person's own; sharing is a choice of who.
- **An app's brand is its own first.** Choosing a brand dresses that app.
  Saving it to the library is a separate, explicit step.
- **Versions.** An asset's content changes only by adding a numbered version,
  with who, when and why. Identical content is the same version.
- **Reference or copy.** A brand kit is referenced: an app pins a version and
  is offered newer ones. A connection or channel is copied into an app as its
  own UMF configuration, because the app's actions and templates depend on
  its exact shape.
- **No secrets.** A connection carries the secrets it needs by id and purpose
  only. Values stay in each app's host secret store.
- **Studio roles are not platform roles.** Studio admin, builder and member
  are about the studio. They are not Batten's operator, which approves an
  app's needs on a host, and they never grant anything inside an app.

## Why We Chose This

### Over one shared list
It leaked one engagement's brand into another's apps and gave nobody a way
to say who should see what.

### Over references for everything
A connection or channel changing underneath an app would break its actions
and checks without a new version of the app. A brand kit only changes how
the app looks, and the pin makes even that a choice.

### Over copying brand kits
Copies drift: an organisation's brand updated once should be offered to
every app that wears it, with the version each app is on visible.

## Consequences

**Good**: nothing is shared by accident; one person working alone sees no
extra steps; a brand update is visible and reversible per app; secrets never
leave the app they belong to.

**Trade-offs**: an app definition names a library kit by id, so an app moved
to another studio needs that kit too (its tokens can be downloaded). Copied
connections don't pick up library fixes on their own.

**Drift signals to watch**: many near-identical kits kept for one person
instead of shared once with a team; apps pinned to old kit versions for a long
time; connections copied and then edited the same way in many apps (a sign the
library version should change).
