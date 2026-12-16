---
ddx:
  id: design-system
  authoring:
    home: repo
  links:
    - prd
    - architecture
---

# DESIGN.md: UX Builder Studio

The interface system for the studio and its microsite. It is this project's use
of ux-builder's theme and patterns, so the product, the diagrams and the
microsite look like one thing. Wording lives in [voice.md](voice.md).

![The studio's design language: palette, type, components and voice, in light and dark](design-language.png)

## Modalities, size classes and app frame

- **Supported modalities**: responsive web (the studio UI and the microsite). The App Expert is a chat panel inside the web UI.
- **Size classes**: compact below 600 px, medium to 840 px, expanded to 1200 px, large above (`--piq-size-breakpoint-*`).
- **App frame**: the studio uses ux-builder's app shell. The microsite uses a top bar with a section sidebar at expanded and above, and a drawer below.

## The App Expert first

The studio is led by its agent. A builder's home page opens on the App Expert, not on a
form or a list:

- **A greeting that says what needs them.** "Good afternoon, Alex." Then one line built
  from each app's status strip: how many apps need them, how many have something to fix,
  and how many are ready to share or publish.
- **The conversation in the middle of the page.** Its message box is the page's main
  control. Examples fill it in. They never send on their own.
- **Needs you.** A row for each app that wants something: its next step, "Ask the App
  Expert" (a new conversation about that step), and a button straight to the place in the
  app.
- **Examples, then the builder's apps.** The form for setting an app up by hand stays one
  click away.

Once the conversation is about one app, it moves beside that app. That happens when the
App Expert opens or makes the app, or when the person opens it. It is the same
conversation, not a copy: the panel is rendered once and moved between its places
(`src/agent/presentation.tsx`). Beside the page it is docked, floating or minimized, as the
person last left it. Moving there from the middle never leaves it minimized. Back on the
home page, it is in the middle again: carry on, or start a new chat. Nothing is locked
while a conversation waits for an answer. A builder who would rather keep it beside the
home page can move it there, and this browser remembers.

Moving one panel between places is general to any OUI app, so it is also proposed to
OUI's agent-react as an extension: `AgentPresentationProvider`, `AgentPortal` and
`AgentSlot` (draft [oui#130](https://github.com/wesreid/oui/pull/130)). The studio keeps
its own copy until that lands, then uses OUI's.

Opening an app answers only once the app is on the page and its room reads it
(`whenAppOpen`). So the App Expert's next step never acts on the page it just left.

![Where the App Expert is shown](../visuals/app-expert-place.svg)

People who don't build apps keep the plain home page: the apps shared with them.

## Navigation and active state

- **Microsite**: a top bar holds the product name and five sections (Features, How it works, Run it, Decisions, GitHub). A sidebar lists the pages of the current section. A right-hand outline lists the page's headings at large size.
- **Active-state convention**: the current section and page show a tinted background (`--piq-color-surface-sunken`), a 2 px accent bar on the leading edge and strong weight, and carry `aria-current="page"`.
- **Destinations are links.** Menus are for actions.

| Surface | Component | Active cue | Semantic |
|---|---|---|---|
| Top bar | section links | accent underline, strong weight | `aria-current="page"` |
| Sidebar | page links | tinted background, accent leading bar | `aria-current="page"` |
| Tabs in a page | tabs | accent underline | `aria-selected` |

## Visual hierarchy

- **Layout**: one reading column at 70 ch (`--piq-size-measure`), page width up to 90 rem. The hero and card grids may use the full width. Key content sits top left; the first screen names the product, states the value and offers one next action.
- **Type scale**: display 2.25 rem, title 1.5 rem, heading 1.125 rem, body 1 rem, small 0.875 rem, label 0.75 rem. Line height 1.5 for body and 1.25 for headings.
- **Weight and emphasis**: regular 400 and strong 600; buttons and labels 500. Emphasis uses weight, not colour alone.
- **Spacing rhythm**: the 4-8-12-16-24-32-48-64 px scale (`--piq-space-1` to `8`). Related items sit 8 to 16 px apart; sections 48 to 64 px apart.
- **Shape**: controls and menus 8 px radius, cards 14 px, pills and badges fully round, diagram nodes 8 px.
- **Imagery**: product screenshots from the end-to-end run, and the `umf.visual` diagrams in `docs/helix/visuals`. No stock photography or decorative illustration.

## Interaction states

| State | Applies to | Convention |
|---|---|---|
| Hover and `:focus-visible` | links, buttons, cards, nav items | Hover tints to `surface-sunken`. Focus shows a 2 px accent outline with 2 px offset, never removed. |
| Disabled | buttons, form controls | Reduced contrast plus `aria-disabled`; the reason is in text beside the control. |
| Loading | search, diagrams | A skeleton at the final size, so nothing shifts. |
| Empty | search with no results | What was searched, and the nearest sections to try. |
| Error | search or a missing page | The cause and a link back; no codes. |

Motion is limited to colour and opacity changes under 150 ms and respects
`prefers-reduced-motion`.

## Tokens

The source of truth is `@ux-builder/tokens`, theme `ux-builder-databricks`, in
light and dark. The site follows the visitor's colour scheme. Fonts are the
ones the theme ships: DM Sans and DM Mono.

### Color

| Role | Token | Light | Dark |
|---|---|---|---|
| Ground | `--piq-color-ground` | `#FAF9FF` | `#120F1E` |
| Surface | `--piq-color-surface` | `#FFFFFF` | `#1D1A2A` |
| Sunken surface | `--piq-color-surface-sunken` | `#F0EEFF` | `#272434` |
| Border | `--piq-color-border` | `#DFD9FA` | `#36314A` |
| Text | `--piq-color-text` | `#261D3E` | `#ECE8FF` |
| Muted text | `--piq-color-text-muted` | `#4E476B` | `#BFB7E2` |
| Accent | `--piq-color-accent` | `#6F00E0` | `#AA8EFF` |
| On accent | `--piq-color-on-accent` | `#FFFFFF` | `#0D0421` |
| Positive | `--piq-color-status-positive` | `#007D02` | `#1FAB1D` |
| Caution | `--piq-color-status-caution` | `#8E6300` | `#FAB219` |
| Negative | `--piq-color-status-negative` | `#C73234` | `#F7615B` |
| Info | `--piq-color-status-info` | `#196AC7` | `#4895F4` |

Accent marks interaction and the current place, not decoration. Status colours
carry meaning with a label or icon, never alone. The theme's own contrast gate
holds text to 4.5:1 and lines to 3:1 in both appearances.

### Spacing

4, 8, 12, 16, 24, 32, 48, 64 px.

### Type

DM Sans for display, headings and body; DM Mono for code, commands and paths.

## Components

- **Cards**: 14 px radius, 1 px border, surface fill. A card has a title, one sentence and a link; the whole card is the target.
- **Callouts**: info for context, caution for a known gap. The label says "Gap" or "Note"; colour is secondary.
- **Gap pill**: caution-subtle fill, caution text, the word "Gap". Used wherever a spec says a behaviour is not yet in the code.
- **Diagrams**: the `umf.visual` SVGs on a surface card with a caption of its question and takeaway, a text version link, and horizontal scroll below 640 px.
- **Code**: DM Mono on `ground-recessed`, copy button, no line numbers on commands.
- **Tables**: 0.875 rem, header weight 500, horizontal scroll rather than wrapping below medium.

What apps built in the studio get of ux-builder's design system, part by part, is in [design-system-coverage.md](design-system-coverage.md).

## Accessibility

WCAG 2.1 AA. One `main` landmark per page, a skip link, headings in order,
every diagram with a title, description and text version, touch targets at
least 2.75 rem, and no information carried by colour alone.

## Non-goals

This document covers the interface system. Wording is in [voice.md](voice.md).
Architecture is in [architecture.md](architecture.md), and the choice of site
generator is a decision for an ADR.
