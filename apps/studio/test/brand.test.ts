/* Brand from a website: the studio reads two made-up firms' sites (served
   here), finds their brand colours from the CSS, screenshot and logo, offers
   three options that meet ux-builder's colour rules on the design system the
   site's buttons suggest, makes the chosen one the app's own brand kit, exports it
   as DTCG tokens, and keeps it in the library only when asked. A red brand never puts red on
   buttons, links or focus. */
process.env.STUDIO_PG_MEMORY = "1";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { createServer, get, type Server } from "node:http";
import { connect } from "node:net";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hexToOklch } from "@ux-builder/engine/node";

// Inside a dot-folder, as the studio's own .data is.
process.env.STUDIO_DATA_DIR = join(mkdtempSync(join(tmpdir(), "studio-brand-")), ".data");
const { createApi } = await import("../server/api.ts");
const { firmSite } = await import("./public-site.ts");
const { isPublicAddress, LIMITS, startGuard } = await import("../server/brand/guard.ts");
const { browsers } = await import("../server/brand/capture.ts");
const { captureDir, saveCapture } = await import("../server/brand/store.ts");
const { isRed } = await import("../server/brand/checks.ts");

const DENIED = "<html><head><title>Access Denied</title></head><body><h1>Access Denied</h1>You don't have permission to access this server.<p>Reference #18.4f2a1</p></body></html>";
/* A public page that asks for things on this machine, in every way a page can. */
const curious = () => {
  const at = (path: string, host = "127.0.0.1") => `${host}:${INSIDE}/${path}`;
  return `<!doctype html><html><head><title>Curious</title>
    <link rel="manifest" crossorigin href="http://${at("manifest")}"><link rel="stylesheet" href="http://${at("css", "localhost")}"><link rel="preconnect" href="http://${at("preconnect")}">
    <script src="http://${at("script", "inside.example")}"></script></head><body><h1>Curious</h1>
    <img src="http://${at("img")}"><img src="http://${at("img6", "[::ffff:127.0.0.1]")}"><img src="/moved/"><iframe src="http://${at("frame", "0x7f000001")}"></iframe>
    <script>
      fetch("http://${at("fetch")}").catch(() => {});
      navigator.sendBeacon("http://${at("beacon")}");
      try { new WebSocket("ws://${at("ws")}"); } catch {}
      try { new WebTransport("https://${at("transport")}").ready.catch(() => {}); } catch {}
      new Worker(URL.createObjectURL(new Blob(['fetch("http://${at("worker")}").catch(() => {})'])));
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${INSIDE}" }, { urls: "turn:127.0.0.1:${INSIDE}?transport=tcp", username: "a", credential: "b" }] });
      pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o));
    </script></body></html>`;
};
let seenHeaders: Record<string, unknown> = {};
const sites: Server = createServer((req, res) => {
  let site = String(req.url).split("/")[1];
  // A site that refuses every automated browser, and one that refuses only a browser calling itself headless.
  if (site === "blocked" || (site === "no-headless" && /HeadlessChrome/.test(String(req.headers["user-agent"])))) { res.statusCode = 403; res.setHeader("content-type", "text/html"); return res.end(DENIED); }
  if (site === "no-headless") site = "evergreen";
  if (site === "moved") { res.statusCode = 302; res.setHeader("location", `http://127.0.0.1:${INSIDE}/moved`); return res.end(); }
  if (site === "slow") return; // never answers
  if (site === "big") { seenHeaders = req.headers; return res.end(Buffer.alloc(300_000)); }
  if (site === "curious") { res.setHeader("content-type", "text/html"); return res.end(curious()); }
  // A long page: the same site with 3,000 px more below the first screen.
  const tall = site === "tall";
  if (tall) site = "evergreen";
  try {
    res.setHeader("content-type", "text/html");
    const html = readFileSync(join(import.meta.dirname, "..", "fixtures", "sites", site, "index.html"), "utf8");
    res.end(tall ? html.replace("</body>", `<div style="height:3000px;background:#f4f1ea"></div></body>`) : html);
  }
  catch { res.statusCode = 404; res.end(); }
});
await new Promise<void>((r) => sites.listen(0, "127.0.0.1", r));
/* This machine's own service, which no website may reach: it notes every request and packet it gets. */
const reached: string[] = [];
const inside: Server = createServer((req, res) => { reached.push(String(req.url)); res.setHeader("access-control-allow-origin", "*"); res.end("<title>Inside</title>"); });
inside.on("connection", () => reached.push("a connection"));
inside.on("upgrade", (req, socket) => { reached.push(String(req.url)); socket.destroy(); });
await new Promise<void>((r) => inside.listen(0, "127.0.0.1", r));
const INSIDE = (inside.address() as any).port;
const packets = createSocket("udp4").on("message", () => reached.push("udp"));
await new Promise<void>((r) => packets.bind(INSIDE, "127.0.0.1", r));
// The made-up firms' sites are on the public internet, as far as the studio can tell; inside.example is a public name for this machine.
const SITES = firmSite((sites.address() as any).port, { "inside.example": ["127.0.0.1"] });
const api = createApi({ agent: null }).listen(0, "127.0.0.1");
await new Promise((r) => api.once("listening", r));
const API = `http://127.0.0.1:${(api.address() as any).port}`;
after(() => { sites.close(); sites.closeAllConnections(); inside.close(); packets.close(); api.close(); });

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(API + path, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : await res.arrayBuffer() } as { status: number; body: any };
};
const near = (a: string, b: string) => {
  const x = hexToOklch(a), y = hexToOklch(b);
  return Math.abs(x.l - y.l) < 0.03 && Math.abs(x.c - y.c) < 0.03 && Math.min(Math.abs(x.h - y.h), 360 - Math.abs(x.h - y.h)) < 6;
};

