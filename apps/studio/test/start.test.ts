/* The guided start: examples to start from, and the four steps ahead. */
import test from "node:test";
import assert from "node:assert/strict";
import { examplesFor, exampleMeta, START_STEPS } from "../src/start.ts";

test("reporting examples appear only for people who may read the data catalog", () => {
  assert.deepEqual(examplesFor(false).map((e) => e.id), ["weekly-time", "request-approve"]);
  assert.deepEqual(examplesFor(true).map((e) => e.id), ["weekly-time", "request-approve", "report-table"]);
});

test("each example says what kind of app it makes, and gives the App Expert a description to plan from", () => {
  assert.equal(exampleMeta(examplesFor(true)[2]), "Reporting on our data · 2 screens");
  for (const e of examplesFor(true)) assert.ok(e.prompt.length > 60, e.id);
});

test("the four steps run from describing the app to sharing it", () => {
  assert.deepEqual(START_STEPS.map((s) => s.title), ["Describe", "Review the plan", "Try it as each person", "Share"]);
});
