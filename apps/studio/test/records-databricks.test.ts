/* The studio's records host inside its Databricks App (STUDIO_RECORDS_HOST=batten-databricks),
   checked here without a workspace:

   - the studio server passes the browser's records calls (/api/session,
     /api/operations/<op>) to the records host with every header kept, the person's
     forwarded identity among them, and answers in plain words when it isn't running;
   - with the flag off, nothing changes: those paths are the studio's own, and the
     bundle's app.yaml and package.json are what they were;
   - the bundle with the flag on starts start.mjs, carries the records host's settings,
     and a build lacking any of its files is refused;
   - the roster is made from the workspace's people, by group;
   - the server's own reads, the page's sign-in and a records host that stops say
     which Batten gap blocks them (SD-022, SD-023, SD-024). */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStudioServer, isRecordsPath } from "../server/proxy.ts";
import { appYaml, missingRecordsOutput, packageJson, RECORDS_OUTPUT, recordsHostMode, recordsSettings } from "../scripts/databricks-app.mjs";
import { namedPeople, peopleFromScim, studioRoster } from "../deploy/databricks/roster.mjs";
import { whyRecordsStopped } from "../deploy/databricks/start.mjs";

const studio = join(dirname(fileURLToPath(import.meta.url)), "..");
const listen = (server: http.Server) => new Promise<number>((resolve) => server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)));
const close = (server: http.Server) => new Promise<void>((resolve) => server.close(() => resolve()));

/* A stand-in for Batten's Databricks host: it answers with what it was sent. */
async function upstream() {
  const seen: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: string }> = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      res.writeHead(200, { "content-type": "application/json", "x-from": "records" });
      res.end(JSON.stringify({ status: "succeeded", invocation: "i-1", result: { records: { gap: [] } }, code: null }));
    });
  });
  return { server, seen, port: await listen(server) };
}

/* The studio's own routes: they say they are the studio's. */
const studioApp: http.RequestListener = (req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ from: "studio", url: req.url }));
};

const IDENTITY = {
  "x-forwarded-email": "priya.shah@example.org",
  "x-forwarded-user": "4242@1234567890123456",
  "x-forwarded-access-token": "token-for-priya",
  "x-forwarded-host": "uxstudio-dev-1234567890123456.11.azure.databricksapps.com",
  origin: "https://uxstudio-dev-1234567890123456.11.azure.databricksapps.com",
};

test("the records paths are the ones the page calls Batten on", () => {
  assert.equal(isRecordsPath("/api/session"), true);
  assert.equal(isRecordsPath("/api/operations/snapshot"), true);
  assert.equal(isRecordsPath("/api/operations/note-gap?x=1"), true);
  assert.equal(isRecordsPath("/api/sessions"), false);
  assert.equal(isRecordsPath("/api/me"), false);
  assert.equal(isRecordsPath("/api/local-session"), false, "there is no local session on Databricks");
  assert.equal(isRecordsPath("/api/apps"), false);
});

test("the server passes records calls to the records host, keeping the person's identity", async () => {
  const up = await upstream();
  const studioServer = createStudioServer(studioApp, null, { port: up.port });
  const port = await listen(studioServer);
  try {
    const body = JSON.stringify({ inputs: { need: "x", why: "y" }, key: "k-1", issued_at: "2026-01-01T00:00:00.000Z" });
    const res = await fetch(`http://127.0.0.1:${port}/api/operations/note-gap`, { method: "POST", headers: { ...IDENTITY, "content-type": "application/json", cookie: "studio=abc" }, body });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-from"), "records", "the records host's answer comes back as it is");
    assert.equal((await res.json()).status, "succeeded");
    const got = up.seen.at(-1)!;
    assert.equal(got.method, "POST");
    assert.equal(got.url, "/api/operations/note-gap");
    assert.equal(got.body, body, "the body is passed as it was sent");
    for (const [k, v] of Object.entries(IDENTITY)) assert.equal(got.headers[k], v, `${k} is kept`);
    assert.equal(got.headers.cookie, "studio=abc");

    const session = await fetch(`http://127.0.0.1:${port}/api/session`, { headers: IDENTITY });
    assert.equal(session.status, 200);
    assert.equal(up.seen.at(-1)!.url, "/api/session");
    assert.equal(up.seen.at(-1)!.headers["x-forwarded-email"], IDENTITY["x-forwarded-email"]);

    // Everything else is the studio's.
    const before = up.seen.length;
    for (const path of ["/api/me", "/api/apps", "/api/local-session", "/"]) assert.equal((await (await fetch(`http://127.0.0.1:${port}${path}`)).json()).from, "studio", path);
    assert.equal(up.seen.length, before, "nothing else reaches the records host");
  } finally {
    await close(studioServer);
    await close(up.server);
  }
});

