---
ddx:
  id: FEAT-019
  authoring:
    home: repo
  links:
    - prd
    - feature-registry
---

# Feature Specification: FEAT-019 — Schedules and messages to people

**Feature ID**: FEAT-019
**Priority**: unprioritised (no PRD item)
**Owner**: operator to assign
**Covered PRD Subsystem(s)**: app definitions; releases and live data; App Expert
**Covered PRD Requirements**: none (not in the PRD; from the operator's direction, to close the reminders requirement of the Time Tracker PRD)
**Cross-Subsystem Rationale**: Schedules and channels are declared in the app's UMF definition (`umf.app`) and carried to Batten as `batten.jobs.schedules/1` and `batten.notify/1` requirements; the studio, as the apps' host, fires the schedules and delivers the messages.

## Overview

Apps often need something to happen on a clock (a Friday reminder to finish
a timesheet, a nightly import, a Monday digest) and to tell people something
(your timesheet was approved, these entries need your review). An app built
in the studio declares both as configuration: channels with message
templates, a `notify` step that sends from any action, and schedules that run
an action on a clock. The studio fires the schedules of each app's newest
release and delivers its messages to each person's Inbox.

## Problem Statement

- **Current situation**: implemented. `umf.app` has `schedules` and
  `channels`; action steps include `notify`; the studio fires schedules every
  30 seconds and keeps messages in an inbox per app and person; the App
  Expert builds them, tries them on the sample data and proves them with
  checks.
- **Before**: the studio could not build either. The App Expert had to say a
  reminder was a gap in the studio, so a requirement the person had already
  decided on stayed blocked.

## Requirements

SCH-01. A channel has an id, a kind (email or chat), a title and templates; a template has an id, an optional one-line subject and text with `$name` placeholders.
SCH-02. An action's `notify` step sends one message for each row it keeps (one row, or every row its condition keeps) to the people its `to` expression works out (an email, or the key of a row of the app's people record), filling the template from its values. Messages are delivered after the action's changes are saved; a refused action sends nothing.
SCH-03. Validation refuses a notify step whose channel or template does not exist, whose values leave a placeholder of the template unfilled, or that gives more than 32 values; and a value that is not one value (a list or a row) refuses the action when it runs.
SCH-04. A schedule names an action that asks for no input, when it fires (a five-field cron with numbers, or an ISO 8601 repeating interval of at least a minute), an IANA time zone, a catch-up rule (none or latest) and the one role its runs have. Validation refuses a schedule whose action, role, cron, interval or time zone is not valid, and a schedule in an app that reads the data catalog.
SCH-05. A scheduled run acts as the app, with the schedule's role only, never as a person: the app's access rules and the action's authorization apply to it as to a person with that role, and its changes are attributed to the schedule in the audit trail.
SCH-06. The studio fires the schedules of each app's newest release, on its live data, once per firing even with several studio processes; it fires nothing for an archived app or a paused schedule; a firing missed while the studio was down is skipped (none) or fired once (latest).
SCH-07. Publishing a release is the owner's confirmation of its schedules; the owner or an editor may pause and resume a schedule; each run's outcome, what it changed and how many messages it sent are recorded and shown with the schedule.
SCH-08. A message goes only to someone the app knows: on the draft, one of its sample people; on live data, someone in its people record, someone it is shared with by name or by role, someone in a release group, or someone who has used it. Anyone else is refused, and the refusal is recorded with the run.
SCH-09. Sending is idempotent per firing: a firing that is retried delivers nothing new. No person receives more than 60 messages an hour from one app.
SCH-10. A person sees their messages from an app in its Inbox, above the app, in the preview (as the sample person it is signed in as) and in the released app (as themselves). Draft and live messages are kept apart.
SCH-11. A builder (and the App Expert) can run a schedule now on the sample data, as the schedule, to see what it changes and sends before releasing it. A check step can state how many messages an action must send (`notified`).
SCH-12. The app's needs document carries its schedules and channels as Batten requirements, and the gaps a Batten host would have with them.

## Non-Functional Requirements

- **Privacy**: the run record keeps who was sent what template and the outcome; the message itself is kept only in the recipient's inbox.
- **Safety**: a preview never messages a real person; a mistaken step can't flood anyone (SCH-09).
- **Portability**: schedules and channels are declared in Batten's terms, so a Batten host that binds them runs the same app.

## Edge Cases and Error Handling

- A cron time that does not exist in the zone that day (clocks going forward) does not fire; a repeated hour (clocks going back) fires once.
- A schedule whose release no longer has its action or role records a skipped run with why.
- A recipient the app does not know is refused and listed with the run; the other recipients still receive the message.

## Dependencies

- **Other features**: FEAT-003, FEAT-006, FEAT-012, FEAT-018.
- **Decision**: [ADR-006](../../02-design/adr/ADR-006-scheduled-runs-act-as-the-app.md).
- **Platform**: Batten CONTRACT-020 (scheduled jobs), CONTRACT-021 (background runs), CONTRACT-022 (notifications).

## Out of Scope

- Delivering email through a mail relay, or chat through a chat service: this host has none bound yet. Messages of both kinds reach the Inbox; when a relay is bound, the apps do not change.
- Schedules that read the data catalog (they would need a person to read as).
- Starting a background run from an action (Batten `batten.jobs.runs/1`).
