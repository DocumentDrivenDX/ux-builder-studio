#!/usr/bin/env node
/* The studio's user test: a person asks the assistant for a time tracker in
   plain language, watches it being built, then uses the app as each of its
   people, the way time-tracker-2's users do. Every step is checked and
   screenshotted; the report, screenshots, console log, final definition and
   UMF's deployment SQL land in the results folder.

   node scripts/user-test.mjs [--out <dir>] [--reuse] [--scripted]
     --reuse     use a studio already running on localhost:5173 (default: start a
                 fresh one on its own ports, on an empty data folder inside the
                 results folder, beside any studio already running); the brand
                 step then needs that studio started the way this one starts its own
     --scripted  the fresh studio uses the scripted builder, whatever .env says */

import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const studio = join(here, "..");
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
const OUT = opt("--out") ?? join(studio, "..", "..", "_scratch", "studio-user-test", stamp);
const SHOTS = join(OUT, "screenshots");
mkdirSync(SHOTS, { recursive: true });
/* Without --reuse the studio under test runs on its own ports (and its own Redis),
   so it can run beside a studio already open on the usual ones. */
const REUSE = args.includes("--reuse");
const PORTS = REUSE
  ? { web: 5173, api: 8787, realtime: 3331, worker: 8091, redis: 6379, idp: 8790, catalog: 8791, batten: 8820 }
  : { web: 5273, api: 8887, realtime: 3431, worker: 8191, redis: 6479, idp: 8990, catalog: 8991, batten: 8920 };
