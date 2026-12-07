/* Moving an app's live data forward to a new release, without losing any.

   UMF compiles every release's data model to the full SQL for a fresh schema.
   The live schema keeps a ledger (_migrations) of the SQL it was last brought
   to. A migration compares that with the new release's SQL and turns the
   difference into changes that keep every row:

   - a new record is a new table, created as UMF wrote it;
   - a new field is a new column. It is added without NOT NULL, so rows already
     there (and older releases still on a channel, which do not know it) stay
     valid; a yes/no field defaults to no. The app still asks for it on input;
   - a removed field or record is retired: its column or table stays, with its
     data, and stops being required;
   - a changed list of allowed values or other check is added for new rows
     (NOT VALID), then checked against the rows already there; if some do not
     pass, they are reported and stay as they are;
   - a field whose type changes to text is converted; any other type change,
     and any change of a record's key, is refused, and nothing is applied;
   - policies, grants, foreign keys and comments that are new are applied,
     and those that are gone are dropped (they hold no data).

   Everything runs in one transaction with the ledger's new row, so a release
   is applied completely or not at all. */

import type { Deployment } from "./umf.js";
import { ensureAudit, ensureRoles, ident, type Executor } from "./db.js";

export type Step = Deployment["steps"][number];
export type Statement = { sql: string; why: string; savepoint?: { warning: string } };
export type Plan = {
  schema: string;
  /** No live data yet: the schema is created from nothing. */
  first: boolean;
  statements: Statement[];
  /** What changes, in words. */
  changes: string[];
  /** What the release keeps or cannot do, in words; publishing is still possible. */
  warnings: string[];
  /** Why the release cannot be applied; nothing is applied while there are any. */
  blocked: string[];
  /** The SQL the schema is brought to (the ledger's next row). */
  target: Step[];
  roles: string[];
  digest: string;
};

export const LEDGER = "_migrations";

/* ---------- reading UMF's SQL ---------- */

type Column = { name: string; type: string; notNull: boolean; line: string };
type Constraint = { name: string; def: string };
type Table = { name: string; columns: Map<string, Column>; constraints: Map<string, Constraint>; sql: string };

const CREATE_TABLE = /^CREATE TABLE "((?:[^"]|"")+)"\."((?:[^"]|"")+)" \(\n([\s\S]*)\n\)\s*;?\s*$/;
const unq = (s: string) => s.replace(/""/g, '"');

export function parseTable(sql: string): Table | null {
  const m = CREATE_TABLE.exec(sql.trim());
  if (!m) return null;
  const columns = new Map<string, Column>();
  const constraints = new Map<string, Constraint>();
  for (const raw of m[3].split(/,\n(?=\s*(?:"|CONSTRAINT ))/)) {
    const line = raw.trim();
    const c = /^CONSTRAINT "((?:[^"]|"")+)" ([\s\S]+)$/.exec(line);
    if (c) { constraints.set(unq(c[1]), { name: unq(c[1]), def: c[2] }); continue; }
    const col = /^"((?:[^"]|"")+)" ([\s\S]+?)( NOT NULL)?$/.exec(line);
    if (!col) throw new Error(`Unexpected line in UMF's table SQL: ${line}`);
    columns.set(unq(col[1]), { name: unq(col[1]), type: col[2], notNull: !!col[3], line });
  }
  return { name: unq(m[2]), columns, constraints, sql: sql.trim() };
}

const POLICY = /^CREATE POLICY "((?:[^"]|"")+)" ON ("(?:[^"]|"")+"\."(?:[^"]|"")+")/;
const ADD_CONSTRAINT = /^ALTER TABLE ("(?:[^"]|"")+"\."(?:[^"]|"")+") ADD CONSTRAINT "((?:[^"]|"")+)" ([\s\S]+?);?\s*$/;
const norm = (sql: string) => sql.trim().replace(/;?\s*$/, "");

/* ---------- planning ---------- */

