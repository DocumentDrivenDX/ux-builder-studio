/* Undo for the people using an app: what an action changed, row by row, so
   the person who ran it can put it back while nobody else has changed those
   rows since. Any action that only changes the app's own rows can be undone
   (adding, changing, removing, in one step or many, bringing a file in, an AI
   step filling fields); one that reached outside the app (a call to another
   service, messages sent to people) can't, since that can't be taken back.

   recordingStore wraps a store for one run and notes each row as it was
   before the run first touched it and as the run left it. undoChanges puts
   them back in one transaction, refusing (UNDO_STALE) when any of those rows
   is no longer as the run left it. Pure engine: the host keeps the changes
   and decides who may undo them and for how long. */

import { Refusal } from "./engine.mjs";

export const MAX_UNDO_ROWS = 256;

const k = (record, key) => `${record}\u0000${key}`;
const copy = (r) => (r ? { ...r } : null);

/** A store that notes what one run changes. changes() lists {record, key, before, after} (null: there was, or is, no row). */
export function recordingStore(store, idx) {
  const rows = new Map(); // record -> Map(key -> row), loaded on first touch
  const seen = new Map(); // record+key -> {record, key, before}
  const keyName = (record) => idx.recordById(record)?.keyName ?? "id";
  const table = async (record) => {
    if (!rows.has(record)) rows.set(record, new Map((await store.all(record)).map((r) => [String(r[keyName(record)]), { ...r }])));
    return rows.get(record);
  };
  const note = async (record, key) => {
    const t = await table(record);
    if (!seen.has(k(record, key))) seen.set(k(record, key), { record, key: String(key), before: copy(t.get(String(key))) });
    return t;
  };
  return {
    ...store,
    async all(record) { return store.all(record); },
    async insert(record, row) {
      const key = String(row[keyName(record)]);
      const t = await note(record, key);
      await store.insert(record, row);
      t.set(key, { ...row });
    },
    async update(record, key, values) {
      const t = await note(record, key);
      await store.update(record, key, values);
      t.set(String(key), { ...(t.get(String(key)) ?? {}), ...values });
    },
    async remove(record, key) {
      const t = await note(record, key);
      await store.remove(record, key);
      t.delete(String(key));
    },
    transaction: store.transaction ? (fn) => store.transaction(fn) : undefined,
    /* Once the run is saved: each row as the store now keeps it (so a later check compares like with like). */
    async changes() {
      const fresh = new Map();
      for (const s of seen.values()) if (!fresh.has(s.record)) fresh.set(s.record, new Map((await store.all(s.record)).map((r) => [String(r[keyName(s.record)]), r])));
      const out = [];
      for (const s of seen.values()) {
        const after = copy(fresh.get(s.record).get(s.key));
        if (!same(s.before, after)) out.push({ ...s, after });
      }
      return out;
    },
  };
}

const norm = (v) => {
  if (v === undefined || v === null || v === "") return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  if (/^-?\d+(\.\d+)?$/.test(s)) return String(Number(s));
  if (/^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s))) return new Date(s).toISOString();
  return s;
};
/* Rows compared as the store keeps them (a number may come back as text): field by field, as text. */
function same(a, b) {
  if (!a || !b) return !a && !b;
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (f.startsWith("$")) continue;
    if (norm(a[f]) !== norm(b[f])) return false;
  }
  return true;
}

/** May this action's changes be undone? Not when it reached outside the app. */
export function undoable(action, result) {
  if (!result?.ok) return false;
  if (Array.isArray(result.notifications) && result.notifications.length) return false;
  const h = action?.binding?.kind === "handler" ? String(action.binding.handler?.id ?? "") : "";
  if (h.startsWith("call:")) return false;
  return true;
}

/** Put back what a run changed, newest first, in one transaction; UNDO_STALE when someone changed those rows since. */
export async function undoChanges(idx, store, changes) {
  const work = async () => {
    const tables = new Map();
    const table = async (record) => {
      if (!tables.has(record)) {
        const kn = idx.recordById(record)?.keyName ?? "id";
        tables.set(record, new Map((await store.all(record)).map((r) => [String(r[kn]), r])));
      }
      return tables.get(record);
    };
    for (const c of changes) {
      const now = (await table(c.record)).get(String(c.key)) ?? null;
      if (!same(now, c.after)) throw new Refusal("UNDO_STALE", "It has changed since, so this can't be undone");
    }
    for (const c of [...changes].reverse()) {
      const rec = idx.recordById(c.record);
      if (!rec) throw new Refusal("UNDO_STALE", "The app has changed since, so this can't be undone");
      if (!c.before) await store.remove(c.record, c.key);
      else if (!c.after) await store.insert(c.record, Object.fromEntries(rec.fields.map((f) => [f.name, c.before[f.name] ?? null])));
      else await store.update(c.record, c.key, Object.fromEntries(rec.fields.filter((f) => f.name !== rec.keyName).map((f) => [f.name, c.before[f.name] ?? null])));
    }
    return { ok: true, changed: changes.map((c) => ({ record: c.record, key: c.key })) };
  };
  try {
    return await (store.transaction ? store.transaction(work) : work());
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
}