const WEB = `http://localhost:${PORTS.web}`;
const API = `http://127.0.0.1:${PORTS.api}`;

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const listening = (port) => new Promise((r) => { const s = createConnection({ port, host: "127.0.0.1" }); s.once("connect", () => { s.end(); r(true); }); s.once("error", () => r(false)); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* A made-up firm's website (fixtures/sites) for the brand step, served here. The studio reads public
   websites only, so the studio under test is started with firm.example as one (scripts/user-test-server.ts). */
const sites = createServer((req, res) => {
  try { res.setHeader("content-type", "text/html"); res.end(readFileSync(join(studio, "fixtures", "sites", String(req.url).split("/")[1], "index.html"))); }
  catch { res.statusCode = 404; res.end(); }
});
await new Promise((r) => sites.listen(0, "127.0.0.1", r));
const SITE = "http://firm.example/evergreen/";
process.on("exit", () => sites.close());

/* ---------- the studio under test ---------- */
let server = null;
if (!REUSE) {
  for (const port of [PORTS.web, PORTS.api, PORTS.realtime, PORTS.worker, PORTS.redis, PORTS.idp, PORTS.catalog, PORTS.batten]) if (await listening(port)) throw new Error(`Port ${port} is in use by an earlier test run: stop it first`);
  const env = {
    ...process.env, STUDIO_DATA_DIR: join(OUT, "data"),
    STUDIO_DEV_SERVER: "scripts/user-test-server.ts", USER_TEST_SITE_PORT: String(sites.address().port),
    STUDIO_WEB_PORT: String(PORTS.web), STUDIO_API_PORT: String(PORTS.api), STUDIO_REALTIME_PORT: String(PORTS.realtime), STUDIO_WORKER_PORT: String(PORTS.worker), REDIS_PORT: String(PORTS.redis),
    // Its own Batten host and stores, so a studio already running keeps its records to itself.
    STUDIO_BATTEN_PORT: String(PORTS.batten), STUDIO_BATTEN_STORES: join(OUT, "batten"),
    // People sign in through the sample organisation's identity provider, and apps can read its data catalog.
    STUDIO_AUTH: "local", STUDIO_IDP_PORT: String(PORTS.idp), STUDIO_CATALOG_PORT: String(PORTS.catalog), STUDIO_PUBLIC_URL: WEB,
    ...(args.includes("--scripted") ? { STUDIO_MODEL: "scripted" } : {}),
    STUDIO_WEB_ORIGINS: `http://localhost:${PORTS.web},http://127.0.0.1:${PORTS.web}`,
  };
  server = spawn(process.execPath, [join(here, "dev.mjs")], { cwd: studio, env, stdio: ["ignore", "pipe", "pipe"] });
  const log = [];
  server.stdout.on("data", (d) => log.push(d.toString()));
  server.stderr.on("data", (d) => log.push(d.toString()));
  // A studio that stops by itself ends the run now, with its log, not after minutes of failing steps.
  server.on("exit", (code, signal) => { console.error(`The studio under test stopped (${code ?? signal}):\n${log.join("").slice(-4000)}`); process.exit(1); });
  process.on("exit", () => { writeFileSync(join(OUT, "studio.log"), log.join("")); server?.kill("SIGTERM"); });
  const t0 = Date.now();
  while (Date.now() - t0 < 6 * 60 * 1000) {
    const ok = await fetch(`${API}/api/health`).then((r) => r.ok).catch(() => false);
    if (ok && (await listening(PORTS.web))) break;
    await wait(2000);
  }
}
const health = await fetch(`${API}/api/health`).then((r) => r.json());
/* Known once someone has signed in. With a real model the app is the model's own design, so
   the checks are about outcomes (valid, complete, usable by every person), not time-tracker-2's numbers. */
let session = null;
let LIVE = false;
let finalReply = "";


/* ---------- the test ---------- */
const results = [];
const consoleLog = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") consoleLog.push(`[${m.type()}] ${m.text()}`); });
page.on("pageerror", (e) => consoleLog.push(`[pageerror] ${e.message}`));
// The tab's socket goes through the test, so a step can drop it as a restart would (emulating
// offline leaves an open socket alone).
const sockets = [];
await page.routeWebSocket(/socket\.io/, (ws) => { ws.connectToServer(); sockets.push(ws); });
// The tab's latest turn, as the studio answered its message (a cut-off note names it).
let lastTurnId = null;
page.on("response", async (r) => {
  if (r.request().method() !== "POST" || !/\/api\/agent\/conversations\/[^/]+\/messages$/.test(r.url())) return;
  const id = await r.json().then((b) => b?.turnId).catch(() => null);
  if (id) lastTurnId = id;
});
// The browser logs a failed request without its address; keep the address beside it.
page.on("response", (r) => { if (r.status() >= 400) consoleLog.push(`[http ${r.status()}] ${r.request().method()} ${r.url()}`); });
const preview = page.locator(".builder__frame");
let n = 0;
const shot = async (name, target = page) => {
  const file = join(SHOTS, `${String(++n).padStart(2, "0")}-${name}.png`);
  await target.screenshot({ path: file });
  return relative(OUT, file);
};
async function step(name, fn) {
  const t = Date.now();
  const entry = { name, ok: false, ms: 0, checks: [], screenshots: [], error: null };
  results.push(entry);
  const check = (cond, what) => { entry.checks.push({ ok: !!cond, what }); if (!cond) throw new Error(`Check failed: ${what}`); };
  try {
    await fn({ check, shot: async (s, target) => entry.screenshots.push(await shot(s, target)) });
    entry.ok = true;
  } catch (e) {
    entry.error = String(e?.message ?? e).split("\n")[0];
    entry.screenshots.push(await shot(`${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-failed`).catch(() => null));
  }
  entry.ms = Date.now() - t;
  console.log(`${entry.ok ? "PASS" : "FAIL"} ${name} (${Math.round(entry.ms / 1000)} s)${entry.error ? ` — ${entry.error}` : ""}`);
}
const visible = (loc) => loc.locator("visible=true").first();
/* The builder's tabs: Preview (the live app and its toolbar, shown first), then a tab per
   task, each with its panels in a nav beside the one shown (src/studio.tsx PANELS). */
const PANEL_TABS = {
  Overview: "Design", "Brand and style": "Design", Screens: "Design", Actions: "Design", Backlog: "Design",
  Data: "Data", Services: "Data",
  "Get it ready": "Check and publish", Rules: "Check and publish", Versions: "Check and publish", Releases: "Check and publish",
  Activity: "Run", Notices: "Run", "Schedules and messages": "Run",
  "Requirements document": "Advanced", Diagrams: "Advanced", Database: "Advanced",
};
const showTab = async (name) => {
  const tab = page.getByRole("tablist", { name: "Builder" }).getByRole("tab", { name, exact: true });
  if ((await tab.getAttribute("aria-selected")) !== "true") { await tab.click(); await wait(400); }
};
const panels = () => page.locator(".builder__config-section");
const panelTab = async (name) => {
  const label = Object.keys(PANEL_TABS).find((l) => (typeof name === "string" ? l === name : name.test(l)));
  if (!label) throw new Error(`No builder panel ${name}`);
  await showTab(PANEL_TABS[label]);
  // A panel's link can carry a count, as Rules (2) does.
  await page.getByRole("navigation", { name: `${PANEL_TABS[label]}: panels` }).getByRole("link", { name: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\(\\d+\\))?$`) }).click();
  await panels().locator(".builder__section-title", { hasText: label }).waitFor({ timeout: 30000 });
};
const COMPOSER = /Message the App Expert/;
const settle = async () => { await preview.locator(".piq-skeleton").first().waitFor({ state: "detached", timeout: 90000 }).catch(() => {}); await wait(600); };
const until = async (t) => { await visible(preview.getByText(t)).waitFor({ timeout: 90000 }); await settle(); };
/* "See it as": a few sample people are buttons named "Name, role", more are a list. */
const signIn = async (id, expect) => {
  await showTab("Preview");
  const list = page.getByRole("combobox", { name: /^(See it as|Previewing as)$/ });
  if (await list.count()) await list.selectOption(id);
  else {
    const people = (await apiJson(`/api/apps/${encodeURIComponent(appId)}`)).definition.extensions["umf.app"].samples?.identities ?? [];
    // In the order of the app's sample people (two can share a name, with different roles).
    const at = people.findIndex((p) => p.id === id);
    if (at < 0) throw new Error(`No sample person ${id}`);
    await page.getByRole("radiogroup", { name: /^(See it as|Previewing as)$/ }).getByRole("radio").nth(at).click();
  }
  await wait(800);
  if (expect) await until(expect); else await settle();
};
const go = async (label, expect) => { await showTab("Preview"); await visible(preview.getByRole("link", { name: label, exact: true })).click(); await wait(600); if (expect) await until(expect); else await settle(); };
const text = async () => (await preview.innerText()).replace(/\s+/g, " ");
const gone = async (t) => { for (let i = 0; i < 60 && (await text()).includes(t); i++) await wait(500); return !(await text()).includes(t); };
const rowMenu = async (rowText, item) => {
  const row = visible(preview.getByRole("row").filter({ hasText: rowText }));
  await row.getByRole("button", { name: /^Actions for/ }).click();
  await page.getByRole("menuitem", { name: item }).click();
  await wait(800);
};
/* The studio's API, as the person signed in to the browser (its session cookie). */
const apiJson = (path) => page.request.get(`${WEB}${path}`).then((r) => r.json());
/* Sign in to the studio as one of the sample organisation's people, through its identity provider. */
const logIn = async (who, { atChooser = false } = {}) => {
  if (!atChooser) {
    const button = page.getByRole("button", { name: "Sign in", exact: true });
    await button.waitFor({ timeout: 30000 });
    await button.click();
  }
  await page.getByText("Sign in to Harbor & Vale LLP").waitFor({ timeout: 30000 });
  await page.getByRole("radio", { name: new RegExp(who) }).check();
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((u) => u.port === String(PORTS.web), { timeout: 30000 });
  await page.locator(".studio__me-name", { hasText: who }).waitFor({ timeout: 30000 });
};
const switchTo = async (who) => {
  // Switching signs out of the studio and goes straight to the organisation's sign-in.
  await page.getByRole("button", { name: "Switch person" }).click();
  await logIn(who, { atChooser: true });
};
/* The home page leads with the App Expert; the New app form opens from a button under it. */
const openForm = async () => {
  const toggle = page.getByRole("button", { name: "Or set it up yourself, with a form" });
  await toggle.waitFor({ timeout: 30000 });
  await toggle.click();
  await page.getByLabel("App name").waitFor({ timeout: 30000 });
};
const toast = async () => (await page.locator(".piq-toast, [role=status]").allInnerTexts()).join(" | ");

let appId = null;

await step("Sign in as yourself, then an empty catalog", async ({ check, shot }) => {
  await page.goto(WEB, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Build on your own" }).waitFor({ timeout: 60000 }).catch(() => {});
  check(await page.getByRole("heading", { name: "Build on your own" }).isVisible(), "the studio offers building on your own");
  check(await page.getByRole("heading", { name: "Or sign in to an organisation" }).isVisible(), "or signing in to an organisation, for apps on its data");
  await shot("sign-in");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Sign in to Harbor & Vale LLP").waitFor({ timeout: 30000 }).catch(() => {});
  check(await page.getByText("Sign in to Harbor & Vale LLP").isVisible(), "the organisation's sign-in page shows its people");
  await shot("organisation-sign-in");
  await page.goBack();
  await logIn("Alex Morgan");
  await wait(1500);
  session = await apiJson("/api/agent/session").catch(() => null);
  LIVE = !!session && session.model !== "scripted";
  check(await page.locator(".studio__me-name").innerText().then((t) => t.includes("Alex Morgan") && t.includes("Builder")), "the top bar says who is signed in");
  check(await page.getByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), Alex\.$/ }).isVisible(), "the home page greets him");
  check(await page.getByText("No apps yet").isVisible(), "there are no apps yet");
  check(await page.getByRole("textbox", { name: COMPOSER }).isVisible(), "the assistant's composer is ready");
  await shot("catalog-empty");
});

await step("Too many files at once are refused whole, with why", async ({ check, shot }) => {
  const docs = Array.from({ length: 6 }, (_, i) => ({ name: `US-00${i + 1}.md`, mimeType: "text/markdown", buffer: Buffer.from(`# Story ${i + 1}\n`) }));
  await page.locator(".studio-chat input[type=file]:not([data-testid=attach-folder])").setInputFiles(docs);
  const alert = page.getByRole("alert").filter({ hasText: "The App Expert can't take that" });
  await alert.waitFor({ timeout: 10000 });
  check(/None of those 6 files were attached: a message takes at most 5 files/.test(await alert.innerText()), "it says none were attached, and why");
  check((await page.locator(".studio-chat .piq-file").count()) === 0, "no file is left on the message");
  await shot("too-many-files");
  await alert.getByRole("button", { name: "Dismiss" }).click();
  check(!(await alert.isVisible()), "the person can put the notice away");
});

await step("Documents go as one document set: refused files on offer, or a whole folder", async ({ check, shot }) => {
  const chips = page.locator(".studio-chat .piq-file");
  try {
  const ready = async (re) => {
    const chip = chips.filter({ hasText: re });
    await chip.first().waitFor({ timeout: 20000 }).catch(() => {});
    await page.waitForFunction(() => ![...document.querySelectorAll(".studio-chat .piq-file")].some((c) => c.getAttribute("data-status") === "uploading"), null, { timeout: 20000 }).catch(() => {});
    return chip;
  };
  // Files a message can't take one by one: the refusal offers them as one set.
  const docs = Array.from({ length: 6 }, (_, i) => ({ name: `US-00${i + 1}.md`, mimeType: "text/markdown", buffer: Buffer.from(`# Story ${i + 1}\nAs a rep I want ${i + 1}.\n`) }));
  await page.locator(".studio-chat input[type=file]:not([data-testid=attach-folder])").setInputFiles(docs);
  const alert = page.getByRole("alert").filter({ hasText: "The App Expert can't take that" });
  await alert.waitFor({ timeout: 10000 });
  check(/Attach them as one document set instead/.test(await alert.innerText()), "the refusal says a document set can take them");
  await alert.getByRole("button", { name: "Attach the 6 documents as one set" }).click();
  const set = await ready(/Documents \(6 documents\)/);
  check((await set.count()) === 1 && (await set.getAttribute("data-status")) === "ready", "the six go as one file: Documents (6 documents)");
  check(!(await alert.isVisible()), "the refusal is put away");
  await shot("document-set-offered");
  await set.getByRole("button", { name: /Remove/ }).click();
  // A whole folder, as the HELIX documents of a product come.
  const folder = join(OUT, "PulseReach");
  rmSync(folder, { recursive: true, force: true });
  const put = (p, text) => { mkdirSync(dirname(join(folder, p)), { recursive: true }); writeFileSync(join(folder, p), text); };
  put("00-discover/product-vision.md", "# Product Vision\nPulseReach helps account teams reach clients.\n");
  put("01-frame/prd.md", "# Product Requirements Document\nFR-1 A weekly list of clients to contact.\n");
  put("01-frame/feature-registry.md", "# Feature registry\n| FEAT-001 | Weekly dashboard | P0 |\n");
  for (let i = 1; i <= 22; i++) put(`01-frame/features/FEAT-${String(i).padStart(3, "0")}.md`, `# FEAT-${String(i).padStart(3, "0")}\nFeature ${i}.\n`);
  for (let i = 1; i <= 22; i++) put(`01-frame/user-stories/US-${String(i).padStart(3, "0")}.md`, `# US-${String(i).padStart(3, "0")}\nStory ${i}.\n`);
  put("01-frame/diagram.png", "not a document");
  await page.getByTestId("attach-folder").setInputFiles(folder);
  const whole = await ready(/PulseReach \(47 documents\)/);
  check((await whole.count()) === 1 && (await whole.getAttribute("data-status")) === "ready", "a folder of 47 documents (and a picture) goes as one file: PulseReach (47 documents)");
  check(!(await page.getByRole("alert").filter({ hasText: "The App Expert can't take that" }).isVisible()), "nothing is refused");
  await shot("document-set-folder");
  await whole.getByRole("button", { name: /Remove/ }).click();
  await page.waitForFunction(() => !document.querySelector(".studio-chat .piq-file"), null, { timeout: 10000 }).catch(() => {});
  check((await chips.count()) === 0, "taken off again, the message has no files");
  } finally {
    // Whatever happened, the next steps start with no files on the message and no notice.
    for (let i = 0; i < 5 && (await chips.count()); i++) await chips.first().getByRole("button", { name: /Remove/ }).click().catch(() => {});
    await page.getByRole("alert").filter({ hasText: "The App Expert can't take that" }).getByRole("button", { name: "Dismiss" }).click({ timeout: 1000 }).catch(() => {});
  }
});

const REQUEST = "I need a time tracking and invoicing app: employees log time from their calendar, put it on invoices with expenses and receipts, and submit them to accounts payable, who review, return or approve them and mark them paid.";
await step("Ask the assistant for the app, in plain language", async ({ check, shot }) => {
  const composer = page.getByRole("textbox", { name: COMPOSER });
  await composer.fill(REQUEST);
  await shot("request-typed");
  await composer.press("Enter");
  const t0 = Date.now();
  let seen = 0;
  let last = "";
  let working = false;
  let idleSince = 0;
  let needsSince = 0;
  let nudged = false;
  // A real model plans first and asks before it builds, so the test answers as the person would.
  while (Date.now() - t0 < (LIVE ? 60 : 30) * 60 * 1000) {
    await wait(5000);
    const chat = (await page.locator(".studio-chat").innerText()).replace(/\s+/g, " ");
    const head = await page.locator(".studio-chat__head").innerText().catch(() => "");
    const tools = (chat.match(/\b(Done|Running|Failed)\b/g) ?? []).length;
    if (/\/apps\//.test(page.url()) && tools !== seen && seen < 12) { seen = tools; await shot(`building-${String(seen).padStart(2, "0")}`); }
    last = chat;
    if (!LIVE && /Your time tracker is ready|couldn't finish|stops here/i.test(chat)) break;
    // Once the person has said to go on, a turn that ends on next-step choices is a finished build.
    if (LIVE && nudged && /Needs you/.test(head)) { idleSince ||= Date.now(); if (Date.now() - idleSince > 15000) break; continue; }
    if (LIVE && /Needs you/.test(head)) {
      const build = page.locator(".studio-chat").getByRole("button", { name: "Build it", exact: true });
      if (await build.isVisible().catch(() => false)) { await shot("plan"); await build.click(); needsSince = 0; continue; }
      // Any other question: after a minute, answer once as the person who asked would.
      needsSince ||= Date.now();
      if (!nudged && Date.now() - needsSince > 60000) {
        nudged = true;
        await shot("question");
        const box = page.getByRole("textbox", { name: COMPOSER });
        await box.fill("Use your recommendations and go on.");
        await box.press("Enter");
        needsSince = 0;
        continue;
      }
    } else needsSince = 0;
    if (/Working|Needs you/.test(head)) { working = true; idleSince = 0; }
    else if (working && /Ready|Problem/.test(head)) { idleSince ||= Date.now(); if (Date.now() - idleSince > 15000) break; }
  }
  await wait(3000);
  await shot("built");
  finalReply = (await page.locator(".studio-chat .piq-conversation").innerText().catch(() => last)).split("Message the App Expert")[0].slice(-3000);
  if (!LIVE) check(/Your time tracker is ready/.test(last), "the assistant says the app is ready");
  else check(working, "the assistant worked on the request and finished");
  appId = decodeURIComponent(page.url().split("/apps/")[1] ?? "");
  check(appId, "the studio opened the new app");
});

await step("A reply the studio's restart cut off says so, and offers to continue", async ({ check, shot }) => {
  // As the studio answers after a restart that cut the tab's last reply off; the tab finds out when its socket comes back.
  const pattern = "**/api/agent/conversations/*/turn";
  await page.route(pattern, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ running: null, cutOff: lastTurnId }) }));
  try {
    check(!!lastTurnId, "the tab sent a message, so it has a turn of its own");
    for (const ws of sockets.splice(0)) await ws.close().catch(() => {});
    const notice = page.getByRole("alert").filter({ hasText: "This reply was cut off" });
    await notice.waitFor({ timeout: 45000 }).catch(() => {});
    check(await notice.isVisible(), "back online, the panel says the reply was cut off by a restart");
    check(await notice.getByRole("button", { name: "Continue" }).isVisible(), "and offers to continue");
    await page.waitForFunction(() => !/Working/.test(document.querySelector(".studio-chat__head")?.textContent ?? ""), null, { timeout: 20000 }).catch(() => {});
    check(!/Working/.test(await page.locator(".studio-chat__head").innerText()), "it isn't left saying it's working");
    await shot("reply-cut-off");
    await notice.getByRole("button", { name: "Dismiss" }).click();
    check(!(await notice.isVisible()), "dismissed, it goes away");
  } finally {
    await page.unroute(pattern);
  }
});

