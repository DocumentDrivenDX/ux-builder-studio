/* A check whose assertion fails says which part didn't hold and what its
   sides came to, so the App Expert can tell a wrong app from a wrong
   expectation without guessing. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, runChecks } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";

test("a failed assertion names the part that failed and the values compared", async () => {
  let doc: any = starterDefinition({ id: "app.check-msg", name: "Checks" });
  doc = apply(doc, "addRecord", { id: "entry", title: "Entry", fields: [{ name: "hours", type: "hours" }] });
  doc = apply(doc, "setSamples", { record: "entry", rows: [{ id: "e1", hours: 2 }, { id: "e2", hours: 3 }] });
  doc = apply(doc, "setIdentities", { identities: [{ id: "ann", name: "Ann", roles: ["member"] }] });
  doc = apply(doc, "putCheck", { id: "totals", title: "Totals", steps: [{ as: "ann", note: "Two entries, five hours", assert: { and: [{ "==": [{ count: [{ rows: ["entry"] }] }, 2] }, { "==": [{ sum: [{ rows: ["entry"] }, "hours"] }, 6] }] } }] });
  const r: any = await runChecks(doc);
  assert.equal(r.failed, 1);
  assert.equal(r.checks[0].steps[0].message, "Did not hold for Ann: Two entries, five hours (part 2 of 2: 5, not == 6)");
});

test("a failed some or all names the nearest row and the part that failed", async () => {
  let doc: any = starterDefinition({ id: "app.check-msg2", name: "Checks" });
  doc = apply(doc, "addRecord", { id: "entry", title: "Entry", fields: [{ name: "hours", type: "hours" }] });
  doc = apply(doc, "setSamples", { record: "entry", rows: [{ id: "e1", hours: 2 }, { id: "e2", hours: 3 }] });
  doc = apply(doc, "setIdentities", { identities: [{ id: "ann", name: "Ann", roles: ["member"] }] });
  const row = (id: string, hours: number) => ({ and: [{ "==": [{ var: "row.id" }, id] }, { "==": [{ var: "row.hours" }, hours] }] });
  doc = apply(doc, "putCheck", { id: "one", title: "One", steps: [{ as: "ann", assert: { some: [{ rows: ["entry"] }, row("e2", 7.5)] } }] });
  doc = apply(doc, "putCheck", { id: "each", title: "Each", steps: [{ as: "ann", assert: { all: [{ rows: ["entry"] }, { "<": [{ var: "row.hours" }, 3] }] } }] });
  const r: any = await runChecks(doc);
  const msg = (id: string) => r.checks.find((c: any) => c.id === id).steps[0].message;
  assert.equal(msg("one"), 'Did not hold for Ann (none of 2 rows held; nearest, "e2": part 2 of 2: 3, not == 7.5)');
  assert.equal(msg("each"), 'Did not hold for Ann (row "e2": 3, not < 3)');
});

test("a value its vocabulary doesn't allow is refused with the values it does", async () => {
  const { validateDefinition } = await import("../server/umf.ts");
  let doc: any = starterDefinition({ id: "app.check-msg3", name: "Checks" });
  doc = apply(doc, "addRecord", { id: "entry", title: "Entry", fields: [{ name: "hours", type: "hours" }] });
  doc = apply(doc, "putScreen", { id: "home", title: "Home", regions: [{ id: "numbers", kind: "stats", tiles: [{ label: "Hours", value: { sum: [{ rows: ["entry"] }, "hours"] }, format: "duration" }] }] });
  const v: any = await validateDefinition(doc);
  const e = v.errors.find((x: any) => x.path.endsWith("/tiles/0/format"));
  assert.ok(e, JSON.stringify(v.errors));
  assert.match(e.message, /allowed values: "text", "number", "currency", "hours", "percent"$/);
});
