/* The studio's server and page with the records host inside the Databricks App
   (STUDIO_RECORDS_HOST=batten-databricks), without a workspace:

   - the server can't read its records as itself there until Batten builds companion
     calls (SD-023): it reads none, as with no records host, and says why;
   - with the flag off it does what it did: a records URL is read over Batten's local
     session, and no URL is "started without one";
   - a new store with no admin gets the first admins the studio names, seeded by the
     server (the records' seed-admin action, which only the server may run);
   - the page signs in to the records host by the forwarded identity: no local session,
     and a person the roster doesn't name is told why (SD-022). */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "studio-records-databricks-"));
delete process.env.STUDIO_RECORDS_URL;
delete process.env.STUDIO_RECORDS_HOST;
const records = await import("../server/records.ts");
const { memoryRecords } = await import("./records-memory.ts");
const batten = await import("../src/batten.ts");

const withEnv = async (env: Record<string, string | undefined>, f: () => unknown) => {
  const was = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  try { return await f(); } finally { for (const [k, v] of Object.entries(was)) v === undefined ? delete process.env[k] : (process.env[k] = v); }
};

test("on Databricks the server reads no records until Batten's companion calls exist (SD-023)", async () => {
  records.configureRecords(null);
  await withEnv({ STUDIO_RECORDS_HOST: "batten-databricks", STUDIO_RECORDS_URL: "http://127.0.0.1:1" }, async () => {
    records.useRecords(true);
    assert.equal(records.recordsInUse(), false);
    const why = records.recordsUnavailableReason()!;
    assert.match(why, /SD-023/);
    assert.match(why, /batten\/pull\/156/);
    assert.match(why, /the sign-in's admin groups are the admins/);
    assert.throws(() => records.recordsHost(), /SD-023/);
    await records.fresh(); // reads nothing, refuses nothing
    assert.deepEqual(records.rowsOf("studio_admin"), []);
    await assert.rejects(records.companionTransport().send("studio-server", "snapshot", "{}"), /can't read its records on Databricks yet: .*SD-023/);
  });
});

test("with the flag off the server does what it did", async () => {
  records.configureRecords(null);
  await withEnv({ STUDIO_RECORDS_HOST: undefined, STUDIO_RECORDS_URL: undefined }, () => {
    records.useRecords(true);
    assert.equal(records.recordsInUse(), false);
    assert.equal(records.recordsUnavailableReason(), "Who may use an app is kept on the studio's Batten host, and this studio was started without one");
  });
  records.configureRecords(null);
  await withEnv({ STUDIO_RECORDS_HOST: undefined, STUDIO_RECORDS_URL: "http://127.0.0.1:1" }, () => {
    records.useRecords(true);
    assert.equal(records.recordsInUse(), true, "a records URL is read, over Batten's local session");
    assert.equal(records.recordsUnavailableReason(), null);
  });
  records.configureRecords(null);
  records.useRecords(false);
});

test("only the studio's server seeds admins, and only into a store with none", async () => {
  const host = memoryRecords();
  assert.equal((await host.run("alex", "seed-admin", { id: "s-1", principal: "user:alex.morgan@harborvale.example" })).ok, false, "a person can't run it");
  // A store whose admins are gone, as a new store on Databricks starts: the server sees none.
  const empty: typeof host = {
    async snapshot(actor) { const r = await host.snapshot(actor); return { ...r, studio_admin: (r.studio_admin ?? []).filter((a) => !a.id.startsWith("admins-")) }; },
    run: (actor, action, inputs) => host.run(actor, action, inputs),
  };
  records.configureRecords(empty);
  records.useRecords(true);
  await records.fresh();
  assert.deepEqual(records.rowsOf("studio_admin"), []);
  assert.deepEqual(records.firstAdmins(" user:First@Example.org , group:ops,,"), ["user:First@Example.org", "group:ops"]);
  const seeded = await records.seedFirstAdmins(["user:first@example.org", "everyone", "group:ops"]);
  assert.deepEqual(seeded, ["user:first@example.org", "group:ops"], "one the records refuse is skipped");
  assert.deepEqual(records.rowsOf("studio_admin").map((r) => r.principal).sort(), ["group:ops", "user:first@example.org"]);
  assert.deepEqual(await records.seedFirstAdmins(["user:second@example.org"]), [], "a store with admins is left as it is");
  records.configureRecords(null);
  records.useRecords(false);
});

test("on Databricks the page signs in to the records host by the forwarded identity", async () => {
  const me = { id: "4242", name: "Priya Shah", email: "priya.shah@example.org", groups: [], builder: true };
  const calls: string[] = [];
  let admitted = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (path: string) => {
    calls.push(String(path));
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (!admitted) return reply(403, { status: "denied", code: "denied" });
    if (path === "/api/session") return reply(200, { actor: { id: "4242@7405619521761591", key: "priya.shah@example.org", roles: ["builder"] } });
    if (String(path).startsWith("/api/operations/")) return reply(200, { status: "succeeded", invocation: "i-1", result: { records: { gap: [] } }, code: null });
    return reply(404, {});
  }) as typeof fetch;
  try {
    batten.recordsSignIn("forwarded");
    assert.deepEqual(await batten.snapshot(me), { gap: [] });
    assert.deepEqual(calls, ["/api/session", "/api/operations/snapshot"], "no local session is asked for");
    await batten.signOut();
    assert.equal(calls.includes("/api/logout"), false, "the workspace signs people out");

    admitted = false;
    batten.recordsSignIn("local-session");
    batten.recordsSignIn("forwarded");
    await assert.rejects(batten.snapshot(me), (e: any) => e instanceof batten.BattenError && /doesn't admit priya\.shah@example\.org/.test(e.message) && /SD-022/.test(e.message) && /batten\/pull\/155/.test(e.message));
  } finally {
    globalThis.fetch = realFetch;
    batten.recordsSignIn("local-session");
  }
});
