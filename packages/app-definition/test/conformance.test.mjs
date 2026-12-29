/* The answers recorded for the Python engine are what this engine answers today. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recorded } from "../conformance/record.mjs";
import { EXPRESSIONS } from "../conformance/expressions.mjs";
import { OPERATORS } from "../src/index.mjs";

test("the recorded answers are up to date (node packages/app-definition/conformance/record.mjs)", async () => {
  for (const [name, text] of Object.entries(await recorded())) {
    assert.ok(readFileSync(new URL(`../conformance/${name}`, import.meta.url), "utf8") === text, `conformance/${name} is out of date`);
  }
});

test("the expression cases use every operator", () => {
  const used = new Set();
  const walk = (n) => { if (Array.isArray(n)) n.forEach(walk); else if (n && typeof n === "object") for (const [k, x] of Object.entries(n)) { used.add(k); walk(x); } };
  EXPRESSIONS.forEach(([tree]) => walk(tree));
  assert.deepEqual(Object.keys(OPERATORS).filter((op) => !used.has(op)), []);
});
