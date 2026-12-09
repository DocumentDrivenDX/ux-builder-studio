/* An app's screens for an agent (app-runtime agent.ts): what one sample person
   sees on a screen and every action offered to them there, with references
   made from the definition, and using those offers as that person, through
   the same path the screens' buttons run. Run here on an in-memory host. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, indexDefinition, memoryStore, readSnapshot, rule, runAction, runActionEach } from "@ux-builder/app-definition";
// @ts-ignore fixture is plain JS
import { demoDefinition } from "../../../packages/app-definition/test/fixtures/demo.mjs";
import { starterDefinition } from "../server/apps.ts";
import { createRuntime } from "../../../packages/app-runtime/src/runtime.ts";
import { describeScreen, runOffer } from "../../../packages/app-runtime/src/agent.ts";

const priya = { id: "priya", name: "Priya Shah", roles: ["employee"], key: "u1" };
const morgan = { id: "morgan", name: "Morgan Reyes", roles: ["manager"], key: "u2" };

/** A host on memory: the sample data, as each person may see and change it. */
function host(doc: any) {
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const now = doc.extensions["umf.app"].samples.clock;
  const client = (who: any) => ({
    identity: who,
    snapshot: async () => ({ ...(await readSnapshot(idx, store, who, { now })), revision: 0 }) as any,
    run: (a: string, p: any) => runAction(idx, store, who, a, p, { now }) as any,
    runEach: (a: string, each: any[]) => runActionEach(idx, store, who, a, each, { now }) as any,
    subscribe: () => () => {},
  });
  const as = async (who: any) => ({ rt: createRuntime(doc, idx, who, await client(who).snapshot()), client: client(who) });
  return { as };
}

test("a person's home screen: its rows as they read them, and what they may do with each", async () => {
  const { rt } = await host(demoDefinition()).as(priya);
  const s: any = describeScreen(rt, null);
  assert.equal(s.screen.id, "entries", "Priya's home");
  assert.deepEqual(s.navigation.map((n: any) => n.screen), ["entries", "projects"]);
  assert.deepEqual(s.actions.map((o: any) => [o.ref, o.label]), [["actions/0", "Log time"]]);
  const asks = Object.fromEntries(s.actions[0].asks.map((a: any) => [a.id, a]));
  assert.deepEqual(asks.project_id.options, [{ value: "p1", label: "Acme rollout" }, { value: "p2", label: "Internal tools" }]);
  assert.equal(asks.note.required, false);
  const list = s.regions[0];
  assert.deepEqual(list.columns, ["Day", "Project", "Hours", "Amount", "Status"]);
  assert.deepEqual(list.rows.map((r: any) => r.key), ["e1", "e2"], "only her rows");
  assert.deepEqual(list.rows[0].values, ["Mon 9 Nov", "Acme rollout", "1.5 h", "$180.00", "Draft"]);
  assert.deepEqual(list.rows[0].actions, ["list/rowActions/0", "list/rowActions/1"], "a draft can be submitted or deleted");
  assert.equal(list.rows[1].actions, undefined, "a submitted entry offers nothing");
  assert.deepEqual(list.rowActions.map((o: any) => [o.ref, o.label, !!o.destructive, o.confirm ?? null]), [["list/rowActions/0", "Submit", false, null], ["list/rowActions/1", "Delete", true, "Delete this entry?"]]);
});

test("using an offer runs the app's action as that person, and the screen shows the result", async () => {
  const h = host(demoDefinition());
  let { rt, client } = await h.as(priya);
  const out: any = await runOffer(rt, client, { screen: "entries" }, { ref: "list/rowActions/0", row: "e1" });
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.message, "Submitted", "the placement's own success text");
  ({ rt, client } = await h.as(priya));
  const after: any = describeScreen(rt, { screen: "entries" });
  assert.equal(after.regions[0].rows[0].values[4], "Submitted");
  ({ rt, client } = await h.as(morgan));
  const queue: any = describeScreen(rt, null);
  assert.deepEqual(queue.regions[0].rows.map((r: any) => r.key), ["e1", "e2"], "it reaches Morgan's queue");
  const approved: any = await runOffer(rt, client, null, { ref: "queue/rowActions/0", row: "e1" });
  assert.equal(approved.message, "Approved");
});

