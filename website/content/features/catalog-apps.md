---
title: Apps on catalog data
weight: 4
---

You can build three kinds of app:

- **Reporting** on tables in the organisation's data catalog: dashboards, charts and lists, read only.
- **Data management**: look up, add and correct rows in catalog tables.
- **Its own data**: a data model the App Expert designs, with sample data.

Pick catalog tables you may see and you have a first working app at once. The studio builds the records, links, roles from grants, and list and read screens.

Rows in the first two kinds are read and changed as whoever uses the app, with their own token. The catalog's grants, row filters and column masks always apply. An app can narrow what the catalog shows. It cannot widen it.

{{< diagram name="catalog-as-person" alt="A reporting app reading catalog rows with the token of whoever opens it" caption="How an app reads catalog rows without giving anyone more than they may see." >}}

This behaviour is implemented and tested. The page exists so that a regression is a specification failure.
