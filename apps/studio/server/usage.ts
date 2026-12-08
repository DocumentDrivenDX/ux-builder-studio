/* Who uses each app, and how: the studio's own record as the apps' host.

   One row per app, person, release and day (studio.app_usage): visits
   (opening the app, counted again after half an hour away), changes (actions
   that succeeded) and the last time. A release is its number; 0 is the draft.
   Building is not using: someone who may change an app is recorded on its
   releases, not while they preview its draft.

   Recording never gets in the way: it is queued and written after the
   request, and a failure is logged, not raised.

   From these rows: people in the last 7 and 30 days, visits and changes per
   day, who used it last, and how many people are on each release (adoption).
   Owners see the people by name; the catalog shows how many used each app
   this month. An app's data (rows and storage of its draft and live data) is
   read from the database itself (db.ts schemaStats).

   Batten records operations' audit, not use; this is the host's operational
   record and a candidate for Batten (docs/batten-alignment.md). */

import { database, type Executor } from "./db.js";

const TABLE = `"studio"."app_usage"`;
const VISIT_GAP_MS = 30 * 60 * 1000;
const DAY_MS = 86_400_000;

let ready: Promise<void> | null = null;
function ensure(db: Executor) {
  ready ??= db.exec(`CREATE SCHEMA IF NOT EXISTS "studio";
CREATE TABLE IF NOT EXISTS ${TABLE} (
  "app_id" text NOT NULL,
  "person" text NOT NULL,
  "name" text,
  "release" integer NOT NULL,
  "day" date NOT NULL,
  "visits" integer NOT NULL DEFAULT 0,
  "changes" integer NOT NULL DEFAULT 0,
  "last_at" timestamptz NOT NULL,
  PRIMARY KEY ("app_id", "person", "release", "day")
);
CREATE INDEX IF NOT EXISTS "app_usage_day" ON ${TABLE} ("app_id", "day");`).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export type Use = { appId: string; person: string; name?: string | null; release: number; kind: "visit" | "change"; count?: number; at?: Date };

/* The last visit counted, per app, person and release: a visit is counted
   again only after half an hour away. */
const lastSeen = new Map<string, number>();
let queue: Promise<void> = Promise.resolve();

/** Record a use, after the request. Returns at once. */
export function recordUse(use: Use): void {
  const at = use.at ?? new Date();
  if (use.kind === "visit") {
    const k = `${use.appId}\u0000${use.person}\u0000${use.release}`;
    const prev = lastSeen.get(k) ?? 0;
    lastSeen.set(k, at.getTime());
    if (at.getTime() - prev < VISIT_GAP_MS) return void touch(use, at);
  }
  enqueue(use, at, use.kind === "visit" ? 1 : 0, use.kind === "change" ? (use.count ?? 1) : 0);
}

/* A visit inside the same half hour still moves "last used". */
function touch(use: Use, at: Date) {
  enqueue(use, at, 0, 0);
}

function enqueue(use: Use, at: Date, visits: number, changes: number) {
  queue = queue.then(async () => {
    try {
      const db = await database();
      await ensure(db);
      await db.query(
        `INSERT INTO ${TABLE} ("app_id", "person", "name", "release", "day", "visits", "changes", "last_at") VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT ("app_id", "person", "release", "day") DO UPDATE SET "visits" = ${TABLE}."visits" + EXCLUDED."visits", "changes" = ${TABLE}."changes" + EXCLUDED."changes", "last_at" = GREATEST(${TABLE}."last_at", EXCLUDED."last_at"), "name" = COALESCE(EXCLUDED."name", ${TABLE}."name")`,
        [use.appId, use.person.toLowerCase(), use.name ?? null, use.release, at.toISOString().slice(0, 10), visits, changes, at.toISOString()],
      );
    } catch (e) {
      console.error(`usage: not recorded (${(e as Error).message})`);
    }
  });
}

/** Wait for every queued use (tests, and before the server exits). */
export const flushUsage = () => queue;

export type Activity = {
  people7: number;
  people30: number;
  visits30: number;
  changes30: number;
  lastUsed: string | null;
  /** The last 30 days, oldest first. */
  days: Array<{ day: string; people: number; visits: number; changes: number }>;
  /** People on each release in the last 30 days (0 is the draft). */
  releases: Array<{ release: number; people: number; lastUsed: string }>;
  /** Everyone who used it, most recent first (owners only). */
  people?: Array<{ person: string; name: string | null; lastUsed: string; visits30: number; changes30: number; release: number }>;
};

export async function appActivity(appId: string, { withPeople, now = new Date() }: { withPeople: boolean; now?: Date }): Promise<Activity> {
  await queue;
  const db = await database();
  await ensure(db);
  const since = (days: number) => new Date(now.getTime() - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  const [totals] = await db.query<any>(
    `SELECT count(DISTINCT CASE WHEN "day" >= $2 THEN "person" END) AS p7, count(DISTINCT CASE WHEN "day" >= $3 THEN "person" END) AS p30,
            COALESCE(sum(CASE WHEN "day" >= $3 THEN "visits" END), 0) AS v30, COALESCE(sum(CASE WHEN "day" >= $3 THEN "changes" END), 0) AS c30, max("last_at") AS last
       FROM ${TABLE} WHERE "app_id" = $1`,
    [appId, since(7), since(30)],
  );
  const perDay = await db.query<any>(`SELECT "day"::text AS day, count(DISTINCT "person") AS people, sum("visits") AS visits, sum("changes") AS changes FROM ${TABLE} WHERE "app_id" = $1 AND "day" >= $2 GROUP BY "day"`, [appId, since(30)]);
  const byDay = new Map(perDay.map((r) => [dayOf(r.day), r]));
  const days = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(now.getTime() - (29 - i) * DAY_MS).toISOString().slice(0, 10);
    const r = byDay.get(day);
    return { day, people: Number(r?.people ?? 0), visits: Number(r?.visits ?? 0), changes: Number(r?.changes ?? 0) };
  });
  const releases = (await db.query<any>(`SELECT "release", count(DISTINCT "person") AS people, max("last_at") AS last FROM ${TABLE} WHERE "app_id" = $1 AND "day" >= $2 GROUP BY "release" ORDER BY "release" DESC`, [appId, since(30)]))
    .map((r) => ({ release: Number(r.release), people: Number(r.people), lastUsed: iso(r.last) }));
  const out: Activity = { people7: Number(totals?.p7 ?? 0), people30: Number(totals?.p30 ?? 0), visits30: Number(totals?.v30 ?? 0), changes30: Number(totals?.c30 ?? 0), lastUsed: totals?.last ? iso(totals.last) : null, days, releases };
  if (withPeople) {
    const rows = await db.query<any>(
      `SELECT "person", max("name") AS name, max("last_at") AS last,
              COALESCE(sum(CASE WHEN "day" >= $2 THEN "visits" END), 0) AS v30, COALESCE(sum(CASE WHEN "day" >= $2 THEN "changes" END), 0) AS c30,
              (array_agg("release" ORDER BY "last_at" DESC))[1] AS release
         FROM ${TABLE} WHERE "app_id" = $1 GROUP BY "person" ORDER BY max("last_at") DESC LIMIT 500`,
      [appId, since(30)],
    );
    out.people = rows.map((r) => ({ person: r.person, name: r.name, lastUsed: iso(r.last), visits30: Number(r.v30), changes30: Number(r.c30), release: Number(r.release) }));
  }
  return out;
}

