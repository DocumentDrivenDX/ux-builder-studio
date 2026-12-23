#!/usr/bin/env node
/* One command for the whole studio, locally:
   - the Batten host with the studio's own records (scripts/batten-local.mjs
     --studio), which answers /api/session, /api/local-session, /api/logout and
     /api/operations through Vite (vite.config.ts);
   - the studio server (UMF, Postgres, Redis, the agent) for every route not
     moved to Batten yet (docs/helix/02-design/studio-on-batten-plan.md);
   - the web UI.
   Reads apps/studio/.env when present. STUDIO_DEV_SERVER names another file
   to start the server with (the walkthrough's: scripts/user-test-server.ts). */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = join(root, ".env");
if (!existsSync(join(root, ".umf", "installed.json"))) {
  console.error("UMF's SDK is not installed yet: run `npm run setup --workspace @ux-builder/studio` once.");
  process.exit(1);
}
const procs = [];
const run = (name, cmd, args) => {
  const p = spawn(cmd, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"], env: process.env });
  const tag = (s) => s.toString().split("\n").filter(Boolean).map((l) => `[${name}] ${l}`).join("\n") + "\n";
  p.stdout.on("data", (d) => process.stdout.write(tag(d)));
  p.stderr.on("data", (d) => process.stderr.write(tag(d)));
  // One part gone means no studio: say so to whoever started this, even when that part ended without an error.
  p.on("exit", (code, signal) => { console.log(`[${name}] exited ${code ?? signal}`); stop(code || 1); });
  procs.push(p);
};
const stop = (code = 0) => { for (const p of procs) if (!p.killed) p.kill("SIGTERM"); process.exit(code); };
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
const battenPort = process.env.STUDIO_BATTEN_PORT ?? "8820";
run("batten", process.execPath, [join(root, "..", "..", "scripts", "batten-local.mjs"), "--studio", "--port", battenPort]);
console.log("Starting Batten with the studio's records…");
const t00 = Date.now();
while (!(await fetch(`http://127.0.0.1:${battenPort}/api/session`).then((r) => r.ok).catch(() => false))) {
  if (Date.now() - t00 > 5 * 60 * 1000) { console.error("Batten did not start within 5 minutes; see the [batten] lines above."); stop(1); }
  await new Promise((r) => setTimeout(r, 1000));
}
// The studio server reads the records its routes check from the same host (server/records.ts).
process.env.STUDIO_RECORDS_URL = `http://127.0.0.1:${battenPort}`;
run("server", process.execPath, [...(existsSync(env) ? [`--env-file=${env}`] : []), "--import", "tsx", process.env.STUDIO_DEV_SERVER ?? "server/main.ts"]);
// Start the web UI once the server answers, so an open tab never asks a server
// that is still loading UMF and the database (which shows as ECONNREFUSED).
const api = `http://127.0.0.1:${process.env.STUDIO_API_PORT ?? 8787}/api/health`;
console.log("Starting the studio server (UMF, database, agent)…");
const t0 = Date.now();
while (!(await fetch(api).then((r) => r.ok).catch(() => false))) {
  if (Date.now() - t0 > 5 * 60 * 1000) { console.error("The studio server did not start within 5 minutes; see the [server] lines above."); stop(1); }
  await new Promise((r) => setTimeout(r, 1000));
}
run("web", process.execPath, [join(root, "..", "..", "node_modules", "vite", "bin", "vite.js")]);
console.log(`UX Builder Studio: http://localhost:${process.env.STUDIO_WEB_PORT ?? 5173} (server ready in ${Math.round((Date.now() - t0) / 1000)} s)`);
