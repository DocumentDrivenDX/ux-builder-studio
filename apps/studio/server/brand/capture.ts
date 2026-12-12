/* Capturing a website for its brand, on this machine: a headless Chromium
   (Playwright) opens the page at desktop size, accepts a cookie banner if one
   is in the way, reads what the CSS says (page-facts.ts), screenshots the
   first screen (what the colours are measured on) and the logo on its own,
   then scrolls the page to load what loads lazily and keeps a longer
   screenshot of it, at most SHOT_MAX px tall, as the record of what was
   seen. Nothing is sent to any other service, and the browser's only way to
   the network is guard.ts: websites on the public internet, nothing else. */

import type { chromium as Chromium } from "playwright";
import { resolve } from "node:path";
import { LIMITS, startGuard, type Guard } from "./guard.js";
import { PAGE_FACTS, type PageFacts } from "./page-facts.js";

export type Capture = {
  url: string;
  finalUrl: string;
  facts: PageFacts;
  manifest: { themeColor: string | null; backgroundColor: string | null } | null;
  /** The page from the top, at most SHOT_MAX px tall: the record of what was seen. */
  screenshot: Buffer;
  screenshotHeight: number;
  /** The first screen only (VIEWPORT): what the colours are measured on, so results don't depend on how long the page is. */
  firstScreen: Buffer;
  logo: Buffer | null;
  warnings: string[];
};

export class CaptureError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export const VIEWPORT = { width: 1366, height: 900 };
export const SHOT_MAX = 2000;

/* A website address people type: example.com, www.example.com/about or a full URL. */
export function normaliseUrl(input: string) {
  const raw = String(input ?? "").trim();
  if (!raw) throw new CaptureError("URL_REQUIRED", "Give the website's address");
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try { url = new URL(withScheme); } catch { throw new CaptureError("URL_INVALID", `${raw} is not a website address`); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new CaptureError("URL_INVALID", "Only http and https addresses can be read");
  return url.toString();
}

const ACCEPT = /^(accept|accept all|accept all cookies|allow all|allow all cookies|agree|i agree|got it|ok|okay)$/i;
const hexOf = (v: unknown) => (typeof v === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()) ? v.trim().toLowerCase() : null);

/* Many sites turn away a browser that says it is headless (Akamai, Cloudflare
   and the like answer "Access Denied" or a challenge page). So the studio
   uses Chromium's full headless mode and presents itself as the Chrome it
   is, minus the "Headless" in its user agent; if the site still refuses,
   it tries the Google Chrome installed on this machine. A page that is
   still a refusal is reported as one, never analysed as the brand. */
