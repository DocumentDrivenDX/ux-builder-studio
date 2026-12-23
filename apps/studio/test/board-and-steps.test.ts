/* A board region and a form in steps.

   The board: deals as cards in a column per stage (the choice's values, in
   order; deals with no stage in a column of their own), each card's title
   opening the deal. Its move placement updates the deal's stage from
   move.to; a locked deal can't be moved (the placement's when), and the host
   refuses what the action's preconditions refuse. An agent reads the board
   as columns of cards and moves a card as the person would.

   The form in steps: an application asked in two steps (the input no step
   names joins the last), each checked before the next, then every answer
   shown with a Change link back to its step before it is sent; a field the
   app refuses after sending takes the person back to its step. */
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
import { boardOf } from "../../../packages/app-runtime/src/board-data.ts";
import { AppView } from "../../../packages/app-runtime/src/index.ts";

const v = (n: string) => ({ var: n });
const F = (r: string, f: string) => ({ module: "app", element: `${r}__${f}` });
const R = (r: string) => ({ module: "app", element: r });
const val = (p: string, e: unknown) => ({ parameter: p, from: "value", value: rule(e) });
const ada = { id: "ada", name: "Ada", roles: ["member"], key: "ada" };

/* ---------- the board ---------- */

function pipeline(board: Record<string, unknown> = {}) {
  let doc: any = starterDefinition({ id: "app.pipeline", name: "Pipeline" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "deal", fields: [{ name: "name" }, { name: "stage", type: "choice", values: ["lead", "qualified", "proposal", "won", "lost"], required: false }, { name: "amount", type: "money", required: false }, { name: "locked", type: "boolean", required: false }] }],
    ["addAccess", { record: "deal", roles: ["member"] }],
    ["addAction", {
      id: "move-deal", record: "deal", kind: "update", inputs: ["stage"], roles: ["member"],
      preconditions: [{ id: "lost-stays-lost", when: { "!=": [v("params.target.stage"), "lost"] }, message: "A lost deal stays lost; add a new deal instead" }],
    }],
    ["putScreen", { id: "deals", title: "Deals", pattern: "dashboard", regions: [Object.fromEntries(Object.entries({
      id: "board", kind: "board", title: "Pipeline", record: R("deal"),
      groupBy: { field: F("deal", "stage") },
      label: { field: F("deal", "name") },
      fields: [{ field: F("deal", "amount") }],
      rowLink: { screen: "deal", param: rule(v("row.id")) },
      move: { action: "move-deal", bind: [{ parameter: "target", from: "row" }, val("stage", v("move.to"))], when: rule({ not: v("row.locked") }) },
      empty: { title: "No deals yet" },
      ...board,
    }).filter(([, x]) => x !== null))] }],
    ["putScreen", { id: "deal", title: rule(v("record.name")), pattern: "record", param: { id: "deal", record: R("deal") }, regions: [{ id: "facts", kind: "record", fields: [{ field: F("deal", "stage") }] }] }],
    ["setNavigation", { navigation: [{ id: "deals", label: "Deals", screen: "deals", icon: "home" }] }],
    ["setSamples", { record: "deal", rows: [
      { id: "d1", name: "Northwell", stage: "lead", amount: 1200 },
      { id: "d2", name: "Mayo", stage: "proposal", amount: 54000 },
      { id: "d3", name: "Kaiser", stage: "proposal", locked: true },
      { id: "d4", name: "Ascension", stage: "lost" },
      { id: "d5", name: "Intermountain" },
    ] }],
    ["setIdentities", { identities: [ada] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

async function world(doc: any, who: any = ada) {
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  const runs: Array<{ action: string; params: any }> = [];
  const client: any = {
    identity: who,
    snapshot: async () => ({ ...(await readSnapshot(idx, store, who, {})), revision: 0 }),
    run: async (action: string, params: any) => { runs.push({ action, params }); return runAction(idx, store, who, action, params, {}); },
    subscribe: () => () => {},
  };
  const rt = async () => createRuntime(doc, idx, who, await client.snapshot());
  return { idx, store, client, rt, runs };
}

const boardRegion = (doc: any) => doc.extensions["umf.ux"].screens.find((s: any) => s.id === "deals").regions[0];

test("a board is a valid app: a column per stage in the choice's order, and one for deals with none", async () => {
  const doc = pipeline();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const { rt } = await world(doc);
  const b = boardOf(await rt(), boardRegion(doc), { user: {} } as any)!;
  assert.deepEqual(b.columns.map((c) => `${c.title} ${c.count}`), ["Lead 1", "Qualified 0", "Proposal 2", "Won 0", "Lost 1", "No stage 1"]);
  const card = (name: string) => b.cards.find((c) => c.title === name)!;
  assert.equal(card("Mayo").column, "proposal");
  assert.equal(card("Mayo").facts[0].label, "Amount");
  assert.equal(card("Kaiser").movable, false, "a locked deal can't be moved");
  assert.equal(card("Mayo").movable, true);
});

test("the agent reads a board as columns of cards, and moves a card as the person would; the host refuses what the action refuses", async () => {
  const doc = pipeline();
  const { rt, client, store, idx } = await world(doc);
  const s: any = describeScreen(await rt(), { screen: "deals" });
  const board = s.regions.find((r: any) => r.id === "board");
  assert.equal(board.move.ref, "board/move");
  const proposal = board.columns.find((c: any) => c.column === "Proposal");
  assert.deepEqual(proposal.cards.map((c: any) => [c.title, c.actions ?? []]), [["Mayo", ["board/move"]], ["Kaiser", []]]);
  assert.deepEqual(proposal.cards[0].opens, { screen: "deal", param: "d2" });
  // By the column's title, as the person sees it.
  const won: any = await runOffer(await rt(), client, { screen: "deals" }, { ref: "board/move", row: "d2", to: "Won" });
  assert.equal(won.ok, true, JSON.stringify(won));
  assert.equal((await readSnapshot(idx, store, ada as any, {})).records.deal.find((r: any) => r.id === "d2").stage, "won");
  const locked: any = await runOffer(await rt(), client, { screen: "deals" }, { ref: "board/move", row: "d3", to: "won" });
  assert.equal(locked.ok, false);
  const lost: any = await runOffer(await rt(), client, { screen: "deals" }, { ref: "board/move", row: "d4", to: "lead" });
  assert.equal(lost.ok, false);
  assert.match(JSON.stringify(lost), /lost deal stays lost/);
  const nowhere: any = await runOffer(await rt(), client, { screen: "deals" }, { ref: "board/move", row: "d1", to: "Signed" });
  assert.equal(nowhere.code, "UNKNOWN_COLUMN");
});

test("a board is checked: a field with no fixed values, a move that sets nothing from move.to, and a move on a list are refused", async () => {
  const codes = async (doc: any): Promise<string[]> => (await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.message}`);
  const free = await codes(pipeline({ groupBy: { field: F("deal", "name") } }));
  assert.ok(free.some((m) => /UX_BOARD .*no fixed set of values/.test(m)), free.join("\n"));
  const unbound = await codes(pipeline({ move: { action: "move-deal", bind: [{ parameter: "target", from: "row" }] } }));
  assert.ok(unbound.some((m) => /UX_BOARD_MOVE .*move\.to/.test(m)), unbound.join("\n"));
  const noGroup = await codes(pipeline({ groupBy: null }));
  assert.ok(noGroup.some((m) => /UX_BOARD .*needs groupBy/.test(m)), noGroup.join("\n"));
  const doc = pipeline();
  const region = boardRegion(doc);
  doc.extensions["umf.ux"].screens.find((s: any) => s.id === "deals").regions.push({ id: "list", kind: "collection", record: R("deal"), columns: [{ field: F("deal", "name") }], move: region.move, empty: { title: "None" } });
  const onList = await codes(doc);
  assert.ok(onList.some((m) => /UX_REGION_PROPERTY .*Only a schedule or a board moves/.test(m)), onList.join("\n"));
});

const flush = async (el: HTMLElement, until: () => unknown, what: string) => {
  for (let i = 0; i < 100 && !until(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  assert.ok(until(), `${what}: ${el.textContent?.slice(0, 400)}`);
};

test("the board draws in the app: columns with counts, a card's title opens its deal, and a locked one has no Move to menu, and dropping a card on a column moves it", async () => {
  const doc = pipeline();
  const { client, runs } = await world(doc);
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el as any);
  const went: any[] = [];
  await act(async () => { root.render(h(AppView, { definition: doc, client, location: { screen: "deals" }, onLocationChange: (l: any) => went.push(l) })); });
  await flush(el, () => el.querySelector(".piq-board"), "the board");
  // Each column is named with its count (narrow, as here, one shows at a time, with tabs).
  const columns = [...el.querySelectorAll(".piq-board__column")].map((c: any) => c.getAttribute("aria-label"));
  for (const col of ["Lead (1)", "Proposal (2)", "No stage (1)"]) assert.ok(columns.includes(col), `${col} in ${columns.join(", ")}`);
  assert.doesNotMatch(el.querySelector(".piq-board")!.textContent ?? "", /Amount—/, "an empty fact is left out");
  const title = [...el.querySelectorAll(".piq-board__card-title a")].find((a: any) => a.textContent === "Mayo") as any;
  await act(async () => { title.dispatchEvent(new (globalThis as any).window.MouseEvent("click", { bubbles: true, cancelable: true })); });
  assert.deepEqual(went.at(-1), { screen: "deal", param: "d2" });
  // Kaiser is locked: no Move to menu.
  const cardOf = (name: string) => [...el.querySelectorAll(".piq-board__card")].find((c: any) => c.querySelector(".piq-board__card-title")?.textContent === name) as any;
  assert.equal(cardOf("Kaiser").querySelector("button"), null);
  assert.ok(cardOf("Mayo").querySelector("button"), "Mayo can be moved");
  await act(async () => { root.unmount(); });
  // The drop handler runs the placement with move.to: a drag of Mayo onto Won.
  const root2 = createRoot(el as any);
  await act(async () => { root2.render(h(AppView, { definition: doc, client, location: { screen: "deals" } })); });
  await flush(el, () => el.querySelector(".piq-board"), "the board again");
  const W = (globalThis as any).window;
  const mayo = cardOf("Mayo");
  const wonColumn = [...el.querySelectorAll(".piq-board__column")].find((c: any) => /^Won/.test(c.getAttribute("aria-label") ?? "")) as any;
  await act(async () => { mayo.dispatchEvent(new W.Event("dragstart", { bubbles: true })); });
  await act(async () => { wonColumn.dispatchEvent(new W.Event("drop", { bubbles: true, cancelable: true })); });
  await flush(el, () => runs.length, "the move ran");
  assert.deepEqual(runs.at(-1), { action: "move-deal", params: { target: "d2", stage: "won" } });
  await act(async () => { root2.unmount(); });
});

/* ---------- a form in steps ---------- */

function applications(steps?: unknown) {
  let doc: any = starterDefinition({ id: "app.applications", name: "Applications" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "application", fields: [{ name: "name" }, { name: "email", type: "email" }, { name: "team" }, { name: "reason", required: false }] }],
    ["addAccess", { record: "application", roles: ["member"] }],
    ["addAction", { id: "apply", record: "application", kind: "create", inputs: ["name", "email", "team", "reason"], roles: ["member"] }],
    ["putScreen", { id: "apply", title: "Apply", pattern: "form", regions: [{
      id: "form", kind: "form", action: "apply", description: "Your application goes to the hiring team.", submitLabel: "Send application",
      steps: steps ?? [{ id: "you", title: "About you", parameters: ["name", "email"] }, { id: "role", title: "The role", parameters: ["team"] }],
    }] }],
    ["setNavigation", { navigation: [{ id: "apply", label: "Apply", screen: "apply", icon: "home" }] }],
    ["setIdentities", { identities: [ada] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

test("a form in steps is checked: a parameter the action lacks, or asked twice, is refused", async () => {
  assert.deepEqual((await validateDefinition(applications())).errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const codes = async (doc: any): Promise<string[]> => (await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.message}`);
  const unknown = await codes(applications([{ id: "a", title: "A", parameters: ["name", "phone"] }, { id: "b", title: "B", parameters: ["email"] }]));
  assert.ok(unknown.some((m) => /UX_PARAM_UNKNOWN .*phone/.test(m)), unknown.join("\n"));
  const twice = await codes(applications([{ id: "a", title: "A", parameters: ["name"] }, { id: "b", title: "B", parameters: ["name", "email"] }]));
  assert.ok(twice.some((m) => /UX_STEPS .*already asked in step a/.test(m)), twice.join("\n"));
  const { rt } = await world(applications());
  const s: any = describeScreen(await rt(), { screen: "apply" });
  assert.deepEqual(s.regions[0].form.steps.map((x: any) => x.title), ["About you", "The role"]);
});

test("a form in steps asks a step at a time, checks each, shows every answer with a Change link, and sends them all", async () => {
  const doc = applications();
  const { client, runs } = await world(doc);
  const W = (globalThis as any).window;
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el as any);
  await act(async () => { root.render(h(AppView, { definition: doc, client, location: { screen: "apply" } })); });
  await flush(el, () => el.querySelector(".piq-wizard"), "the wizard");
  const heading = () => el.querySelector(".piq-wizard__heading")?.textContent;
  const visible = () => [...el.querySelectorAll(".piq-wizard__panel:not([hidden]) input, .piq-wizard__panel:not([hidden]) textarea")] as any[];
  const named = (n: string) => el.querySelector(`[name="${n}"]`) as any;
  const type = async (input: any, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
      input.dispatchEvent(new W.Event("input", { bubbles: true }));
    });
  };
  const press = async (label: RegExp) => {
    const b = [...el.querySelectorAll(".piq-wizard__actions button, .piq-review a")].find((x: any) => label.test(x.textContent ?? "")) as any;
    assert.ok(b, `a ${label} control in ${el.textContent?.slice(0, 300)}`);
    await act(async () => { b.dispatchEvent(new W.MouseEvent("click", { bubbles: true, cancelable: true })); });
  };
  assert.equal(heading(), "Step 1 of 3: About you");
  assert.deepEqual(visible().map((i) => i.name), ["name", "email"]);
  // Nothing typed: the step stays, and says what is wrong beside the fields too.
  await press(/^Continue$/);
  assert.equal(heading(), "Step 1 of 3: About you");
  assert.ok(el.querySelector(".piq-error-summary"), "the step's problems are listed");
  await type(named("name"), "Grace");
  await type(named("email"), "grace@example.com");
  await press(/^Continue$/);
  assert.equal(heading(), "Step 2 of 3: The role");
  // The input no step names (reason) is asked in the last step.
  assert.deepEqual(visible().map((i) => i.name), ["team", "reason"]);
  await type(named("team"), "Platform");
  await type(named("reason"), "Growth");
  await press(/^Continue$/);
  assert.equal(heading(), "Step 3 of 3: Check your answers");
  const review = el.querySelector(".piq-review")!.textContent ?? "";
  for (const s of ["About you", "Grace", "grace@example.com", "The role", "Platform", "Growth", "goes to the hiring team"]) assert.ok(review.includes(s), `${s} in ${review}`);
  // Change goes back to the step, with the answers kept.
  await press(/^Change.*About you/);
  assert.equal(heading(), "Step 1 of 3: About you");
  assert.equal(named("name").value, "Grace");
  await press(/^Continue$/);
  await press(/^Continue$/);
  await press(/^Send application$/);
  await flush(el, () => runs.length, "sent");
  assert.equal(runs[0].action, "apply");
  assert.deepEqual({ name: runs[0].params.name, email: runs[0].params.email, team: runs[0].params.team }, { name: "Grace", email: "grace@example.com", team: "Platform" });
  await act(async () => { root.unmount(); });
});

