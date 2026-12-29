#!/usr/bin/env node
/* Runs inside the Databricks App at deploy time (Databricks runs `npm run
   build` after `npm install`). Installs, under ./.runtime, the two native
   parts the bundled studio needs and that are not on npm for this platform:

   - Valkey (a Redis-compatible server, BSD-licensed) for OUI's realtime
     server: the release build for Ubuntu 22.04 (the Apps runtime), checked
     against the SHA-256 pinned here;
   - UMF's SDK (@umf/core): UMF's npm package (@documentdrivendx/umf-core,
     with its Linux addon) at the version deploy/umf.json pins, installed by
     npm with its dependencies under the name the server imports.

   Both are skipped when already installed at the same version. It also links the design
   check's packages (design-check/packages) into node_modules, for the server to find. */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
const UMF_PACKAGE = "__UMF_PACKAGE__";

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
  const asset = `${UMF_PACKAGE}@${UMF}`;
  if (installed(dir, asset)) return console.log(`UMF SDK ${UMF} already installed`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  console.log(`Installing ${asset} as @umf/core`);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "studio-umf-sdk", private: true, type: "module" }, null, 2));
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--no-save", "--omit=dev", `@umf/core@npm:${asset}`], { cwd: dir, stdio: "inherit" });
  if (!existsSync(join(dir, "node_modules", "@umf", "core", "dist", `umf_core_node-linux-${arch()}.node`))) throw new Error(`${asset} has no addon for linux/${arch()}`);
  writeFileSync(join(dir, "installed.json"), JSON.stringify({ version: UMF, asset }, null, 2));
}

/* A self-contained Chromium (the @sparticuz/chromium npm package, installed
   by npm from the bundle's package.json at an exact version), unpacked with
   its own libraries, SwiftShader and fonts, for reading websites (brand
   capture): Databricks Apps has no system browser. */
async function chromiumKit() {
  const { brotliDecompressSync } = await import("node:zlib");
  const pkgDir = join(dirname(root), "node_modules", "@sparticuz", "chromium");
  if (!existsSync(join(pkgDir, "package.json"))) return console.log("No bundled Chromium package: website brand capture stays off");
  const version = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")).version;
  const dir = join(root, "chromium");
  if (installed(dir, `chromium-${version}`)) return console.log(`Chromium ${version} already unpacked`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const bin = join(pkgDir, "bin");
  writeFileSync(join(dir, "chromium"), brotliDecompressSync(readFileSync(join(bin, "chromium.br"))), { mode: 0o755 });
  for (const [archive, into] of [["al2023", dir], ["swiftshader", join(dir, "swiftshader")], ["fonts", join(dir, "fonts")]]) {
    mkdirSync(into, { recursive: true });
    writeFileSync(join(dir, `${archive}.tar`), brotliDecompressSync(readFileSync(join(bin, `${archive}.tar.br`))));
    execFileSync("tar", ["xf", join(dir, `${archive}.tar`), "-C", into]);
    rmSync(join(dir, `${archive}.tar`));
  }
  // The package's fontconfig file names Lambda's folders; point it at these fonts.
  writeFileSync(join(dir, "fonts", "fonts.conf"), `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${join(dir, "fonts", "fonts")}</dir><dir>/usr/share/fonts</dir><cachedir>${join(dir, "fonts-cache")}</cachedir></fontconfig>\n`);
  execFileSync(join(dir, "chromium"), ["--version"], { stdio: "inherit", env: { ...process.env, LD_LIBRARY_PATH: [join(dir, "lib"), join(dir, "swiftshader")].join(":") } });
  writeFileSync(join(dir, "installed.json"), JSON.stringify({ version, asset: `chromium-${version}` }, null, 2));
}

/* The design check's own packages, which aren't on npm at these versions. */
function linkDesignCheck(app) {
  const from = join(app, "design-check", "packages");
  if (!existsSync(from)) return console.log("No design check in this bundle: it stays off");
  const into = join(app, "node_modules", "@ux-builder");
  mkdirSync(into, { recursive: true });
  for (const name of readdirSync(from)) {
    rmSync(join(into, name), { recursive: true, force: true });
    symlinkSync(join(from, name), join(into, name), "dir");
  }
  console.log("Design check linked");
}

const t0 = Date.now();
linkDesignCheck(dirname(root));
await valkey();
await umf();
await chromiumKit();
console.log(`Runtime installed in ${Math.round((Date.now() - t0) / 1000)} s`);
