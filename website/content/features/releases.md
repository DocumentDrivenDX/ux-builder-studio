---
title: Releases and live data
weight: 6
---

You preview the draft on sample data. Publishing makes a numbered release and moves the app's live data forward by a migration that keeps every row.

**Channels** decide which release each person gets. Alpha reaches the fewest people, beta more, and general availability (GA) everyone. An older release on one channel keeps working beside a newer one on another, because migrations only add.

{{< diagram name="release-pipeline" alt="Stages from draft through alpha and beta to GA" caption="What stages a change goes through before everyone uses it." >}}

{{< diagram name="channel-visibility" alt="Which release channels each kind of person may take a release from" caption="Which channels a person may take a release from. A person gets the first open channel that has a release." >}}

Publishing defaults to alpha. Each live change is recorded in an audit trail.

This behaviour is implemented and tested.
