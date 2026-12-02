---
ddx:
  id: product-vision
  authoring:
    home: repo
---

# Product Vision

> Backfilled from the README and `docs/` (2026-12-02). Statements about who the
> product is for and why now are inferred from them and marked **inferred**.
> The operator should confirm or correct those before they govern anything.

## Mission Statement

UX Builder Studio lets people build business apps by talking to an App Expert,
so an app is a checked UMF definition and not code, and it runs on the
organisation's own data under each person's own permissions.

## Positioning

For people in an organisation who need an app over the organisation's data
without writing code (**inferred**: analysts, team leads, operations staff),
UX Builder Studio is an app builder that turns a conversation into a UMF
definition: records, access rules, actions, screens, connections and checks.
Unlike building the same app as code, each app is configuration the studio
validates and checks before every release, and a gap in what the studio can
express is fixed once in the studio, for every app.

## Vision

An app is its definition and nothing else. When an app needs something the
studio cannot express, the capability is added to the studio and every app can
use it. People use the studio, and the apps it makes, as themselves. The
workspace's grants, row filters, column masks and inference records decide what
each person sees, changes and asks of a model, and no app or studio component
widens that.

**North Star**: Anyone the workspace lets in can build and use an app over data
they may read, and every read, change and model call is theirs.

## User Experience

A builder opens the studio, signs in with their organisation account, and
describes what the app is for. The App Expert asks questions, builds the app in
front of them, and shows records, screens and checks as it goes. Later the
builder returns and adds a feature the same way. A reporting or data-management
app reads and changes catalog rows as whoever uses it, so what a colleague sees
is what the catalog allows that colleague. Apps stay private to their owner
until shared with people or groups. Source: `README.md`, "Signing in, and apps
on the organisation's data".

## Target Market

| Attribute | Description |
|-----------|-------------|
| Who | Organisations that keep their data in a governed catalog (the README names Databricks Unity Catalog) and have people who build apps. **Inferred.** |
| Pain | Apps over governed data need code, and a copy of the data or a service account that bypasses its grants. **Inferred.** |
| Current Solution | Not stated in the repository. |
| Why They Switch | Not stated in the repository. |

## Key Value Propositions

| Value Proposition | Customer Benefit |
|-------------------|------------------|
| Apps are UMF definitions, validated on every change | An app is reviewable, diffable and checkable; no app code to maintain (`docs/apps-as-configuration.md`). |
| Catalog access as the person using the app | Grants, row filters and column masks always apply; an app can narrow what the catalog shows, never widen it. |
| Runs on the organisation's platform | Sign-in, catalog, database, secrets and model are the workspace's; no model key leaves it (`README.md`, "Run it as a Databricks App"). |
| Capabilities land in the studio, not in one app | Each fix helps every app. |

## Success Definition

The repository states no targets. The metrics below are hypotheses for the
operator to accept, change or delete.

| Metric | Target |
|--------|--------|
| Apps built and released with passing checks | Hypothesis: tracked per month; no target set |
| Calls made as the signed-in person | Hypothesis: 100% of calls made for a person (see ADR-002) |

## Why Now

Not stated in the repository. **Open decision**: the operator supplies it.
