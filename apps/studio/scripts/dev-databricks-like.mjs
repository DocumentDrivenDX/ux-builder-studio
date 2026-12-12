#!/usr/bin/env node
/* The studio on this machine, on the real Databricks workspace, as you, for
   fast iteration before a deploy:

   - you are who your Databricks CLI sign-in says, with your workspace groups;
   - the data catalog is the workspace's Unity Catalog, read with your token
     (through the SQL warehouse in DATABRICKS_WAREHOUSE_ID);
   - the App Expert uses the workspace's model serving endpoint, the same model
     the deployed studio uses (the token is asked of the CLI again before it
     expires);
   - apps, versions and their data stay on this machine: the embedded
     database, or a real PostgreSQL 18 when DATABASE_URL is set (started for
     you with docker compose when it names the compose file's port);
   - hot reload, as `npm run dev`.

   Settings come from .env.databricks-like (copy .env.databricks-like.example),
   then the environment. Never touches apps/studio/.env.

     npm run dev:databricks-like --workspace @ux-builder/studio */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const settingsFile = join(root, ".env.databricks-like");
const say = (s) => console.log(`[databricks-like] ${s}`);
const fail = (s) => { console.error(`[databricks-like] ${s}`); process.exit(1); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const listening = (port) => new Promise((r) => { const s = createConnection({ port, host: "127.0.0.1" }); s.once("connect", () => { s.end(); r(true); }); s.once("error", () => r(false)); });
const ok = (cmd, args) => spawnSync(cmd, args, { stdio: "ignore" }).status === 0;

/* KEY=value lines; the environment wins over the file. */
const fromFile = existsSync(settingsFile)
  ? Object.fromEntries(readFileSync(settingsFile, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]))
  : {};
const env = { ...process.env };
for (const [k, v] of Object.entries(fromFile)) if (env[k] === undefined && v && !/^<.*>$/.test(v)) env[k] = v; // <...> is a placeholder of the example
const unset = [
  !env.DATABRICKS_CONFIG_PROFILE && "DATABRICKS_CONFIG_PROFILE (the Databricks CLI profile you sign in with)",
  !env.DATABRICKS_WAREHOUSE_ID && (env.STUDIO_CATALOG ?? "unity") === "unity" && "DATABRICKS_WAREHOUSE_ID (the SQL warehouse the data catalog is read through; or STUDIO_CATALOG=none to work without one)",
].filter(Boolean);
if (unset.length) fail(`Set ${unset.join(" and ")} in apps/studio/.env.databricks-like${existsSync(settingsFile) ? "" : " (copy .env.databricks-like.example)"}. Your team knows the values.`);
env.STUDIO_MODEL ??= "databricks:databricks-claude-opus-5-5";
env.STUDIO_AUTH ??= "databricks-cli";

/* 1. The Databricks sign-in: the model is called as you. */
if (!ok("databricks", ["--version"])) fail("The Databricks CLI is not installed: brew install databricks/tap/databricks");
let host;
try {
  host = JSON.parse(execFileSync("databricks", ["auth", "describe", "--profile", env.DATABRICKS_CONFIG_PROFILE, "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })).details?.host;
  execFileSync("databricks", ["auth", "token", "--profile", env.DATABRICKS_CONFIG_PROFILE, "-o", "json"], { stdio: ["ignore", "pipe", "ignore"] });
} catch {
  fail(`You are not signed in to Databricks profile ${env.DATABRICKS_CONFIG_PROFILE}. Run: databricks auth login --profile ${env.DATABRICKS_CONFIG_PROFILE}${env.DATABRICKS_HOST ? ` --host ${env.DATABRICKS_HOST}` : ""}`);
}
env.DATABRICKS_HOST ??= host;
if (!env.DATABRICKS_HOST) fail(`Profile ${env.DATABRICKS_CONFIG_PROFILE} names no workspace host; set DATABRICKS_HOST in .env.databricks-like`);
say(`Model: ${env.STUDIO_MODEL} in ${env.DATABRICKS_HOST}, as profile ${env.DATABRICKS_CONFIG_PROFILE} (billed to the workspace like the deployed studio)`);

/* 2. The database: embedded, or the PostgreSQL in DATABASE_URL (the compose file's, started if it isn't running). */
const pgPort = env.DATABASE_URL ? Number(new URL(env.DATABASE_URL).port || 5432) : null;
if (pgPort && !(await listening(pgPort))) {
  if (!ok("docker", ["--version"])) fail(`Nothing is listening on port ${pgPort} and Docker is not installed. Install Docker, or point DATABASE_URL at a PostgreSQL 18.`);
  if (!ok("docker", ["info"])) {
    say("Starting Docker…");
    if (process.platform === "darwin") spawnSync("open", ["-a", "Docker"]);
    const t0 = Date.now();
    while (!ok("docker", ["info"])) {
      if (Date.now() - t0 > 120_000) fail("Docker did not start within 2 minutes. Start Docker, then run this again.");
      await wait(3000);
    }
  }
  say("Starting PostgreSQL 18 (docker compose, service postgres)…");
  const up = spawnSync("docker", ["compose", "up", "-d", "postgres"], { cwd: root, stdio: "inherit" });
  if (up.status !== 0) fail("docker compose could not start PostgreSQL");
  const t0 = Date.now();
  while (!(await listening(pgPort)) || !ok("docker", ["compose", "exec", "-T", "postgres", "pg_isready", "-U", "studio"])) {
    if (Date.now() - t0 > 90_000) fail(`PostgreSQL did not answer on port ${pgPort} within 90 seconds`);
    await wait(1500);
  }
}
say(`Database: ${env.DATABASE_URL ? env.DATABASE_URL.replace(/:[^:@/]*@/, ":***@") : "embedded, in apps/studio/.data"}`);
say(env.DATABRICKS_WAREHOUSE_ID && env.STUDIO_CATALOG !== "none" ? `Data catalog: Unity Catalog, read as you through warehouse ${env.DATABRICKS_WAREHOUSE_ID}` : `Data catalog: ${env.STUDIO_CATALOG}`);

/* 3. The studio, as npm run dev runs it. */
const child = spawn(process.execPath, [join(root, "scripts", "dev.mjs")], { cwd: root, env, stdio: "inherit" });
const stop = () => child.kill("SIGTERM");
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
