/* An app's lifecycle as its host keeps it: active, then archived, then purged.

   - Archive (the owner), now or on a date. Until then, a notice tells the
     app's people when (lifecycle posts it; restoring removes it). Once
     archived, the app is read-only (every action and change is refused with
     ARCHIVED, its data can still be read), it is hidden from the catalog for
     everyone but those who may change it, and it can't be published.
   - Restore (the owner): back to active, as it was.
   - Purge (the owner, typing the app's id): once archived, and nobody has
     used or changed it for PURGE_AFTER_DAYS (STUDIO_PURGE_AFTER_DAYS,
     default 30), everything goes: its draft and live data (schemas, tables,
     audit trail), the database roles UMF made for them, its definition,
     versions, releases, sharing and notices, its secrets, and its usage. A
     line in the studio's lifecycle log records that it was purged, by whom.
   - An app that was never published keeps its one-step delete.

   The state is kept in the app's folder (lifecycle.json). Archiving on a date
   needs no scheduler: the state is worked out when it is read.

   Batten's platform-assets has no destroy yet ("removing an app retains its
   assets"), so purging is the studio's own until it does
   (docs/batten-alignment.md). */

import { join } from "node:path";
import { AppError, dirOf, emitChange, getApp, serialized } from "./apps.js";
import { dropAppData, liveSchemaFor, schemaFor } from "./db.js";
import { dataDir, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "./files.js";
import { forgetSecrets } from "./host.js";
import { forgetNotices, postNotice, removeNoticesFrom, type Notice } from "./notices.js";
import { readReleases, releaseDefinition } from "./releases.js";
import { compileDeployment } from "./umf.js";
import { forgetUsage, lastUsed } from "./usage.js";
import { forgetMessages } from "./notifications.js";
import { conversations } from "./agent/conversations.js";

const DAY_MS = 86_400_000;
export const purgeAfterDays = () => {
  const n = Number(process.env.STUDIO_PURGE_AFTER_DAYS ?? 30);
  return Number.isFinite(n) && n >= 0 ? n : 30;
};

type Stored = { archiveAt?: string; archivedAt?: string; archivedBy?: string; reason?: string; restoredAt?: string; restoredBy?: string };
export type Lifecycle = {
  state: "active" | "archiving" | "archived";
  /** When it is to be archived (archiving) or was (archived). */
  archiveAt: string | null;
  archivedBy: string | null;
  reason: string | null;
};

const file = (id: string) => join(dirOf(id), "lifecycle.json");
const readStored = (id: string): Stored => {
  const f = file(id);
  if (!existsSync(f)) return {};
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return {};
  }
};
const writeStored = (id: string, s: Stored) => {
  mkdirSync(dirOf(id), { recursive: true });
  writeFileSync(file(id), JSON.stringify(s, null, 2));
};

export function lifecycleOf(id: string, now = new Date()): Lifecycle {
  const s = readStored(id);
  const at = s.archivedAt ?? s.archiveAt ?? null;
  if (!at) return { state: "active", archiveAt: null, archivedBy: null, reason: null };
  return { state: Date.parse(at) <= now.getTime() ? "archived" : "archiving", archiveAt: at, archivedBy: s.archivedBy ?? null, reason: s.reason ?? null };
}

export const isArchived = (id: string, now = new Date()) => lifecycleOf(id, now).state === "archived";