const BLOCKED_TITLE = /^(access denied|forbidden|attention required|just a moment|request blocked|pardon our interruption|are you a (human|robot)|security check|403 forbidden|blocked|robot or human\??|captcha)/i;
const BLOCKED_TEXT = /(access denied|you don't have permission to access|request (was )?blocked|verify (that )?you are (a )?human|checking your browser|enable javascript and cookies to continue|unusual traffic|bot detection|reference #[0-9a-f.]+)/i;
type Attempt = { name: string; launch: NonNullable<Parameters<typeof Chromium.launch>[0]> };
const ATTEMPTS: Attempt[] = [
  { name: "Chromium", launch: { headless: true, channel: "chromium" } },
  { name: "Google Chrome", launch: { headless: true, channel: "chrome" } },
];

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof Chromium.launch>>["newPage"]>>;

/* Why a loaded page is a refusal, not the site: its status, title or (for a short page) its text. */
async function refusal(page: Page, status: number | undefined) {
  const title = (await page.title().catch(() => "")).trim();
  const text = String(await page.evaluate("document.body ? document.body.innerText.slice(0, 2000) : ''").catch(() => ""));
  if (status && status >= 400) return `it answered ${status}${title ? ` (“${title}”)` : ""}`;
  if (BLOCKED_TITLE.test(title)) return `it showed “${title}”`;
  if (text.length < 600 && BLOCKED_TEXT.test(text)) return `it showed a page that blocks automated browsers`;
  return null;
}

/* Playwright, loaded when a capture needs it: a studio deployed without a
   browser (a Databricks App) still starts, and says why it cannot read a
   website; a logo or image file still works there, except an SVG one. */
const NO_BROWSER = "This studio has no browser to read websites with (it is not installed where the studio runs). Start from the organisation's logo or another image file instead.";

/* Where the studio has no system browser (a Databricks App), a self-contained
   Chromium build, unpacked at deploy time (deploy/databricks/install.mjs) into
   STUDIO_CHROMIUM_DIR with its own libraries and fonts. */
function bundledChromium(): Attempt | null {
  const dir = process.env.STUDIO_CHROMIUM_DIR ? resolve(process.env.STUDIO_CHROMIUM_DIR) : null;
  if (!dir) return null;
  return {
    name: "Chromium (bundled)",
    launch: {
      executablePath: `${dir}/chromium`,
      headless: true,
      // No GPU where the studio runs: software rendering.
      args: ["--disable-dev-shm-usage", "--disable-gpu", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
      env: {
        LD_LIBRARY_PATH: [`${dir}/lib`, `${dir}/swiftshader`, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"),
        FONTCONFIG_PATH: `${dir}/fonts`,
      },
    },
  };
}

async function browserKit(): Promise<typeof Chromium> {
  if (process.env.STUDIO_BROWSER === "none") throw new CaptureError("BROWSER_UNAVAILABLE", NO_BROWSER);
  try {
    return (await import("playwright")).chromium;
  } catch {
    try {
      return (await import("playwright-core")).chromium as unknown as typeof Chromium;
    } catch {
      throw new CaptureError("BROWSER_UNAVAILABLE", NO_BROWSER);
    }
  }
}

/* What every browser here starts with. Its traffic goes through the guard, this
   machine's own addresses included (a browser skips its proxy for those unless
   told not to); what can't go through a proxy (looking names up, calls' UDP,
   QUIC) is off. It isn't given the studio's environment, which holds secrets. */
const ENV = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "XDG_RUNTIME_DIR", "FONTCONFIG_PATH", "FONTCONFIG_FILE", "LD_LIBRARY_PATH"];
const SAFE_ARGS = [
  "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
  // The full browser and its headless shell name this setting differently.
  "--webrtc-ip-handling-policy=disable_non_proxied_udp", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--disable-quic",
  "--disable-blink-features=AutomationControlled",
];

type Opened = { name: string; browser: Awaited<ReturnType<typeof Chromium.launch>>; guard: Guard; close(): Promise<void> };
type Kit = Pick<typeof Chromium, "launch">;

async function open(chromium: Kit, { name, launch }: Attempt, chromiumSandbox: boolean): Promise<Opened> {
  const guard = await startGuard();
  try {
    const browser = await chromium.launch({
      ...launch, chromiumSandbox, timeout: 30_000,
      proxy: { server: guard.url, bypass: "<-loopback>", username: guard.username, password: guard.password },
      // Without a sandbox, the page's scripts aren't compiled to machine code: the part most break-outs go through.
      args: [...(launch.args ?? []), ...SAFE_ARGS, ...(chromiumSandbox ? [] : ["--js-flags=--jitless"])],
      env: { ...Object.fromEntries(ENV.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))), ...launch.env } as Record<string, string>,
    });
    // The connections first: a browser still waiting on a site closes at once.
    return { name, browser, guard, close: async () => { await guard.close(); await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 10_000).unref())]); } };
  } catch (e) {
    await guard.close();
    throw e;
  }
}

/* A developer's own machine, by the sign-in modes that only work there. Anything else is deployed. */
const ownMachine = () => process.env.NODE_ENV !== "production" && !process.env.STUDIO_CHROMIUM_DIR && process.env.STUDIO_BROWSER !== "sandboxed"
  && ["none", "local", "databricks-cli"].includes(process.env.STUDIO_AUTH ?? "none");

/* The browsers that start, one after another (each is the caller's to close).
   Each runs in its own sandbox, which keeps a page that takes it over away
   from the studio. Where none can (many containers don't allow one), a
   deployed studio has no browser, and says so. On a developer's own machine
   it goes on without, and the log says that. STUDIO_BROWSER=sandboxed holds
   there too. */
