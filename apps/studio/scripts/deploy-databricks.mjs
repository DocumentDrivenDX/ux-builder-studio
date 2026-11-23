#!/usr/bin/env node
/* Deploy UX Builder Studio to a Databricks App that already exists, with the
   Databricks CLI signed in (DATABRICKS_CONFIG_PROFILE chooses the profile):

   1. checks the app has its resources (sql-warehouse, postgres, model) and
      user authorization (deploy/databricks/app.yaml lists them);
   2. builds the bundle for the app's address (build-databricks.mjs);
   3. uploads it to the workspace, under the signed-in person's folder;
   4. starts the app's compute if it is stopped, and deploys.

   STUDIO_DATABRICKS_APP names the app (default uxstudio-dev). The build's own
   settings (STUDIO_BUILDER_GROUPS, STUDIO_DATABRICKS_MODEL) pass through. */

import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const studio = join(dirname(fileURLToPath(import.meta.url)), "..");
const name = process.env.STUDIO_DATABRICKS_APP ?? "uxstudio-dev";
const cli = (args, opts = {}) => execFileSync("databricks", args, { encoding: "utf8", stdio: opts.inherit ? "inherit" : ["ignore", "pipe", "inherit"], timeout: opts.timeout ?? 120_000 });
const json = (args) => JSON.parse(cli([...args, "-o", "json"]));

const app = json(["apps", "get", name]);
const have = new Set((app.resources ?? []).map((r) => r.name));
const missing = ["sql-warehouse", "postgres", "model"].filter((r) => !have.has(r));
if (missing.length) throw new Error(`App ${name} lacks resource(s) ${missing.join(", ")}: add them (see deploy/databricks/app.yaml) before deploying`);
const scopes = new Set(app.effective_user_api_scopes ?? []);
const missingScopes = ["sql", "catalog.catalogs:read", "catalog.schemas:read", "catalog.tables:read"].filter((s) => !scopes.has(s));
if (missingScopes.length) throw new Error(`App ${name} lacks user authorization scope(s) ${missingScopes.join(", ")}`);
const model = app.resources.find((r) => r.name === "model")?.serving_endpoint?.name;

console.log(`Building for ${app.url}`);
execFileSync(process.execPath, [join(studio, "scripts", "build-databricks.mjs")], {
  stdio: "inherit",
  env: { ...process.env, STUDIO_DATABRICKS_APP_URL: app.url, ...(model && !process.env.STUDIO_DATABRICKS_MODEL ? { STUDIO_DATABRICKS_MODEL: model } : {}) },
});

const me = json(["current-user", "me"]).userName;
const target = `/Workspace/Users/${me}/apps/${name}`;
console.log(`Uploading to ${target}`);
cli(["workspace", "mkdirs", target]);
cli(["workspace", "import-dir", join(studio, ".deploy", "databricks"), target, "--overwrite"], { timeout: 600_000 });

if (app.compute_status?.state !== "ACTIVE") {
  console.log(`Starting ${name}'s compute (${app.compute_status?.state})`);
  cli(["apps", "start", name], { inherit: true, timeout: 900_000 });
}
console.log(`Deploying ${name}`);
cli(["apps", "deploy", name, "--source-code-path", target], { inherit: true, timeout: 1_200_000 });
const after = json(["apps", "get", name]);
console.log(`${name}: ${after.app_status?.state} (${after.app_status?.message ?? ""}) at ${after.url}`);
