#!/usr/bin/env node
/* Runs inside the Databricks App at deploy time (Databricks runs `npm run
   build` after `npm install`). Installs, under ./.runtime, the two native
   parts the bundled studio needs and that are not on npm for this platform:

   - Valkey (a Redis-compatible server, BSD-licensed) for OUI's realtime
     server: the release build for Ubuntu 22.04 (the Apps runtime), checked
     against the SHA-256 pinned here;
   - UMF's SDK (@umf/core), a platform-specific GitHub release asset, checked
     against the release's SHA256SUMS, then installed with its dependencies.

   Both are skipped when already installed at the same version. */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".runtime");
const ARCH = { x64: "x86_64", arm64: "arm64" }[arch()];
if (platform() !== "linux" || !ARCH) throw new Error(`install.mjs is for the Databricks Apps runtime (Linux); this is ${platform()}/${arch()}`);

const VALKEY = "8.1.4";
const VALKEY_SHA256 = {
  x86_64: "d536d948483e3742780da9bb0cdc8f192ccd84dffc42505d29ccc412d4a55fac",
  arm64: "4a70e88c5781532309141ad02e3026c004c33f61d24c4ac489891318cf6e460a",
};
const UMF = process.env.UMF_VERSION ?? "__UMF_VERSION__";

async function get(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`Download failed: ${url} (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const installed = (dir, want) => existsSync(join(dir, "installed.json")) && JSON.parse(readFileSync(join(dir, "installed.json"), "utf8")).asset === want;

async function valkey() {
  const dir = join(root, "valkey");
  const asset = `valkey-${VALKEY}-jammy-${ARCH}.tar.gz`;
  if (installed(dir, asset)) return console.log(`Valkey ${VALKEY} already installed`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  console.log(`Downloading ${asset}`);
  const tgz = await get(`https://download.valkey.io/releases/${asset}`);
  if (sha256(tgz) !== VALKEY_SHA256[ARCH]) throw new Error(`Checksum mismatch for ${asset}: expected ${VALKEY_SHA256[ARCH]}, got ${sha256(tgz)}`);
  writeFileSync(join(dir, asset), tgz);
  execFileSync("tar", ["xzf", asset, "--strip-components=1"], { cwd: dir, stdio: "inherit" });
  rmSync(join(dir, asset));
  execFileSync(join(dir, "bin", "valkey-server"), ["--version"], { stdio: "inherit" });
  writeFileSync(join(dir, "installed.json"), JSON.stringify({ version: VALKEY, asset }, null, 2));
}

async function umf() {
  const dir = join(root, "umf");
  const umfArch = { x86_64: "x86_64", arm64: "aarch64" }[ARCH];
  const asset = `umf-sdk-${UMF}-linux-${umfArch}.tgz`;
  if (installed(dir, asset)) return console.log(`UMF SDK ${UMF} already installed`);
  const base = `https://github.com/DocumentDrivenDX/umf/releases/download/umf-v${UMF}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  console.log(`Downloading ${asset}`);
  const [tgz, sums] = await Promise.all([get(`${base}/${asset}`), get(`${base}/SHA256SUMS`)]);
  const expected = sums.toString("utf8").split("\n").map((l) => l.trim().split(/\s+/)).find(([, name]) => name?.replace(/^\*/, "") === asset)?.[0];
  if (!expected) throw new Error(`${asset} is not in UMF ${UMF}'s SHA256SUMS: UMF publishes no SDK for linux/${umfArch}`);
  if (sha256(tgz) !== expected) throw new Error(`Checksum mismatch for ${asset}: expected ${expected}, got ${sha256(tgz)}`);
  writeFileSync(join(dir, asset), tgz);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "studio-umf-sdk", private: true, type: "module" }, null, 2));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--no-save", "--omit=dev", `./${asset}`], { cwd: dir, stdio: "inherit" });
  rmSync(join(dir, asset));
  writeFileSync(join(dir, "installed.json"), JSON.stringify({ version: UMF, asset, sha256: expected }, null, 2));
}

const t0 = Date.now();
await valkey();
await umf();
console.log(`Runtime installed in ${Math.round((Date.now() - t0) / 1000)} s`);
