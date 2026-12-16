/* The change card's words: what one version adds, changes and removes, and
   where the preview shows it. */
import test from "node:test";
import assert from "node:assert/strict";
import { apply, describeChanges } from "../src/index.mjs";
import { demoDefinition } from "./fixtures/demo.mjs";

test("a new notice on a screen, a new field and a removed action read as plain words, and Show me goes to the screen", () => {
  const before = demoDefinition();
  let after = apply(before, "addField", { record: "entry", field: { name: "ticket", required: false } });
  const screen = after.extensions["umf.ux"].screens.find((s) => s.id === "entries");
  after = apply(after, "putScreen", { ...screen, regions: [{ id: "remind", kind: "notice", title: "Submit your week by Friday", tone: "info" }, ...screen.regions] });
  after = apply(after, "removeAction", { id: "delete-entry" });
  const { items, show } = describeChanges(before, after);
  const words = items.map((x) => `${x.change} ${x.what}`);
  assert.ok(words.includes("added the field “ticket” on Entry"), words.join("\n"));
  assert.ok(words.includes("added a notice “Submit your week by Friday” on “My time”"), words.join("\n"));
  assert.ok(words.includes("removed the action “Delete”"), words.join("\n"));
  assert.deepEqual(show, { screen: "entries", regions: { remind: "added" } });
});

test("the same definition has no changes, and a change only to sample rows says so without a screen", () => {
  const doc = demoDefinition();
  assert.deepEqual(describeChanges(doc, doc), { items: [], show: null });
  const rows = doc.extensions["umf.app"].samples.records.find((s) => s.record.element === "project").rows;
  const more = apply(doc, "setSamples", { record: "project", rows: [...rows, { id: "p9", name: "New work", rate: 100 }] });
  const { items, show } = describeChanges(doc, more);
  assert.equal(show, null);
  assert.deepEqual(items.map((x) => [x.change, x.area]), [["changed", "samples"]]);
});

test("a region with no title is named by its kind, and by its id only when that says more", () => {
  const before = demoDefinition();
  const screen = before.extensions["umf.ux"].screens.find((s) => s.id === "entries");
  const after = apply(before, "putScreen", { ...screen, regions: [{ id: "notice", kind: "notice", tone: "info", body: "Two" }, { id: "friday-reminder", kind: "notice", tone: "info", body: "Three" }, ...screen.regions] });
  const words = describeChanges(before, after).items.map((x) => x.what);
  assert.ok(words.includes("a notice on “My time”"), words.join("\n"));
  assert.ok(words.includes("a notice (friday reminder) on “My time”"), words.join("\n"));
});

test("a screen whose title is worked out per row is named by its id, never as an object", () => {
  const before = demoDefinition();
  const title = { language: "umf.app.expr", version: "1", expression: JSON.stringify({ var: "record.name" }), references: [] };
  const withTitle = structuredClone(before);
  withTitle.extensions["umf.ux"].screens.find((s) => s.id === "entries").title = title;
  const after = structuredClone(withTitle);
  const screen = after.extensions["umf.ux"].screens.find((s) => s.id === "entries");
  screen.regions = [{ id: "remind", kind: "notice", title, tone: "info" }, ...screen.regions];
  const words = describeChanges(withTitle, after).items.map((x) => `${x.change} ${x.what}`);
  assert.ok(words.includes("added a notice (remind) on “entries”"), words.join("\n"));
  assert.ok(!words.some((w) => w.includes("[object Object]")), words.join("\n"));
});
