---
title: Conversation history
weight: 8
---

The App Expert's conversations survive a reload, a restart and a new tab. You can find an earlier one by app or by words, rename it, archive it or delete it.

Each conversation keeps the model's history, a title, its last activity, the app it is about, and whether it is archived. On Databricks the studio keeps this state in Lakebase, because the app's disk does not last.

## Gaps {{< gap >}}

- A conversation with no owner is visible to everyone, and nothing tests that conversations are private.
- No test shows that conversations survive a restart in database mode.
