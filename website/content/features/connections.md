---
title: Connections and secrets
weight: 7
---

An app can call another service's HTTP API. Its definition says how the call signs in, which operations it may make, what a sample answer looks like, and how results import into records.

The secret a call needs is named by purpose in the definition and kept by the host. On sample data the app uses the sample answer. On live data it calls only that service, with the host's secret. No secret is in a definition or a browser.

{{< diagram name="secrets-flow" alt="Where a connection's secret goes and what never sees it" caption="Where a connection's secret goes, and what never sees it." >}}

## Gaps {{< gap >}}

- On Databricks, secret writes and live-call reads use the app's service principal. [ADR-002](../../decisions/act-as-the-signed-in-user/) lists this as open.
