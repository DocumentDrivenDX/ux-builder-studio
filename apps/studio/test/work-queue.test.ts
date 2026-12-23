/* A queue region: a lead works through submitted timesheets one at a time.

   The queue holds the sheets still waiting (its filter), in its sort's
   order, each with its facts; approve, return (a reject that keeps the
   comment as the reason) and assign (to one of the people the reviewer key
   leads to) each run a placement on the item's row, offered only on the
   items the person may decide (a lead can't approve their own sheet). An
   agent reads the queue as its items and decisions and decides one as the
   person would; the host refuses what the action's preconditions refuse.
   On the page: the position, the item's title opening its sheet, the next
   item once one is decided, and the comment asked before a return. */
process.env.STUDIO_PG_MEMORY = "1";
import "../../../vendor/ux-builder/packages/ui/test/dom.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { createElement as h, act } from "react";
import { createRoot } from "react-dom/client";
import { apply, indexDefinition, memoryStore, readSnapshot, rule, runAction } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";
import { createRuntime } from "../../../packages/app-runtime/src/runtime.ts";
import { describeScreen, runOffer } from "../../../packages/app-runtime/src/agent.ts";
import { queueOf } from "../../../packages/app-runtime/src/queue-data.ts";
import { AppView } from "../../../packages/app-runtime/src/index.ts";

const v = (n: string) => ({ var: n });
const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const val = (p: string, e: unknown) => ({ parameter: p, from: "value", value: rule(e) });
const lee = { id: "lee", name: "Lee", roles: ["member"], key: "lee" };