export function planSteps(schema: string, applied: Step[] | null, target: Step[]): Pick<Plan, "statements" | "changes" | "warnings" | "blocked" | "first"> {
  const statements: Statement[] = [];
  const changes: string[] = [];
  const warnings: string[] = [];
  const blocked: string[] = [];
  const q = `${ident(schema)}.`;

  if (!applied) {
    for (const s of target) statements.push({ sql: norm(s.sql), why: `${s.kind} (new live data)` });
    const tables = target.map((s) => parseTable(s.sql)).filter(Boolean) as Table[];
    changes.push(tables.length ? `Creates the live data: ${tables.length} table${tables.length === 1 ? "" : "s"} (${tables.map((t) => t.name).join(", ")})` : "Creates the live data (no tables: every record reads the data catalog)");
    return { statements, changes, warnings, blocked, first: true };
  }

  const before = new Map<string, Table>();
  for (const s of applied) { const t = parseTable(s.sql); if (t) before.set(t.name, t); }
  const after = new Map<string, Table>();
  for (const s of target) { const t = parseTable(s.sql); if (t) after.set(t.name, t); }
  const appliedText = new Set(applied.map((s) => norm(s.sql)));
  const targetText = new Set(target.map((s) => norm(s.sql)));

  // Drops first: what the new SQL no longer has and holds no data (policies, foreign keys).
  for (const s of applied) {
    const sql = norm(s.sql);
    if (targetText.has(sql)) continue;
    const p = POLICY.exec(sql);
    if (p) {
      statements.push({ sql: `DROP POLICY IF EXISTS "${p[1]}" ON ${p[2]}`, why: "policy changed or removed" });
      continue;
    }
    const c = ADD_CONSTRAINT.exec(sql);
    if (c) statements.push({ sql: `ALTER TABLE ${c[1]} DROP CONSTRAINT IF EXISTS "${c[2]}"`, why: "foreign key changed or removed" });
  }

  for (const s of target) {
    const sql = norm(s.sql);
    const t = parseTable(sql);
    if (t) {
      const old = before.get(t.name);
      if (!old) {
        statements.push({ sql, why: `new table ${t.name}` });
        changes.push(`New table ${t.name}`);
        continue;
      }
      const table = `${q}${ident(t.name)}`;
      // Key changes cannot keep rows' identity.
      const pk = (x: Table) => [...x.constraints.values()].find((k) => k.def.startsWith("PRIMARY KEY"))?.def ?? null;
      if (pk(old) !== pk(t)) blocked.push(`${t.name}'s key changes (${pk(old)} to ${pk(t)}); existing rows would lose their identity. Keep the key, or add a new record.`);
      for (const col of t.columns.values()) {
        const was = old.columns.get(col.name);
        if (!was) {
          const yesNo = /pg_catalog\."bool"/.test(col.type);
          statements.push({ sql: `ALTER TABLE ${table} ADD COLUMN ${ident(col.name)} ${col.type}${yesNo ? " DEFAULT false" : ""}`, why: `new field ${t.name}.${col.name}` });
          changes.push(`New field ${t.name}.${col.name}${col.notNull && !yesNo ? " (rows already there have no value; the app asks for it on new entries)" : ""}`);
          continue;
        }
        if (was.type !== col.type) {
          if (/^pg_catalog\."text"/.test(col.type)) {
            statements.push({ sql: `ALTER TABLE ${table} ALTER COLUMN ${ident(col.name)} TYPE ${col.type} USING ${ident(col.name)}::text`, why: `${t.name}.${col.name} becomes text` });
            changes.push(`${t.name}.${col.name} becomes text (values are kept, written as text)`);
          } else {
            blocked.push(`${t.name}.${col.name} changes type (${was.type} to ${col.type}); its values can't be converted safely. Add a new field instead, and retire this one.`);
          }
        }
        if (was.notNull && !col.notNull) {
          statements.push({ sql: `ALTER TABLE ${table} ALTER COLUMN ${ident(col.name)} DROP NOT NULL`, why: `${t.name}.${col.name} becomes optional` });
          changes.push(`${t.name}.${col.name} becomes optional`);
        }
        if (!was.notNull && col.notNull) changes.push(`${t.name}.${col.name} becomes required for new entries (rows already there are kept as they are)`);
      }
      for (const col of old.columns.values()) {
        if (t.columns.has(col.name)) continue;
        if (col.notNull) statements.push({ sql: `ALTER TABLE ${table} ALTER COLUMN ${ident(col.name)} DROP NOT NULL`, why: `${t.name}.${col.name} retired` });
        warnings.push(`${t.name}.${col.name} is retired: the app no longer shows it, and its values stay in the database`);
      }
      // Checks (allowed values, ranges): add new ones for new rows, then check the rows already there.
      for (const k of t.constraints.values()) {
        if (k.def.startsWith("PRIMARY KEY") || old.constraints.has(k.name)) continue;
        statements.push({ sql: `ALTER TABLE ${table} ADD CONSTRAINT ${ident(k.name)} ${k.def} NOT VALID`, why: `new check on ${t.name}` });
        statements.push({ sql: `ALTER TABLE ${table} VALIDATE CONSTRAINT ${ident(k.name)}`, why: `check ${t.name}'s rows`, savepoint: { warning: `Some ${t.name} rows already there do not meet a new rule (${k.def}); they are kept as they are, and new or changed rows must meet it` } });
      }
      for (const k of old.constraints.values()) {
        if (k.def.startsWith("PRIMARY KEY") || t.constraints.has(k.name)) continue;
        statements.push({ sql: `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${ident(k.name)}`, why: `check on ${t.name} changed or removed` });
      }
      continue;
    }
    if (appliedText.has(sql)) continue;
    const c = ADD_CONSTRAINT.exec(sql);
    if (c && /^FOREIGN KEY/.test(c[3])) {
      // New links: enforced for new rows at once, then checked against the rows already there.
      statements.push({ sql: `${sql} NOT VALID`, why: "new foreign key" });
      statements.push({ sql: `ALTER TABLE ${c[1]} VALIDATE CONSTRAINT "${c[2]}"`, why: "check existing rows' links", savepoint: { warning: `Some rows already there point at rows that do not exist (${c[2]}); they are kept, and new links must be valid` } });
      continue;
    }
    statements.push({ sql, why: s.kind });
  }

  // A retired record's table stays, with its rows; only its key stays required.
  for (const old of before.values()) if (!after.has(old.name)) {
    const key = [...old.constraints.values()].find((k) => k.def.startsWith("PRIMARY KEY"))?.def ?? "";
    for (const col of old.columns.values()) {
      if (col.notNull && !key.includes(ident(col.name))) statements.push({ sql: `ALTER TABLE ${q}${ident(old.name)} ALTER COLUMN ${ident(col.name)} DROP NOT NULL`, why: `${old.name} retired` });
    }
    warnings.push(`${old.name} is retired: the app no longer uses it, and its rows stay in the database`);
  }
  return { statements: statements.filter((s, i, all) => all.findIndex((x) => x.sql === s.sql) === i), changes, warnings, blocked, first: false };
}

