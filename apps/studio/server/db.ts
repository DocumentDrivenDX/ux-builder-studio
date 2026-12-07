/* The studio's database: PostgreSQL 18, embedded (PGlite, on disk under
   apps/studio/.data/pg) by default, or any Postgres via DATABASE_URL (for
   example the docker-compose postgres:18 service), or, with
   STUDIO_DATABASE=lakebase, a Databricks Lakebase database: PGHOST, PGPORT,
   PGDATABASE, PGUSER and PGSSLMODE (which Databricks Apps sets for the app's
   database resource), with the studio's service principal's OAuth token as
   the password (databricks.ts).

   Each app has two schemas, both deployed from the SQL UMF compiles for it:
   its draft (app_<id>), which the builder's preview uses and which is rebuilt
   with the sample data whenever the data model changes; and, once it has been
   published, its live data (live_<id>), which only ever moves forward through
   migrations (migrate.ts) and is never rebuilt.

   UMF's tables force row-level security, so the studio reads and changes an
   app's rows as the app's person role (SET LOCAL ROLE in every transaction),
   never as the table owner: the owner has no policy and would see nothing.
   Every change is written to the schema's audit trail (_audit) in the same
   transaction: who, when, which action, and the row before and after. */

import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { indexDefinition, sampleRows } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { compileDeployment, roleName, type Deployment } from "./umf.js";
import { serviceToken } from "./databricks.js";

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.STUDIO_DATA_DIR ?? join(here, "..", ".data");

export interface Executor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: Executor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  describe: string;
}

async function pglite(): Promise<Executor> {
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.STUDIO_PG_MEMORY ? undefined : join(DATA_DIR, "pg");
  if (dir) mkdirSync(dir, { recursive: true });
  const db = dir ? new PGlite(dir) : new PGlite();
  await db.waitReady;
  const wrap = (q: any): Executor => ({
    async query(sql, params = []) { return (await q.query(sql, params)).rows; },
    async exec(sql) { await q.exec(sql); },
    async transaction(fn) { return db.transaction((tx: any) => fn(wrap(tx))); },
    async close() { await db.close(); },
    describe: `PGlite (embedded PostgreSQL) at ${dir ?? "memory"}`,
  });
  return wrap(db);
}

async function postgres(config: Record<string, unknown>, describe: string): Promise<Executor> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ max: 5, ...config });
  // An idle connection the server closed (Lakebase suspends when idle) is only logged; the pool makes a new one.
  pool.on("error", (e: Error) => console.error(`database: idle connection closed (${e.message})`));
  const wrap = (q: any): Executor => ({
    async query(sql, params = []) { return (await q.query(sql, params)).rows; },
    async exec(sql) { await q.query(sql); },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn(wrap(client));
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK");
        throw e;
      } finally {
        client.release();
      }
    },
    async close() { await pool.end(); },
    describe,
  });
  return wrap(pool);
}

/* Lakebase: its connection settings from the environment; the password is an
   OAuth token, asked for on each new connection (pg calls the function), so an
   expired token is never reused. */
function lakebase(): Promise<Executor> {
  const need = (k: string) => { const v = process.env[k]; if (!v) throw new Error(`STUDIO_DATABASE=lakebase needs ${k} (Databricks Apps sets it for the app's database resource)`); return v; };
  const host = need("PGHOST");
  const database = process.env.PGDATABASE ?? "databricks_postgres";
  const user = need("PGUSER");
  const sslmode = process.env.PGSSLMODE ?? "require";
  return postgres(
    { host, port: Number(process.env.PGPORT ?? 5432), database, user, password: () => serviceToken(), ssl: sslmode === "disable" ? false : { rejectUnauthorized: true }, application_name: process.env.PGAPPNAME ?? "ux-builder-studio", idleTimeoutMillis: 60_000 },
    `Lakebase PostgreSQL ${database} at ${host}`,
  );
}

