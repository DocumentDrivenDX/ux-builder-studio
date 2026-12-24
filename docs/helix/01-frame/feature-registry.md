---
ddx:
  id: feature-registry
  authoring:
    home: repo
  links:
    - prd
---

# Feature Registry

**Last Updated**: 2026-12-02

> Backfilled from the code and tests. Features describe what the studio does
> and must do. Priorities follow the PRD's inferred P0/P1/P2 and need the
> operator's confirmation. **Owner is not stated in any source**: left for the
> operator to assign.

## Active Features

| ID | Name | Description | Priority | Owner | Source | Updated |
|----|------|-------------|----------|-------|--------|---------|
| FEAT-001 | Sign-in and identity | People sign in as themselves, with their groups | P0 | operator to assign | PRD P0.1; `auth.ts` | 2026-12-02 |
| FEAT-002 | App Expert | Builds and changes an app by conversation, calling the model as the signed-in person | P0 | operator to assign | PRD P0.5; ADR-002 | 2026-12-02 |
| FEAT-003 | App definitions and checks | An app is a UMF definition, validated on every change, with declared checks | P0 | operator to assign | ADR-001 | 2026-12-02 |
| FEAT-004 | Apps on catalog data | Reporting and data-management apps over Unity Catalog, as whoever uses them | P0 | operator to assign | PRD P0.2, P0.3 | 2026-12-02 |
| FEAT-005 | Ownership and sharing | Apps are private to the owner until shared; editors, users, groups, roles | P0 | operator to assign | PRD P0.4; `access.ts` | 2026-12-02 |
| FEAT-006 | Releases and live data | Draft preview, numbered releases, alpha/beta/GA channels, migrations that keep rows, audit trail | P1 | operator to assign | PRD P1.1; `releases.ts`, `migrate.ts` | 2026-12-02 |
| FEAT-007 | Connections and secrets | An app calls another service's HTTP API with a secret the host keeps | unprioritised | operator to assign | `umf.connect`; `host.ts` | 2026-12-02 |
| FEAT-008 | Conversation history | Conversations are kept, listed, searched, filed by app, archived | unprioritised | operator to assign | `conversations.ts` | 2026-12-02 |
| FEAT-009 | Brand capture and kits | A website or logo becomes a palette, a brand kit and design tokens an app can wear | unprioritised | operator to assign | `server/brand` | 2026-12-02 |
| FEAT-010 | Databricks App deployment | The studio deploys from CI as a Databricks App with declared resources and scopes | P0 | operator to assign | PRD P0.6 | 2026-12-02 |
| FEAT-011 | App lifecycle and administration | Directory, versions and variants, try as role, live view, delete | unprioritised | operator to assign | routes in `server/api.ts` | 2026-12-02 |
| FEAT-012 | Data operations in steps | Actions that change several rows, all or nothing, with values the host works out | unprioritised | operator to assign | ADR-003; `engine.mjs` | — |
| FEAT-013 | Release data steps | A release changes the rows already in live data, once, in its migration | unprioritised | operator to assign | `data-steps.ts` | — |
| FEAT-014 | Files in conversations | Pictures, PDFs, Word, Excel and text files given to the App Expert; a folder of documents (or a .zip of one) as one document set, read index first | unprioritised | operator to assign | ADR-004; `attachments.ts`, `document-set.ts` | — |
| FEAT-015 | App use and activity | People, visits and changes; who, for the owner; data held | unprioritised | operator to assign | `usage.ts` | — |
| FEAT-016 | App notices | Messages above an app, for a while, for some or all of its people | unprioritised | operator to assign | `notices.ts` | — |
| FEAT-017 | Archive, restore and purge | Retire an app read-only, then remove everything it holds | unprioritised | operator to assign | `lifecycle.ts` | — |
| FEAT-018 | The app's backlog | Requirements, questions, decisions and assumptions, kept with the app | unprioritised | operator to assign | ADR-005; `umf.app` backlog | — |
| FEAT-019 | Schedules and messages to people | Actions run on a clock, and messages to a person's Inbox | unprioritised | operator to assign | ADR-006; `schedules.ts`, `notifications.ts` | — |
| FEAT-020 | The organisation, teams and studio roles | Admins, builders and members; teams own apps together; one person alone needs none of it | unprioritised | operator to assign | ADR-007; `account.ts` | — |
| FEAT-021 | The library | Brand kits, connections and channels kept for a person, a team or everyone, versioned, shared on purpose | unprioritised | operator to assign | ADR-007; `library.ts` | — |
| FEAT-022 | The app's requirements document | A HELIX PRD made from the app itself, shown in the studio and downloaded as Markdown or PDF | unprioritised | operator to assign | `umf.app` product; `prd.mjs`, `server/prd.ts` | — |
| FEAT-023 | App Expert settings | How the App Expert works with each person, and the models admins let it use | unprioritised | operator to assign | `server/agent/settings.ts`, `ExpertSettings.tsx` | — |
| FEAT-024 | Files on an app's rows | A record's rows have files people add, open and remove, kept in the host's object storage | unprioritised | operator to assign | not built | — |

