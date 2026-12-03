import { readFileSync } from "node:fs";
import { indexDefinition } from "./model.mjs";
import { execute, readRequest } from "./postgres-worker.mjs";

const request = await readRequest();
const idx = indexDefinition(JSON.parse(readFileSync(process.argv[2], "utf8")));
const identity = request.identity;
if (!identity || typeof identity.id !== "string" || typeof identity.key !== "string" ||
    !Array.isArray(identity.roles) || !identity.roles.length || typeof request.now !== "string") {
  process.stdout.write(JSON.stringify({ outcome: { ok: false, code: "FORBIDDEN" }, effects: [] }));
} else {
  process.stdout.write(JSON.stringify(await execute(idx, identity, request, request.now)));
}
