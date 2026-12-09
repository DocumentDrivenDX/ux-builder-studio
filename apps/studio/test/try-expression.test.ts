/* The app room's try-expression: an expression worked out on the sample data
   as a sample person sees it, with nothing saved. */
import test from "node:test";
import assert from "node:assert/strict";
import { memoryHost } from "@ux-builder/app-definition";
// @ts-ignore fixture is plain JS
import { demoDefinition } from "../../../packages/app-definition/test/fixtures/demo.mjs";
import { tryExpression } from "../src/rooms/app/try-expression.ts";

const doc = demoDefinition();
const priya = { id: "priya", name: "Priya Shah", roles: ["employee"], key: "u1" };
const morgan = { id: "morgan", name: "Morgan Reyes", roles: ["manager"], key: "u2" };
const snap = async (who: typeof priya) => (await memoryHost(doc, { now: "2026-11-12T10:00:00Z" }).snapshot(who)) as any;

test("a bad expression is refused before any data is read, with the operators there are", () => {
  const r = tryExpression(doc, null, priya, { expression: { "nope": [1] } }) as any;
  assert.equal(r.ok, false);
  assert.equal(r.code, "EXPR_INVALID");
  assert.match(r.message, /Unknown operator "nope"/);
  assert.match(r.message, /Operators: .*\bcat \(/);
  const arity = tryExpression(doc, null, priya, { expression: { "not": [1, 2] } }) as any;
  assert.match(arity.message, /"not" takes 1 argument/);
  assert.equal(tryExpression(doc, null, priya, { expression: { "+": [1, 2] } }), null, "a good one waits for the data");
});

test("an unknown record is named, with the records there are", () => {
  const r = tryExpression(doc, null, priya, { expression: { "var": "row.id" }, record: "nothing" }) as any;
  assert.equal(r.code, "UNKNOWN_RECORD");
  assert.match(r.message, /records: .*entry/);
});

test("once, with the person, params and the sample data's clock", async () => {
  const r = tryExpression(doc, await snap(priya), priya, { expression: { "cat": [{ "var": "user.name" }, " ", { "var": "params.n" }, " ", { "var": "$now" }] }, params: { n: 3 } }) as any;
  assert.equal(r.ok, true);
  assert.equal(r.data.value, "Priya Shah 3 2026-11-12T10:00:00Z");
});

test("for each row the person sees, with derived values and related rows", async () => {
  const expr = { "cat": [{ "var": "row.amount" }, "|", { "count": [{ "related": "entry_project_id" }] }] };
  const mine = tryExpression(doc, await snap(priya), priya, { expression: expr, record: "entry" }) as any;
  assert.equal(mine.ok, true);
  assert.deepEqual(mine.data.values.map((v: any) => v.row).sort(), ["e1", "e2"], "only the rows Priya may see");
  assert.equal(mine.data.values.find((v: any) => v.row === "e1").value, "180|1", "derived amount, and its project through the relationship");
  const all = tryExpression(doc, await snap(morgan), morgan, { expression: expr, record: "entry", limit: 2 }) as any;
  assert.equal(all.data.rows, 3);
  assert.equal(all.data.values.length, 2);
  assert.equal(all.data.shown, 2);
});
