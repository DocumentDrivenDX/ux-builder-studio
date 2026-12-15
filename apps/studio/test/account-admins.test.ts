/* Who runs the organisation, as the studio server reads it: the admins the
   organisation keeps on Batten (deploy/studio-records.mjs), and the groups the
   sign-in always makes admins (on Databricks, the workspace's "admins"), so
   whoever runs the studio can't be locked out. Never everyone. */
import test from "node:test";
import assert from "node:assert/strict";
import { useMemoryRecords } from "./records-memory.ts";
const { admins, configureAccount, isAdmin } = await import("../server/account.ts");
const { fresh, useRecords } = await import("../server/records.ts");

const person = (email: string, groups: string[] = []) => ({ id: email, name: email, email, groups, builder: true });
const records = useMemoryRecords();
useRecords(true);

test("the admins the organisation keeps run it: the builder groups and the studio's owner to start with", async () => {
  configureAccount({ solo: false, name: "Sample organisation" });
  await fresh();
  assert.deepEqual(admins(), ["group:studio-builders", "user:owner@localhost"]);
  assert.equal(isAdmin(person("alex.morgan@harborvale.example", ["studio-builders"])), true);
  assert.equal(isAdmin(person("casey.brooks@harborvale.example", ["corporate"])), false);
});

test("a change an admin makes on Batten is what the server reads next", async () => {
  assert.equal((await records.run("alex", "add-admin", { id: "partners", principal: "group:partners" })).ok, true);
  assert.equal((await records.run("alex", "remove-admin", { target: "admins-builders" })).ok, true);
  await fresh();
  assert.equal(isAdmin(person("priya.shah@harborvale.example", ["litigation", "studio-builders"])), false, "Priya builds, but no longer runs the organisation");
  assert.equal(isAdmin(person("alex.morgan@harborvale.example", ["partners", "studio-builders"])), true);
});

test("on a Databricks workspace the workspace admins always run it, whatever the list says", async () => {
  configureAccount({ solo: false, adminGroups: ["admins"], name: "Databricks workspace example" });
  assert.equal(isAdmin(person("someone@example.com", ["users"])), false);
  assert.equal(isAdmin(person("lead@example.com", ["admins"])), true);
});

test("everyone who signs in can't be named an admin, and a studio of one person's is theirs", async () => {
  assert.equal((await records.run("alex", "add-admin", { id: "all", principal: "everyone" })).ok, false);
  configureAccount({ solo: true, name: "Your studio" });
  assert.equal(isAdmin(person("anyone@example.com")), true);
});
