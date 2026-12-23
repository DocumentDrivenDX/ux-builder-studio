/* Apps' schedules: the studio as the host that fires them (Batten
   batten.jobs.schedules/1, CONTRACT-020; runs as CONTRACT-021 says).

   An app declares each schedule (umf.app `schedules`): the action it runs,
   when (a cron or a repeating interval, in a time zone), its catch-up rule
   and the role the run has. The studio fires the schedules of each app's
   newest release, on its live data, every TICK_MS:
   - a run does not borrow anyone's authority. It runs as the app itself
     (Batten CONTRACT-021 rule 2), an identity named after the schedule with
     only the role the schedule declares, so the app's access rules and the
     action's authorization apply to it as to a person with that role. It
     reads and changes only the app's own data: the data catalog answers as a
     person, and a schedule has none (the validator refuses a schedule in an
     app that reads the catalog);
   - publishing the release is the owner's confirmation of the schedule (who
     it runs as, what it changes, when); the owner or an editor may pause and
     resume it, on the studio's Batten host (record schedule_pause,
     deploy/studio-records.mjs), which this reads (records.ts);
   - firing is idempotent: each firing is claimed once (studio.schedule_runs,
     keyed by app, schedule and instant), so a second studio process, or a
     restart mid-tick, can't fire it twice. A firing missed while the studio
     was down is skipped (catch_up none) or fired once (latest);
   - access is checked again at every firing: an archived app, one with no owner, a release that
     no longer has the schedule, or a role or action the release no longer
     has, fires nothing;
   - what a run sends goes through notifications.ts, idempotent by the run.

   The run, its outcome and what it changed and sent are recorded, for the
   app's builders to see; the changes themselves are in the app's audit
   trail, attributed to the schedule. */

import { appModelFor } from "./app-model.js";
import { connectorHandlers, dueFiring, indexDefinition, nextFirings, runAction } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { readAccess } from "./access.js";
import { AppError, emitChange, getApp, listApps } from "./apps.js";
import { appStore, database, liveSchemaFor, type Executor } from "./db.js";
import { secretStore } from "./host.js";
import { isArchived } from "./lifecycle.js";
import { deliver, liveAddressFor, sampleAddressing, type Delivery, type Outgoing } from "./notifications.js";
import { readReleases, releaseDefinition } from "./releases.js";
import { fresh, recordsInUse, rowsOf, serverChange } from "./records.js";

/* Is the schedule paused: on the studio's Batten host (record schedule_pause). */
const pauseOf = (appId: string, scheduleId: string) => rowsOf("schedule_pause").find((r) => r.app === appId && r.schedule === scheduleId) ?? null;

export const TICK_MS = 30_000;
const STATE = `"studio"."schedule_state"`;
const RUNS = `"studio"."schedule_runs"`;

