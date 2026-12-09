/* The studio's own records, on the Batten host (apps/studio/deploy/studio-records.mjs).

   Batten serves them as the app's operations: POST /api/operations/<action> to
   change something, and the snapshot operation to read what this person may
   see (its access rules applied by the host). Vite sends these paths to the
   Batten host (vite.config.ts); there is no studio server in between.

   Sign-in: Batten's local host signs in the studio's local people by id
   (POST /api/local-session). The studio signs this page in to Batten as the
   person the studio has signed in, once, and again if Batten's session ends. */
import type { Me } from "./session";

export type BattenOutcome<T> = { status: "succeeded" | "denied" | "invalid" | "precondition_failed" | "unavailable" | "uncertain"; invocation: string; result: T; code: string | null };
type Failure = { ok: false; code: string; message?: string };

export class BattenError extends Error {
  constructor(readonly code: string, message: string, readonly outcome?: BattenOutcome<unknown>) {
    super(message);
  }
}

let signedInAs: string | null = null;
let signing: Promise<void> | null = null;

async function json(path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const res = await fetch(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}

/* Sign this page in to Batten as `me`, unless it already is. */
async function signIn(me: Me): Promise<void> {
  const now = await json("/api/session");
  if (now.data?.actor?.id === me.id) {
    signedInAs = me.id;
    return;
  }
  const got = await json("/api/local-session", { actor: me.id });
  if (got.status !== 200) throw new BattenError("BATTEN_SIGN_IN", `The studio's records host doesn't know ${me.name} (${me.id}): ${got.data?.code ?? got.status}`);
  signedInAs = me.id;
}

function session(me: Me): Promise<void> {
  if (signedInAs === me.id) return Promise.resolve();
  signing ??= signIn(me).finally(() => { signing = null; });
  return signing;
}

/* Batten refuses a call that arrives while the host is serving as many as it may
   (unavailable / limit_exceeded) before running it, so the same call, with the same
   key, is sent again after a short wait. */
const BUSY_RETRIES = [100, 250, 500, 1000];
const busy = (data: any) => data?.status === "unavailable" && data?.code === "limit_exceeded";

/* Run one of the studio records' operations as `me`. A session Batten has ended is renewed once. */
async function operation<T>(me: Me, name: string, inputs: Record<string, unknown>, key?: string): Promise<T> {
  await session(me);
  const body = { inputs, ...(key ? { key } : {}) };
  const send = async () => {
    let r = await json(`/api/operations/${encodeURIComponent(name)}`, body);
    for (const wait of BUSY_RETRIES) {
      if (!busy(r.data)) break;
      await new Promise((done) => setTimeout(done, wait));
      r = await json(`/api/operations/${encodeURIComponent(name)}`, body);
    }
    return r;
  };
  let res = await send();
  if (res.status === 403 && res.data?.code === "denied" && res.data?.status === "denied" && !res.data?.invocation) {
    signedInAs = null;
    await session(me);
    res = await send();
  }
  const outcome = res.data as BattenOutcome<T & Partial<Failure>> | null;
  if (!outcome || outcome.status !== "succeeded") {
    const message = (outcome?.result as Failure | undefined)?.message ?? `The studio's records host answered ${outcome?.code ?? outcome?.status ?? res.status}`;
    throw new BattenError(outcome?.code ?? "BATTEN_UNAVAILABLE", message, outcome ?? undefined);
  }
  return outcome.result as T;
}

/* What this person may see of the studio's records, by record. */
export async function snapshot(me: Me): Promise<Record<string, Array<Record<string, any>>>> {
  const r = await operation<{ records: Record<string, Array<Record<string, any>>> }>(me, "snapshot", {});
  return r.records;
}

/* A change: a new idempotency key per call, so a retry of the same call is applied once. */
export const change = <T = unknown>(me: Me, action: string, inputs: Record<string, unknown>) => operation<T>(me, action, inputs, crypto.randomUUID());

/* Sign this page out of Batten too (the studio's own sign-out calls this). */
export async function signOut(): Promise<void> {
  signedInAs = null;
  await fetch("/api/logout", { method: "POST", headers: { "content-type": "application/json" } }).catch(() => {});
}

/* ---------- studio gaps (record gap) ---------- */

export type StudioGap = { id: string; at: string; need: string; why: string; service: string | null; appId: string | null; item: string | null; by: string };

export async function gaps(me: Me): Promise<StudioGap[]> {
  const rows = (await snapshot(me)).gap ?? [];
  return rows
    .map((g) => ({ id: g.id, at: g.at, need: g.need, why: g.why, service: g.service ?? null, appId: g.app_id ?? null, item: g.item ?? null, by: g.by }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, 200);
}

export function noteGap(me: Me, gap: { need: string; why: string; service?: string; appId?: string; item?: string }) {
  const text = (v: string | undefined, max: number) => (v ? String(v).trim().slice(0, max) : undefined);
  return change(me, "note-gap", {
    id: crypto.randomUUID(),
    need: text(gap.need, 1000) ?? "",
    why: text(gap.why, 1000) ?? "",
    ...(gap.service ? { service: text(gap.service, 80) } : {}),
    ...(gap.appId ? { app_id: text(gap.appId, 120) } : {}),
    ...(gap.appId && gap.item ? { item: text(gap.item, 64) } : {}),
    by: me.email,
    at: new Date().toISOString(),
  });
}