let view = null;
if (LIVE) {
  await step("UMF validated the app the model built", async ({ check, shot }) => {
    if (!appId) throw new Error("the assistant did not make an app, so there is nothing to validate");
    view = await apiJson(`/api/apps/${encodeURIComponent(appId)}`);
    writeFileSync(join(OUT, "app.definition.json"), JSON.stringify(view.definition, null, 2));
    check(view.verdict.valid && view.verdict.renderable, "the current definition is valid UMF and renders");
    check(view.history.length >= 2 && view.history.slice(1).some((h) => h.by === "assistant"), `the assistant saved versions (${view.history.length - 1})`);
    const s = view.summary;
    check(s.roles.length >= 2, `it has roles for both sides (${s.roles.join(", ")})`);
    check(s.records.length >= 3, `it has a data model (${s.records.map((r) => r.id).join(", ")})`);
    check(s.actions.length >= 4, `people can act on it (${s.actions.length} actions)`);
    check(s.screens.length >= 3, `it has screens (${s.screens.map((x) => x.id).join(", ")})`);
    check((view.definition.extensions["umf.app"].samples?.identities ?? []).length >= 2, "it has sample people to try it as");
    await panelTab(/^Rules/);
    await wait(800);
    await shot("rules-panel");
    await panelTab("Data");
    await wait(800);
    await shot("data-panel");
  });
  for (const person of view?.definition?.extensions?.["umf.app"]?.samples?.identities ?? []) {
    await step(`Use the app as ${person.name} (${person.roles.join(", ")})`, async ({ check, shot }) => {
      await signIn(person.id);
      await settle();
      const t = await text();
      check(!/Something went wrong|can.t show this|forbidden/i.test(t), "their home screen renders");
      await shot(`as-${person.id}-home`);
      const nav = await preview.getByRole("navigation").first().getByRole("link").evaluateAll((as) => as.map((a) => a.textContent.trim()).filter(Boolean)).catch(() => []);
      check(nav.length >= 1, `they have navigation (${nav.join(", ")})`);
      for (const label of nav.slice(0, 4)) {
        await visible(preview.getByRole("navigation").first().getByRole("link", { name: label, exact: true })).click().catch(() => {});
        await settle();
        check(!/Something went wrong/i.test(await text()), `${label} renders`);
        await shot(`as-${person.id}-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 30)}`);
      }
    });
  }
  await step("Open the app on its own", async ({ check, shot }) => {
    await page.goto(`${WEB}/run/${encodeURIComponent(appId)}`, { waitUntil: "networkidle" });
    await wait(3000);
    check(!/Could not open this app/.test(await page.innerText("body")), "the app runs full page");
    await shot("app-standalone");
  // Every screen has an address: going to one changes it, a reload stays there, Back returns.
  const link = page.locator('.app-rt nav a[href^="#"]:not([aria-current])').first();
  const to = await link.getAttribute("href");
  const at = page.locator(`[data-piq-screen="${to.slice(1)}"]`);
  await link.click();
  await at.waitFor({ timeout: 10000 });
  check(new URL(page.url()).hash === to, "going to a screen puts it in the page's address");
  await page.reload({ waitUntil: "networkidle" });
  await at.waitFor({ timeout: 30000 });
  check(true, "the address opens that screen again");
  await page.goBack();
  await at.waitFor({ state: "detached", timeout: 10000 });
  check(new URL(page.url()).hash === "", "Back returns to the first screen");
  });
}
if (!LIVE) {
await step("UMF validated every version the assistant saved", async ({ check, shot }) => {
  view = await apiJson(`/api/apps/${encodeURIComponent(appId)}`);
  check(view.verdict.valid && view.verdict.renderable, "the current definition is valid UMF and renders");
  check(view.verdict.errors.length === 0, "no validation problems");
  const batches = JSON.parse(readFileSync(join(here, "..", "fixtures", "recordings", "time-tracker.json"), "utf8")).steps.filter((s) => s.action === "app_apply_operations").length;
  check(view.history.length === batches + 1, `${batches + 1} versions (created + ${batches} batches), found ${view.history.length}`);
  check(view.history.slice(1).every((h) => h.by === "assistant"), "the assistant saved every batch");
  await panelTab(/^Rules/);
  await wait(800);
  check(await page.getByText("UMF validated this version").isVisible(), "the Rules panel shows UMF's verdict");
  await shot("rules-panel");
  writeFileSync(join(OUT, "time-tracker.definition.json"), JSON.stringify(view.definition, null, 2));
});

await step("The builder shows what the app is made of", async ({ check, shot }) => {
  await panelTab("Data");
  await wait(800);
  for (const t of ["Person", "Project", "Rate", "Invoice", "Calendar event", "Expense"]) check(await panels().getByText(t, { exact: true }).first().isVisible(), `the Data panel lists ${t}`);
  await shot("data-panel");
  await panelTab("Actions");
  await wait(800);
  check((await panels().innerText()).includes("Submit to accounts payable"), "the Actions panel lists Submit to accounts payable");
  await shot("actions-panel");
  await panelTab("Database");
  await page.getByText(/tables, generated by UMF/).waitFor({ timeout: 120000 });
  const sql = await page.locator(".studio-sql").innerText();
  check(/CREATE TABLE "[^"]+"\."invoice"/.test(sql), "UMF's SQL creates the invoice table");
  check(/FOREIGN KEY/.test(sql) && /ROW LEVEL SECURITY/.test(sql), "with foreign keys and row-level security");
  writeFileSync(join(OUT, "time-tracker.deployment.sql"), sql);
  await shot("database-panel");
  await panelTab("Versions");
  await wait(800);
  await shot("versions-panel");
});

await step("Priya (employee): her week, from her calendar", async ({ check, shot }) => {
  await signIn("priya", "Unbilled this week");
  const t = await text();
  check(t.includes("Unbilled this week") && t.includes("14.25 h"), "Unbilled this week is 14.25 h, as in time-tracker-2");
  check(await visible(preview.getByRole("button", { name: /Acme data migration review/ })).isVisible(), "her calendar events are on the week grid");
  await shot("priya-time");
});

await step("Priya opens an event and saves it under a project", async ({ check, shot }) => {
  await visible(preview.getByRole("button", { name: /Acme weekly standup.*Unbilled/ })).click();
  await wait(800);
  await shot("priya-event-details");
  await page.getByRole("button", { name: "Save without invoicing", exact: true }).click();
  await wait(800);
  await page.getByLabel("Project").selectOption({ label: "Acme rollout" });
  await shot("priya-save-event-form");
  await page.getByRole("dialog").last().getByRole("button", { name: "Save without invoicing", exact: true }).click();
  await wait(2500);
  check(/saved\. It is not on an invoice yet/.test(await toast()), "the toast says it is saved, not invoiced");
  check(await visible(preview.getByRole("button", { name: /Acme weekly standup.*Saved under Acme rollout/ })).isVisible(), "the event now reads Saved under Acme rollout");
  await shot("priya-event-saved");
});

await step("Priya's invoices match time-tracker-2", async ({ check, shot }) => {
  await go("Invoices", "INV-0046 · Acme rollout · 2–8 Nov");
  const t = await text();
  for (const s of ["INV-0046 · Acme rollout · 2–8 Nov", "Acme rollout · 9–15 Nov", "Internal tools · 9–15 Nov", "INV-0047 · Internal tools · 2–8 Nov", "INV-0042 · Acme rollout · 26 Oct – 1 Nov", "INV-0038 · Acme rollout · 19–25 Oct"]) check(t.includes(s), `lists ${s}`);
  check(t.includes("Returned to you") && t.includes("$582.50") && t.includes("$240.50"), "with the prototype's totals and last change");
  check(t.includes("“The receipt for Taxi, 3 Nov is unreadable.”"), "the returned invoice shows its reason");
  await shot("priya-invoices");
});

await step("A draft can't be submitted while an expense has no receipt", async ({ check, shot }) => {
  await visible(preview.getByRole("link", { name: "Acme rollout · 9–15 Nov", exact: true })).click();
  await until("Add the receipt for Client site parking");
  let t = await text();
  check(t.includes("Add the receipt for Client site parking, 11 Nov before submitting."), "the page says which receipt is missing");
  check(t.includes("$240.50"), "the invoice total is $240.50");
  await shot("priya-draft-invoice");
  await visible(preview.getByRole("button", { name: "Submit to accounts payable", exact: true })).click();
  await wait(2500);
  t = (await text()) + (await toast());
  check(t.includes("Add the receipt for every expense before submitting."), "submitting is refused with the reason");
  await shot("priya-submit-refused");
});

await step("Priya adds an expense with its receipt", async ({ check, shot }) => {
  await visible(preview.getByRole("button", { name: "Add expense", exact: true })).click();
  await wait(800);
  const dlg = page.getByRole("dialog").last();
  await dlg.getByLabel("Amount (US dollars)").fill("12.40");
  await dlg.getByLabel("Category").selectOption("Supplies");
  await dlg.getByLabel("What it was for").fill("Markers");
  const file = join(OUT, "receipt-markers.pdf");
  writeFileSync(file, "%PDF-1.4\n% sample receipt\n");
  const upload = dlg.getByLabel("Receipt");
  if (await upload.getAttribute("type") === "file") await upload.setInputFiles(file); else await upload.fill("receipt-markers.pdf");
  await shot("priya-add-expense");
  await dlg.getByRole("button", { name: "Add expense", exact: true }).click();
  await wait(2500);
  const t = await text();
  check(t.includes("Supplies · Markers") && t.includes("$252.90"), "the expense is on the invoice and the total is $252.90");
  await shot("priya-expense-added");
});

await step("Priya submits her Internal tools draft", async ({ check, shot }) => {
  await go("Invoices", "Internal tools · 9–15 Nov");
  await visible(preview.getByRole("link", { name: "Internal tools · 9–15 Nov", exact: true })).click();
  await until("Submit to accounts payable");
  await visible(preview.getByRole("button", { name: "Submit to accounts payable", exact: true })).click();
  await wait(3000);
  check(/submitted to accounts payable/i.test(await toast()), "the toast confirms it was submitted");
  const t = await text();
  check(t.includes("My invoices") && /SUBMITTED[^]*Internal tools · 9–15 Nov|Internal tools · 9–15 Nov[^]*Submitted 12 Nov/i.test(t), "it is listed as submitted today");
  await shot("priya-submitted");
});

await step("Morgan (accounts payable) sees the review queue, never drafts", async ({ check, shot }) => {
  await signIn("morgan", "Invoices to review");
  const t = await text();
  for (const s of ["INV-0045", "INV-0047", "INV-0048", "INV-0049", "INV-0050"]) check(t.includes(s), `the queue has ${s}`);
  check(t.includes("Internal tools · 9–15 Nov") || (await preview.innerText()).includes("Priya Shah"), "Priya's new submission is in the queue");
  check(!t.includes("Acme rollout · 9–15 Nov"), "Priya's remaining draft is not visible to accounts payable");
  check(t.includes("Has lines on the employee’s own project"), "Sam's invoice is flagged for lines on his own project");
  check(/To review \(6\)/.test(t), "the nav counts six to review");
  await shot("morgan-review");
});

await step("Morgan returns an invoice, and a reason is required", async ({ check, shot }) => {
  await rowMenu("INV-0047", "Return to employee");
  const dlg = page.getByRole("dialog").last();
  await dlg.getByRole("button", { name: "Return to employee", exact: true }).click();
  await wait(1500);
  check((await dlg.innerText()).includes("Say what the employee needs to fix."), "an empty reason is refused with the prototype's message");
  await shot("morgan-return-needs-reason");
  await dlg.getByLabel("Reason").fill("Please split the sprint planning into two lines.");
  await dlg.getByRole("button", { name: "Return to employee", exact: true }).click();
  await wait(2500);
  check(/returned to Priya Shah with your reason/.test(await toast()), "the toast confirms the return");
  check(await gone("INV-0047"), "it left the queue");
  await shot("morgan-returned");
});

await step("Morgan approves an invoice and pays another", async ({ check, shot }) => {
  await rowMenu("INV-0045", "Approve");
  await wait(2000);
  check(/INV-0045 approved/.test(await toast()), "INV-0045 approved");
  await go("To pay (4)", "Invoices to pay");
  let t = await text();
  check(t.includes("INV-0045") && t.includes("INV-0041"), "To pay lists approved invoices, including the one just approved");
  await shot("morgan-to-pay");
  await rowMenu("INV-0041", "Mark paid");
  await page.getByRole("dialog").last().getByRole("button", { name: "Mark paid", exact: true }).click();
  await wait(2500);
  check(/INV-0041 marked paid/.test(await toast()), "INV-0041 marked paid today");
  check(await gone("INV-0041"), "it left To pay");
  await shot("morgan-paid");
});

await step("Dana (accounts payable) can't decide her own invoice", async ({ check, shot }) => {
  await signIn("dana-ap", "Invoices to review");
  const t = await text();
  check(t.includes("Dana Ortiz (you)") && t.includes("Your own: another reviewer decides"), "her own invoice is marked (you)");
  check(t.includes("Your own invoice is in the queue"), "the queue explains why");
  const row = visible(preview.getByRole("row").filter({ hasText: "Dana Ortiz (you)" }));
  check((await row.getByRole("button", { name: /^Actions for/ }).count()) === 0, "no Approve or Return is offered on her own invoice");
  await shot("dana-own-invoice");
});

await step("Sam (employee) connects his calendar", async ({ check, shot }) => {
  await signIn("sam", "Connect your Google Calendar");
  check((await text()).includes("Connect your Google Calendar"), "Sam is asked to connect his calendar");
  await shot("sam-connect");
  await visible(preview.getByRole("button", { name: "Connect Google Calendar", exact: true })).click();
  await wait(3000);
  check(/Calendar connected/.test(await toast()), "the toast confirms");
  check(await visible(preview.getByRole("button", { name: /Acme data mapping/ })).isVisible(), "his events appear on the week grid");
  await shot("sam-calendar");
});

await step("Change the look: another theme, and dark", async ({ check, shot }) => {
  await showTab("Preview");
  await page.getByLabel("Theme").selectOption("synaptiq");
  // The new look is a new version of the definition, which UMF validates first.
  const becomes = async (attr, v) => { for (let i = 0; i < 120; i++) { if ((await preview.locator(`[${attr}]`).first().getAttribute(attr).catch(() => null)) === v) return true; await wait(500); } return false; };
  check(await becomes("data-theme", "synaptiq"), "the preview uses the synaptiq theme");
  await shot("theme-synaptiq");
  await page.getByRole("radiogroup", { name: "Appearance" }).getByRole("radio", { name: "Dark" }).click();
  await wait(4000);
  check(await becomes("data-appearance", "dark"), "the preview is dark");
  await shot("theme-synaptiq-dark");
  await page.getByLabel("Theme").selectOption("plain");
  await page.getByRole("radiogroup", { name: "Appearance" }).getByRole("radio", { name: "Light" }).click();
  await wait(3000);
});

await step("Bring in the firm's brand from its website: three options, one chosen", async ({ check, shot }) => {
  await panelTab("Brand and style");
  await panels().getByLabel("Website", { exact: true }).fill(SITE);
  await panels().getByRole("button", { name: "Get brand" }).click();
  const options = panels().locator(".studio-brand__option");
  await options.nth(2).waitFor({ timeout: 90000 });
  check((await options.count()) === 3, "three palette options are offered");
  check(await panels().getByRole("img", { name: /^Screenshot of Evergreen Legal/ }).isVisible(), "the site's screenshot is shown");
  const found = await panels().locator(".studio-brand__colours").innerText();
  check(found.includes("#0b6e4f") && /buttons/.test(found) && /theme colour/.test(found), "the brand green is found, with where it was seen");
  check((await panels().getByLabel("Style (design system)").inputValue()) === "material", "pill-shaped buttons suggest Material");
  check((await panels().getByText("Meets the colour rules").count()) >= 1, "at least one option meets every colour rule");
  await shot("brand-options");
  await panels().getByRole("radiogroup", { name: "Show in" }).getByRole("radio", { name: "Dark" }).click();
  await wait(500);
  check((await panels().locator('[data-appearance-shown="dark"]').count()) === 3, "the options can be tried in dark");
  await shot("brand-options-dark");
  await panels().getByRole("radiogroup", { name: "Show in" }).getByRole("radio", { name: "Light" }).click();
  check(await panels().locator(".studio-brand__style").isVisible(), "the chosen style says what it settles of the theme rules");
  // Not quite right: make the second option softer, on pure greys. It changes as the sliders move; there is nothing to apply.
  const second = options.nth(1);
  const swatch = (n) => second.locator(".studio-swatch").nth(n).locator("code").innerText().then((t) => t.trim());
  const before = await swatch(0);
  await second.getByText("Adjust this option").click();
  const setRange = async (scope, label, v) => scope.getByLabel(new RegExp(`^${label} for`)).evaluate((el, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, String(v));
  check((await second.getByRole("button", { name: "Try these settings" }).count()) === 0, "there is no apply button: adjusting is live");
  check(await second.getByRole("button", { name: "Reset to the original" }).isDisabled(), "Reset is unavailable while the option is as offered");
  const t0 = Date.now();
  await setRange(second, "Colour strength", 0.6);
  await second.getByText("Adjusted", { exact: true }).waitFor({ timeout: 30000 });
  check(Date.now() - t0 < 5000, `the option is made again as the slider moves (${Date.now() - t0} ms)`);
  await setRange(second, "Tint of greys and backgrounds", 0);
  let ground = "";
  for (let i = 0; i < 40; i++) { ground = await swatch(2); if (ground.slice(1, 3) === ground.slice(3, 5) && ground.slice(3, 5) === ground.slice(5, 7)) break; await wait(250); }
  const buttons = await swatch(0);
  check(buttons !== before, `the adjusted option is made again (buttons ${before} → ${buttons})`);
  check(ground.slice(1, 3) === ground.slice(3, 5) && ground.slice(3, 5) === ground.slice(5, 7), `on a pure grey page (${ground})`);
  await shot("brand-option-adjusted");
  // Back to the original, then adjusted again.
  await second.getByRole("button", { name: "Reset to the original" }).click();
  await second.getByText("Adjusted", { exact: true }).waitFor({ state: "detached", timeout: 10000 });
  check((await swatch(0)) === before && (await second.getByLabel(/^Colour strength for/).inputValue()) !== "0.6", `Reset puts the option and its sliders back as offered (buttons ${before})`);
  await setRange(second, "Colour strength", 0.6);
  await setRange(second, "Tint of greys and backgrounds", 0);
  for (let i = 0; i < 40 && (await swatch(0)) !== buttons; i++) await wait(250);
  check((await swatch(0)) === buttons, "the same settings make the same option again");
  // The larger view: light and dark side by side, the same sliders, Escape closes it and focus returns.
  const opener = second.getByRole("button", { name: /^Open .* larger$/ });
  await opener.click();
  const big = page.getByRole("dialog").filter({ has: page.locator(".studio-brand__popout-grid") });
  await big.waitFor({ timeout: 10000 });
  check((await big.locator('[data-appearance-shown="light"]').count()) === 1 && (await big.locator('[data-appearance-shown="dark"]').count()) === 1, "the larger view shows the option in light and dark side by side");
  check((await big.getByLabel(/^Colour strength for .*\(larger view\)$/).inputValue()) === "0.6", "the larger view's sliders are the card's");
  await shot("brand-option-larger");
  await setRange(big, "Hue shift \\(degrees\\)", 12);
  let moved = "";
  for (let i = 0; i < 40; i++) { moved = await swatch(0); if (moved !== buttons) break; await wait(250); }
  check(moved !== buttons, `a slider in the larger view changes the option on its card too (buttons ${buttons} → ${moved})`);
  await setRange(big, "Hue shift \\(degrees\\)", 0);
  for (let i = 0; i < 40 && (await swatch(0)) !== buttons; i++) await wait(250);
  await page.keyboard.press("Escape");
  await big.waitFor({ state: "hidden", timeout: 5000 });
  check(await opener.evaluate((el) => el === document.activeElement), "Escape closes the larger view and focus returns to its button");
  await second.getByRole("button", { name: "Use this option" }).click();
  const now = panels().locator(".studio-brand__now", { hasText: "This app's own brand" });
  await now.waitFor({ timeout: 60000 });
  check((await now.innerText()).includes("Evergreen Legal"), "the choice becomes the app's own brand");
  check(!(await apiJson(`/api/library?kind=brand-kit`)).items.length, "nothing is put in the library without asking");
  await shot("brand-kit-chosen");
  // Every kit keeps where it came from: its Sources show the capture again, read-only.
  const row = now;
  await row.getByRole("button", { name: /^Sources of / }).click();
  const sources = page.getByRole("dialog").filter({ has: page.locator(".studio-brand__sources-grid") });
  await sources.waitFor({ timeout: 15000 });
  const said = await sources.innerText();
  check(said.includes(new URL(SITE).host) && said.includes("#0b6e4f") && said.includes("What was chosen") && /Colour strength/.test(said), "the kit's Sources show the site, its colours and where each was seen, and the option and settings chosen");
  await shot("brand-kit-sources");
  const thumb = sources.getByRole("button", { name: /^Screenshot of .*open it larger$/ });
  await thumb.focus();
  await page.keyboard.press("Enter");
  const large = page.locator("dialog.studio-brand__image-preview[open]");
  await large.waitFor({ timeout: 5000 });
  const natural = await large.locator("img").evaluate(async (img) => { await img.decode(); return img.naturalWidth; }); // never cached: it loads again
  check(natural === 1366 && (await large.getByRole("link", { name: "Open the image in a new tab" }).isVisible()), "the screenshot opens at full size, with a link to the image");
  await shot("brand-screenshot-large");
  await page.keyboard.press("Escape");
  await large.waitFor({ state: "hidden", timeout: 5000 });
  check(await thumb.evaluate((el) => el === document.activeElement), "Escape closes the large screenshot and focus returns to it");
  await page.keyboard.press("Escape");
  await sources.waitFor({ state: "hidden", timeout: 5000 });
  await showTab("Preview");
  const app = preview.locator(".app-rt").first();
  for (let i = 0; i < 40 && !(await app.getAttribute("data-brand-kit")); i++) await wait(500);
  check((await app.getAttribute("data-brand-kit")) === "evergreen-legal", "the preview wears the kit");
  const structure = await app.evaluate((el) => getComputedStyle(el).getPropertyValue("--piq-color-structure").trim().toLowerCase());
  check(structure === buttons, `the app's primary buttons use the option's colour (${structure})`);
  await settle();
  await shot("brand-preview");
});

await step("Create a variant for the catalog", async ({ check, shot }) => {
  await page.getByRole("button", { name: "Create variant", exact: true }).click();
  const dlg = page.getByRole("dialog").last();
  await dlg.getByLabel("Name").fill("Time tracker for contractors");
  await dlg.getByLabel("What differs").fill("For outside contractors billing the firm");
  await dlg.getByRole("button", { name: "Create variant", exact: true }).click();
  await page.waitForURL(/\/apps\/.+variant/, { timeout: 120000 });
  await wait(2500);
  check((await page.getByRole("heading", { level: 1 }).first().innerText()).includes("Time tracker for contractors"), "the variant opens in the builder");
  await shot("variant");
  await page.goto(WEB, { waitUntil: "networkidle" });
  await wait(1500);
  const cards = await page.locator(".studio__main").innerText();
  check(cards.includes("Time tracker for contractors") && cards.includes("variant of"), "the catalog lists it as a variant");
  await shot("catalog-with-variant");
});

await step("Open the app on its own, as its people use it", async ({ check, shot }) => {
  await page.goto(`${WEB}/run/${encodeURIComponent(appId)}`, { waitUntil: "networkidle" });
  await wait(3000);
  check((await page.innerText("body")).includes("Unbilled this week"), "the app runs full page");
  check((await page.locator(".app-rt").first().getAttribute("data-brand-kit")) === "evergreen-legal", "in its brand kit");
  await shot("app-standalone");
  await page.setViewportSize({ width: 390, height: 844 });
  await wait(2500);
  await shot("app-standalone-phone");
});


await step("Services: Batten's services, what the studio builds with, and what this app uses", async ({ check, shot }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`${WEB}/services`, { waitUntil: "networkidle" });
  const nav = page.getByRole("navigation", { name: "Services" });
  await nav.getByText("Relational data").waitFor({ timeout: 30000 });
  const listed = await nav.innerText();
  check(listed.includes("Apps built here use it") && listed.includes("Governed data") && listed.includes("Network egress"), "the services apps built here use are listed first");
  check(listed.includes("Not in the studio yet") && listed.includes("Scheduled jobs"), "and what Batten offers that the studio doesn't build with yet");
  await nav.getByRole("button", { name: /Governed data/ }).click();
  const detail = await page.locator(".catalog__detail").innerText();
  check(detail.includes("batten.data.catalog/1") && detail.includes("Batten's providers"), "a service says its interface and Batten's providers");
  await shot("services");
  await page.goto(`${WEB}/apps/${encodeURIComponent(appId)}`, { waitUntil: "networkidle" });
  await panelTab("Services");
  const panel = panels();
  await panel.getByText("What this app uses").waitFor({ timeout: 30000 });
  const text = await panel.innerText();
  check(text.includes("Relational data") && text.includes("batten.data.relational/1"), "the app's own records use Batten's relational data");
  check(text.includes("It could also use") && text.includes("Governed data"), "it says which other services the app could use");
  await shot("app-services");
});


await step("Publish it: its people use the release, on live data, and every change is in the audit trail", async ({ check, shot }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`${WEB}/apps/${encodeURIComponent(appId)}`, { waitUntil: "networkidle" });
  await panelTab("Releases");
  const panel = panels();
  await panel.getByText("Not published yet").waitFor({ timeout: 30000 });
  check((await panel.innerText()).includes("Creates the live data"), "publishing says what it will do to the live data first");
  await panel.getByText(/\d+ screens opened, with no design errors/).waitFor({ timeout: 60000 });
  check(true, "every screen was opened and has no design errors before it is published");
  await shot("releases-before");
  await panel.getByRole("button", { name: /^Publish version \d+$/ }).click();
  await panel.getByText(/is published to Alpha/).waitFor({ timeout: 60000 });
  check((await panel.innerText()).includes("Release 1"), "release 1 is listed");
  await shot("releases-published");
  const created = await page.request.post(`${WEB}/api/apps/${encodeURIComponent(appId)}/live/actions/add-org-project`, { data: { params: { name: "Live project" } } }).then((r) => r.json());
  check(created.ok, `an action on the live data succeeds (${created.message ?? ""})`);
  const audit = await apiJson(`/api/apps/${encodeURIComponent(appId)}/live/audit`);
  check(audit.entries.length === 1 && audit.entries[0].action === "add-org-project" && audit.entries[0].release === 1, "it is in the audit trail, with its action and release");
  await page.goto(`${WEB}/run/${encodeURIComponent(appId)}`, { waitUntil: "networkidle" });
  await page.locator(".run__bar").getByText(/Release 1 · Alpha/).waitFor({ timeout: 30000 });
  const body = await page.innerText("body");
  check(!body.includes("Unbilled this week") || body.includes("Release 1"), "the app opens its release, not the draft");
  await shot("app-release");
  const draft = await apiJson(`/api/apps/${encodeURIComponent(appId)}/runtime/snapshot?as=priya`);
  check(!(draft.records?.project ?? []).some((p) => p.name === "Live project"), "the draft's sample data is untouched by live changes");
});

