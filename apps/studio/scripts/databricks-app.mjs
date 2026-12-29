/* The pieces of the studio's Databricks App bundle that depend on its settings
   (build-databricks.mjs assembles them): app.yaml, package.json, and, when the
   studio's records host runs in the same app, the records host itself.

   The records host in the app: STUDIO_RECORDS_HOST=batten-databricks. Off (unset)
   by default; off, the bundle is what it was before (no records host on
   Databricks). On, the build adds:

   start.mjs                 the start command: Batten's Databricks host, then the server
   records/studio.records.bab  the studio's records (deploy/studio-records.mjs) as a Batten
                             bundle, as `npm run batten:local -- --studio` builds them
   records/deployment/       the hosted worker and renderer, the PostgreSQL install plan
                             and the reviewed deployment documents (application, host,
                             environment), made by Batten's own preparation script
   records/wheels/           Batten's Python packages, listed in requirements.txt

   and these settings, which scripts/deploy-databricks.mjs gives it from the workspace:

   STUDIO_RECORDS_ROSTER     the identities file (deploy/databricks/roster.mjs)
   STUDIO_RECORDS_LAKEBASE   JSON {endpoint, host, database}: the app's Lakebase endpoint,
                             host (the app's PGHOST) and database (its PGDATABASE)
   STUDIO_RECORDS_RESOURCE   the PostgreSQL resource id (default postgres:ux-builder-studio/studio-records)
   STUDIO_RECORDS_DEPLOYED   the records bundle the app runs now, when its store is to be kept.
                             Batten ties a store to its bundle's exact bytes and can't re-admit
                             another yet (SD-024), so when nothing but the bundle's own page
                             (which the studio never shows) differs, the build uses this one
                             again; when the records themselves differ, it stops
   STUDIO_RECORDS_PORT       where the records host listens inside the app (default 8821)
   BATTEN_PYTHON             a Python with Batten's packages and their authoring and Lakebase
                             extras; by default the build makes one with uv, under
                             apps/studio/.deploy/batten-python, at the versions Batten's own
                             development pins (vendor/batten/pyproject.toml) */

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const studio = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(studio, "..", "..");
const BATTEN = join(repo, "vendor", "batten");

export const RECORDS_HOST_DATABRICKS = "batten-databricks";
export const RECORDS_PORT = 8821;
export const RECORDS_RESOURCE = "postgres:ux-builder-studio/studio-records";

/* Whether the records host runs in the app: null (off) or "batten-databricks". */
export function recordsHostMode(env = process.env) {
  const v = String(env.STUDIO_RECORDS_HOST ?? "").trim();
  if (!v || v === "off") return null;
  if (v === RECORDS_HOST_DATABRICKS) return v;
  throw new Error(`STUDIO_RECORDS_HOST is ${JSON.stringify(v)}: set it to ${RECORDS_HOST_DATABRICKS} to run the studio's records host in the app, or leave it unset`);
}

/* The files a bundle with the records host must have (beside the studio's own). */
export const RECORDS_OUTPUT = [
  "start.mjs",
  "requirements.txt",
  "records/studio.records.bab",
  "records/deployment/worker.mjs",
  "records/deployment/app.js",
  "records/deployment/app.css",
  "records/deployment/postgres-install.json",
  "records/deployment/application.umf.json",
  "records/deployment/host.umf.json",
  "records/deployment/environment.umf.json",
];

/* Which of them a built bundle lacks. */
export const missingRecordsOutput = (out) => RECORDS_OUTPUT.filter((f) => !existsSync(join(out, f)));

const quote = (v) => JSON.stringify(String(v));

/** app.yaml, from deploy/databricks/app.yaml. `records`: null, or what the records host was built with.
   @param {string} template
   @param {{ appUrl: string, builderGroups: string, model: string, secretScope: string, records?: { environmentSha256: string, resource: string, endpoint: string, port?: number, firstAdmins?: string } | null }} settings */
