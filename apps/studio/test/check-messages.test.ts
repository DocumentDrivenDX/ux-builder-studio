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