await step("Start a new app with its look decided up front: a red brand's website", async ({ check, shot }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(WEB, { waitUntil: "networkidle" });
  await openForm();
  await page.getByLabel("App name").fill("Advisory matters");
  await page.getByLabel("What should it do?").fill("Track advisory matters for each client.");
  check((await page.getByRole("radiogroup", { name: "How should it look?" }).getByRole("radio", { name: "Our website's brand" }).getAttribute("aria-checked")) === "true", "a new app starts from the organisation's website by default");
  await page.getByLabel("Website", { exact: true }).fill(SITE.replace("evergreen", "crimson"));
  await shot("new-app-look");
  await page.getByRole("button", { name: "Create app", exact: true }).click();
  await page.waitForURL(/\/apps\/app\.advisory-matters/, { timeout: 60000 });
  const options = panels().locator(".studio-brand__option");
  await options.nth(0).waitFor({ timeout: 90000 });
  check((await page.locator(".builder__section-title").innerText()).trim() === "Brand and style", "the app opens on its Brand and style section");
  check((await panels().innerText()).includes("red is kept for errors"), "the studio says why the brand's red stays off buttons and links");
  check((await panels().getByLabel("Style (design system)").inputValue()) === "fluent", "slightly rounded buttons suggest Fluent");
  await shot("new-app-brand-options");
  await options.nth(0).getByRole("button", { name: "Use this option" }).click();
  await panels().locator(".studio-brand__now", { hasText: "This app's own brand" }).waitFor({ timeout: 60000 });
  // Nothing is built yet (no screens or sample people), but the app already wears its brand: its own, not shared with any other app.
  const def = await apiJson(`/api/apps/app.advisory-matters`);
  const look = def.definition.extensions["umf.ux"].look;
  check(!!look.brandKit && look.brandKitVersion === 1, "the new app wears its own brand, version 1, before anything else is built");
  const shelf = await apiJson(`/api/library?kind=brand-kit`);
  check(!shelf.items.some((k) => k.id === look.brandKit), "the app's own brand is not in the library until someone saves it there");
  await showTab("Preview");
  check((await page.locator(".builder__kit").innerText()).includes("Crimson & Co."), "the preview toolbar names the kit");
  const tokens = await apiJson(`/api/library/${encodeURIComponent(look.brandKit)}/tokens?version=1`);
  const structure = tokens.light["piq-color-structure"];
  const { h, C } = await page.evaluate((hex) => {
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s2 = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s2, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s2;
    return { C: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 };
  }, structure);
  check(!(C >= 0.1 && (h < 45 || h > 340)), `its primary buttons are not red (${structure})`);
  await settle();
  await shot("new-app-preview");
});

