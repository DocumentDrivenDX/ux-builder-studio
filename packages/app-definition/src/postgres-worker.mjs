import { EngineError, memoryStore, readSnapshot, runAction } from "./engine.mjs";

export async function execute(idx, identity, request, now) {
  const store = memoryStore(idx, request.records);
  const effects = [];
  for (const [method, kind] of [["insert", "insert"], ["update", "update"], ["remove", "delete"]]) {
    const original = store[method];
    store[method] = async (record, ...args) => {
      await original(record, ...args);
      if (kind === "insert") effects.push({ kind, record, values: args[0] });
      else if (kind === "update") effects.push({ kind, record, key: args[0], values: args[1] });
      else effects.push({ kind, record, key: args[0] });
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
