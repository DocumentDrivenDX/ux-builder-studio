# Voice

How the studio sounds, on the microsite and in the product. It applies HELIX's
`public-site` voice profile (`workflows/voice.yml`) and the `human-facing`
rules on wording, then fixes the studio's own words.

## Readers

| Reader | Wants to know | Page they land on |
|--------|---------------|-------------------|
| Evaluator | What is this, and will it work with our data and permissions? | Home, Features, Status |
| Builder | How do I make and release an app? | Features, Run it |
| Data or platform owner | What does it touch, as whom, and what does it need granted? | How it works, Run it, Decisions |
| Contributor | How is it built, and where does a change go? | Decisions, repository docs |

## Character

The studio talks like a capable colleague who has read the code.

- **Direct.** The first sentence of a page or section answers its heading.
- **Concrete.** It names the thing: "reads catalog rows with your token", not "respects governance".
- **Plain.** Short words, the actor in the sentence, "is", "has" and "does".
- **Calm about limits.** A gap is stated once, with what works and what does not. No apology, no spin.
- **Second person for the reader, "people" for everyone else.** "You sign in as yourself." "People see only what the catalog allows them."

## Rules

These come from the HELIX profile and apply to every page.

1. Sentences run to 28 words, paragraphs to 4 sentences, table cells to 25 words.
2. Headings are sentence case, with no colon-and-subtitle pattern.
3. Define a term on first use or link its definition. This applies to UMF, Unity Catalog, Lakebase, service principal and any acronym.
4. State what the reader can do with the page before the detail.
5. Every claim about behaviour traces to a specification, a test or the code. A claim with no source is cut or marked as intent.
6. No em dashes, exclamation marks, emoji or title-case headings.
7. No "not X but Y", "X, not Y" or "less X, more Y". State the positive claim.
8. No slogan closers. End on the last fact or the next action.
9. No promotional words: powerful, seamless, robust, effortless, revolutionary, cutting-edge, AI-powered, magic, leverage, unlock.
10. No "no-code" or "low-code". The studio builds apps as definitions, and says so.
11. An unnamed person is "they" or "them".

## Words

| Say | Instead of | Note |
|-----|------------|------|
| App Expert | the AI, the bot, the agent, the assistant | Capitalised. It is the studio's name for the conversational builder. |
| app | solution, workflow, product | What a person builds. |
| definition | config, code, template | An app's UMF document: its records, rules, screens and checks. Define UMF on first use. |
| builder | developer, maker, admin | A person allowed to change apps. |
| person, people | user, users | Use "app user" only for the role of someone using a released app. |
| check | test, validation | A scenario an app declares about its own behaviour. |
| release | deployment, version | A numbered, fixed copy of the app that people use. |
| channel | ring, stage | Alpha, beta and GA. Spell out "general availability" once. |
| draft | working copy | What builders change and preview on sample data. |
| catalog | data lake, warehouse | The organisation's Unity Catalog. Say "Unity Catalog" on first use. |
| workspace | tenant, environment | The Databricks workspace the studio runs in. |
| your token, your permissions | the user context, impersonation, on-behalf-of | Say what it means: the studio asks as you. |
| service principal | app identity, robot account | Only on security and operations pages, defined on first use. |

## Product copy

The product and the site share these rules.

- A button names its action: "Publish release", "Share app". It does not say "Submit" or "OK".
- An error names the cause and the next step. "The AI model is not available to you. Ask an admin to grant you access to the serving endpoint." It does not show a code.
- A status line says what is happening: "Working on a reply…". It does not joke.
- An empty state says what belongs there and offers the action that fills it.
- Numbers carry their unit and, where they matter, their source.

## Headline and description

These are fixed so every page and share card agrees.

- **Name**: UX Builder Studio
- **Headline**: Build business apps by talking to an expert
- **One line**: The App Expert asks what your app is for, builds it in front of you, and keeps working with you as you add features.
- **Trust line**: People sign in as themselves, so every app shows each person exactly what your organisation allows them to see.

The headline and the first two sentences of the one line come from the
README. The trust line is the README's catalog rule stated for a reader.

## Before and after

| Before | After | Why |
|--------|-------|-----|
| Leverage AI to seamlessly build governed apps without writing code | The App Expert builds your app in front of you, as a definition you can read. | Names the actor and the thing; drops promotional words and "no-code". |
| Enterprise-grade data governance baked in | The studio reads catalog data with the token of whoever opens the app, so grants, row filters and column masks apply. | Says how it works. |
| Not just an app builder, but a governed platform | An app can narrow what the catalog shows. It cannot widen it. | One positive claim per sentence. |
| Coming soon: per-user model access | The App Expert's model calls use the service principal today. Moving them to your own token is in progress. | States the gap and the direction without a teaser. |

## Checking

Read each page aloud as a colleague would say it. Then run `validate-instance.py --strict-prose` on pages that carry a HELIX header, and count the limits by hand on the rest.
