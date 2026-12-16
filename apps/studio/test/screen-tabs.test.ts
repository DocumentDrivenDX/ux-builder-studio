/* A screen's tab strip: the sections of a screen in tabs instead of one long
   scroll. Its regions name their tab; the checks refuse a tab with nothing in
   it, a tab declared twice and a region naming a tab the screen doesn't have;
   and the screen report says which tab each region is in. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, indexDefinition, memoryStore, readSnapshot, rule } from "@ux-builder/app-definition";
// @ts-ignore fixture is plain JS
import { demoDefinition } from "../../../packages/app-definition/test/fixtures/demo.mjs";
import { validateDefinition } from "../server/umf.ts";
import { createRuntime } from "../../../packages/app-runtime/src/runtime.ts";
import { describeScreen } from "../../../packages/app-runtime/src/agent.ts";

function tabbed(change: (screen: any) => void = () => {}) {
  const doc = demoDefinition();
  const screen: any = structuredClone(doc.extensions["umf.ux"].screens.find((s: any) => s.id === "project"));
  screen.tabs = [{ id: "details", title: "Details" }, { id: "time", title: "Time" }];
  screen.regions = [
    { id: "summary", kind: "stats", tiles: [{ label: "Hours logged", value: rule({ var: "record.hours_logged" }), format: "hours" }] },
    { ...screen.regions[0], tab: "details" },
    { ...screen.regions[1], tab: "time" },
  ];
  change(screen);
  return apply(doc, "putScreen", screen);
}

const codes = async (doc: any) => (await validateDefinition(doc)).errors.map((e: any) => e.code);

test("a screen with tabs is a valid app, and each region says which tab it is in", async () => {
  const doc = tabbed();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const who = { id: "priya", name: "Priya Shah", roles: ["employee"], key: "u1" };
  const now = doc.extensions["umf.app"].samples.clock;
  const rt = createRuntime(doc, idx, who as any, { ...(await readSnapshot(idx, store, who, { now })), revision: 0 } as any);
  const s: any = describeScreen(rt, { screen: "project", param: "p1" });
  assert.deepEqual(s.regions.map((r: any) => [r.id, r.tab ?? null]), [["summary", null], ["facts", "Details"], ["time", "Time"]]);
});

test("a tab with nothing in it, a tab declared twice, and a region naming a tab the screen doesn't have are refused", async () => {
  assert.ok((await codes(tabbed((s) => { s.tabs.push({ id: "people", title: "People" }); }))).includes("UX_TAB_EMPTY"));
  assert.ok((await codes(tabbed((s) => { s.tabs.push({ id: "time", title: "Time again" }); }))).includes("UX_TAB_DUPLICATE"));
  assert.ok((await codes(tabbed((s) => { s.regions[2].tab = "hours"; }))).includes("UX_REF"));
});

test("a strip has 2 to 8 tabs, each only an id and a title", async () => {
  assert.ok((await codes(tabbed((s) => { s.tabs = [{ id: "only", title: "Only" }]; s.regions.forEach((r: any) => { if (r.tab) r.tab = "only"; }); }))).length);
  assert.ok((await codes(tabbed((s) => { s.tabs[0].icon = "home"; }))).length);
});