/* ---------- the ledger ---------- */

export async function appliedSteps(db: Executor, schema: string): Promise<{ release: number; steps: Step[] } | null> {
  const exists = await db.query(`SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2`, [schema, LEDGER]);
  if (!exists.length) return null;
  const [row] = await db.query<any>(`SELECT "release", "steps" FROM ${ident(schema)}.${ident(LEDGER)} ORDER BY "release" DESC LIMIT 1`);
  if (!row) return null;
  return { release: Number(row.release), steps: typeof row.steps === "string" ? JSON.parse(row.steps) : row.steps };
}

export async function planMigration(db: Executor, deployment: Deployment): Promise<Plan> {
  const applied = await appliedSteps(db, deployment.schema);
  const planned = planSteps(deployment.schema, applied?.steps ?? null, deployment.steps);
  return { schema: deployment.schema, ...planned, target: deployment.steps, roles: deployment.roles, digest: deployment.digest };
}

/* Apply a plan, in one transaction with its ledger row. Returns the warnings,
   including checks that rows already there did not pass, and what `then`
   returned. `then` runs in the same transaction once the schema has its new
   shape (the release's data steps); if it throws, nothing is applied. A dry
   run does all of it and then undoes it: the release plan's preview. */
const DRY_RUN = Symbol("dry run");
export async function applyMigration<T = undefined>(db: Executor, plan: Plan, release: number, { then, dryRun = false }: { then?: (tx: Executor) => Promise<T>; dryRun?: boolean } = {}): Promise<{ warnings: string[]; then: T | undefined }> {
  if (plan.blocked.length) throw Object.assign(new Error(`This release can't be applied to the live data: ${plan.blocked.join(" ")}`), { code: "MIGRATION_BLOCKED", blocked: plan.blocked });
  const warnings = [...plan.warnings];
  const schema = ident(plan.schema);
  let after: T | undefined;
  await db.transaction(async (tx) => {
    await ensureRoles(tx, plan.roles, plan.schema);
    await tx.exec(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await tx.exec(`CREATE TABLE IF NOT EXISTS ${schema}.${ident(LEDGER)} ("release" integer PRIMARY KEY, "applied_at" timestamptz NOT NULL DEFAULT now(), "digest" text NOT NULL, "steps" jsonb NOT NULL)`);
    for (const [i, s] of plan.statements.entries()) {
      if (!s.savepoint) { await tx.exec(s.sql); continue; }
      await tx.exec(`SAVEPOINT step_${i}`);
      try {
        await tx.exec(s.sql);
        await tx.exec(`RELEASE SAVEPOINT step_${i}`);
      } catch {
        await tx.exec(`ROLLBACK TO SAVEPOINT step_${i}`);
        warnings.push(s.savepoint.warning);
      }
    }
    await ensureAudit(tx, plan.schema, plan.roles.length > 0);
    if (then) after = await then(tx);
    // The ledger is the studio's own: the person role has no access to it.
    await tx.query(`INSERT INTO ${schema}.${ident(LEDGER)} ("release", "digest", "steps") VALUES ($1, $2, $3)`, [release, plan.digest, JSON.stringify(plan.target)]);
    if (dryRun) throw DRY_RUN;
  }).catch((e) => {
    if (e !== DRY_RUN) throw e;
  });
  return { warnings, then: after };
}
