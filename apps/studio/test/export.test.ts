/* A collection's export: an Export button by the list's heading opens a
   dialog to choose CSV or JSON and the fields (the columns, then any the
   region adds), and downloads the rows the list shows then, every page, as
   searched. Numbers stay numbers, dates are ISO dates, keys, choices and
   statuses are the words shown; a CSV starts with a byte-order mark and a text
   cell that would start a formula is kept as text. Only the roles named see
   the button. The checks refuse an export on a region that isn't a
   collection and a format that isn't one; an agent reads what it offers. */
import "../../../vendor/ux-builder/packages/ui/test/dom.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h, act } from "react";
import { createRoot } from "react-dom/client";
import { apply, indexDefinition, memoryStore, readSnapshot, runAction } from "@ux-builder/app-definition";
import { validateDefinition } from "../server/umf.ts";
import { starterDefinition } from "../server/apps.ts";
import { createRuntime, rowsOf } from "../../../packages/app-runtime/src/runtime.ts";
import { describeScreen } from "../../../packages/app-runtime/src/agent.ts";
import { csvCell, exportFields, exportFile } from "../../../packages/app-runtime/src/export-data.ts";
import { AppView } from "../../../packages/app-runtime/src/index.ts";

process.env.STUDIO_PG_MEMORY = "1";
const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const mel = { id: "mel", name: "Mel", roles: ["member"], key: "mel" };

