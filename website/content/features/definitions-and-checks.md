---
title: Definitions and checks
weight: 3
---

An app is its UMF definition. UMF is a schema format; the studio adds vocabularies for roles and access (`umf.app`), screens and navigation (`umf.ux`) and connections to other services (`umf.connect`).

UMF validates every version. The app's **checks** declare how it must behave, and they run before each release. An app that fails its own checks is not released.

What an app needs that the studio cannot yet say is added to the studio, for every app. No app carries its own code.

## An example: a time tracker

{{< diagram name="time-tracker-data-model" alt="Entities and relationships of the Time tracker app" caption="What the data looks like, drawn from the Time tracker example app." >}}

{{< diagram name="time-tracker-state-invoice-status" alt="States an invoice moves through" caption="What states an invoice can be in." >}}

{{< diagram name="time-tracker-access" alt="Which role may run which action" caption="Who may run which action." >}}

## Gaps {{< gap >}}

- Restoring an earlier version, trying an app as a role and a few other lifecycle operations have no tests yet.
