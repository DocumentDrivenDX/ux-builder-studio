#!/usr/bin/env node
/* Deploy UX Builder Studio to a Databricks App that already exists, with the
   Databricks CLI signed in. DATABRICKS_CONFIG_PROFILE chooses the profile, or
   DATABRICKS_HOST the workspace (as in CI); without either it stops:

   1. checks the app has its resources (sql-warehouse, postgres, model, files) and
      user authorization (deploy/databricks/app.yaml lists them);
   2. makes sure the secret scope for app connections exists and the app's
      service principal may WRITE it (STUDIO_SECRET_SCOPE, default
      uxstudio-apps; the host profile's secrets binding);
   3. builds the bundle for the app's address (build-databricks.mjs);
   4. uploads it to the workspace, under the signed-in person's folder;
   5. starts the app's compute if it is stopped, and deploys.

   STUDIO_DATABRICKS_APP names the app (default uxstudio-dev). The build's own
   settings (STUDIO_BUILDER_GROUPS, STUDIO_DATABRICKS_MODEL) pass through; the
   workspace's credentials don't. The app's address is never printed: it holds
   the workspace's id, and CI's logs are public. */

import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const studio = join(dirname(fileURLToPath(import.meta.url)), "..");
const name = process.env.STUDIO_DATABRICKS_APP ?? "uxstudio-dev";
const cli = (args, opts = {}) => execFileSync("databricks", args, { encoding: "utf8", stdio: ["ignore", opts.quiet ? "ignore" : "pipe", "inherit"], timeout: opts.timeout ?? 120_000 });
const json = (args) => JSON.parse(cli([...args, "-o", "json"]));

// The repository names no workspace, and the CLI would take its default one: say which, rather than deploy somewhere else.
if (!process.env.DATABRICKS_HOST && !process.env.DATABRICKS_CONFIG_PROFILE) {
  console.error("Which workspace? Set DATABRICKS_CONFIG_PROFILE (a Databricks CLI profile you are signed in with), or DATABRICKS_HOST (the workspace's address) with its credentials.");
  process.exit(1);
}

const app = json(["apps", "get", name]);
// Nothing here prints it; should the CLI do so in an error, GitHub hides it (the runner reads this line and doesn't show it).
if (process.env.GITHUB_ACTIONS && app.url) console.log(`::add-mask::${new URL(app.url).host}`);
const have = new Set((app.resources ?? []).map((r) => r.name));
const missing = ["sql-warehouse", "postgres", "model", "files"].filter((r) => !have.has(r));
if (missing.length) throw new Error(`App ${name} lacks resource(s) ${missing.join(", ")}: add them (see deploy/databricks/app.yaml) before deploying`);
const scopes = new Set(app.effective_user_api_scopes ?? []);
const missingScopes = ["sql", "catalog.catalogs:read", "catalog.schemas:read", "catalog.tables:read", "serving.serving-endpoints"].filter((s) => !scopes.has(s));
if (missingScopes.length) throw new Error(`App ${name} lacks user authorization scope(s) ${missingScopes.join(", ")}`);
const model = app.resources.find((r) => r.name === "model")?.serving_endpoint?.name;

// The secret scope app connections keep their secrets in, writable by the app's service principal only (and its creator).
const scope = process.env.STUDIO_SECRET_SCOPE ?? "uxstudio-apps";
// A deploy identity without rights on the scope (CI's service principal) leaves it as it is: it is set up once, by a person.
try {
  const scopes_ = json(["secrets", "list-scopes"]);
  if (!(Array.isArray(scopes_) ? scopes_ : scopes_.scopes ?? []).some((s) => s.name === scope)) {
    console.log(`Creating secret scope ${scope}`);
    cli(["secrets", "create-scope", scope]);
  }
  const sp = app.service_principal_client_id;
  if (!sp) throw new Error(`App ${name} has no service principal to give the secret scope to`);
  const acls = json(["secrets", "list-acls", scope]);
  if (!(Array.isArray(acls) ? acls : acls.items ?? []).some((a) => a.principal === sp && ["WRITE", "MANAGE"].includes(a.permission))) {
    console.log(`Letting ${name}'s service principal write secret scope ${scope}`);
    cli(["secrets", "put-acl", scope, sp, "WRITE"]);
  }
} catch (e) {
  console.warn(`Secret scope ${scope} left as it is (${String(e?.message ?? e).split("\n")[0]}); it only needs setting up once, by someone who may manage it.`);
}

console.log(`Building for ${name}`);
execFileSync(process.execPath, [join(studio, "scripts", "build-databricks.mjs")], {
  stdio: "inherit",
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("DATABRICKS_"))), STUDIO_DATABRICKS_APP_URL: app.url, ...(model && !process.env.STUDIO_DATABRICKS_MODEL ? { STUDIO_DATABRICKS_MODEL: model } : {}) },
});

const me = json(["current-user", "me"]).userName;
const target = `/Workspace/Users/${me}/apps/${name}`;
console.log(`Uploading to ${target}`);
cli(["workspace", "mkdirs", target]);
cli(["workspace", "import-dir", join(studio, ".deploy", "databricks"), target, "--overwrite"], { timeout: 600_000 });

if (app.compute_status?.state !== "ACTIVE") {
  console.log(`Starting ${name}'s compute (${app.compute_status?.state})`);
  cli(["apps", "start", name], { quiet: true, timeout: 900_000 });
}
console.log(`Deploying ${name}`);
cli(["apps", "deploy", name, "--source-code-path", target], { quiet: true, timeout: 1_200_000 });
const after = json(["apps", "get", name]);
console.log(`${name}: ${after.app_status?.state} (${String(after.app_status?.message ?? "").replace(/https?:\/\/\S+/g, "<address>")}). Its address: databricks apps get ${name}`);
