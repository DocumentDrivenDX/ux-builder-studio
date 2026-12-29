/* The app's own page (app-runtime/standalone), served on this machine only, until
   close(). It is built for this definition, which needs bun; or, where there is none (a
   deployed studio), APP_AUDIT_PAGE names the page built ahead for any app: page.js. */
import { copyFileSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { bundlePage } from "@ux-builder/app-runtime/bundle-page";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png" };
/* The stylesheets, in the order an app loads them, each from its package's own folder (fonts.css names its fonts beside it). */
const at = createRequire(import.meta.url).resolve;
const FOLDERS = { tokens: dirname(at("@ux-builder/tokens/themes.css")), ui: dirname(at("@ux-builder/ui/ui.css")), runtime: dirname(at("@ux-builder/app-runtime/runtime.css")) };
const SHEETS = ["tokens/themes.css", "tokens/fonts.css", "ui/ui.css", "ui/patterns.css", "runtime/runtime.css"];
const html = (title) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c])}</title>
<link rel="icon" href="data:,">${SHEETS.map((s) => `<link rel="stylesheet" href="${s}">`).join("")}</head>
<body style="margin:0"><div id="app"></div><script type="module" src="page.js"></script></body></html>`;

export async function serveApp(definition) {
  const dir = mkdtempSync(join(tmpdir(), "app-page-"));
  const drop = () => rmSync(dir, { recursive: true, force: true });
  try {
    const ahead = process.env.APP_AUDIT_PAGE;
    if (ahead) copyFileSync(resolve(ahead), join(dir, "page.js"));
    else bundlePage("standalone/page.tsx", dir, definition);
    writeFileSync(join(dir, "definition.json"), JSON.stringify(definition));
    writeFileSync(join(dir, "index.html"), html(definition.extensions?.["umf.app"]?.name ?? definition.name ?? definition.id ?? "App"));
    const server = createServer((req, res) => {
      try {
        const asked = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/\/$/, "/index.html");
        const [, folder, rest] = /^\/(tokens|ui|runtime)\/(.+)$/.exec(asked) ?? [];
        const from = folder ? FOLDERS[folder] : dir;
        const path = normalize(join(from, rest ?? asked));
        if (!path.startsWith(from + sep)) throw new Error("outside");
        const body = readFileSync(path);
        res.setHeader("content-type", TYPES[extname(path)] ?? "application/octet-stream");
        res.end(body);
      } catch { res.statusCode = 404; res.end(); }
    });
    await new Promise((ok, no) => { server.once("error", no); server.listen(0, "127.0.0.1", ok); });
    return { url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => { drop(); r(); }); }) };
  } catch (e) { drop(); throw e; }
}
