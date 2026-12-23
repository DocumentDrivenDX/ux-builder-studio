/* A graph region: a record's rows as nodes and their recorded links as edges,
   drawn as a network. Introducers and prospects are people; a route links an
   introducer to a prospect, or reaches the prospect directly (no introducer: the
   centre node, "You"). Only recorded links are drawn, a person not yet rated is
   drawn as not known, a do-not-contact person is set back, and on a person's
   screen around shows only their neighbours. The checks refuse an edge field
   that doesn't hold a node's key, and around on a screen of no such row. */
process.env.STUDIO_PG_MEMORY = "1";
import "../../../vendor/ux-builder/packages/ui/test/dom.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h, act } from "react";
import { createRoot } from "react-dom/client";
import { apply, indexDefinition, memoryStore, readSnapshot, rule } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";
import { createRuntime } from "../../../packages/app-runtime/src/runtime.ts";
import { describeScreen } from "../../../packages/app-runtime/src/agent.ts";
import { graphOf } from "../../../packages/app-runtime/src/graph-data.ts";
import { AppView } from "../../../packages/app-runtime/src/index.ts";
import plainTheme from "@ux-builder/tokens/resolved/plain.light.json" with { type: "json" };

const ref = (element: string) => ({ module: "app", element });
const network = (graph: Record<string, unknown> = {}, screen: Record<string, unknown> = {}) => {
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "account", fields: [{ name: "name" }] }],
    ["addRecord", { id: "person", fields: [{ name: "name" }, { name: "rating", type: "choice", values: ["A", "B", "U"], required: false }, { name: "do_not_contact", type: "boolean", required: false }] }],
    ["addRelationship", { id: "person_account", from: "person", to: "account", field: "account_id", required: false }],
    ["addRecord", { id: "route", fields: [{ name: "note", required: false }] }],
    ["addRelationship", { id: "route_introducer", from: "route", to: "person", field: "introducer_id", required: false }],
    ["addRelationship", { id: "route_prospect", from: "route", to: "person", field: "prospect_id" }],
    ["setSamples", { record: "account", rows: [{ id: "a1", name: "Northwell" }, { id: "a2", name: "Mayo" }] }],
    ["setSamples", { record: "person", rows: [
      { id: "p1", name: "Maria", rating: "A" },
      { id: "p2", name: "Sam", rating: "U" },
      { id: "p3", name: "Dana", account_id: "a1" },
      { id: "p4", name: "Lee", account_id: "a1", do_not_contact: true },
      { id: "p5", name: "Kim", account_id: "a2" },
      { id: "p6", name: "Hidden", account_id: "a2" },
    ] }],
    ["setSamples", { record: "route", rows: [
      { id: "r1", introducer_id: "p1", prospect_id: "p3", note: "knows well" },
      { id: "r2", introducer_id: "p1", prospect_id: "p4" },
      { id: "r3", introducer_id: "p2", prospect_id: "p3" },
      { id: "r4", prospect_id: "p5" },
      { id: "r5", introducer_id: "p2", prospect_id: "p6" },
    ] }],
    ["putScreen", { id: "network", title: "Network", pattern: "dashboard", regions: [Object.fromEntries(Object.entries({
      id: "net", kind: "graph", title: "Who can introduce you", record: ref("person"),
      filter: rule({ "!=": [{ var: "row.name" }, "Hidden"] }),
      label: { field: ref("person__name") },
      groupBy: { field: ref("person__account_id") },
      unknown: rule({ "==": [{ var: "row.rating" }, "U"] }),
      muted: rule({ "==": [{ var: "row.do_not_contact" }, true] }),
      edges: [{ record: ref("route"), from: ref("route__introducer_id"), to: ref("route__prospect_id"), label: { field: ref("route__note") } }],
      center: { label: "You" },
      rowLink: { screen: "person", param: rule({ var: "row.id" }) },
      empty: { title: "No routes yet" },
      ...graph,
    }).filter(([, v]) => v !== null))] }],
    ["putScreen", { id: "person", title: rule({ var: "record.name" }), pattern: "record", param: { id: "person", record: ref("person") }, regions: [
      { id: "mine", kind: "graph", record: ref("person"), label: { field: ref("person__name") }, edges: [{ record: ref("route"), from: ref("route__introducer_id"), to: ref("route__prospect_id") }], center: { label: "You" }, around: { depth: 1 }, empty: { title: "No connections" } },
    ], ...screen }],
    ["setNavigation", { navigation: [{ id: "network", label: "Network", screen: "network", icon: "home" }] }],
  ];
  return ops.reduce((doc: any, [op, args]) => apply(doc, op, args), starterDefinition({ id: "app.network", name: "Network" }));
};

