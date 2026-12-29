/* Start the studio server: Redis (spawned locally when nothing listens on its
   port), OUI's realtime server and agent worker, and the studio API. On this
   machine every piece runs locally; the only outside call is to an AI model
   provider, and only when one is configured. As a Databricks App the same
   process serves the built web UI too, on the port Databricks gives it.

   Settings, besides those of the parts (db.ts, auth.ts, organisation.ts,
   agent/model.ts, files.ts):
   - STUDIO_API_PORT (default DATABRICKS_APP_PORT, then 8787) and
     STUDIO_LISTEN_HOST (default 127.0.0.1): where the server listens;
   - STUDIO_WEB_DIR: a built web UI (vite build) to serve, with every other
     path answered by its index.html;
   - STUDIO_REDIS_SERVER: the Redis-compatible server to start when none
     listens on REDIS_PORT (default redis-server; valkey-server works);
   - STUDIO_BROWSER=none: no browser here, so no brand from a website and no design
     check of an app's screens (design-check.ts);
   - STUDIO_SCHEDULES=off: don't fire apps' schedules from this process;
   - STUDIO_RECORDS_HOST=batten-databricks: the studio's records host (Batten's
     Databricks host) runs beside this server, started by deploy/databricks/start.mjs,
     on STUDIO_RECORDS_PORT; the browser's calls to it pass through this server
     (proxy.ts). STUDIO_RECORDS_DOWN is why it isn't running, when it isn't. Unset:
     no records host here, as before. */

import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { loadUmf } from "./umf.js";
import { database, describeDatabase } from "./db.js";
import { createApi } from "./api.js";
import { startOrganisation } from "./organisation.js";
import { flushFiles, pendingFiles, restoreFiles } from "./files.js";
import { createStudioServer, type RecordsUpstream } from "./proxy.js";
import { onDatabricksRecordsHost } from "./records.js";
import { startDesignCheck } from "./design-check.js";
import { startScheduler, stopScheduler } from "./schedules.js";

const API_PORT = Number(process.env.STUDIO_API_PORT ?? process.env.DATABRICKS_APP_PORT ?? 8787);
const LISTEN_HOST = process.env.STUDIO_LISTEN_HOST ?? "127.0.0.1";
const WEB_ORIGINS = (process.env.STUDIO_WEB_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173").split(",");
const REDIS_PORT = Number(process.env.REDIS_PORT ?? 6379);
const REDIS_SERVER = process.env.STUDIO_REDIS_SERVER ?? "redis-server";

/* The records host beside this server, on Databricks: its port, or why it isn't running. */
function recordsUpstream(): RecordsUpstream | null {
  if (!onDatabricksRecordsHost()) return null;
  const port = Number(process.env.STUDIO_RECORDS_PORT);
  if (process.env.STUDIO_RECORDS_DOWN || !Number.isInteger(port) || port <= 0) return { down: process.env.STUDIO_RECORDS_DOWN || "The studio's records host was not started (STUDIO_RECORDS_PORT is not set): start the app with start.mjs" };
  return { port };
}

const listening = (port: number, host = "127.0.0.1") =>
  new Promise<boolean>((resolve) => {
    const s = createConnection({ port, host });
    s.once("connect", () => { s.end(); resolve(true); });
    s.once("error", () => resolve(false));
  });

async function ensureRedis() {
  if (await listening(REDIS_PORT)) return "existing";
  const child = spawn(REDIS_SERVER, ["--port", String(REDIS_PORT), "--bind", "127.0.0.1", "--save", "", "--appendonly", "no"], { stdio: "ignore" });
  let failed: Error | null = null;
  child.on("error", (e) => { failed = e; });
  child.unref();
  process.on("exit", () => child.kill());
  for (let i = 0; i < 50 && !failed && !(await listening(REDIS_PORT)); i++) await new Promise((r) => setTimeout(r, 100));
  if (!(await listening(REDIS_PORT))) throw new Error(`Redis did not start (${REDIS_SERVER}${failed ? `: ${(failed as Error).message}` : ""}); install it (brew install redis), set STUDIO_REDIS_SERVER, or set REDIS_PORT to a running server`);
  return "spawned";
}

const t0 = Date.now();
const { version } = await loadUmf();
await database();
const restored = await restoreFiles();
if (process.env.STUDIO_STATE === "database") console.log(`files: ${restored} kept in the database, restored to the data folder`);
let agent = null;
if (!process.env.STUDIO_NO_AGENT) {
  const redis = await ensureRedis();
  const { startAgent } = await import("./agent/index.js");
  agent = await startAgent({ webOrigins: WEB_ORIGINS, realtimePort: Number(process.env.STUDIO_REALTIME_PORT ?? 3331), workerPort: Number(process.env.STUDIO_WORKER_PORT ?? 8091) });
  console.log(`agent: ${agent.model} (redis ${redis} on ${REDIS_PORT})`);
}
const org = await startOrganisation();
console.log(`sign-in: ${org.auth.config.label}`);
startDesignCheck();
const app = createApi({ agent, auth: org.auth, webDir: process.env.STUDIO_WEB_DIR ?? null });
const server = createStudioServer(app, agent?.realtimePort ?? null, recordsUpstream());
server.listen(API_PORT, LISTEN_HOST, async () => {
  console.log(`studio: http://${LISTEN_HOST}:${API_PORT} (UMF ${version}, ${await describeDatabase()}, ready in ${Date.now() - t0} ms)`);
  // Apps' schedules fire from here (STUDIO_SCHEDULES=off leaves them stopped).
  startScheduler();
});

/* Stop: no new requests, stop the App Expert's running replies, keep every
   change to the studio's files, then close the parts. Databricks Apps allows 15 seconds after SIGTERM. */
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => { console.error(`stop: gave up after 12 s (${pendingFiles()} change(s) not kept)`); process.exit(1); }, 12_000);
  server.close();
  stopScheduler();
  // Replies being written stop first, so each keeps what it did and says it was cut off.
  const turns = await agent?.stopTurns(6000).catch(() => null);
  if (turns && (turns.stopped || turns.left)) console.log(`stop: ${turns.stopped} reply(s) stopped${turns.left ? `, ${turns.left} cut off at the next start` : ""}`);
  await flushFiles().catch((e) => console.error(`stop: ${e?.message ?? e}`));
  await agent?.close().catch(() => {});
  await org.close();
  clearTimeout(deadline);
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
