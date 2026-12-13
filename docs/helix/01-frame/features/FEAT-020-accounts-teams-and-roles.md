---
ddx:
  id: FEAT-020
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-020 — The organisation, teams and studio roles

**Feature ID**: FEAT-020
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: sign-in and identity; ownership and sharing
**Covered PRD Requirements**: none (from the operator's direction: an account view of the studio that stays simple for one person)
**Cross-Subsystem Rationale**: The organisation is the studio deployment and its sign-in (FEAT-001); teams extend app ownership and sharing (FEAT-005) and own library items (FEAT-021). Studio roles are about the studio, not about any app: an app's own roles stay in its UMF definition.

## Overview

The studio has one organisation: everyone who signs in with its sign-in.
Inside it, people work on their own or in teams. Three studio roles say what
a person may do in the studio itself: **admins** run the organisation,
**builders** make and change apps, **members** use the apps shared with them.
A team is people and groups working together; its apps and library belong to
the team, so they stay when someone leaves.

Working alone needs none of this: with no sign-in, the one person is the
admin and a builder, everything is theirs, and teams are not offered.

## Problem Statement

- **Before**: apps had an owner and a share list, and nothing else. The brand
  kit library was one shared folder: every kit anyone made showed in every
  app, for everyone. There was no view of the studio as a whole, no way for a
  group to own apps together, and no way to recover an app whose owner left.
- **Now**: implemented. `server/account.ts` keeps the admins and teams;
  `server/access.ts` gives a team's builders and members their rights to its
  apps; the Organisation page (`/account`) shows them.

## Requirements

ACC-01. The organisation is the studio deployment: its name comes from `STUDIO_ORG_NAME`, else the sign-in's organisation, and everyone who signs in is a member of it.
ACC-02. Studio roles are admin, builder and member. Builders are the builder groups (FEAT-001). There are no admins until someone chooses them, which `account.json` then says (`chosen: true`); until then some may choose the first, and do nothing else an admin does: any builder in a new studio; where the file is from before choosing was marked, only the people and groups it lists. `STUDIO_ADMIN_GROUPS` always grants admin, so whoever runs the studio can't be locked out.
ACC-03. The admin list can't be emptied, and an admin can't remove their own way to be one (unless `STUDIO_ADMIN_GROUPS` grants it).
ACC-04. With no sign-in, the person is the admin and a builder, owns everything, and teams can't be made.
ACC-05. A builder or admin makes a team and is its admin. Members are people (by email) or the sign-in's groups, each a team admin, builder or member. Names are unique in the organisation. A team's id is random and never used again, so a team made under an old name is a new one.
ACC-06. A team admin (or an organisation admin) renames the team, changes its members and removes it. A team keeps at least one admin, and a team admin can't remove their own way to run it.
ACC-07. A team with apps or library items can't be removed: they move to a person or another team first, and the refusal names them.
ACC-08. An app belongs to its owner's own space or to a team. A builder makes an app in a team they build in; the owner, a team admin or an organisation admin moves it in or out.
ACC-09. In a team's app, the team's builders who are studio builders change it, and every team member uses it. The app's own share list still applies on top. Only the owner, a team admin or an organisation admin shares it further.
ACC-10. A variant stays in its app's team when its maker builds there; otherwise it is the maker's own.
ACC-11. An organisation admin sees every app with its owner and team, and may give an app a new owner or team, without being able to use it. It names the owner of apps that have none, several at once. If `account.json` is damaged, or missing from a studio with anything else people made in it (apps, conversations, library items, captures), only `STUDIO_ADMIN_GROUPS` makes admins, and they start it again.
ACC-12. The catalog groups apps as the person's own, each team's, and those shared with them. The app's page says which team it is in.
ACC-13. The App Expert sees the teams a person builds in and can make an app in one when asked.

## Non-Functional Requirements

- **Simplicity**: one person working alone sees no teams, no admin lists and no choices about where things live.
- **Recoverability**: nothing a team owns depends on one person staying.
- **Separation**: studio roles never grant anything inside an app; an app's roles come from its definition (FEAT-005).

## Dependencies

- **Other features**: FEAT-001, FEAT-005, FEAT-021.
- **Decision**: [ADR-007](../../02-design/adr/ADR-007-library-assets-are-scoped-and-versioned.md).

## Out of Scope

- More than one organisation in one studio deployment.
- Invitations and people outside the sign-in.
- Mapping studio roles onto Batten's operator roles: a Batten operator approves what an app needs on a host; a studio admin runs the studio.
