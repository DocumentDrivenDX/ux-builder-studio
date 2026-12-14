/* Which actions Batten's prepared-worker hosts can run: one row change each. */
import test from "node:test";
import assert from "node:assert/strict";
import { apply, createApp, exportBytes, indexDefinition, singleChange } from "../src/index.mjs";
import { prepareLocalApp } from "../src/local-postgres-program.mjs";

function app(actions) {
  let doc = createApp({ id: "t.single", name: "Single", roles: [{ id: "member", name: "Member" }] });
  doc = apply(doc, "setIdentities", { identities: [{ id: "ana", name: "Ana", email: "ana@example.test", roles: ["member"] }] });
  doc = apply(doc, "addRecord", { id: "note", title: "Note", fields: [{ name: "text", type: "text" }, { name: "by", type: "email" }, { name: "at", type: "datetime" }, { name: "done", type: "boolean", required: false }] });
  for (const a of actions) doc = apply(doc, "addAction", { roles: ["member"], record: "note", ...a });
  return JSON.parse(exportBytes(doc));
}
const check = (doc, id) => { const idx = indexDefinition(doc); return singleChange(idx, idx.actions.get(id)); };

test("a create whose who and when the host works out is one change", () => {
  const doc = app([{ id: "add", name: "Add", kind: "create", inputs: ["id", "text"], compute: { by: { var: "user.email" }, at: { now: [] } } }]);
  assert.equal(check(doc, "add"), true);
  assert.deepEqual(prepareLocalApp(JSON.stringify(doc)).operations, ["add"]);
});

test("a plain create, update or delete is one change", () => {
  const doc = app([
    { id: "add", name: "Add", kind: "create", inputs: ["id", "text", "by", "at"] },
    { id: "finish", name: "Finish", kind: "update", set: { done: true } },
    { id: "remove", name: "Remove", kind: "delete" },
  ]);
  for (const id of ["add", "finish", "remove"]) assert.equal(check(doc, id), true, id);
});

test("steps that change every row a condition keeps are not one change, so the app prepares as /2", () => {
  const doc = app([{ id: "finish-all", name: "Finish all", kind: "steps", steps: [{ do: "update", record: "note", where: { "==": [{ var: "row.done" }, null] }, values: { done: true } }] }]);
  assert.equal(check(doc, "finish-all"), false);
  assert.equal(prepareLocalApp(JSON.stringify(doc)).format, "umf.app.local-postgres/2");
  assert.equal(prepareLocalApp(JSON.stringify(app([{ id: "add", name: "Add", kind: "create", inputs: ["id", "text"] }]))).format, "umf.app.local-postgres/1");
});
