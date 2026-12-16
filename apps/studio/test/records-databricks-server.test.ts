/* The studio's server and page with the records host inside the Databricks App
   (STUDIO_RECORDS_HOST=batten-databricks), without a workspace:

   - the server reads its records as itself there, as the host's companion (SD-023): over
     the host's private socket, with the token the host writes beside it;
   - with the flag off it does what it did: a records URL is read over Batten's local
     session, and no URL is "started without one";
   - a new store with no admin gets the first admins the studio names, seeded by the
     server (the records' seed-admin action, which only the server may run);
   - the page signs in to the records host by the forwarded identity: no local session,
     and a person the roster doesn't name is told why (SD-022). */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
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

test("on Databricks the server calls its records host as its companion, over the host's socket with the host's token (SD-023)", async () => {
  // A stand-in for Batten's companion socket: a fresh token per start, written beside the socket.
  const dir = mkdtempSync(join(tmpdir(), "companion-"));
  const socket = join(dir, "studio-server.sock");
  let token = "first-token";
  const seen: Array<{ path: string; auth: string; forwarded: boolean }> = [];
  writeFileSync(join(dir, "studio-server.token"), token + "\n", { mode: 0o600 });
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      seen.push({ path: req.url ?? "", auth: String(req.headers.authorization ?? ""), forwarded: Object.keys(req.headers).some((h) => h.startsWith("x-forwarded-")) });
      if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401, { "content-type": "application/json" }); res.end(JSON.stringify({ status: "denied", code: "unauthenticated" })); return; }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "succeeded", invocation: "i1", code: null, result: { records: { studio_admin: [{ id: "a1", principal: "group:admins" }] }, echo: JSON.parse(body) } }));
    });
  });
  await new Promise<void>((r) => server.listen(socket, r));
  try {
    records.configureRecords(null);
    await withEnv({ STUDIO_RECORDS_HOST: "batten-databricks", STUDIO_RECORDS_COMPANION_SOCKET: socket, STUDIO_RECORDS_DOWN: undefined }, async () => {
      records.useRecords(true);
      assert.equal(records.recordsInUse(), true);
      assert.equal(records.recordsUnavailableReason(), null);
      await records.fresh();
      assert.deepEqual(records.rowsOf("studio_admin"), [{ id: "a1", principal: "group:admins" }], "the server reads its records as itself");
      assert.deepEqual(seen.at(-1), { path: "/api/operations/snapshot", auth: "Bearer first-token", forwarded: false });
      // The host restarted: a new token. The server is refused once, reads it again, and goes on.
      token = "second-token";
      writeFileSync(join(dir, "studio-server.token"), token, { mode: 0o600 });
      await records.fresh();
      assert.deepEqual(seen.slice(-2).map((x) => x.auth), ["Bearer first-token", "Bearer second-token"]);
      await assert.rejects(records.companionTransport(socket).send("casey", "snapshot", "{}"), /only as itself/);
    });
    records.configureRecords(null);
    await withEnv({ STUDIO_RECORDS_HOST: "batten-databricks", STUDIO_RECORDS_DOWN: "The studio's records host stopped (exit 2)" }, () => {
      records.useRecords(true);
      assert.equal(records.recordsInUse(), false, "a records host that didn't start is said, not called");
      assert.equal(records.recordsUnavailableReason(), "The studio's records host stopped (exit 2)");
    });
    await assert.rejects(records.companionTransport(join(dir, "none", "studio-server.sock")).send("studio-server", "snapshot", "{}"), /hasn't opened its way in/);
  } finally {
    server.close();
    records.configureRecords(null);
    records.useRecords(false);
  }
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
