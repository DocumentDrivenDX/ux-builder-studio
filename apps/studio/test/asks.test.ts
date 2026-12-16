/* AI steps (umf.connect asks): an action asks the host's AI model about rows
   and writes its answers into their fields. On sample data no model is
   called; live, the answer is checked against what the step declares before
   anything is written, and past rows people corrected are given as examples.
   Nothing in the studio knows what the app is for. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, battenRequirements, connectorHandlers, indexDefinition, memoryStore, readSnapshot, runAction, runChecks } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

const v = (n: string) => ({ var: n });

function build() {
  let doc: any = starterDefinition({ id: "app.ask-test", name: "Notes" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "project", title: "Project", fields: [{ name: "name" }, { name: "active", type: "boolean" }] }],
    ["addRecord", { id: "item", title: "Item", fields: [{ name: "title" }, { name: "notes", required: false }, { name: "project", required: false }, { name: "suggested_project", required: false }, { name: "summary", required: false }, { name: "batch", required: false }] }],
    ["putAsk", {
      id: "suggest", title: "Suggest a project and a summary", record: "item",
      where: { and: [{ not: { present: v("row.project") } }, { "==": [v("row.batch"), v("params.batch")] }] },
      instructions: "Choose the project each item belongs to and write a one-line summary of the work.",
      context: {},
      input: { title: v("row.title"), notes: v("row.notes") },
      answer: {
        project: { type: "choice", description: "The project's key", choices: { map: [{ rows: ["project", v("row.active")] }, { cat: [v("row.id")] }] } },
        summary: { type: "text", description: "One line, past tense" },
      },
      write: { suggested_project: v("answer.project"), summary: { coalesce: [v("row.summary"), v("answer.summary")] } },
      examples: { where: { present: v("row.project") }, answer: { project: v("row.project") } },
      sample: { answer: { project: "p-acme", summary: { cat: ["Worked on ", v("input.title")] } } },
    }],
    ["addConnectorAction", { id: "suggest-items", name: "Suggest", record: "item", run: "ask:suggest", inputs: ["batch"], roles: ["member"] }],
    ["setSamples", { record: "project", rows: [{ id: "p-acme", name: "Acme", active: true }, { id: "p-old", name: "Old", active: false }] }],
    ["setSamples", { record: "item", rows: [
      { id: "i1", title: "Acme kickoff", notes: "Scope", batch: "b1" },
      { id: "i2", title: "Acme review", batch: "b1", summary: "Kept as written" },
      { id: "i3", title: "Earlier Acme call", project: "p-acme", batch: "b0" },
    ] }],
    ["setIdentities", { identities: [{ id: "mel", name: "Mel", roles: ["member"] }], clock: "2026-12-09T12:00:00Z" }],
    ["putCheck", { id: "suggestions-on-samples", title: "Suggestions fill in their own fields, never what people wrote", steps: [
      { as: "mel", action: "suggest-items", params: { batch: "b1" } },
      { as: "mel", assert: { all: [{ rows: ["item", { "==": [v("row.batch"), "b1"] }] }, { "==": [v("row.suggested_project"), "p-acme"] }] } },
      { as: "mel", assert: { "==": [{ first: { map: [{ rows: ["item", { "==": [v("row.id"), "i2"] }] }, v("row.summary")] } }, "Kept as written"] } },
    ] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

const mel = { id: "mel", name: "Mel", roles: ["member"] };

test("an AI step is valid UMF and needs the host's AI model", async () => {
  const doc = build();
  const verdict = await validateDefinition(doc);
  assert.deepEqual(verdict.errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  const { requires } = battenRequirements(doc);
  const model = requires.find((r: any) => r.id === "model");
  assert.deepEqual(model?.settings?.model?.aliases?.[0], { id: "suggest", purpose: "Suggest a project and a summary", structured: true, max_output_tokens: 4096 });
});

test("on sample data the step answers with its sample, so checks run without a model", async () => {
  let called = 0;
  const r = await runChecks(build(), { handlers: connectorHandlers({ mode: "sample", model: async () => { called++; return {}; } }) });
  assert.equal(r.passed, 1, JSON.stringify(r.checks, null, 1));
  assert.equal(called, 0);
});

test("live, the model sees each row's input and past corrections, and only answers it may give are written", async () => {
  const doc = build();
  const idx = indexDefinition(doc);
  const store = memoryStore(idx);
  let asked: any = null;
  const model = async (req: any) => {
    asked = req;
    return { answers: [
      { key: "i1", project: "p-acme", summary: "Ran the kickoff" },
      { key: "i2", project: "p-old", summary: "Reviewed" },
      { key: "nobody", project: "p-acme", summary: "x" },
    ] };
  };
  const r: any = await runAction(idx, store, mel, "suggest-items", { batch: "b1" }, { handlers: connectorHandlers({ mode: "live", model, appId: doc.id }) });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.asked, { rows: 2, answered: 2 });
  const items = JSON.parse(asked.prompt).items;
  assert.deepEqual(items.map((i: any) => i.key), ["i1", "i2"]);
  assert.deepEqual(items[0].input, { title: "Acme kickoff", notes: "Scope" });
  assert.deepEqual(JSON.parse(asked.prompt).examples, [{ input: { title: "Earlier Acme call", notes: null }, answer: { project: "p-acme" } }], "rows people already chose a project for are examples");
  assert.match(asked.system, /p-acme/);
  assert.doesNotMatch(asked.system, /p-old/, "an inactive project is not offered");
  assert.deepEqual(asked.schema.properties.answers.items.properties.project.enum, ["p-acme", ""]);
  assert.equal(asked.appId, doc.id);
  const rows = Object.fromEntries((await readSnapshot(idx, store, mel)).records.item.map((x: any) => [x.id, x]));
  assert.equal(rows.i1.suggested_project, "p-acme");
  assert.equal(rows.i1.summary, "Ran the kickoff");
  assert.equal(rows.i2.suggested_project, null, "a choice it wasn't offered is never written");
  assert.equal(rows.i2.summary, "Kept as written", "what a person wrote stays");
  assert.equal(rows.i1.project, null, "a suggestion is not the person's choice");
});

test("no model, a failing model and no rows are refused or skipped in plain words", async () => {
  const idx = indexDefinition(build());
  const none: any = await runAction(idx, memoryStore(idx), mel, "suggest-items", { batch: "b1" }, { handlers: connectorHandlers({ mode: "live" }) });
  assert.equal(none.code, "ASK_UNBOUND");
  const failing: any = await runAction(idx, memoryStore(idx), mel, "suggest-items", { batch: "b1" }, { handlers: connectorHandlers({ mode: "live", model: async () => { throw new Error("overloaded"); } }) });
  assert.equal(failing.code, "ASK_FAILED");
  assert.match(failing.message, /overloaded/);
  const empty: any = await runAction(idx, memoryStore(idx), mel, "suggest-items", { batch: "zzz" }, { handlers: connectorHandlers({ mode: "live", model: async () => { throw new Error("not called"); } }) });
  assert.deepEqual(empty.asked, { rows: 0, answered: 0 });
});

test("a step's declaration is checked: answers, choices and the fields it writes", async () => {
  let doc: any = build();
  doc = apply(doc, "putAsk", { id: "bad", record: "item", instructions: "x", input: { t: v("row.title") }, answer: { pick: { type: "choice" } }, write: { nope: v("answer.pick"), id: "x" } });
  const codes = (await validateDefinition(doc)).errors.map((e: any) => e.code);
  for (const c of ["ASK_ANSWER", "CONNECT_REF", "ASK_WRITE"]) assert.ok(codes.includes(c), `${c} in ${codes.join(", ")}`);
  assert.throws(() => apply(build(), "removeAsk", { id: "suggest" }), /run by an action/);
});
