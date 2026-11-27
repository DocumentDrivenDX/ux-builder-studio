/* The week grid (umf.ux region kind week-grid), on a small app made here with
   the definition operations: typing into a cell runs the app's own actions
   with the cell's day, line and amount; a grid is checked before it renders. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, indexDefinition, memoryStore, readSnapshot, rule, runAction } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";
import { boundParams, createRuntime, placementVisible } from "../../../packages/app-runtime/src/runtime.ts";
import { parseAmount } from "../../../packages/app-runtime/src/format.ts";

const v = (n: string) => ({ var: n });
const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const val = (p: string, e: unknown) => ({ parameter: p, from: "value", value: rule(e) });
const ada = { id: "ada", name: "Ada", roles: ["member"], key: "ada" };

function gridApp() {
  let doc: any = starterDefinition({ id: "app.grid-test", name: "Hours" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "project", fields: [{ name: "name" }] }],
    ["addRecord", { id: "entry", fields: [{ name: "person_id" }, { name: "day", type: "date" }, { name: "hours", type: "hours" }, { name: "note", required: false }] }],
    ["addRelationship", { from: "entry", to: "project", field: "project_id" }],
    ["addDerived", { record: "entry", name: "project_name", type: "text", expression: { first: [{ map: [{ related: "entry_project_id" }, v("row.name")] }] } }],
    ["addAction", { id: "log-time", record: "entry", kind: "create", inputs: ["person_id", "day", "hours", "project_id", "note"], optional: ["note"], roles: ["member"] }],
    ["addAction", { id: "change-entry", record: "entry", kind: "update", inputs: ["hours"], roles: ["member"] }],
    ["addAction", { id: "remove-entry", record: "entry", kind: "delete", roles: ["member"] }],
    ["putScreen", { id: "week", title: "Week", pattern: "dashboard", regions: [{
      id: "grid", kind: "week-grid", record: R("entry"), date: F("entry", "day"), measure: { aggregate: "sum", field: F("entry", "hours"), format: "hours" },
      rowBy: [{ field: F("entry", "project_id"), label: "Project", options: { record: R("project"), label: F("project", "name") } }], label: { derived: "entry_project_name" },
      cell: {
        create: { action: "log-time", bind: [{ parameter: "person_id", from: "user" }, val("day", v("cell.day")), val("project_id", v("cell.project_id")), val("hours", v("cell.amount"))], when: rule({ "<=": [v("cell.day"), { today: [] }] }) },
        change: { action: "change-entry", bind: [{ parameter: "target", from: "row" }, val("hours", v("cell.amount"))] },
        remove: { action: "remove-entry", emphasis: "destructive", bind: [{ parameter: "target", from: "row" }], confirm: { title: "Remove this entry?", message: "You cleared the cell.", confirmLabel: "Remove" } },
      },
      empty: { title: "No time yet" },
    }] }],
    ["setNavigation", { navigation: [{ id: "week", label: "Week", screen: "week" }] }],
    ["setSamples", { record: "project", rows: [{ id: "p1", name: "Discovery" }] }],
    ["setSamples", { record: "entry", rows: [{ id: "e1", person_id: "ada", day: "2026-11-23", hours: 2, project_id: "p1", note: null }] }],
    ["setIdentities", { identities: [ada], clock: "2026-11-25T12:00:00Z" }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

test("hours as people type them", () => {
  assert.equal(parseAmount("1:30"), 1.5);
  assert.equal(parseAmount("1h30"), 1.5);
  assert.equal(parseAmount("2,25"), 2.25);
  assert.equal(parseAmount(""), 0);
  assert.equal(parseAmount("lots"), null);
});

test("a cell binds the app's own actions to its day, line and amount", async () => {
  const doc = gridApp();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const now = doc.extensions["umf.app"].samples.clock;
  const rt = createRuntime(doc, idx, ada as any, (await readSnapshot(idx, store, ada, { now })) as any);
  const grid = doc.extensions["umf.ux"].screens.find((x: any) => x.id === "week").regions[0];
  const at = (cell: Record<string, unknown>, row: any = null) => ({ ...rt.base, row, week: { start: "2026-11-23", end: "2026-11-29" }, cell });
  assert.equal(placementVisible(rt, grid.cell.create, at({ project_id: "p1", day: "2026-11-27", amount: 1 })), false, "a cell after today is read-only (the region's own rule)");
  const empty = at({ project_id: "p1", day: "2026-11-24", amount: 2.5 });
  assert.equal(placementVisible(rt, grid.cell.create, empty), true);
  const { params } = boundParams(rt, grid.cell.create, { scope: empty });
  assert.deepEqual({ ...params }, { person_id: "ada", day: "2026-11-24", project_id: "p1", hours: 2.5 });
  assert.equal((await runAction(idx, store, ada, "log-time", params, { now })).ok, true);
  const entry = (await readSnapshot(idx, store, ada, { now })).records.entry.find((e: any) => e.id === "e1");
  const changed = boundParams(rt, grid.cell.change, { scope: at({ project_id: "p1", day: "2026-11-23", amount: 3 }, entry), row: entry }).params;
  assert.deepEqual({ ...changed }, { target: "e1", hours: 3 });
});

test("a week grid is checked before it renders: a day field, a number to add up, placements that fit their cell", async () => {
  const broken = gridApp();
  const grid = broken.extensions["umf.ux"].screens.find((x: any) => x.id === "week").regions[0];
  grid.date = F("entry", "note");
  grid.measure.field = F("entry", "note");
  grid.cell.change = { ...grid.cell.change, action: "log-time" };
  grid.cell.create.when = rule({ "==": [v("cel.day"), 1] });
  const codes = (await validateDefinition(broken)).errors.map((e: any) => e.code);
  for (const c of ["UX_GRID_TYPE", "UX_GRID_MEASURE", "UX_GRID_CELL", "EXPR_INVALID"]) assert.ok(codes.includes(c), `${c} in ${codes.join(", ")}`);
});
