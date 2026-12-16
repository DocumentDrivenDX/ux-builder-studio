/* What an app can bring in from a service, beyond one request: requests built
   from the person's own rows (the repositories they chose), an operation
   called once for each of them, answers that come in pages (a Link header, a
   cursor in the answer or in a GraphQL body, page numbers), at most 256 rows
   in one run with "there is more" said plainly, and an app installed in an
   organisation signing in as itself with a signed token (jwt-exchange). A
   stand-in service here; nothing in the studio knows any service. */
process.env.STUDIO_PG_MEMORY = "1";
import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { createServer } from "node:http";
import { apply, connectorHandlers, indexDefinition, memoryStore, readSnapshot, runAction } from "@ux-builder/app-definition";
import { starterDefinition } from "../server/apps.ts";
import { validateDefinition } from "../server/umf.ts";

const v = (n: string) => ({ var: n });
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PEM = privateKey.export({ type: "pkcs1", format: "pem" }).toString(); // "BEGIN RSA PRIVATE KEY", as GitHub gives it
const issuedTokens = new Set<string>();
let exchanges = 0;
const seen: string[] = [];

const commitsOf = (repo: string, n: number) => Array.from({ length: n }, (_, i) => ({ sha: `${repo}-${i}`, commit: { message: `Work ${i} on ${repo}`, author: { date: `2026-12-0${8 + (i % 2)}T10:00:00Z` } } }));
const service = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  let body = "";
  for await (const ch of req) body += ch;
  seen.push(`${req.method} ${url.pathname}${url.search}`);
  const json = (code: number, v: unknown, headers: Record<string, string> = {}) => res.writeHead(code, { "content-type": "application/json", ...headers }).end(JSON.stringify(v));
  const auth = req.headers.authorization ?? "";
  // The app's installation: a signed token from the app, traded for an access token.
  if (url.pathname === "/app/installations/77/access_tokens") {
    const [h, c, sig] = auth.replace(/^Bearer /, "").split(".");
    const claims = JSON.parse(Buffer.from(c ?? "", "base64url").toString() || "{}");
    const ok = sig && verify("RSA-SHA256", Buffer.from(`${h}.${c}`), publicKey, Buffer.from(sig, "base64url")) && claims.iss === "4242" && claims.exp > Date.now() / 1000;
    if (!ok) return json(401, { message: "bad jwt" });
    exchanges++;
    const token = `inst-${exchanges}`;
    issuedTokens.add(token);
    return json(201, { token, expires_at: new Date(Date.now() + 3600_000).toISOString() });
  }
  const bearer = auth.replace(/^Bearer /, "");
  if (bearer !== "person-token" && !issuedTokens.has(bearer)) return json(401, { message: "who are you" });
  // Link-header paging: 2 pages of repositories.
  if (url.pathname === "/user/repos") {
    const page = Number(url.searchParams.get("page") ?? 1);
    const all = ["acme/web", "acme/api", "acme/infra", "me/dotfiles"].map((full_name, i) => ({ id: i + 1, full_name, pushed_at: "2026-12-08T00:00:00Z" }));
    const rows = all.slice((page - 1) * 2, page * 2);
    const next: Record<string, string> = page < 2 ? { link: `<http://${req.headers.host}/user/repos?per_page=2&page=${page + 1}>; rel="next", <http://${req.headers.host}/user/repos?per_page=2&page=2>; rel="last"` } : {};
    return json(200, rows, next);
  }
  // One call per repository, page-numbered.
  const m = /^\/repos\/([^/]+)\/([^/]+)\/commits$/.exec(url.pathname);
  if (m) {
    const repo = `${m[1]}/${m[2]}`;
    const per = Number(url.searchParams.get("per_page") ?? 30), page = Number(url.searchParams.get("page") ?? 1);
    const all = commitsOf(repo, repo === "acme/api" ? 5 : repo === "acme/big" ? 300 : 3);
    return json(200, all.slice((page - 1) * per, page * per));
  }
  // A GraphQL-like answer with its cursor in the body.
  if (url.pathname === "/graphql") {
    const q = JSON.parse(body || "{}");
    const after = q.variables?.after ?? null;
    const pages: Record<string, { nodes: any[]; end: string | null }> = { null: { nodes: [{ id: "i1", title: "Fix login" }, { id: "i2", title: "Add export" }], end: "c2" }, c2: { nodes: [{ id: "i3", title: "Write docs" }], end: null } };
    const p = pages[String(after)];
    return json(200, { data: { issues: { nodes: p.nodes, pageInfo: { hasNextPage: !!p.end, endCursor: p.end } } } });
  }
  json(404, {});
});
await new Promise<void>((r) => service.listen(0, "127.0.0.1", () => r()));
test.after(() => { service.closeAllConnections(); service.close(); });
const base = `http://127.0.0.1:${(service.address() as any).port}`;