export function appYaml(template, { appUrl, builderGroups, model, secretScope, records = null }) {
  const url = appUrl.replace(/\/$/, "");
  let text = template.replaceAll("__APP_URL__", url).replaceAll("__BUILDER_GROUPS__", builderGroups).replaceAll("__MODEL__", model).replaceAll("__SECRET_SCOPE__", secretScope);
  if (!records) return text;
  const command = 'command: ["node", "server/main.mjs"]';
  if (text.split(command).length !== 2) throw new Error(`build: expected ${command} once in deploy/databricks/app.yaml; update this step`);
  text = text.replace(command, 'command: ["node", "start.mjs"]');
  const env = [
    ["STUDIO_RECORDS_HOST", RECORDS_HOST_DATABRICKS],
    ["STUDIO_RECORDS_PORT", records.port ?? RECORDS_PORT],
    ...(records.firstAdmins ? [["STUDIO_FIRST_ADMINS", records.firstAdmins]] : []),
    // Batten's Databricks host (vendor/batten examples/time-tracker/databricks).
    ["BATTEN_APP_ORIGIN", url],
    ["BATTEN_ENVIRONMENT_SHA256", records.environmentSha256],
    ["BATTEN_POSTGRES_RESOURCE", records.resource],
    ["BATTEN_AUDIT_DIRECTORY", "/tmp/batten-audit"],
    ["BATTEN_IDENTITY_VERIFICATION", "headers"],
    ["BATTEN_LAKEBASE_CA_FILE", "/etc/ssl/certs/ca-certificates.crt"],
    // Databricks Apps sets PGHOST, PGDATABASE and PGUSER for the app's database, not this.
    ["ENDPOINT_NAME", records.endpoint],
  ];
  return `${text.replace(/\n*$/, "\n")}  # The studio's records host: Batten's Databricks host beside the server (start.mjs).\n${env.map(([k, v]) => `  - name: ${k}\n    value: ${quote(v)}\n`).join("")}`;
}

/* package.json: no dependencies of the studio's own (they are bundled), but these. */
export function packageJson({ playwrightVersion, chromiumVersion, sharpVersion, designCheck = {}, records = false }) {
  return JSON.stringify({ name: "ux-builder-studio-databricks", private: true, type: "module", engines: { node: ">=22" }, scripts: { build: "node install.mjs", start: records ? "node start.mjs" : "node server/main.mjs" }, dependencies: { "playwright-core": playwrightVersion, "@sparticuz/chromium": chromiumVersion, sharp: sharpVersion, ...designCheck } }, null, 2) + "\n";
}

/* The settings the records host is built with, from the environment, or a plain refusal. */
export function recordsSettings(env = process.env) {
  const need = (k, what) => { const v = env[k]; if (!v) throw new Error(`STUDIO_RECORDS_HOST=${RECORDS_HOST_DATABRICKS} needs ${k}: ${what} (scripts/deploy-databricks.mjs sets it from the workspace)`); return v; };
  const roster = need("STUDIO_RECORDS_ROSTER", "the identities file of who the records host admits");
  let lakebase;
  try { lakebase = JSON.parse(need("STUDIO_RECORDS_LAKEBASE", "the app's Lakebase endpoint, host and database, as JSON")); } catch (e) { if (e instanceof SyntaxError) throw new Error("STUDIO_RECORDS_LAKEBASE must be JSON: {endpoint, host, database}"); throw e; }
  for (const k of ["endpoint", "host", "database"]) if (typeof lakebase?.[k] !== "string" || !lakebase[k]) throw new Error(`STUDIO_RECORDS_LAKEBASE needs ${k}`);
  const port = Number(env.STUDIO_RECORDS_PORT ?? RECORDS_PORT);
  if (!Number.isInteger(port) || port <= 0 || port === 6399) throw new Error(`STUDIO_RECORDS_PORT must be a free port number other than 6399, not ${env.STUDIO_RECORDS_PORT}`);
  return {
    roster,
    lakebase: { endpoint: lakebase.endpoint, host: lakebase.host, database: lakebase.database },
    resource: env.STUDIO_RECORDS_RESOURCE ?? RECORDS_RESOURCE,
    port,
    firstAdmins: env.STUDIO_FIRST_ADMINS ?? "",
    python: env.BATTEN_PYTHON ?? null,
    deployed: env.STUDIO_RECORDS_DEPLOYED ?? null,
  };
}

const PGSERVER_LINKS = "https://github.com/DocumentDrivenDX/pgserver/releases/expanded_assets/pg18.6-pgv0.8.6-r2";

/* The Python Batten's preparation runs in, and whose package versions the app installs
   (the deployment documents pin them): Batten's three packages, with the extras that
   compile the install plan (authoring) and mint Lakebase credentials (lakebase), at the
   versions Batten's development pins. */
export const BUILD_PYTHON = join(studio, ".deploy", "batten-python", "bin", "python");
function buildPython() {
  const dir = dirname(dirname(BUILD_PYTHON));
  const python = BUILD_PYTHON;
  if (!existsSync(python)) execFileSync("uv", ["venv", "-q", "--python", "3.11", dir], { stdio: "inherit" });
  const dev = readFileSync(join(BATTEN, "pyproject.toml"), "utf8").match(/^dev = \[(.*)\]$/m)?.[1] ?? "";
  const pins = [...dev.matchAll(/"([^"]+)"/g)].map((m) => m[1].replace(/\[[^\]]*\]/, "")).filter((p) => p.includes("=="));
  const constraints = join(dir, "constraints.txt");
  writeFileSync(constraints, pins.join("\n") + "\n");
  const pkg = (p) => join(BATTEN, "packages", p);
  execFileSync("uv", ["pip", "install", "-q", "--python", python, "--find-links", PGSERVER_LINKS, "--constraint", constraints, "--reinstall-package", "novirhyza-batten", "--reinstall-package", "novirhyza-batten-storage", "--reinstall-package", "novirhyza-batten-local", pkg("batten-storage"), pkg("batten"), `${pkg("batten-local")}[authoring,lakebase]`], { stdio: "inherit" });
  return python;
}

