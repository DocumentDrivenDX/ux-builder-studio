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

   A studio started without a records host reads nothing here. */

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

/* ---------- Batten's local host, over HTTP ---------- */

/* Batten refuses a call that arrives while it is serving as many as it may, before running it. */
const BUSY_RETRIES = [100, 250, 500, 1000];
const busy = (data: any) => data?.status === "unavailable" && data?.code === "limit_exceeded";

export function battenRecordsHost(base: string): RecordsHost {
  const cookies = new Map<string, string>();
  const signIn = async (actor: string) => {
    const res = await fetch(`${base}/api/local-session`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ actor }) });
    if (res.status !== 200) throw new RecordsUnavailable(`The studio's records host doesn't know ${actor} (${res.status})`);
    const c = res.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    cookies.set(actor, c);
    return c;
  };
  const call = async (actor: string, op: string, inputs: Record<string, unknown>, key?: string) => {
    const issued = new Date().toISOString();
    const send = async (cookie: string) => {
      // A change carries its key and when it was first sent (profile /2 keeps the receipt by both), the same on every retry.
      const body = JSON.stringify({ inputs, ...(key ? { key, issued_at: issued } : {}) });
      let data: any = null;
      let status = 0;
      for (const wait of [0, ...BUSY_RETRIES]) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        const res = await fetch(`${base}/api/operations/${encodeURIComponent(op)}`, { method: "POST", headers: { "content-type": "application/json", origin: base, cookie }, body });
        status = res.status;
        data = await res.json().catch(() => null);
        if (!busy(data)) break;
      }
      return { status, data };
    };
    let r = await send(cookies.get(actor) ?? (await signIn(actor)));
    // A session Batten has ended: sign in again, once.
    if (r.status === 403 && r.data?.status === "denied" && !r.data?.invocation) r = await send(await signIn(actor));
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

/* Where the records host is: scripts/dev.mjs starts one and says so (STUDIO_RECORDS_URL).
   A studio started without one (the deployed studio, until Batten runs there) reads no
   records: nobody is an admin but through the sign-in's admin groups, and there are no teams. */
const recordsUrl = () => process.env.STUDIO_RECORDS_URL ?? null;
let host: RecordsHost | null = null;
let mirror: Records = {};
let inUse = false;

/* Read the records from this host (the studio's tests give one of their own). */
export function configureRecords(h: RecordsHost | null) {
  host = h;
  mirror = {};
}
/* Whether the studio reads its records at all (not when it is one person's). */
export function useRecords(on: boolean) { inUse = on && (!!host || !!recordsUrl()); }
export const recordsInUse = () => inUse;
export const recordsHost = () => (host ??= battenRecordsHost(recordsUrl()!));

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