let green: any;
test("a green site: its brand colour from buttons, links, theme colour, CSS and logo; pill buttons suggest Material", async () => {
  const r = await call("POST", "/api/brand/captures", { url: `${SITES}/evergreen/` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  green = r.body;
  assert.equal(green.name, "Evergreen Legal");
  const [first] = green.analysis.colours;
  assert.equal(first.hex, "#0b6e4f");
  const sources = first.sources.map((s: any) => s.kind);
  for (const kind of ["buttons", "links", "theme-color", "variable", "logo", "screenshot"]) assert.ok(sources.includes(kind), `seen on ${kind}`);
  assert.ok(green.analysis.colours.some((c: any) => near(c.hex, "#f2a541")), "the second brand colour is found");
  assert.equal(green.analysis.style.designSystem, "material");
  assert.equal(green.designSystem, "material");
  assert.equal(green.analysis.fonts.body, "Roboto");
  const shot = await call("GET", green.screenshot);
  assert.equal(shot.status, 200);
  assert.equal((await fetch(API + green.screenshot)).headers.get("cache-control"), "no-store");
  assert.deepEqual([...new Uint8Array(shot.body).slice(1, 4)], [80, 78, 71], "a PNG screenshot");
  assert.equal(pngHeight(shot.body), green.screenshotHeight, "the screenshot is as tall as the capture says");
});

const pngHeight = (body: ArrayBuffer) => new DataView(body).getUint32(20);
test("a long page is kept as a longer screenshot, at most 2000 px, while its colours come from the first screen", async () => {
  const r = await call("POST", "/api/brand/captures", { url: `${SITES}/tall/` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.screenshotHeight, 2000);
  const shot = await call("GET", r.body.screenshot);
  assert.equal(pngHeight(shot.body), 2000);
  assert.equal(new DataView(shot.body).getUint32(16), 1366);
  assert.equal(r.body.analysis.colours[0].hex, green.analysis.colours[0].hex, "the same brand colour as the short page");
});

test("three distinct options, none breaking a colour rule, each with light and dark tokens", () => {
  assert.equal(green.options.length, 3);
  assert.equal(new Set(green.options.map((o: any) => o.id)).size, 3);
  assert.equal(green.options[0].strategy, "faithful", "the closest to the site comes first");
  for (const o of green.options) {
    assert.deepEqual(o.findings.filter((f: any) => f.severity === "error"), [], o.id);
    for (const ap of ["light", "dark"]) {
      assert.match(o.tokens[ap]["piq-color-structure"], /^#[0-9A-F]{6}$/i, `${o.id} ${ap}`);
      assert.equal(o.tokens[ap]["piq-button-radius"], "999px", "Material's pill buttons");
    }
  }
  assert.ok(green.options.some((o: any) => near(o.swatches.light.structure, "#0b6e4f")), "one option keeps the site's own green on its buttons");
});

test("the options move to another design system without reading the site again", async () => {
  const r = await call("GET", `/api/brand/captures/${green.id}?designSystem=carbon`);
  assert.equal(r.status, 200);
  assert.equal(r.body.designSystem, "carbon");
  for (const o of r.body.options) assert.equal(o.tokens.light["piq-button-radius"], "0");
});

test("each design system's style is measured against the theme rules; an option can be adjusted and stays within them", async () => {
  assert.deepEqual(green.styles.map((x: any) => x.name).sort(), ["carbon", "databricks", "fluent", "material"]);
  for (const st of green.styles) for (const f of st.findings) {
    assert.ok(["theme.focus-ring", "theme.small-text-floor", "theme.weights", "theme.families-limited", "theme.surface-separation", "theme.dark-appearance"].includes(f.rule), `${st.name}: ${f.rule}`);
    assert.ok(f.title && f.message);
  }
  assert.ok(green.adjustable.some((r: any) => r.name === "chromaScale" && r.min === 0.5 && r.max === 1.5));
  const base = green.options[0];
  const r = await call("POST", `/api/brand/captures/${green.id}/adjust`, { optionId: base.id, designSystem: "material", adjust: { chromaScale: 0.6, groundLight: 1 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.id, base.id);
  assert.deepEqual(r.body.adjusted, { chromaScale: 0.6, groundLight: 1 });
  assert.equal(r.body.settings.chromaScale, 0.6);
  assert.notEqual(r.body.swatches.light.structure, base.swatches.light.structure, "a softer brand colour");
  assert.equal(r.body.swatches.light.ground, "#FFFFFF", "a white page");
  assert.deepEqual(r.body.findings.filter((f: any) => f.severity === "error"), []);
  const bad = await call("POST", `/api/brand/captures/${green.id}/adjust`, { optionId: "no-such-option", designSystem: "material", adjust: {} });
  assert.equal(bad.body.code, "ADJUST_FAILED");
  const tooFar = await call("POST", `/api/brand/captures/${green.id}/adjust`, { optionId: "two-colour", designSystem: "material", adjust: { chromaScale: 0.6, groundLight: 1 } });
  if (tooFar.status !== 200) assert.match(tooFar.body.message, /cannot meet the contrast rules \(.+\)/, "a setting the rules cannot meet says why");
});

test("a brand from a logo file: its colours, no screenshot, the default style; an SVG is served so nothing in it runs", async () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#0b6e4f"/><path d="M20 8 L30 28 H10 Z" fill="#f2a541"/></svg>';
  const r = await call("POST", "/api/brand/captures/logo", { filename: "evergreen-logo.svg", data: Buffer.from(svg).toString("base64") });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.source, "logo");
  assert.equal(r.body.screenshot, null);
  assert.equal(r.body.name, "evergreen");
  assert.equal(r.body.analysis.colours[0].hex, "#0b6e4f");
  assert.ok(r.body.analysis.colours.some((c: any) => c.hex === "#f2a541"));
  assert.equal(r.body.designSystem, "databricks");
  assert.equal(r.body.options.length, 3);
  const file = await fetch(API + r.body.logo);
  assert.equal(file.headers.get("content-type")?.split(";")[0], "image/svg+xml");
  assert.match(String(file.headers.get("content-security-policy")), /default-src 'none'/);
  assert.equal((await call("POST", "/api/brand/captures/logo", { filename: "notes.txt", data: Buffer.from("hello").toString("base64") })).body.code, "LOGO_UNSUPPORTED");
});

test("a red site: red stays the brand's, not the buttons', links' or focus's", async () => {
  const r = await call("POST", "/api/brand/captures", { url: `${SITES}/crimson/` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.analysis.colours[0].hex, "#c8102e");
  assert.equal(r.body.analysis.style.designSystem, "fluent");
  assert.ok(r.body.notes.some((n: string) => /red is kept for errors/.test(n)));
  assert.ok(r.body.options.length >= 1);
  for (const o of r.body.options) for (const ap of ["light", "dark"]) {
    for (const role of ["structure", "accent"]) assert.ok(!isRed(o.tokens[ap][`piq-color-${role}`]), `${o.id} ${ap} ${role} is ${o.tokens[ap][`piq-color-${role}`]}`);
  }
});

let kit: any;
let matters: string;
test("the chosen option becomes the app's own brand kit, with its tokens, sources and a DTCG export; not the library's", async () => {
  const created = await call("POST", "/api/apps", { name: "Matters" });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  matters = created.body.definition.id;
  const option = green.options[1];
  const r = await call("POST", `/api/apps/${matters}/brand`, { captureId: green.id, optionId: option.id, designSystem: "material" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  kit = r.body;
  assert.equal(kit.id, "evergreen-legal");
  assert.equal(kit.version, 1);
  assert.deepEqual(kit.scope, { kind: "app", app: matters });
  assert.equal(kit.option.id, option.id);
  assert.deepEqual((await call("GET", "/api/library?kind=brand-kit")).body.items, [], "an app's own brand is not in the library");
  const tokens = await call("GET", `/api/library/${kit.id}/tokens?version=1`);
  assert.deepEqual(tokens.body.light["piq-color-structure"], option.tokens.light["piq-color-structure"]);
  const dtcg = await call("GET", `/api/library/${kit.id}/tokens.json?version=1`);
  assert.equal(dtcg.body.primitive.brand["1"].$type, "color");
  assert.equal(dtcg.body.primitive.brand["1"].$value.hex, "#0b6e4f");
  assert.equal(dtcg.body.light.color.structure.$value.colorSpace, "srgb");
  assert.equal(dtcg.body.light.color.structure.$value.components.length, 3);
  assert.deepEqual(dtcg.body.font.body.$value.slice(0, 1), ["Roboto"]);
  const provenance = dtcg.body.$extensions["studio.provenance"];
  assert.equal(provenance.source.url, `${SITES}/evergreen/`);
  assert.equal(provenance.captureId, green.id);
  assert.equal(provenance.capturedAt, green.capturedAt);
  assert.equal(provenance.title, green.title);
  assert.deepEqual(provenance.option, { id: option.id, strategy: option.strategy, title: option.title });
  assert.equal(provenance.designSystem, "material");
  assert.deepEqual(provenance.settings, option.settings, "the engine settings travel with the tokens");
  // Its sources: the capture behind it, read-only, and what was chosen from it.
  const src = await call("GET", `/api/library/${kit.id}/sources`);
  assert.equal(src.status, 200, JSON.stringify(src.body));
  assert.equal(src.body.missing, null);
  assert.equal(src.body.capture.id, green.id);
  assert.equal(src.body.capture.finalUrl, green.finalUrl);
  assert.equal((await call("GET", src.body.capture.screenshot)).status, 200);
  assert.ok(src.body.capture.logo);
  assert.equal(src.body.capture.colours[0].hex, "#0b6e4f");
  assert.ok(src.body.capture.colours[0].sources.length > 1);
  assert.equal(src.body.capture.style.designSystem, "material");
  assert.deepEqual(src.body.chosen.option.id, option.id);
  assert.deepEqual(src.body.chosen.settings, option.settings);
  assert.equal(src.body.chosen.designSystem, "material");
  // Choosing again is a new version of the same app's kit; the first stays as it was.
  const again = await call("POST", `/api/apps/${matters}/brand`, { captureId: green.id, optionId: green.options[0].id, designSystem: "material", adjust: { chromaScale: 0.6 } });
  assert.equal(again.body.id, kit.id, "an app has one brand kit of its own");
  assert.equal(again.body.version, 2);
  assert.deepEqual(again.body.option.adjusted, { chromaScale: 0.6 }, "an adjusted option is kept as adjusted");
  const adjusted = await call("POST", `/api/brand/captures/${green.id}/adjust`, { optionId: green.options[0].id, designSystem: "material", adjust: { chromaScale: 0.6 } });
  assert.equal((await call("GET", `/api/library/${kit.id}/tokens?version=2`)).body.light["piq-color-structure"], adjusted.body.tokens.light["piq-color-structure"]);
  assert.equal((await call("GET", `/api/library/${kit.id}/tokens?version=1`)).body.light["piq-color-structure"], option.tokens.light["piq-color-structure"], "version 1 is unchanged");
  // Another app's brand of the same name is its own.
  const other = await call("POST", "/api/apps", { name: "Other" });
  const theirs = await call("POST", `/api/apps/${other.body.definition.id}/brand`, { captureId: green.id, optionId: option.id, designSystem: "material" });
  assert.equal(theirs.body.id, "evergreen-legal-2", "a second kit of the same name gets its own id");
  const borrow = await call("POST", `/api/apps/${matters}/operations`, { operations: [{ op: "setLook", args: { brandKit: theirs.body.id } }], summary: "look" });
  assert.equal(borrow.body.code, "BRAND_KIT_DENIED", "an app can't wear another app's own brand");
});

test("the library: an app's brand saved there, worn by other apps at a version, offered newer ones, and kept while worn", async () => {
  const ops = (app: string, args: Record<string, unknown>) => call("POST", `/api/apps/${app}/operations`, { operations: [{ op: "setLook", args }], summary: "look" });
  assert.equal((await ops(matters, { theme: "no-such-theme" })).body.code, "THEME_UNKNOWN");
  assert.equal((await ops(matters, { brandKit: "no-such-kit" })).body.code, "BRAND_KIT_UNKNOWN");
  assert.equal((await ops(matters, { brandKit: kit.id, brandKitVersion: 9 })).body.code, "BRAND_KIT_VERSION_UNKNOWN");
  const worn = await ops(matters, { brandKit: kit.id, brandKitVersion: 2, designSystem: "material" });
  assert.equal(worn.status, 200, JSON.stringify(worn.body));
  assert.equal(worn.body.definition.extensions["umf.ux"].look.brandKitVersion, 2);

  const saved = await call("POST", "/api/library", { name: "Evergreen", scope: { kind: "personal" }, from: { asset: kit.id, version: 1 }, madeIn: { app: matters, name: "Matters" } });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const lib = saved.body;
  assert.equal(lib.kind, "brand-kit");
  assert.equal(lib.latestVersion, 1);
  assert.deepEqual(lib.madeIn, { app: matters, name: "Matters" });
  const twice = await call("POST", "/api/library", { name: "Evergreen", scope: { kind: "personal" }, from: { asset: kit.id, version: 1 } });
  assert.equal(twice.status, 200);
  assert.equal(twice.body.id, lib.id, "the same brand saved again is the item already there");
  assert.deepEqual((await call("GET", "/api/library?kind=brand-kit")).body.items.map((i: any) => i.id), [lib.id]);

  const started = await call("POST", "/api/apps", { name: "Intake", brandKit: lib.id, brandKitVersion: 1, designSystem: "material", appearance: "dark" });
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const intake = started.body.definition.id;
  assert.deepEqual(started.body.definition.extensions["umf.ux"].look, { theme: "plain", appearance: "dark", brandKit: lib.id, brandKitVersion: 1, designSystem: "material" }, "a new app can wear a library kit from the start");
  assert.equal((await call("POST", "/api/apps", { name: "Nope", brandKit: "no-such-kit" })).body.code, "BRAND_KIT_UNKNOWN");

  const next = await call("POST", `/api/library/${lib.id}/versions`, { from: { asset: kit.id, version: 2 }, note: "less vivid" });
  assert.equal(next.status, 201, JSON.stringify(next.body));
  assert.equal(next.body.latestVersion, 2);
  assert.equal(next.body.versions[1].note, "less vivid");
  assert.equal((await call("GET", `/api/apps/${intake}`)).body.definition.extensions["umf.ux"].look.brandKitVersion, 1, "an app keeps the version it wears");
  const item = await call("GET", `/api/library/${lib.id}`);
  assert.deepEqual(item.body.brandKit.usedBy.map((u: any) => [u.id, u.version]), [[intake, 1]]);
  assert.notEqual((await call("GET", `/api/library/${lib.id}/tokens?version=2`)).body.light["piq-color-structure"], (await call("GET", `/api/library/${lib.id}/tokens?version=1`)).body.light["piq-color-structure"]);

  assert.equal((await call("DELETE", `/api/library/${lib.id}`)).body.code, "ASSET_IN_USE");
  const renamed = await call("PUT", `/api/library/${lib.id}`, { name: "Evergreen Legal", description: "The firm's brand" });
  assert.equal(renamed.body.name, "Evergreen Legal");
  assert.equal((await call("PUT", `/api/library/${lib.id}`, { scope: { kind: "app", app: intake } })).body.code, "SCOPE_APP");
  const off = await ops(intake, { brandKit: "" });
  assert.equal(off.body.definition.extensions["umf.ux"].look.brandKit, undefined);
  assert.equal(off.body.definition.extensions["umf.ux"].look.brandKitVersion, undefined);
  assert.equal((await call("DELETE", `/api/library/${lib.id}`)).status, 200);
  const capture = await call("GET", `/api/brand/captures/${kit.source.captureId}`);
  assert.equal(capture.status, 200, "removing a kit keeps the capture it was made from");
  assert.equal((await call("GET", capture.body.screenshot)).status, 200);

  // Deleting an app removes its own brand with it.
  assert.equal((await call("DELETE", `/api/apps/${matters}`)).status, 204);
  assert.equal((await call("GET", `/api/library/${kit.id}`)).status, 404);
});

test("a site that turns away headless browsers is still read; one that refuses every browser is reported, not analysed", async () => {
  const ok = await call("POST", "/api/brand/captures", { url: `${SITES}/no-headless/` });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal(ok.body.analysis.colours[0].hex, "#0b6e4f");
  const refused = await call("POST", "/api/brand/captures", { url: `${SITES}/blocked/` });
  assert.equal(refused.status, 502);
  assert.equal(refused.body.code, "SITE_BLOCKED");
  assert.match(refused.body.message, /turned the studio's browser away \(.*403.*Access Denied/);
  assert.match(refused.body.message, /logo file/);
});

test("a website that cannot be reached is a plain error", async () => {
  const r = await call("POST", "/api/brand/captures", { url: "http://no-such-firm.example/" });
  assert.equal(r.status, 502);
  assert.equal(r.body.code, "SITE_UNREACHABLE");
  assert.equal((await call("POST", "/api/brand/captures", { url: "ftp://example.com" })).body.code, "URL_INVALID");
});

test("only public addresses count as websites", () => {
  for (const ip of ["93.184.215.14", "1.1.1.1", "172.15.0.1", "2606:4700:4700::1111",
    // IPv6 carrying a public IPv4 address, in each way there is.
    "::ffff:93.184.215.14", "64:ff9b::5db8:d70e", "2002:5db8:d70e::1", "2001:0:5db8:d70e:0:0:a247:28f1", "2606:4700::5efe:5db8:d70e"]) assert.equal(isPublicAddress(ip), true, ip);
  for (const ip of [
    "127.0.0.1", "0.0.0.0", "10.1.2.3", "172.31.0.1", "192.168.1.1", "100.64.0.1", "169.254.169.254", "168.63.129.16", "192.0.0.192", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fe80::1", "fe80::1%eth0", "fc00::1", "fd00:ec2::254", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", "2001:0:1::1", "2001:0:5db8:d70e:0:0:f5ff:fffe", "2606:4700::5efe:a00:1", "2606:4700::200:5efe:c0a8:101", "64:ff9b:1::5db8:d70e", "2001:db8::1", "", "firm.example",
  ]) assert.equal(isPublicAddress(ip), false, ip);
});

test("an address that isn't a public website is refused, however it is written or reached", async () => {
  reached.length = 0;
  for (const url of [`http://127.0.0.1:${INSIDE}/`, `http://localhost:${INSIDE}/`, `http://2130706433:${INSIDE}/`, `http://[::ffff:7f00:1]:${INSIDE}/`, `http://inside.example:${INSIDE}/`, `https://inside.example:${INSIDE}/`, "http://169.254.169.254/latest/", `${SITES}/moved/`]) {
    const r = await call("POST", "/api/brand/captures", { url });
    assert.equal(r.body.code, "ADDRESS_NOT_PUBLIC", `${url}: ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    assert.equal(r.status, 400);
  }
  assert.deepEqual(reached, []);
});

test("a public page is read, and nothing it asks for on this machine is", async () => {
  reached.length = 0;
  const r = await call("POST", "/api/brand/captures", { url: `${SITES}/curious/` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(reached, []);
});

test("the way out takes only the browser it was started for, and closes what goes over its limits", async () => {
  const limits = { ...LIMITS };
  after(() => { Object.assign(LIMITS, limits); });
  Object.assign(LIMITS, { bytes: 200_000, connections: 2 });
  const guard = await startGuard();
  const { hostname: host, port } = new URL(guard.url);
  const key = (password: string) => `Basic ${Buffer.from(`${guard.username}:${password}`).toString("base64")}`;
  const ask = (headers: Record<string, string>, path = "/evergreen/") => new Promise<{ status: number; bytes: number }>((resolve) => {
    let bytes = 0;
    const r = get({ host, port, path: SITES + path, headers, agent: false }, (res) => { res.on("data", (d) => (bytes += d.length)).on("close", () => resolve({ status: res.statusCode!, bytes })).on("error", () => {}); });
    r.on("error", () => resolve({ status: 0, bytes }));
  });
  const tunnel = (auth: string) => new Promise<string>((resolve) => {
    const s = connect(Number(port), host, () => s.write(`CONNECT firm.example:80 HTTP/1.1\r\nHost: firm.example:80\r\n${auth}\r\n`));
    s.once("data", (d) => { resolve(String(d).split("\r\n")[0]); s.destroy(); }).on("error", () => resolve("closed"));
  });
  assert.equal((await ask({})).status, 407);
  assert.equal((await ask({ "proxy-authorization": key("guess") })).status, 407);
  assert.match(await tunnel(""), / 407 /);
  assert.match(await tunnel(`Proxy-Authorization: ${key(guard.password)}\r\n`), / 200 /);
  // Two connections held open leave no room for a third.
  const settled = () => new Promise((r) => setTimeout(r, 100)); // the connections before are gone
  await settled();
  const held = [0, 1].map(() => connect(Number(port), host));
  await Promise.all(held.map((s) => new Promise((r) => s.once("connect", r))));
  assert.equal((await ask({ "proxy-authorization": key(guard.password) })).status, 0);
  for (const s of held) s.destroy();
  await settled();
  const big = await ask({ "proxy-authorization": key(guard.password) }, "/big/");
  assert.ok(big.bytes < 300_000, `${big.bytes} bytes`);
  assert.equal(seenHeaders["proxy-authorization"], undefined, "a website never sees the secret");
  assert.equal(guard.overLimit(), true);
  assert.notEqual((await ask({ "proxy-authorization": key(guard.password) })).status, 200, "nothing more after the limit");
  await guard.close();
});

test("captures take a limited time, and only a few wait their turn", async () => {
  const limits = { ...LIMITS };
  Object.assign(LIMITS, { captureMs: 4000, waiting: 1 });
  const r = await Promise.all([0, 1, 2].map(() => call("POST", "/api/brand/captures", { url: `${SITES}/slow/` })));
  Object.assign(LIMITS, limits);
  assert.deepEqual(r.map((x) => [x.status, x.body.code]).sort(), [[429, "CAPTURES_BUSY"], [504, "SITE_TOO_SLOW"], [504, "SITE_TOO_SLOW"]]);
});

test("a deployed studio reads websites only in a browser with a working sandbox; a logo file still works without one", async () => {
  const tried: Array<[string | undefined, boolean | undefined]> = [];
  const host = { launch: async (o: any) => { tried.push([o.channel, o.chromiumSandbox]); if (o.chromiumSandbox) throw new Error("No usable sandbox!"); return { close: async () => {} }; } };
  const candidates = ["one", "two"].map((channel) => ({ name: channel, launch: { channel } }));
  const first = async () => { for await (const b of browsers(host as any, candidates)) { await b.close(); return "started"; } };
  const was = process.env.NODE_ENV;
  after(() => { if (was === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = was; });
  process.env.NODE_ENV = "production";
  await assert.rejects(first(), (e: any) => e.code === "BROWSER_UNAVAILABLE" && /sandbox/.test(e.message) && /logo/.test(e.message));
  assert.deepEqual(tried, [["one", true], ["two", true]]);
  delete process.env.NODE_ENV;
  assert.equal(await first(), "started", "on a developer's own machine it goes on without");
  process.env.STUDIO_BROWSER = "none";
  after(() => { delete process.env.STUDIO_BROWSER; });
  const logo = await call("POST", "/api/brand/captures/logo", { filename: "firm.svg", data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#0b6e4f"/></svg>').toString("base64") });
  assert.equal(logo.status, 201, JSON.stringify(logo.body));
});

test("a capture that can't be kept whole leaves nothing behind", () => {
  const rec: any = { id: "half" };
  rec.analysis = rec;
  assert.throws(() => saveCapture(rec, { screenshot: Buffer.from("x"), logo: null }));
  assert.equal(existsSync(captureDir("half")), false);
});
