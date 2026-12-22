/* The app's requirements document: made from the definition (its product
   section, backlog, checks and model), in HELIX's PRD template, with what the
   definition doesn't say listed as gaps rather than made up. */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as d from "../src/index.mjs";
import { demoDefinition } from "./fixtures/demo.mjs";

const HELIX_SECTIONS = ["Summary", "Problem and Goals", "Users and Scope", "Requirements", "Functional Requirements", "Acceptance Test Sketches", "Technical Context", "Constraints, Assumptions, Dependencies", "Risks", "Open Questions", "Success Criteria"];

function described() {
  let doc = demoDefinition();
  doc = d.putCheck(doc, { id: "submit-locks", title: "A submitted entry can't be deleted", steps: [{ as: "ana", action: "log-time", params: { day: "2026-12-07", project_id: "p1", hours: 4, person_id: "ana" }, note: "Ana logs four hours" }, { as: "ana", assert: { ">": [{ count: [{ rows: ["entry"] }] }, 0] }, note: "Ana sees her entry" }] });
  doc = d.setProduct(doc, {
    summary: "A weekly timesheet for the firm.", problem: "Time is missing at month end.", goals: ["Every week is submitted on time"],
    metrics: [{ metric: "Weeks submitted by Monday", target: "90%", method: "Submitted weeks report", basis: "hypothesis" }],
    nonGoals: ["Invoicing"], personas: [{ name: "Billable member", role: "employee", primary: true, who: "Consultant", goals: "Submit fast", painPoints: "Timers" }],
    needs: [{ need: "See my week drafted", importance: "high", confidence: "medium", status: "assumed" }],
    risks: [{ risk: "Nobody uses it", probability: "medium", impact: "high", mitigation: "Pilot with three people" }],
    constraints: [{ kind: "business", text: "Pilot alongside the old tool" }],
  });
  doc = d.putBacklogItem(doc, { id: "fr-log", kind: "requirement", title: "People log time against a project", area: "Weekly review", ref: "FR-1", priority: "now", status: "built", checks: ["submit-locks"] });
  doc = d.putBacklogItem(doc, { id: "fr-approve", kind: "requirement", title: "Managers approve submitted time", area: "Approval", priority: "now", status: "planned", source: "PRD FR-7" });
  doc = d.putBacklogItem(doc, { id: "fr-remind", kind: "requirement", title: "Friday reminders", priority: "next", status: "blocked", blocked: { why: "No mail relay", service: "notifications" } });
  doc = d.putBacklogItem(doc, { id: "fr-export", kind: "requirement", title: "Export to the old tool", priority: "later", status: "dropped" });
  doc = d.putBacklogItem(doc, { id: "q-deadline", kind: "question", title: "When is a week due?", status: "open", assumed: "Monday noon", relates: ["fr-remind"] });
  doc = d.putBacklogItem(doc, { id: "a-calendar", kind: "assumption", title: "Everyone has a work calendar", status: "assumed" });
  doc = d.putBacklogItem(doc, { id: "d-quarter", kind: "decision", title: "Quarter-hour steps", status: "decided", answer: "Matches billing" });
  return doc;
}

test("the document is made from the product section, the backlog and the checks", () => {
  const m = d.prdOf(described(), { version: 7, results: { ran: 1, passed: 1, failed: 0, checks: [{ id: "submit-locks", ok: true }] } });
  assert.equal(m.app.name, "Demo timesheets");
  assert.equal(m.app.revision, 7);
  assert.equal(m.problem, "Time is missing at month end.");
  assert.deepEqual(m.personas.map((p) => [p.name, p.primary, p.role?.name]), [["Billable member", true, "Employee"]]);
  assert.deepEqual(m.requirements.now.map((r) => r.ref), ["FR-1", "FR-7"], "a ref is the item's own, else the one its source names");
  assert.equal(m.requirements.next[0].ref, "FR-8", "else the next free number");
  assert.equal(m.requirements.next[0].blocked.service, "notifications");
  assert.deepEqual(m.requirements.dropped.map((r) => r.title), ["Export to the old tool"]);
  assert.deepEqual(m.subsystems.map((s) => s.name), ["Weekly review", "Approval", "Other requirements"]);
  assert.equal(m.requirements.now[0].checks[0].ok, true);
  assert.deepEqual(m.acceptance[0].requirements.map((r) => r.ref), ["FR-1"]);
  assert.deepEqual(m.questions.map((q) => [q.title, q.assumed, q.blocks]), [["When is a week due?", "Monday noon", ["FR-8"]]]);
  assert.ok(m.assumptions.some((a) => a.text === "Everyone has a work calendar"));
  assert.ok(m.assumptions.some((a) => /assumed Monday noon/.test(a.text)), "an open question's working answer is an assumption");
  assert.deepEqual(m.decisions.map((x) => x.title), ["Quarter-hour steps"]);
  assert.ok(m.dependencies.some((x) => /notifications/.test(x)), "a service requirements wait for is a dependency");
  assert.deepEqual(m.gaps.map((g) => g.section), ["Functional Requirements", "Functional Requirements", "Acceptance Test Sketches"], "only what is missing: a requirement without a subsystem, an FR number made here, a P0 no check proves");
  assert.match(m.gaps[2].what, /FR-7/);
});