async function runtimeOf(doc: any) {
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const who = { id: "stephen", name: "Stephen", roles: ["member"], key: "u1" };
  const snapshot = { ...(await readSnapshot(idx, store, who as any, {})), revision: 0 };
  return { rt: createRuntime(doc, idx, who as any, snapshot as any), who, idx, store };
}

const regionOf = (doc: any, screen: string) => doc.extensions["umf.ux"].screens.find((s: any) => s.id === screen).regions[0];

test("a network of people is a valid app, and draws only recorded links", async () => {
  const doc = network();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const { rt } = await runtimeOf(doc);
  const g = graphOf(rt, regionOf(doc, "network"), { user: {} } as any);
  const name = (id: string) => g.nodes.find((n) => n.id === id)?.label;
  assert.deepEqual(g.nodes.map((n) => n.label).sort(), ["Dana", "Kim", "Lee", "Maria", "Sam", "You"]);
  // A direct route starts at You; a route to someone who isn't drawn (Hidden) is left out, never guessed.
  assert.deepEqual(g.edges.map((e) => `${name(e.from)}>${name(e.to)}`).sort(), ["Maria>Dana", "Maria>Lee", "Sam>Dana", "You>Kim"]);
  assert.equal(g.edges.find((e) => name(e.from) === "Maria" && name(e.to) === "Dana")?.label, "knows well");
  assert.equal(g.nodes.find((n) => n.label === "Sam")?.unknown, true);
  assert.equal(g.nodes.find((n) => n.label === "Lee")?.muted, true);
  assert.deepEqual(g.groups.map((x) => x.label).sort(), ["Mayo", "Northwell"]);
  const v = (g.doc as any).extensions["umf.visual"];
  assert.equal(v.kind, "flow");
  assert.equal(v.form, "network");
  assert.ok(v.nodes.every((n: any) => /^[a-z0-9]+(?:[_-]+[a-z0-9]+)*$/.test(n.id)));
  assert.equal(v.nodes.find((n: any) => n.label === "Sam").status, "unknown");
  assert.equal(v.nodes.find((n: any) => n.label === "You").role, "actor");
});

test("on a person's screen, around keeps them and their neighbours; the limit keeps the best-connected", async () => {
  const doc = network();
  const { rt } = await runtimeOf(doc);
  const dana = rt.snapshot.records.person.find((r: any) => r.id === "p3");
  const near = graphOf(rt, regionOf(doc, "person"), { user: {}, record: dana, row: dana } as any);
  assert.deepEqual(near.nodes.map((n) => n.label).sort(), ["Dana", "Maria", "Sam"]);
  assert.equal(near.nodes.find((n) => n.label === "Dana")?.focus, true);
  const capped = graphOf(rt, { ...regionOf(doc, "network"), limit: 3 }, { user: {} } as any);
  assert.equal(capped.nodes.length, 3);
  assert.ok(capped.nodes.some((n) => n.label === "You"), "the centre is always kept");
  assert.ok(capped.nodes.some((n) => n.label === "Maria"), "the best-connected are kept");
  assert.equal(capped.omitted, 3);
});

