/* The report on moving Timesheets to UMF's app vocabulary stays in step with the app. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP, build, DOC, RECORDED, recordedText, withTables } from "../migration/report.mjs";
import { classify } from "../migration/classify.mjs";
import { evaluate2, plain } from "../migration/expr2.mjs";

const again = "run node packages/app-definition/migration/report.mjs --write";
const report = await build();

test("every rule of the app has a place, and every rewrite keeps to the forms its place allows", () => {
  assert.deepEqual(report.classes.problems, []);
  assert.deepEqual(report.classes.policies.cyclesWithMemberships, []);
});

test("the rewritten rules answer as today's do", () => {
  assert.ok(report.rewrites.compared > 1000);
  assert.deepEqual(report.rewrites.wrong, []);
});

test("the record and the document's tables are up to date", () => {
  assert.ok(readFileSync(RECORDED, "utf8") === recordedText(report), `timesheets.json is out of date: ${again}`);
  const doc = readFileSync(DOC, "utf8");
  assert.ok(withTables(doc, report) === doc, `docs/umf-app-change-report.md is out of date: ${again}`);
});

test("the document's prose gives the same numbers as its tables", () => {
  const doc = readFileSync(DOC, "utf8").replace(/\s+/g, " ");
  const { counts, classes, rewrites, actions } = report;
  const total = (k) => Object.values(counts[k]).reduce((a, b) => a + b, 0);
  const changed = Object.values(actions.changed).reduce((n, x) => n + x.count, 0);
  const route = (r) => classes.preconditions.filter((p) => p.route === r).length;
  for (const s of [
    `${counts.access.database} of ${total("access")} access rules`, `${counts.actions.handler} of ${total("actions")} actions need a handler`,
    `${counts.preconditions.handler} of the ${total("preconditions")} preconditions`, `${rewrites.compared.toLocaleString("en-US")} evaluations`,
    `Of the ${actions.compared} recorded calls, ${changed} end`, `Move ${route("constraint")} preconditions to constraints`, `The ${route("assert")} marked \`assert\``,
  ]) assert.ok(doc.includes(s), `the document no longer says "${s}"`);
  assert.equal(classes.access.filter((a) => !a.asWritten && a.category === "database").length, 6);
  assert.equal(route("row-rule"), 3);
  assert.equal(route("bind"), 4);
  assert.equal(classes.preconditions.filter((p) => p.outside.includes("`in` with `user.roles` as the list")).length, 6);
  // "Nobody gains or loses a row", and the expression changes alter nothing.
  for (const p of Object.values(report.people)) assert.deepEqual([p.rows, p.expressions.shown, p.expressions.values], [{}, {}, {}]);
  // No call moves between accepted and refused.
  assert.ok(Object.keys(actions.changed).every((k) => !/(: | → )ok/.test(k)));
});

test("a rule the plan doesn't know is reported", () => {
  const doc = JSON.parse(readFileSync(APP, "utf8"));
  const action = doc.modules[0].extensions["umf.actions"].actions.find((a) => a.id === "add-task");
  action.preconditions.push({ ...action.preconditions[0], id: "new", failure: { code: "NEW", message: "New" } });
  assert.deepEqual(classify(doc).problems, ["add-task NEW: has no route"]);
});

test("version 2 expressions follow the contract where they differ from version 1", () => {
  const at = (tree) => plain(evaluate2(tree, { $now: "2026-11-25T15:00:00Z", user: { key: "a" } }));
  const refuses = (tree, code) => assert.throws(() => at(tree), (e) => e.code === code);
  assert.equal(at({ "==": [{ "+": [0.1, 0.2] }, 0.3] }), true); // C-1
  refuses({ var: "nope.x" }, "EXPR_INVALID"); // C-2
  assert.equal(at({ var: ["user.none", "x"] }), "x");
  refuses({ "==": ["1.0", 1] }, "EXPR_TYPE"); // C-3
  assert.equal(at({ "<": [null, 5] }), null);
  refuses({ and: [[], true] }, "EXPR_TYPE"); // C-4
  assert.equal(at({ and: [null, false] }), false);
  assert.equal(at({ in: [null, "a null b"] }), null); // C-5
  refuses({ "+": ["abc", 1] }, "EXPR_TYPE"); // C-6
  assert.equal(at({ round: [-2.5] }), -3); // C-7
  assert.equal(at({ round: [{ "/": [2, 3] }, 3] }), 0.667);
  refuses({ max: [["a", 1]] }, "EXPR_TYPE"); // C-8
  assert.deepEqual(at({ distinct: [["[x", "[x", "y"]] }), ["[x", "y"]); // C-9
  assert.equal(at({ cat: [1.5, " ", 2, null, true] }), "1.5 2true"); // C-10
  refuses({ "start-of-week": ["Nov"] }, "EXPR_TYPE"); // C-13
  assert.equal(at({ "start-of-week": [{ today: [] }] }), "2026-11-23");
});
