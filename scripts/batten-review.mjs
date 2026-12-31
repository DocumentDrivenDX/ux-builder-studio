#!/usr/bin/env node
/* Build an app into the source folder of a Databricks App of its own, for people to review on
   its sample data: Batten's Databricks host with the Python app engine, and no Node or studio.

     node scripts/batten-review.mjs app.umf.json --batten <checkout> --out <folder> \
       --origin <the App's https address> --group <workspace group id> \
       --endpoint projects/…/endpoints/primary --host <its host> [--database databricks_postgres]

   Everyone in the group is let in and may use the app as any of its sample people
   (packages/app-host-python/src/app_host/review.py), so never give this an app with real data.

   A stand-in for UMF's umf-app, which will run apps on Batten: the engine's place in the host is
   only on a branch of Batten, which --batten names (as scripts/batten-python.mjs does). Reminder
   emails and schedules are left out: nothing would send them. <folder> gets App/ to deploy,
   and operator.txt, what the machine that sets the database up installs. */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { packBundle, ROOT } from "./batten-bundle.mjs";
import { bundlePage } from "../packages/app-runtime/scripts/bundle-page.mjs";

const option = { type: "string" };
const { values: v, positionals } = parseArgs({ allowPositionals: true, options: { batten: option, out: option, origin: option, group: option, endpoint: option, host: option, database: { ...option, default: "databricks_postgres" } } });
const missing = ["batten", "out", "origin", "group", "endpoint", "host"].filter((k) => !v[k]);
if (missing.length || !positionals[0]) { console.error(`batten-review: give the app's file and ${missing.map((k) => `--${k}`).join(", ")}`); process.exit(1); }
const out = resolve(v.out), batten = resolve(v.batten), app = join(out, "App");
if (existsSync(out)) { console.error(`batten-review: ${out} is there already; name a new folder`); process.exit(1); }

function withoutMessages(doc) {
  const said = doc.extensions["umf.app"];
  const sends = new Set((said.actionSteps ?? []).filter((a) => a.steps.some((s) => s.kind === "notify")).map((a) => a.action));
  const mixed = (said.actionSteps ?? []).find((a) => sends.has(a.action) && a.steps.some((s) => s.kind !== "notify"));
  if (mixed) throw new Error(`${mixed.action} sends a message and does more: it can't be left out`);
  said.actionSteps = (said.actionSteps ?? []).filter((a) => !sends.has(a.action));
  said.checks = (said.checks ?? []).filter((c) => !(c.steps ?? []).some((s) => sends.has(s.action)));
  delete said.channels;
  delete said.schedules;
  for (const m of doc.modules) {
    const actions = m.extensions?.["umf.actions"];
    if (actions) actions.actions = actions.actions.filter((a) => !sends.has(a.id));
  }
  return doc;
}

const doc = withoutMessages(JSON.parse(readFileSync(resolve(positionals[0]), "utf8")));
mkdirSync(join(app, "deployment"), { recursive: true });
packBundle(doc, join(app, "app.bab"), { worker: false });
bundlePage("src/review-postgres.tsx", join(app, "deployment"), doc);
for (const ext of ["js", "css"]) renameSync(join(app, `deployment/review-postgres.${ext}`), join(app, `deployment/app.${ext}`));

// The host admits one wheel of the app's own, holding one package: so the engine goes inside the host's.
const wheel = join(out, "wheel"), inside = join(wheel, "src/app_host"), version = `0.1.${Math.floor(Date.now() / 1000)}`;
const notCache = (path) => !path.includes("__pycache__");
cpSync(join(ROOT, "packages/app-host-python/src/app_host"), inside, { recursive: true, filter: notCache });
cpSync(join(ROOT, "packages/app-engine-python/src/app_engine"), join(inside, "app_engine"), { recursive: true, filter: notCache });
const provider = readFileSync(join(inside, "provider.py"), "utf8");
if (!provider.includes("\nimport app_engine\n")) throw new Error("provider.py no longer imports app_engine as this expects");
writeFileSync(join(inside, "provider.py"), provider.replace("\nimport app_engine\n", "\nfrom . import app_engine\n"));
writeFileSync(join(wheel, "pyproject.toml"), `[project]\nname = "app-host"\nversion = "${version}"\nrequires-python = ">=3.11"\n\n[build-system]\nrequires = ["hatchling"]\nbuild-backend = "hatchling.build"\n\n[tool.hatch.build.targets.wheel]\npackages = ["src/app_host"]\n`);

writeFileSync(join(out, "identities.json"), JSON.stringify({ identityBindings: [], roles: [], groupRoles: [{ group: v.group, roles: doc.extensions["umf.app"].roles.map((r) => r.id), admit: true }] }));
writeFileSync(join(out, "capabilities.json"), JSON.stringify({ stores: { schema: "batten_stores", components: ["audit", "identity"], sharesApplicationData: true } }));
writeFileSync(join(out, "data.json"), JSON.stringify({ provider: "batten.lakebase.prepared-app", settings: { endpoint: v.endpoint, host: v.host, database: v.database } }));

const python = join(batten, ".venv/bin/python"), quiet = { cwd: batten, stdio: ["ignore", "pipe", "inherit"], encoding: "utf8", env: { ...process.env, PYTHONPATH: ["batten", "batten-local", "batten-storage", "batten-tether"].map((p) => join(batten, "packages", p, "src")).join(delimiter) } };
// Batten's wheels, under a version of their own: an App doesn't install a version it already has.
execFileSync(python, ["-c", "import sys; from pathlib import Path; sys.path.insert(0, 'scripts'); from workspace_host_build import build_wheels; build_wheels(Path(sys.argv[1]))", app], quiet);
execFileSync("uv", ["build", "--wheel", wheel, "--out-dir", join(app, "wheels")], { stdio: ["ignore", "ignore", "inherit"] });
rmSync(join(app, "wheels/.gitignore"), { force: true }); // uv's: it would keep the wheels from being uploaded
const resource = `postgres:${v.endpoint.split("/").slice(0, 2).join("/")}/app`;
const digest = execFileSync(python, ["scripts/prepare_databricks_app.py", join(app, "app.bab"), join(app, "deployment"), join(out, "identities.json"), resource,
  "--no-authors", "--capabilities", join(out, "capabilities.json"), "--data-binding", join(out, "data.json"), "--wheels", join(app, "wheels"), "--operator-install", join(out, "operator.txt")], quiet).trim();

writeFileSync(join(app, "run.py"), `from app_host.review import ReviewEngine\nfrom batten.hosting.databricks.__main__ import main\nfrom batten.hosting.databricks.embedded import DatabricksBindings\n\nmain(DatabricksBindings(engine=ReviewEngine))\n`);
const env = { BATTEN_POSTGRES_RESOURCE: resource, BATTEN_APP_ORIGIN: v.origin.replace(/\/$/, ""), BATTEN_ENVIRONMENT_SHA256: digest, BATTEN_AUDIT_DIRECTORY: "/tmp/batten-audit", BATTEN_IDENTITY_VERIFICATION: "token", ENDPOINT_NAME: v.endpoint };
writeFileSync(join(app, "app.yaml"), `command: ["python", "-P", "run.py", "app.bab", "deployment"]\nenv:\n${Object.entries(env).map(([name, value]) => `  - name: ${name}\n    value: ${JSON.stringify(value)}\n`).join("")}`);
console.log(JSON.stringify({ app, resource, digest }));