function build() {
  let doc: any = starterDefinition({ id: "app.reach-test", name: "Activity" });
  const ops: Array<[string, any]> = [
    ["addRecord", { id: "repository", title: "Repository", fields: [{ name: "full_name" }, { name: "tracked", type: "boolean", required: false }] }],
    ["addRecord", { id: "activity", title: "Activity", fields: [{ name: "repo" }, { name: "title" }, { name: "day", type: "date" }] }],
    ["addRecord", { id: "issue", title: "Issue", fields: [{ name: "title" }] }],
    ["putSecret", { id: "person-token", title: "A person's token (stand-in)" }],
    ["putSecret", { id: "app-key", title: "The app's private key" }],
    ["putConnection", { id: "code", title: "Code host", baseUrl: base, auth: { kind: "bearer", secret: "person-token" }, operations: [
      { id: "my-repos", path: "/user/repos", query: { per_page: "2" }, paging: { kind: "link" }, sample: { body: [{ id: 1, full_name: "acme/web" }] } },
      { id: "commits", path: "/repos/{owner}/{repo}/commits", pathParams: { owner: { expr: { first: [{ split: [v("each"), "/"] }] } }, repo: { expr: { last: [{ split: [v("each"), "/"] }] } } },
        each: { map: [{ rows: ["repository", v("row.tracked")] }, v("row.full_name")] }, query: { per_page: { expr: { if: [{ "==": [v("each"), "acme/big"] }, 100, 2] } } }, paging: { kind: "page", param: "page", maxPages: 20 }, sample: { body: [] } },
      { id: "issues", method: "POST", path: "/graphql", body: { query: "query($after: String) { issues(after: $after) { nodes { id title } pageInfo { hasNextPage endCursor } } }", variables: { after: null } },
        items: "/data/issues/nodes", paging: { kind: "cursor", next: "/data/issues/pageInfo/endCursor", more: "/data/issues/pageInfo/hasNextPage", in: "body", param: "/variables/after" }, sample: { body: { data: { issues: { nodes: [] } } } } },
    ] }],
    ["putConnection", { id: "code-app", title: "Code host (the app's installation)", baseUrl: base, auth: { kind: "jwt-exchange", issuer: "4242", privateKey: { secret: "app-key" }, values: { installation: "77" }, exchange: { url: `${base}/app/installations/{installation}/access_tokens` } }, operations: [
      { id: "repos", path: "/user/repos", query: { per_page: "2" }, paging: { kind: "link" }, sample: { body: [] } },
    ] }],
    ["putImport", { id: "repos", connection: "code", operation: "my-repos", record: "repository", key: "id", map: { id: { cat: ["r", v("item.id")] }, full_name: v("item.full_name") } }],
    ["putImport", { id: "commits", connection: "code", operation: "commits", record: "activity", key: "id", map: { id: v("item.sha"), repo: v("each"), title: v("item.commit.message"), day: { date: v("item.commit.author.date") } } }],
    ["putImport", { id: "issues", connection: "code", operation: "issues", record: "issue", key: "id", map: { id: v("item.id"), title: v("item.title") } }],
    ["putImport", { id: "org-repos", connection: "code-app", operation: "repos", record: "repository", key: "id", map: { id: { cat: ["o", v("item.id")] }, full_name: v("item.full_name") } }],
    ["addConnectorAction", { id: "bring-repos", name: "Bring in my repositories", record: "repository", run: "import:repos", roles: ["member"] }],
    ["addConnectorAction", { id: "bring-commits", name: "Bring in my commits", record: "activity", run: "import:commits", roles: ["member"] }],
    ["addConnectorAction", { id: "bring-issues", name: "Bring in issues", record: "issue", run: "import:issues", roles: ["member"] }],
    ["addConnectorAction", { id: "bring-org-repos", name: "Bring in the organisation's repositories", record: "repository", run: "import:org-repos", roles: ["member"] }],
    ["addAction", { id: "track", record: "repository", kind: "update", inputs: ["tracked"], roles: ["member"] }],
    ["setIdentities", { identities: [{ id: "ada", name: "Ada", email: "ada@example.com", roles: ["member"] }], clock: "2026-12-09T12:00:00Z" }],
  ];
  for (const [op, args] of ops) doc = apply(doc, op, args);
  return doc;
}
const ada = { id: "ada", name: "Ada", email: "ada@example.com", roles: ["member"] };
const live = connectorHandlers({ mode: "live", secret: async (p: string) => (p === "person-token" ? "person-token" : p === "app-key" ? PEM : null) });

test("each, paging and jwt-exchange are valid UMF", async () => {
  const verdict = await validateDefinition(build());
  assert.deepEqual(verdict.errors.map((e: any) => `${e.code} ${e.path} ${e.message}`), []);
});