function approvals(queue: Record<string, unknown> = {}) {
  let doc: any = starterDefinition({ id: "app.approvals", name: "Approvals" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "person", fields: [{ name: "name" }] }],
    ["addRecord", { id: "sheet", fields: [
      { name: "name" }, { name: "owner" }, { name: "hours", type: "number" },
      { name: "status", type: "choice", values: ["submitted", "approved", "returned"] },
      { name: "return_reason", required: false },
    ] }],
    ["addRelationship", { id: "sheet_reviewer", from: "sheet", to: "person", field: "reviewer_id", required: false }],
    ["addAccess", { record: "person", roles: ["member"] }],
    ["addAccess", { record: "sheet", roles: ["member"] }],
    ["addAction", { id: "approve-sheet", record: "sheet", kind: "update", set: { status: "approved" }, roles: ["member"],
      preconditions: [{ id: "submitted", when: { "==": [v("params.target.status"), "submitted"] }, message: "Only a submitted sheet can be approved" }] }],
    ["addAction", { id: "return-sheet", record: "sheet", kind: "update", inputs: ["return_reason"], set: { status: "returned" }, roles: ["member"] }],
    ["addAction", { id: "assign-sheet", record: "sheet", kind: "update", inputs: ["reviewer_id"], roles: ["member"] }],
    ["putScreen", { id: "review", title: "Review", pattern: "queue", regions: [Object.fromEntries(Object.entries({
      id: "queue", kind: "queue", title: "Timesheets to approve", record: R("sheet"),
      filter: rule({ "==": [v("row.status"), "submitted"] }),
      sort: [{ by: { field: F("sheet", "name") } }],
      label: { field: F("sheet", "name") },
      fields: [{ field: F("sheet", "hours") }, { field: F("sheet", "owner") }],
      rowLink: { screen: "sheet", param: rule(v("row.id")) },
      approve: { action: "approve-sheet", bind: [{ parameter: "target", from: "row" }], when: rule({ "!=": [v("row.owner"), v("user.key")] }) },
      reject: { action: "return-sheet", label: "Return", bind: [{ parameter: "target", from: "row" }, val("return_reason", v("reject.comment"))] },
      assign: { action: "assign-sheet", bind: [{ parameter: "target", from: "row" }, val("reviewer_id", v("assign.to"))] },
      comment: { label: "Reason" },
      empty: { title: "Nothing to approve", message: "Submitted timesheets appear here." },
      ...queue,
    }).filter(([, x]) => x !== null))] }],
    ["putScreen", { id: "sheet", title: rule(v("record.name")), pattern: "record", param: { id: "sheet", record: R("sheet") }, regions: [{ id: "facts", kind: "record", fields: [{ field: F("sheet", "status") }] }] }],
    ["setNavigation", { navigation: [{ id: "review", label: "Review", screen: "review", icon: "home" }] }],
    ["setSamples", { record: "person", rows: [{ id: "p1", name: "Priya" }, { id: "p2", name: "Omar" }] }],
    ["setSamples", { record: "sheet", rows: [
      { id: "s1", name: "Ada, week 49", owner: "ada", hours: 40, status: "submitted" },
      { id: "s2", name: "Ben, week 49", owner: "ben", hours: 32, status: "submitted" },
      { id: "s3", name: "Lee, week 49", owner: "lee", hours: 38, status: "submitted" },
      { id: "s4", name: "Ada, week 48", owner: "ada", hours: 40, status: "approved" },
    ] }],
    ["setIdentities", { identities: [lee] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

async function world(doc: any, who: any = lee) {
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const runs: Array<{ action: string; params: any }> = [];
  const client: any = {
    identity: who,
    snapshot: async () => ({ ...(await readSnapshot(idx, store, who, {})), revision: runs.length }),
    run: async (action: string, params: any) => { runs.push({ action, params }); return runAction(idx, store, who, action, params, {}); },
    subscribe: () => () => {},
  };
  const rt = async () => createRuntime(doc, idx, who, await client.snapshot());
  return { idx, store, client, rt, runs };
}

const queueRegion = (doc: any) => doc.extensions["umf.ux"].screens.find((s: any) => s.id === "review").regions[0];
const sheet = async (w: any, id: string) => (await readSnapshot(w.idx, w.store, lee as any, {})).records.sheet.find((r: any) => r.id === id);

test("a queue is a valid app: the sheets still waiting, in order, with who may decide which, and who they can be assigned to", async () => {
  const doc = approvals();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const { rt } = await world(doc);
  const q = queueOf(await rt(), queueRegion(doc), { user: { key: "lee" } } as any)!;
  assert.deepEqual(q.items.map((i) => i.title), ["Ada, week 49", "Ben, week 49", "Lee, week 49"]);
  assert.deepEqual(q.items[0].facts.map((f) => `${f.label} ${f.value.text}`), ["Hours 40", "Owner ada"]);
  assert.deepEqual(q.items.map((i) => i.approvable), [true, true, false], "a lead can't approve their own sheet");
  assert.ok(q.items.every((i) => i.rejectable && i.assignable));
  assert.deepEqual(q.people.map((p) => p.label).sort(), ["Omar", "Priya"]);
});

test("the agent reads a queue as its items and decisions, and approves, returns and assigns as the person would", async () => {
  const doc = approvals();
  const w = await world(doc);
  const s: any = describeScreen(await w.rt(), { screen: "review" });
  const queue = s.regions.find((r: any) => r.id === "queue");
  assert.equal(queue.waiting, 3);
  assert.deepEqual(queue.decisions.map((d: any) => [d.ref, d.label]), [["queue/approve", "Approve sheet"], ["queue/reject", "Return"], ["queue/assign", "Assign sheet"]]);
  assert.deepEqual(queue.items.find((i: any) => i.key === "s3").actions, ["queue/reject", "queue/assign"]);
  assert.deepEqual(queue.items[0].opens, { screen: "sheet", param: "s1" });

  const ok: any = await runOffer(await w.rt(), w.client, { screen: "review" }, { ref: "queue/approve", row: "s1" });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal((await sheet(w, "s1")).status, "approved");

  const own: any = await runOffer(await w.rt(), w.client, { screen: "review" }, { ref: "queue/approve", row: "s3" });
  assert.equal(own.code, "NOT_OFFERED");
  const gone: any = await runOffer(await w.rt(), w.client, { screen: "review" }, { ref: "queue/approve", row: "s1" });
  assert.equal(gone.code, "UNKNOWN_ROW", "an approved sheet is no longer waiting");

  const silent: any = await runOffer(await w.rt(), w.client, { screen: "review" }, { ref: "queue/reject", row: "s2" });
  assert.equal(silent.code, "COMMENT_NEEDED");
  const back: any = await runOffer(await w.rt(), w.client, { screen: "review" }, { ref: "queue/reject", row: "s2", comment: "Friday is missing" });
  assert.equal(back.ok, true, JSON.stringify(back));
  assert.deepEqual([(await sheet(w, "s2")).status, (await sheet(w, "s2")).return_reason], ["returned", "Friday is missing"]);

  const nobody: any = await runOffer(await w.rt(), w.client, { screen: "review" }, { ref: "queue/assign", row: "s3", to: "Zed" });
  assert.equal(nobody.code, "UNKNOWN_CHOICE");
  const given: any = await runOffer(await w.rt(), w.client, { screen: "review" }, { ref: "queue/assign", row: "s3", to: "omar" });
  assert.equal(given.ok, true, JSON.stringify(given));
  assert.equal((await sheet(w, "s3")).reviewer_id, "p2");
});

test("a queue is checked: one with no decision, a return that keeps no comment, an assign with nothing to pick and a decision on a list are refused", async () => {
  const codes = async (doc: any): Promise<string[]> => (await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.message}`);
  const none = await codes(approvals({ approve: null, reject: null, assign: null, comment: null }));
  assert.ok(none.some((m) => /UX_QUEUE .*makes no decision/.test(m)), none.join("\n"));
  const kept = await codes(approvals({ reject: { action: "return-sheet", bind: [{ parameter: "target", from: "row" }] } }));
  assert.ok(kept.some((m) => /UX_QUEUE_REJECT .*reject\.comment/.test(m)), kept.join("\n"));
  const unpicked = await codes(approvals({ assign: { action: "assign-sheet", bind: [{ parameter: "target", from: "row" }] } }));
  assert.ok(unpicked.some((m) => /UX_QUEUE_ASSIGN .*assign\.to/.test(m)), unpicked.join("\n"));
  const noEmpty = await codes(approvals({ empty: null }));
  assert.ok(noEmpty.some((m) => /UX_EMPTY_STATE/.test(m)), noEmpty.join("\n"));
  const doc = approvals();
  doc.extensions["umf.ux"].screens.find((s: any) => s.id === "review").regions.push({ id: "list", kind: "collection", record: R("sheet"), columns: [{ field: F("sheet", "name") }], approve: queueRegion(doc).approve, empty: { title: "None" } });
  const onList = await codes(doc);
  assert.ok(onList.some((m) => /UX_REGION_PROPERTY .*Only a queue has approve/.test(m)), onList.join("\n"));
  const warnings = (await validateDefinition(approvals({ filter: null }))).warnings ?? [];
  assert.ok(warnings.some((e: any) => e.code === "UX_QUEUE" && /no filter/.test(e.message)), JSON.stringify(warnings));
});

const flush = async (el: HTMLElement, until: () => unknown, what: string) => {
  for (let i = 0; i < 100 && !until(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  assert.ok(until(), `${what}: ${el.textContent?.slice(0, 400)}`);
};
const W = () => (globalThis as any).window;
const buttonNamed = (el: Element, name: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === name) as any;
const click = async (b: any) => { await act(async () => { b.dispatchEvent(new (W().MouseEvent)("click", { bubbles: true, cancelable: true })); }); };

test("the queue works in the app: its position, the title opens the sheet, approve moves on to the next, and a return asks its reason first", async () => {
  const doc = approvals();
  const w = await world(doc);
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el as any);
  const went: any[] = [];
  await act(async () => { root.render(h(AppView, { definition: doc, client: w.client, location: { screen: "review" }, onLocationChange: (l: any) => went.push(l) })); });
  await flush(el, () => el.querySelector(".piq-queue__item"), "the queue");
  const position = () => el.querySelector(".piq-queue__position")?.textContent;
  const title = () => el.querySelector(".piq-queue__title")?.textContent;
  assert.equal(position(), "1 of 3");
  assert.equal(title(), "Ada, week 49");
  assert.match(el.querySelector(".app-rt-queue__facts")!.textContent ?? "", /Hours40/);

  await click(el.querySelector(".piq-queue__title a"));
  assert.deepEqual(went.at(-1), { screen: "sheet", param: "s1" });

  // Approve: the sheet leaves the queue and the next one is shown.
  await click(buttonNamed(el, "Approve sheet"));
  await flush(el, () => position() === "1 of 2", "the next sheet after approving");
  assert.deepEqual(w.runs.at(-1), { action: "approve-sheet", params: { target: "s1" } });
  assert.equal(title(), "Ben, week 49");

  // Return: the reason is asked first, and kept.
  await click(buttonNamed(el, "Return"));
  const dialog = el.querySelector("dialog[open]") as any;
  assert.ok(dialog, "the reason is asked");
  assert.match(dialog.textContent, /Reason/);
  const area = dialog.querySelector("textarea");
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(W().HTMLTextAreaElement.prototype, "value")!.set!;
    set.call(area, "Friday is missing");
    area.dispatchEvent(new (W().Event)("input", { bubbles: true }));
  });
  await act(async () => { dialog.querySelector("form").dispatchEvent(new (W().Event)("submit", { bubbles: true, cancelable: true })); });
  await flush(el, () => position() === "1 of 1", "the last sheet after returning");
  assert.deepEqual(w.runs.at(-1), { action: "return-sheet", params: { target: "s2", return_reason: "Friday is missing" } });

  // Lee's own sheet: no Approve, but Return and Assign.
  assert.equal(title(), "Lee, week 49");
  assert.equal(buttonNamed(el, "Approve sheet"), undefined);
  assert.ok(buttonNamed(el, "Return"));
  await act(async () => { root.unmount(); });
});
