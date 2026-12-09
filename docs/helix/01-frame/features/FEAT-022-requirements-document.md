---
ddx:
  id: FEAT-022
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
    - FEAT-018
---

# Feature Specification: FEAT-022 — The app's requirements document

**Feature ID**: FEAT-022
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: App Expert; app definitions
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction)
**Cross-Subsystem Rationale**: The document is made from the app's UMF definition (`umf.app` product, backlog and checks, and the rest of the definition), so it is part of no other subsystem and holds nothing of its own.

## Overview

ux-builder's design loop writes a product's HELIX documents, its PRD among
them, as it designs. The studio builds the app first and keeps what it is for
with the app (FEAT-018), so it can write the same PRD from the app itself, at
any time: what the app is for, who it is for, what it must do and what is
built, the checks that prove it and how it is built. The person reads it in
the studio and downloads it as Markdown (HELIX's PRD template, ready for a
repository's `docs/helix/01-frame/prd.md`) or as PDF, to share.

## Problem Statement

- **Current situation**: implemented. `umf.app` has a `product` section and
  each backlog requirement a `ref` and an `area`; `prdOf` and `prdMarkdown`
  in `@ux-builder/app-definition` make the document; the Requirements document
  panel shows it from `GET /api/apps/:id/prd`. The browser makes the files: the
  Markdown with `prdMarkdown`, and the PDF through its own print dialog.
- **Before**: a requirements document given to the App Expert became the
  app's backlog and checks, but nothing turned the app back into a document.
  What it is for (its problem, goals, metrics, personas and risks) was kept
  nowhere, and the requirements had no stable numbers or subsystems.

## Requirements

PRD-01. Each app may hold a product section (`umf.app` product): a summary, the problem, goals, success metrics (each with a target, how it is measured and whether it is a hypothesis or supported), non-goals, personas (each on one of the app's roles), user segments and needs (with evidence, confidence and status), constraints (technical, business or legal), dependencies, risks (probability, impact, mitigation) and success criteria. `setProduct` replaces the fields it is given; an empty value removes one.
PRD-02. A backlog requirement may have a reference (`ref`, such as FR-13) and an area (the subsystem it belongs to). A reference is unique in the app and is never reused.
PRD-03. The system must make the app's requirements document in HELIX's PRD template, section for section and in its order: Summary; Problem and Goals; Users and Scope; Requirements (Must Have P0, Should Have P1, Nice to Have P2); Functional Requirements by subsystem; Acceptance Test Sketches; Technical Context; Constraints, Assumptions, Dependencies; Risks; Open Questions; Success Criteria.
PRD-04. Nothing in the document is written twice: the narrative comes from the product section; requirements, open questions, decisions and assumptions from the backlog; acceptance tests are the app's checks, with whether each passes on the sample data; technical context, dependencies and the personas' stand-ins (when there are none) from the rest of the definition.
PRD-05. A requirement's reference is its own, else the FR number its source names, else the next free number, marked as numbered by the document.
PRD-06. What the app doesn't say yet is listed as the document's gaps, section by section (a missing summary, problem, goals, metrics, non-goals, personas or risks; requirements without a priority, a subsystem or a reference of their own; P0 requirements no check proves), never made up.
PRD-07. The Requirements document panel shows the document, its gaps first, and downloads it as Markdown, made in the browser from the same data. "Print or save as PDF" opens the browser's print dialog with only the document on the page; the person saves the PDF from there. No server renders a file.
PRD-08. The app's editors see the draft's document or any release's; anyone else who may use a published app sees the release open to them; nobody else sees it at all.
PRD-09. The App Expert keeps the product section and each requirement's reference and area current as it builds; when asked for a PRD, it fills the gaps from the app, the conversation and the person's documents, and asks for what only the person can say. It never invents evidence, targets or risks.
PRD-10. The document has no date, author or byline: it names the app's version, revision and release.

## Non-Functional Requirements

- **Safety**: the document is React-rendered, so any HTML in the app's text is shown as text.
- **Portability**: the product section and references are part of the app's UMF definition, so they travel with the app to any host and to its variants; the Markdown is HELIX's own template.
- **Backend**: no server-side rendering, so nothing here needs a Batten service. A PDF made with no person present (to attach to a message, say) would need `batten.browser` to render an app-supplied document, which is out of its version 1.

## Edge Cases and Error Handling

- A persona's role must be one of the app's roles: `setProduct` refuses another, and validation reports a persona whose role was removed later (`APP_ROLE_UNKNOWN`).
- A reference given to a second requirement is refused (`APP_BACKLOG_REF_DUPLICATE`).
- A dropped requirement keeps its reference and is listed as dropped.
- An app with no personas has one stand-in per role, from the role's description, and says so.

## Dependencies

- **Other features**: FEAT-003, FEAT-006, FEAT-009, FEAT-018.
- **Decision**: [ADR-005](../../02-design/adr/ADR-005-the-backlog-is-part-of-the-app.md) (what the app is for is part of the app).

## Out of Scope

- Editing the document directly: it changes when the app does.
- Other HELIX documents (feature specifications, user stories, architecture). The same approach applies to them.
