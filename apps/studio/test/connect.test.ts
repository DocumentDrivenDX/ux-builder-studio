/* Connections (umf.connect) are configuration: a small app declares a service,
   its secret, an operation with a sample answer, an import into a record and
   the action that runs it, with checks. On sample data the import uses the
   sample; on live data it calls the service (here a local stand-in) with the
   host's secret, and only ever that service's host. Nothing in the studio
   knows the service. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, connectorHandlers, indexDefinition, memoryStore, readSnapshot, runAction, runChecks } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

process.env.STUDIO_DATA_DIR = mkdtempSync(join(tmpdir(), "uxbs-connect-"));
const { resetSecretStore, secretStore } = await import("../server/host.ts");
resetSecretStore();

const v = (n: string) => ({ var: n });
let seen: Array<{ url: string; key: string | undefined }> = [];
const service = createServer((req, res) => {
  seen.push({ url: req.url ?? "", key: req.headers["x-api-key"] as string | undefined });
  if (req.headers["x-api-key"] !== "k-123") { res.writeHead(401).end("{}"); return; }
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [
    { id: 91, user: { name: "Ada" }, date: "2026-11-20", time: 5400, comment: "Discovery" },
    { id: 92, user: { name: "Lin" }, date: "2026-11-21", time: 1800, comment: "" },
  ] }));
});
await new Promise<void>((r) => service.listen(0, "127.0.0.1", () => r()));
const base = `http://127.0.0.1:${(service.address() as any).port}`;

function build(url = base) {
  let doc: any = starterDefinition({ id: "app.connect-test", name: "Imports" });
  const ops: Array<[string, any]> = [
    ["addRole", { id: "admin", name: "Administrator" }],
    ["addRecord", { id: "entry", title: "Entry", fields: [{ name: "person" }, { name: "day", type: "date" }, { name: "hours", type: "hours" }, { name: "note", required: false }, { name: "since", type: "date", required: false }] }],
    ["putSecret", { id: "tracker-key", title: "Tracker API key", description: "From the tracker's settings" }],
    ["putConnection", { id: "tracker", title: "Time tracker", baseUrl: url, auth: { kind: "api-key", in: "header", name: "X-Api-Key", secret: "tracker-key" }, operations: [
      { id: "list-time", method: "GET", path: "/time", query: { from: { expr: v("params.since") } }, items: "/data", sample: { body: { data: [{ id: 1, user: { name: "Sample person" }, date: "2026-11-02", time: 3600, comment: "Sample" }] } } },
    ] }],
    ["putImport", { id: "tracker-time", title: "Time from the tracker", connection: "tracker", operation: "list-time", record: "entry", key: "id", map: {
      id: { cat: ["t-", v("item.id")] }, person: v("item.user.name"), day: v("item.date"), hours: { round: [{ "/": [v("item.time"), 3600] }, 2] }, note: v("item.comment"),
    } }],
    ["addConnectorAction", { id: "import-time", name: "Import time", record: "entry", run: "import:tracker-time", inputs: ["since"], optional: ["since"], roles: ["admin"] }],
    ["setIdentities", { identities: [{ id: "ada", name: "Ada", roles: ["admin"] }, { id: "mel", name: "Mel", roles: ["member"] }], clock: "2026-11-25T12:00:00Z" }],
    ["putCheck", { id: "import-on-samples", title: "An administrator imports time; nobody else can", steps: [
      { as: "mel", action: "import-time", params: {}, outcome: "FORBIDDEN" },
      { as: "ada", action: "import-time", params: { since: "2026-11-01" } },
      { as: "ada", note: "The sample answer's hour arrives as a row", assert: { and: [{ "==": [{ count: [{ rows: ["entry"] }] }, 1] }, { "==": [{ first: [{ map: [{ rows: ["entry"] }, v("row.hours")] }] }, 1] }] } },
      { as: "ada", note: "Importing again updates, never duplicates", action: "import-time", params: {} },
      { as: "ada", assert: { "==": [{ count: [{ rows: ["entry"] }] }, 1] } },
    ] }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}

test("a connection, its secret, an import and its action are valid UMF", async () => {
  const doc = build();
  const verdict = await validateDefinition(doc);
  assert.deepEqual(verdict.errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
  assert.equal(doc.vocabularies["umf.connect"].version, "0.1.0");
  assert.equal(JSON.stringify(doc).includes("k-123"), false, "no secret value in the definition");
});

test("the checks run on the sample answer, without calling out", async () => {
  seen = [];
  const r = await runChecks(build(), { handlers: connectorHandlers({ mode: "sample" }) });
  assert.equal(r.passed, 1, JSON.stringify(r.checks, null, 1));
  assert.equal(seen.length, 0, "no request left the studio");
});

test("on live data the import calls the service with the host's secret", async () => {
  const doc = build();
  const idx = indexDefinition(doc);
  const store = memoryStore(idx, []);
  const ada = { id: "ada", name: "Ada", roles: ["admin"] };
  const live = connectorHandlers({ mode: "live", appId: doc.id, secret: (p: string) => secretStore().get(doc.id, p) });
  const unbound = await runAction(idx, store, ada, "import-time", {}, { handlers: live });
  assert.equal((unbound as any).code, "CONNECTOR_UNBOUND", "the secret is not set yet");
  await secretStore().put(doc.id, "tracker-key", "k-123");
  seen = [];
  const ok = await runAction(idx, store, ada, "import-time", { since: "2026-11-15" }, { handlers: live });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual((ok as any).imported, { created: 2, updated: 0, skipped: 0 });
  assert.equal(seen[0].url, "/time?from=2026-11-15");
  assert.equal(seen[0].key, "k-123");
  const rows = (await readSnapshot(idx, store, ada)).records.entry;
  assert.deepEqual(rows.map((r: any) => [r.id, r.person, r.hours]).sort(), [["t-91", "Ada", 1.5], ["t-92", "Lin", 0.5]]);
  const again = await runAction(idx, store, ada, "import-time", {}, { handlers: live });
  assert.deepEqual((again as any).imported, { created: 0, updated: 2, skipped: 0 });
  await secretStore().put(doc.id, "tracker-key", "wrong");
  const refused = await runAction(idx, store, ada, "import-time", {}, { handlers: live });
  assert.equal((refused as any).code, "CONNECTOR_FAILED");
});

test("a definition can't hold a credential or reach past its service", async () => {
  let doc: any = build("https://user:pw@api.example.org");
  doc = apply(doc, "putConnection", { id: "bad", baseUrl: "http://api.example.org", auth: { kind: "bearer", secret: "nope" }, headers: { Authorization: "Bearer abc" }, operations: [{ id: "x", path: "/{who}" }] });
  const codes = (await validateDefinition(doc)).errors.map((e: any) => e.code);
  for (const c of ["CONNECT_URL", "CONNECT_SECRET", "CONNECT_HEADER", "CONNECT_PATH"]) assert.ok(codes.includes(c), `${c} in ${codes.join(", ")}`);
  service.close();
});
