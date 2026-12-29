/* Package a studio app as a Batten bundle (vendor/batten examples/time-tracker
   README, "Package the entire Studio app"; bundle format CONTRACT-015,
   batten.bundle/2): the app's exact UMF bytes, the umf.app.local-postgres/2
   preparation (prepareLocalApp), the app engine bundled as Batten's worker, and
   the studio's renderer.

   Used by scripts/batten-local.mjs (Batten's local host) and by the studio's
   Databricks build when its records host runs there
   (apps/studio/scripts/databricks-records.mjs). Needs bun. */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { exportBytes } from "../packages/app-definition/src/index.mjs";
import { prepareLocalApp } from "../packages/app-definition/src/local-postgres-program.mjs";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/* `bun build` from the repository root, quietly but for errors. */
export const bunBuild = (args) => execFileSync("bun", ["build", ...args], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] });

/* The app's page, with only what the app uses (web-bundle.mjs): writes <entry>.js and .css into `outdir`. */
export function bundlePage(entry, outdir, doc) {
  const work = mkdtempSync(join(tmpdir(), "batten-page-"));
  try {
    const app = join(work, "app.json");
    writeFileSync(app, JSON.stringify(doc));
    execFileSync("bun", ["scripts/web-bundle.mjs", entry, outdir, app], { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, NODE_ENV: "production" } });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/* Batten's limit on a bundle, for the archive and for what's in it. */
export const BUNDLE_LIMIT = 4 * 1024 * 1024;

/* Write the bundle for `doc` to `at` (a .bab zip path, or a function from the manifest's
   digest to one). Returns the path, its manifest digest and the preparation. Throws, with
   prepareLocalApp's reason, when Batten can't run the app. */
/* `capabilities`: the release's capability settings (capabilities.json), when it has
   any: for example the companions its host may serve (Batten SD-023).
   `studioRecords`: the studio's own records, whose deployed store is tied to the worker
   and tables it was made with (local-postgres-app-worker.mjs). */
export function packBundle(doc, at, { capabilities = null, studioRecords = false } = {}) {
  const source = exportBytes(doc);
  const prepared = prepareLocalApp(source, { deferred: !studioRecords });
  const work = mkdtempSync(join(tmpdir(), "batten-bundle-"));
  try {
    mkdirSync(join(work, "web"));
    bunBuild([`packages/app-definition/src/local-postgres-${studioRecords ? "" : "app-"}worker.mjs`, "--target=node", "--format=esm", "--outfile", join(work, "worker.mjs")]);
    bundlePage("packages/app-runtime/src/local-postgres.tsx", join(work, "web"), doc);
    const members = {
      "prepared.json": Buffer.from(JSON.stringify(prepared)),
      "worker.mjs": readFileSync(join(work, "worker.mjs")),
      "app.js": readFileSync(join(work, "web/local-postgres.js")),
      "app.css": readFileSync(join(work, "web/local-postgres.css")),
      ...(capabilities ? { "capabilities.json": Buffer.from(JSON.stringify(capabilities)) } : {}),
    };
    const manifest = Buffer.from(JSON.stringify({
      format: "batten.bundle/2",
      application: { id: doc.id, sha256: sha256(source), path: "application.umf.json" },
      prepared: Object.fromEntries(Object.entries(members).map(([k, v]) => [k, sha256(v)])),
    }));
    const files = join(work, "bundle");
    mkdirSync(files);
    writeFileSync(join(files, "manifest.json"), manifest);
    writeFileSync(join(files, "application.umf.json"), source);
    for (const [k, v] of Object.entries(members)) writeFileSync(join(files, k), v);
    // Said here, with the sizes: Batten's own refusal comes when the host starts and names neither.
    const sizes = [["application.umf.json", source.length], ...Object.entries(members).map(([k, v]) => [k, v.length])];
    const total = manifest.length + sizes.reduce((n, [, v]) => n + v, 0);
    if (total > BUNDLE_LIMIT) throw new Error(`${doc.id}'s bundle is ${total} bytes, over Batten's ${BUNDLE_LIMIT}: ${sizes.sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    const digest = sha256(manifest);
    const bab = typeof at === "function" ? at(digest) : at;
    mkdirSync(dirname(bab), { recursive: true });
    rmSync(bab, { force: true });
    execFileSync("zip", ["-q", "-X", "-j", bab, ...["manifest.json", "application.umf.json", ...Object.keys(members)].map((n) => join(files, n))]);
    return { bab, digest, prepared, bytes: total };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
