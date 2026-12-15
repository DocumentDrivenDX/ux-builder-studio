/* What the app keeps, in plain words: records as sentences, fields as what
   each row has, calculated values and row access in words, and the
   technical view left to say what plain words can't. */
import test from "node:test";
import assert from "node:assert/strict";
import { addDerived, addRecord, expressionWords, indexDefinition, plural, recordWords, updateField } from "../src/index.mjs";
import { demoDefinition } from "./fixtures/demo.mjs";

test("a record's fields read as what each row has", () => {
  const w = recordWords(indexDefinition(demoDefinition()), "entry");
  assert.deepEqual(w.has, [
    "its day: a date",
    "its hours: in hours",
    "its status: draft, submitted or approved",
    "its note: a longer text (optional)",
    "its project",
    "its person",
  ]);
  assert.equal(w.title, "Entry");
  assert.equal(w.plural, "Entries");
  assert.deepEqual(w.madeBy, ["Log time"]);
});

test("calculated values and who sees rows, in words", () => {
  const idx = indexDefinition(demoDefinition());
  assert.equal(recordWords(idx, "project").worksOut[0].words, "the total hours of its entries");
  assert.deepEqual(recordWords(idx, "entry").sees, ["Employees see an entry when its person is the person using the app", "Managers see every entry"]);
  assert.equal(recordWords(idx, "person").sees[0], "Everyone who uses the app sees every person.");
});

test("written descriptions come first, and a record's description becomes its sentence", () => {
  let doc = demoDefinition();
  doc = addRecord(doc, { id: "book", title: "Book", description: "Something a reader has finished", fields: [{ name: "title" }, { name: "rating", type: "integer" }, { name: "lent", type: "boolean" }, { name: "edited_by_reader", type: "boolean", required: false }] });
  doc = updateField(doc, { record: "book", name: "rating", changes: { description: "how much they liked it, 1 to 5" } });
  doc = addDerived(doc, { record: "book", name: "loved", type: "boolean", description: "rated 5", expression: { "==": [{ var: "row.rating" }, 5] } });
  const w = recordWords(indexDefinition(doc), "book");
  assert.equal(w.sentence, "A book is something a reader has finished.");
  assert.ok(w.has.includes("its rating: how much they liked it, 1 to 5"), w.has.join("\n"));
  assert.ok(w.has.includes("whether it is lent"), w.has.join("\n"));
  assert.ok(w.has.includes("whether edited by reader"), w.has.join("\n"));
  assert.deepEqual(w.worksOut.map((d) => [d.title, d.words, d.written]), [["Loved", "rated 5", true]]);
});

test("expressions in words, and null for what can't be said plainly", () => {
  const idx = indexDefinition(demoDefinition());
  const entry = idx.recordById("entry");
  const project = idx.recordById("project");
  assert.equal(expressionWords(idx, entry, { and: [{ "!=": [{ var: "row.note" }, ""] }, { in: [{ var: "row.status" }, ["draft", "submitted"]] }] }), "its note is filled in and its status is “draft” or “submitted”");
  assert.equal(expressionWords(idx, project, { count: [{ filter: [{ related: "entry_project_id" }, { ">": [{ var: "row.hours" }, 8] }] }] }), "the number of its entries where their hours is more than 8");
  assert.equal(expressionWords(idx, entry, { "<": [{ var: "row.day" }, { "start-of-week": [{ today: [] }] }] }), "its day is before the Monday of the week of today");
  assert.equal(expressionWords(idx, entry, { in: ["manager", { var: "user.roles" }] }), "the person using the app is a manager");
  assert.equal(expressionWords(idx, entry, { join: [{ map: [{ related: "entry_project_id" }, { var: "row.name" }] }] }), null);
  assert.equal(expressionWords(idx, entry, { "==": [{ var: "row.nothing" }, 1] }), null, "an unknown field is never guessed");
});

test("plurals", () => {
  assert.deepEqual(["Entry", "Time entry", "Person", "Box", "Day", "Project", "Approval"].map(plural), ["Entries", "Time entries", "People", "Boxes", "Days", "Projects", "Approvals"]);
});
