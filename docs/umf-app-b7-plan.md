# B7 plan: the studio uses UMF's TypeScript interface for preview and authoring

**Status:** plan only, 1 Jan 2027. Nothing is built, because no published UMF carries the interface. It needs a UMF release (section 1) and the owner's word on one.
**Part of:** SD-038, track B, step B7. Owner decisions that bind this plan: preview runs only in the browser; the studio stays on its vendored Batten; no all-rows engine anywhere; publishing is a bundle plus a request admitted outside the app.

## 1. Can the studio get UMF's WebAssembly package today? No.

| Question | Answer (checked 1 Jan 2027) |
| --- | --- |
| Newest published UMF | 0.10.24 (release `umf-v0.10.24`, 23 Dec 2026); npm `@documentdrivendx/umf-core` latest is 0.10.24. The studio pins 0.10.11 (`apps/studio/deploy/umf.json`). |
| Does 0.10.24 have `createAppEngine`? | No. The npm tarball has no `createAppEngine`. PR 463 (the interface) merged 1 Jan 2027 04:02Z; the B-track PRs (465 to 469) merged 07:23 to 09:07Z the same day. All after 0.10.24. |
| Is there a published WebAssembly package? | No. `bindings/core/wasm/package.json` is `@umf/core-rust-wasm`, `"private": true`, version 0.10.25, and `pkg/*.wasm` is produced by a `wasm-bindgen` build. The 0.10.24 release assets are native SDK tarballs, wheels and binaries; none is the browser package. No `@documentdrivendx/umf-*wasm*` or `umf-app` exists on npm. |
| 0.10.25 | Prepared (PR 454 merged) but the release attempt failed, so it is not published. It would also predate the B-track PRs unless they are in its commit. |

So B7 needs **a UMF release that (a) contains PRs 463 and 465 to 469 and (b) publishes the WebAssembly package as a public npm package** (or as a checksummed release asset the setup script can fetch, the way it fetches the SDK today). I have not published, tagged or vendored a private build.

**Asked of the owner:** approve a UMF 0.10.25 (or 0.10.26) release made from `main` that includes those PRs and publishes the browser package. Name the package and where it lives (npm or release asset), and whether it should carry the native addon's Node build too (the studio server would then use `createAppEngine(options)` for checks; see 3).

## 2. What the studio calls, and where

One small module in the studio, `packages/app-definition/src/umf-app.mjs` (or the studio's `apps/studio/src/rooms/app/`), loads the WebAssembly module once in the browser and returns `createAppEngine(module, options)`. Nothing else in the studio imports UMF's package. Everything below calls that one engine object. In the browser only; the server never previews (owner decision).

| Member | Call | Used by | Replaces |
| --- | --- | --- | --- |
| Validate a draft | `app.validate` | the app room, after every typed operation; the Ready panel | `checkExpression` and the profile checks for the members UMF knows |
| Derived values as a person sees them | `app.derive`, `app.evaluate` | try-expression (`apps/studio/src/rooms/app/try-expression.ts`), the screens' sample data | the studio's `evaluate` in `packages/app-definition/src/expr.mjs` for `umf.app` 0.2.0 members |
| Preview a screen or an action | `app.preview` (reads), `app.preview` for writes (B5) | the preview pane and the "what would this do" step | the studio's own action dry run |
| Bind and interpret an action | `app.bind`, `app.interpret` | the preview for writes; the handler-action boundary | none (new) |
| Lowering report | `app.lower` | the Ready panel: which actions and rules a release can carry, with the refusal codes of `docs/umf-app-change-report.md` | hand-read tables in that report |
| Samples and checks | `app.samples`, `app.checks` (B4) | the checks panel | `runChecks` in `checks.mjs` for asserts; the 28 action steps still need handler answers (D2/D3 of SD-038) |

Data for a preview is the draft's **sample** rows only. No call reads every row of a live table (no all-rows engine).

## 3. What stays where it is

- Batten (vendored) still runs the live app's records and actions. The studio never moves that onto UMF's engine.
- `umf.ux` rules (186 in Timesheets) stay on the studio's evaluator until they move to `expr/2` with the migration.
- The studio's own engine stays for anything `umf.app` 0.1.0 until the document migrates to 0.2.0; B7 switches per member when the definition's vocabulary version is 0.2.0. Both engines disagreeing on a sample is a test failure, not a fallback.
- Publish: the studio exports a bundle (`app.lower` output plus the definition) and files a request that is admitted outside the app. B7 changes only what is in the bundle, not who admits it.

## 4. Build steps once a release exists

1. Bump `apps/studio/deploy/umf.json` and add the browser package to `apps/studio` (dependency, Vite config for the `.wasm`, and a size check: the module loads lazily on first preview).
2. Add the engine module and a test that runs `fixtures`-style cases of Timesheets (`examples/apps/timesheets.umf.json`) through it and compares with `docs/umf-app-change-report.md`.
3. Route try-expression, validation and the checks panel through it, behind the vocabulary version.
4. Show the lowering report in the Ready panel.
5. Update `npm run check`, and add the browser package to the e2e walkthrough's preview step.

## 5. Open questions

- Package name and distribution (npm or release asset), and the `.wasm` size for first load.
- Whether UMF 0.10.25's `vocabularies/umf.app.0.2.0` ships in the same release (the studio's vendored vocabulary is 0.1.0).
- The two rulings already asked in the change report (section 10): D-1 and the text-to-date comparison. B7 needs both before it can show a person a "visible to nobody" record.
