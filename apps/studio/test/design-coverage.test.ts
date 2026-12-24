/* The design system's coverage (packages/app-runtime/design-coverage.json): every
   part of ux-builder's design system, and what an app gets of it through umf.ux,
   kept true to the catalogue, the runtime, the studio and the vocabulary. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-ignore plain JS
import { coverage, notOffered, page, PAGE, problems } from "../../../packages/app-runtime/scripts/design-coverage.mjs";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const edited = (change: (entries: any[]) => void) => { const map = structuredClone(coverage()); change(map.entries); return problems(map); };
const named = (entries: any[], name: string) => entries.find((e) => e.name === name);

test("the map covers every part of the design system, true to what the runtime and the studio use", () => {
  assert.deepEqual(problems(), []);
});

test("the page is the one the map makes", () => {
  assert.equal(readFileSync(repo + PAGE, "utf8"), page(), "run node packages/app-runtime/scripts/design-coverage.mjs --write");
});

test("a part new to the design system, or one the runtime starts or stops using, fails until the map says what apps get", () => {
  assert.match(edited((es) => es.splice(es.findIndex((e) => e.name === "Board"), 1)).join("\n"), /Board: new in the design system's catalogue/);
  assert.match(edited((es) => { Object.assign(named(es, "Tabs"), { status: "not-offered", instead: "-" }); }).join("\n"), /Tabs: the runtime imports it, but the map says not-offered/);
  assert.match(edited((es) => { Object.assign(named(es, "Timeline"), { status: "offered", umf: ["region.kind=history"] }); }).join("\n"), /Timeline: the map says the runtime uses it/);
  assert.match(edited((es) => { named(es, "Pagination").via = "StatTile"; }).join("\n"), /Pagination: not found in StatTile's source/);
});

test("every umf.ux construct named exists, and every region kind, control and frame is backed by a part", () => {
  assert.match(edited((es) => { named(es, "Tabs").umf.push("screen.strip"); }).join("\n"), /umf.ux has no screen.strip/);
  assert.match(edited((es) => { named(es, "Notice").umf = ["region.kind=banner"]; }).join("\n"), /no value banner[\s\S]*region.kind=notice: no design-system part/);
});

test("the App Expert is told what apps can't have yet, and what to build meanwhile", () => {
  const missing = notOffered();
  const pivot = missing.find((m: any) => m.name === "PivotTable");
  assert.ok(pivot?.next && pivot.instead);
  assert.ok(!missing.some((m: any) => ["Board", "Wizard", "WorkQueue", "ExportDialog"].includes(m.name)), "offered now");
  assert.ok(!missing.some((m: any) => m.name === "Tabs"));
});