test("the agent reads a graph as its nodes, what each is connected to, and the row each opens", async () => {
  const doc = network();
  const { rt } = await runtimeOf(doc);
  const s: any = describeScreen(rt, { screen: "network" });
  const net = s.regions.find((r: any) => r.id === "net");
  assert.equal(net.edges, 4);
  const maria = net.nodes.find((n: any) => n.label === "Maria");
  assert.deepEqual(maria.connectedTo.sort(), ["Dana (knows well)", "Lee"]);
  assert.deepEqual(maria.opens, { screen: "person", param: "p1" });
  assert.ok(net.nodes.find((n: any) => n.center));
});

test("an edge field that holds no node's key, a graph without edges, and around on a screen of no such row are refused", async () => {
  const codes = async (doc: any): Promise<string[]> => (await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.message}`);
  const notKey = await codes(network({ edges: [{ record: ref("route"), from: ref("route__note"), to: ref("route__prospect_id") }] }));
  assert.ok(notKey.some((m) => /route\.note doesn't hold a person key/.test(m)), notKey.join("\n"));
  const none = await codes(network({ edges: [] }));
  assert.ok(none.some((m) => /UX_GRAPH .*needs edges|minItems|fewer than 1/.test(m)), none.join("\n"));
  const around = await codes(network({ around: { depth: 1 } }));
  assert.ok(around.some((m) => /around draws the neighbours of the screen's row/.test(m)), around.join("\n"));
  const oneEnd = await codes(network({ center: null, edges: [{ record: ref("route"), to: ref("route__prospect_id") }] }));
  assert.ok(oneEnd.some((m) => /need the graph's center/.test(m)), oneEnd.join("\n"));
});

test("the graph draws in the app, and clicking a node opens its row", async () => {
  const doc = network();
  const { idx, store, who } = await runtimeOf(doc);
  const client: any = { identity: who, snapshot: async () => ({ ...(await readSnapshot(idx, store, who as any, {})), revision: 0 }), run: async () => ({ ok: true }), subscribe: () => () => {} };
  const el = document.createElement("div");
  // The page's theme, as a browser's stylesheet would give it: the drawing reads its --piq-* values
  // (happy-dom computes no inherited custom properties, so they are answered here).
  const computed = globalThis.getComputedStyle;
  (globalThis as any).getComputedStyle = (node: any) => {
    const cs = computed(node);
    return new Proxy(cs, { get: (t: any, k) => (k === "getPropertyValue" ? (n: string) => (n.startsWith("--piq-") ? String((plainTheme.tokens as any)[n.slice(2)] ?? "") : t.getPropertyValue(n)) : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
  };
  document.body.appendChild(el);
  const root = createRoot(el as any);
  const went: any[] = [];
  await act(async () => { root.render(h(AppView, { definition: doc, client, location: { screen: "network" }, onLocationChange: (l: any) => went.push(l) })); });
  let svg: any = null;
  for (let i = 0; i < 100 && !svg; i++) { await act(async () => { await new Promise((r) => setTimeout(r, 20)); }); svg = el.querySelector(".app-rt-graph svg"); }
  assert.ok(svg, `drawn: ${el.textContent?.slice(0, 300)}`);
  const maria = [...el.querySelectorAll(".app-rt-graph g[id]")].find((g: any) => /--n-/.test(g.id) && /Maria/.test(g.textContent ?? "")) as any;
  assert.ok(maria, "Maria's node is in the drawing");
  await act(async () => { maria.dispatchEvent(new (globalThis as any).window.MouseEvent("click", { bubbles: true })); });
  assert.deepEqual(went.at(-1), { screen: "person", param: "p1" });
  // The list names every node with its connections, each name a link.
  assert.match(el.textContent ?? "", /Show as a list/);
  await act(async () => { root.unmount(); });
  (globalThis as any).getComputedStyle = computed;
});
