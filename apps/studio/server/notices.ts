/* Notices: what an app's people should know now, shown above the app ("This
   app will be archived on 31 January", "Timesheets are due Friday").

   A notice is the app's operational state, not its definition: it changes
   without a release, and every release shows it. Each has a tone, a message
   (and optional title), optional start and end times, an audience (everyone,
   or people with one of some roles or in one of some groups) and whether
   people may dismiss it.

   They are kept on the studio's Batten host (records app_notice and
   notice_dismissal, deploy/studio-records.mjs). Those who may change the app
   post, change and remove them there from the browser (src/notices.ts); a
   person dismisses one there for themselves. The studio's server reads them
   (records.ts) to work out which a person sees, since it holds the app's roles
   (its definition); and it posts and removes the archive notice itself
   (source "archive", lifecycle.ts).

   Once, it brings in the notices apps had before (each app's notices.json,
   renamed notices.imported.json, and the studio.notice_dismissals table). */

import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { dirOf } from "./apps.js";
import { database } from "./db.js";
import { recordsInUse, RecordsRefused, rowsOf, serverChange, type Row } from "./records.js";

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

/* A comma list as the record keeps it, and back. */
export const listOf = (v: unknown): string[] => (typeof v === "string" ? v.split(",").map((x) => x.trim()).filter(Boolean) : []);
const audienceOf = (r: Row): Audience => {
  const roles = listOf(r.audience_roles), groups = listOf(r.audience_groups);
  return roles.length || groups.length ? { ...(roles.length ? { roles } : {}), ...(groups.length ? { groups } : {}) } : { everyone: true };
};
const iso = (v: unknown) => (v == null || v === "" ? undefined : new Date(String(v)).toISOString());

/* A notice as the record keeps it, in the shape the studio's pages read. */
export function noticeOf(r: Row): Notice {
  return {
    id: String(r.id), tone: r.tone as Tone, message: String(r.message ?? ""),
    ...(r.title ? { title: String(r.title) } : {}),
    ...(iso(r.starts_at) ? { startsAt: iso(r.starts_at) } : {}),
    ...(iso(r.ends_at) ? { endsAt: iso(r.ends_at) } : {}),
    audience: audienceOf(r), dismissible: !!r.dismissible,
    ...(r.source === "archive" ? { source: "archive" as const } : {}),
    by: String(r.by ?? ""), at: iso(r.at) ?? "",
    ...(iso(r.changed_at) ? { changedAt: iso(r.changed_at) } : {}),
  };
}

/** The app's notices, oldest first (all of them: for those who may change the app). */
export function readNotices(appId: string): Notice[] {
  return rowsOf("app_notice").filter((r) => r.app === appId).map(noticeOf).sort((a, b) => a.at.localeCompare(b.at));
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
  const me = who.email.toLowerCase();
  const gone = new Set(rowsOf("notice_dismissal").filter((d) => String(d.person ?? "").toLowerCase() === me).map((d) => String(d.notice)));
  return shown.filter((n) => !(n.dismissible && gone.has(n.id)));
}

/* ---------- the studio's own notices (the app's lifecycle) ---------- */

/* The fields a post-notice takes, from a notice's input. */
export function noticeInputs(input: NoticeInput) {
  const a: any = input.audience ?? { everyone: true };
  return {
    tone: input.tone ?? "info",
    ...(input.title?.trim() ? { title: input.title.trim() } : {}),
    message: (input.message ?? "").trim(),
    ...(input.startsAt ? { starts_at: input.startsAt } : {}),
    ...(input.endsAt ? { ends_at: input.endsAt } : {}),
    ...(!a.everyone && a.roles?.length ? { audience_roles: a.roles.join(",") } : {}),
    ...(!a.everyone && a.groups?.length ? { audience_groups: a.groups.join(",") } : {}),
    dismissible: input.dismissible ?? true,
  };
}

/** Post the archive notice as the studio (replacing any it posted before). */
export async function postArchiveNotice(appId: string, input: NoticeInput) {
  if (!recordsInUse()) return;
  await removeNoticesFrom(appId, "archive");
  await serverChange("post-notice", { id: crypto.randomUUID(), app: appId, ...noticeInputs(input), source: "archive" });
}

/** Remove the notices the studio posted itself from one source (restoring an app removes its archive notice). */
export async function removeNoticesFrom(appId: string, source: "archive") {
  if (!recordsInUse()) return;
  for (const r of rowsOf("app_notice").filter((x) => x.app === appId && x.source === source)) await serverChange("remove-notice", { target: String(r.id) });
}

/* ---------- the notices apps had before ---------- */

const OLD = ["notices.json", "notices.imported.json"];

/* Bring in each registered app's notices.json once, with who dismissed which (the
   studio.notice_dismissals table), unless the records already have its notices. */
export async function importNotices(appIds: string[]) {
  if (!recordsInUse()) return;
  const have = new Set(rowsOf("app_notice").map((r) => String(r.app)));
  const registered = new Set(rowsOf("app").map((r) => String(r.id)));
  for (const id of appIds) {
    if (have.has(id) || !registered.has(id)) continue;
    const file = OLD.map((n) => join(dirOf(id), n)).find((f) => existsSync(f));
    if (!file) continue;
    let old: Notice[] = [];
    try { old = JSON.parse(readFileSync(file, "utf8")); } catch { /* unreadable: nothing to bring in */ }
    const dismissed = await oldDismissals(id);
    for (const n of Array.isArray(old) ? old : []) {
      if (!n?.message?.trim()) continue; // a notice with no message says nothing
      const nid = String(n.id ?? crypto.randomUUID());
      try {
        await serverChange("import-notice", { id: nid, app: id, ...noticeInputs(n), ...(n.source === "archive" ? { source: "archive" } : {}), by: n.by || "studio-server@localhost", at: n.at || new Date().toISOString(), ...(n.changedAt ? { changed_at: n.changedAt } : {}) });
      } catch (e) {
        if (e instanceof RecordsRefused) continue; // one the records' rules refuse (too many, no message) is left out
        throw e;
      }
      for (const d of dismissed.get(nid) ?? []) await serverChange("import-dismissal", { id: crypto.randomUUID(), notice: nid, person: d.person, at: d.at });
    }
    if (file.endsWith("notices.json")) renameSync(file, file.replace(/notices\.json$/, "notices.imported.json"));
  }
}

async function oldDismissals(appId: string): Promise<Map<string, Array<{ person: string; at: string }>>> {
  const out = new Map<string, Array<{ person: string; at: string }>>();
  try {
    const db = await database();
    const rows = await db.query<{ notice_id: string; person: string; at: string | Date }>(`SELECT "notice_id", "person", "at" FROM "studio"."notice_dismissals" WHERE "app_id" = $1`, [appId]);
    for (const r of rows) out.set(r.notice_id, [...(out.get(r.notice_id) ?? []), { person: r.person, at: new Date(r.at).toISOString() }]);
  } catch {
    // No such table: nobody dismissed anything.
  }
  return out;
}