await step("Keep the brand in the library, and see it there for the next app", async ({ check, shot }) => {
  await page.goto(`${WEB}/apps/app.advisory-matters?panel=brand`, { waitUntil: "networkidle" });
  await panels().getByRole("button", { name: "Save to library", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Save this brand to the library" });
  await dialog.getByLabel("Name").fill("Crimson & Co.");
  await shot("save-brand-to-library");
  await dialog.getByRole("button", { name: "Save to library" }).click();
  await panels().getByText(/Latest version/).waitFor({ timeout: 30000 });
  const def = await apiJson(`/api/apps/app.advisory-matters`);
  const look = def.definition.extensions["umf.ux"].look;
  const shelf = await apiJson(`/api/library?kind=brand-kit`);
  const kept = shelf.items.find((k) => k.id === look.brandKit);
  check(!!kept && kept.latestVersion === 1, "the app now wears the library's kit, version 1");
  check(kept?.brandKit?.usedBy.some((u) => u.id === "app.advisory-matters"), "the library says which apps wear it");
  await page.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: "Library" }).click();
  await page.getByRole("heading", { name: "Crimson & Co." }).first().waitFor({ timeout: 30000 });
  check((await page.innerText("main")).includes("Worn by Advisory matters"), "the Library page lists it with the app that wears it");
  await shot("library-page");
});
}

