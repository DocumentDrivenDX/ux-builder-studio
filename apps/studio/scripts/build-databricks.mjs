#!/usr/bin/env node
/* Build UX Builder Studio as a Databricks App, into apps/studio/.deploy/databricks:

   web/              the studio UI (vite build)
   server/           the server, bundled with its dependencies (esbuild): main.mjs,
                     the UMF worker (umf-worker.mjs) and their shared chunks
   design-check/     the audit of an app's screens (design-check-bundle.mjs)
   install.mjs       run by Databricks at deploy time (npm run build): installs
                     Valkey and UMF's SDK for Linux under .runtime/
   package.json      no dependencies; build = install.mjs, start = the server
   app.yaml          the command and settings (deploy/databricks/app.yaml)

   Every file stays under Databricks Apps' 10 MB limit, or the build fails.

   Settings: STUDIO_DATABRICKS_APP_URL (the app's address), STUDIO_BUILDER_GROUPS
   (default "*"), STUDIO_DATABRICKS_MODEL (default databricks-claude-opus-5-5).

   STUDIO_RECORDS_HOST=batten-databricks also builds the studio's records host into
   the app, run beside the server by start.mjs, with its own settings
   (scripts/databricks-app.mjs). Unset, nothing of it is built. */

import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDesignCheck, designCheckDependencies } from "./design-check-bundle.mjs";
import { appYaml, buildRecords, packageJson, recordsHostMode, recordsSettings } from "./databricks-app.mjs";

const studio = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(studio, "..", "..");
const out = join(studio, ".deploy", "databricks");
const bin = (name) => join(repo, "node_modules", ".bin", name);
const MAX_FILE = 10 * 1024 * 1024;

const appUrl = process.env.STUDIO_DATABRICKS_APP_URL;
if (!appUrl) throw new Error("Set STUDIO_DATABRICKS_APP_URL to the app's address (databricks apps get <name> shows it)");
const builderGroups = process.env.STUDIO_BUILDER_GROUPS ?? "*";
const model = process.env.STUDIO_DATABRICKS_MODEL ?? "databricks-claude-opus-5-5";
const umfPin = JSON.parse(readFileSync(join(studio, "deploy", "umf.json"), "utf8"));
// Read before anything is built, so a missing setting stops the build at once.
const withRecords = recordsHostMode() ? recordsSettings() : null;

const t0 = Date.now();
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

console.log("web: vite build");
execFileSync(bin("vite"), ["build", "--outDir", join(out, "web"), "--emptyOutDir"], { cwd: studio, stdio: "inherit" });

console.log("server: esbuild");
execFileSync(
  bin("esbuild"),
  [
    "server/main.ts",
    "server/umf-worker.mjs",
    "--bundle",
    "--platform=node",
    "--target=node22",
    "--format=esm",
    "--splitting",
    "--outdir=" + join(out, "server"),
    "--out-extension:.js=.mjs",
    // Chunks beside the entry points: umf.ts (in a chunk) starts ./umf-worker.mjs relative to itself.
    "--chunk-names=[name]-[hash]",
    // Not in a deployed studio: the embedded database (Lakebase is used), the browser for brand capture, pg's optional native driver.
    "--external:@electric-sql/pglite",
    "--external:playwright",
    "--external:playwright-core",
    "--external:pg-native",
    // Native: installed by npm in the app, for its platform (pictures attached in conversations).
    "--external:sharp",
    // CommonJS dependencies call require() and read __dirname; give the ESM bundle both.
    // globalThis.URL: a bundled module may declare its own URL (read-excel-file does), which would shadow the global in a chunk.
    "--banner:js=import { createRequire as __studioRequire } from 'node:module'; import { fileURLToPath as __studioPath } from 'node:url'; const require = __studioRequire(import.meta.url); const __filename = __studioPath(import.meta.url); const __dirname = __studioPath(new globalThis.URL('.', import.meta.url));",
    "--log-level=warning",
  ],
  { cwd: studio, stdio: "inherit" },
);

/* ux-builder's engine reads its design systems from its repo's tokens/ and
   brand/ folders, two levels above its own file. In the bundle that file is
   server/main.mjs, so point it at a copy of those folders beside the server. */
{
  const main = join(out, "server", "main.mjs");
  const code = readFileSync(main, "utf8");
  const from = 'new URL("../..", import.meta.url)';
  const hits = code.split(from).length - 1;
  if (hits !== 1 || !code.includes("${ROOT2}tokens") && !/\$\{ROOT\d*\}tokens/.test(code)) throw new Error(`build: expected ux-builder's engine root once in server/main.mjs, found ${hits}; update this step`);
  writeFileSync(main, code.replace(from, 'new URL("../ux-builder/", import.meta.url)'));
  for (const dir of ["tokens", "brand"]) cpSync(join(studio, "..", "..", "vendor", "ux-builder", dir), join(out, "ux-builder", dir), { recursive: true });
}

cpSync(join(studio, "deploy", "databricks", "install.mjs"), join(out, "install.mjs"));
writeFileSync(join(out, "install.mjs"), readFileSync(join(out, "install.mjs"), "utf8").replace("__UMF_VERSION__", umfPin.version).replace("__UMF_PACKAGE__", umfPin.package));
console.log("design check: the page and the audit");
buildDesignCheck(out);
const records = withRecords ? await buildRecords(out, withRecords) : null;
writeFileSync(
  join(out, "app.yaml"),
  appYaml(readFileSync(join(studio, "deploy", "databricks", "app.yaml"), "utf8"), { appUrl, builderGroups, model, secretScope: process.env.STUDIO_SECRET_SCOPE ?? "uxstudio-apps", records }),
);
// The browser for website brand capture is installed by npm in the app (not bundled: far over the 10 MB file limit), at exact versions.
const CHROMIUM_PACKAGE = "158.0.0";
const versionOf = (pkg) => JSON.parse(readFileSync(join(studio, "..", "..", "node_modules", pkg, "package.json"), "utf8")).version;
const playwrightVersion = versionOf("playwright-core");
// sharp makes the model's rendition of an attached picture; npm installs its native build for the app's platform.
const sharpVersion = versionOf("sharp");
writeFileSync(join(out, "package.json"), packageJson({ playwrightVersion, chromiumVersion: CHROMIUM_PACKAGE, sharpVersion, designCheck: designCheckDependencies(), records: !!records }));

/* Databricks Apps refuses a file over 10 MB. */
const files = [];
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else files.push({ p, size: statSync(p).size }); } };
walk(out);
const big = files.filter((f) => f.size > MAX_FILE);
if (big.length) throw new Error(`Over Databricks Apps' 10 MB limit: ${big.map((f) => `${relative(out, f.p)} (${(f.size / 1048576).toFixed(1)} MB)`).join(", ")}`);
const total = files.reduce((n, f) => n + f.size, 0);
const largest = files.sort((a, b) => b.size - a.size).slice(0, 3).map((f) => `${relative(out, f.p)} ${(f.size / 1048576).toFixed(1)} MB`).join(", ");
console.log(`Built ${files.length} files (${(total / 1048576).toFixed(1)} MB; largest: ${largest}) in ${Math.round((Date.now() - t0) / 1000)} s: ${out}`);
if (!existsSync(join(out, "server", "main.mjs"))) throw new Error("server/main.mjs was not built");
