# Visuals

Diagrams and charts the specs embed, drawn from `umf.visual` documents by
`@ux-builder/visuals` in the studio's own theme.

- `src/*.json` are the sources: one `umf.visual` document each, written by hand
  from the artifact named in its `source`. Edit these, not the SVGs.
- `*.svg` and `*.md` are generated: the picture and its text version.
- `time-tracker-*` are generated from the Time tracker example app's recorded
  build, exactly as the studio's Diagrams section shows them. They have no source here.

Regenerate and check (each drawing is checked for text in its box, crossings and contrast):

```sh
cd apps/studio
node --import tsx scripts/doc-diagrams.mjs ../../docs/helix/visuals/src ../../docs/helix/visuals
```

A visual's numbers or facts come from the artifact in its `source`. When that
artifact changes, change the source JSON in the same commit.
