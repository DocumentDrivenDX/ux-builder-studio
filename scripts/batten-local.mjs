#!/usr/bin/env node
/* Run a studio app on Batten's local host, to see how Batten hosts it before
   publishing to Databricks.

     npm run batten:local -- <app id> [--release <n>] [--file <app.umf.json>] [--port 8820] [--setup]
     npm run batten:local -- --studio [--port 8820]

   --studio runs the studio's own records (apps/studio/deploy/studio-records.mjs)
   from one lasting store, apps/studio/.batten/studio.records/store, which each
   new build is re-admitted on (see below); npm run dev starts it this way.

   It packages the app as Batten packages a studio app (vendor/batten
   examples/time-tracker README, "Package the entire Studio app"; bundle format
   CONTRACT-015, batten.bundle/2): the app's exact UMF bytes, the
   umf.app.local-postgres/2 preparation (prepareLocalApp), the app engine
   bundled as Batten's worker, and the studio's renderer. Then it runs
   `batten run` on loopback, with Batten's own PostgreSQL and its sample people.

   Which app: the draft by default (what you are changing), a release with
   --release, or an exported UMF file with --file (e.g. one exported from the
   studio on Databricks).

   Batten admits a bundle's executable parts only when told their reviewed
   digest at initialization. This script built them from this checkout, so it
   prints the manifest's digest and passes it: a new build is a new digest, so
   each change to the app runs in a fresh local store under
   apps/studio/.batten/<app>/<digest>; the same build reuses its store.

   Batten's local runtime is built once (--setup, or automatically when it is
   missing): Batten's own prepare script, run with a uv-managed Python 3.11.

   What Batten can't run yet (actions that send messages, release data steps:
   it has no migration phases) is refused before anything starts, with the
   same gaps the app's Batten needs document lists. */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { battenRequirements } from "../packages/app-definition/src/index.mjs";
import { packBundle, ROOT, sha256 } from "./batten-bundle.mjs";

const BATTEN = join(ROOT, "vendor/batten");
const RUNTIME = join(BATTEN, ".cache/approval-runtime/bin/batten");
const APPS = join(process.env.STUDIO_DATA_DIR ?? join(ROOT, "apps/studio/.data"), "apps");
const STORES = process.env.STUDIO_BATTEN_STORES ?? join(ROOT, "apps/studio/.batten");

const fail = (message) => {
  console.error(`batten:local: ${message}`);
  process.exit(1);
};
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;

function parseArgs(argv) {
  const out = { port: 8820 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--release") out.release = Number(argv[++i]);
    else if (a === "--file") out.file = argv[++i];
    else if (a === "--studio") out.studio = true;
    else if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--setup") out.setup = true;
    else if (a.startsWith("--")) fail(`unknown option ${a}`);
    else out.app = a;
  }
  if (out.port === 6399) fail("port 6399 is reserved on this machine; choose another");
  return out;
}

/* Batten's local runtime: its prepare script, with a Python 3.11 that uv manages. */
function setup() {
  if (!existsSync(join(BATTEN, "pyproject.toml"))) fail("vendor/batten is missing: run `git submodule update --init vendor/batten`");
  for (const tool of ["uv", "bun"]) if (!has(tool)) fail(`${tool} is needed to build Batten's local runtime (brew install ${tool === "bun" ? "oven-sh/bun/bun" : "uv"})`);
  console.log("Building Batten's local runtime (once)…");
  execFileSync("uv", ["python", "install", "3.11"], { stdio: "inherit" });
  const python = execFileSync("uv", ["python", "find", "--managed-python", "3.11"], { encoding: "utf8" }).trim();
  execFileSync(python, ["scripts/prepare_approval.py"], { cwd: BATTEN, stdio: "inherit" });
}

async function loadApp({ app, release, file, studio }) {
  if (studio) return (await import("../apps/studio/deploy/studio-records.mjs")).studioRecords();
  if (file) return JSON.parse(readFileSync(resolve(file), "utf8"));
  if (!app) {
    const ids = existsSync(APPS) ? readdirSync(APPS).filter((d) => existsSync(join(APPS, d, "definition.json"))) : [];
    fail(`name the app: npm run batten:local -- <app id>${ids.length ? `\n  apps here: ${ids.join(", ")}` : ""}`);
  }
  const dir = join(APPS, app.replace(/[^a-z0-9.-]/gi, "_"));
  if (!existsSync(join(dir, "definition.json"))) fail(`there is no app ${app} in ${APPS}`);
  if (release == null) return JSON.parse(readFileSync(join(dir, "definition.json"), "utf8"));
  const f = join(dir, "releases", `${String(release).padStart(4, "0")}.json`);
  if (!existsSync(f)) fail(`app ${app} has no release ${release}`);
  return JSON.parse(readFileSync(f, "utf8"));
}

