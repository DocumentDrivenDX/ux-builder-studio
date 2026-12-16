#!/usr/bin/env node
/* The deployed studio's start command when its records host runs in the same
   Databricks App (STUDIO_RECORDS_HOST=batten-databricks; build-databricks.mjs
   copies this file into the bundle and points app.yaml's command at it):

   1. Batten's Databricks host serves the studio's records (records/studio.records.bab
      with its reviewed deployment documents, records/deployment), on
      STUDIO_RECORDS_PORT inside the app, over the app's Lakebase;
   2. once it listens, the studio server starts and passes the browser's calls for
      the records to it (server/proxy.ts).

   When the records host can't start, the studio still starts, as it does with no
   records host, and the records paths answer with the reason (STUDIO_RECORDS_DOWN).
   A stop (SIGTERM) is passed to both. */

import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SD_024 = "Batten's Databricks host can't yet re-admit a rebuilt app on the store it was provisioned for (SD-024, https://github.com/DocumentDrivenDX/batten/pull/157)";

/* Why the records host stopped, in plain words, from what it wrote. */
export function whyRecordsStopped(output, code) {
  const text = String(output ?? "");
  if (/installation pin differs/.test(text)) return `The studio's records changed since their store in Lakebase was provisioned, and ${SD_024}. The records host stays down until the app runs the build its store was provisioned for, or an operator sets that store aside and provisions a new one (scripts/deploy-databricks.mjs with STUDIO_RECORDS_PROVISION=1), which starts without the old rows`;
  if (/No module named '?batten/.test(text)) return "Batten's Python packages aren't installed in the app: the build's requirements.txt lists them (records/wheels)";
  const setting = text.match(/deployment refused: (?:KeyError: )?'(BATTEN_[A-Z0-9_]+|ENDPOINT_NAME|DATABRICKS_[A-Z0-9_]+|PG[A-Z]+)'/);
  if (setting) return `The studio's records host is missing a setting: ${setting[1]} (app.yaml)`;
  const last = text.trim().split("\n").filter(Boolean).at(-1);
  return `The studio's records host stopped (${code === null ? "killed" : `exit ${code}`})${last ? `: ${last}` : ""}`;
}

const listening = (port) => new Promise((resolve) => {
  const s = createConnection({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.end(); resolve(true); });
  s.once("error", () => resolve(false));
});

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const port = Number(process.env.STUDIO_RECORDS_PORT ?? 8821);
  if (port === 6399) throw new Error("STUDIO_RECORDS_PORT 6399 is reserved; choose another");
  const children = [];
  let stopping = false;
  const stop = (signal) => { stopping = true; for (const c of children) if (c.exitCode === null) c.kill(signal); };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));

  /* 1. The records host. Batten's host listens on DATABRICKS_APP_PORT; inside the app that is the records port. */
  let output = "";
  let exited = null;
  const records = spawn(process.env.STUDIO_RECORDS_PYTHON ?? "python", ["-m", "batten.hosting.databricks", join(here, "records", "studio.records.bab"), join(here, "records", "deployment")], {
    cwd: here,
    env: { ...process.env, DATABRICKS_APP_PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(records);
  const tag = (d, to) => { output = (output + d).slice(-8192); to.write(String(d).split("\n").filter(Boolean).map((l) => `[records] ${l}\n`).join("")); };
  records.stdout.on("data", (d) => tag(d, process.stdout));
  records.stderr.on("data", (d) => tag(d, process.stderr));
  records.on("error", (e) => { exited = { code: null, why: `The studio's records host could not be started: ${e.message}` }; });
  records.on("exit", (code) => {
    exited ??= { code, why: whyRecordsStopped(output, code) };
    if (!stopping) console.error(`records: ${exited.why}`);
  });
  const t0 = Date.now();
  while (!exited && !(await listening(port)) && Date.now() - t0 < 120_000) await new Promise((r) => setTimeout(r, 500));
  const up = !exited && (await listening(port));
  const down = up ? null : exited?.why ?? "The studio's records host did not start listening within 2 minutes";
  if (down) {
    console.error(`records: ${down}. The studio starts without it.`);
    if (records.exitCode === null) records.kill("SIGTERM");
  }

  /* 2. The studio server. */
  const server = spawn(process.execPath, [join(here, "server", "main.mjs")], {
    cwd: here,
    env: { ...process.env, STUDIO_RECORDS_PORT: String(port), ...(down ? { STUDIO_RECORDS_DOWN: down } : {}) },
    stdio: "inherit",
  });
  children.push(server);
  server.on("exit", (code) => { stop("SIGTERM"); process.exit(code ?? 0); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(`start: ${e?.message ?? e}`); process.exit(1); });
}