test("an offer with questions: each answer is checked as the form checks it, and a choice must be one of its options", async () => {
  const h = host(demoDefinition());
  const { rt, client } = await h.as(priya);
  const at = { screen: "entries" };
  const bad: any = await runOffer(rt, client, at, { ref: "actions/0", inputs: { day: "2026-11-11", project_id: "p9", hours: 2 } });
  assert.equal(bad.code, "NOT_A_CHOICE");
  assert.match(bad.message, /p1: Acme rollout, p2: Internal tools/);
  const missing: any = await runOffer(rt, client, at, { ref: "actions/0", inputs: { day: "2026-11-11", project_id: "p1" } });
  assert.equal(missing.code, "INPUT_INVALID");
  assert.match(missing.message, /hours: Enter the hours/);
  const stray: any = await runOffer(rt, client, at, { ref: "actions/0", inputs: { minutes: 5 } });
  assert.match(stray.message, /asks for day, project_id, hours, note, not minutes/);
  const logged: any = await runOffer(rt, client, at, { ref: "actions/0", inputs: { day: "2026-11-11", project_id: "p1", hours: 2 } });
  assert.equal(logged.ok, true, JSON.stringify(logged));
  assert.equal(logged.message, "Time logged");
  assert.equal(logged.created.record, "entry");
});