test("the Markdown follows HELIX's PRD template, section for section", () => {
  const md = d.prdMarkdown(d.prdOf(described(), { version: 7 }));
  assert.match(md, /^---\nddx:\n  id: prd\n/);
  assert.match(md, /\nkind: product\n/);
  const headings = [...md.matchAll(/^## (.+)$/gm)].map((x) => x[1]);
  for (const s of HELIX_SECTIONS) assert.ok(headings.includes(s), `has ## ${s}`);
  assert.deepEqual(headings.filter((h) => HELIX_SECTIONS.includes(h)), HELIX_SECTIONS, "in HELIX's order");
  for (const s of ["### Problem", "### Goals", "### Success Metrics", "### Non-Goals", "### Primary Persona: Billable member", "### Must Have (P0)", "### Should Have (P1)", "### Nice to Have (P2)", "### Subsystem: Weekly review", "### Constraints", "### Assumptions", "### Dependencies"]) assert.ok(md.includes(`\n${s}\n`), s);
  assert.match(md, /- \*\*FR-1\*\*: People log time against a project/);
  assert.match(md, /\| Weeks submitted by Monday \| 90% \| Submitted weeks report \| hypothesis \|/);
  assert.match(md, /- \[ \] When is a week due\?\. Built meanwhile on: Monday noon\. Blocks FR-8/);
  assert.doesNotMatch(md, /\n{3,}/);
});

test("an app that says little gets a document that says what is missing, and nothing made up", () => {
  const m = d.prdOf(demoDefinition());
  assert.equal(m.problem, null);
  assert.deepEqual(m.personas.map((p) => [p.name, p.fromRoles]), [["Employee", true], ["Manager", true]], "the roles stand in for personas");
  const sections = new Set(m.gaps.map((g) => g.section));
  for (const s of ["Summary", "Problem and Goals", "Users and Scope", "Requirements", "Risks"]) assert.ok(sections.has(s), s);
  const md = d.prdMarkdown(m);
  assert.match(md, /\*Not stated yet: the problem\.\*/);
  assert.match(md, /## What This Document Doesn't Say Yet/);
});

test("setProduct replaces the fields given and removes empty ones; a persona's role is checked with the whole change", () => {
  let doc = d.setProduct(demoDefinition(), { problem: "x", goals: ["a"] });
  doc = d.setProduct(doc, { goals: [] });
  assert.deepEqual(doc.extensions["umf.app"].product, { problem: "x" });
  // The role may come later in the same change set: the app's checks refuse it if it never does (APP_ROLE_UNKNOWN).
  assert.doesNotThrow(() => d.setProduct(doc, { personas: [{ name: "Ghost", role: "nobody" }] }));
  assert.throws(() => d.setProduct(doc, { colour: "red" }), /has no colour/);
  doc = d.setProduct(doc, { problem: "" });
  assert.equal(doc.extensions["umf.app"].product, undefined);
});

test("a requirement's ref is its own: never reused", () => {
  let doc = d.putBacklogItem(demoDefinition(), { id: "a", kind: "requirement", title: "A", ref: "FR-1" });
  assert.throws(() => d.putBacklogItem(doc, { id: "b", kind: "requirement", title: "B", ref: "FR-1" }), /already a's ref/);
  assert.throws(() => d.putBacklogItem(doc, { id: "b", kind: "requirement", title: "B", ref: "fr1" }), /like FR-13/);
  doc = d.putBacklogItem(doc, { id: "a", status: "built" });
  assert.equal(doc.extensions["umf.app"].backlog[0].ref, "FR-1", "changing the item keeps its ref");
});
