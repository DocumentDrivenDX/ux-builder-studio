/* The design check as a deployed studio has it (scripts/design-check-bundle.mjs): its own
   copy of the packages, the page built ahead, and no bun, run the way the server runs it. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { buildDesignCheck, designCheckDependencies } from "../scripts/design-check-bundle.mjs";

const root = resolve(import.meta.dirname, "..", "..", "..");

test("the deployed design check opens and audits an app with nothing but its bundle", () => {
  const app = mkdtempSync(join(tmpdir(), "design-check-app-"));
  try {
    buildDesignCheck(app);
    const modules = join(app, "node_modules");
    mkdirSync(join(modules, "@ux-builder"), { recursive: true });
    // What install.mjs links, and what npm installs beside it.
    for (const name of readdirSync(join(app, "design-check", "packages"))) symlinkSync(join(app, "design-check", "packages", name), join(modules, "@ux-builder", name));
    for (const name of Object.keys(designCheckDependencies())) symlinkSync(join(root, "node_modules", name), join(modules, name));
    const doc = JSON.parse(readFileSync(join(root, "examples/apps/timesheets.umf.json"), "utf8"));
    const env = Object.fromEntries(["HOME", "TMPDIR", "PLAYWRIGHT_BROWSERS_PATH"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
    // The browser is told how to start, as on Databricks: here, only that it has no sandbox.
    const out = execFileSync(process.execPath, [join(modules, "@ux-builder/app-audit/src/cli.mjs"), "-", "--json"], {
      input: JSON.stringify(doc), encoding: "utf8", maxBuffer: 1 << 26,
      env: { ...env, PATH: "/usr/bin:/bin", APP_AUDIT_PAGE: join(app, "design-check", "page.js"), APP_AUDIT_BROWSER: JSON.stringify({ chromiumSandbox: false, args: ["--disable-gpu"], env: { FONTCONFIG_PATH: "" } }) },
    });
    const report = JSON.parse(out);
    assert.equal(report.errors, 0, JSON.stringify(report.findings.filter((f: any) => f.severity === "error"), null, 1));
    assert.ok(report.screens.length >= 14);
  } finally { rmSync(app, { recursive: true, force: true }); }
});
