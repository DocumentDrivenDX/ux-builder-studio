---
ddx:
  id: FEAT-009
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-009 — Brand capture and kits

**Feature ID**: FEAT-009
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: none (the PRD has no brand subsystem)
**Covered PRD Requirements**: none (not in the PRD; inferred from the product)
**Cross-Subsystem Rationale**: None — single subsystem.

> Backfilled 2026-12-02 from the code, tests and README; requirements are
> stated as the behaviour the studio must have. Where today's behaviour falls
> short it is marked **Gap**. Priority is inferred (see the PRD).

## Overview

A builder gives a website address or a logo file, and the studio works out a
brand: colours, a style, three palette options in light and dark, kept as a brand
kit an app can wear and exported as design tokens.

## Ideal Future State

An app looks like the organisation that owns it, with colours that pass the
studio's theme rules, with no manual colour work.

## Diagram

![From a website to an app's look](../../visuals/brand-pipeline.svg)

*How does a brand get from a website or a logo into an app?* [Text version](../../visuals/brand-pipeline.md) · [Source](../../visuals/src/brand-pipeline.json)

## Problem Statement

- **Current situation**: implemented (`server/brand`, `brand.test.ts`). Capture runs a headless Chromium on the machine running the studio; the only network request is the browser opening the website.
- **Desired outcome**: the same on every host. The deployed app installs Chromium (npm installs `@sparticuz/chromium` from the bundle's `package.json`, written by `build-databricks.mjs`; `deploy/databricks/install.mjs` unpacks it at deploy time into `STUDIO_CHROMIUM_DIR`, set in `app.yaml`), so website capture works there, screenshots included, if the platform allows the browser's sandbox (unverified).

## Functional Areas

| Area | User question or job | Feature responsibility |
|------|----------------------|------------------------|
| Capture | Read my brand | From a website (CSS, theme colour, logo, screenshot of the first screen) or from a logo file |
| Options | Choose a look | Three distinct options with light and dark tokens, none breaking a colour rule; movable between design systems |
| Kits | Keep and use it | A kit kept, used by an app, exported as DTCG; a kit in use cannot be removed |

## Requirements

### Functional Requirements by Area

#### Capture

BRD-01. The system must capture a brand from a website address or an uploaded logo.
BRD-02. When a website cannot be reached, the system must report a plain error; when it refuses every browser, report that and not analyse it.
BRD-08. Only builders may capture, and a capture must be its maker's own. Whoever may see a kit made from one must still see where it came from.
BRD-09. The browser must reach the public internet only, whatever the address typed or the page asks for; an address that is not public must be refused with a plain error.
BRD-10. In a deployed studio, a website must be read only in a browser with a working sandbox; without one the system must say why and still take a logo file.
BRD-11. A capture must be limited in time, size and connections, and only a few may wait; a person over a limit must be told what to do.
BRD-03. An uploaded SVG must be served so that nothing in it runs.

#### Options

BRD-04. The system must offer three distinct options, each with light and dark tokens, none breaking a colour rule.
BRD-05. The system must let an option be adjusted and stay within the theme rules, and moved to another design system without reading the site again.

#### Kits

BRD-06. The system must keep a chosen option as the app's own brand kit (a new version of it when the app has one), with its tokens and a DTCG export. Keeping it in the library for other apps is a separate step (FEAT-021).
BRD-07. An app must be able to wear its own kit or a library kit, at a version; unknown themes, kits and versions, and another app's own kit, must be refused; a kit in use must not be removable.

### Non-Functional Requirements

- **Privacy**: nothing captured is sent to any other service.
- **Performance**: a long page is kept as a screenshot at most 2000 px tall; colours come from the first screen (`brand.test.ts`).

## User Stories

None yet.

## Edge Cases and Error Handling

- **A red site**: red stays the brand's, not the buttons', links' or focus's.
- **Cookie banner in the way**: accepted, then the page is read.

## Constraints and Assumptions

- Needs Chromium (Playwright) where capture runs.
- A website on the organisation's own network cannot be read; its logo file can be used instead. Captures from before they had owners open for chosen admins only. Kits are scoped by FEAT-021.
- Whether a deployed studio can read websites depends on its host allowing the browser's sandbox (see security requirements).

## Dependencies

- **External services**: ux-builder's palette engine and theme rules (vendored).

## Out of Scope

- Editing a brand's design system.
