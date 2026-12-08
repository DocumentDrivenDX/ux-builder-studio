---
ddx:
  id: ADR-006
  authoring:
    home: repo
---

# ADR-006: Scheduled runs act as the app, with one declared role

**Status**: Accepted for the studio. It follows Batten's rule for runs
(CONTRACT-021 rule 2) and extends ADR-002's list of work with no person
present.

## Problem

A schedule fires with nobody signed in. ADR-002 says the studio acts as the
signed-in person, and lists the few tasks that act without one. Whose
authority does a scheduled run have, what may it read and change, and who
confirmed it?

## Decision

- A scheduled run acts as the app itself: an identity named after the
  schedule, with exactly the one role the schedule declares. It borrows no
  person's authority, including the owner's or the publisher's. The app's
  access rules and the action's role authorization apply to it as they would
  to a person with that role.
- It reads and changes only the app's own data. The data catalog answers only
  as a person, so a schedule in an app that reads the catalog is refused by
  validation.
- Publishing the release that contains a schedule is the owner's
  confirmation of it: its action, role and timing are in the release plan
  they publish. The owner or an editor can pause it at any time.
- Every change a run makes is in the app's audit trail, attributed to the
  schedule; every run's outcome is recorded with the schedule.

## Why We Chose This

### Over acting as the publisher
A run acting as whoever published would keep working after they lost access,
and would put their name on changes they never made. Batten forbids it
(a scheduled run never borrows a caller's authority).

### Over acting with every role
A declared role keeps a schedule to what it needs, and makes that visible in
the definition and the release plan.

## Consequences

**Good**: ADR-002 stays true for people; a schedule's authority is written in
the app, reviewable and narrow; the same app runs on a Batten host whose job
subject has that role.

**Trade-offs**: A run has no `user.key`, so its steps choose rows with
conditions rather than "my rows". Apps on catalog data can't have schedules
until a service identity may read the catalog for them.

**Drift signals to watch**: a schedule given a role with access to every
record when it needs one; runs that are refused because the role can't see
the rows they need.

## Validation

**Result**: tested on the studio's own host (scheduler tests: firing,
idempotency, catch-up, pause, archived apps, recipients).
**Evidence**: `apps/studio/test/schedules.test.ts`.

## Concern Impact

- **No concern impact**: no library concern is overridden.
