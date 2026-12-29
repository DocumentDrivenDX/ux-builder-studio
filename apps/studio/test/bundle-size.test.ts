/* The page an app's Batten bundle carries (packages/app-runtime/scripts/bundle-page.mjs): only what the app
   uses, so the bundle stays well under Batten's 4 MiB as the design system grows. The
   studio's own records are such a bundle: over the limit, the studio doesn't start. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-ignore plain JS
import { packBundle, BUNDLE_LIMIT } from "../../../scripts/batten-bundle.mjs";
// @ts-ignore plain JS
import { bundlePage } from "@ux-builder/app-runtime/bundle-page";
// @ts-ignore plain JS
import { companionCapabilities, studioRecords } from "../deploy/studio-records.mjs";

const dir = mkdtempSync(join(tmpdir(), "bundle-size-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const pageOf = (doc: object) => { bundlePage("src/local-postgres.tsx", dir, doc); return readFileSync(join(dir, "local-postgres.js"), "utf8"); };
const withUx = (ux: object) => ({ id: "t", extensions: { "umf.ux": { screens: [], ...ux } } });

test("the studio's records leave at least half of Batten's limit free", () => {
  const doc = studioRecords();
  const { bytes } = packBundle(doc, join(dir, "records.bab"), { capabilities: companionCapabilities(doc) as any, studioRecords: true });
  assert.ok(bytes < BUNDLE_LIMIT / 2, `${bytes} bytes of ${BUNDLE_LIMIT}: see what grew in bundle-page.mjs`);
});

test("a page carries the diagram engine only for a graph, and only the library icons its app names", () => {
  const plain = pageOf(withUx({}));
  const graph = pageOf(withUx({ screens: [{ id: "s", regions: [{ id: "g", kind: "graph" }] }] }));
  const icon = pageOf(withUx({ shell: { navigation: [{ id: "n", icon: "syn-60-031" }] } }));
  assert.ok(graph.length > plain.length + 1_000_000, "the diagram engine is there for a graph, and not otherwise");
  assert.ok(graph.length < BUNDLE_LIMIT, "and still fits");
  const icons = (page: string) => new Set(page.match(/syn-\d{2}-\d{3}/g) ?? []);
  assert.deepEqual([...icons(plain)], []);
  assert.deepEqual([...icons(icon)], ["syn-60-031"]);
});
