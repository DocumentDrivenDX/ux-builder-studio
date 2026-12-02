---
ddx:
  id: principles
  authoring:
    home: repo
---

# Project Principles

> Backfilled 2026-12-02. Each project-specific principle is taken from
> `docs/apps-as-configuration.md`, `README.md`, ADR-001 or ADR-002. The seven
> HELIX defaults are kept; reorder or remove any. They are lenses for choosing
> between two valid options, not requirements.

## Principles

1. **Act as the person** — Prefer a call made with the signed-in person's token
   over one made with the app's credentials. This changes decisions when a
   shared credential is easier to code. (ADR-002)

2. **An app is its definition** — Prefer adding a capability to the studio for
   every app over changing one app's behaviour. This changes decisions when a
   single app needs something the studio cannot yet say. (ADR-001,
   `docs/apps-as-configuration.md`)

3. **Governed data stays governed** — Prefer reading through the catalog, as
   the person, over copying data or reading around its grants. An app may
   narrow what the catalog shows, never widen it. (`README.md`)

4. **Checks say how an app behaves** — Prefer a declared check over a manual
   look before release. This changes decisions when a release is quicker
   without the checks. (`README.md`)

5. **Keep every row** — Prefer a change to live data that keeps all rows;
   refuse one that would lose data. (`migrate.ts`, `releases.test.ts`)

6. **Design for change** — Prefer structures that are easy to modify.

7. **Design for simplicity** — Start with the minimal approach; added
   complexity needs a reason.

8. **Validate your work** — Verify each change by the most appropriate means.

9. **Make intent explicit** — Make the why visible, not only the what.

10. **Prefer reversible decisions** — When unsure, choose what is easiest to undo.

11. **Spec is the contract** — The governing artifacts are the source of truth;
    fix the projection or update the contract in the same change.

12. **Deliverable over machinery** — Ship the product unit; bound process
    work.

## Experience Principles

1. **The expert builds in front of you** — Prefer showing the change in the
   app preview as it is made over reporting afterwards. (`README.md`: "builds
   it in front of you")

2. **Say what is wrong in plain words** — Prefer a message that names the
   cause and the next step over a code. The model-unavailable banner and the
   deploy script's missing-scope error follow this. (inferred from
   `agent/index.ts` and `deploy-databricks.mjs`)

## Tension Resolution

- **Act as the person vs. Deliverable over machinery**: act as the person
  wherever a person is behind the request; use the service principal only for
  the listed maintenance tasks, and add a task to the list in an ADR first.
- **Keep every row vs. Design for simplicity**: a migration that cannot keep
  all rows is refused; do not add a lossy shortcut.
