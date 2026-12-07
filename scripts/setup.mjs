#!/usr/bin/env node
/* Everything the studio needs before its first run, after `npm ci`:

   1. ux-builder (vendor/ux-builder, a submodule pinned to a commit) gets the
      studio's changes that are not upstream yet: each file in patches/ is
      applied once, in order (patches already applied are skipped).
   2. ux-builder's tokens and widgets are built (the studio uses their dist/).
   3. UMF's SDK is fetched from its GitHub release (checksum-verified).
   4. Playwright's Chromium is installed: the studio reads a website's brand
      with it, and the user test drives the studio with it.

   Safe to run again: it only does what is missing, except the builds, which
   are quick. */

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vendor = join(root, "vendor", "ux-builder");
const run = (cmd, args, cwd = root) => execFileSync(cmd, args, { cwd, stdio: "inherit" });
const quiet = (cmd, args, cwd) => {
  try { execFileSync(cmd, args, { cwd, stdio: "ignore" }); return true; } catch { return false; }
};

if (!existsSync(join(vendor, "package.json"))) {
  console.log("Fetching ux-builder (submodule)…");
  run("git", ["submodule", "update", "--init", "--recursive"]);
}

/* The patches stack (a later one may change lines an earlier one changed), so
   whether one is applied can't be asked of it alone. Instead: work out, in a
   scratch index, what the patched files are after each prefix of the patches
   (none, the first, the first two, …), find the prefix the checkout matches,
   and apply the rest. A checkout matching no prefix has local changes to
   those files: say which, and change nothing. */
const patches = join(root, "patches");
const files = readdirSync(patches).filter((f) => f.endsWith(".patch")).sort().map((f) => ({ name: f, path: join(patches, f) }));
const out = (args, env) => execFileSync("git", args, { cwd: vendor, env, encoding: "utf8" }).trim();
const scratch = mkdtempSync(join(tmpdir(), "uxbs-setup-"));
try {
  const env = { ...process.env, GIT_INDEX_FILE: join(scratch, "index") };
  out(["read-tree", "HEAD"], env);
  const touched = new Set();
  const trees = [out(["write-tree"], env)];
  for (const p of files) {
    for (const line of out(["apply", "--numstat", p.path]).split("\n").filter(Boolean)) touched.add(line.split("\t")[2]);
    try { out(["apply", "--cached", p.path], env); }
    catch { throw new Error(`ux-builder: ${p.name} does not apply on top of the patches before it at vendor/ux-builder's pinned commit. Update or remove the patch.`); }
    trees.push(out(["write-tree"], env));
  }
  const paths = [...touched];
  const blobsOf = (tree) => {
    const listed = new Map(out(["ls-tree", "-r", tree, "--", ...paths]).split("\n").filter(Boolean).map((l) => { const [meta, path] = l.split("\t"); return [path, meta.split(" ")[2]]; }));
    return paths.map((p) => listed.get(p) ?? null);
  };
  const current = paths.map((p) => existsSync(join(vendor, p)) ? out(["hash-object", "--", p]) : null);
  const same = (a, b) => a.every((x, i) => x === b[i]);
  let applied = -1;
  for (let k = trees.length - 1; k >= 0; k--) if (same(blobsOf(trees[k]), current)) { applied = k; break; }
  if (applied < 0) {
    const expected = blobsOf(trees.at(-1)), pinned = blobsOf(trees[0]);
    const changed = paths.filter((_, i) => current[i] !== expected[i] && current[i] !== pinned[i]);
    throw new Error(`ux-builder: these files have changes that aren't the studio's patches, so setup won't touch them:\n  ${changed.join("\n  ")}\nTo start them over: git -C vendor/ux-builder checkout -- <file> (or delete an untracked one), then npm run setup again.`);
  }
  files.slice(0, applied).forEach((p) => console.log(`ux-builder: ${p.name} already applied`));
  for (const p of files.slice(applied)) {
    run("git", ["apply", p.path], vendor);
    console.log(`ux-builder: applied ${p.name}`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log("Building ux-builder's tokens and widgets…");
run("npm", ["run", "build", "--workspace", "@ux-builder/tokens"]);
run("npm", ["run", "build", "--workspace", "@ux-builder/ui"]);

run("npm", ["run", "setup", "--workspace", "@ux-builder/studio"]);

// The browser the studio reads websites with (brand from a URL) and its user test drives.
console.log("Installing the studio's browser (Chromium, for brand capture)…");
run("npx", ["playwright", "install", "chromium"]);
console.log("Ready: npm run dev");
