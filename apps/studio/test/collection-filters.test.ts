/* A collection's filters people choose (app-runtime regions/filters.ts): what each
   offers with its counts, which rows pass, and the chips that say what is applied;
   and the in-memory host's history, as the renderer's harness reads it. */
import test from "node:test";
import assert from "node:assert/strict";
import { indexDefinition, memoryHost, readSnapshot, memoryStore } from "@ux-builder/app-definition";
// @ts-ignore fixture is plain JS
import { demoDefinition } from "../../../packages/app-definition/test/fixtures/demo.mjs";
import { createRuntime } from "../../../packages/app-runtime/src/runtime.ts";
import { applyFilters, chipsOf, filtersOf, withoutChip } from "../../../packages/app-runtime/src/regions/filters.ts";

const f = (record: string, name: string) => ({ module: "demo", element: `${record}__${name}` });
const priya = { id: "priya", name: "Priya Shah", email: "priya@example.test", roles: ["employee"], key: "u1" };

async function setUp() {
  const doc: any = demoDefinition();
  const idx = indexDefinition(doc);
  const now = doc.extensions["umf.app"].samples.clock;
  const snap = await readSnapshot(idx, memoryStore(idx), priya, { now });
  const rt = createRuntime(doc, idx, priya as any, { ...snap, revision: 0 } as any);
  const region: any = { id: "list", kind: "collection", record: { module: "demo", element: "entry" }, filterBy: [{ field: f("entry", "status") }, { field: f("entry", "project_id") }, { field: f("entry", "day"), label: "Day" }] };
  return { rt, region, rows: rt.snapshot.records.entry as any[] };
}

test("each filter offers its values with how many rows have each, or a from and to date", async () => {
  const { rt, region, rows } = await setUp();
  const [status, project, day] = filtersOf(rt, region, rows, rt.base);
  assert.equal(status.kind, "values");
  assert.deepEqual((status as any).options.map((o: any) => [o.label, o.count]), [["Draft", 1], ["Submitted", 1], ["Approved", 0]], "a choice's values in order");
  assert.equal(project.label, "Project", "a key to another record is named by that record");
  assert.deepEqual((project as any).options.map((o: any) => [o.label, o.count]), [["Acme rollout", 1], ["Internal tools", 1]]);
  assert.deepEqual([day.kind, day.label], ["dates", "Day"]);
});

test("ticked values of one filter are alternatives; filters together all apply; chips remove one each", async () => {
  const { rt, region, rows } = await setUp();
  const filters = filtersOf(rt, region, rows, rt.base);
  const draft = { f0: ["draft"] };
  assert.equal(applyFilters(rows, filters, draft).length, 1);
  assert.equal(applyFilters(rows, filters, { f0: ["draft", "submitted"] }).length, 2);
  assert.equal(applyFilters(rows, filters, { f0: ["draft"], f1: ["p2"] }).length, 0, "both must hold");
  const firstDay = rows.map((r) => String(r.day)).sort()[0];
  assert.equal(applyFilters(rows, filters, { f2: { from: firstDay, to: firstDay } }).length, 1);
  const chips = chipsOf(filters, { f0: ["draft", "submitted"], f2: { from: firstDay } }, rt.snapshot.now);
  assert.deepEqual(chips.map((c) => c.label), ["Status: Draft", "Status: Submitted", `Day: from ${chips[2].label.split("from ")[1]}`]);
  assert.deepEqual(withoutChip({ f0: ["draft", "submitted"] }, chips[0]), { f0: ["submitted"] });
  assert.deepEqual(withoutChip({ f2: { from: firstDay } }, chips[2]), {});
});

test("the in-memory host keeps who changed what, and shows it only where a history region does", async () => {
  const doc: any = demoDefinition();
  // My time (employees only) shows the history of time entries.
  doc.extensions["umf.ux"].screens.find((s: any) => s.id === "entries").regions.push({ id: "log", kind: "history", record: { module: "demo", element: "entry" } });
  const host = memoryHost(doc);
  const r = await host.run(priya, "log-time", { day: "2026-11-11", project_id: "p1", hours: 2, person_id: "u1" });
  assert.equal(r.ok, true, JSON.stringify(r));
  const mine = await host.history(priya, { record: "entry" });
  assert.deepEqual(mine.map((e: any) => [e.change, e.action, e.actor.name, e.after?.hours]), [["insert", "log-time", "Priya Shah", 2]]);
  await assert.rejects(host.history(priya, { record: "project" }), /no history of project/, "projects have no history region");
  const morgan = { id: "morgan", name: "Morgan Reyes", roles: ["manager"], key: "u2" };
  await assert.rejects(host.history(morgan, { record: "entry" }), /shows you no history/, "My time isn't a manager's screen");
});
