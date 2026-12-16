/* The studio's own records, as the studio server reads them.

   The records live on the Batten host that serves them (deploy/studio-records.mjs,
   scripts/batten-local.mjs). The browser changes them there, through Batten's
   operations (src/batten.ts). The studio server reads them as its own identity on
   that host, "studio-server", for the checks its routes still make (who runs the
   organisation, the teams, who may use each app); the only changes it makes are the
   registrations of the apps it makes and removes (sharing.ts), whose definitions
   are still its own.

   The routes' checks are synchronous, so the server keeps the last snapshot it
   read (the mirror) and reads it again before each request it serves (fresh):
   a change the browser made on Batten before sending a request is always seen
   by that request. Reads that arrive together share one snapshot.

   A studio whose server can't reach a records host reads nothing here
   (serverRecordsAccess says why). */

import { readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { dirname, join } from "node:path";

export type Row = Record<string, any>;
export type Records = Record<string, Row[]>;
export type Outcome = { ok: true; result: any } | { ok: false; code: string; message: string };

/* A host serving the studio's records: Batten's, or a stand-in with the same
   rules for the studio's own tests (test/records-memory.ts). */
export interface RecordsHost {
  snapshot(actor: string): Promise<Records>;
  run(actor: string, action: string, inputs: Record<string, unknown>): Promise<Outcome>;
}

export const SERVER_ACTOR = "studio-server";

/* ---------- how the server reaches the records host ----------

   A transport sends one operation as an actor and answers Batten's reply. The
   host's rules (busy retries, keys, the snapshot) are the same over any of them
   (recordsHostOver):

   - locally, over HTTP, signed in with Batten's local session (localSessionTransport);
   - on Databricks, as a companion of the host: the app's own server calling its host as
     itself, over a private socket inside the app with a token the host issues at each
     start (Batten SD-023; companionTransport). */

export type Reply = { status: number; data: any };
export interface RecordsTransport {
  send(actor: string, op: string, body: string): Promise<Reply>;
}

/* Where the studio's records host is: scripts/dev.mjs starts one and says so
   (STUDIO_RECORDS_URL). On Databricks, with STUDIO_RECORDS_HOST=batten-databricks, the
   app's start command (deploy/databricks/start.mjs) runs Batten's Databricks host beside
   the server, on STUDIO_RECORDS_PORT, and the server passes the browser's calls to it
   (proxy.ts). */
export const RECORDS_HOST_DATABRICKS = "batten-databricks";
export const onDatabricksRecordsHost = () => process.env.STUDIO_RECORDS_HOST === RECORDS_HOST_DATABRICKS;


export function localSessionTransport(base: string): RecordsTransport {
  const cookies = new Map<string, string>();
  const signIn = async (actor: string) => {
    const res = await fetch(`${base}/api/local-session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ actor }) });
    if (res.status !== 200) throw new RecordsUnavailable(`The studio's records host doesn't know ${actor} (${res.status})`);
    const c = res.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    cookies.set(actor, c);
    return c;
  };
  const post = async (op: string, body: string, cookie: string): Promise<Reply> => {
    const res = await fetch(`${base}/api/operations/${encodeURIComponent(op)}`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie }, body });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  return {
    async send(actor, op, body) {
      const r = await post(op, body, cookies.get(actor) ?? (await signIn(actor)));
      // A session Batten has ended: sign in again, once.
      if (r.status === 403 && r.data?.status === "denied" && !r.data?.invocation) return post(op, body, await signIn(actor));
      return r;
    },
  };
}

/* The studio's server as a companion of Batten's Databricks host (SD-023): the host
   serves its companions on a Unix socket in the app's container, which the Apps proxy
   can't reach, and writes each one a fresh token beside it at every start
   (<socket's folder>/<companion id>.token). The server sends the token with each call,
   and reads it again when the host says it is wrong (the host restarted). It calls only
   as itself: people reach the host through the proxy. */
export const COMPANION_SOCKET = "/tmp/studio-records/studio-server.sock";
export const companionSocket = () => process.env.STUDIO_RECORDS_COMPANION_SOCKET || COMPANION_SOCKET;

export function companionTransport(socketPath = companionSocket()): RecordsTransport {
  const tokenFile = join(dirname(socketPath), `${SERVER_ACTOR}.token`);
  let token: string | null = null;
  const readToken = () => {
    try {
      return readFileSync(tokenFile, "utf8").trim();
    } catch {
      throw new RecordsUnavailable("The studio's records host hasn't opened its way in for the studio's server yet: it may still be starting");
    }
  };
  const post = (op: string, body: string, bearer: string) => new Promise<Reply>((resolve, reject) => {
    const req = httpRequest({ socketPath, method: "POST", path: `/api/operations/${encodeURIComponent(op)}`, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), authorization: `Bearer ${bearer}` } }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { text += d; });
      res.on("end", () => {
        let data: any = null;
        try { data = JSON.parse(text); } catch { /* not JSON: the status says it */ }
        resolve({ status: res.statusCode ?? 0, data });
      });
    });
    req.on("error", (e) => reject(new RecordsUnavailable(`The studio's records host can't be reached: ${e.message}`)));
    req.end(body);
  });
  return {
    async send(actor, op, body) {
      if (actor !== SERVER_ACTOR) throw new RecordsUnavailable("On Databricks the studio's server calls its records host only as itself; people's calls go through the Apps proxy");
      token ??= readToken();
      const first = await post(op, body, token);
      if (first.status !== 401) return first;
      token = readToken();
      return post(op, body, token);
    },
  };
}

/* Batten refuses a call that arrives while it is serving as many as it may, before running it. */
const BUSY_RETRIES = [100, 250, 500, 1000];
const busy = (data: any) => data?.status === "unavailable" && data?.code === "limit_exceeded";

export function recordsHostOver(transport: RecordsTransport): RecordsHost {
  const call = async (actor: string, op: string, inputs: Record<string, unknown>, key?: string) => {
    // A change carries its key and when it was first sent (profile /2 keeps the receipt by both), the same on every retry.
    const body = JSON.stringify({ inputs, ...(key ? { key, issued_at: new Date().toISOString() } : {}) });
    let r: Reply = { status: 0, data: null };
    for (const wait of [0, ...BUSY_RETRIES]) {
      if (wait) await new Promise((done) => setTimeout(done, wait));
      r = await transport.send(actor, op, body);
      if (!busy(r.data)) break;
    }
    return r.data;
  };
  return {
    async snapshot(actor) {
      const data = await call(actor, "snapshot", {}).catch((e) => { throw e instanceof RecordsUnavailable ? e : new RecordsUnavailable(String(e?.message ?? e)); });
      if (data?.status !== "succeeded") throw new RecordsUnavailable(`The studio's records host answered ${data?.code ?? data?.status ?? "nothing"}`);
      return data.result.records;
    },
    async run(actor, action, inputs) {
      const data = await call(actor, action, inputs, crypto.randomUUID());
      if (data?.status === "succeeded") return { ok: true, result: data.result };
      return { ok: false, code: String(data?.code ?? data?.status ?? "unavailable"), message: data?.result?.message ?? `The studio's records host answered ${data?.code ?? data?.status}` };
    },
  };
}

export class RecordsUnavailable extends Error {}

/* ---------- the mirror ---------- */

/* A studio whose server can't reach a records host reads no records: nobody is an admin
   but through the sign-in's admin groups, there are no teams, and it can't make apps for
   an organisation (it can't say who may use them). That is a studio started without one,
   and the deployed studio until Batten's companion calls are built (SD-023): there the
   browser reaches the records host, through the server (proxy.ts), and the server's own
   checks read nothing. */
const recordsUrl = () => process.env.STUDIO_RECORDS_URL ?? null;
let host: RecordsHost | null = null;
let mirror: Records = {};
let inUse = false;

/* Local Batten's host over HTTP, signed in with its local session. */
export const battenRecordsHost = (base: string): RecordsHost => recordsHostOver(localSessionTransport(base));

/* How this server reaches its records host, or, in plain words, why it can't. */
export function serverRecordsAccess(): { host: RecordsHost; reason: null } | { host: null; reason: string } {
  if (host) return { host, reason: null };
  if (onDatabricksRecordsHost()) {
    const down = process.env.STUDIO_RECORDS_DOWN;
    if (down) return { host: null, reason: down };
    return { host: (host = recordsHostOver(companionTransport())), reason: null };
  }
  const url = recordsUrl();
  if (url) return { host: (host = battenRecordsHost(url)), reason: null };
  return { host: null, reason: "Who may use an app is kept on the studio's Batten host, and this studio was started without one" };
}

/* Read the records from this host (the studio's tests give one of their own). */
export function configureRecords(h: RecordsHost | null) {
  host = h;
  mirror = {};
}
/* Whether the studio reads its records at all (not when it is one person's). */
export function useRecords(on: boolean) { inUse = on && !!serverRecordsAccess().host; }
export const recordsInUse = () => inUse;
/* Why the server reads no records, when it doesn't. */
export const recordsUnavailableReason = () => serverRecordsAccess().reason;
export const recordsHost = (): RecordsHost => {
  const access = serverRecordsAccess();
  if (!access.host) throw new RecordsUnavailable(access.reason);
  return access.host;
};

let running: Promise<void> | null = null;
let queued: Promise<void> | null = null;
const load = async () => { mirror = await recordsHost().snapshot(SERVER_ACTOR); };

/* Read the records again, unless a read that started after this call is already under way. */
export function fresh(): Promise<void> {
  if (!inUse) return Promise.resolve();
  if (queued) return queued;
  const after = running ?? Promise.resolve();
  queued = after.catch(() => {}).then(() => {
    queued = null;
    running = load().finally(() => { running = null; });
    return running;
  });
  return queued;
}

export const rowsOf = (record: string): Row[] => mirror[record] ?? [];

/* A change the studio's server makes itself, then read back. */
export async function serverChange(action: string, inputs: Record<string, unknown>): Promise<void> {
  const r = await recordsHost().run(SERVER_ACTOR, action, inputs);
  if (!r.ok) throw new RecordsRefused(r.code, r.message);
  await fresh();
}
export class RecordsRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/* ---------- the first admins ---------- */

/* A store with no admin (a deployed studio's new one) gets the people and groups
   STUDIO_FIRST_ADMINS names (comma separated: user:<email> or group:<id>), seeded by
   this server (the records' seed-admin action). Returns those seeded; one the records
   refuse is said and skipped. Call after a read (fresh). */
export const firstAdmins = (raw = process.env.STUDIO_FIRST_ADMINS ?? "") => raw.split(",").map((s) => s.trim()).filter(Boolean);

export async function seedFirstAdmins(principals = firstAdmins()): Promise<string[]> {
  if (!inUse || !principals.length || rowsOf("studio_admin").length) return [];
  const seeded: string[] = [];
  for (const principal of principals) {
    try {
      await serverChange("seed-admin", { id: crypto.randomUUID(), principal });
      seeded.push(principal);
    } catch (e) {
      if (!(e instanceof RecordsRefused)) throw e;
      console.warn(`records: ${principal} was not made a first admin: ${e.message}`);
    }
  }
  return seeded;
}