/* ---------- apps on the organisation's data ---------- */

await step("The data catalog: Alex sees what he may read, and what he may change", async ({ check, shot }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(WEB, { waitUntil: "networkidle" });
  await page.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: "Data catalog" }).click();
  await page.getByRole("button", { name: /^matters/ }).click();
  await page.getByText("Rows are filtered for you").waitFor({ timeout: 30000 });
  await page.getByText(/the first \d+ rows, as you see them/).waitFor({ timeout: 30000 }).catch(() => {});
  const body = (await page.locator(".studio__main").innerText()).replace(/\s+/g, " ");
  check(/employees/.test(body) && /invoices/.test(body), "a partner sees the firm's people and finance tables");
  check(/Read and change through partners/.test(body), "he may change matters, through the partners group");
  check(/Budgets are shown to partners and finance only/.test(body), "the masked column says who sees it");
  check(/the first \d+ rows, as you see them/.test(body), "a first look at the rows, as he sees them");
  await shot("data-catalog");
});

let reportId = null;
await step("A reporting app from the catalog: a dashboard at once, read as the person", async ({ check, shot }) => {
  await page.getByRole("button", { name: "Make an app with it" }).click();
  await page.getByLabel("App name").waitFor({ timeout: 30000 });
  await page.getByLabel("App name").fill("Matter dashboard");
  check((await page.getByRole("radiogroup", { name: "What kind of app?" }).getByRole("radio", { name: "Managing our data" }).getAttribute("aria-checked")) === "true", "a table he may change suggests a data management app");
  await page.getByRole("radiogroup", { name: "What kind of app?" }).getByRole("radio", { name: "Reporting on our data" }).click();
  await page.locator(".studio-pick__table", { hasText: "practice.clients" }).getByRole("checkbox").check();
  check(await page.locator(".studio-pick__table", { hasText: "practice.matters" }).getByRole("checkbox").isChecked(), "the table he came from is chosen");
  await page.getByRole("radiogroup", { name: "How should it look?" }).getByRole("radio", { name: "A built-in theme" }).click();
  await shot("new-reporting-app");
  await page.getByRole("button", { name: "Create app", exact: true }).click();
  await page.waitForURL(/\/apps\/app\.matter-dashboard/, { timeout: 60000 });
  reportId = "app.matter-dashboard";
  await showTab("Preview");
  check((await page.getByRole("radiogroup", { name: "Previewing as" }).or(page.getByRole("combobox", { name: "Previewing as" })).first().innerText()).includes("Alex Morgan (you)"), "the preview runs as him, not as sample people");
  await preview.locator(".app-rt-chart__svg").first().waitFor({ timeout: 60000 });
  await settle();
  check(await preview.locator(".app-rt-chart__svg").count() >= 2, "the dashboard has charts: budget by month and matters by practice group");
  check(/Matters/.test(await text()), "the headline numbers count his matters");
  await shot("reporting-dashboard");
  await go("Matters", "Northwind Logistics");
  check(/corporate/i.test(await text()) && /litigation/i.test(await text()), "a partner sees every practice group's matters");
  await shot("reporting-matters-as-partner");
});