let executor: Promise<Executor> | null = null;
export const database = () =>
  (executor ??= process.env.DATABASE_URL
    ? postgres({ connectionString: process.env.DATABASE_URL }, `PostgreSQL at ${process.env.DATABASE_URL.replace(/:[^:@/]*@/, ":***@")}`)
    : process.env.STUDIO_DATABASE === "lakebase"
      ? lakebase()
      : pglite());

export const ident = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
const slug = (appId: string) => appId.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
/** The app's draft: the builder's preview, on its sample data. */
export const schemaFor = (appId: string) => `app_${slug(appId)}`.slice(0, 40);
/** The app's live data, once published. */
export const liveSchemaFor = (appId: string) => `live_${slug(appId)}`.slice(0, 40);
export const personRole = (schema: string) => roleName(schema, "person");
export const AUDIT_TABLE = "_audit";

/* The roles UMF's policies name, created once (roles are cluster-wide), and the
   studio's own membership of the person role, so it can SET ROLE to it. */
export async function ensureRoles(tx: Executor, roles: string[], schema: string) {
  for (const role of roles) {
    await tx.exec(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role.replace(/'/g, "''")}') THEN CREATE ROLE ${ident(role)} NOLOGIN; END IF; END $$`);
  }
  if (roles.length) await tx.exec(`GRANT ${ident(personRole(schema))} TO CURRENT_USER`);
}

/* The audit trail: one row per change, written by the person role in the
   change's own transaction. The person role may add to it and read it, never
   change or remove what is there. */
export async function ensureAudit(tx: Executor, schema: string, hasRole: boolean) {
  await tx.exec(`CREATE TABLE IF NOT EXISTS ${ident(schema)}.${ident(AUDIT_TABLE)} (
  "id" text PRIMARY KEY,
  "at" timestamptz NOT NULL DEFAULT now(),
  "actor_email" text,
  "actor_name" text,
  "actor_roles" jsonb,
  "action" text,
  "release" integer,
  "record" text NOT NULL,
  "row_key" text NOT NULL,
  "change" text NOT NULL,
  "before" jsonb,
  "after" jsonb
)`);
  await tx.exec(`CREATE INDEX IF NOT EXISTS ${ident(`${AUDIT_TABLE}_row`)} ON ${ident(schema)}.${ident(AUDIT_TABLE)} ("record", "row_key", "at")`);
  if (hasRole) await tx.exec(`GRANT SELECT, INSERT ON ${ident(schema)}.${ident(AUDIT_TABLE)} TO ${ident(personRole(schema))}`);
}

/* Deploy (or redeploy) an app's draft schema from UMF's SQL and seed its samples. */
export async function deployApp(doc: AppDefinition): Promise<Deployment> {
  const db = await database();
  const schema = schemaFor(doc.id);
  const deployment = await compileDeployment(doc, schema);
  const idx = indexDefinition(doc);
  await db.transaction(async (tx) => {
    await tx.exec(`DROP SCHEMA IF EXISTS ${ident(schema)} CASCADE`);
    await ensureRoles(tx, deployment.roles, schema);
    await tx.exec(`CREATE SCHEMA ${ident(schema)}`);
    for (const step of deployment.steps) await tx.exec(step.sql.trim().replace(/;?\s*$/, ";"));
    await ensureAudit(tx, schema, deployment.roles.length > 0);
    if (!deployment.roles.length) return;
    // Samples go in as the person role, like every other row.
    await tx.exec(`SET LOCAL ROLE ${ident(personRole(schema))}`);
    const store = pgStore(idx, schema, tx, { audit: false });
    for (const { record, rows } of sampleRows(idx)) for (const row of rows) await store.insert(record, row);
    await tx.exec("RESET ROLE");
  });
  roleChecked.delete(schema);
  return deployment;
}

const toJs = (scalarType: string, v: unknown) => {
  if (v == null) return null;
  switch (scalarType) {
    case "decimal": case "float": case "integer": return Number(v);
    case "date": return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
    case "timestamp": return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
    case "boolean": return v === true || v === "t" || v === "true";
    default: return v;
  }
};

/* Who made a change, for the audit trail. */
export type Actor = { email?: string | null; name?: string | null; roles?: string[] };
export type StoreContext = {
  /** false: write no audit rows (seeding samples). */
  audit?: boolean;
  actor?: Actor | null;
  /** The action being run, if any. */
  action?: string | null;
  /** The release whose definition made the change (live data only). */
  release?: number | null;
};

/* Does the schema's person role exist? Apps whose every record reads the data
   catalog have no tables, and so no roles. Asked once per schema; a schema
   deployed before the studio acted as the person role is brought up to date
   on the way (the studio's membership of the role, the audit trail). */
const roleChecked = new Map<string, Promise<boolean>>();
const hasPersonRole = (schema: string) => {
  let p = roleChecked.get(schema);
  if (!p) {
    p = (async () => {
      const db = await database();
      const [role] = await db.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [personRole(schema)]);
      const [there] = await db.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [schema]);
      if (role && there) await db.transaction(async (tx) => { await ensureRoles(tx, [personRole(schema)], schema); await ensureAudit(tx, schema, true); });
      return !!role;
    })();
    p.catch(() => roleChecked.delete(schema));
    roleChecked.set(schema, p);
  }
  return p;
};
export const forgetSchema = (schema: string) => roleChecked.delete(schema);

/* A transaction acting as the schema's person role. */
async function asPerson<T>(schema: string, fn: (tx: Executor) => Promise<T>): Promise<T> {
  const role = (await hasPersonRole(schema)) ? personRole(schema) : null;
  return (await database()).transaction(async (tx) => {
    if (role) await tx.exec(`SET LOCAL ROLE ${ident(role)}`);
    return fn(tx);
  });
}

/* The engine's store over an app's tables, in one schema. Given an executor,
   it is already inside a transaction acting as the person role. */
export function pgStore(idx: ReturnType<typeof indexDefinition>, schema: string, q?: Executor, ctx: StoreContext = {}) {
  const table = (recordId: string) => {
    const rec = idx.recordById(recordId);
    if (!rec) throw new Error(`Unknown record ${recordId}`);
    return { rec, name: `${ident(schema)}.${ident(rec.id)}` };
  };
  const within = <T>(fn: (tx: Executor) => Promise<T>) => (q ? fn(q) : asPerson(schema, fn));
  const shape = (rec: any, r: Record<string, unknown> | undefined) => (r ? Object.fromEntries(rec.fields.map((f: any) => [f.name, toJs(f.scalarType, r[f.name])])) : null);
  const audit = async (tx: Executor, rec: any, key: string, change: "insert" | "update" | "delete", before: unknown, after: unknown) => {
    if (ctx.audit === false) return;
    const a = ctx.actor ?? null;
    await tx.query(
      `INSERT INTO ${ident(schema)}.${ident(AUDIT_TABLE)} ("id", "actor_email", "actor_name", "actor_roles", "action", "release", "record", "row_key", "change", "before", "after") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [randomUUID(), a?.email ?? null, a?.name ?? null, JSON.stringify(a?.roles ?? []), ctx.action ?? null, ctx.release ?? null, rec.id, key, change, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after)],
    );
  };
  const store = {
    async all(recordId: string) {
      const { rec, name } = table(recordId);
      const rows = await within((tx) => tx.query(`SELECT * FROM ${name} ORDER BY ${ident(rec.keyName)}`));
      return rows.map((r) => shape(rec, r as Record<string, unknown>) as Record<string, unknown>);
    },
    async insert(recordId: string, row: Record<string, unknown>) {
      const { rec, name } = table(recordId);
      const cols: string[] = rec.fields.map((f: any) => f.name);
      await within(async (tx) => {
        const [after] = await tx.query(`INSERT INTO ${name} (${cols.map(ident).join(", ")}) VALUES (${cols.map((_: string, i: number) => `$${i + 1}`).join(", ")}) RETURNING *`, cols.map((c: string) => row[c] ?? null));
        await audit(tx, rec, String(row[rec.keyName]), "insert", null, shape(rec, after));
      });
    },
    async update(recordId: string, key: string, values: Record<string, unknown>) {
      const { rec, name } = table(recordId);
      const cols = Object.keys(values).filter((c) => rec.fields.some((f: any) => f.name === c));
      if (!cols.length) return;
      await within(async (tx) => {
        const [before] = await tx.query(`SELECT * FROM ${name} WHERE ${ident(rec.keyName)} = $1 FOR UPDATE`, [key]);
        if (!before) throw Object.assign(new Error(`${rec.title} ${key} does not exist`), { code: "NOT_FOUND" });
        const [after] = await tx.query(`UPDATE ${name} SET ${cols.map((c, i) => `${ident(c)} = $${i + 1}`).join(", ")} WHERE ${ident(rec.keyName)} = $${cols.length + 1} RETURNING *`, [...cols.map((c) => values[c] ?? null), key]);
        await audit(tx, rec, key, "update", shape(rec, before), shape(rec, after));
      });
    },
    async remove(recordId: string, key: string) {
      const { rec, name } = table(recordId);
      await within(async (tx) => {
        const [before] = await tx.query(`DELETE FROM ${name} WHERE ${ident(rec.keyName)} = $1 RETURNING *`, [key]);
        if (before) await audit(tx, rec, key, "delete", shape(rec, before), null);
      });
    },
    async transaction<T>(fn: () => Promise<T>): Promise<T> {
      if (q) return fn();
      return asPerson(schema, (tx) => withStore(pgStore(idx, schema, tx, ctx), fn));
    },
  };
  return store;
}

