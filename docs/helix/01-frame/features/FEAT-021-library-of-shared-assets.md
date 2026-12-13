---
ddx:
  id: FEAT-021
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-021 — The library: things kept once and used in many apps

**Feature ID**: FEAT-021
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: app definitions; brand; connections and secrets
**Covered PRD Requirements**: none (from the operator's direction: share assets across apps on purpose, not by accident)
**Cross-Subsystem Rationale**: Library items are what apps declare in UMF (a look, a `umf.connect` connection, a `umf.app` channel), kept outside any one app so several can use them. Who sees them follows FEAT-020.

## Overview

The library keeps brand kits, connections to other services and message
channels so they can be used in more than one app. Each item is kept for one
person, a team or the whole organisation, and has numbered versions.

An app's brand starts as the app's own: choosing a brand option dresses that
app and nobody else's. It goes into the library only when someone saves it
there, for the people they choose. A brand kit is worn by reference, at a
version; a connection or channel is copied into an app, which then changes it
on its own.

## Problem Statement

- **Before**: choosing a brand option for one app put a kit in a single
  shared list that every new app, for every person, offered. A person saw
  another app's brand, from another engagement, in an unrelated app.
- **Now**: implemented. `server/library.ts` keeps the items, scoped and
  versioned; the Library page (`/library`) lists what a person may use; the
  Brand, Services and Schedules sections save to it and add from it.

## Requirements

LIB-01. A library item is a brand kit, a connection or a channel, kept for a person, a team or the organisation. A brand kit can also be an app's own, which is never listed in the library.
LIB-02. A person sees their own items, their teams' items and the organisation's; an admin also sees team items. Nobody sees another person's own items, admins included.
LIB-03. Builders keep items for themselves; a team's builders keep items for the team; admins keep items for the organisation. The same people change, version, rename, move and remove them; anyone who sees an item may use it.
LIB-04. Every change of content is a new numbered version with who made it, when, and an optional note. Saving content identical to the latest version adds no version; saving content identical to an item already kept in the same place returns that item.
LIB-05. Choosing a brand option makes or adds a version to the app's own kit. Nothing reaches the library until a person saves it there, as a new item or as a new version of an item they may change; the app then wears the library item.
LIB-06. An app wears a brand kit at a version (`umf.ux` `look.brandKit` and `look.brandKitVersion`). A look saved without a version gets the newest one whoever saves it may see; one stored without a version, from before that, wears the newest one the app's owner may see. A newer version is offered, never applied silently. An app may wear its own kit or a library kit its editor may see, never another app's own kit.
LIB-07. A brand kit worn by any app's draft or release can't be removed; the refusal names the apps.
LIB-08. Anyone who may use an app sees the look of the kit it wears, even if the kit is not shared with them.
LIB-09. A connection is kept with the secrets it signs in with, declared by id and purpose; a secret's value is never kept and is refused. Adding it to an app declares those secrets there, to be set in that app.
LIB-10. Adding a connection or channel copies it into the app with the app's own operations; later library versions don't change it.
LIB-11. Deleting or purging an app removes its own brand kit. A variant gets its own copy of its app's own kit.
LIB-12. Brand kits kept before the library had owners move in on first start: the person's own when working alone, the organisation's otherwise, so every app that wears one still finds it.
LIB-13. The App Expert sees the kits a person may use and where they may keep one; it saves to the library only when the person asks.

## Non-Functional Requirements

- **Privacy**: sharing is always an explicit choice of who; the default is the person's own.
- **Stability**: an app's look changes only when someone chooses a version.
- **No secrets**: the library never holds a credential.

## Dependencies

- **Other features**: FEAT-007, FEAT-009, FEAT-019, FEAT-020.
- **Decision**: [ADR-007](../../02-design/adr/ADR-007-library-assets-are-scoped-and-versioned.md).

## Out of Scope

- Other kinds of item (screens, record designs, checks).
- Updating every app that wears a kit at once.
- Publishing library items outside the studio.