let ready: Promise<void> | null = null;
function ensure(db: Executor) {
  ready ??= db.exec(`CREATE SCHEMA IF NOT EXISTS "studio";
CREATE TABLE IF NOT EXISTS ${STATE} (
  "app_id" text NOT NULL,
  "schedule_id" text NOT NULL,
  "checked_at" timestamptz NOT NULL,
  "paused" boolean NOT NULL DEFAULT false,
  "paused_by" text,
  PRIMARY KEY ("app_id", "schedule_id")
);
CREATE TABLE IF NOT EXISTS ${RUNS} (
  "app_id" text NOT NULL,
  "schedule_id" text NOT NULL,
  "fire_at" timestamptz NOT NULL,
  "release" integer,
  "data" text NOT NULL DEFAULT 'live',
  "started_at" timestamptz NOT NULL,
  "finished_at" timestamptz,
  "outcome" text,
  "code" text,
  "message" text,
  "changed" integer NOT NULL DEFAULT 0,
  "sent" integer NOT NULL DEFAULT 0,
  "refused" integer NOT NULL DEFAULT 0,
  PRIMARY KEY ("app_id", "schedule_id", "fire_at", "data")
);`).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export type Schedule = { id: string; title?: string; description?: string; action: string; when: string; timezone: string; catch_up?: "none" | "latest"; role: string };
export type ScheduleRun = { fireAt: string; release: number | null; data: "live" | "draft"; startedAt: string; finishedAt: string | null; outcome: string | null; code: string | null; message: string | null; changed: number; sent: number; refused: number };

export const schedulesOf = (doc: AppDefinition): Schedule[] => doc.extensions?.["umf.app"]?.schedules ?? [];

/** Who a scheduled run is: the app itself, with the schedule's one role. */
export function scheduleIdentity(doc: AppDefinition, s: Schedule) {
  const app = doc.extensions?.["umf.app"] ?? {};
  return { id: `schedule:${s.id}`, name: `${s.title ?? s.id} (${app.name ?? doc.id}, on a schedule)`, roles: [s.role], attributes: { schedule: s.id }, live: true };
}

/** The release a schedule runs on: the newest one published (the live data is at its data model). */
export function scheduledRelease(appId: string): number | null {
  const state = readReleases(appId);
  const ns = Object.values(state.channels).filter((n): n is number => n != null);
  return ns.length ? Math.max(...ns) : null;
}

// A schedule runs as the app: AI steps use the host's model with no person's token (refused on hosts that call models as a person).
const liveHandlers = (appId: string) => connectorHandlers({ mode: "live", appId, secret: (purpose: string) => secretStore().get(appId, purpose), model: appModelFor(null) as any });

/** Run a schedule's action once on the live data, as the app, and deliver what it sends. */
export async function runScheduleLive(appId: string, release: number, doc: AppDefinition, s: Schedule, runKey: string): Promise<{ ok: boolean; code?: string; message?: string; changed: number; delivery: Delivery }> {
  const identity = scheduleIdentity(doc, s);
  const idx = indexDefinition(doc);
  const schema = liveSchemaFor(appId);
  const store = appStore(doc, { schema, release, actor: { email: null, name: identity.name, roles: identity.roles }, action: s.action });
  const result: any = await runAction(idx, store, identity, s.action, {}, { now: new Date().toISOString(), handlers: liveHandlers(appId) });
  let delivery: Delivery = { sent: 0, repeated: 0, refused: [] };
  if (result.ok) {
    emitChange(appId, release, "live");
    const outgoing: Outgoing[] = result.notifications ?? [];
    if (outgoing.length) {
      delivery = await deliver(doc, "live", outgoing, { address: await liveAddressFor(doc, store), sender: s.title ?? s.id, runKey });
      emitChange(appId, release, "inbox");
    }
  }
  return { ok: !!result.ok, code: result.code, message: result.message, changed: (result.changed ?? []).length, delivery };
}

/** Why a schedule can't run on this release, or null. */
function cannotRun(doc: AppDefinition, s: Schedule): string | null {
  const idx = indexDefinition(doc);
  if (idx.sources.size) return "the app reads the data catalog, which answers only as a person; a schedule runs as the app";
  if (!idx.actions.get(s.action)) return `the release has no action ${s.action}`;
  if (!(idx.app.roles ?? []).some((r: any) => r.id === s.role)) return `the release has no role ${s.role}`;
  return null;
}

/* One pass over every app: fire what is due. */
export async function tick(now = Date.now()): Promise<number> {
  const db = await database();
  await ensure(db);
  // What is paused, as the records host has it now (no request read it for this tick).
  await fresh();
  let fired = 0;
  for (const { id: appId } of listApps()) {
    const release = scheduledRelease(appId);
    if (release == null || isArchived(appId) || !readAccess(appId).owner) continue;
    let doc: AppDefinition;
    try {
      doc = releaseDefinition(appId, release);
    } catch {
      continue;
    }
    for (const s of schedulesOf(doc)) {
      const [st] = await db.query<any>(`SELECT "checked_at" FROM ${STATE} WHERE "app_id" = $1 AND "schedule_id" = $2`, [appId, s.id]);
      // First sight: nothing before now fires (publishing is when it starts).
      const since = st ? new Date(st.checked_at).getTime() : now;
      await db.query(`INSERT INTO ${STATE} ("app_id", "schedule_id", "checked_at") VALUES ($1, $2, $3) ON CONFLICT ("app_id", "schedule_id") DO UPDATE SET "checked_at" = EXCLUDED."checked_at"`, [appId, s.id, new Date(now).toISOString()]);
      if (!st || pauseOf(appId, s.id)) continue;
      let at: number | null;
      try {
        at = dueFiring(s.when, s.timezone, s.catch_up ?? "none", since, now);
      } catch {
        continue; // The validator refuses a bad `when`; an old release with one fires nothing.
      }
      if (at == null) continue;
      const fireAt = new Date(at).toISOString();
      const claimed = await db.query(`INSERT INTO ${RUNS} ("app_id", "schedule_id", "fire_at", "release", "data", "started_at") VALUES ($1, $2, $3, $4, 'live', now()) ON CONFLICT DO NOTHING RETURNING 1`, [appId, s.id, fireAt, release]);
      if (!claimed.length) continue;
      fired++;
      const why = cannotRun(doc, s);
      const finish = (outcome: string, code: string | null, message: string | null, changed = 0, d?: Delivery) =>
        db.query(`UPDATE ${RUNS} SET "finished_at" = now(), "outcome" = $5, "code" = $6, "message" = $7, "changed" = $8, "sent" = $9, "refused" = $10 WHERE "app_id" = $1 AND "schedule_id" = $2 AND "fire_at" = $3 AND "data" = $4`,
          [appId, s.id, fireAt, "live", outcome, code, message, changed, d?.sent ?? 0, d?.refused.length ?? 0]);
      if (why) {
        await finish("skipped", "CANNOT_RUN", why);
        continue;
      }
      try {
        const r = await runScheduleLive(appId, release, doc, s, `schedule:${s.id}:${fireAt}`);
        const refusedNote = r.delivery.refused.length ? `; not sent to ${r.delivery.refused.map((x) => `${x.to} (${x.why})`).join(", ")}` : "";
        await finish(r.ok ? "ok" : "refused", r.code ?? null, r.ok ? (refusedNote ? refusedNote.slice(2) : null) : r.message ?? null, r.changed, r.delivery);
      } catch (e: any) {
        await finish("failed", e?.code ?? "FAILED", String(e?.message ?? e).slice(0, 1000));
      }
    }
  }
  return fired;
}

/**
 * Run a schedule of the draft now, on its sample data, as the schedule would
 * (the app, with the schedule's role), at the sample data's clock; its
 * messages go to the sample people's inboxes. The builder's (and the App
 * Expert's) way to see what a schedule does before it is released.
 */
export async function tryScheduleOnDraft(appId: string, scheduleId: string) {
  const { definition, version } = await getApp(appId);
  const s = schedulesOf(definition).find((x) => x.id === scheduleId);
  if (!s) throw new AppError(404, "SCHEDULE_UNKNOWN", `The app has no schedule ${scheduleId}`);
  const why = cannotRun(definition, s);
  if (why) throw new AppError(409, "SCHEDULE_CANNOT_RUN", `${s.title ?? s.id} can't run: ${why}`);
  const identity = scheduleIdentity(definition, s);
  const idx = indexDefinition(definition);
  const store = appStore(definition, { actor: { email: null, name: identity.name, roles: identity.roles }, action: s.action });
  const result: any = await runAction(idx, store, identity, s.action, {}, { now: definition.extensions?.["umf.app"]?.samples?.clock, handlers: connectorHandlers({ mode: "sample" }) });
  let delivery: Delivery = { sent: 0, repeated: 0, refused: [] };
  if (result.ok) {
    emitChange(appId, version, "data");
    delivery = await deliver(definition, "draft", result.notifications ?? [], { address: sampleAddressing(definition), sender: s.title ?? s.id });
    if (delivery.sent) emitChange(appId, version, "inbox");
  }
  const out = { ok: !!result.ok, code: result.code, message: result.message, changed: (result.changed ?? []).length, delivery };
  await recordDraftRun(appId, s.id, out);
  return out;
}

/** Record a try on the sample data (the builder's Run now), so it shows with the live runs. */
export async function recordDraftRun(appId: string, scheduleId: string, r: { ok: boolean; code?: string; message?: string; changed: number; delivery: Delivery }) {
  const db = await database();
  await ensure(db);
  const at = new Date().toISOString();
  await db.query(`INSERT INTO ${RUNS} ("app_id", "schedule_id", "fire_at", "release", "data", "started_at", "finished_at", "outcome", "code", "message", "changed", "sent", "refused") VALUES ($1, $2, $3, NULL, 'draft', $3, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING`,
    [appId, scheduleId, at, r.ok ? "ok" : "refused", r.code ?? null, r.message ?? null, r.changed, r.delivery.sent, r.delivery.refused.length]);
}

/** Each schedule of the app (as its draft declares them), whether it runs, when next, and its last runs. */
export async function scheduleStatus(appId: string, draft: AppDefinition, now = Date.now()) {
  const db = await database();
  await ensure(db);
  const release = scheduledRelease(appId);
  let live: Schedule[] = [];
  try {
    live = release == null ? [] : schedulesOf(releaseDefinition(appId, release));
  } catch {
    live = [];
  }
  const all = [...schedulesOf(draft)];
  for (const s of live) if (!all.some((x) => x.id === s.id)) all.push(s);
  const out = [];
  for (const s of all) {
    const pause = pauseOf(appId, s.id);
    const runs = await db.query<any>(`SELECT * FROM ${RUNS} WHERE "app_id" = $1 AND "schedule_id" = $2 ORDER BY "started_at" DESC LIMIT 10`, [appId, s.id]);
    const released = live.find((x) => x.id === s.id) ?? null;
    let next: string[] = [];
    try {
      next = released && !pause && !isArchived(appId) ? nextFirings(released.when, released.timezone, now, 3).map((t: number) => new Date(t).toISOString()) : [];
    } catch {
      next = [];
    }
    out.push({
      schedule: s,
      inDraft: schedulesOf(draft).some((x) => x.id === s.id),
      released: !!released,
      paused: !!pause,
      pausedBy: pause?.by ?? null,
      pauseId: pause ? String(pause.id) : null,
      next,
      runs: runs.map((r): ScheduleRun => ({ fireAt: new Date(r.fire_at).toISOString(), release: r.release, data: r.data, startedAt: new Date(r.started_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null, outcome: r.outcome, code: r.code, message: r.message, changed: r.changed, sent: r.sent, refused: r.refused })),
    });
  }
  return { release, schedules: out };
}

/* Pausing and resuming are the browser's, on Batten (src/app-records.ts). Once, the
   schedules paused before that are paused there too (as the studio), and no longer
   marked here. */
export async function importPauses(appIds: string[]) {
  if (!recordsInUse()) return;
  const db = await database();
  await ensure(db);
  const registered = new Set(rowsOf("app").map((r) => String(r.id)));
  const rows = await db.query<{ app_id: string; schedule_id: string }>(`SELECT "app_id", "schedule_id" FROM ${STATE} WHERE "paused"`);
  for (const r of rows) {
    if (!appIds.includes(r.app_id) || !registered.has(r.app_id)) continue;
    if (!pauseOf(r.app_id, r.schedule_id)) await serverChange("pause-schedule", { id: crypto.randomUUID(), app: r.app_id, schedule: r.schedule_id });
    await db.query(`UPDATE ${STATE} SET "paused" = false, "paused_by" = NULL WHERE "app_id" = $1 AND "schedule_id" = $2`, [r.app_id, r.schedule_id]);
  }
}

/** Forget an app's schedules' state and runs (when it is purged). */
export async function forgetSchedules(appId: string) {
  const db = await database();
  await ensure(db);
  await db.query(`DELETE FROM ${STATE} WHERE "app_id" = $1`, [appId]);
  await db.query(`DELETE FROM ${RUNS} WHERE "app_id" = $1`, [appId]);
}

let timer: NodeJS.Timeout | null = null;
let running = false;
/** Start firing schedules (STUDIO_SCHEDULES=off leaves them stopped). */
export function startScheduler() {
  if (timer || process.env.STUDIO_SCHEDULES === "off") return;
  const go = async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } catch (e: any) {
      console.error(`schedules: ${e?.message ?? e}`);
    } finally {
      running = false;
    }
  };
  timer = setInterval(go, TICK_MS);
  timer.unref();
  void go();
}
export function stopScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}
