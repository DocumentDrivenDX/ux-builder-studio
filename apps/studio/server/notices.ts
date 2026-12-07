/* Notices: what an app's people should know now, shown above the app ("This
   app will be archived on 31 January", "Timesheets are due Friday").

   A notice is the app's operational state, not its definition: it changes
   without a release, and every release shows it. So it is kept beside the
   app's sharing and releases (notices.json in the app's folder), not in UMF.
   Each has a tone, a message (and optional title), optional start and end
   times, an audience (everyone, or people with one of some roles or in one of
   some groups) and whether people may dismiss it. Anyone who may change the
   app may post, change or remove one; the App Expert drafts them, a person
   posts. Dismissals are per person (studio.notice_dismissals).

   The lifecycle posts its own notice when an app is to be archived or is
   archived (source "archive"); restoring the app removes it. */

import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { AppError, dirOf } from "./apps.js";
import { database, type Executor } from "./db.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "./files.js";

export type Tone = "info" | "warning" | "success" | "error";
export const TONES: Tone[] = ["info", "warning", "success", "error"];
export type Audience = { everyone: true } | { roles?: string[]; groups?: string[] };
export type Notice = {
  id: string;
  tone: Tone;
  title?: string;
  message: string;
  startsAt?: string;
  endsAt?: string;
  audience: Audience;
  dismissible: boolean;
  /** Posted by the studio itself (the app's lifecycle), not by a person. */
  source?: "archive";
  by: string;
  at: string;
  changedAt?: string;
};
export type NoticeInput = Partial<Pick<Notice, "tone" | "title" | "message" | "startsAt" | "endsAt" | "audience" | "dismissible">>;

const MAX = 20;
const file = (appId: string) => join(dirOf(appId), "notices.json");

