import { readFileSync } from "node:fs";
import { indexDefinition } from "./model.mjs";
import { localProfile } from "./local-postgres-program.mjs";
import { multiReply } from "./local-postgres-reply.mjs";
import { execute, readRequest } from "./postgres-worker.mjs";

const request = await readRequest();
const idx = indexDefinition(JSON.parse(readFileSync(process.argv[2], "utf8")));
// Profile /2 (umf.app.hosted-postgres/2) replies {outcome, effects, messages}, with selector effects; /1 replies {outcome, effects}.
const multi = localProfile(idx) === "2";
const identity = request.identity;
if (!identity || typeof identity.id !== "string" || typeof identity.key !== "string" ||
    !Array.isArray(identity.roles) || !identity.roles.length || typeof request.now !== "string") {
  const reply = { outcome: { ok: false, code: "FORBIDDEN" }, effects: [] };
  process.stdout.write(JSON.stringify(multi ? { ...reply, messages: [] } : reply));
} else {
  const result = await execute(idx, identity, request, request.now, { selectors: multi });
  process.stdout.write(JSON.stringify(multi ? multiReply(idx, result) : result));
}
