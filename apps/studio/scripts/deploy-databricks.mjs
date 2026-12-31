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
   5. starts the app's compute if it is stopped, waits while the running studio's
      App Expert is writing a reply (a deploy would cut it off), and deploys.

   STUDIO_DATABRICKS_APP names the app (default uxstudio-dev). The build's own
   settings (STUDIO_BUILDER_GROUPS, STUDIO_DATABRICKS_MODEL) pass through; the
   workspace's credentials don't. The app's address is never printed: it holds the
   workspace's id, and CI's logs are public.

   With STUDIO_RECORDS_HOST=batten-databricks (off by default) the studio's records
   host is built into the app (scripts/databricks-app.mjs), and before the build this
   works out from the workspace what it needs:
   - the roster: the workspace's active people (only those in STUDIO_RECORDS_GROUPS,
     comma separated, when set), builders by STUDIO_BUILDER_GROUPS
     (deploy/databricks/roster.mjs), and the people STUDIO_RECORDS_PEOPLE names: a JSON
     file of [{ email, id }], for a deployer who may not list the workspace's people. Keep
     it out of git (.deploy/ is), and give it at every deploy: the roster is made anew;
   - the app's Lakebase endpoint, its host and database (STUDIO_RECORDS_LAKEBASE as
     JSON {endpoint, host, database} instead; or STUDIO_RECORDS_LAKEBASE_ENDPOINT and
     STUDIO_RECORDS_LAKEBASE_DATABASE, default databricks_postgres);
   - the records bundle the running studio uses, so its store is kept, or the deploy is
     stopped when the records changed (STUDIO_RECORDS_DEPLOYED, scripts/databricks-app.mjs);
   - the first admins, when its store has none (STUDIO_FIRST_ADMINS; default the person
     deploying).
   STUDIO_RECORDS_PROVISION=1 provisions the records store in the app's Lakebase before
   deploying (Batten's --provision, as the person deploying, for the app's service
   principal): once, for a new store. A store provisioned again in the same Lakebase, after
   the old one's schemas (app_data, batten_guard) were renamed aside, also needs
   STUDIO_RECORDS_ADOPT_ROLES=1: Batten's guard roles are already there. */

import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILD_PYTHON, recordsHostMode, recordsSettings } from "./databricks-app.mjs";
import { namedPeople, peopleFromScim, studioRoster } from "../deploy/databricks/roster.mjs";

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

const me = json(["current-user", "me"]).userName;