export function readNotices(appId: string): Notice[] {
  const f = file(appId);
  if (!existsSync(f)) return [];
  try {
    const v = JSON.parse(readFileSync(f, "utf8"));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function write(appId: string, notices: Notice[]) {
  mkdirSync(dirOf(appId), { recursive: true });
  writeFileSync(file(appId), JSON.stringify(notices, null, 2));
}

const when = (v: unknown, what: string) => {
  if (v == null || v === "") return undefined;
  const t = Date.parse(String(v));
  if (Number.isNaN(t)) throw new AppError(400, "NOTICE_INVALID", `${what} must be a date or a date and time`);
  return new Date(t).toISOString();
};

/* A notice's fields, checked: what a person or the App Expert may set. */
function clean(input: NoticeInput, base?: Notice): Omit<Notice, "id" | "by" | "at"> {
  const tone = (input.tone ?? base?.tone ?? "info") as Tone;
  if (!TONES.includes(tone)) throw new AppError(400, "NOTICE_INVALID", `Tone is info, warning, success or error, not ${tone}`);
  const message = String(input.message ?? base?.message ?? "").trim();
  if (!message) throw new AppError(400, "NOTICE_INVALID", "Write the notice's message");
  if (message.length > 600) throw new AppError(400, "NOTICE_INVALID", "Keep the message to 600 characters");
  const title = input.title === undefined ? base?.title : String(input.title ?? "").trim().slice(0, 120) || undefined;
  const startsAt = input.startsAt === undefined ? base?.startsAt : when(input.startsAt, "The start");
  const endsAt = input.endsAt === undefined ? base?.endsAt : when(input.endsAt, "The end");
  if (startsAt && endsAt && endsAt <= startsAt) throw new AppError(400, "NOTICE_INVALID", "The notice must end after it starts");
  const raw: any = input.audience ?? base?.audience ?? { everyone: true };
  const list = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 50);
  const audience: Audience = raw.everyone || (!list(raw.roles).length && !list(raw.groups).length)
    ? { everyone: true }
    : { ...(list(raw.roles).length ? { roles: list(raw.roles) } : {}), ...(list(raw.groups).length ? { groups: list(raw.groups) } : {}) };
  const dismissible = input.dismissible === undefined ? (base?.dismissible ?? true) : !!input.dismissible;
  return { tone, message, ...(title ? { title } : {}), ...(startsAt ? { startsAt } : {}), ...(endsAt ? { endsAt } : {}), audience, dismissible, ...(base?.source ? { source: base.source } : {}) };
}

export function postNotice(appId: string, input: NoticeInput & { source?: "archive" }, by: string): Notice {
  const notices = readNotices(appId);
  if (notices.length >= MAX) throw new AppError(409, "TOO_MANY_NOTICES", `An app shows at most ${MAX} notices; remove one first`);
  const n: Notice = { id: `n-${randomUUID().slice(0, 8)}`, ...clean(input), ...(input.source ? { source: input.source } : {}), by, at: new Date().toISOString() };
  write(appId, [...notices, n]);
  return n;
}

export function changeNotice(appId: string, id: string, input: NoticeInput): Notice {
  const notices = readNotices(appId);
  const i = notices.findIndex((n) => n.id === id);
  if (i < 0) throw new AppError(404, "NOTICE_NOT_FOUND", "There is no such notice");
  const n: Notice = { ...notices[i], ...clean(input, notices[i]), changedAt: new Date().toISOString() };
  notices[i] = n;
  write(appId, notices);
  return n;
}

export async function removeNotice(appId: string, id: string): Promise<void> {
  const notices = readNotices(appId);
  if (!notices.some((n) => n.id === id)) throw new AppError(404, "NOTICE_NOT_FOUND", "There is no such notice");
  write(appId, notices.filter((n) => n.id !== id));
  const db = await database();
  await ensure(db);
  await db.query(`DELETE FROM ${DISMISSED} WHERE "app_id" = $1 AND "notice_id" = $2`, [appId, id]);
}

/** Remove the notices the studio posted itself from one source (restoring an app removes its archive notice). */
export function removeNoticesFrom(appId: string, source: "archive") {
  const notices = readNotices(appId);
  if (notices.some((n) => n.source === source)) write(appId, notices.filter((n) => n.source !== source));
}

/* ---------- who sees which ---------- */

export const isCurrent = (n: Notice, now = new Date()) => (!n.startsAt || Date.parse(n.startsAt) <= now.getTime()) && (!n.endsAt || Date.parse(n.endsAt) > now.getTime());

export const isFor = (n: Notice, who: { roles: string[]; groups: string[] }) => {
  const a: any = n.audience;
  if (!a || a.everyone) return true;
  return (a.roles ?? []).some((r: string) => who.roles.includes(r)) || (a.groups ?? []).some((g: string) => who.groups.includes(g));
};

/** The notices this person sees now: current, for them, and not dismissed. */
export async function noticesFor(appId: string, who: { email: string; roles: string[]; groups: string[] }, now = new Date()): Promise<Notice[]> {
  const shown = readNotices(appId).filter((n) => isCurrent(n, now) && isFor(n, who));
  if (!shown.length) return [];
  const gone = await dismissedBy(appId, who.email);
  return shown.filter((n) => !(n.dismissible && gone.has(n.id)));
}

/* ---------- dismissals ---------- */

const DISMISSED = `"studio"."notice_dismissals"`;
let ready: Promise<void> | null = null;
function ensure(db: Executor) {
  ready ??= db.exec(`CREATE SCHEMA IF NOT EXISTS "studio"; CREATE TABLE IF NOT EXISTS ${DISMISSED} ("app_id" text NOT NULL, "notice_id" text NOT NULL, "person" text NOT NULL, "at" timestamptz NOT NULL DEFAULT now(), PRIMARY KEY ("app_id", "notice_id", "person"))`).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

async function dismissedBy(appId: string, person: string): Promise<Set<string>> {
  const db = await database();
  await ensure(db);
  const rows = await db.query<{ notice_id: string }>(`SELECT "notice_id" FROM ${DISMISSED} WHERE "app_id" = $1 AND "person" = $2`, [appId, person.toLowerCase()]);
  return new Set(rows.map((r) => r.notice_id));
}

export async function dismissNotice(appId: string, id: string, person: string): Promise<void> {
  const n = readNotices(appId).find((x) => x.id === id);
  if (!n) throw new AppError(404, "NOTICE_NOT_FOUND", "There is no such notice");
  if (!n.dismissible) throw new AppError(409, "NOTICE_STAYS", "This notice can't be dismissed");
  const db = await database();
  await ensure(db);
  await db.query(`INSERT INTO ${DISMISSED} ("app_id", "notice_id", "person") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [appId, id, person.toLowerCase()]);
}

/** Remove an app's dismissals (when it is purged; its notices go with its folder). */
export async function forgetNotices(appId: string): Promise<void> {
  const db = await database();
  await ensure(db);
  await db.query(`DELETE FROM ${DISMISSED} WHERE "app_id" = $1`, [appId]);
}