test("pages that follow the Link header all come in", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  const r: any = await runAction(idx, store, ada, "bring-repos", {}, { handlers: live });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.imported, { created: 4, updated: 0, skipped: 0 });
});

test("an operation is called once for each repository the person chose, read from their rows, page by page", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  await runAction(idx, store, ada, "bring-repos", {}, { handlers: live });
  for (const key of ["r1", "r2"]) assert.equal((await runAction(idx, store, ada, "track", { target: key, tracked: true }, {})).ok, true);
  seen.length = 0;
  const r: any = await runAction(idx, store, ada, "bring-commits", {}, { handlers: live });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.imported, { created: 8, updated: 0, skipped: 0 }, "3 on acme/web and 5 on acme/api, nothing from the untracked ones");
  assert.ok(seen.includes("GET /repos/acme/api/commits?per_page=2&page=3"), seen.join("\n"));
  assert.ok(!seen.some((s) => s.includes("infra")), "untracked repositories aren't asked for");
  const rows = (await readSnapshot(idx, store, ada)).records.activity;
  assert.deepEqual([...new Set(rows.map((x: any) => x.repo))].sort(), ["acme/api", "acme/web"], "each row knows which repository it came from");
});

test("a cursor in a GraphQL answer is sent back in the body until the last page", async () => {
  const idx = indexDefinition(build());
  const r: any = await runAction(idx, memoryStore(idx), ada, "bring-issues", {}, { handlers: live });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.imported, { created: 3, updated: 0, skipped: 0 });
});

test("one run brings in at most 256 rows and says there is more", async () => {
  const idx = indexDefinition(build());
  const store = memoryStore(idx);
  await store.insert("repository", { id: "rb", full_name: "acme/big", tracked: true });
  const r: any = await runAction(idx, store, ada, "bring-commits", {}, { handlers: live });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.imported.created, 256);
  assert.equal(r.more, true);
  assert.match(r.message, /first 256; there is more/);
});

test("an app installed in the organisation signs in as itself with a signed token, kept until it runs out", async () => {
  const idx = indexDefinition(build());
  const before = exchanges;
  const r: any = await runAction(idx, memoryStore(idx), ada, "bring-org-repos", {}, { handlers: live });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.imported.created, 4);
  await runAction(idx, memoryStore(idx), ada, "bring-org-repos", {}, { handlers: live });
  assert.equal(exchanges - before, 1, "the access token is reused while it lasts");
  const wrong = connectorHandlers({ mode: "live", appId: "other", secret: async (p: string) => (p === "app-key" ? "not a key" : null) });
  const bad: any = await runAction(idx, memoryStore(idx), ada, "bring-org-repos", {}, { handlers: wrong });
  assert.equal(bad.ok, false);
  assert.match(bad.message, /private key could not be read/);
});

test("a schedule may use the app's installation, but not a person's own account", async () => {
  let doc = build();
  doc = apply(doc, "addRole", { id: "nightly", name: "Nightly run" });
  doc = apply(doc, "addConnectorAction", { id: "nightly-org-repos", name: "Bring in the organisation's repositories each night", record: "repository", run: "import:org-repos", roles: ["nightly"] });
  doc = apply(doc, "putSchedule", { id: "nightly-repos", action: "nightly-org-repos", when: "0 2 * * *", timezone: "UTC", role: "nightly" });
  const verdict = await validateDefinition(doc);
  assert.deepEqual(verdict.errors.map((e: any) => `${e.code} ${e.message}`), []);
});

test("a screen brings data in from a service as it opens; only imports from a service, asking nothing", async () => {
  const rec = (e: string) => ({ module: "app", element: e });
  const screen = (onOpen: any[]) => ({ id: "activity", title: "My activity", pattern: "collection", onOpen, regions: [{ id: "list", kind: "collection", record: rec("activity"), columns: [{ field: rec("activity__title") }], empty: { title: "No activity yet" } }] });
  let doc = apply(build(), "putScreen", screen([{ run: { action: "bring-commits" }, minutes: 15 }]));
  const ok = await validateDefinition(doc);
  assert.deepEqual(ok.errors.filter((e: any) => /onOpen/.test(e.path)).map((e: any) => e.message), []);
  doc = apply(build(), "putScreen", screen([{ run: { action: "track", bind: [{ parameter: "target", from: "value", value: { language: "umf.app.expr", version: "1", expression: "\"r1\"", references: [] } }] } }]));
  const bad = await validateDefinition(doc);
  assert.ok(bad.errors.some((e: any) => e.code === "UX_ON_OPEN" && /isn't an import from a service/.test(e.message)), JSON.stringify(bad.errors.map((e: any) => e.message)));
});