/* The records host's settings, from the workspace (see the top). */
const records = recordsHostMode() ? recordsFromWorkspace() : {};
function recordsFromWorkspace() {
  if (!process.env.STUDIO_FIRST_ADMINS && !String(me).includes("@")) throw new Error("A service principal deploys, and it can't run the studio itself: set STUDIO_FIRST_ADMINS to who does, such as user:<email>");
  // `auth env` reads no DATABRICKS_CONFIG_PROFILE of its own: it is passed.
  const profile = process.env.DATABRICKS_CONFIG_PROFILE ? ["--profile", process.env.DATABRICKS_CONFIG_PROFILE] : [];
  const host = process.env.DATABRICKS_HOST ?? JSON.parse(cli(["auth", "env", ...profile])).env?.DATABRICKS_HOST ?? "";
  const workspaceId = host.match(/adb-(\d+)/)?.[1];
  if (!workspaceId) throw new Error(`The workspace's number isn't in its address: the records host's roster needs it`);
  const groups = process.env.STUDIO_RECORDS_GROUPS ? process.env.STUDIO_RECORDS_GROUPS.split(",").map((g) => g.trim()).filter(Boolean) : null;
  let people = peopleFromScim(json(["users", "list"]), { groups });
  // Only the workspace's admins may list its people: anyone else is shown nobody, and then
  // the roster is the person deploying (until Batten admits people by group, SD-022).
  const named = process.env.STUDIO_RECORDS_PEOPLE ? namedPeople(readFileSync(process.env.STUDIO_RECORDS_PEOPLE, "utf8")) : [];
  if (!people.length) {
    people = peopleFromScim([json(["current-user", "me"])], { groups });
    console.warn(`The workspace listed nobody to ${me}: only its admins may list its people. The records host admits ${people.length ? "only you" : "nobody"}${named.length ? ` and the ${named.length} people STUDIO_RECORDS_PEOPLE names` : ""} until someone who may list them deploys (or Batten admits people by group, SD-022, https://github.com/DocumentDrivenDX/batten/pull/155).`);
  }
  // The workspace's own listing comes first: it has a person's groups as they are now.
  const roster = studioRoster({ people: [...people, ...named], workspaceId, builderGroups: process.env.STUDIO_BUILDER_GROUPS ?? "*" });
  const file = join(studio, ".deploy", "records-roster.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(roster, null, 2) + "\n");
  console.log(`Records host roster: ${roster.identityBindings.length} people (${roster.roles[0].principals.length} builders)`);
  let lakebase = process.env.STUDIO_RECORDS_LAKEBASE;
  if (!lakebase) {
    const branch = app.resources.find((r) => r.name === "postgres")?.postgres?.branch;
    let endpoint = process.env.STUDIO_RECORDS_LAKEBASE_ENDPOINT;
    if (!endpoint) {
      if (!branch) throw new Error("The app's postgres resource names no Lakebase branch: set STUDIO_RECORDS_LAKEBASE_ENDPOINT");
      const listed = json(["postgres", "list-endpoints", branch]);
      const writable = (Array.isArray(listed) ? listed : listed.endpoints ?? []).filter((e) => /READ_WRITE/.test(JSON.stringify(e.status?.endpoint_type ?? e.spec?.endpoint_type ?? "")));
      if (writable.length !== 1) throw new Error(`Found ${writable.length} read-write Lakebase endpoints on ${branch}: set STUDIO_RECORDS_LAKEBASE_ENDPOINT`);
      endpoint = writable[0].name;
    }
    const pgHost = json(["postgres", "get-endpoint", endpoint]).status?.hosts?.host;
    if (!pgHost) throw new Error(`Lakebase endpoint ${endpoint} has no host yet`);
    lakebase = JSON.stringify({ endpoint, host: pgHost, database: process.env.STUDIO_RECORDS_LAKEBASE_DATABASE ?? "databricks_postgres" });
  }
  // A new store (STUDIO_RECORDS_PROVISION=1) takes the records as they are now.
  const deployed = process.env.STUDIO_RECORDS_PROVISION === "1" ? {} : deployedRecords();
  return { ...deployed, STUDIO_RECORDS_ROSTER: file, STUDIO_RECORDS_LAKEBASE: lakebase, STUDIO_FIRST_ADMINS: process.env.STUDIO_FIRST_ADMINS || `user:${String(me).toLowerCase()}` };
}

/* The records bundle of the deployment the app runs now, from that deployment's own copy of its files. */
function deployedRecords() {
  const now = app.active_deployment;
  const source = now?.deployment_artifacts?.source_code_path ?? now?.source_code_path;
  if (!source) return {}; // nothing deployed yet
  const file = join(studio, ".deploy", "deployed-records.bab");
  try { cli(["workspace", "export", `${source}/records/studio.records.bab`, "--format", "AUTO", "--file", file]); }
  catch (e) { throw new Error(`The running studio's records bundle could not be read from ${source}, so whether its store can be kept is not known. Nothing was deployed. (${String(e?.message ?? e).split("\n")[0]})`); }
  return { STUDIO_RECORDS_DEPLOYED: file };
}

console.log(`Building for ${name}`);
execFileSync(process.execPath, [join(studio, "scripts", "build-databricks.mjs")], {
  stdio: "inherit",
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("DATABRICKS_"))), ...records, STUDIO_DATABRICKS_APP_URL: app.url, ...(model && !process.env.STUDIO_DATABRICKS_MODEL ? { STUDIO_DATABRICKS_MODEL: model } : {}) },
});

/* Each app's draft and live data have their own Postgres roles (its row access), so the
   app's service principal must be able to create roles in its Lakebase. Databricks Apps
   adds the principal's role without it; the project's owner turns it on, once. */
{
  const branch = app.resources.find((r) => r.name === "postgres")?.postgres?.branch;
  const role = branch && json(["postgres", "list-roles", branch]).find((r) => r.status?.postgres_role === app.service_principal_client_id);
  if (!branch || !role) console.log("Lakebase: the app's role isn't listed on its branch yet; if making an app fails with 'permission denied to create role', run this deploy again");
  else if (!role.status?.attributes?.createrole) {
    console.log(`Lakebase: letting ${app.service_principal_client_id} create its apps' roles`);
    cli(["postgres", "update-role", role.name, "spec.attributes.createrole", "--json", JSON.stringify({ spec: { attributes: { createrole: true } } })]);
  }
}

/* A new records store: Batten provisions its schemas in the app's Lakebase, as the person
   deploying, and lets the app's service principal use them. Batten can't re-admit a
   changed build on an existing store yet (SD-024, https://github.com/DocumentDrivenDX/batten/pull/157). */
