/* The studio's own records, on the Batten host (apps/studio/deploy/studio-records.mjs).

   Batten serves them as the app's operations: POST /api/operations/<action> to
   change something, and the snapshot operation to read what this person may
   see (its access rules applied by the host). Vite sends these paths to the
   Batten host (vite.config.ts); there is no studio server in between.

   Sign-in: Batten's local host signs in the studio's local people by id
   (POST /api/local-session). The studio signs this page in to Batten as the
   person the studio has signed in, once, and again if Batten's session ends.

   On Databricks (STUDIO_RECORDS_HOST=batten-databricks) Batten's Databricks host
   runs beside the studio's server, which passes these paths to it with the
   identity the workspace forwards (server/proxy.ts). There is no local session to
   ask for: the host knows the person from the same headers the studio does, and
   admits those on the roster made when the studio was deployed. The studio's
   /api/me says which (recordsSignIn). */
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
let signInBy: "local-session" | "forwarded" = "local-session";

/* How this page signs in to the records host: by Batten's local session, or by the identity the workspace forwards. */
export function recordsSignIn(by: "local-session" | "forwarded") {
  if (by !== signInBy) signedInAs = null;
  signInBy = by;
}

async function json(path: string, body?: unknown): Promise<{ status: number; data: any }> {
  const res = await fetch(path, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
}

/* Sign this page in to Batten as `me`, unless it already is. */
async function signIn(me: Me): Promise<void> {
  const now = await json("/api/session");
  if (signInBy === "forwarded") {
    if (now.status !== 200 || !now.data?.actor) throw new BattenError("BATTEN_SIGN_IN", forwardedRefusal(me, now));
    signedInAs = me.id;
    return;
  }
  if (now.data?.actor?.id === me.id) {
    signedInAs = me.id;
    return;
  }
  const got = await json("/api/local-session", { actor: me.id });
  if (got.status !== 200) throw new BattenError("BATTEN_SIGN_IN", `The studio's records host doesn't know ${me.name} (${me.id}): ${got.data?.code ?? got.status}`);
  signedInAs = me.id;
}

/* Why Batten's Databricks host didn't admit this person, in plain words. */
function forwardedRefusal(me: Me, r: { status: number; data: any }): string {
  if (r.data?.code === "records_host_unavailable") return r.data?.result?.message ?? "The studio's records host isn't running";
  if (r.status === 403) return `The studio's records host doesn't admit ${me.email}: it admits the people on the roster made from the workspace's groups when the studio was deployed, so someone added since is admitted after the next deploy. Admitting by group as people sign in is not built in Batten yet (SD-022, https://github.com/DocumentDrivenDX/batten/pull/155).`;
  return `The studio's records host answered ${r.data?.code ?? r.status}`;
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
  // A change carries its key and when it was first sent (Batten keeps the receipt by both), the same on every retry.
  const body = { inputs, ...(key ? { key, issued_at: new Date().toISOString() } : {}) };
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
  // A session Batten's local host has ended (a forwarded identity has no session to end).
  if (signInBy === "local-session" && res.status === 403 && res.data?.code === "denied" && res.data?.status === "denied" && !res.data?.invocation) {
    signedInAs = null;
    await session(me);
    res = await send();
  }
  if (signInBy === "forwarded" && (res.data?.code === "records_host_unavailable" || (res.status === 403 && !res.data?.invocation))) throw new BattenError("BATTEN_SIGN_IN", forwardedRefusal(me, res));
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
  // On Databricks the workspace signs people out; the records host keeps no session of its own.
  if (signInBy === "forwarded") return;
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
  });
}

/* ---------- the organisation: its admins and teams (records studio_admin, team, team_member) ----------

   Each change is one of the records' actions, whose rules Batten checks (an
   admin can't remove the last admin or themselves; a team keeps an admin; only
   its admins change it). A form that edits a whole list is saved as the
   changes between what Batten has and what the form says: additions first,
   then new roles (promotions before demotions), then removals, so a valid end
   state is reached through valid steps. The first refusal stops the rest and
   says why. */

type TeamRole = "admin" | "builder" | "member";
type Member = { principal: string; role: TeamRole };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const RANK: Record<TeamRole, number> = { member: 1, builder: 2, admin: 3 };

/* Make the organisation's admins this list. */
export async function setAdmins(me: Me, next: string[]): Promise<string[]> {
  const now = (await snapshot(me)).studio_admin ?? [];
  for (const p of next) if (!now.some((r) => same(r.principal, p))) await change(me, "add-admin", { id: crypto.randomUUID(), principal: p });
  for (const r of now) if (!next.some((p) => same(r.principal, p))) await change(me, "remove-admin", { target: r.id });
  return next;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "team";

async function saveMembers(me: Me, team: string, next: Member[]) {
  const now = ((await snapshot(me)).team_member ?? []).filter((m) => m.team === team);
  const found = (p: string) => now.find((m) => same(m.principal, p));
  for (const m of next) if (!found(m.principal)) await change(me, "add-team-member", { id: crypto.randomUUID(), team, principal: m.principal, role: m.role });
  const moves = next.map((m) => ({ m, row: found(m.principal) })).filter((x) => x.row && x.row.role !== x.m.role).sort((a, b) => RANK[b.m.role] - RANK[a.m.role]);
  for (const { m, row } of moves) await change(me, "change-team-member", { target: row!.id, role: m.role });
  for (const row of now) if (!next.some((m) => same(m.principal, row.principal))) await change(me, "remove-team-member", { target: row.id });
}

/* Make a team: whoever makes it is its admin, with the members the form lists. */
export async function createTeam(me: Me, input: { name: string; description?: string; members?: Member[] }): Promise<string> {
  const taken = new Set(((await snapshot(me)).team ?? []).map((t) => t.id));
  let id = slug(input.name);
  for (let i = 2; taken.has(id); i++) id = `${slug(input.name)}-${i}`;
  const make = (key: string) => change(me, "create-team", { id: key, name: input.name, ...(input.description ? { description: input.description } : {}) });
  // A team this person can't see may already have the id.
  await make(id).catch((e) => { if (e instanceof BattenError && e.code === "DUPLICATE_KEY") return make(id = `${slug(input.name)}-${crypto.randomUUID().slice(0, 6)}`); throw e; });
  const mine = `user:${me.email.toLowerCase()}`;
  await saveMembers(me, id, [{ principal: mine, role: "admin" }, ...(input.members ?? []).filter((m) => !same(m.principal, mine))]);
  return id;
}

/* Change a team's name, description and members. */
export async function changeTeam(me: Me, id: string, input: { name?: string; description?: string; members?: Member[] }, was: { name: string; description: string }) {
  const named = input.name !== undefined && input.name !== was.name;
  const described = input.description !== undefined && input.description !== was.description;
  if (named || described) await change(me, "change-team", { target: id, ...(named ? { name: input.name } : {}), ...(described ? { description: input.description } : {}) });
  if (input.members) await saveMembers(me, id, input.members);
}

/* Remove a team (the studio says first whether apps or library items still belong to it). */
export const removeTeam = (me: Me, id: string) => change(me, "remove-team", { target: id });
