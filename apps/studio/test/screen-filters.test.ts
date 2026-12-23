/* A screen's filters: a dashboard of hours with a client and a period chosen
   once under its heading. While one is set, every region on the screen is
   drawn from the rows it keeps (the tile's sum over rows("entry"), the chart,
   the list), records it names no field of are left whole, and a screen of one
   row keeps its row. Periods are worked out from the app's clock (weeks start
   on Monday). The checks refuse a dates filter on a text field, two fields of
   one record and a period that isn't one; an agent reads the screen as drawn,
   with what each filter shows and can be set to. */
import "../../../vendor/ux-builder/packages/ui/test/dom.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h, act } from "react";
import { createRoot } from "react-dom/client";
import { apply, indexDefinition, memoryStore, readSnapshot, rule, runAction } from "@ux-builder/app-definition";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateDefinition } from "../server/umf.ts";
import { createRuntime, rowsOf } from "../../../packages/app-runtime/src/runtime.ts";
import { describeScreen } from "../../../packages/app-runtime/src/agent.ts";
import { filteredRuntime, initialFilters, periodRange, type FilterValues } from "../../../packages/app-runtime/src/screen-filters.ts";
import { AppView } from "../../../packages/app-runtime/src/index.ts";

// The studio's own apps (for the operations test) live in a folder of their own, in memory.
process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-screen-filters-"));
const { applyOperations, createAppRecord, starterDefinition } = await import("../server/apps.ts");

const v = (n: string) => ({ var: n });
const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const mel = { id: "mel", name: "Mel", roles: ["member"], key: "mel" };

function hoursOps(filters?: unknown): Array<[string, any]> {
  return [
    ["addRecord", { id: "client", fields: [{ name: "name" }] }],
    ["addRecord", { id: "project", fields: [{ name: "name" }] }],
    ["addRelationship", { id: "project_client", from: "project", to: "client", field: "client_id" }],
    ["addRecord", { id: "entry", fields: [{ name: "day", type: "date" }, { name: "hours", type: "number" }, { name: "note", required: false }] }],
    ["addRelationship", { id: "entry_client", from: "entry", to: "client", field: "client_id" }],
    ["addRelationship", { id: "entry_project", from: "entry", to: "project", field: "project_id" }],
    ["addAccess", { record: "client", roles: ["member"] }],
    ["addAccess", { record: "project", roles: ["member"] }],
    ["addAccess", { record: "entry", roles: ["member"] }],
    ["putScreen", { id: "dash", title: "Hours", pattern: "dashboard",
      filters: filters ?? [
        { id: "client", label: "Client", fields: [F("entry", "client_id"), F("project", "client_id")] },
        { id: "period", label: "Dates", dates: true, default: "this-month", fields: [F("entry", "day")] },
      ],
      regions: [
        { id: "numbers", kind: "stats", tiles: [{ label: "Hours", value: rule({ sum: [{ rows: ["entry"] }, "hours"] }), format: "hours" }, { label: "Projects", value: rule({ count: [{ rows: ["project"] }] }), format: "number" }] },
        { id: "list", kind: "collection", record: R("entry"), columns: [{ field: F("entry", "day") }, { field: F("entry", "hours") }], rowLink: { screen: "entry", param: rule(v("row.id")) }, empty: { title: "No time in this period" } },
      ] }],
    ["putScreen", { id: "entry", title: "Entry", pattern: "record", param: { id: "entry", record: R("entry") },
      filters: [{ id: "period", label: "Dates", dates: true, default: "this-week", fields: [F("entry", "day")] }],
      regions: [{ id: "facts", kind: "record", fields: [{ field: F("entry", "hours") }] }] }],
    ["setNavigation", { navigation: [{ id: "dash", label: "Hours", screen: "dash", icon: "home" }] }],
    ["setSamples", { record: "client", rows: [{ id: "c1", name: "Acme" }, { id: "c2", name: "Globex" }] }],
    ["setSamples", { record: "project", rows: [{ id: "p1", name: "Rollout", client_id: "c1" }, { id: "p2", name: "Audit", client_id: "c2" }, { id: "p3", name: "Support", client_id: "c1" }] }],
    ["setSamples", { record: "entry", rows: [
      { id: "e1", day: "2026-12-07", hours: 4, client_id: "c1", project_id: "p1" },
      { id: "e2", day: "2026-12-08", hours: 3, client_id: "c2", project_id: "p2" },
      { id: "e3", day: "2026-12-09", hours: 2, client_id: "c1", project_id: "p3" },
      { id: "e4", day: "2026-11-20", hours: 8, client_id: "c1", project_id: "p1" },
    ] }],
    ["setIdentities", { identities: [mel], clock: "2026-12-09T12:00:00Z" }],
  ];
}
function hours(filters?: unknown) {
  let doc: any = starterDefinition({ id: "app.hours", name: "Hours" });
  for (const [op, args] of hoursOps(filters)) doc = apply(doc, op, args);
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
  return { client, rt: async () => createRuntime(doc, idx, mel as any, await client.snapshot()) };
}
const screen = (doc: any, id: string) => doc.extensions["umf.ux"].screens.find((s: any) => s.id === id);

