---
title: Status and gaps
weight: 3
---

The specifications were written from the code and tests. Each requirement is either met or marked as a gap. This page groups the gaps by what they affect. It is a summary, so the feature pages and the [risk register](https://github.com/DocumentDrivenDX/ux-builder-studio/blob/main/docs/helix/01-frame/risk-register.md) hold the detail.

{{< diagram name="risk-map" alt="Risks placed by likelihood and impact" caption="Where the known risks sit." >}}

{{< diagram name="criteria-coverage" alt="How many acceptance criteria have tests" caption="How many acceptance criteria have a test." >}}

## By theme

- **Identity**: model calls and secret handling use the service principal. A pull request moves model calls to your token.
- **Privacy**: conversations with no owner are visible to everyone, and brand kits have no owner.
- **Verification**: lifecycle operations, deploy checks and some security properties have no test.
- **Deployment**: the platform side is created outside the repository. A `databricks.yml` is proposed.

{{< diagram name="feature-dependencies" alt="Which features depend on which" caption="How the features depend on one another." >}}
