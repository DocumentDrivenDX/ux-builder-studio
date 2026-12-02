---
title: Sign-in and identity
weight: 1
---

You open the studio and sign in as yourself, with your groups. Every call the studio makes for you starts from that identity and the token the sign-in gives.

Your groups decide whether you may build. The studio keeps your token for the session and uses it for the data catalog and the AI model.

{{< diagram name="sign-in" alt="Sequence of a person opening the studio as a Databricks App" caption="What happens when you open the studio as a Databricks App." >}}

## Five ways to sign in

| Mode | Where it runs |
|------|---------------|
| `databricks` | As a Databricks App; the workspace forwards your token |
| `databricks-cli` | On a developer's machine, using the Databricks CLI sign-in |
| `oidc` | Against an OpenID Connect provider |
| `local` | Tests |
| `none` | One local owner with no catalog |

## Gaps {{< gap >}}

- Model calls still use the app's service principal until [the per-person change](../../decisions/act-as-the-signed-in-user/) lands. Catalog calls already use your token.
- No test shows that no route returns a session token to the browser.
