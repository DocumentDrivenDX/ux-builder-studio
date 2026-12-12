/* Installed toolchain compiles this app-vocabulary worker for the local host. */
import { readFileSync } from "node:fs";
import { indexDefinition } from "./model.mjs";
import { localProfile } from "./local-postgres-program.mjs";
import { multiReply } from "./local-postgres-reply.mjs";
import { execute, readRequest } from "./postgres-worker.mjs";

async function invoke(request) {
  const doc = JSON.parse(readFileSync(process.argv[2], "utf8"));
  const idx = indexDefinition(doc);
  // Profile /2 replies carry `messages`; profile /1 replies do not.
  const multi = localProfile(idx) === "2";
  const identity = idx.app.samples.identities.find(({ id }) => id === request.actor);
  if (!identity) {
    const reply = { outcome: { ok: false, code: "FORBIDDEN", message: "Unknown actor" }, effects: [] };
    return multi ? { ...reply, messages: [] } : reply;
  }
  const result = await execute(idx, identity, request, undefined, { selectors: multi });
  return multi ? multiReply(idx, result) : result;
}

process.stdout.write(JSON.stringify(await invoke(await readRequest())));