/* The audit trail of one schema, newest first, read as the person role. */
export type AuditEntry = { id: string; at: string; actor: { email: string | null; name: string | null; roles: string[] }; action: string | null; release: number | null; record: string; key: string; change: "insert" | "update" | "delete"; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
export async function readAudit(schema: string, { record, key, limit = 100 }: { record?: string; key?: string; limit?: number } = {}): Promise<AuditEntry[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (record) { params.push(record); where.push(`"record" = $${params.length}`); }
  if (key) { params.push(key); where.push(`"row_key" = $${params.length}`); }
  params.push(Math.max(1, Math.min(500, Math.trunc(limit))));
  const exists = await (await database()).query(`SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2`, [schema, AUDIT_TABLE]);
  if (!exists.length) return [];
  const rows = await asPerson(schema, (tx) => tx.query<any>(`SELECT * FROM ${ident(schema)}.${ident(AUDIT_TABLE)}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY "at" DESC, "id" LIMIT $${params.length}`, params));
  const json = (v: unknown) => (v == null ? null : typeof v === "string" ? JSON.parse(v) : v);
  return rows.map((r) => ({
    id: r.id, at: new Date(r.at).toISOString(),
    actor: { email: r.actor_email, name: r.actor_name, roles: json(r.actor_roles) ?? [] },
    action: r.action, release: r.release == null ? null : Number(r.release),
    record: r.record, key: r.row_key, change: r.change, before: json(r.before), after: json(r.after),
  }));
}

/* runAction calls the store's methods inside transaction(fn) through the same
   store object; while fn runs, route them to that transaction's executor. */
const txStores = new AsyncLocalStorage<ReturnType<typeof pgStore>>();
function withStore<T>(inner: ReturnType<typeof pgStore>, fn: () => Promise<T>) {
  return txStores.run(inner, fn);
}

/* A store whose calls go to the transaction in progress, if any. The draft
   schema unless another is given (an app's live data). */
export function appStore(doc: AppDefinition, { schema = schemaFor(doc.id), ...ctx }: StoreContext & { schema?: string } = {}) {
  const idx = indexDefinition(doc);
  const base = pgStore(idx, schema, undefined, ctx);
  const pick = () => txStores.getStore() ?? base;
  return {
    all: (r: string) => pick().all(r),
    insert: (r: string, row: Record<string, unknown>) => pick().insert(r, row),
    update: (r: string, k: string, v: Record<string, unknown>) => pick().update(r, k, v),
    remove: (r: string, k: string) => pick().remove(r, k),
    transaction: <T>(fn: () => Promise<T>) => base.transaction(fn),
  };
}

export async function schemaExists(appId: string, schema = schemaFor(appId)) {
  const rows = await (await database()).query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [schema]);
  return rows.length > 0;
}

