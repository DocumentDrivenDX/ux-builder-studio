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
- **Desired outcome**: a brand from a logo file on every host, and from a website on a developer's own machine. A deployed studio reads no websites (SEC-009).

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
BRD-10. A deployed studio must read no websites: the brand step and the new-app form must say why and take a logo file instead.
BRD-11. One reading must have one time limit and one amount of data, a second try included; a person over either must be told what to do.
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
- A website on the organisation's own network cannot be read; its logo file can be used instead. Captures from before they had owners open for admins only. Kits are scoped by FEAT-021.
- On a developer's own machine the browser needs to be able to make its sandbox; without it no website is read.

## Dependencies

- **External services**: ux-builder's palette engine and theme rules (vendored).

## Out of Scope

- Editing a brand's design system.