/** People who used each app in the last 30 days (the catalog's "N people this month"). */
export async function peopleThisMonth(now = new Date()): Promise<Map<string, number>> {
  await queue;
  const db = await database();
  await ensure(db);
  const rows = await db.query<any>(`SELECT "app_id", count(DISTINCT "person") AS people FROM ${TABLE} WHERE "day" >= $1 GROUP BY "app_id"`, [new Date(now.getTime() - 29 * DAY_MS).toISOString().slice(0, 10)]);
  return new Map(rows.map((r) => [r.app_id, Number(r.people)]));
}

/** When anyone last used the app (for how long an archived app has been idle). */
export async function lastUsed(appId: string): Promise<string | null> {
  await queue;
  const db = await database();
  await ensure(db);
  const [r] = await db.query<any>(`SELECT max("last_at") AS last FROM ${TABLE} WHERE "app_id" = $1`, [appId]);
  return r?.last ? iso(r.last) : null;
}

/** Has this person used the app (any release)? */
export async function hasUsed(appId: string, person: string): Promise<boolean> {
  await queue;
  const db = await database();
  await ensure(db);
  const rows = await db.query(`SELECT 1 FROM ${TABLE} WHERE "app_id" = $1 AND "person" = $2 LIMIT 1`, [appId, person.toLowerCase()]);
  return rows.length > 0;
}

/** Remove an app's usage (when it is purged). */
export async function forgetUsage(appId: string): Promise<void> {
  await flushUsage();
  const db = await database();
  await ensure(db);
  await db.query(`DELETE FROM ${TABLE} WHERE "app_id" = $1`, [appId]);
  for (const k of [...lastSeen.keys()]) if (k.startsWith(`${appId}\u0000`)) lastSeen.delete(k);
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const dayOf = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