/* What differs between two records bundles, by their manifests: the application's own
   definition and each prepared file, but not the bundle's page and its styles. */
const PAGE = ["app.js", "app.css"];
export function recordsDiffer(a, b) {
  const read = (bab) => {
    const m = JSON.parse(execFileSync("unzip", ["-p", bab, "manifest.json"], { encoding: "utf8" }));
    return { format: m.format, application: JSON.stringify(m.application), ...m.prepared };
  };
  const [x, y] = [read(a), read(b)];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !PAGE.includes(k) && x[k] !== y[k]).sort();
}

/* Use the bundle the app runs now again, so its store opens; refused when the records changed. */
export function keepDeployedRecords(built, deployed) {
  const differ = recordsDiffer(built, deployed);
  if (differ.length) throw new Error(`The studio's records changed since the running studio was deployed (${differ.join(", ")}). Batten can't open the existing store with them yet (SD-024, https://github.com/DocumentDrivenDX/batten/pull/157), so this deploy would leave the studio without its app list. Nothing was deployed. To start a new, empty store instead: STUDIO_RECORDS_PROVISION=1 (scripts/deploy-databricks.mjs)`);
  cpSync(deployed, built);
}

/* Build the records host into `out` (see the top). Needs bun, uv and Batten's Python.
   Returns what app.yaml needs. */
export async function buildRecords(out, settings) {
  if (!existsSync(join(BATTEN, "pyproject.toml"))) throw new Error("vendor/batten is missing: git submodule update --init vendor/batten");
  if (settings.python && !existsSync(settings.python)) throw new Error(`BATTEN_PYTHON names ${settings.python}, which does not exist`);
  if (settings.deployed && !existsSync(settings.deployed)) throw new Error(`STUDIO_RECORDS_DEPLOYED names ${settings.deployed}, which does not exist`);
  if (!existsSync(settings.roster)) throw new Error(`The roster ${settings.roster} does not exist`);
  const { packBundle, bunBuild } = await import("../../../scripts/batten-bundle.mjs");
  const { bundlePage } = await import("@ux-builder/app-runtime/bundle-page");
  const { studioRecords, companionCapabilities } = await import("../deploy/studio-records.mjs");
  const records = join(out, "records");
  const deployment = join(records, "deployment");
  mkdirSync(deployment, { recursive: true });

  console.log("records: the studio's records as a Batten bundle");
  // The studio's server calls the host as its companion (SD-023): the release says which operations.
  const doc = studioRecords();
  const bab = join(records, "studio.records.bab");
  packBundle(doc, bab, { capabilities: companionCapabilities(doc), studioRecords: true });
  if (settings.deployed) {
    keepDeployedRecords(bab, settings.deployed);
    console.log("records: unchanged, so the running studio's bundle is used again and its store is kept");
  }

  console.log("records: the hosted worker and renderer");
  bunBuild(["packages/app-definition/src/hosted-postgres-worker.mjs", "--target=node", "--outfile", join(deployment, "worker.mjs")]);
  const web = join(records, ".web");
  bundlePage("src/hosted-postgres.tsx", web, doc);
  cpSync(join(web, "hosted-postgres.js"), join(deployment, "app.js"));
  cpSync(join(web, "hosted-postgres.css"), join(deployment, "app.css"));
  rmSync(web, { recursive: true, force: true });

  console.log("records: Batten's wheels and the reviewed deployment documents");
  const python = settings.python ?? buildPython();
  const prepared = execFileSync(python, [join(studio, "deploy", "databricks", "records_prepare.py"), BATTEN, records, settings.roster, settings.resource, JSON.stringify(settings.lakebase)], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], cwd: BATTEN });
  const { environment_sha256: environmentSha256, requirements } = JSON.parse(prepared.trim().split("\n").at(-1));
  // requirements.txt is read from the app's root; the wheels are under records/.
  writeFileSync(join(out, "requirements.txt"), requirements.map((l) => l.replace(/^\.\/wheels\//, "./records/wheels/")).join("\n") + "\n");
  cpSync(join(studio, "deploy", "databricks", "start.mjs"), join(out, "start.mjs"));

  const missing = missingRecordsOutput(out);
  if (missing.length) throw new Error(`build: the records host is missing ${missing.join(", ")}`);
  return { environmentSha256, resource: settings.resource, endpoint: settings.lakebase.endpoint, port: settings.port, firstAdmins: settings.firstAdmins };
}
