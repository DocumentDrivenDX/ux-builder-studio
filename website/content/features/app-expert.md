---
title: App Expert
weight: 2
---

You describe an app to the App Expert. It builds and changes the app through typed operations and shows the result as it goes. It operates the studio's own controls and rooms the way a person does.

The goal is that each model call is authorised as you and recorded against you. If the model is not available to you, the studio says why on your turn.

{{< diagram name="model-as-person" alt="Steps of one App Expert turn, calling the model with the person's token" caption="What happens when a builder sends the App Expert a message." >}}

Without a model key, the App Expert is a scripted builder that replays one recorded build, a time tracker. The tests use it.

## Gaps {{< gap >}}

- The model call used the app's service principal. A change that uses your token is open as a pull request.
- A global banner tells apart only exhausted credits and a rejected key. A missing grant or scope has no message of its own.
