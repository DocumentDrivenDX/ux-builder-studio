/* Apps on the organisation's data: people sign in through the sample
   organisation's identity provider (OpenID Connect, on this machine), browse
   its data catalog (a Unity Catalog stand-in) and make reporting and data
   management apps on it. The catalog answers as each person: its grants, row
   filters and column masks decide what they see and may change, and no app
   can widen that. Apps are private to their owner until shared. */
process.env.STUDIO_PG_MEMORY = "1";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signInAs } from "./sign-in.ts";

const freePort = () => new Promise<number>((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = (s.address() as any).port; s.close(() => resolve(p)); }); });
const [apiPort, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
process.env.STUDIO_DATA_DIR = join(mkdtempSync(join(tmpdir(), "studio-org-")), ".data");
process.env.STUDIO_AUTH = "local";
process.env.STUDIO_IDP_PORT = String(idpPort);
process.env.STUDIO_CATALOG_PORT = String(catalogPort);
process.env.STUDIO_PUBLIC_URL = `http://127.0.0.1:${apiPort}`;
const { createApi } = await import("../server/api.ts");
const { startOrganisation } = await import("../server/organisation.ts");
const org = await startOrganisation();
const studio = createApi({ agent: null, auth: org.auth });
const api = studio.listen(apiPort, "127.0.0.1");
await new Promise((r) => api.once("listening", r));
const API = `http://127.0.0.1:${apiPort}`;
after(async () => { api.close(); await org.close(); });

const signIn = (person: string) => signInAs(API, idpPort, person);

test("without signing in, the studio answers only that you need to", async () => {
  const r = await fetch(`${API}/api/apps`);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).code, "SIGNED_OUT");
});

let alex: Awaited<ReturnType<typeof signIn>>, priya: typeof alex, sam: typeof alex, casey: typeof alex;
test("people sign in through the organisation's identity provider, with their groups", async () => {
  [alex, priya, sam, casey] = [await signIn("alex"), await signIn("priya"), await signIn("sam"), await signIn("casey")];
  const me = (await priya("GET", "/api/me")).body;
  assert.equal(me.user.name, "Priya Shah");
  assert.deepEqual(me.user.groups, ["litigation", "studio-builders"]);
  assert.equal(me.user.builder, true);
  assert.equal((await casey("GET", "/api/me")).body.user.builder, false);
});

test("the catalog shows each person only what they may read, and says what they may change", async () => {
  const tables = (tree: any[]) => Object.fromEntries(tree.flatMap((c) => c.schemas.flatMap((s: any) => s.tables.map((t: any) => [t.fullName, t.access]))));
  const p = tables((await priya("GET", "/api/catalog/tree")).body.tree);
  assert.deepEqual(Object.keys(p).sort(), ["harbor.finance.time_entries", "harbor.practice.clients", "harbor.practice.matters"]);
  assert.equal(p["harbor.practice.clients"].change, false);
  const s = tables((await sam("GET", "/api/catalog/tree")).body.tree);
  assert.ok(s["harbor.finance.invoices"].change && s["harbor.practice.clients"].change);
  assert.equal(s["harbor.practice.clients"].changeVia, "data-stewards");
  const matters = (await priya("GET", "/api/catalog/tables/harbor.practice.matters")).body;
  assert.match(matters.rowFilter.comment, /their own practice group/);
  assert.match(matters.columns.find((c: any) => c.name === "budget").mask.comment, /partners and finance/);
  assert.deepEqual(matters.columns.find((c: any) => c.name === "status").values, ["open", "on hold", "closed"]);
  assert.equal((await priya("GET", "/api/catalog/tables/harbor.people.employees")).status, 404);
});

