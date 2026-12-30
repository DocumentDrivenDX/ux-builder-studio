#!/usr/bin/env node
/* Run an app on current Batten's local host with the Python app engine and no Node
   (packages/app-host-python). Node only packs the app here; the host is one Python
   process and PostgreSQL.

     npm run batten:python -- [app.umf.json] [--batten <checkout>] [--port 8830] [--update | --fresh]
     npm run test:batten-python -- --batten <checkout>

   The app is the Timesheets example unless a file is given. --batten (or BATTEN_DIR) is a
   checkout of Batten with SD-050 and no Node worker, prepared with `uv sync --frozen --all-packages`: the
   studio's own vendor/batten is an older one. An app's store is under apps/studio/.batten/python and
   outlives its builds: a changed app is refused until --update moves the store to it and keeps
   its rows, where Batten can. --fresh starts again from the samples. */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { packBundle, ROOT } from "./batten-bundle.mjs";
import { changes } from "../packages/app-host-python/tests/changes.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { batten: { type: "string", default: process.env.BATTEN_DIR }, port: { type: "string", default: "8830" }, fresh: { type: "boolean", default: false }, update: { type: "boolean", default: false }, test: { type: "boolean", default: false } } });
const fail = (message) => { console.error(`batten:python: ${message}`); process.exit(1); };
if (!values.batten) fail("say where Batten's main branch is checked out: --batten <folder>, or BATTEN_DIR");
const batten = resolve(values.batten);
const python = join(batten, ".venv/bin/python");
if (!existsSync(python)) fail(`${batten} has no environment: run \`uv sync --frozen --all-packages\` there`);

const doc = JSON.parse(readFileSync(resolve(positionals[0] ?? join(ROOT, "examples/apps/timesheets.umf.json")), "utf8"));
const dir = join(ROOT, "apps/studio/.batten/python", doc.id.replace(/[^a-z0-9.-]/gi, "_"));
const { bab, bytes } = packBundle(doc, (d) => join(dir, `${d.slice(0, 16)}.zip`), { worker: false });
const path = ["app-engine-python", "app-host-python"].map((p) => join(ROOT, "packages", p, "src"))
  .concat(["batten", "batten-local", "batten-storage"].map((p) => join(batten, "packages", p, "src")));
// The host gets no path to Node, so that it can't come to need one.
const env = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR ?? "/tmp", LANG: process.env.LANG ?? "C.UTF-8", PATH: "/usr/bin:/bin", PYTHONPATH: path.join(delimiter), APP_BUNDLE: bab };
if (values.test) {
  env.APP_CHANGES = join(dir, "changes");
  for (const [name, change] of Object.entries(changes)) packBundle(change(doc), join(env.APP_CHANGES, `${name}.zip`), { worker: false });
  const { status } = spawnSync(python, ["-m", "unittest", "discover", "-s", join(ROOT, "packages/app-host-python/tests")], { stdio: "inherit", env });
  process.exit(status ?? 1);
}
const store = join(dir, "store");
if (values.fresh && existsSync(store)) {
  const aside = `${store}.${Date.now()}`;
  renameSync(store, aside);
  console.log(`The old store is kept at ${aside}`);
}
console.log(`${doc.id} on Batten's local host, with no Node\n  bundle  ${bab} (${Math.round(bytes / 1024)} KB)\n  store   ${store}${existsSync(store) ? "" : " (new)"}\n  open    http://127.0.0.1:${values.port}/`);
const host = spawn(python, ["-m", "app_host", bab, "--data", store, "--port", values.port, ...(values.update ? ["--update"] : [])], { stdio: "inherit", env });
host.on("exit", (code) => process.exit(code ?? 0));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => host.kill(sig));