export async function* browsers(chromium: Kit, attempts: Attempt[]): AsyncGenerator<Opened> {
  let started = false, why = "";
  for (const sandbox of ownMachine() ? [true, false] : [true]) {
    for (const attempt of attempts) {
      const opened = await open(chromium, attempt, sandbox).catch((e: Error) => { why = e.message.split("\n")[0]; return null; });
      if (!opened) continue;
      started = true;
      if (!sandbox) console.warn(`brand capture: ${attempt.name} can't make its sandbox on this machine, so it runs without one`);
      yield opened;
    }
    if (started) return;
  }
  if (ownMachine()) throw new CaptureError("BROWSER_UNAVAILABLE", `The studio could not start its browser (${why}). Run npm run setup once.`);
  console.warn(`brand capture is off: no browser starts in a sandbox here (${why})`);
  throw new CaptureError("BROWSER_UNAVAILABLE", "This studio can't read websites: its browser needs a sandbox to open other people's pages safely, and could not start in one where the studio runs. Start from the organisation's logo or another image file instead.");
}
const candidates = (own: Attempt[]) => { const bundled = bundledChromium(); return bundled ? [bundled, ...own] : own; };

export async function capture(input: string, { timeoutMs = 30000 } = {}): Promise<Capture> {
  const url = normaliseUrl(input);
  const host = new URL(url).hostname;
  const chromium = await browserKit();
  let current: Opened | null = null, late = false;
  const read = async () => {
    const refusals: string[] = [];
    for await (const opened of browsers(chromium, candidates(ATTEMPTS))) {
      current = opened;
      try {
        if (late) break;
        const result = await readPage(opened, url, timeoutMs);
        if (!("refused" in result)) return result;
        refusals.push(`${opened.name}: ${result.refused}`);
      } finally {
        await opened.close();
      }
    }
    throw new CaptureError("SITE_BLOCKED", `${host} turned the studio's browser away (${refusals.join("; ")}). Some sites block automated browsers. Try another page of the site, or start from the organisation's logo file instead.`);
  };
  const reading = read();
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      late = true;
      const tooSlow = () => reject(new CaptureError("SITE_TOO_SLOW", `${host} took longer than ${Math.round(LIMITS.captureMs / 1000)} seconds to read. Try another page of the site, or start from the organisation's logo file instead.`));
      // The next reading starts only once this one's browser is gone.
      reading.then(tooSlow, tooSlow);
      void current?.close();
    }, LIMITS.captureMs);
  });
  return Promise.race([reading.catch((e) => { if (late) return limit; throw e; }), limit]).finally(() => clearTimeout(timer));
}

