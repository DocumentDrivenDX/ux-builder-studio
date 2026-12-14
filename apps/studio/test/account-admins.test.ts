/* Who runs the organisation when every signed-in person builds ("*"):
   never everyone. The sign-in's admin groups do (on Databricks, the
   workspace's "admins"); with none, the first person to sign in does. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-admins-"));
const { admins, configureAccount, isAdmin, setAdmins } = await import("../server/account.ts");

const person = (email: string, groups: string[] = []) => ({ id: email, name: email, email, groups, builder: true });
const fresh = () => { process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-admins-")); };

test("with every signed-in person a builder and no admin groups, the first to sign in runs the organisation", () => {
  fresh();
  configureAccount({ solo: false, builderGroups: ["*"], name: "Databricks workspace example" });
  assert.deepEqual(admins(), []);
  assert.equal(isAdmin(person("wes@example.com")), true, "the first person becomes the admin");
  assert.deepEqual(admins(), ["user:wes@example.com"]);
  assert.equal(isAdmin(person("someone@example.com")), false, "the next person does not");
});

test("on a Databricks workspace the workspace admins run it, not everyone", () => {
  fresh();
  configureAccount({ solo: false, builderGroups: ["*"], adminGroups: ["admins"], name: "Databricks workspace example" });
  assert.deepEqual(admins(), ["group:admins"]);
  assert.equal(isAdmin(person("someone@example.com", ["users"])), false);
  assert.equal(isAdmin(person("lead@example.com", ["admins"])), true);
});

test("an old list that said everyone is read as no admin, and everyone can't be named again", () => {
  fresh();
  configureAccount({ solo: false, builderGroups: ["*"], name: "Databricks workspace example" });
  writeFileSync(join(process.env.STUDIO_DATA_DIR!, "account.json"), JSON.stringify({ admins: ["everyone"], teams: [] }));
  assert.equal(isAdmin(person("wes@example.com")), true);
  assert.deepEqual(admins(), ["user:wes@example.com"]);
  assert.throws(() => setAdmins(person("wes@example.com"), ["everyone", "user:wes@example.com"]), /can't be an admin/);
});