if (recordsHostMode() && process.env.STUDIO_RECORDS_PROVISION === "1") {
  const out = join(studio, ".deploy", "databricks");
  const yaml = readFileSync(join(out, "app.yaml"), "utf8");
  const setting = (k) => yaml.match(new RegExp(`name: ${k}\\n\\s+value: "([^"]*)"`))?.[1];
  const { python, resource } = recordsSettings({ ...process.env, ...records });
  console.log(`Provisioning the records store in Lakebase for ${app.service_principal_client_id}`);
  // The deployment documents pin Batten's wheels at the version the app installs: provision with the same ones.
  const wheels = readdirSync(join(out, "records", "wheels")).filter((f) => f.endsWith(".whl")).map((f) => join(out, "records", "wheels", f));
  execFileSync("uv", ["pip", "install", "-q", "--python", python ?? BUILD_PYTHON, "--no-deps", "--reinstall", ...wheels], { stdio: "inherit" });
  // A store provisioned again in the same Lakebase, after the old one was set aside, reuses Batten's guard roles.
  const adopt = process.env.STUDIO_RECORDS_ADOPT_ROLES === "1" ? ["--adopt-roles"] : [];
  execFileSync(python ?? BUILD_PYTHON, ["-m", "batten.hosting.databricks", join(out, "records", "studio.records.bab"), join(out, "records", "deployment"), "--provision", app.service_principal_client_id, ...adopt], {
    stdio: "inherit",
    env: { ...process.env, BATTEN_ENVIRONMENT_SHA256: setting("BATTEN_ENVIRONMENT_SHA256"), BATTEN_POSTGRES_RESOURCE: resource, BATTEN_PROVISION_USER: me, PGPORT: process.env.PGPORT ?? "5432" },
  });
} else if (recordsHostMode()) {
  console.log("Records host: its store is kept (a new one is provisioned with STUDIO_RECORDS_PROVISION=1)");
}
const target = `/Workspace/Users/${me}/apps/${name}`;
console.log(`Uploading to ${target}`);
cli(["workspace", "mkdirs", target]);
cli(["workspace", "import-dir", join(studio, ".deploy", "databricks"), target, "--overwrite"], { timeout: 600_000 });

if (app.compute_status?.state !== "ACTIVE") {
  console.log(`Starting ${name}'s compute (${app.compute_status?.state})`);
  cli(["apps", "start", name], { quiet: true, timeout: 900_000 });
  // Starting the compute redeploys the app's last code, and Databricks refuses another deploy until that one ends.
  const deploying = (a) => [a.pending_deployment, a.active_deployment].some((d) => d?.status?.state === "IN_PROGRESS");
  for (let waited = 0; deploying(json(["apps", "get", name])); waited += 15) {
    if (waited >= 1_200) throw new Error(`${name}'s start-up deployment is still running after 20 minutes`);
    if (waited % 60 === 0) console.log(`Waiting for ${name}'s start-up deployment to finish`);
    execFileSync("sleep", ["15"]);
  }
}
await waitForReplies();
console.log(`Deploying ${name}`);
cli(["apps", "deploy", name, "--source-code-path", target], { quiet: true, timeout: 1_200_000 });
const after = json(["apps", "get", name]);

/* The deployer's token for the running studio. `databricks auth token` is for people only: a
   service principal (CI) asks the workspace for its own. */
async function accessToken() {
  const { DATABRICKS_HOST: host, DATABRICKS_CLIENT_ID: id, DATABRICKS_CLIENT_SECRET: secret } = process.env;
  if (!host || !id || !secret) return json(["auth", "token"]).access_token;
  const res = await fetch(new URL("/oidc/v1/token", host), {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}` },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "all-apis" }),
  });
  if (!res.ok) throw new Error(`The workspace refused the deploy service principal a token (HTTP ${res.status})`);
  return (await res.json()).access_token;
}

/* A deploy restarts the studio, which cuts off any reply the App Expert is writing (the
   studio stops it cleanly and says so in the conversation, but the work is lost). So it
   waits while the running studio says replies are being written: up to
   STUDIO_DEPLOY_WAIT_MINUTES (default 15), then refuses unless STUDIO_DEPLOY_FORCE=1. A
   studio that is stopped, or too old to say, is deployed straight away. */
async function waitForReplies() {
  const live = json(["apps", "get", name]);
  if (live.compute_status?.state !== "ACTIVE" || live.app_status?.state !== "RUNNING") return;
  const token = await accessToken();
  const ask = async () => {
    try {
      const res = await fetch(`${live.url}/api/agent/running`, { headers: { authorization: `Bearer ${token}` } });
      if (!res.ok) return null;
      return Number((await res.json()).running) || 0;
    } catch {
      return null;
    }
  };
  const minutes = Number(process.env.STUDIO_DEPLOY_WAIT_MINUTES ?? 15);
  const until = Date.now() + minutes * 60_000;
  for (let n = await ask(); n; n = await ask()) {
    if (Date.now() >= until) {
      if (process.env.STUDIO_DEPLOY_FORCE === "1") { console.log(`${n} App Expert repl${n === 1 ? "y is" : "ies are"} still being written; deploying anyway (STUDIO_DEPLOY_FORCE=1): each is stopped and says it was cut off`); return; }
      throw new Error(`${n} App Expert repl${n === 1 ? "y is" : "ies are"} still being written after ${minutes} minutes: deploy again later, or set STUDIO_DEPLOY_FORCE=1 to cut ${n === 1 ? "it" : "them"} off`);
    }
    console.log(`Waiting: ${n} App Expert repl${n === 1 ? "y is" : "ies are"} being written on the running studio`);
    await new Promise((r) => setTimeout(r, 20_000));
  }
}
console.log(`${name}: ${after.app_status?.state} (${String(after.app_status?.message ?? "").replace(/https?:\/\/\S+/g, "<address>")}). Its address: databricks apps get ${name}`);
