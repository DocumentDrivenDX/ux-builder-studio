#!/usr/bin/env node
/* Run a studio app on Batten's local host, to see how Batten hosts it before
   publishing to Databricks.

     npm run batten:local -- <app id> [--release <n>] [--file <app.umf.json>] [--port 8820] [--setup]
     npm run batten:local -- --studio [--file <records.umf.json>] [--port 8820]

   --studio runs the studio's own records (apps/studio/deploy/studio-records.mjs,
   or the build of them in --file) from one lasting store,
   apps/studio/.batten/studio.records/store, which each new build with the same
   tables is re-admitted on (see below); npm run dev starts it this way.

   It packages the app as Batten packages a studio app (vendor/batten
   examples/time-tracker README, "Package the entire Studio app"; bundle format
   CONTRACT-015, batten.bundle/2): the app's exact UMF bytes, the
   umf.app.local-postgres/1 preparation (prepareLocalApp), the app engine
   bundled as Batten's worker, and the studio's renderer. Then it runs
   `batten run` on loopback, with Batten's own PostgreSQL and its sample people.

   Which app: the draft by default (what you are changing), a release with
   --release, or an exported UMF file with --file (e.g. one exported from the
   studio on Databricks).

   Batten admits a bundle's executable parts only when told their reviewed
   digest at initialization. This script built them from this checkout, so it
   prints the manifest's digest and passes it: a new build is a new digest, so
   each change to the app runs in a fresh local store under
   apps/studio/.batten/<app>/<digest>; the same build reuses its store. Batten
   makes a store's tables from an install plan it is told the digest of too:
   Batten's own script compiles it from the bundle (its authoring tools).

   Batten's local runtime is built once for each commit of vendor/batten
   (--setup, or automatically when it is missing or another commit's): Batten's
   own prepare script, run with a uv-managed Python 3.11.

   What can't run there yet is refused before anything starts, with the same
   gaps the app's Batten needs document lists: Batten's local host has no
   migration phases, and the studio prepares apps for its profile /1, which
   applies one row change per action (docs/batten-alignment.md says why). */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { battenRequirements, exportBytes } from "../packages/app-definition/src/index.mjs";
import { prepareLocalApp } from "../packages/app-definition/src/local-postgres-program.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BATTEN = join(ROOT, "vendor/batten");
const RUNTIME = join(BATTEN, ".cache/approval-runtime/bin/batten");
// Batten's authoring tools (UMF's table compiler), in an environment of their own as Batten asks: the runtime starts without them.
const AUTHORING = join(BATTEN, ".cache/authoring-runtime");
const BUILT_FROM = join(BATTEN, ".cache/studio-runtime.commit");
const APPS = join(process.env.STUDIO_DATA_DIR ?? join(ROOT, "apps/studio/.data"), "apps");
const STORES = process.env.STUDIO_BATTEN_STORES ?? join(ROOT, "apps/studio/.batten");

