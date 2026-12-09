/* The app room's try-expression: an umf.app.expr expression worked out on the
   draft's sample data as one sample person sees it (their snapshot: the rows
   they may see, with derived values), without saving anything. */
import type { RoomResult } from "@ouispec/bindings";
import { checkExpression, evaluate, indexDefinition, OPERATORS, related } from "@ux-builder/app-definition";

export type TryInput = { expression: unknown; record?: string; person?: string; params?: Record<string, unknown>; limit?: number };
type Person = { id: string; name: string; email?: string; roles: string[]; key?: string | null; attributes?: Record<string, unknown> };
type Snapshot = { records: Record<string, Array<Record<string, unknown>>>; now: string };

const operatorList = () =>
  Object.entries(OPERATORS as Record<string, [number, number]>)
    .map(([op, [min, max]]) => `${op} (${min}${max === -1 ? "+" : max === min ? "" : `-${max}`})`)
    .join(", ");

/**
 * With snapshot null, only what can be refused before any data is read (a bad
 * expression, an unknown record) is returned, else null. With the person's
 * snapshot, the value (or each row's value).
 */
export function tryExpression(definition: unknown, snapshot: Snapshot | null, person: Person, input: TryInput): RoomResult | null {
  const problems = checkExpression(input.expression) as Array<{ path: string; message: string }>;
  if (problems.length) {
    return { ok: false, code: "EXPR_INVALID", message: `${problems.map((p) => `${p.path || "/"}: ${p.message}`).join("; ")}. Operators: ${operatorList()}` };
  }
  const idx = indexDefinition(definition);
  const rec = input.record ? idx.recordById(input.record) : null;
  if (input.record && !rec) return { ok: false, code: "UNKNOWN_RECORD", message: `No record ${input.record}; records: ${[...idx.records.values()].map((r: any) => r.id).join(", ")}` };
  if (!snapshot) return null;

  const rows = snapshot.records;
  const identity = idx.app.identity ? idx.record(idx.app.identity.record) : null;
  const userRow = person.key != null && identity ? (rows[identity.id] ?? []).find((r) => String(r.$key) === String(person.key)) ?? null : null;
  const scope = {
    user: { id: person.id, name: person.name, email: person.email, roles: person.roles, key: person.key ?? null, ...(person.attributes ?? {}), row: userRow },
    app: { name: idx.app.name },
    params: input.params ?? {},
    $now: snapshot.now,
    $rows: (id: string) => rows[idx.recordById(id)?.id ?? id] ?? [],
    $related: (row: unknown, name: string) => related(idx, rows, row, name),
  };
  const shown = (v: unknown) => (v === undefined ? null : v);
  const one = (sc: object) => {
    try {
      return { value: shown(evaluate(input.expression, sc)) };
    } catch (e: any) {
      return { error: e?.message ?? String(e) };
    }
  };
  if (!rec) return { ok: true, data: { person: person.id, now: snapshot.now, ...one(scope) } };
  const all = rows[rec.id] ?? [];
  const limit = input.limit ?? 10;
  const values = all.slice(0, limit).map((row) => ({ row: row.$key, ...one({ ...scope, row, item: row }) }));
  return { ok: true, data: { person: person.id, now: snapshot.now, record: rec.id, rows: all.length, values, ...(all.length > limit ? { shown: limit } : {}) } };
}
