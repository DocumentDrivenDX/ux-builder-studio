# Visuals

Diagrams and charts the specs embed, drawn from `umf.visual` documents by
`@ux-builder/visuals` in the studio's own theme.

- `src/*.json` are the sources: one `umf.visual` document each, written by hand
  from the artifact named in its `source`. Edit these, not the SVGs.
- `*.svg` and `*.md` are generated: the picture and its text version.
- `time-tracker-*` are generated from the Time tracker example app's recorded
  build, exactly as the studio's Diagrams section shows them. They have no source here.

The architecture diagrams, all in [architecture.md](../02-design/architecture.md):

- `studio-context`: what the studio runs, what it calls, and where Batten is
- `studio-server-modules`: inside the studio server
- `batten-boundary`: who answers each backend need today, Batten or the studio's own code
- `identity-per-call`, `sign-in`, `secrets-flow`, `catalog-as-person`, `model-as-person`: identity and credentials
- `release-pipeline`, `deploy-pipeline`, `brand-pipeline`: how a release, a deploy and a brand are made

The studio's own design, in [DESIGN.md](../02-design/DESIGN.md):

- `app-expert-place`: where the App Expert's conversation is shown, and what moves it

How Batten is an app's backend, all in [batten-backend.md](../02-design/batten-backend.md):

- `batten-app-parts`: what an app hands Batten and what the operator adds
- `batten-request-path`: one operation call, step by step, including a hook
- `area-*-today` and `area-*-batten`: seven parts of the studio (definition, checks,
  publish, expert, connect, schedules, brand), as they run today and as they would run
  on Batten, with Batten's gaps marked

Regenerate and check (each drawing is checked for text in its box, crossings and contrast):

```sh
cd apps/studio
node --import tsx scripts/doc-diagrams.mjs ../../docs/helix/visuals/src ../../docs/helix/visuals
```

A visual's numbers or facts come from the artifact in its `source`. When that
artifact changes, change the source JSON in the same commit.
