import { EngineError, memoryStore, readSnapshot, runAction } from "./engine.mjs";

import { indexedFields, selectorFor } from "./local-postgres-selectors.mjs";

/* `selectors` lets a step on a set of rows become one selector effect (profile /2 only). */
export async function execute(idx, identity, request, now, { selectors = false } = {}) {
  const store = memoryStore(idx, request.records);
  const effects = [];
  let muted = false;
  for (const [method, kind] of [["insert", "insert"], ["update", "update"], ["remove", "delete"]]) {
    const original = store[method];
    store[method] = async (record, ...args) => {
      await original(record, ...args);
      if (muted) return;
      if (kind === "insert") effects.push({ kind, record, values: args[0] });
      else if (kind === "update") effects.push({ kind, record, key: args[0], values: args[1] });
      else effects.push({ kind, record, key: args[0] });
    };
  }
  if (selectors) {
    const indexed = indexedFields(idx);
    store.selectorFor = (p) => selectorFor({
      ...p,
      indexed: new Set([p.rec.keyName, ...(indexed.get(p.rec.id) ?? [])]),
      exactBefore: effects.some((e) => e.record === p.rec.id && !e.where),
    });
    // The effect stands for the row changes the step makes to the store, which are not reported one by one.
    store.asSelector = async (effect, write) => {
      muted = true;
      try { await write(); } finally { muted = false; }
      effects.push(effect);
    };
  }
  if (request.operation === "snapshot") {
    const result = await readSnapshot(idx, store, identity, { now });
    return { outcome: { ok: true, records: result.records, now: result.now }, effects };
  }
  try {
    const outcome = await runAction(idx, store, identity, request.operation, request.inputs, { now });
    return { outcome, effects: outcome.ok ? effects : [] };
  } catch (error) {
    if (error instanceof EngineError) {
      return { outcome: { ok: false, code: error.code, message: error.message }, effects: [] };
    }
    throw error;
  }
}


export async function readRequest() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