test("a field the app refuses after sending takes the person back to its step", async () => {
  const doc = applications();
  const { client } = await world(doc);
  client.run = async () => ({ ok: false, code: "EMAIL_TAKEN", message: "That email has applied already", field: "email" });
  const W = (globalThis as any).window;
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el as any);
  await act(async () => { root.render(h(AppView, { definition: doc, client, location: { screen: "apply" } })); });
  await flush(el, () => el.querySelector(".piq-wizard"), "the wizard");
  const named = (n: string) => el.querySelector(`[name="${n}"]`) as any;
  const type = async (input: any, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
      input.dispatchEvent(new W.Event("input", { bubbles: true }));
    });
  };
  const press = async (label: RegExp) => {
    const b = [...el.querySelectorAll(".piq-wizard__actions button")].find((x: any) => label.test(x.textContent ?? "")) as any;
    await act(async () => { b.dispatchEvent(new W.MouseEvent("click", { bubbles: true, cancelable: true })); });
  };
  await type(named("name"), "Grace");
  await type(named("email"), "grace@example.com");
  await press(/^Continue$/);
  await type(named("team"), "Platform");
  await type(named("reason"), "Growth");
  await press(/^Continue$/);
  await press(/^Send application$/);
  await flush(el, () => /Step 1 of 3/.test(el.querySelector(".piq-wizard__heading")?.textContent ?? ""), "back to the email's step");
  assert.match(el.textContent ?? "", /That email has applied already/);
  await act(async () => { root.unmount(); });
});
