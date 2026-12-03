/* Installed toolchain compiles this app-vocabulary worker for the local host. */
import { readFileSync } from "node:fs";
import { indexDefinition } from "./model.mjs";
import { execute, readRequest } from "./postgres-worker.mjs";

async function invoke(request) {
  const doc = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const idx = indexDefinition(doc);
  const identity = idx.app.samples.identities.find(({ id }) => id === request.actor);
  if (!identity) return { outcome: { ok: false, code: "FORBIDDEN", message: "Unknown actor" }, effects: [] };
  return execute(idx, identity, request);
}

process.stdout.write(JSON.stringify(await invoke(await readRequest())));