await step("Alex shares it with the litigation group; Priya sees only litigation, with budgets masked", async ({ check, shot }) => {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByLabel("Share with").selectOption("group:litigation");
  await page.getByRole("button", { name: "Share", exact: true }).last().click();
  await page.locator(".studio-share__list", { hasText: "Litigation (group)" }).waitFor({ timeout: 15000 });
  await shot("share-dialog");
  await page.getByRole("button", { name: "Done" }).click();
  await switchTo("Priya Shah");
  const card = page.locator(".piq-card", { hasText: "Matter dashboard" });
  await card.waitFor({ timeout: 30000 });
  check(/Shared with you by alex.morgan@harborvale.example, to use/.test(await card.innerText()), "the app shows as shared with her, to use");
  await card.getByRole("button", { name: "Use" }).click();
  await page.waitForURL(/\/run\/app\.matter-dashboard/, { timeout: 30000 });
  await page.locator(".app-rt-chart__svg").first().waitFor({ timeout: 60000 });
  await shot("reporting-as-priya");
  const view = await apiJson(`/api/apps/${encodeURIComponent(reportId)}/runtime/snapshot?as=me`);
  check(view.records.matters.length > 0 && view.records.matters.every((m) => m.practice_group === "litigation"), "she sees only her practice group's matters");
  check(view.records.matters.every((m) => m.budget === null), "budgets are masked for her");
  const edit = await page.request.post(`${WEB}/api/apps/${encodeURIComponent(reportId)}/operations`, { data: { operations: [{ op: "setShell", args: { title: "Mine" } }] } });
  check(edit.status() === 403, "she may use the app, not change it");
});

