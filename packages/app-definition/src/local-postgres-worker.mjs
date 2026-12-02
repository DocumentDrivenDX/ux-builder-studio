/* Installed toolchain compiles this app-vocabulary worker for the local host. */
import { readFileSync } from "node:fs";
import { indexDefinition } from "./model.mjs";
import { EngineError, memoryStore, readSnapshot, runAction } from "./engine.mjs";

async function invoke(request) {
  const doc = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const idx = indexDefinition(doc);
  const identity = idx.app.samples.identities.find(({ id }) => id === request.actor);
  if (!identity) return { outcome: { ok: false, code: "FORBIDDEN", message: "Unknown actor" }, effects: [] };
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
    const result = await readSnapshot(idx, store, identity);
    return { outcome: { ok: true, records: result.records, now: result.now }, effects };
  }
  try {
    const outcome = await runAction(idx, store, identity, request.operation, request.inputs);
    return { outcome, effects: outcome.ok ? effects : [] };
  } catch (error) {
    if (error instanceof EngineError) {
      return { outcome: { ok: false, code: error.code, message: error.message }, effects: [] };
    }
    throw error;
  }
}

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
process.stdout.write(JSON.stringify(await invoke(request)));