const fail = (message) => {
  console.error(`batten:local: ${message}`);
  process.exit(1);
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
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
const battenCommit = () => execFileSync("git", ["-C", BATTEN, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const built = () => existsSync(RUNTIME) && existsSync(BUILT_FROM) && readFileSync(BUILT_FROM, "utf8") === battenCommit();
function setup() {
  if (!existsSync(join(BATTEN, "pyproject.toml"))) fail("vendor/batten is missing: run `git submodule update --init vendor/batten`");
  for (const tool of ["uv", "bun"]) if (!has(tool)) fail(`${tool} is needed to build Batten's local runtime (brew install ${tool === "bun" ? "oven-sh/bun/bun" : "uv"})`);
  console.log("Building Batten's local runtime (once)…");
  execFileSync("uv", ["python", "install", "3.11"], { stdio: "inherit" });
  const python = execFileSync("uv", ["python", "find", "--managed-python", "3.11"], { encoding: "utf8" }).trim();
  execFileSync(python, ["scripts/prepare_approval.py"], { cwd: BATTEN, stdio: "inherit" });
  // The authoring extra of the wheels just built, with Batten's own install step, pins and links.
  execFileSync(python, ["-c", `
import sys
from pathlib import Path
sys.path.insert(0, "scripts")
import prepare_approval as batten
cache = Path.cwd() / ".cache"
wheels = cache / "approval-wheels"
host = [str(wheels / f"novirhyza_{name.replace('-', '_')}-{version}-py3-none-any.whl")
        for name in batten.PACKAGES
        for version in [batten.tomllib.loads((Path("packages") / name / "pyproject.toml").read_text())["project"]["version"]]]
batten.install(Path.cwd(), Path(sys.argv[1]), wheels, cache / "approval-constraints.txt", host, (), ("novirhyza-batten-local[authoring]",))
`, AUTHORING], { cwd: BATTEN, stdio: "inherit" });
  writeFileSync(BUILT_FROM, battenCommit());
}

/* The install plan Batten makes a store's tables from, with its digest and the digest of the tables
   it makes (what Batten keeps beside a store, tables.sha256, to judge a later build by). */
function installPlan(bab) {
  const path = `${bab}.postgres-install.json`;
  const python = join(AUTHORING, "bin/python");
  execFileSync(python, ["scripts/prepare_postgres_install.py", bab, path], { cwd: BATTEN, stdio: ["ignore", "ignore", "inherit"] });
  const tables = execFileSync(python, ["-c", "import json, sys; from batten.umf_postgres.local.prepared import tables_digest; print(tables_digest(json.load(open(sys.argv[1]))['statements']))", path], { cwd: BATTEN, encoding: "utf8" }).trim();
  return { path, digest: sha256(readFileSync(path)), tables };
}

async function loadApp({ app, release, file, studio }) {
  if (studio && !file) return (await import("../apps/studio/deploy/studio-records.mjs")).studioRecords();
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
  const source = exportBytes(doc);
  let prepared;
  try {
    prepared = prepareLocalApp(source);
  } catch (e) {
    const gaps = battenRequirements(doc).gaps;
    fail(`Batten's local host can't run ${doc.id} as it is: ${e.message}.${gaps.length ? `\n  What Batten can't run yet:\n${gaps.map((g) => `  - ${g.what}: ${g.why}`).join("\n")}` : ""}\n  The studio runs it; these are Batten gaps (docs/batten-alignment.md).`);
  }
  const work = join(tmpdir(), `batten-local-${process.pid}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(join(work, "web"), { recursive: true });
  const bun = (args) => execFileSync("bun", ["build", ...args], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  bun(["packages/app-definition/src/local-postgres-worker.mjs", "--target=node", "--format=esm", "--outfile", join(work, "worker.mjs")]);
  bun(["packages/app-runtime/src/local-postgres.tsx", "--target=browser", "--format=esm", "--minify", "--outdir", join(work, "web")]);
  const members = {
    "prepared.json": Buffer.from(JSON.stringify(prepared)),
    "worker.mjs": readFileSync(join(work, "worker.mjs")),
    "app.js": readFileSync(join(work, "web/local-postgres.js")),
    "app.css": readFileSync(join(work, "web/local-postgres.css")),
  };
  const manifest = Buffer.from(JSON.stringify({
    format: "batten.bundle/2",
    application: { id: doc.id, sha256: sha256(source), path: "application.umf.json" },
    prepared: Object.fromEntries(Object.entries(members).map(([k, v]) => [k, sha256(v)])),
  }));
  const files = join(work, "bundle");
  mkdirSync(files);
  writeFileSync(join(files, "manifest.json"), manifest);
  writeFileSync(join(files, "application.umf.json"), source);
  for (const [k, v] of Object.entries(members)) writeFileSync(join(files, k), v);
  const digest = sha256(manifest);
  // A trial gets a store per build; a lasting store (the studio's own records) keeps one store across builds.
  const dir = join(STORES, doc.id.replace(/[^a-z0-9.-]/gi, "_"));
  const store = lasting ? join(dir, "store") : join(dir, digest.slice(0, 16));
  mkdirSync(dir, { recursive: true });
  const bab = join(dir, `${digest.slice(0, 16)}.bab`);
  rmSync(bab, { force: true });
  execFileSync("zip", ["-q", "-X", "-j", bab, ...["manifest.json", "application.umf.json", ...Object.keys(members)].map((n) => join(files, n))]);
  rmSync(work, { recursive: true, force: true });
  return { bab, digest, store, prepared };
}

const args = parseArgs(process.argv.slice(2));
if (args.setup || !built()) setup();
if (args.setup && !args.app && !args.file && !args.studio) process.exit(0);
if (!has("bun")) fail("bun is needed to bundle the app (brew install oven-sh/bun/bun)");
const doc = await loadApp(args);
const { bab, digest, store, prepared } = build(doc, { lasting: !!args.studio });
// A store Batten finished initializing records the admitted digest; one it didn't (an interrupted --init) is ours to remove.
let fresh = !existsSync(join(store, "prepared.sha256"));
if (fresh) rmSync(store, { recursive: true, force: true });
/* A lasting store admitted for an earlier build: Batten re-admits this build on it, keeping
   its rows, when the tables are the same (batten run --readmit). A build that changes the
   tables can't keep them, because Batten's local store has no migrations; nor can a store
   from a Batten that didn't note its tables. That store is set aside (never deleted) and a
   new one starts from the sample rows. */
const plan = fresh || readFileSync(join(store, "prepared.sha256"), "utf8") !== digest ? installPlan(bab) : null;
let readmit = false;
if (!fresh && plan) {
  const noted = join(store, "tables.sha256");
  if (existsSync(noted) && readFileSync(noted, "utf8") === plan.tables) readmit = true;
  else {
    const aside = `${store}.${Date.now()}`;
    renameSync(store, aside);
    fresh = true;
    console.warn(`batten:local: ${existsSync(join(aside, "tables.sha256")) ? "this build changes the tables, and Batten's local store can't migrate yet" : "this store is from a Batten that kept no record of its tables"}, so it can't take the new build.
  The old store is kept at ${aside}; a new one starts from the sample rows.`);
  }
}
console.log(`${doc.id}${args.release ? ` release ${args.release}` : args.file ? "" : " (draft)"} on Batten's local host
  bundle   ${bab}
  manifest sha256 ${digest}
  store    ${store}${fresh ? " (new: Batten provisions it and seeds the sample rows)" : readmit ? " (kept: this build re-admitted on it)" : " (reused)"}
  people   ${prepared.actors.map((a) => `${a.name} (${a.roles.join(", ")})`).join("; ")}
  open     http://127.0.0.1:${args.port}/`);
const child = spawn(RUNTIME, ["run", bab, "--data", store, "--port", String(args.port), ...(plan ? [readmit ? "--readmit" : "--init", "--prepared-sha256", digest, "--postgres-install", plan.path, "--postgres-install-sha256", plan.digest] : [])], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
