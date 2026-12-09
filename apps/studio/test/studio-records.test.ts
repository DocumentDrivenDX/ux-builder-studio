/* The studio's own records (deploy/studio-records.mjs) on Batten's local host.

   The definition must be one Batten's local profile accepts. When Batten's local
   runtime is built (npm run batten:local -- --setup), the records are also run
   on a real Batten host, in a store of their own, and used as the studio uses
   them (src/batten.ts): a person signs in through Batten's local session and
   notes a gap; the host records who noted it and when, whatever the page
   sends; only builders read gaps. */

import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exportBytes } from "@ux-builder/app-definition";
import { prepareLocalApp } from "../../../packages/app-definition/src/local-postgres-program.mjs";
import { STUDIO_PEOPLE, studioRecords } from "../deploy/studio-records.mjs";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const RUNTIME = join(ROOT, "vendor/batten/.cache/approval-runtime/bin/batten");
const runnable = existsSync(RUNTIME) && spawnSync("sh", ["-c", "command -v bun"]).status === 0;

test("the studio's records are an app Batten's local host can run", () => {
  const prepared = prepareLocalApp(exportBytes(studioRecords()));
  assert.deepEqual(prepared.actors.map((a: any) => a.id).sort(), STUDIO_PEOPLE.map((p) => p.id).sort());
});

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer().listen(0, "127.0.0.1", () => {
    const port = (s.address() as { port: number }).port;
    s.close(() => resolve(port));
  }).on("error", reject);
});

test("gaps on a running Batten host: the host records who and when, builders read them", { skip: runnable ? false : "Batten's local runtime isn't built (npm run batten:local -- --setup)", timeout: 300_000 }, async () => {
  const port = await freePort();
  const stores = mkdtempSync(join(tmpdir(), "studio-records-"));
  const host = spawn(process.execPath, [join(ROOT, "scripts/batten-local.mjs"), "--studio", "--port", String(port)], {
    env: { ...process.env, STUDIO_BATTEN_STORES: stores },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let errors = "";
  host.stderr.on("data", (d) => { errors += d; });
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let up = false; !up;) {
      if (host.exitCode !== null) assert.fail(`the Batten host stopped: ${errors}`);
      up = await fetch(`${base}/api/session`).then((r) => r.ok, () => false);
      if (!up) await new Promise((r) => setTimeout(r, 500));
    }
    const as = async (person: string) => {
      const res = await fetch(`${base}/api/local-session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ actor: person }) });
      assert.equal(res.status, 200, `signing in ${person}`);
      const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      return async (op: string, inputs: Record<string, unknown>) => {
        const r = await fetch(`${base}/api/operations/${op}`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie }, body: JSON.stringify({ inputs, ...(op === "snapshot" ? {} : { key: crypto.randomUUID() }) }) });
        return r.json() as Promise<any>;
      };
    };
    const gap = { need: "Send a weekly email", why: "Apps can't send email yet", service: "notify" };

    const casey = await as("casey");
    const before = Date.now();
    const noted = await casey("note-gap", { id: crypto.randomUUID(), ...gap });
    assert.equal(noted.status, "succeeded", JSON.stringify(noted));
    const forged = await casey("note-gap", { id: crypto.randomUUID(), ...gap, by: "alex.morgan@harborvale.example", at: "2020-01-01T00:00:00Z" });
    assert.equal(forged.status, "succeeded", JSON.stringify(forged));
    assert.equal((await casey("note-gap", { id: crypto.randomUUID(), need: "", why: "why" })).status, "precondition_failed");
    assert.deepEqual((await casey("snapshot", {})).result.records.gap, [], "a person who doesn't build sees no gaps");

    const owner = await as("owner");
    const seen = (await owner("snapshot", {})).result.records.gap;
    assert.deepEqual(seen.map((g: any) => g.by), ["casey.brooks@harborvale.example", "casey.brooks@harborvale.example"], "a 'by' the page sends is ignored");
    for (const g of seen) assert.ok(Date.parse(g.at) >= before - 1000 && Date.parse(g.at) <= Date.now() + 1000, `noted at ${g.at}: the host's clock, not the page's`);
  } finally {
    host.kill("SIGTERM");
    await new Promise((r) => host.once("exit", r));
    rmSync(stores, { recursive: true, force: true });
  }
});