async function readPage({ browser, guard }: Opened, url: string, timeoutMs: number): Promise<Capture | { refused: string }> {
  const warnings: string[] = [];
  // The browser's own user agent, without "Headless": the same Chrome, as a person's would say.
  const probe = await browser.newPage();
  const userAgent = String(await probe.evaluate("navigator.userAgent")).replace(/HeadlessChrome/g, "Chrome");
  await probe.close();
  const context = await browser.newContext({ acceptDownloads: false, viewport: VIEWPORT, deviceScaleFactor: 1, colorScheme: "light", locale: "en-US", userAgent, extraHTTPHeaders: { "accept-language": "en-US,en;q=0.9" } });
  const page = await context.newPage();
  // The site being opened, followed through its redirects.
  let at = url;
  page.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) at = r.url(); });
  let status: number | undefined, failed: string | null = null;
  try {
    status = (await page.goto(url, { waitUntil: "load", timeout: timeoutMs }))?.status();
  } catch (e: any) {
    failed = String(e?.message ?? e).split("\n")[0];
  }
  const problem = guard.problem(new URL(at).hostname);
  if (problem?.notPublic) throw new CaptureError("ADDRESS_NOT_PUBLIC", `${new URL(at).hostname} is not on the public internet, and the studio reads public websites only. Start from the organisation's logo file instead.`);
  if (problem || failed) throw new CaptureError("SITE_UNREACHABLE", `Could not open ${url}: ${problem?.message ?? failed}`);
  // A challenge page ("Just a moment…") often clears itself in a few seconds.
  for (let i = 0; i < 8 && /^(just a moment|checking your browser|please wait)/i.test(await page.title().catch(() => "")); i++) {
    await page.waitForTimeout(1000);
    status = 200;
  }
  const refused = await refusal(page, status);
  if (refused) return { refused };
  await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => warnings.push("The page kept loading; it was read after 6 seconds."));
  // A consent banner covers the page and would colour the screenshot.
  const consent = page.getByRole("button", { name: ACCEPT }).first();
  if (await consent.isVisible().catch(() => false)) await consent.click({ timeout: 2000 }).catch(() => {});
  await page.evaluate("document.fonts && document.fonts.ready").catch(() => {});
  await page.waitForTimeout(500);

  const facts = (await page.evaluate(PAGE_FACTS)) as PageFacts;
  const firstScreen = await page.screenshot({ type: "png" });
  let logo: Buffer | null = null;
  if (facts.logo.found) logo = await page.locator("[data-studio-logo]").first().screenshot({ omitBackground: true, timeout: 5000 }).catch(() => null);
  if (!logo) warnings.push("No logo was found in the page's header; colours come from the page and its CSS.");

  // Down the page a screen at a time, so lazily loaded images and sections appear, then back to the top for the longer screenshot.
  const pageHeight = Number(await page.evaluate("Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)").catch(() => VIEWPORT.height)) || VIEWPORT.height;
  for (let y = VIEWPORT.height / 2; y < Math.min(pageHeight, SHOT_MAX); y += VIEWPORT.height / 2) {
    await page.evaluate(`window.scrollTo(0, ${y})`).catch(() => {});
    await page.waitForTimeout(250);
  }
  await page.evaluate("window.scrollTo(0, 0)").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(300);
  const tall = Number(await page.evaluate("Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0)").catch(() => pageHeight)) || pageHeight;
  const screenshotHeight = Math.max(1, Math.min(Math.round(tall), SHOT_MAX));
  const screenshot = await page.screenshot({ type: "png", fullPage: true, clip: { x: 0, y: 0, width: VIEWPORT.width, height: screenshotHeight } })
    .catch(() => null) ?? firstScreen;
  const shotHeight = screenshot === firstScreen ? Math.min(VIEWPORT.height, screenshotHeight) : screenshotHeight;

  let manifest: Capture["manifest"] = null;
  if (facts.manifestHref) { // asked for by Playwright, not the page, through the same guard
    const res = await page.request.get(facts.manifestHref, { timeout: 5000 }).catch(() => null);
    const m = res?.ok() ? await res.json().catch(() => null) : null;
    if (m) manifest = { themeColor: hexOf(m.theme_color), backgroundColor: hexOf(m.background_color) };
  }
  if (guard.overLimit()) warnings.push(`The site sends more than ${Math.round(LIMITS.bytes / 1048576)} MB; only that much of it was read.`);
  return { url, finalUrl: page.url(), facts, manifest, screenshot, screenshotHeight: shotHeight, firstScreen, logo, warnings };
}

/* An SVG logo drawn in the browser (as an image, so nothing in it runs) and
   returned as a PNG, so its colours are measured by the area they cover, as
   ux-builder's theme builder does, not by how often the markup names them. */
export async function rasteriseSvg(svg: Buffer, size = 480): Promise<Buffer> {
  const chromium = await browserKit();
  const { value: opened } = await browsers(chromium, candidates([{ name: "Chromium", launch: { headless: true } }, ...ATTEMPTS])).next();
  const { browser } = opened;
  try {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<html><body style="margin:0;background:transparent"><img id="logo" style="max-width:${size}px;max-height:${size}px;width:${size}px;height:auto" src="data:image/svg+xml;base64,${svg.toString("base64")}"></body></html>`);
    const img = page.locator("#logo");
    await img.evaluate((el: any) => (el.complete ? null : new Promise((r) => { el.onload = r; el.onerror = r; })));
    return await img.screenshot({ omitBackground: true, timeout: 5000 });
  } finally {
    await opened.close();
  }
}