## Dependencies

| Feature | Depends On | Type | Notes |
|---------|------------|------|-------|
| FEAT-002 | FEAT-001 | Required | The model call needs the person's token |
| FEAT-002 | FEAT-003 | Required | The expert changes an app through typed operations |
| FEAT-004 | FEAT-001 | Required | Catalog reads use the person's token |
| FEAT-005 | FEAT-001 | Required | Who may do what needs who the person is |
| FEAT-006 | FEAT-003, FEAT-005 | Required | A release is of a validated definition and respects who may use it |
| FEAT-007 | FEAT-003, FEAT-006 | Required | The release plan refuses an app whose secrets are missing |
| FEAT-010 | FEAT-001, FEAT-002, FEAT-004 | Required | Scopes and resources the others need |
| FEAT-011 | FEAT-003, FEAT-005, FEAT-006 | Required | Versions, access and release state |
| FEAT-012 | FEAT-003, FEAT-006 | Required | Steps are part of a validated definition and run on live data |
| FEAT-013 | FEAT-006, FEAT-012 | Required | Data steps are steps, made when a release is published |
| FEAT-014 | FEAT-002, FEAT-008 | Required | Files belong to a conversation with the App Expert |
| FEAT-015 | FEAT-005, FEAT-006 | Required | Who may see the numbers; use is of a release |
| FEAT-016 | FEAT-005 | Required | Who may post and who a notice is for |
| FEAT-017 | FEAT-011, FEAT-015, FEAT-016 | Required | Idle time comes from use; archiving posts a notice |
| FEAT-018 | FEAT-002, FEAT-003, FEAT-006 | Required | The App Expert keeps it through operations; checks prove requirements; releases ignore it |
| FEAT-019 | FEAT-003, FEAT-006, FEAT-012 | Required | Schedules run steps actions on a release's live data; notify is a step |
| FEAT-020 | FEAT-001, FEAT-005 | Required | Roles and teams need who the person is, and extend app ownership |
| FEAT-021 | FEAT-007, FEAT-009, FEAT-020 | Required | Items are kits, connections and channels; who sees them follows scopes |
| FEAT-022 | FEAT-003, FEAT-006, FEAT-018 | Required | Made from the definition, its backlog and checks; a release's document is the release's |
| FEAT-023 | FEAT-020 | Required | Only the organisation's admins add models |
| FEAT-024 | FEAT-006 | Required | Draft and live data keep their files apart |
| FEAT-024 | FEAT-014 | Required | The same object storage |

## Diagram

![How the features depend on each other](../visuals/feature-dependencies.svg)

*Which features need which others? Sign-in is the root: everything that acts for a person needs it.* [Text version](../visuals/feature-dependencies.md) · [Source](../visuals/src/feature-dependencies.json)

## Relevant References

- [Product vision](../00-discover/product-vision.md), [PRD](prd.md), [architecture](../02-design/architecture.md)
- [ADR-001](../02-design/adr/ADR-001-apps-are-umf-configuration.md), [ADR-002](../02-design/adr/ADR-002-act-as-the-signed-in-user.md)

## Feature Categories

### Identity and access
- FEAT-001, FEAT-005, FEAT-020

### Building
- FEAT-002, FEAT-003, FEAT-008, FEAT-009, FEAT-011, FEAT-012, FEAT-014, FEAT-018, FEAT-021, FEAT-022, FEAT-023

### Data and release
- FEAT-004, FEAT-006, FEAT-007, FEAT-013, FEAT-019, FEAT-024

### Running apps
- FEAT-015, FEAT-016, FEAT-017

### Platform
- FEAT-010

## ID Rules

1. Sequential FEAT-XXX, zero-padded.
2. Never reuse an ID, even for a cancelled feature.
3. Behaviour lives in the feature specifications, not here.

## Not yet specified

Found by review and left out of the features above: the studio UI (`src/pages`,
`src/panels`, `src/rooms`), the sample organisation (`server/org`), and the
scripts `app:build`, `app:export`, `dev:databricks-like`, `diagrams:docs` and
`bench-validation`. Charts, the week grid and the expression engine have tests
but no feature.

## Deprecated/Cancelled

None.
