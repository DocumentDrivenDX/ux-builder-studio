/* Two changes to one app at the same moment both land, in order: neither is lost.
   The data folder is set before the app store loads (it reads it once), so the
   test never touches the studio's own catalog. */
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.STUDIO_PG_MEMORY = "1";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-concurrency-"));
const { applyOperations, createAppRecord, getApp, listApps, onAppChange } = await import("../server/apps.ts");

test("concurrent look changes are applied one after the other", async () => {
  await createAppRecord({ id: "app.concurrency", name: "Concurrency" });
  await Promise.all([
    applyOperations("app.concurrency", [{ op: "setLook", args: { theme: "synaptiq" } }]),
    applyOperations("app.concurrency", [{ op: "setLook", args: { appearance: "dark" } }]),
  ]);
  const { definition, history } = await getApp("app.concurrency");
  assert.equal(definition.extensions["umf.ux"].look.theme, "synaptiq");
  assert.equal(definition.extensions["umf.ux"].look.appearance, "dark");
  assert.equal(history.length, 3);
});

test("a new app is shared before anyone can see it, and can be made again after a write that failed", async () => {
  const { readAccess } = await import("../server/access.ts");
  const id = "app.again", at = join(process.env.STUDIO_DATA_DIR!, "apps", id);
  const access = { owner: "ada@example.com", editors: [], users: [] };
  const seen: unknown[] = [];
  const off = onAppChange((e) => { if (e.appId === id) { seen.push(readAccess(id)); throw new Error("a listener's own trouble"); } });
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "history.json"), "[]", { mode: 0o444 });
  await assert.rejects(createAppRecord({ id, name: "Again", access }));
  assert.ok(!listApps().some((a) => a.id === id), "nothing of it shows");
  assert.deepEqual(seen, []);
  chmodSync(join(at, "history.json"), 0o644);
  assert.equal((await createAppRecord({ id, name: "Again", access })).version, 1);
  off();
  assert.deepEqual(seen, [access]);
  // Two at once: one is made, and the other doesn't take its sharing over.
  const both = await Promise.allSettled(["ada@example.com", "bo@example.com"].map((owner) => createAppRecord({ id: "app.twice", name: "Twice", access: { ...access, owner } })));
  assert.deepEqual(both.map((r) => r.status), ["fulfilled", "rejected"]);
  assert.equal(readAccess("app.twice").owner, "ada@example.com");
});