function prospects(exportProp: unknown = { fields: [{ field: F("prospect", "note") }] }) {
  let doc: any = starterDefinition({ id: "app.prospects", name: "Prospects" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "company", fields: [{ name: "name" }] }],
    ["addRecord", { id: "prospect", fields: [
      { name: "name" }, { name: "stage", type: "choice", allowedValues: ["new_lead", "contacted"] },
      { name: "score", type: "number" }, { name: "met", type: "date", required: false }, { name: "note", required: false },
    ] }],
    ["addRelationship", { id: "prospect_company", from: "prospect", to: "company", field: "company_id" }],
    ["addAccess", { record: "company", roles: ["member"] }],
    ["addAccess", { record: "prospect", roles: ["member"] }],
    ["putScreen", { id: "list", title: "Prospects", pattern: "collection", regions: [
      { id: "all", kind: "collection", record: R("prospect"),
        columns: [{ field: F("prospect", "name") }, { field: F("prospect", "company_id"), label: "Company" }, { field: F("prospect", "stage") }, { field: F("prospect", "score") }, { field: F("prospect", "met") }],
        search: [F("prospect", "name")], export: exportProp, empty: { title: "No prospects yet" } },
    ] }],
    ["setNavigation", { navigation: [{ id: "list", label: "Prospects", screen: "list", icon: "home" }] }],
    ["setSamples", { record: "company", rows: [{ id: "c1", name: "Northwell Health" }, { id: "c2", name: "Acme, Inc." }] }],
    ["setSamples", { record: "prospect", rows: [
      { id: "p1", name: "Maria Lopez", stage: "new_lead", score: 82.5, met: "2026-11-03", company_id: "c1", note: "=HYPERLINK(\"x\")" },
      { id: "p2", name: "Jon Bell", stage: "contacted", score: 40, company_id: "c2", note: "Said \"call in Q1\"" },
      { id: "p3", name: "Zoë Adams", stage: "contacted", score: -3, met: "2026-12-01", company_id: "c1" },
    ] }],
    ["setIdentities", { identities: [mel], clock: "2026-12-09T12:00:00Z" }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

async function world(doc: any) {
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const now = doc.extensions["umf.app"].samples.clock;
  const client: any = {
    identity: mel,
    snapshot: async () => ({ ...(await readSnapshot(idx, store, mel as any, { now })), revision: 0 }),
    run: async (action: string, params: any) => runAction(idx, store, mel as any, action, params, { now }),
    subscribe: () => () => {},
  };
  return { client, rt: createRuntime(doc, idx, mel as any, await client.snapshot()) };
}
const region = (doc: any) => doc.extensions["umf.ux"].screens.find((s: any) => s.id === "list").regions[0];

test("a CSV holds the columns and the added field, with numbers as numbers, ISO dates and the names people read", async () => {
  const doc = prospects();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const { rt } = await world(doc);
  const fields = exportFields(rt, region(doc));
  assert.deepEqual(fields.map((f) => f.label), ["Name", "Company", "Stage", "Score", "Met", "Note"]);
  const rows = rowsOf(rt, "prospect");
  const csv = exportFile(rt, rows, rt.base, { format: "csv", fields, title: "Prospects" });
  assert.equal(csv.name, "prospects-2026-12-09.csv");
  assert.ok(csv.body.startsWith("\uFEFF"), "a byte-order mark, so a spreadsheet reads Zoë right");
  const lines = csv.body.slice(1).split("\r\n");
  assert.deepEqual(lines.slice(0, 4), [
    "Name,Company,Stage,Score,Met,Note",
    `Maria Lopez,Northwell Health,New lead,82.5,2026-11-03,"'=HYPERLINK(""x"")"`,
    `Jon Bell,"Acme, Inc.",Contacted,40,,"Said ""call in Q1"""`,
    "Zoë Adams,Northwell Health,Contacted,-3,2026-12-01,",
  ]);
  assert.equal(csvCell("-1+2"), "'-1+2", "text that would start a formula is kept as text");
  assert.equal(csvCell(-3), "-3", "a negative number is a number");
});

test("a JSON file holds one object per row, keyed by field name, with the same values", async () => {
  const doc = prospects();
  const { rt } = await world(doc);
  const fields = exportFields(rt, region(doc)).filter((f) => ["name", "company_id", "score", "met"].includes(f.key));
  const file = exportFile(rt, rowsOf(rt, "prospect").slice(0, 2), rt.base, { format: "json", fields, title: "Prospects" });
  assert.equal(file.name, "prospects-2026-12-09.json");
  assert.deepEqual(JSON.parse(file.body), [
    { name: "Maria Lopez", company_id: "Northwell Health", score: 82.5, met: "2026-11-03" },
    { name: "Jon Bell", company_id: "Acme, Inc.", score: 40, met: null },
  ]);
});

test("export is checked: only a collection has one, formats are csv or json, its fields are the record's", async () => {
  const codes = async (doc: any): Promise<string[]> => (await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.message}`);
  const odd = await codes(prospects({ formats: ["xlsx"] }));
  assert.ok(odd.some((m) => /formats.*xlsx|"csv", "json"/.test(m)), odd.join("\n"));
  const missing = await codes(prospects({ fields: [{ field: F("prospect", "nope") }] }));
  assert.ok(missing.some((m) => /nope/.test(m)), missing.join("\n"));
  let doc = prospects();
  doc = apply(doc, "putScreen", { id: "dash", title: "Dash", pattern: "dashboard", regions: [
    { id: "chart", kind: "chart", chart: "bar", record: R("prospect"), groupBy: { field: F("prospect", "stage") }, measure: { aggregate: "count" }, export: {} },
  ] });
  const chart = await codes(doc);
  assert.ok(chart.some((m) => /UX_REGION_PROPERTY .*Only a collection exports/.test(m)), chart.join("\n"));
});

test("an agent reads what the export offers, and only the roles named see it", async () => {
  const { rt } = await world(prospects());
  const list = (rt2: any) => (describeScreen(rt2, { screen: "list" }) as any).regions.find((r: any) => r.id === "all");
  assert.deepEqual(list(rt).export, { label: "Export", formats: ["csv", "json"], fields: ["Name", "Company", "Stage", "Score", "Met", "Note"] });
  let doc = prospects({ roles: ["admin"], formats: ["csv"] });
  doc = apply(doc, "addRole", { id: "admin", title: "Admin" });
  const { rt: rt2 } = await world(doc);
  assert.equal(list(rt2).export, undefined, "Mel is a member, not an admin");
});

const flush = async (el: HTMLElement, until: () => unknown, what: string) => {
  for (let i = 0; i < 100 && !until(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  assert.ok(until(), `${what}: ${el.textContent?.slice(0, 400)}`);
};

test("in the app: Export opens the dialog, and the file holds the rows the search left and the fields ticked", async () => {
  const W = (globalThis as any).window;
  const made: Blob[] = [];
  const clicked: string[] = [];
  const realCreate = URL.createObjectURL, realRevoke = URL.revokeObjectURL;
  URL.createObjectURL = ((b: Blob) => { made.push(b); return `blob:test/${made.length}`; }) as any;
  URL.revokeObjectURL = (() => {}) as any;
  const realClick = W.HTMLAnchorElement.prototype.click;
  W.HTMLAnchorElement.prototype.click = function (this: any) { clicked.push(this.download); };
  try {
    const doc = prospects();
    const { client } = await world(doc);
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el as any);
    await act(async () => { root.render(h(AppView, { definition: doc, client, location: { screen: "list" } })); });
    const button = (name: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === name) as any;
    await flush(el, () => button("Export"), "the Export button");
    const press = async (b: any) => { await act(async () => { b.dispatchEvent(new W.MouseEvent("click", { bubbles: true })); }); };

    const search = el.querySelector("input[type=search], .piq-filter-bar input") as any;
    await act(async () => {
      Object.getOwnPropertyDescriptor(W.HTMLInputElement.prototype, "value")!.set!.call(search, "zo");
      search.dispatchEvent(new W.Event("input", { bubbles: true }));
    });
    await flush(el, () => el.querySelectorAll(".piq-table tbody tr").length === 1, "the search leaves Zoë");
    await press(button("Export"));
    await flush(el, () => /The 1 row the list shows now/.test(el.textContent ?? ""), "the dialog says which rows go");
    const boxes = [...el.querySelectorAll(".piq-export__fields input[type=checkbox]")] as any[];
    assert.equal(boxes.length, 6);
    assert.ok(boxes.every((b) => b.checked), "every field starts ticked");
    const note = boxes.find((b) => b.closest("label")?.textContent?.includes("Note") || el.querySelector(`label[for="${b.id}"]`)?.textContent?.includes("Note"));
    await act(async () => { note.click(); });
    await press(button("Export 1 row"));
    await flush(el, () => made.length === 1, "the file is made");
    assert.deepEqual(clicked, ["prospects-2026-12-09.csv"]);
    const body = await made[0].text();
    assert.deepEqual(body.replace(/^\uFEFF/, "").trim().split("\r\n"), ["Name,Company,Stage,Score,Met", "Zoë Adams,Northwell Health,Contacted,-3,2026-12-01"]);
    await flush(el, () => /Your export is ready/.test(el.textContent ?? ""), "the link stays, announced");
    await act(async () => { root.unmount(); });
  } finally {
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
    W.HTMLAnchorElement.prototype.click = realClick;
  }
});
