---
title: Brand capture and kits
weight: 9
---

Give the studio a website address or a logo file and it works out a brand: colours, a style, and three palette options in light and dark. The result is a brand kit an app can wear, exported as design tokens. Colours pass the studio's theme rules, so no manual colour work is needed.

{{< diagram name="brand-pipeline" alt="From a website or logo to an app's look" caption="How a brand gets from a website or a logo into an app." >}}

Website capture runs a headless Chromium on the machine running the studio. The deployed Databricks app installs Chromium, so capture works there too.

## Gaps {{< gap >}}

- Capture opens any web address, internal ones included, and brand kits have no owner or builder check.