let report: any;
test("a reporting app on the catalog: rows are the catalog's, filtered and masked for whoever is looking", async () => {
  const r = await alex("POST", "/api/apps", { name: "Matter dashboard", kind: "reporting", sources: [{ asset: "harbor.practice.matters" }, { asset: "harbor.practice.clients" }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  report = r.body.definition;
  assert.equal(r.body.verdict.valid, true, JSON.stringify(r.body.verdict.errors));
  assert.deepEqual(r.body.summary.sources.map((s: any) => s.asset), ["harbor.practice.matters", "harbor.practice.clients"]);
  assert.ok(r.body.definition.extensions["umf.ux"].screens.some((s: any) => s.regions.some((x: any) => x.kind === "chart")));
  const asAlex = (await alex("GET", `/api/apps/${report.id}/runtime/snapshot`)).body;
  assert.equal(asAlex.records.matters.length, 48);
  assert.ok(asAlex.records.matters.every((m: any) => typeof m.budget === "number"));
  assert.equal(asAlex.identity.name, "Alex Morgan");

  // Private until shared.
  assert.equal((await priya("GET", `/api/apps/${report.id}`)).status, 404);
  const shared = await alex("PUT", `/api/apps/${report.id}/access`, { users: ["group:litigation"], editors: [] });
  assert.equal(shared.status, 200, JSON.stringify(shared.body));
  const asPriya = (await priya("GET", `/api/apps/${report.id}/runtime/snapshot`)).body;
  assert.ok(asPriya.records.matters.length > 0 && asPriya.records.matters.length < 48);
  assert.ok(asPriya.records.matters.every((m: any) => m.practice_group === "litigation"), "only her practice group's matters");
  assert.ok(asPriya.records.matters.every((m: any) => m.budget === null), "budgets are masked for her");
  assert.equal((await priya("POST", `/api/apps/${report.id}/operations`, { operations: [{ op: "setShell", args: { title: "Mine now" } }] })).status, 403);
});

test("an app can't ask for more than the person has: no change access to a table they can only read", async () => {
  const r = await priya("POST", "/api/apps", { name: "Client fixer", kind: "data-management", sources: [{ asset: "harbor.practice.clients", access: "change" }] });
  assert.equal(r.status, 403);
  assert.match(r.body.message, /can read harbor.practice.clients but not change it/);
  assert.equal((await casey("POST", "/api/apps", { name: "Anything" })).status, 403);
});

test("a data management app: the people who may change the table change it, in the catalog, as themselves", async () => {
  const r = await sam("POST", "/api/apps", { name: "Client records", kind: "data-management", sources: [{ asset: "harbor.practice.clients", access: "change" }] });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const app = r.body.definition;
  assert.equal(r.body.verdict.valid, true, JSON.stringify(r.body.verdict.errors));
  const roles = app.extensions["umf.app"].roles;
  assert.deepEqual(roles.find((x: any) => x.id === "editor").groups, ["data-stewards"]);
  const before = (await sam("GET", `/api/apps/${app.id}/runtime/snapshot`)).body;
  assert.ok(before.identity.roles.includes("editor"));
  const client = before.records.clients[0];
  const edit = await sam("POST", `/api/apps/${app.id}/runtime/actions/edit-clients`, { params: { target: client.client_id, name: client.name, industry: client.industry, city: client.city, contact_name: "Robin Ashe", contact_email: client.contact_email, phone: client.phone, status: client.status } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const rows = (await sam("GET", `/api/catalog/tables/harbor.practice.clients/rows?limit=200`)).body.rows;
  assert.equal(rows.find((x: any) => x.client_id === client.client_id).contact_name, "Robin Ashe", "the change is in the catalog");

  // Shared with litigation as an editor: Priya may open it, but the catalog still refuses her change.
  await sam("PUT", `/api/apps/${app.id}/access`, { users: [], editors: ["group:litigation"] });
  const tryIt = await priya("POST", `/api/apps/${app.id}/runtime/actions/edit-clients`, { as: "role:editor", params: { target: client.client_id, name: client.name, contact_name: "Someone Else" } });
  assert.equal(tryIt.status, 422);
  assert.equal(tryIt.body.code, "FORBIDDEN");
  assert.match(tryIt.body.message, /may not change client in the data catalog/i);
});

test("on this machine the studio can also be used on its own: every builder feature, apps on their own data, no catalog", async () => {
  const r = await fetch(`${API}/api/auth/solo`, { method: "POST" });
  assert.equal(r.status, 200);
  const cookie = r.headers.getSetCookie()[0].split(";")[0];
  const call = async (method: string, path: string, body?: unknown) => {
    const x = await fetch(API + path, { method, headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: x.status, body: (await x.json().catch(() => null)) as any };
  };
  const me = (await call("GET", "/api/me")).body;
  assert.equal(me.user.solo, true);
  assert.equal(me.catalog, false);
  assert.equal((await call("POST", "/api/apps", { name: "My own tracker" })).status, 201);
  assert.equal((await call("GET", "/api/catalog/tree")).status, 401);
  assert.deepEqual((await call("GET", "/api/apps")).body.apps.map((a: any) => a.name), ["My own tracker"]);
});

test("each person's conversations and apps are their own", async () => {
  const mine = (await priya("GET", "/api/apps")).body.apps.map((a: any) => a.name).sort();
  assert.deepEqual(mine, ["Client records", "Matter dashboard"]);
  assert.deepEqual((await casey("GET", "/api/apps")).body.apps, []);
});

test("an app whose sharing is missing or can't be read is closed to everyone until an admin names its owner, for several at once", async () => {
  const { id, access } = (await sam("GET", "/api/apps")).body.apps.find((a: any) => a.name === "Client records");
  assert.equal(access.mine, true);
  const admin = (await alex("GET", "/api/me")).body.user.email;
  assert.equal((await alex("PUT", "/api/account/admins", { admins: [`user:${admin}`] })).status, 200);
  const at = `/api/apps/${encodeURIComponent(id)}`;
  const file = join(process.env.STUDIO_DATA_DIR!, "apps", id, "access.json");
  assert.equal((await sam("PUT", `${at}/access`, { users: ["everyone"] })).status, 200);
  assert.equal((await casey("GET", at)).status, 200);
  const whole = readFileSync(file, "utf8");
  for (const damaged of [null, "", whole.slice(0, whole.length / 2), "{}", "null", JSON.stringify({ ...JSON.parse(whole), users: "everyone" })]) {
    if (damaged === null) rmSync(file);
    else writeFileSync(file, damaged);
    for (const who of [casey, sam]) assert.equal((await who("GET", at)).status, 404, String(damaged));
    assert.ok(!(await casey("GET", "/api/apps")).body.apps.some((a: any) => a.id === id));
    assert.equal((await alex("GET", at)).body.code, "OWNER_UNKNOWN", "an admin is told");
    assert.equal((await alex("GET", "/api/apps")).body.apps.find((a: any) => a.id === id)?.access.owner, null);
    assert.equal((await priya("PUT", `${at}/access`, { users: ["everyone"] })).status, 404, "another builder can't open it");
  }
  // However old it is.
  const history = join(process.env.STUDIO_DATA_DIR!, "apps", id, "history.json");
  writeFileSync(history, JSON.stringify(JSON.parse(readFileSync(history, "utf8")).map((h: any) => ({ ...h, at: "2026-01-01T00:00:00.000Z" }))));
  assert.equal((await casey("GET", at)).status, 404);
  // An admin sees which apps have no owner, and names one for several at once.
  const other = (await priya("GET", "/api/apps")).body.apps.find((a: any) => a.name === "Matter dashboard").id;
  const others = join(process.env.STUDIO_DATA_DIR!, "apps", other, "access.json");
  const kept = readFileSync(others, "utf8");
  rmSync(others);
  const unowned = async () => (await alex("GET", "/api/account/apps")).body.apps.filter((a: any) => !a.owner).map((a: any) => a.id).sort();
  assert.deepEqual(await unowned(), [id, other].sort());
  const owner = (await sam("GET", "/api/me")).body.user.email;
  assert.equal((await sam("PUT", "/api/account/apps", { apps: [id], owner })).body.code, "NOT_ADMIN");
  assert.equal((await alex("PUT", "/api/account/apps", { apps: [id, other], owner: "nobody" })).body.code, "OWNER_INVALID");
  assert.equal((await alex("PUT", "/api/account/apps", { apps: [id, other], owner })).status, 200);
  assert.deepEqual(await unowned(), []);
  for (const a of [id, other]) assert.deepEqual([(await sam("GET", `/api/apps/${encodeURIComponent(a)}`)).status, (await casey("GET", `/api/apps/${encodeURIComponent(a)}`)).status], [200, 404], "it is its new owner's alone");
  assert.equal((await alex("PUT", "/api/account/apps", { apps: [id], owner: "someone@else.example" })).body.code, "APP_HAS_OWNER");
  writeFileSync(others, kept);
});

test("nothing the studio answers holds a person's access token", async () => {
  const tokens = (JSON.parse(readFileSync(join(process.env.STUDIO_DATA_DIR!, "sessions.json"), "utf8")) as any[]).map((s) => s.catalogToken).filter(Boolean);
  assert.ok(tokens.length >= 4, "everyone signed in has one");
  const id = (await alex("GET", "/api/apps")).body.apps.find((a: any) => a.name === "Matter dashboard").id;
  const paths: string[] = (studio as any).router.stack.filter((l: any) => l.route?.methods.get && typeof l.route.path === "string").map((l: any) => l.route.path);
  assert.ok(paths.includes("/api/me") && paths.length > 30, `${paths.length} routes`);
  let answered = 0;
  for (const path of paths.filter((p) => !/^\/api\/auth\//.test(p))) {
    const url = path.replace("/apps/:id", `/apps/${encodeURIComponent(id)}`).replace(":version", "1").replace(/:\w+/g, "harbor.practice.matters");
    const r = await alex.raw(url);
    // A stream of changes never ends: its opening is enough.
    const body = r.headers.get("content-type")?.includes("event-stream") ? (await r.body?.cancel(), "") : await r.text();
    if (r.ok) answered++;
    const said = JSON.stringify([...r.headers]) + body;
    assert.ok(!tokens.some((t) => said.includes(t)), path);
  }
  assert.ok(answered > 15, `${answered} of ${paths.length} answered`);
});
