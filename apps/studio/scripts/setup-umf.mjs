#!/usr/bin/env node
/* Install UMF's SDK (@umf/core) for the studio server. UMF publishes it on npm
   as @documentdrivendx/umf-core, with its native addon for macOS and Linux in
   the one package; deploy/umf.json pins the version. This installs it into
   apps/studio/.umf (gitignored) under the name the server imports, @umf/core,
   with its own dependencies (npm checks the package against the registry's
   integrity). Run once, and again when deploy/umf.json changes:
   `npm run setup --workspace @ux-builder/studio`. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pin = JSON.parse(readFileSync(join(here, "..", "deploy", "umf.json"), "utf8"));
const UMF_VERSION = process.env.UMF_VERSION ?? pin.version;
const spec = `${pin.package}@${UMF_VERSION}`;
const dir = join(here, "..", ".umf");

const marker = join(dir, "installed.json");
if (existsSync(marker) && JSON.parse(readFileSync(marker, "utf8")).asset === spec) {
  console.log(`UMF SDK ${UMF_VERSION} is already installed in ${dir}`);
  process.exit(0);
}

mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "studio-umf-sdk", private: true, type: "module" }, null, 2));
console.log(`Installing ${spec} as @umf/core…`);
execFileSync("npm", ["install", "--no-audit", "--no-fund", "--no-save", `@umf/core@npm:${spec}`], { cwd: dir, stdio: "inherit" });
writeFileSync(marker, JSON.stringify({ version: UMF_VERSION, asset: spec }, null, 2));
console.log(`UMF SDK ${UMF_VERSION} installed in ${dir}`);