test("what the person can't do is refused with what they can, never guessed at", async () => {
  const h = host(demoDefinition());
  const { rt, client } = await h.as(priya);
  const at = { screen: "entries" };
  assert.match((await runOffer(rt, client, at, { ref: "list/rowActions/0", row: "e2" }) as any).message, /condition doesn't hold/, "e2 is already submitted");
  assert.match((await runOffer(rt, client, at, { ref: "list/rowActions/0", row: "e3" }) as any).message, /no row e3 there; the rows are e1, e2/, "Morgan's row");
  assert.match((await runOffer(rt, client, at, { ref: "list/rowActions/0" }) as any).message, /give row, one of e1, e2/);
  assert.match((await runOffer(rt, client, at, { ref: "nothing/rowActions/0" }) as any).message, /its regions: list/);
  assert.match((await runOffer(rt, client, at, { ref: "actions/7" }) as any).message, /names no action/);
  const m = await host(demoDefinition()).as(morgan);
  assert.match((describeScreen(m.rt, { screen: "entries" }) as any).message, /not for Morgan Reyes's roles \(manager\); their screens: review, projects, project/);
});

test("a screen that opens one row: its fields and related rows, or why it can't open", async () => {
  const { rt } = await host(demoDefinition()).as(priya);
  const p: any = describeScreen(rt, { screen: "project", param: "p1" });
  assert.equal(p.screen.title, "Acme rollout");
  assert.deepEqual(p.back, { screen: "projects" });
  assert.deepEqual(p.regions[0].fields.map((f: any) => f.label), ["Name", "Rate", "Hours logged"]);
  assert.equal(p.regions[1].kind, "related");
  const none: any = describeScreen(rt, { screen: "project" });
  assert.match(none.unavailable, /give its key as param \(Priya Shah sees p1, p2\)/);
  const projects: any = describeScreen(rt, { screen: "projects" });
  assert.deepEqual(projects.regions[0].rows.map((r: any) => r.key), ["p1", "p2"]);
});

/* ---------- a week grid ---------- */

const v = (n: string) => ({ var: n });
const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const val = (p: string, e: unknown) => ({ parameter: p, from: "value", value: rule(e) });
const ada = { id: "ada", name: "Ada", roles: ["member"], key: "ada" };

function gridApp() {
  let doc: any = starterDefinition({ id: "app.grid-agent", name: "Hours" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "project", fields: [{ name: "name" }] }],
    ["addRecord", { id: "entry", fields: [{ name: "person_id" }, { name: "day", type: "date" }, { name: "hours", type: "hours" }] }],
    ["addRelationship", { from: "entry", to: "project", field: "project_id" }],
    ["addAction", { id: "log-time", record: "entry", kind: "create", inputs: ["person_id", "day", "hours", "project_id"], roles: ["member"] }],
    ["addAction", { id: "change-entry", record: "entry", kind: "update", inputs: ["hours"], roles: ["member"] }],
    ["addAction", { id: "remove-entry", record: "entry", kind: "delete", roles: ["member"] }],
    ["putScreen", { id: "week", title: "Week", pattern: "dashboard", regions: [{
      id: "grid", kind: "week-grid", record: R("entry"), date: F("entry", "day"), measure: { aggregate: "sum", field: F("entry", "hours"), format: "hours" },
      rowBy: [{ field: F("entry", "project_id"), label: "Project", options: { record: R("project"), label: F("project", "name") } }],
      cell: {
        create: { action: "log-time", bind: [{ parameter: "person_id", from: "user" }, val("day", v("cell.day")), val("project_id", v("cell.project_id")), val("hours", v("cell.amount"))], when: rule({ "<=": [v("cell.day"), { today: [] }] }) },
        change: { action: "change-entry", bind: [{ parameter: "target", from: "row" }, val("hours", v("cell.amount"))] },
        remove: { action: "remove-entry", emphasis: "destructive", bind: [{ parameter: "target", from: "row" }], confirm: { title: "Remove this entry?", confirmLabel: "Remove" } },
      },
    }] }],
    ["setNavigation", { navigation: [{ id: "week", label: "Week", screen: "week" }] }],
    ["setSamples", { record: "project", rows: [{ id: "p1", name: "Discovery" }, { id: "p2", name: "Delivery" }] }],
    ["setSamples", { record: "entry", rows: [{ id: "e1", person_id: "ada", day: "2026-11-23", hours: 2, project_id: "p1" }] }],
    ["setIdentities", { identities: [ada], clock: "2026-11-25T12:00:00Z" }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

test("a week grid: its lines and days as numbers, and typing into a cell as the grid does", async () => {
  const h = host(gridApp());
  let { rt, client } = await h.as(ada);
  const g: any = (describeScreen(rt, { screen: "week" }) as any).regions[0];
  assert.deepEqual(g.days, ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"]);
  assert.deepEqual(g.lines, [{ line: { project_id: "p1" }, label: "Discovery", days: [2, 0, 0, 0, 0, 0, 0], total: 2 }]);
  assert.equal(g.cell.ref, "grid/cell");
  assert.deepEqual(g.cell.choices.project_id.map((o: any) => o.value).sort(), ["p1", "p2"]);
  // Each time as the person would: on the grid as it is now.
  const type = async (line: any, day: string, amount: number) => {
    ({ rt, client } = await h.as(ada));
    return runOffer(rt, client, { screen: "week" }, { ref: "grid/cell", line, day, amount }) as any;
  };
  assert.equal((await type({ project_id: "p2" }, "2026-11-24", 3.5)).ok, true, "a new line, an empty cell: adds a row");
  assert.equal((await type({ project_id: "p1" }, "2026-11-23", 4)).ok, true, "a cell with one row: changes it");
  assert.equal((await type({ project_id: "p1" }, "2026-11-23", 2)).ok, true);
  assert.equal((await type({ project_id: "p1" }, "2026-11-23", 2)).same, true, "the same amount runs nothing");
  assert.match((await type({ project_id: "p1" }, "2026-11-27", 1)).message, /condition doesn't hold/, "after today is read-only, the region's own rule");
  assert.match((await type({ task: "x" }, "2026-11-24", 1)).message, /A line here is project_id, not task/);
  ({ rt, client } = await h.as(ada));
  const after: any = (describeScreen(rt, { screen: "week" }) as any).regions[0];
  assert.deepEqual(after.lines.map((l: any) => [l.label, l.days.slice(0, 2)]), [["Delivery", [0, 3.5]], ["Discovery", [2, 0]]]);
  assert.equal(after.total, 5.5);
  assert.equal((await type({ project_id: "p2" }, "2026-11-24", 0)).ok, true, "0 clears the cell: removes its row");
  ({ rt, client } = await h.as(ada));
  assert.equal((describeScreen(rt, { screen: "week" }) as any).regions[0].total, 2);
});
