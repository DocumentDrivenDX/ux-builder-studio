/* The studio is a layer on top of ux-builder and the app packages, not mixed into them:

     apps/studio                          the App Expert, the builder's screens, accounts, releases
     packages/app-audit                   opens an app's screens and audits them
     packages/app-runtime                 renders an app definition
     packages/app-definition              the definition: vocabularies, checks, operations, engine
     @ux-builder/ui, tokens, visuals      the design system

   Each layer imports only those below it, and only what they publish. So an app can be
   checked, run and audited without the studio (packages/app-audit), and the lower
   layers can move to another repository without changing. */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..", "..", "..");
const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap((f) => {
  const p = join(dir, f);
  if (f === "node_modules" || f === "generated") return [];
  return statSync(join(root, p)).isDirectory() ? files(p) : /\.(tsx?|mjs|jsx?)$/.test(f) ? [p] : [];
});
/* Every module a file imports: static, side-effect, re-exported and dynamic. A relative one as its path from the root. */
const importsOf = (file: string) => [...readFileSync(join(root, file), "utf8").matchAll(/(?:^\s*(?:import|export)\s[^;]*?\bfrom\s*|^\s*import\s*|\bimport\s*\(\s*)["']([^"']+)["']/gm)]
  .map((m) => (m[1].startsWith(".") ? relative(root, resolve(root, dirname(file), m[1])) : m[1]));
const breaking = (dirs: string[], allowed: (spec: string, file: string) => boolean) =>
  dirs.flatMap(files).flatMap((f) => importsOf(f).filter((s) => !allowed(s, f)).map((s) => `${f} imports ${s}`));
const within = (spec: string, dir: string) => spec.startsWith(`${dir}/`);
const pkg = (spec: string, ...names: string[]) => names.some((n) => spec === n || spec.startsWith(`${n}/`));

test("the scan sees the imports it is meant to", () => {
  assert.ok(importsOf("apps/studio/server/ux-builder.ts").includes("vendor/ux-builder/tools/contrast.mjs"));
  assert.ok(importsOf("packages/app-runtime/src/regions/GraphRegion.tsx").includes("@ux-builder/visuals/react"), "a dynamic import");
});

test("the app definition imports nothing but itself", () => {
  assert.deepEqual(breaking(["packages/app-definition/src"], (s) => s.startsWith("node:") || within(s, "packages/app-definition")), []);
});

test("the app runtime imports only the definition, the design system and React", () => {
  assert.deepEqual(breaking(["packages/app-runtime/src", "packages/app-runtime/standalone"], (s) =>
    within(s, "packages/app-runtime") || pkg(s, "react", "react-dom", "@ux-builder/app-definition", "@ux-builder/ui", "@ux-builder/tokens", "@ux-builder/visuals")), []);
});

test("the app audit imports only the layers below the studio, and ux-builder's audit", () => {
  assert.deepEqual(breaking(["packages/app-audit/src"], (s) =>
    s.startsWith("node:") || within(s, "packages/app-audit") || pkg(s, "playwright", "@ux-builder/app-definition", "@ux-builder/app-runtime", "@ux-builder/audit", "@ux-builder/ui")), []);
});

test("the studio uses the layers below it by package, and ux-builder's unpublished parts only through server/ux-builder.ts", () => {
  assert.deepEqual(breaking(["apps/studio/src", "apps/studio/server"], (s, f) =>
    (!within(s, "vendor") || f === "apps/studio/server/ux-builder.ts" || within(s, "vendor/batten")) && !within(s, "packages")), []);
});
