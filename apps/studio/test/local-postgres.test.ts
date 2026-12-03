import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { apply, prepareAppActionGuards, replayRecording } from "@ux-builder/app-definition";
import { compileAppPostgresAction } from "@ux-builder/app-definition/postgres-action";
import TIME_TRACKER from "../fixtures/recordings/time-tracker.json" with { type: "json" };
import { starterDefinition } from "../server/apps.ts";
import { prepareLocalApp } from "../../../packages/app-definition/src/local-postgres-program.mjs";

const doc = replayRecording(
  apply,
  starterDefinition({ id: "app.time-tracker-local", name: TIME_TRACKER.app.name }),
  TIME_TRACKER,
);

test("submit-invoice guard preparation resolves app semantics without changing the declaration", () => {
  const original = JSON.stringify(doc);
  const prepared = prepareAppActionGuards(doc, { module: "app", action: "submit-invoice" });
  assert.deepEqual(prepared.preconditions.map(({ failure }: any) => failure.code), [
    "OWN_INVOICE", "CAN_SUBMIT", "NOT_EMPTY", "RECEIPTS",
  ]);
  assert.deepEqual(prepared.actor.key, { module: "app", element: "person__id" });
  assert.deepEqual(prepared.preconditions[3].expression, {
    "==": [{
      derived: "invoice_missing_receipts",
      expression: {
        count: {
          relationship: { module: "app", id: "expense_invoice_id" },
          record: { module: "app", element: "expense" },
          foreignKey: { module: "app", element: "expense__invoice_id" },
          targetKey: { module: "app", element: "invoice__id" },
          filter: { not: { present: { field: { module: "app", element: "expense__receipt" }, scope: "related" } } },
        },
      },
    }, 0],
  });
  assert.equal(JSON.stringify(doc), original);
  const unknown = structuredClone(doc);
  unknown.modules[0].extensions["umf.actions"].actions.find((a: any) => a.id === "submit-invoice")
    .preconditions[0].rule.language = "unknown";
  assert.throws(() => prepareAppActionGuards(unknown, { module: "app", action: "submit-invoice" }), /Unsupported expression language/);
});

test("submit-invoice compiles as a source-bound PostgreSQL command with the declared codes", () => {
  const source = JSON.stringify(doc);
  const prepared = compileAppPostgresAction(source, { module: "app", action: "submit-invoice" });
  assert.deepEqual(prepared.failureCodes, ["OWN_INVOICE", "CAN_SUBMIT", "NOT_EMPTY", "RECEIPTS"]);
  assert.equal(prepared.operation, "submit-invoice");
  assert.equal(prepared.physical.modules[0].extensions["umf.tables"].tables.length, 6);
  assert.match(prepared.sql, /UPDATE app_data\."invoice"/);
  assert.match(prepared.sql, /FROM app_data\."expense"/);
  assert.match(prepared.sql, /'RECEIPTS'/);
  assert.notEqual(
    prepared.sourceSha256,
    compileAppPostgresAction(source + "\n", { module: "app", action: "submit-invoice" }).sourceSha256,
  );
  assert.equal(JSON.stringify(doc), source);
});

test("local preparation pins the source and admits the complete recorded action inventory", () => {
  const source = JSON.stringify(doc);
  const prepared = prepareLocalApp(source);
  const actions = doc.modules[0].extensions["umf.actions"].actions.map(({ id }: { id: string }) => id);
  assert.deepEqual(prepared.operations, actions);
  assert.equal(prepared.records.length, 6);
  assert.equal(prepared.sourceSha256, createHash("sha256").update(source).digest("hex"));
  assert.equal(JSON.stringify(doc), source);
});
