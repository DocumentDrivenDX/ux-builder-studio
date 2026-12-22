/* What the App Expert's change sets are refused for, and what they are not:
   the order of operations within one change set doesn't matter where the
   whole result is checked anyway, and an action button on a screen some roles
   can't use is offered to those who may (as the runtime does), not refused.
   A sample value too large for its field is refused with the field named. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { apply } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

const build = (ops: Array<[string, any]>) => ops.reduce((doc: any, [op, args]) => apply(doc, op, args), starterDefinition({ id: "app.change-order", name: "Deals" }));
const codes = async (doc: any) => (await validateDefinition(doc)).errors.map((e: any) => e.code);

test("a persona may name a role the same change set adds after it; one never added is refused with the whole change", async () => {
  const doc = build([
    ["setProduct", { summary: "Deals", personas: [{ name: "Seller", role: "seller" }] }],
    ["addRole", { id: "seller", name: "Seller" }],
  ]);
  assert.deepEqual(doc.extensions["umf.app"].product.personas, [{ name: "Seller", role: "seller" }]);
  assert.ok(!(await codes(doc)).includes("APP_ROLE_UNKNOWN"));
  const never = build([["setProduct", { personas: [{ name: "Ghost", role: "nobody" }] }]]);
  const errors = (await validateDefinition(never)).errors;
  assert.ok(errors.some((e: any) => e.code === "APP_ROLE_UNKNOWN" && /Ghost has role nobody/.test(e.message)), JSON.stringify(errors));
});

const withApprove = (screenRoles: string[] | undefined, placementRoles?: string[]) => build([
  ["addRole", { id: "lead", name: "Lead" }],
  ["addRecord", { id: "deal", fields: [{ name: "title" }, { name: "stage", type: "choice", values: ["open", "won"] }] }],
  ["addAction", { id: "win-deal", record: "deal", kind: "update", set: { stage: "won" }, roles: ["lead"] }],
  ["putScreen", { id: "deals", title: "Deals", pattern: "collection", ...(screenRoles ? { roles: screenRoles } : {}), regions: [{ id: "list", kind: "collection", record: { module: "app", element: "deal" }, columns: [{ field: { module: "app", element: "deal__title" } }],
    rowActions: [{ action: "win-deal", bind: [{ parameter: "target", from: "row" }], ...(placementRoles ? { roles: placementRoles } : {}) }], empty: { title: "No deals" } }] }],
  ["setNavigation", { navigation: [{ id: "deals", label: "Deals", screen: "deals" }] }],
]);

test("an action on a screen some roles can't use is offered to those who may; naming a role that may not, or nobody who may, is refused", async () => {
  assert.ok(!(await codes(withApprove(undefined))).includes("UX_ROLE_ACTION"), "a screen for everyone: the button is the lead's");
  assert.ok(!(await codes(withApprove(["member", "lead"]))).includes("UX_ROLE_ACTION"));
  const named = (await validateDefinition(withApprove(undefined, ["member"]))).errors.find((e: any) => e.code === "UX_ROLE_ACTION");
  assert.match(named?.message ?? "", /names member, who may not run it/);
  const nobody = (await validateDefinition(withApprove(["member"]))).errors.find((e: any) => e.code === "UX_ROLE_ACTION");
  assert.match(nobody?.message ?? "", /offered to nobody/);
});

test("company-sized money fits a new field, and a sample too large for its field is refused by name, not by the database", async () => {
  const doc = build([
    ["addRecord", { id: "account", fields: [{ name: "name" }, { name: "revenue", type: "money", required: false }, { name: "small", type: "money", precision: 6, scale: 2, required: false }] }],
    ["setSamples", { record: "account", rows: [{ id: "a1", name: "Big Health", revenue: 154000000000 }] }],
  ]);
  assert.ok(!(await codes(doc)).includes("APP_SAMPLE_RANGE"));
  const tight = apply(doc, "setSamples", { record: "account", rows: [{ id: "a1", name: "Big Health", small: 154000 }] });
  const e = (await validateDefinition(tight)).errors.find((x: any) => x.code === "APP_SAMPLE_RANGE");
  assert.match(e?.message ?? "", /154000 is too large for account\.small, which holds numbers below 10,000/);
});
