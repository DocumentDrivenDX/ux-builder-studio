/* The sharing apps had before it was kept on Batten (each app's access.json) is
   brought in once: the studio's server registers each app with its owner and team,
   and shares it as the file said. The file is kept, renamed access.imported.json.
   An app with no file was made before sign-in: everyone uses it, any builder changes it. */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-sharing-"));
const { useMemoryRecords } = await import("./records-memory.ts");
const records = useMemoryRecords();
const { configureAccount } = await import("../server/account.ts");
const { fresh, useRecords } = await import("../server/records.ts");
const { readAccess } = await import("../server/access.ts");
const { importSharing, registerApp, unregisterApp } = await import("../server/sharing.ts");

configureAccount({ solo: false, name: "Sample organisation" });
useRecords(true);
const dir = (id: string) => join(process.env.STUDIO_DATA_DIR!, "apps", id);

test("each app's access.json is brought in once, and kept", async () => {
  await fresh();
  assert.equal((await records.run("priya", "create-team", { id: "lit", name: "Litigation" })).ok, true);
  await fresh();
  mkdirSync(dir("app.old"), { recursive: true });
  writeFileSync(join(dir("app.old"), "access.json"), JSON.stringify({ owner: "Priya.Shah@harborvale.example", editors: ["group:litigation"], users: ["everyone", "not a principal"], roles: { approver: ["group:finance"] }, team: "lit" }));
  mkdirSync(dir("app.gone-team"), { recursive: true });
  writeFileSync(join(dir("app.gone-team"), "access.json"), JSON.stringify({ owner: "sam.okafor@harborvale.example", editors: [], users: [], team: "no-such-team" }));
  mkdirSync(dir("app.legacy"), { recursive: true });

  const r = await importSharing(["app.old", "app.gone-team", "app.legacy"]);
  assert.deepEqual(r.imported, ["app.old", "app.gone-team", "app.legacy"]);
  assert.deepEqual(readAccess("app.old"), { owner: "priya.shah@harborvale.example", editors: ["group:litigation"], users: ["everyone"], roles: { approver: ["group:finance"] }, team: "lit" });
  assert.deepEqual(readAccess("app.gone-team"), { owner: "sam.okafor@harborvale.example", editors: [], users: [] }, "a team the records don't know is left out");
  assert.deepEqual(readAccess("app.legacy"), { owner: null, editors: ["everyone"], users: ["everyone"] });
  assert.ok(!existsSync(join(dir("app.old"), "access.json")) && existsSync(join(dir("app.old"), "access.imported.json")), "the file is kept, renamed");
  assert.deepEqual((await importSharing(["app.old", "app.gone-team", "app.legacy"])).imported, [], "only once");
  assert.equal((await records.run("priya", "remove-team", { target: "lit" })).ok, false, "a team with apps isn't removed");
});

test("the server registers the apps it makes and forgets those it removes", async () => {
  await registerApp("app.new", { owner: "Jordan.Lee@harborvale.example", team: null });
  assert.deepEqual(readAccess("app.new"), { owner: "jordan.lee@harborvale.example", editors: [], users: [] });
  await unregisterApp("app.old");
  assert.deepEqual(readAccess("app.old"), { owner: null, editors: [], users: [] }, "an app the records don't have is no one's to use");
  assert.equal((await records.run("priya", "remove-team", { target: "lit" })).ok, true, "with its app gone, the team can go");
  await assert.rejects(registerApp("app.new", { owner: "x@y", team: null }), "an app is registered once");
});
