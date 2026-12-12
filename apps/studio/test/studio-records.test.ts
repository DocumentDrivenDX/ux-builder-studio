/* The studio's own records (deploy/studio-records.mjs) on both of their hosts.

   In development Batten's local host serves them. The deployed studio's server
   serves the same definition with the same engine (server/records.ts). The same
   requests go to both here, refusals included, and the answers have to be the
   same, so the two can't drift apart.

   The studio server's part always runs. Batten's part needs its local runtime
   (npm run batten:local -- --setup): without one it is skipped on a developer's
   machine, and fails in the checks. */

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { apply, exportBytes } from "@ux-builder/app-definition";
import { prepareLocalApp } from "../../../packages/app-definition/src/local-postgres-program.mjs";
import { STUDIO_PEOPLE, studioRecords } from "../deploy/studio-records.mjs";
import { PEOPLE } from "../server/org/sample-org.js";
import { signInAs } from "./sign-in.ts";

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

/* A host of the records: sends one request as a person (null: nobody signed in). */
type Host = (person: string | null, method: string, path: string, body?: string, headers?: Record<string, string>) => Promise<{ status: number; body: any }>;

const answer = async (r: Response) => ({ status: r.status, body: (await r.json().catch(() => null)) as any });

async function studioServer(): Promise<Host> {
  const [port, idpPort, catalogPort] = [await freePort(), await freePort(), await freePort()];
  const dir = mkdtempSync(join(tmpdir(), "studio-records-server-"));
  const webDir = join(dir, "web");
  mkdirSync(webDir);
  writeFileSync(join(webDir, "index.html"), "<!doctype html>");
  Object.assign(process.env, { STUDIO_PG_MEMORY: "1", STUDIO_DATA_DIR: join(dir, "data"), STUDIO_AUTH: "local", STUDIO_IDP_PORT: String(idpPort), STUDIO_CATALOG_PORT: String(catalogPort), STUDIO_PUBLIC_URL: `http://127.0.0.1:${port}` });
  const { createApi } = await import("../server/api.ts");
  const { startOrganisation } = await import("../server/organisation.ts");
  const org = await startOrganisation();
  const server = createApi({ agent: null, auth: org.auth, webDir }).listen(port, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  after(async () => { server.close(); await org.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  const cookies = new Map<string, string>();
  return async (person, method, path, body, headers) => {
    if (person && !cookies.has(person)) cookies.set(person, (await signInAs(base, idpPort, person)).cookie);
    return answer(await fetch(base + path, { method, body, headers: sent({ "content-type": "application/json", origin: base, ...(person ? { cookie: cookies.get(person)! } : {}), ...headers }) }));
  };
}

/* Batten's local host with the studio's records, on the stores given. With `definition`, as a build of that definition. */
async function battenHost(stores: string, definition?: string): Promise<Host & { stop(): Promise<void> }> {
  if (!runnable) assert.fail(NOT_BUILT);
  const port = await freePort();
  const host = spawn(process.execPath, [join(ROOT, "scripts/batten-local.mjs"), "--studio", "--port", String(port), ...(definition ? ["--file", definition] : [])], {
    env: { ...process.env, STUDIO_BATTEN_STORES: stores },
    stdio: ["ignore", "ignore", "pipe"],
  });
  const stop = async () => { if (host.exitCode === null) { host.kill("SIGTERM"); await new Promise((r) => host.once("exit", r)); } };
  after(stop);
  let errors = "";
  host.stderr.on("data", (d) => { errors += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let up = false; !up;) {
    if (host.exitCode !== null) assert.fail(`the Batten host stopped: ${errors}`);
    up = await fetch(`${base}/api/session`).then((r) => r.ok, () => false);
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  const cookies = new Map<string, string>();
  const ask: Host = async (person, method, path, body, headers) => {
    if (person && !cookies.has(person)) {
      const res = await fetch(`${base}/api/local-session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ actor: person }) });
      assert.equal(res.status, 200, `signing in ${person}`);
      cookies.set(person, res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "));
    }
    return answer(await fetch(base + path, { method, body, headers: sent({ "content-type": "application/json", origin: base, ...(person ? { cookie: cookies.get(person)! } : {}), ...headers }) }));
  };
  return Object.assign(ask, { stop });
}

const newStores = () => {
  const stores = mkdtempSync(join(tmpdir(), "studio-records-"));
  after(() => rmSync(stores, { recursive: true, force: true }));
  return stores;
};
/* On a developer's machine Batten's part is skipped when its runtime isn't built. In the checks (CI) it runs, and so fails, without one. */
const NOT_BUILT = "Batten's local runtime isn't built (npm run batten:local -- --setup)";
const needsBatten = runnable || process.env.CI ? false : NOT_BUILT;

const CASEY = "casey.brooks@harborvale.example";
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const gap = { need: "Send a weekly email", why: "Apps can't send email yet", service: "notify" };

/* Headers to send: an empty one is left out. */
const sent = (h: Record<string, string>) => Object.fromEntries(Object.entries(h).filter(([, v]) => v));

/* The same requests for either host, each with what it has to answer: the HTTP
   status, the outcome and its code. */
type Asked = [what: string, person: string | null, op: string, body: unknown, expected: [http: number, status: string, code?: string | null], headers?: Record<string, string>];
const ASKED: Asked[] = [
  ["a gap is noted", "casey", "note-gap", { inputs: { id: ID(1), ...gap }, key: ID(101) }, [200, "succeeded", null]],
  ["the same call again is applied once", "casey", "note-gap", { inputs: { id: ID(1), ...gap }, key: ID(101) }, [200, "succeeded", null]],
  ["its outcome can be asked for", "casey", "note-gap", { inputs: { id: ID(1), ...gap }, key: ID(101), phase: "observe" }, [200, "succeeded", null]],
  ["the key of another call is refused", "casey", "note-gap", { inputs: { id: ID(2), ...gap }, key: ID(101) }, [400, "invalid", "invocation_conflict"]],
  ["and another person's key", "alex", "note-gap", { inputs: { id: ID(1), ...gap }, key: ID(101) }, [400, "invalid", "invocation_conflict"]],
  ["an outcome nobody saw", "casey", "note-gap", { inputs: { id: ID(2), ...gap }, key: ID(102), phase: "observe" }, [202, "uncertain", "outcome_not_observed"]],
  ["who and when, sent by the page, are ignored", "casey", "note-gap", { inputs: { id: ID(3), ...gap, by: "alex.morgan@harborvale.example", at: "2020-01-01T00:00:00Z" }, key: ID(103) }, [200, "succeeded", null]],
  ["a gap that says nothing", "casey", "note-gap", { inputs: { id: ID(4), need: "", why: "why" }, key: ID(104) }, [409, "precondition_failed"]],
  ["that refusal again", "casey", "note-gap", { inputs: { id: ID(4), need: "", why: "why" }, key: ID(104) }, [409, "precondition_failed"]],
  ["a gap with no reason field", "casey", "note-gap", { inputs: { id: ID(5), need: "x" }, key: ID(105) }, [409, "precondition_failed"]],
  ["a gap already there", "casey", "note-gap", { inputs: { id: ID(1), ...gap }, key: ID(106) }, [409, "precondition_failed", "DUPLICATE_KEY"]],
  ["a change with no key", "casey", "note-gap", { inputs: { id: ID(7), ...gap } }, [400, "invalid", "invalid"]],
  ["a key that isn't one", "casey", "note-gap", { inputs: { id: ID(7), ...gap }, key: "once" }, [400, "invalid", "invalid_key"]],
  ["an operation there isn't", "casey", "delete-gap", { inputs: { id: ID(1) }, key: ID(108) }, [403, "denied", "not_admitted"]],
  ["nobody signed in, changing", null, "note-gap", { inputs: { id: ID(8), ...gap }, key: ID(109) }, [403, "denied", "denied"]],
  ["nobody signed in, reading", null, "snapshot", { inputs: {} }, [403, "denied", "denied"]],
  ["another website's page", "casey", "note-gap", { inputs: { id: ID(9), ...gap }, key: ID(110) }, [403, "", "denied"], { origin: "http://elsewhere.example", "sec-fetch-site": "cross-site" }],
  ["another website, with nothing else said", "casey", "note-gap", { inputs: { id: ID(9), ...gap }, key: ID(110) }, [403, "", "denied"], { origin: "http://elsewhere.example" }],
  ["a page with no website of its own", "casey", "note-gap", { inputs: { id: ID(9), ...gap }, key: ID(110) }, [403, "", "denied"], { origin: "null" }],
  ["a change that doesn't say where it comes from", "casey", "note-gap", { inputs: { id: ID(9), ...gap }, key: ID(110) }, [403, "", "denied"], { origin: "" }],
  ["reading with inputs", "casey", "snapshot", { inputs: { person: "owner" } }, [400, "invalid", "invalid"]],
  ["a phase there isn't", "casey", "note-gap", { inputs: {}, key: ID(111), phase: "undo" }, [400, "invalid"]],
  ["more than a request holds", "casey", "note-gap", { inputs: {}, as: "owner" }, [400, "invalid"]],
  ["a list", "casey", "note-gap", [], [400, "invalid"]],
  ["not JSON", "casey", "note-gap", "{", [400, "invalid"]],
  ["not said to be JSON", "casey", "note-gap", { inputs: {}, key: ID(112) }, [400, "invalid"], { "content-type": "text/plain" }],
  ["too long", "casey", "note-gap", { inputs: { id: ID(10), ...gap, need: "x".repeat(20_000) }, key: ID(113) }, [400, "invalid"]],
  ["a person who doesn't build reads", "casey", "snapshot", { inputs: {} }, [200, "succeeded", null]],
  ["a builder reads", "alex", "snapshot", { inputs: {} }, [200, "succeeded", null]],
];

/* Every answer, without what differs between any two runs: times, and the ids a host makes up. */
async function ask(host: Host) {
  const from = Date.now() - 1000;
  const times = (v: any): any => Array.isArray(v) ? v.map(times) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, (k === "at" || k === "now") && typeof x === "string" ? (assert.ok(Date.parse(x) >= from && Date.parse(x) <= Date.now() + 1000, `${k} is ${x}: the host's clock, not the page's`), "now") : times(x)])) : v;
  const answers: Record<string, any> = {};
  for (const [what, person, op, body, [http, status, code], headers] of ASKED) {
    const r = await host(person, "POST", `/api/operations/${op}`, typeof body === "string" ? body : JSON.stringify(body), headers);
    assert.deepEqual([r.status, r.body?.status ?? "", ...(code === undefined ? [] : [r.body?.code])], [http, status, ...(code === undefined ? [] : [code])], `${what}: ${JSON.stringify(r)}`);
    const key = (body as any)?.key;
    if (r.body?.invocation && r.body.invocation !== key) r.body.invocation = "made up";
    answers[what] = times(r);
  }
  for (const person of [null, "casey", "alex"]) {
    const r = await host(person, "GET", "/api/session");
    const a = r.body.actor;
    answers[`session of ${person}`] = { status: r.status, actor: a && { id: a.id, name: a.name, email: a.email, roles: a.roles, groups: [...(a.attributes?.groups ?? [])].sort() } };
  }
  return answers;
}

test("the deployed studio's server and Batten's host answer the same requests alike, refusals included", { timeout: 300_000 }, async (t) => {
  const studio = await studioServer();
  const ours = await ask(studio);
  assert.deepEqual(ours["a person who doesn't build reads"].body.result.records.gap, [], "a person who doesn't build sees no gaps");
  assert.deepEqual(ours["a builder reads"].body.result.records.gap.map((g: any) => [g.id, g.by]), [[ID(1), CASEY], [ID(3), CASEY]], "only what was accepted, each noted by the person signed in");
  assert.deepEqual(ours["session of null"], { status: 200, actor: null });
  // The page asks the records' host who is signed in and signs in again unless it is the person /api/me names (src/batten.ts).
  for (const person of ["casey", "alex"]) {
    const me = (await studio(person, "GET", "/api/me")).body.user;
    const { actor } = ours[`session of ${person}`];
    assert.deepEqual([actor.id, actor.email, actor.groups], [me.id, me.email, [...me.groups].sort()], `${person} is the same person to both`);
  }
  // Batten's host knows the sample organisation's people from the studio's list, so that list has to be the same people.
  assert.deepEqual(STUDIO_PEOPLE.filter((p) => p.id !== "owner").map(({ id, name, email, attributes }) => ({ id, name, email, ...attributes })), PEOPLE.map(({ id, name, email, groups }) => ({ id, name, email, groups })));
  // The studio also refuses a browser that says the request comes from another website, whatever its origin says.
  const elsewhere = await studio("casey", "POST", "/api/operations/note-gap", JSON.stringify({ inputs: { id: ID(9), ...gap }, key: ID(110) }), { "sec-fetch-site": "cross-site" });
  assert.deepEqual([elsewhere.status, elsewhere.body], [403, { code: "denied" }]);
  await t.test("on a running Batten host", { skip: needsBatten }, async () => {
    assert.deepEqual(await ask(await battenHost(newStores())), ours);
  });
});

/* A new build of the records: the same tables, a field under another title. And one whose gaps have a field more. */
const newTitle = () => JSON.parse(JSON.stringify(studioRecords()).replaceAll("What was needed", "What is missing"));
const newField = () => apply(studioRecords(), "addField", { record: "gap", field: { name: "seen", type: "text", title: "Seen by", required: false } });

test("gaps on Batten's host: calls that overlap are answered, and the rows outlive a new build with the same tables", { skip: needsBatten, timeout: 300_000 }, async () => {
  const stores = newStores();
  const definition = join(stores, "records.umf.json");
  const note = (host: Host, n: number, need = gap.need) => host("casey", "POST", "/api/operations/note-gap", JSON.stringify({ inputs: { id: ID(n), ...gap, need }, key: ID(200 + n) }));
  const read = (host: Host) => host("alex", "POST", "/api/operations/snapshot", JSON.stringify({ inputs: {} }));
  const ids = (r: any) => r.body.result.records.gap.map((g: any) => g.id);

  const first = await battenHost(stores);
  await read(first); // sign both people in first, so only the calls overlap
  await note(first, 1);
  const together = await Promise.all([note(first, 2), read(first), note(first, 3), read(first)]);
  assert.deepEqual(together.map((r) => [r.status, r.body.status, r.body.code]), Array(4).fill([200, "succeeded", null]));
  await first.stop();

  writeFileSync(definition, exportBytes(newTitle()));
  const second = await battenHost(stores, definition);
  assert.deepEqual(ids(await read(second)), [ID(1), ID(2), ID(3)], "what was noted before the new build");
  assert.equal((await note(second, 4, "")).body.result.message, "Enter what is missing", "it is the new build that runs");
  assert.equal((await note(second, 1)).body.result.status, "recovered", "a call sent again after the new build is still applied once");
  await second.stop();

  // Batten's local store can't change its tables yet: the old one is set aside whole, never deleted.
  writeFileSync(definition, exportBytes(newField()));
  const third = await battenHost(stores, definition);
  assert.deepEqual(ids(await read(third)), []);
  assert.equal(readdirSync(join(stores, "studio.records")).filter((f) => /^store\.\d+$/.test(f)).length, 1, "the store with the gaps is kept beside the new one");
});