function build(doc, { lasting = false } = {}) {
  const dir = join(STORES, doc.id.replace(/[^a-z0-9.-]/gi, "_"));
  let packed;
  try {
    packed = packBundle(doc, (digest) => join(dir, `${digest.slice(0, 16)}.bab`));
  } catch (e) {
    if (e?.status !== undefined) throw e; // bun or zip failed: its own output says why
    const gaps = battenRequirements(doc).gaps;
    fail(`Batten's local host can't run ${doc.id} as it is: ${e.message}.${gaps.length ? `\n  What Batten can't run yet:\n${gaps.map((g) => `  - ${g.what}: ${g.why}`).join("\n")}` : ""}\n  The studio runs it; these are Batten gaps (docs/batten-alignment.md).`);
  }
  const { bab, digest, prepared } = packed;
  // A trial gets a store per build; a lasting store (the studio's own records) keeps one store across builds.
  const store = lasting ? join(dir, "store") : join(dir, digest.slice(0, 16));
  return { bab, digest, store, prepared };
}

const args = parseArgs(process.argv.slice(2));
if (args.setup || !existsSync(RUNTIME)) setup();
if (args.setup && !args.app && !args.file && !args.studio) process.exit(0);
if (!has("bun")) fail("bun is needed to bundle the app (brew install oven-sh/bun/bun)");
const doc = await loadApp(args);
const lastingStore = (a) => !!a.studio;
const { bab, digest, store, prepared } = build(doc, { lasting: lastingStore(args) });
// A store Batten finished initializing records the admitted digest; one it didn't (an interrupted --init) is ours to remove.
let fresh = !existsSync(join(store, "prepared.sha256"));
if (fresh) rmSync(store, { recursive: true, force: true });
/* A lasting store admitted for an earlier build: Batten re-admits this build on it when
   the tables are unchanged (batten run --readmit, Batten PR #39), keeping its rows. A
   Batten without --readmit, or a build that changes the tables, can't keep them: the old
   store is set aside (never deleted) and a new one starts from the sample rows. Which
   tables a store was made with is kept beside it (<store>.tables.sha256: the digest of
   the build's table declarations), since Batten refuses a re-admission that adds one. */
const tablesFile = `${store}.tables.sha256`;
const tables = sha256(JSON.stringify(prepared.physical));
let readmit = false;
if (!fresh && readFileSync(join(store, "prepared.sha256"), "utf8") !== digest) {
  const supported = spawnSync(RUNTIME, ["run", "--help"], { encoding: "utf8" }).stdout.includes("--readmit");
  const sameTables = existsSync(join(store, "tables.sha256")) && existsSync(tablesFile) && readFileSync(tablesFile, "utf8") === tables;
  if (supported && sameTables) readmit = true;
  else {
    const aside = `${store}.${Date.now()}`;
    renameSync(store, aside);
    fresh = true;
    console.warn(`batten:local: ${!supported ? "this Batten has no --readmit (Batten PR #39)" : "this build changes the store's tables"}, so the store can't take it.
  The old store is kept at ${aside}; a new one starts from the sample rows.`);
  }
}
if (lastingStore(args)) writeFileSync(tablesFile, tables);
/* Batten provisions a store's tables only from a build-issued install plan whose digest
   the operator approved (batten run --postgres-install). This script issues it from the
   bundle it just built, with Batten's own scripts/prepare_postgres_install.py (UMF's
   codegen, in Batten's local runtime), and passes its digest. */
const install = [];
if (fresh || readmit) {
  const plan = join(dirname(bab), `${digest.slice(0, 16)}.postgres-install.json`);
  const issued = spawnSync(join(BATTEN, ".cache/approval-runtime/bin/python"), ["scripts/prepare_postgres_install.py", bab, plan], { cwd: BATTEN, encoding: "utf8" });
  if (issued.status !== 0) fail(`Batten couldn't issue the PostgreSQL install plan:\n${issued.stderr || issued.stdout}`);
  install.push("--postgres-install", plan, "--postgres-install-sha256", issued.stdout.trim().split("\n").at(-1));
}
console.log(`${doc.id}${args.release ? ` release ${args.release}` : args.file ? "" : " (draft)"} on Batten's local host
  bundle   ${bab}
  manifest sha256 ${digest}
  store    ${store}${fresh ? " (new: Batten provisions it and seeds the sample rows)" : readmit ? " (kept: this build re-admitted on it)" : " (reused)"}
  people   ${prepared.actors.map((a) => `${a.name} (${a.roles.join(", ")})`).join("; ")}
  open     http://127.0.0.1:${args.port}/`);
const runOn = (how) => spawn(RUNTIME, ["run", bab, "--data", store, "--port", String(args.port), ...(how === "init" ? ["--init", "--prepared-sha256", digest] : how === "readmit" ? ["--readmit", "--prepared-sha256", digest] : []), ...install], { stdio: ["inherit", "inherit", "pipe"] });
/* Batten's re-admission replays the install plan and refuses any statement it doesn't
   know yet (a table or column comment, which UMF writes for a described record, is one:
   Batten draft PR #166). Rather than stop the studio, a refused re-admission sets the old
   store aside, as a change to its tables does, and starts a new one. */
const start = (how) => {
  const child = runOn(how);
  let said = "";
  child.stderr.on("data", (d) => { said = (said + d).slice(-4000); process.stderr.write(d); });
  child.on("exit", (code) => {
    if (how === "readmit" && code && /unsupported PostgreSQL install statement/.test(said)) {
      const aside = `${store}.${Date.now()}`;
      renameSync(store, aside);
      console.warn(`batten:local: Batten couldn't re-admit this build on the store (above), so the old store is kept at ${aside}
  and a new one starts from the sample rows.`);
      return start("init");
    }
    process.exit(code ?? 0);
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => child.kill(sig));
};
start(fresh ? "init" : readmit ? "readmit" : "run");
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
