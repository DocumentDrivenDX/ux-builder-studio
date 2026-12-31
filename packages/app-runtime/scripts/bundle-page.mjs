/* Bundle a page that runs an app (src/local-postgres.tsx, src/hosted-postgres.tsx,
   standalone/page.tsx), with only what
   the app uses. Batten takes one app.js and at most 4 MiB in all, so what the page
   would load later in a browser (a dynamic import) is inside app.js here, whether
   or not the app ever needs it. So:

   - the Synaptiq icon library (every syn-NN-MMM icon, about 0.9 MB) keeps only the
     icons the app names. The shared names (search, close, …) are not in it;
   - the diagram engine (about 1.7 MB) is left out of an app with no graph region;
   - the page comes in the app's own theme, in place of the plain one the pages name;
   - React and the rest are their production builds.

   bundlePage() runs this file under bun, whose plugins its command line can't take. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const PACKAGE = join(SELF, "..", "..");

/* The page `entry` (from this package's folder) for the app `doc`, or for any app when it is null: <entry's name>.js and .css in `outdir`. */
export function bundlePage(entry, outdir, doc) {
  const work = mkdtempSync(join(tmpdir(), "app-page-doc-"));
  try {
    const app = join(work, "app.json");
    writeFileSync(app, JSON.stringify(doc));
    execFileSync("bun", [SELF, join(PACKAGE, entry), outdir, app], { cwd: PACKAGE, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, NODE_ENV: "production" } });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/* The diagram engine's only use in an app is a graph region (GraphRegion.tsx). */
const hasGraph = (doc) => (doc.extensions?.["umf.ux"]?.screens ?? []).some((s) => (s.regions ?? []).some((r) => r.kind === "graph"));

function onlyWhatItUses(doc) {
  const theme = doc.extensions?.["umf.ux"]?.look?.theme ?? "plain";
  const named = new Set(JSON.stringify(doc).match(/\bsyn-\d{2}-\d{3}\b/g) ?? []);
  return {
    name: "only-what-the-app-uses",
    setup(build) {
      if (theme !== "plain") build.onResolve({ filter: /^@ux-builder\/tokens\/themes\/plain\.css$/ }, ({ importer }) => ({ path: Bun.resolveSync(`@ux-builder/tokens/themes/${theme}.css`, dirname(importer)) }));
      build.onLoad({ filter: /[\\/]ui[\\/]dist[\\/]shared-[^\\/]+\.js$/ }, ({ path }) => {
        const contents = readFileSync(path, "utf8");
        // The library is one object, an entry for each icon: "syn-60-031": { … }.
        return { loader: "js", contents: contents.replace(/^\t"(syn-\d{2}-\d{3})": \{\n[\s\S]*?^\t\},?\n/gm, (entry, icon) => named.has(icon) ? entry.replace(/\},?\n$/, "},\n") : "") };
      });
      if (!hasGraph(doc)) {
        build.onResolve({ filter: /^@ux-builder\/visuals\/react$/ }, () => ({ path: "no-graph", namespace: "unused" }));
        build.onLoad({ filter: /.*/, namespace: "unused" }, () => ({ loader: "js", contents: "export const Visual = () => null;" }));
      }
    },
  };
}

if (globalThis.Bun && import.meta.main) {
  const [entry, outdir, app] = process.argv.slice(2);
  const doc = JSON.parse(readFileSync(app, "utf8"));
  const built = await Bun.build({
    entrypoints: [entry], outdir, target: "browser", format: "esm", minify: true,
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      // The review page's sample people (src/review-postgres.tsx); no other page names them.
      REVIEW_PEOPLE: JSON.stringify((doc?.extensions?.["umf.app"]?.samples?.identities ?? []).map(({ id, name, roles, key }) => ({ id, name, roles, key }))),
    },
    plugins: doc ? [onlyWhatItUses(doc)] : [],
  });
  if (!built.success) { console.error(built.logs.join("\n")); process.exit(1); }
}