/** Refuse a change to an archived app. */
export function refuseIfArchived(id: string) {
  if (isArchived(id)) throw new AppError(423, "ARCHIVED", "This app is archived: it can be read, but nothing in it can be changed. Its owner can restore it");
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function archiveApp(id: string, { at, reason, by }: { at?: string | null; reason?: string | null; by: string }) {
  return serialized(id, async () => {
    const now = new Date();
    let when = now;
    if (at) {
      const t = Date.parse(String(at));
      if (Number.isNaN(t)) throw new AppError(400, "ARCHIVE_DATE", "Give the date to archive it on, or archive it now");
      when = t > now.getTime() ? new Date(t) : now;
    }
    const why = reason ? String(reason).trim().slice(0, 300) : "";
    const scheduled = when.getTime() > now.getTime();
    if (lifecycleOf(id, now).state === "archived") throw new AppError(409, "ARCHIVED", "This app is already archived");
    writeStored(id, scheduled ? { archiveAt: when.toISOString(), archivedBy: by, ...(why ? { reason: why } : {}) } : { archivedAt: now.toISOString(), archivedBy: by, ...(why ? { reason: why } : {}) });
    // The app's people hear about it: one notice, replaced if the date changes.
    removeNoticesFrom(id, "archive");
    postNotice(id, {
      tone: "warning",
      title: scheduled ? `This app will be archived on ${day(when.toISOString())}` : "This app is archived",
      message: `${scheduled ? "After that you can still read it, but not change anything." : "You can still read it, but not change anything."}${why ? ` ${why}` : ""}`,
      dismissible: scheduled,
      audience: { everyone: true },
      source: "archive",
    }, by);
    emitChange(id, 0, "release");
    return lifecycleOf(id);
  });
}

export function restoreApp(id: string, by: string) {
  return serialized(id, async () => {
    if (lifecycleOf(id).state === "active") throw new AppError(409, "NOT_ARCHIVED", "This app is not archived");
    writeStored(id, { restoredAt: new Date().toISOString(), restoredBy: by } as Stored);
    removeNoticesFrom(id, "archive");
    emitChange(id, 0, "release");
    return lifecycleOf(id);
  });
}

/* The archive notice as it reads now: once the date has come, it says the
   app is archived, and stays (it can't be dismissed). */
export function archiveNoticeNow(n: Notice, lc: Lifecycle): Notice {
  if (n.source !== "archive" || lc.state !== "archived") return n;
  return { ...n, title: "This app is archived", message: `You can still read it, but not change anything.${lc.reason ? ` ${lc.reason}` : ""}`, dismissible: false };
}

/* ---------- purging ---------- */

export type PurgeState = {
  lifecycle: Lifecycle;
  /** When anyone last used, changed or archived the app. */
  lastActivity: string | null;
  idleDays: number;
  afterDays: number;
  /** The earliest it can be purged (null while not archived). */
  purgeableAt: string | null;
  canPurge: boolean;
  why: string;
};

export async function purgeState(id: string, now = new Date()): Promise<PurgeState> {
  const lc = lifecycleOf(id, now);
  const afterDays = purgeAfterDays();
  const { history } = await getApp(id);
  const times = [await lastUsed(id), history.at(-1)?.at ?? null, lc.state === "archived" ? lc.archiveAt : null].filter(Boolean) as string[];
  const lastActivity = times.length ? times.reduce((a, b) => (a > b ? a : b)) : null;
  const idleDays = lastActivity ? Math.floor((now.getTime() - Date.parse(lastActivity)) / DAY_MS) : 0;
  if (lc.state !== "archived") return { lifecycle: lc, lastActivity, idleDays, afterDays, purgeableAt: null, canPurge: false, why: "Only an archived app can be purged: archive it first" };
  const purgeableAt = new Date(Date.parse(lastActivity ?? lc.archiveAt!) + afterDays * DAY_MS).toISOString();
  const canPurge = now.getTime() >= Date.parse(purgeableAt);
  return { lifecycle: lc, lastActivity, idleDays, afterDays, purgeableAt, canPurge, why: canPurge ? `Nobody has used or changed it for ${idleDays} days` : `It can be purged once nobody has used or changed it for ${afterDays} days: from ${day(purgeableAt)}` };
}

export type Purged = { app: string; schemas: string[]; roles: string[]; kept: string[]; secrets: number; conversations: number };

export function purgeApp(id: string, { confirm, by }: { confirm: string; by: string }): Promise<Purged> {
  return serialized(id, async () => {
    if (String(confirm ?? "").trim() !== id) throw new AppError(400, "CONFIRM_PURGE", `To purge it, type the app's id: ${id}`);
    const p = await purgeState(id);
    if (!p.canPurge) throw new AppError(409, "NOT_PURGEABLE", p.why);
    const { definition } = await getApp(id);
    // The roles UMF made, named exactly: the draft's, and each release's on the live data.
    const roles = new Set<string>((await compileDeployment(definition, schemaFor(id))).roles);
    for (const r of readReleases(id).releases) {
      const doc = (() => { try { return releaseDefinition(id, r.release); } catch { return null; } })();
      if (doc) for (const role of (await compileDeployment(doc, liveSchemaFor(id))).roles) roles.add(role);
    }
    const dropped = await dropAppData([schemaFor(id), liveSchemaFor(id)], [...roles]);
    const secrets = (definition.extensions?.["umf.connect"]?.secrets ?? []).map((s: any) => s.id);
    await forgetSecrets(id, secrets);
    await forgetUsage(id);
    await forgetNotices(id);
    await forgetMessages(id);
    await (await import("./schedules.js")).forgetSchedules(id);
    (await import("./library.js")).forgetAppAssets(id);
    const unfiled = conversations.unscope(id);
    emitChange(id, 0, "definition"); // told while the studio still knows who may hear of it; they look once it is gone
    rmSync(dirOf(id), { recursive: true, force: true });
    const entry = { at: new Date().toISOString(), app: id, name: definition.extensions?.["umf.app"]?.name ?? id, by, idleDays: p.idleDays, schemas: dropped.schemas, roles: dropped.roles.length, kept: dropped.kept };
    const log = join(dataDir(), "lifecycle.jsonl");
    const before = existsSync(log) ? readFileSync(log, "utf8") : "";
    writeFileSync(log, before + JSON.stringify(entry) + "\n");
    return { app: id, schemas: dropped.schemas, roles: dropped.roles, kept: dropped.kept, secrets: secrets.length, conversations: unfiled };
  });
}