test("periods are worked out from the app's clock: weeks start on Monday, months and quarters are whole", () => {
  const now = new Date("2026-12-09T12:00:00Z"); // a Wednesday
  assert.deepEqual(periodRange("this-week", now), { from: "2026-12-07", to: "2026-12-13" });
  assert.deepEqual(periodRange("last-week", now), { from: "2026-11-30", to: "2026-12-06" });
  assert.deepEqual(periodRange("this-month", now), { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(periodRange("last-month", now), { from: "2026-11-01", to: "2026-11-30" });
  assert.deepEqual(periodRange("last-quarter", now), { from: "2026-07-01", to: "2026-09-30" });
  assert.deepEqual(periodRange("last-30-days", now), { from: "2026-11-10", to: "2026-12-09" });
  assert.equal(periodRange("all", now), null);
});

test("filters are a valid part of a screen, and narrow every record they name a field of, and only those", async () => {
  const doc = hours();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const rt = await (await world(doc)).rt();
  const values: FilterValues = initialFilters(rt, screen(doc, "dash"));
  assert.deepEqual({ ...values }, { client: { value: null }, period: { period: "this-month", from: "2026-12-01", to: "2026-12-31" } });
  const month = filteredRuntime(rt, screen(doc, "dash"), values);
  assert.deepEqual(rowsOf(month, "entry").map((r) => r.$key), ["e1", "e2", "e3"], "November's entry is outside this month");
  assert.equal(rowsOf(month, "project").length, 3, "no client chosen: projects whole");
  const acme = filteredRuntime(rt, screen(doc, "dash"), { ...values, client: { value: "c1" } });
  assert.deepEqual(rowsOf(acme, "entry").map((r) => r.$key), ["e1", "e3"]);
  assert.deepEqual(rowsOf(acme, "project").map((r) => r.$key), ["p1", "p3"]);
  assert.equal(rowsOf(acme, "client").length, 2, "clients themselves are named by no field, so left whole");
  const kept = filteredRuntime(rt, screen(doc, "entry"), { period: { period: "this-week" as const, from: "2026-12-07", to: "2026-12-13" } }, { record: "entry", key: "e4" });
  assert.ok(rowsOf(kept, "entry").some((r) => r.$key === "e4"), "a screen of one row keeps its row");
});

test("filters go through the studio's operations, as the App Expert sends them", async () => {
  await createAppRecord({ id: "app.hours-ops", name: "Hours" });
  const saved: any = await applyOperations("app.hours-ops", hoursOps().map(([op, args]) => ({ op, args })));
  assert.deepEqual(saved.verdict.errors, []);
  assert.equal(saved.definition.extensions["umf.ux"].screens.find((s: any) => s.id === "dash").filters.length, 2);
});

test("filters are checked: dates on a text field, two fields of one record, and a period that isn't one are refused", async () => {
  const codes = async (doc: any): Promise<string[]> => (await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.message}`);
  const text = await codes(hours([{ id: "d", label: "Dates", dates: true, fields: [F("entry", "note")] }]));
  assert.ok(text.some((m) => /UX_FILTER .*a dates filter narrows by a date/.test(m)), text.join("\n"));
  const twice = await codes(hours([{ id: "c", label: "Client", fields: [F("entry", "client_id"), F("entry", "project_id")] }]));
  assert.ok(twice.some((m) => /UX_FILTER .*two fields of entry/.test(m)), twice.join("\n"));
  const odd = await codes(hours([{ id: "d", label: "Dates", dates: true, default: "next-month", fields: [F("entry", "day")] }]));
  assert.ok(odd.some((m) => /UX_FILTER .*next-month is not a period/.test(m)), odd.join("\n"));
});

test("an agent reads the screen as drawn: what each filter shows and can be set to, and the regions narrowed", async () => {
  const doc = hours();
  const rt = await (await world(doc)).rt();
  const start: any = describeScreen(rt, { screen: "dash" });
  assert.deepEqual(start.filters.map((f: any) => [f.label, f.shows]), [["Client", "All"], ["Dates", "This month (2026-12-01 to 2026-12-31)"]]);
  assert.deepEqual(start.filters[0].choices.map((c: any) => c.label), ["Acme", "Globex"]);
  const tile = (s: any) => s.regions.find((r: any) => r.id === "numbers").tiles.find((t: any) => t.label === "Hours").value;
  assert.match(String(tile(start)), /^9/);
  const acmeAll: any = describeScreen(rt, { screen: "dash" }, { filters: { client: "c1", period: "all" } });
  assert.match(String(tile(acmeAll)), /^14/);
  assert.deepEqual(acmeAll.filters.map((f: any) => f.shows), ["Acme", "All dates"]);
});

const flush = async (el: HTMLElement, until: () => unknown, what: string) => {
  for (let i = 0; i < 100 && !until(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  assert.ok(until(), `${what}: ${el.textContent?.slice(0, 400)}`);
};

test("the filter bar works in the app: choosing a client and a period narrows the tiles and the list together, and Reset puts them back", async () => {
  globalThis.sessionStorage?.clear?.();
  const doc = hours();
  const { client } = await world(doc);
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el as any);
  await act(async () => { root.render(h(AppView, { definition: doc, client, location: { screen: "dash" } })); });
  await flush(el, () => el.querySelector(".app-rt-filters"), "the filter bar");
  const W = (globalThis as any).window;
  const selectNamed = (name: string) => [...el.querySelectorAll(".app-rt-filters select")].find((s: any) => s.labels?.[0]?.textContent?.includes(name) || el.querySelector(`label[for="${s.id}"]`)?.textContent?.includes(name)) as any;
  const choose = async (s: any, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(W.HTMLSelectElement.prototype, "value")!.set!.call(s, value);
      s.dispatchEvent(new W.Event("change", { bubbles: true }));
    });
  };
  const rows = () => el.querySelectorAll(".piq-table tbody tr").length;
  const tileText = () => el.querySelector(".piq-stat-tile__value")?.textContent ?? "";
  const hoursAre = (n: number) => () => new RegExp(`^${n}(\\D|$)`).test(tileText());
  await flush(el, hoursAre(9), "this month's hours");
  assert.equal(rows(), 3, "this month's three entries");
  await choose(selectNamed("Client"), "c1");
  await flush(el, hoursAre(6), "Acme's hours this month");
  assert.equal(rows(), 2, "the list narrows too");
  assert.ok([...el.querySelectorAll("button")].some((b) => b.textContent === "Reset filters"));
  await choose(selectNamed("Dates"), "all");
  await flush(el, hoursAre(14), "Acme's hours, all dates");
  assert.equal(rows(), 3);
  await act(async () => { ([...el.querySelectorAll("button")].find((b) => b.textContent === "Reset filters") as any).dispatchEvent(new W.MouseEvent("click", { bubbles: true })); });
  await flush(el, () => hoursAre(9)() && !/Reset filters/.test(el.textContent ?? ""), "back to this month, every client");
  await act(async () => { root.unmount(); });
});