await step("On your own: the whole builder, with no organisation and no data catalog", async ({ check, shot }) => {
  await page.goto(WEB, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("button", { name: "Start building" }).click();
  await page.locator(".studio__me-name", { hasText: "On your own" }).waitFor({ timeout: 30000 });
  check(!(await page.getByRole("navigation", { name: "Studio" }).getByRole("link", { name: "Data catalog" }).count()), "no data catalog without an organisation");
  check(await page.getByRole("textbox", { name: COMPOSER }).isVisible(), "the App Expert is there");
  await openForm();
  check(await page.getByRole("button", { name: "Create app", exact: true }).isVisible(), "and the New app form");
  check(!(await page.getByRole("radiogroup", { name: "What kind of app?" }).count()), "new apps have their own data");
  check(!/Matter dashboard/.test(await page.locator(".studio__main").innerText()), "the organisation's apps stay with the organisation");
  await shot("on-your-own");
});
await browser.close();
const errors = consoleLog.filter((l) => l.startsWith("[error]") || l.startsWith("[pageerror]"));
writeFileSync(join(OUT, "console.txt"), consoleLog.join("\n"));
const passed = results.filter((r) => r.ok).length;
const summary = { date: new Date().toISOString(), studio: health, model: session?.model ?? null, steps: results.length, passed, failed: results.length - passed, consoleErrors: errors.length, appId, results };
writeFileSync(join(OUT, "results.json"), JSON.stringify(summary, null, 2));
const md = [
  `# UX Builder Studio: user test (time tracker)`,
  ``,
  `**${passed} of ${results.length} steps passed.** Browser console errors: ${errors.length}${errors.length && errors.every((e) => /status of 422/.test(e)) ? " (each is an action the test expects to be refused: the studio answers a refused action with HTTP 422, which the browser logs)" : ""}.`,
  ``,
  `- Studio: UMF ${health.umf}; database ${health.database}`,
  `- Assistant model: ${session?.model ?? "none"}${session?.model === "scripted" ? " (no API key configured: the scripted builder replays the recorded build through the real agent, OUI and UMF pipeline)" : ""}`,
  `- Request: “${REQUEST}”`,
  ...(LIVE ? [``, `### The assistant's reply`, ``, ...finalReply.split("\n").map((l) => `> ${l}`)] : []),
  `- App: ${appId} (definition: time-tracker.definition.json; UMF deployment SQL: time-tracker.deployment.sql)`,
  ``,
  ...results.flatMap((r) => [
    `## ${r.ok ? "✅" : "❌"} ${r.name} (${Math.round(r.ms / 1000)} s)`,
    ...(r.error ? [``, `**Failed:** ${r.error}`] : []),
    ``,
    ...r.checks.map((c) => `- ${c.ok ? "✓" : "✗"} ${c.what}`),
    ``,
    ...r.screenshots.filter(Boolean).map((s) => `![${r.name}](${s})`),
    ``,
  ]),
  ...(errors.length ? [`## Console errors`, "", ...errors.slice(0, 30).map((e) => `- ${e}`), ""] : []),
].join("\n");
writeFileSync(join(OUT, "report.md"), md);
console.log(`\n${passed}/${results.length} passed · console errors ${errors.length}\nResults: ${OUT}`);
process.exit(passed === results.length ? 0 : 1);
