/* The sharing apps had before it was kept on Batten (each app's access.json) is
   brought in once: the studio's server registers each app with its owner and team,
   and shares it as the file said. The file is kept, renamed access.imported.json.
   An app whose file is missing or damaged has no owner, and is closed until an admin names one. */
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
  assert.deepEqual(readAccess("app.legacy"), { owner: null, editors: [], users: [] });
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

test("an app with no owner is closed to everyone, however it is shared, until an admin names one", async () => {
  const { canEdit, canShare, canUse } = await import("../server/access.ts");
  const { channelsOpenTo } = await import("../server/releases.ts");
  mkdirSync(dir("app.damaged"), { recursive: true });
  writeFileSync(join(dir("app.damaged"), "access.json"), '{"owner":"priya.shah@harborvale.example","users":["every');
  await importSharing(["app.damaged"]);
  assert.ok(existsSync(join(dir("app.damaged"), "access.json")), "the damaged file is kept as it was");
  // As apps brought in before this rule were: nobody's, and everyone's to change.
  for (const as of ["editor", "user"]) assert.equal((await records.run("studio-server", "share-app", { id: `d-${as}`, app: "app.damaged", principal: "everyone", as })).ok, true);
  await fresh();
  const who = (email: string, groups: string[]) => ({ id: email, name: email, email, groups, builder: true });
  const jordan = who("jordan.lee@harborvale.example", ["hr"]), admin = who("alex.morgan@harborvale.example", ["studio-builders"]);
  const state = { releases: [], channels: { alpha: null, beta: null, ga: null }, groups: { alpha: ["everyone"], beta: [] } } as any;
  const can = (u: any) => { const a = readAccess("app.damaged"); return [canUse(u, a), canEdit(u, a), canShare(u, a), channelsOpenTo(u, a, state).length]; };
  assert.deepEqual(can(jordan), [false, false, false, 0]);
  assert.deepEqual(can(admin), [false, false, true, 0], "an admin may only name its owner");
  assert.equal((await records.run("casey", "give-app", { target: "app.damaged", owner: "casey.brooks@harborvale.example" })).ok, false);
  assert.equal((await records.run("alex", "give-app", { target: "app.damaged", owner: "priya.shah@harborvale.example" })).ok, true);
  await fresh();
  assert.deepEqual(can(jordan).slice(0, 2), [true, true], "with an owner, its sharing holds again");
});

test("in a studio of one person's, an app with no owner is theirs", async () => {
  configureAccount({ solo: true, name: "Your studio" });
  assert.equal(readAccess("app.legacy").owner, "owner@localhost");
  configureAccount({ solo: false, name: "Sample organisation" });
});
