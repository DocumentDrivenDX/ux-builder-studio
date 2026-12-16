/* An app's change history, as a person may read it (umf.ux history regions).

   A person reads the changes to a record only when the app shows them a history
   of it: a history region on a screen their roles may open, which the region's
   own roles allow. Of those changes they get the ones to rows they may see now,
   so the history never shows a row the record's access rules hide. A row that
   was removed is no longer seen, so its removal is not shown either.

   An entry is the host's audit record of one row change:
   { id, at, actor: { email, name, roles }, action, release, record, key,
     change: insert | update | delete, before, after }. */

const list = (x) => (Array.isArray(x) ? x : []);
const allows = (roles, identity) => !list(roles).length || list(roles).some((r) => list(identity?.roles).includes(r));

/** The records whose history this person may read: record id → true. */
export function historyRecords(idx, identity) {
  const out = new Set();
  for (const screen of idx.screens.values()) {
    if (!allows(screen.roles, identity)) continue;
    for (const region of list(screen.regions)) {
      if (region.kind !== "history" || !allows(region.roles, identity)) continue;
      const rec = idx.record(region.record ?? screen.param?.record);
      if (rec) out.add(rec.id);
    }
  }
  return out;
}

/**
 * The entries this person may read, newest first, at most limit (default 50, at most 500).
 * records: the rows they may see now, by record id (their snapshot's records).
 * Throws a HistoryRefused when the app shows them no history of the record asked for.
 */
export function visibleHistory(idx, identity, records, entries, { record, key, limit = 50 } = {}) {
  const allowed = historyRecords(idx, identity);
  const asked = record ? (typeof record === "string" ? idx.recordById(record)?.id : idx.record(record)?.id) ?? String(record) : null;
  if (!allowed.size) throw new HistoryRefused("NO_HISTORY", "This app shows you no history");
  if (asked && !allowed.has(asked)) throw new HistoryRefused("NO_HISTORY", `This app shows you no history of ${asked}`);
  const seen = new Map([...allowed].map((id) => [id, new Set(list(records?.[id]).map((r) => String(r.$key)))]));
  const most = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 50)));
  return list(entries)
    .filter((e) => (!asked || e.record === asked) && (key == null || String(e.key) === String(key)) && seen.get(e.record)?.has(String(e.key)))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, most);
}

export class HistoryRefused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/* An in-memory history for hosts without a database (the renderer's harness and tests):
   wraps a store so each row change is recorded as the actor who made it. */
export function historyStore(store, idx, actorOf) {
  const entries = [];
  let n = 0;
  const keyOf = (recordId, row) => String(row[idx.recordById(recordId).keyName]);
  const find = async (recordId, key) => (await store.all(recordId)).find((r) => keyOf(recordId, r) === String(key)) ?? null;
  const add = (recordId, key, change, before, after) => {
    const a = actorOf() ?? {};
    entries.push({ id: `h${++n}`, at: new Date(Date.now() + n).toISOString(), actor: { email: a.email ?? null, name: a.name ?? null, roles: list(a.roles) }, action: a.action ?? null, release: null, record: recordId, key: String(key), change, before, after });
  };
  return {
    entries,
    store: {
      ...store,
      async insert(recordId, row) { await store.insert(recordId, row); add(recordId, keyOf(recordId, row), "insert", null, { ...row }); },
      async update(recordId, key, values) { const before = await find(recordId, key); await store.update(recordId, key, values); add(recordId, key, "update", before, await find(recordId, key)); },
      async remove(recordId, key) { const before = await find(recordId, key); await store.remove(recordId, key); add(recordId, key, "delete", before, null); },
      async transaction(fn) {
        const mark = entries.length;
        try { return await store.transaction(fn); } catch (e) { entries.length = mark; throw e; }
      },
    },
  };
}
