/* Bundle an app's page (packages/app-runtime) for a Batten bundle, with only what
   the app uses. Batten takes one app.js and at most 4 MiB in all, so what the page
   would load later in a browser (a dynamic import) is inside app.js here, whether
   or not the app ever needs it. So:

   - the Synaptiq icon library (every syn-NN-MMM icon, about 0.9 MB) keeps only the
     icons the app names. The shared names (search, close, …) are not in it;
   - the diagram engine (about 1.7 MB) is left out of an app with no graph region;
   - React and the rest are their production builds.

   Runs under bun, whose plugins its command line can't take:
     bun scripts/web-bundle.mjs <entry> <outdir> <app.umf.json> */
import { readFileSync } from "node:fs";

/* The diagram engine's only use in an app is a graph region (GraphRegion.tsx). */
const hasGraph = (doc) => (doc.extensions?.["umf.ux"]?.screens ?? []).some((s) => (s.regions ?? []).some((r) => r.kind === "graph"));

export function onlyWhatItUses(doc) {
  const named = new Set(JSON.stringify(doc).match(/\bsyn-\d{2}-\d{3}\b/g) ?? []);
  return {
    name: "only-what-the-app-uses",
    setup(build) {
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

if (import.meta.main) {
  const [entry, outdir, app] = process.argv.slice(2);
  const built = await Bun.build({
    entrypoints: [entry], outdir, target: "browser", format: "esm", minify: true,
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [onlyWhatItUses(JSON.parse(readFileSync(app, "utf8")))],
  });
  if (!built.success) { console.error(built.logs.join("\n")); process.exit(1); }
}
