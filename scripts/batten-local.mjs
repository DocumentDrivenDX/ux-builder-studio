#!/usr/bin/env node
/* Run a studio app on Batten's local host, to see how Batten hosts it before
   publishing to Databricks.

     npm run batten:local -- <app id> [--release <n>] [--file <app.umf.json>] [--port 8820] [--setup]
     npm run batten:local -- --studio [--port 8820]
     npm run batten:local -- <app id> --deploy-out <dir>   (archive, hosted worker and renderer for Databricks Apps; runs nothing)

   --studio runs the studio's own records (apps/studio/deploy/studio-records.mjs)
   from one lasting store, apps/studio/.batten/studio.records/store, which each
   new build is re-admitted on (see below); npm run dev starts it this way.

   It packages the app as Batten packages a studio app (vendor/batten
   examples/time-tracker README, "Package the entire Studio app"; bundle format
   CONTRACT-015, batten.bundle/2): the app's exact UMF bytes, the
   umf.app.local-postgres/1 (or /2, when an action changes several rows or sends messages) preparation (prepareLocalApp), the app engine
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

   What Batten can't run yet (release data steps: it has no migration phases) is refused before anything starts, with the
   same gaps the app's Batten needs document lists. */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, renameSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { battenRequirements, exportBytes } from "../packages/app-definition/src/index.mjs";
import { prepareLocalApp } from "../packages/app-definition/src/local-postgres-program.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BATTEN = join(ROOT, "vendor/batten");
const RUNTIME = join(BATTEN, ".cache/approval-runtime/bin/batten");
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
    else if (a === "--deploy-out") out.deployOut = resolve(argv[++i]);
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
if (args.deployOut) {
  /* The pieces Batten's Databricks Apps deployment needs, from this checkout:
     the release archive (the same umf.app.local-postgres/1 or /2 bundle `batten run` uses),
     and the hosted worker and renderer, which Batten pins beside it (examples/time-tracker/databricks). */
  if (!has("bun")) fail("bun is needed to bundle the app (brew install oven-sh/bun/bun)");
  const doc = await loadApp(args);
  const { bab, digest, prepared } = build(doc);
  const out = join(args.deployOut, "deployment");
  mkdirSync(out, { recursive: true });
  const name = `${doc.id.replace(/[^a-z0-9.-]/gi, "_")}.bab`;
  copyFileSync(bab, join(args.deployOut, name));
  const bun = (entry, extra) => execFileSync("bun", ["build", entry, "--target=" + extra[0], ...extra.slice(1)], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });
  bun("packages/app-definition/src/hosted-postgres-worker.mjs", ["node", "--format=esm", "--outfile", join(out, "worker.mjs")]);
  bun("packages/app-runtime/src/hosted-postgres.tsx", ["browser", "--format=esm", "--minify", "--outdir", out]);
  renameSync(join(out, "hosted-postgres.js"), join(out, "app.js"));
  renameSync(join(out, "hosted-postgres.css"), join(out, "app.css"));
  console.log(`${doc.id}: ${prepared.format}
  archive  ${join(args.deployOut, name)}
  manifest sha256 ${digest}
  worker   ${join(out, "worker.mjs")}
  renderer ${join(out, "app.js")}, ${join(out, "app.css")}${prepared.channels ? `\n  channels ${Object.entries(prepared.channels).map(([n, c]) => `${n} -> ${c.mode} ${c.resource} [${c.subscriptions}]`).join(", ")} (declare each as a messaging requirement)` : ""}`);
  process.exit(0);
}
if (args.setup || !existsSync(RUNTIME)) setup();
if (args.setup && !args.app && !args.file && !args.studio) process.exit(0);
if (!has("bun")) fail("bun is needed to bundle the app (brew install oven-sh/bun/bun)");
const doc = await loadApp(args);
const { bab, digest, store, prepared } = build(doc, { lasting: !!args.studio });
// A store Batten finished initializing records the admitted digest; one it didn't (an interrupted --init) is ours to remove.
let fresh = !existsSync(join(store, "prepared.sha256"));
if (fresh) rmSync(store, { recursive: true, force: true });
/* A lasting store admitted for an earlier build: Batten re-admits this build on it when
   the tables are unchanged (batten run --readmit, Batten PR #39), keeping its rows. A
   Batten without --readmit, or a build that changes the tables, can't keep them: the old
   store is set aside (never deleted) and a new one starts from the sample rows. */
let readmit = false;
if (!fresh && readFileSync(join(store, "prepared.sha256"), "utf8") !== digest) {
  const supported = spawnSync(RUNTIME, ["run", "--help"], { encoding: "utf8" }).stdout.includes("--readmit");
  const tablesKnown = existsSync(join(store, "tables.sha256"));
  if (supported && tablesKnown) readmit = true;
  else {
    const aside = `${store}.${Date.now()}`;
    renameSync(store, aside);
    fresh = true;
    console.warn(`batten:local: ${supported ? "this store predates Batten's table record" : "this Batten has no --readmit (Batten PR #39)"}, so the store can't take the new build.
  The old store is kept at ${aside}; a new one starts from the sample rows.`);
  }
}
console.log(`${doc.id}${args.release ? ` release ${args.release}` : args.file ? "" : " (draft)"} on Batten's local host
  bundle   ${bab}
  manifest sha256 ${digest}
  store    ${store}${fresh ? " (new: Batten provisions it and seeds the sample rows)" : readmit ? " (kept: this build re-admitted on it)" : " (reused)"}
  people   ${prepared.actors.map((a) => `${a.name} (${a.roles.join(", ")})`).join("; ")}
  open     http://127.0.0.1:${args.port}/`);
const child = spawn(RUNTIME, ["run", bab, "--data", store, "--port", String(args.port), ...(fresh ? ["--init", "--prepared-sha256", digest] : readmit ? ["--readmit", "--prepared-sha256", digest] : [])], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
