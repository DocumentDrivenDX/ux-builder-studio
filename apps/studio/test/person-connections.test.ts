/* People connecting their own accounts (umf.connect oauth2-user): a person
   who hasn't connected is asked to; connecting is OAuth 2 authorization code
   with PKCE, to a stand-in service here; calls then go out with that person's
   own token, refreshed when it runs out, and never with anyone else's. On
   sample data nobody signs in. Nothing in the studio knows the service. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, connectorHandlers, indexDefinition, memoryStore, readSnapshot, runAction, runChecks } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "uxbs-person-"));
const { resetSecretStore, secretStore } = await import("../server/host.ts");
resetSecretStore();
const { personTokens, startConnect, finishConnect, connectionsFor, disconnect } = await import("../server/person-connections.ts");

const v = (n: string) => ({ var: n });
const codes = new Map<string, { challenge: string; who: string }>();
const issued = new Map<string, string>(); // access token -> person
let refreshes = 0;
let expiresIn = 3600;
const service = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let body = "";
  for await (const ch of req) body += ch;
  const form = new URLSearchParams(body);
  if (url.pathname === "/token") {
    if (form.get("client_id") !== "client-1" || form.get("client_secret") !== "s3cret") { res.writeHead(401).end("{}"); return; }
    if (form.get("grant_type") === "authorization_code") {
      const c = codes.get(form.get("code") ?? "");
      const ok = c && createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") === c.challenge;
      if (!ok) { res.writeHead(400).end(JSON.stringify({ error: "invalid_grant" })); return; }
      codes.delete(form.get("code")!);
      issued.set(`at-${c!.who}-1`, c!.who);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: `at-${c!.who}-1`, refresh_token: `rt-${c!.who}`, expires_in: expiresIn }));
      return;
    }
    if (form.get("grant_type") === "refresh_token") {
      const who = (form.get("refresh_token") ?? "").replace(/^rt-/, "");
      if (who === "revoked") { res.writeHead(400).end(JSON.stringify({ error: "invalid_grant" })); return; }
      refreshes++;
      issued.set(`at-${who}-${refreshes + 1}`, who);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: `at-${who}-${refreshes + 1}`, expires_in: 3600 }));
      return;
    }
  }
  if (url.pathname === "/events") {
    const who = issued.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
    if (!who) { res.writeHead(401).end("{}"); return; }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ items: [{ id: `${who}-e1`, summary: `${who}'s meeting`, start: { dateTime: "2026-12-08T15:00:00Z" }, end: { dateTime: "2026-12-08T16:00:00Z" } }] }));
    return;
  }
  res.writeHead(404).end("{}");
});
await new Promise<void>((r) => service.listen(0, "127.0.0.1", () => r()));
const base = `http://127.0.0.1:${(service.address() as any).port}`;

function build() {
  let doc: any = starterDefinition({ id: "app.person-test", name: "Calendar" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "meeting", title: "Meeting", fields: [{ name: "title" }, { name: "starts", type: "datetime" }, { name: "hours", type: "hours" }, { name: "owner", type: "email" }] }],
    ["putSecret", { id: "calendar-client-secret", title: "Calendar client secret" }],
    ["putConnection", { id: "calendar", title: "Calendar", baseUrl: base, auth: { kind: "oauth2-user", authorizeUrl: `${base}/authorize`, tokenUrl: `${base}/token`, clientId: "client-1", secret: "calendar-client-secret", scopes: ["calendar.readonly"], params: { access_type: "offline" } }, operations: [
      { id: "events", path: "/events", items: "/items", sample: { body: { items: [{ id: "s1", summary: "Sample meeting", start: { dateTime: "2026-12-08T15:00:00Z" }, end: { dateTime: "2026-12-08T15:30:00Z" } }] } } },
    ] }],
    ["putImport", { id: "my-meetings", connection: "calendar", operation: "events", record: "meeting", key: "id", map: {
      id: v("item.id"), title: v("item.summary"), starts: v("item.start.dateTime"), hours: { hours: [v("item.start.dateTime"), v("item.end.dateTime")] }, owner: v("user.email"),
    } }],
    ["addConnectorAction", { id: "bring-meetings", name: "Bring in my meetings", record: "meeting", run: "import:my-meetings", roles: ["member"] }],
    ["setIdentities", { identities: [{ id: "ada", name: "Ada", email: "ada@example.com", roles: ["member"] }], clock: "2026-12-09T12:00:00Z" }],
    ["putCheck", { id: "sample-meetings", title: "Meetings come in on the sample data without signing in", steps: [
      { as: "ada", action: "bring-meetings", params: {} },
      { as: "ada", assert: { "==": [{ count: [{ rows: ["meeting"] }] }, 1] } },
    ] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

const ada = { id: "me", name: "Ada", email: "ada@example.com", roles: ["member"] };
const lin = { id: "me", name: "Lin", email: "lin@example.com", roles: ["member"] };

test("a connection people sign in to with their own account is valid UMF, and runs on samples without signing in", async () => {
  const doc = build();
  assert.deepEqual((await validateDefinition(doc)).errors.map((e: any) => `${e.code} ${e.message}`), []);
  const r = await runChecks(doc, { handlers: connectorHandlers({ mode: "sample" }) });
  assert.equal(r.passed, 1, JSON.stringify(r.checks, null, 1));
});

test("a person connects their own account, and calls go out as them only", async () => {
  const doc = build();
  const idx = indexDefinition(doc);
  const store = memoryStore(idx, []);
  await secretStore().put(doc.id, "calendar-client-secret", "s3cret");
  const handlers = connectorHandlers({ mode: "live", appId: doc.id, secret: (p: string) => secretStore().get(doc.id, p), person: personTokens(doc.id) });

  const first: any = await runAction(idx, store, ada, "bring-meetings", {}, { handlers });
  assert.equal(first.code, "CONNECTOR_SIGN_IN");
  assert.deepEqual(first.connect, { connection: "calendar", title: "Calendar" });
  assert.deepEqual(await connectionsFor(doc.id, doc, ada), [{ id: "calendar", title: "Calendar", connected: false }]);

  // Ada connects: to the service and back, with PKCE.
  const conn = doc.extensions["umf.connect"].connections[0];
  const address = new URL(await startConnect(doc.id, conn, ada, "https://elsewhere.example/steal"));
  assert.equal(address.origin + address.pathname, `${base}/authorize`);
  for (const [k, want] of [["client_id", "client-1"], ["response_type", "code"], ["scope", "calendar.readonly"], ["code_challenge_method", "S256"], ["access_type", "offline"]]) assert.equal(address.searchParams.get(k), want, k);
  codes.set("code-ada", { challenge: address.searchParams.get("code_challenge")!, who: "ada" });
  await assert.rejects(finishConnect({ state: address.searchParams.get("state"), code: "code-ada" }, lin), /someone else/, "only the person who started it can finish it");
  const address2 = new URL(await startConnect(doc.id, conn, ada, "/run/app.person-test"));
  codes.set("code-ada2", { challenge: address2.searchParams.get("code_challenge")!, who: "ada" });
  const back = await finishConnect({ state: address2.searchParams.get("state"), code: "code-ada2" }, ada);
  assert.equal(back, "/run/app.person-test?connected=calendar", "back to a page on the studio, never another site");
  await assert.rejects(finishConnect({ state: address2.searchParams.get("state"), code: "code-ada2" }, ada), /expired or was already used/);

  const ok: any = await runAction(idx, store, ada, "bring-meetings", {}, { handlers });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const rows = (await readSnapshot(idx, store, ada)).records.meeting;
  assert.deepEqual(rows.map((r: any) => [r.title, r.owner, r.hours]), [["ada's meeting", "ada@example.com", 1]]);

  const theirs: any = await runAction(idx, store, lin, "bring-meetings", {}, { handlers });
  assert.equal(theirs.code, "CONNECTOR_SIGN_IN", "Lin is never called with Ada's account");

  // Ada's token runs out: a new one comes from her refresh token.
  const held: any = await personTokens(doc.id).get("calendar", ada);
  await personTokens(doc.id).put("calendar", ada, { ...held, expires_at: Date.now() - 1000 });
  const again: any = await runAction(idx, store, ada, "bring-meetings", {}, { handlers });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(refreshes, 1);
  assert.match((await personTokens(doc.id).get("calendar", ada))!.access_token!, /^at-ada-2$/);

  // A refresh token the service no longer takes: the person connects again.
  await personTokens(doc.id).put("calendar", ada, { refresh_token: "rt-revoked", expires_at: Date.now() - 1000 });
  const revoked: any = await runAction(idx, store, ada, "bring-meetings", {}, { handlers });
  assert.equal(revoked.code, "CONNECTOR_SIGN_IN");
  assert.equal(await personTokens(doc.id).get("calendar", ada), null);

  await personTokens(doc.id).put("calendar", ada, held);
  await disconnect(doc.id, "calendar", ada);
  assert.deepEqual(await connectionsFor(doc.id, doc, ada), [{ id: "calendar", title: "Calendar", connected: false }]);
  assert.equal(JSON.stringify(doc).includes("s3cret"), false);
});

test("a schedule can't call a service people sign in to with their own account", async () => {
  let doc: any = build();
  doc = apply(doc, "putSchedule", { id: "nightly", title: "Nightly", when: "0 2 * * *", timezone: "UTC", action: "bring-meetings", role: "member" });
  const found = (await validateDefinition(doc)).errors.map((e: any) => e.code);
  assert.ok(found.includes("APP_SCHEDULE_PERSON"), found.join(", "));
});

test.after(() => service.close());
