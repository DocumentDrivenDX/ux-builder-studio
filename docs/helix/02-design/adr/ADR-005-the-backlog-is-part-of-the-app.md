---
ddx:
  id: ADR-005
  authoring:
    home: repo
---

# ADR-005: The app's backlog is part of its definition (`umf.app`)

**Status**: Accepted for the studio.

## Problem

The App Expert works as a person's product manager and product team: it
recommends, builds as much as it can, and keeps improving the app with them
over time. It needs to remember, between conversations, what the app must do,
what is built and proven, what is blocked, what is still open and what was
decided. The person needs to see the same. Where should that live?

## Decision

The backlog is a section of the app's `umf.app` extension (`backlog`), kept
with the rest of its definition: requirements (priority, status, source, the
checks that prove them, why they are blocked), questions, decisions and
assumptions. It is changed only through typed operations (`putBacklogItem`,
`removeBacklogItem`), validated with the rest of the definition, and versioned
with it.

## Why We Chose This

### Over a store of the studio's own
A separate studio store would be a schema only the studio understands, which
the studio's rules forbid: configuration is UMF extension packages. It would
also leave the backlog behind when an app moves to another host or is copied
as a variant.

### Over the conversation history
Conversations are per person and can be deleted or archived; an app outlives
them and is changed by several people.

### Over HELIX documents in a repository
Apps built here have no repository. HELIX shapes the content (requirements
with acceptance criteria proven by tests, which here are the app's checks),
not where it is kept.

## Consequences

**Good**: Every conversation, and every person who may change the app, starts
from the same understanding. A requirement links to the checks that prove it,
so "built" is something the studio can show rather than claim. The backlog
travels with the app.

**Trade-offs**: The backlog adds a version to the definition each time it
changes. A draft that differs from its release only in its backlog is treated
as up to date, so this never asks for a release. `umf.app` grows a section
that is not about how the app runs; it is part of the proposal to move
`umf.app` into UMF ([upstream proposals](../../upstream-proposals.md)).

**Drift signals to watch**: requirements marked built with no checks (a
validation warning); open questions that stay open across releases; the
backlog holding real data or personal details.
