/* Release data steps: the studio, as an app's host, making the umf.app
   `dataSteps` a release declares on the app's live data.

   A data step changes rows already there that a new release needs (filling a
   new field, moving values to a new shape). The definition says what it does
   (umf.app vocabulary); the engine carries its steps out (runDataStep); this
   module is the host's part: it makes each data step once per live schema,
   inside the release's migration transaction (migrate.ts applyMigration's
   `then`), acting as the app's person role like every other change, with each
   changed row in the audit trail under the person publishing and the action
   data:<id>. It records the ids it has made in the schema's own ledger
   (_data_steps, which the person role can't reach), so a later release never
   makes one again. On a first release there are no rows yet: each data step is
   recorded as made, having changed nothing.

   Batten has no migration phases yet; running data steps there is a Batten
   gap the needs document records (packages/app-definition batten.mjs). */

import { indexDefinition, Refusal, runDataStep } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { ident, personRole, pgStore, type Actor, type Executor } from "./db.js";
import { identityRecord } from "./releases.js";

export const DATA_LEDGER = "_data_steps";

export type DataStep = { id: string; name?: string; why?: string; steps: unknown[] };
export type DataStepResult = { id: string; name: string; changed: number };

export const dataStepsOf = (doc: AppDefinition): DataStep[] => {
  const v = doc.extensions?.["umf.app"]?.dataSteps;
  return Array.isArray(v) ? v : [];
};

/* The ids already made on this live schema. */
export async function madeDataSteps(db: Executor, schema: string): Promise<Set<string>> {
  const there = await db.query(`SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2`, [schema, DATA_LEDGER]);
  if (!there.length) return new Set();
  const rows = await db.query<{ id: string }>(`SELECT "id" FROM ${ident(schema)}.${ident(DATA_LEDGER)}`);
  return new Set(rows.map((r) => r.id));
}

/* A refusal by a data step, so publishing can say which one and why. */
export class DataStepRefused extends Error {
  code = "DATA_STEP_REFUSED";
  constructor(readonly step: string, readonly reason: string) {
    super(`Data step ${step} can't be made: ${reason}`);
  }
}

/* Make the data steps this schema has not had yet, in the caller's
   transaction (the migration's, after the schema has its new shape). */
export async function makeDataSteps(tx: Executor, { doc, schema, release, actor, first, now }: { doc: AppDefinition; schema: string; release: number; actor: Actor & { email: string }; first: boolean; now?: string }): Promise<DataStepResult[]> {
  const pending = dataStepsOf(doc);
  await tx.exec(`CREATE TABLE IF NOT EXISTS ${ident(schema)}.${ident(DATA_LEDGER)} ("id" text PRIMARY KEY, "release" integer NOT NULL, "made_at" timestamptz NOT NULL DEFAULT now(), "made_by" text, "changed" integer NOT NULL)`);
  const made = await madeDataSteps(tx, schema);
  const todo = pending.filter((d) => !made.has(d.id));
  if (!todo.length) return [];
  const idx = indexDefinition(doc);
  const out: DataStepResult[] = [];
  const role = await tx.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [personRole(schema)]);
  for (const d of todo) {
    let changed = 0;
    if (!first && role.length) {
      await tx.exec(`SET LOCAL ROLE ${ident(personRole(schema))}`);
      const store = pgStore(idx, schema, tx, { actor, action: `data:${d.id}`, release });
      const identity = { id: actor.email, name: actor.name ?? actor.email, email: actor.email, roles: [], key: await personKey(tx, doc, schema, actor.email) };
      try {
        const r: any = await runDataStep(idx, store, identity, d, { now });
        changed = r.changed.length;
      } catch (e) {
        if (e instanceof Refusal) throw new DataStepRefused(d.name ?? d.id, (e as Error).message);
        throw e;
      } finally {
        await tx.exec("RESET ROLE");
      }
    }
    await tx.query(`INSERT INTO ${ident(schema)}.${ident(DATA_LEDGER)} ("id", "release", "made_by", "changed") VALUES ($1, $2, $3, $4)`, [d.id, release, actor.email, changed]);
    out.push({ id: d.id, name: d.name ?? d.id, changed });
  }
  return out;
}

/* The person publishing's own row key in the app's person record, if they have one (user.key). */
async function personKey(tx: Executor, doc: AppDefinition, schema: string, email: string): Promise<string | null> {
  const who = identityRecord(doc);
  if (!who) return null;
  const [row] = await tx.query<Record<string, unknown>>(`SELECT ${ident(who.keyName)} AS k FROM ${ident(schema)}.${ident(who.record)} WHERE lower(${ident(who.emailField)}) = lower($1) LIMIT 1`, [email]);
  return row?.k == null ? null : String(row.k);
}
