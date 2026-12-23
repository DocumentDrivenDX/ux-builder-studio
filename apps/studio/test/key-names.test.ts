/* A key to another record is shown as that record's name wherever a value is
   shown: a chart's bars grouped by a project are named by the project, a
   list's client column says the client, and a key to a row the person can't
   see (or that is gone) still shows the key rather than nothing. A column of
   keys sorts by the names shown; the value itself stays the key, for
   filtering and actions. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, indexDefinition, memoryStore, readSnapshot } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { createRuntime, resolveValue, sortRows } from "../../../packages/app-runtime/src/runtime.ts";
import { chartOf } from "../../../packages/app-runtime/src/chart-data.ts";
import { describeScreen } from "../../../packages/app-runtime/src/agent.ts";

const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const mel = { id: "mel", name: "Mel", roles: ["member"], key: "mel" };

async function world() {
  let doc: any = starterDefinition({ id: "app.names", name: "Names" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "project", fields: [{ name: "name" }] }],
    ["addRecord", { id: "entry", fields: [{ name: "hours", type: "number" }] }],
    ["addRelationship", { id: "entry_project", from: "entry", to: "project", field: "project_id", required: false }],
    ["addAccess", { record: "project", roles: ["member"] }],
    ["addAccess", { record: "entry", roles: ["member"] }],
    ["putScreen", { id: "home", title: "Hours", pattern: "dashboard", regions: [
      { id: "by-project", kind: "chart", title: "Hours by project", chart: "bar", record: R("entry"), groupBy: { field: F("entry", "project_id") }, measure: { aggregate: "sum", field: F("entry", "hours") } },
      { id: "list", kind: "collection", record: R("entry"), columns: [{ field: F("entry", "project_id") }, { field: F("entry", "hours") }], empty: { title: "None" } },
    ] }],
    ["setNavigation", { navigation: [{ id: "home", label: "Hours", screen: "home", icon: "home" }] }],
    ["setSamples", { record: "project", rows: [{ id: "p1", name: "Outreach rollout" }, { id: "p2", name: "Analytics pilot" }] }],
    ["setSamples", { record: "entry", rows: [
      { id: "e1", hours: 4, project_id: "p1" }, { id: "e2", hours: 3, project_id: "p2" }, { id: "e3", hours: 2, project_id: "p1" }, { id: "e4", hours: 1, project_id: "gone" },
    ] }],
    ["setIdentities", { identities: [mel] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  const idx = indexDefinition(doc);
  const snap = await readSnapshot(idx, memoryStore(idx), mel as any, {});
  return { doc, rt: createRuntime(doc, idx, mel as any, { ...snap, revision: 0 } as any) };
}

test("a chart grouped by a key names its bars by the rows the key leads to", async () => {
  const { doc, rt } = await world();
  const region = doc.extensions["umf.ux"].screens[0].regions.find((r: any) => r.id === "by-project");
  const c = chartOf(rt, region, rt.base);
  assert.deepEqual(c.points.map((p: any) => [p.label, p.value]), [["Outreach rollout", 6], ["Analytics pilot", 3], ["gone", 1]]);
});

test("a key column shows the name, keeps the key as its value, and shows the key of a row that isn't there", async () => {
  const { rt } = await world();
  const ref = { field: F("entry", "project_id") };
  const e1 = rt.snapshot.records.entry.find((r: any) => r.$key === "e1");
  const e4 = rt.snapshot.records.entry.find((r: any) => r.$key === "e4");
  assert.deepEqual([resolveValue(rt, ref, e1, rt.base).text, resolveValue(rt, ref, e1, rt.base).raw], ["Outreach rollout", "p1"]);
  assert.equal(resolveValue(rt, ref, e4, rt.base).text, "gone");
  const s: any = describeScreen(rt, { screen: "home" });
  const list = s.regions.find((r: any) => r.id === "list");
  assert.ok(JSON.stringify(list).includes("Outreach rollout"), JSON.stringify(list).slice(0, 400));
});

test("a list sorted by a key column is in the order of the names it shows", async () => {
  const { rt } = await world();
  const sorted = sortRows(rt, rt.snapshot.records.entry as any[], rt.base, [{ vr: { field: F("entry", "project_id") }, dir: "ascending" }]);
  assert.deepEqual(sorted.map((r: any) => r.$key), ["e2", "e4", "e1", "e3"], "Analytics pilot, gone, Outreach rollout ×2");
});
