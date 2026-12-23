/* Batten's worker for an app the studio builds, on the local host: the engine's
   result as the whole umf.app.local-postgres/2 reply (local-postgres-reply.mjs),
   so an action may change one row more than once and send messages.

   The studio's own records keep local-postgres-worker.mjs. Their deployed store is
   tied to that exact worker until Batten can re-admit a changed one there (Batten #256). */
import { readFileSync } from "node:fs";
import { indexDefinition } from "./model.mjs";
import { multiReply } from "./local-postgres-reply.mjs";
import { execute, readRequest } from "./postgres-worker.mjs";

async function invoke(request) {
  const idx = indexDefinition(JSON.parse(readFileSync(process.argv[2], "utf8")));
  const identity = idx.app.samples.identities.find(({ id }) => id === request.actor);
  if (!identity) return { outcome: { ok: false, code: "FORBIDDEN", message: "Unknown actor" }, effects: [], messages: [] };
  return multiReply(idx, await execute(idx, identity, request));
}

process.stdout.write(JSON.stringify(await invoke(await readRequest())));
