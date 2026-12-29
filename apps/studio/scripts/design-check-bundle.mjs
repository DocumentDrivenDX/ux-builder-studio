/* The design check for a deployed studio, which has no checkout and no bun: the folder
   design-check/ in the bundle.

     page.js      the page an app is opened on, built ahead for any app (all icons, the
                  diagram engine), so nothing is bundled while the studio runs
     packages/    the audit and what it reads, each as published: the code, the rules'
                  catalogue, and the stylesheets the page links to

   install.mjs links the packages into the app's node_modules, where the npm packages
   they use (NPM) are installed too. */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundlePage } from "@ux-builder/app-runtime/bundle-page";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const published = (name) => JSON.parse(readFileSync(join(repo, "node_modules", "@ux-builder", name, "package.json"), "utf8")).files;
const PACKAGES = {
  "app-audit": ["src"],
  "app-definition": ["src", "vocabularies"],
  "app-runtime": ["scripts", "src/runtime.css"],
  audit: published("audit").filter((f) => /\.m?js$|^(assess|schema)$/.test(f)),
  tokens: ["dist/themes.css", "dist/fonts.css", "dist/fonts", "dist/manifest.json"],
  ui: ["blueprint", "catalogue.json", "dist/ui.css", "dist/patterns.css"],
};
/* npm packages the audit loads, installed in the app at the versions used here. */
const NPM = ["playwright", "axe-core", "yaml", "ajv"];

export const designCheckDependencies = () => Object.fromEntries(NPM.map((name) =>
  [name, JSON.parse(readFileSync(join(repo, "node_modules", name, "package.json"), "utf8")).version]));

export function buildDesignCheck(out) {
  const dir = join(out, "design-check");
  for (const [name, parts] of Object.entries(PACKAGES)) {
    const from = join(repo, "node_modules", "@ux-builder", name);
    const to = join(dir, "packages", name);
    for (const part of ["package.json", ...parts]) {
      mkdirSync(dirname(join(to, part)), { recursive: true });
      cpSync(join(from, part), join(to, part), { recursive: true, dereference: true });
    }
  }
  const work = mkdtempSync(join(tmpdir(), "design-check-page-"));
  try {
    bundlePage("standalone/page.tsx", work, null);
    cpSync(join(work, "page.js"), join(dir, "page.js"));
  } finally { rmSync(work, { recursive: true, force: true }); }
}
