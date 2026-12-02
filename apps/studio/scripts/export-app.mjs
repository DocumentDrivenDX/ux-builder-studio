#!/usr/bin/env node
/* Export an app from a running studio as its UMF document: the artifact that
   is the app (configuration only), e.g. to keep it under version control or
   to build it in another studio (scripts/build-app.mjs).

     node scripts/export-app.mjs --studio <url> --id app.timesheets --to ../../examples/apps/timesheets.umf.json 

   It exports the draft (the current version). Signing in is as
   for build-app.mjs: the Databricks CLI's token against a Databricks App. */

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

const arg = (name, fallback = null) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const studio = (arg("studio") ?? "http://127.0.0.1:5273").replace(/\/$/, "");
const id = arg("id");
const to = arg("to");
if (!id || !to) {
  console.error("usage: node scripts/export-app.mjs --studio <url> --id <app id> --to <file.umf.json>");
  process.exit(2);
}
const token = process.env.STUDIO_TOKEN ?? (/databricksapps\.com/.test(studio) ? JSON.parse(execFileSync("databricks", ["auth", "token", "-o", "json"], { encoding: "utf8" })).access_token : null);
const get = async (path) => {
  const res = await fetch(`${studio}${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${body.code ?? ""} ${body.message ?? ""}`);
  return body;
};
const view = await get(`/api/apps/${encodeURIComponent(id)}`);
if (!view.verdict.valid) throw new Error(`${id} version ${view.version} is not valid UMF; fix it in the studio before exporting`);
writeFileSync(resolve(to), JSON.stringify(view.definition, null, 2) + "\n");
console.log(`${id} version ${view.version} → ${resolve(to)}`);