test("a records host that isn't running is said in Batten's reply shape", async () => {
  const down = createStudioServer(studioApp, null, { down: "The studio's records host stopped: deployment refused" });
  const port = await listen(down);
  // A port nothing listens on.
  const gone = http.createServer();
  const gonePort = await listen(gone);
  await close(gone);
  const refused = createStudioServer(studioApp, null, { port: gonePort });
  const refusedPort = await listen(refused);
  try {
    const a = await fetch(`http://127.0.0.1:${port}/api/operations/snapshot`, { method: "POST", body: "{}" });
    assert.equal(a.status, 503);
    assert.deepEqual(await a.json(), { status: "unavailable", code: "records_host_unavailable", invocation: null, result: { message: "The studio's records host stopped: deployment refused" } });
    const b = await fetch(`http://127.0.0.1:${refusedPort}/api/session`);
    assert.equal(b.status, 503);
    const reply = await b.json();
    assert.equal(reply.code, "records_host_unavailable");
    assert.match(reply.result.message, /The studio's records host did not answer/);
    assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/me`)).json()).from, "studio", "the studio still answers its own routes");
  } finally {
    await close(down);
    await close(refused);
  }
});

test("with the flag off, the records paths stay the studio's own", async () => {
  const server = createStudioServer(studioApp, null);
  const port = await listen(server);
  try {
    for (const path of ["/api/session", "/api/operations/snapshot"]) {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: IDENTITY, body: "{}" });
      assert.deepEqual(await r.json(), { from: "studio", url: path });
    }
  } finally {
    await close(server);
  }
});

const TEMPLATE = readFileSync(join(studio, "deploy", "databricks", "app.yaml"), "utf8");
const BUILD = { appUrl: "https://uxstudio-dev-1.11.azure.databricksapps.com/", builderGroups: "*", model: "databricks-claude-opus-5-5", secretScope: "uxstudio-apps" };

test("with the flag off, the bundle's app.yaml and package.json are what they were", () => {
  assert.equal(recordsHostMode({}), null);
  assert.equal(recordsHostMode({ STUDIO_RECORDS_HOST: "" }), null);
  assert.equal(recordsHostMode({ STUDIO_RECORDS_HOST: "off" }), null);
  assert.equal(recordsHostMode({ STUDIO_RECORDS_HOST: "batten-databricks" }), "batten-databricks");
  assert.throws(() => recordsHostMode({ STUDIO_RECORDS_HOST: "batten" }), /set it to batten-databricks/);
  // What build-databricks.mjs wrote before the records host could run in the app.
  const before = TEMPLATE.replaceAll("__APP_URL__", BUILD.appUrl.replace(/\/$/, "")).replaceAll("__BUILDER_GROUPS__", BUILD.builderGroups).replaceAll("__MODEL__", BUILD.model).replaceAll("__SECRET_SCOPE__", BUILD.secretScope);
  const off = appYaml(TEMPLATE, BUILD);
  assert.equal(off, before);
  assert.match(off, /command: \["node", "server\/main\.mjs"\]/);
  assert.doesNotMatch(off, /STUDIO_RECORDS_HOST|BATTEN_/);
  const pkg = JSON.parse(packageJson({ playwrightVersion: "1.0.0", chromiumVersion: "158.0.0", sharpVersion: "0.35.5" }));
  assert.deepEqual(pkg.scripts, { build: "node install.mjs", start: "node server/main.mjs" });
  assert.deepEqual(Object.keys(pkg.dependencies), ["playwright-core", "@sparticuz/chromium", "sharp"]);
});

test("with the flag on, the bundle starts the records host beside the server, with its settings", () => {
  const records = { environmentSha256: "e".repeat(64), resource: "postgres:ux-builder-studio/studio-records", endpoint: "projects/uxstudio-dev/branches/production/endpoints/primary", port: 8821, firstAdmins: "user:owner@example.org" };
  const on = appYaml(TEMPLATE, { ...BUILD, records });
  assert.match(on, /command: \["node", "start\.mjs"\]/);
  assert.doesNotMatch(on, /server\/main\.mjs/);
  const env = Object.fromEntries([...on.matchAll(/- name: (\w+)\n\s+value: "([^"]*)"/g)].map((m) => [m[1], m[2]]));
  assert.equal(env.STUDIO_RECORDS_HOST, "batten-databricks");
  assert.equal(env.STUDIO_RECORDS_PORT, "8821");
  assert.equal(env.STUDIO_FIRST_ADMINS, "user:owner@example.org");
  assert.equal(env.BATTEN_APP_ORIGIN, "https://uxstudio-dev-1.11.azure.databricksapps.com", "Batten wants the exact https origin, no trailing slash");
  assert.equal(env.BATTEN_ENVIRONMENT_SHA256, records.environmentSha256);
  assert.equal(env.BATTEN_POSTGRES_RESOURCE, records.resource);
  assert.equal(env.BATTEN_IDENTITY_VERIFICATION, "headers");
  assert.equal(env.ENDPOINT_NAME, records.endpoint);
  assert.ok(env.BATTEN_AUDIT_DIRECTORY && env.BATTEN_LAKEBASE_CA_FILE);
  // The studio's own settings are all still there.
  for (const k of ["STUDIO_AUTH", "STUDIO_DATABASE", "STUDIO_HOST", "STUDIO_MODEL", "STUDIO_PUBLIC_URL"]) assert.ok(k in env, k);
  assert.equal(JSON.parse(packageJson({ playwrightVersion: "1", chromiumVersion: "1", sharpVersion: "1", records: true })).scripts.start, "node start.mjs");
});

test("a bundle with the records host has every file it runs from, or the build is refused", () => {
  const out = mkdtempSync(join(tmpdir(), "studio-records-bundle-"));
  try {
    assert.deepEqual(missingRecordsOutput(out), RECORDS_OUTPUT);
    for (const f of ["start.mjs", "requirements.txt", "records/studio.records.bab", "records/deployment/worker.mjs", "records/deployment/app.js", "records/deployment/app.css", "records/deployment/postgres-install.json", "records/deployment/application.umf.json", "records/deployment/host.umf.json", "records/deployment/environment.umf.json"]) {
      mkdirSync(dirname(join(out, f)), { recursive: true });
      writeFileSync(join(out, f), "x");
    }
    assert.deepEqual(missingRecordsOutput(out), []);
    rmSync(join(out, "records/deployment/environment.umf.json"));
    assert.deepEqual(missingRecordsOutput(out), ["records/deployment/environment.umf.json"]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the records host's build settings are read before anything is built, and refused in plain words", () => {
  assert.throws(() => recordsSettings({}), /needs STUDIO_RECORDS_ROSTER/);
  assert.throws(() => recordsSettings({ STUDIO_RECORDS_ROSTER: "/r.json" }), /needs STUDIO_RECORDS_LAKEBASE/);
  assert.throws(() => recordsSettings({ STUDIO_RECORDS_ROSTER: "/r.json", STUDIO_RECORDS_LAKEBASE: "{" }), /must be JSON/);
  assert.throws(() => recordsSettings({ STUDIO_RECORDS_ROSTER: "/r.json", STUDIO_RECORDS_LAKEBASE: '{"endpoint":"e","host":"h"}' }), /needs database/);
  const lakebase = '{"endpoint":"e","host":"h","database":"databricks_postgres"}';
  assert.throws(() => recordsSettings({ STUDIO_RECORDS_ROSTER: "/r.json", STUDIO_RECORDS_LAKEBASE: lakebase, STUDIO_RECORDS_PORT: "6399" }), /other than 6399/);
  const s = recordsSettings({ STUDIO_RECORDS_ROSTER: "/r.json", STUDIO_RECORDS_LAKEBASE: lakebase });
  assert.deepEqual({ ...s, python: undefined }, { roster: "/r.json", lakebase: { endpoint: "e", host: "h", database: "databricks_postgres" }, resource: "postgres:ux-builder-studio/studio-records", port: 8821, firstAdmins: "", python: undefined, deployed: null });
});

test("the roster is the workspace's people, builders by group, as Batten's Databricks host reads it", () => {
  const users = { Resources: [
    { id: "101", userName: "Priya.Shah@Example.org", active: true, groups: [{ display: "studio-builders" }, { display: "users" }] },
    { id: "102", userName: "casey@example.org", active: true, groups: [{ display: "users" }] },
    { id: "103", userName: "gone@example.org", active: false, groups: [{ display: "users" }] },
    { id: "104", userName: "not-an-email", active: true, groups: [{ display: "users" }] },
    { id: "105", userName: "contractor@example.org", active: true, groups: [{ display: "contractors" }] },
  ] };
  const people = peopleFromScim(users, { groups: ["users"] });
  assert.deepEqual(people.map((p: any) => p.email), ["Priya.Shah@Example.org", "casey@example.org", "not-an-email"], "active people in the groups named");
  const roster = studioRoster({ people, workspaceId: "1234567890123456", builderGroups: "studio-builders" });
  assert.deepEqual(roster.identityBindings, [
    { principal: "user:priya.shah@example.org", subject: "101@1234567890123456", key: "priya.shah@example.org" },
    { principal: "user:casey@example.org", subject: "102@1234567890123456", key: "casey@example.org" },
  ]);
  assert.deepEqual(roster.roles, [{ role: "builder", principals: ["user:priya.shah@example.org"] }, { role: "person", principals: ["user:casey@example.org"] }, { role: "service", principals: ["companion:studio-server"] }]);
  assert.deepEqual(roster.companions, [{ id: "studio-server", socket: "/tmp/studio-records/studio-server.sock" }], "the studio's server is the host's companion, on a private socket (SD-023)");
  assert.throws(() => studioRoster({ people, workspaceId: "1", socket: "relative.sock" }), /absolute path/);
  assert.deepEqual(studioRoster({ people, workspaceId: "1" }).roles[0].principals.length, 2, "\"*\" makes everyone a builder");
  assert.throws(() => studioRoster({ people, workspaceId: "adb-1" }), /workspace id must be its number/);
  assert.throws(() => studioRoster({ people: [], workspaceId: "1" }), /roster is empty/);
});

test("a records host that stops says why, naming the Batten gap when it is one", () => {
  const changed = whyRecordsStopped("Traceback ...\ndeployment refused: hosted database installation pin differs\n", 1);
  assert.match(changed, /SD-024/);
  assert.match(changed, /batten\/pull\/157/);
  assert.match(whyRecordsStopped("deployment refused: 'BATTEN_ENVIRONMENT_SHA256'\n", 1), /missing a setting: BATTEN_ENVIRONMENT_SHA256/);
  assert.match(whyRecordsStopped("ModuleNotFoundError: No module named 'batten'\n", 1), /requirements\.txt/);
  assert.equal(whyRecordsStopped("something else\n", 2), "The studio's records host stopped (exit 2): something else");
});

test("a deploy keeps the store when only the bundle's page changed, and stops when the records did", async () => {
  const { keepDeployedRecords, recordsDiffer } = await import("../scripts/databricks-app.mjs");
  const dir = mkdtempSync(join(tmpdir(), "studio-records-kept-"));
  const bundle = (name: string, prepared: object, app = "one") => {
    const at = join(dir, name);
    mkdirSync(at);
    writeFileSync(join(at, "manifest.json"), JSON.stringify({ format: "batten.bundle/2", application: { id: "studio.records", sha256: app }, prepared }));
    execFileSync("zip", ["-q", "-X", "-j", `${at}.bab`, join(at, "manifest.json")]);
    return `${at}.bab`;
  };
  const files = { "worker.mjs": "w", "prepared.json": "p", "app.js": "old", "app.css": "old" };
  const running = bundle("running", files);
  const page = bundle("page", { ...files, "app.js": "new", "app.css": "new" });
  keepDeployedRecords(page, running);
  assert.deepEqual(readFileSync(page), readFileSync(running), "the very bytes the store was made with");
  assert.deepEqual(recordsDiffer(running, bundle("worker", { ...files, "worker.mjs": "new" })), ["worker.mjs"]);
  assert.deepEqual(recordsDiffer(running, bundle("settings", { ...files, "capabilities.json": "c" })), ["capabilities.json"]);
  const changed = bundle("changed", files, "two");
  const before = readFileSync(changed);
  assert.throws(() => keepDeployedRecords(changed, running), /records changed .*application.*Nothing was deployed/s);
  assert.deepEqual(readFileSync(changed), before);
});

test("people named by hand join the roster, and a damaged list stops the deploy", () => {
  const named = namedPeople(JSON.stringify([{ email: " Ana@Example.org ", id: 42 }, { email: "ben@example.org", id: "43", groups: ["studio-builders"] }]));
  const roster = studioRoster({ people: [{ id: "42", email: "ana@example.org", groups: ["studio-builders"] }, ...named], workspaceId: "7", builderGroups: "studio-builders" });
  assert.deepEqual(roster.identityBindings.map((b) => [b.principal, b.subject]), [["user:ana@example.org", "42@7"], ["user:ben@example.org", "43@7"]]);
  assert.deepEqual(roster.roles[0].principals, ["user:ana@example.org", "user:ben@example.org"], "the workspace's own entry for a person wins");
  for (const [bad, why] of [["{", /not JSON/], ["{}", /must be a list/], ['[{"id":"1"}]', /no email/], ['[{"email":"a@b.c","id":"x"}]', /needs the person's id/], ['[{"email":"a@b.c","id":"1"},{"email":"A@b.c","id":"2"}]', /twice/], ['[{"email":"a@b.c","id":"1","groups":"x"}]', /groups/]] as const)
    assert.throws(() => namedPeople(bad), why);
});
