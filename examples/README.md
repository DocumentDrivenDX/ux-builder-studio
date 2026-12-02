# Apps made with the studio

Each app here is a UMF document: an export of exactly what UX Builder Studio
stores. They contain no code. An app's rules, screens, connections and checks
are all in its document. The studio is where an app lives and changes; these
files are copies, for version control and for building the app in another
studio.

| App | What |
|---|---|
| `apps/timesheets.umf.json` | Timesheets, the Everhour replacement: weekly time on a grid, approval project by project, rates, budgets, month close, billing, with 7 checks |

```sh
# Refresh a copy from a studio
npm run app:export --workspace @ux-builder/studio -- --studio <url> --id app.timesheets --to ../../examples/apps/timesheets.umf.json
# Build it in a studio, as yourself, and run its checks there
npm run app:build --workspace @ux-builder/studio -- --from ../../examples/apps/timesheets.umf.json --studio <url> --replace
```

See `docs/apps-as-configuration.md`.