export async function describeDatabase() {
  return (await database()).describe;
}

/* What an app's data holds in one schema: rows per record (counted as the
   person role, which UMF's policies let read every row; the app's own rules
   narrow them later) and the space each table takes, with the audit trail. */
export type SchemaStats = { exists: boolean; tables: Array<{ record: string; rows: number; bytes: number }>; rows: number; bytes: number; audit: { rows: number; bytes: number } };
export async function schemaStats(doc: AppDefinition, schema: string): Promise<SchemaStats> {
  const empty: SchemaStats = { exists: false, tables: [], rows: 0, bytes: 0, audit: { rows: 0, bytes: 0 } };
  const db = await database();
  const [there] = await db.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [schema]);
  if (!there) return empty;
  const idx = indexDefinition(doc);
  const present = new Set((await db.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = $1`, [schema])).map((r) => r.table_name));
  const tables: SchemaStats["tables"] = [];
  const size = async (name: string) => Number((await db.query<any>(`SELECT pg_total_relation_size(to_regclass($1)) AS b`, [`${ident(schema)}.${ident(name)}`]))[0]?.b ?? 0);
  const records = [...idx.records.values()].filter((r: any) => present.has(r.id) && !idx.sources.has(r.id));
  await asPerson(schema, async (tx) => {
    for (const rec of records as any[]) {
      const [c] = await tx.query<any>(`SELECT count(*) AS n FROM ${ident(schema)}.${ident(rec.id)}`);
      tables.push({ record: rec.id, rows: Number(c?.n ?? 0), bytes: 0 });
    }
  }).catch(() => undefined);
  for (const t of tables) t.bytes = await size(t.record);
  let audit = { rows: 0, bytes: 0 };
  if (present.has(AUDIT_TABLE)) {
    const [c] = await asPerson(schema, (tx) => tx.query<any>(`SELECT count(*) AS n FROM ${ident(schema)}.${ident(AUDIT_TABLE)}`)).catch(() => [{ n: 0 }]);
    audit = { rows: Number(c?.n ?? 0), bytes: await size(AUDIT_TABLE) };
  }
  return { exists: true, tables, rows: tables.reduce((s, t) => s + t.rows, 0), bytes: tables.reduce((s, t) => s + t.bytes, 0) + audit.bytes, audit };
}

/* Remove an app's data for good: its schemas (draft and live, with every
   table, row and audit entry) and the roles UMF made for them, named exactly
   (the roles of each schema's deployment; roles are cluster-wide, so never by
   pattern). Only for purging an archived app the owner confirmed. */
export async function dropAppData(schemas: string[], roles: string[]): Promise<{ schemas: string[]; roles: string[]; kept: string[] }> {
  const db = await database();
  const dropped: string[] = [];
  const kept: string[] = [];
  for (const s of schemas) {
    const [there] = await db.query(`SELECT 1 FROM information_schema.schemata WHERE schema_name = $1`, [s]);
    if (!there) continue;
    await db.exec(`DROP SCHEMA ${ident(s)} CASCADE`);
    roleChecked.delete(s);
    dropped.push(s);
  }
  const gone: string[] = [];
  for (const r of [...new Set(roles)]) {
    const [there] = await db.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [r]);
    if (!there) continue;
    try {
      await db.exec(`DROP ROLE ${ident(r)}`);
      gone.push(r);
    } catch (e) {
      // A role still granted something elsewhere stays; it holds no data. Said, not hidden.
      kept.push(`${r} (${(e as Error).message})`);
    }
  }
  return { schemas: dropped, roles: gone, kept };
}
