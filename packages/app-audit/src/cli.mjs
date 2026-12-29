#!/usr/bin/env node
/* app-audit <app.umf.json> [--json] [--out <folder>] [--serve]
     --json    the report as JSON (what the studio reads)
     --out     also write the audit's screenshots there
     --serve   only serve the app's page, and print its address
   Exits 1 when it finds an error, 2 when it can't run. */
import { readFileSync } from "node:fs";
import { auditApp, serveApp } from "./index.mjs";

const args = process.argv.slice(2);
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
if (!file) { console.error("usage: app-audit <app.umf.json> [--json] [--out <folder>] [--serve]"); process.exit(2); }
try {
  const definition = JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8"));
  if (args.includes("--serve")) console.log((await serveApp(definition)).url);
  else {
    const r = await auditApp(definition, { out });
    if (args.includes("--json")) process.stdout.write(JSON.stringify(r));
    else {
      for (const f of r.findings) console.log(`${f.severity.toUpperCase()} ${f.rule}: ${f.message}\n  on ${f.screens.join(", ")}${f.seen.length ? ` (${f.seen.join(", ")})` : ""}${f.fix ? `\n  ${f.fix}` : ""}`);
      for (const n of r.notOpened) console.log(`NOT OPENED ${n.screen}: ${n.why}`);
      console.log(`${r.screens.length} screens in ${Math.round(r.ms / 1000)} s: ${r.errors} errors, ${r.warnings} warnings`);
    }
    process.exitCode = r.errors ? 1 : 0;
  }
} catch (e) { console.error(`app-audit: ${e.message}`); process.exitCode = 2; }
