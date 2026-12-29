/* Audit an app from its definition alone: every screen, opened as someone who may see
   it, checked by ux-builder's audit (@ux-builder/audit) at phone and desktop width, in
   light and dark.

     const report = await auditApp(definition);
     report.screens    what was opened, and as whom
     report.notOpened  screens nobody in the sample data can open, with why
     report.findings   [{ severity, rule, title, message, fix, screens, seen, count }]

   An error is something people can't use: a screen that doesn't open, or a rule the
   audit holds as an error (contrast, the theme not applied). The rest are warnings. */
import { audit } from "@ux-builder/audit";
import { rules } from "@ux-builder/ui/blueprint";
import { chromium } from "playwright";
import { LANES, launchOptions } from "./browser.mjs";
import { serveApp } from "./page.mjs";
import { addressOf, visitsFor } from "./visits.mjs";

export { serveApp, visitsFor, addressOf };

const WIDTHS = [390, 1280];
const READY = ".app-rt-screen:not([aria-busy])";
const TITLES = new Map(rules.map((r) => [r.id, r.title]));

/* Every screen opens: it is shown (not an error page, not a fault) and nothing is thrown.
   The audit measures what is on the page, so it can't say that by itself. */
async function openAll(visits, url) {
  const browser = await chromium.launch(launchOptions());
  const failed = new Map();
  try {
    const queue = [...visits];
    await Promise.all(Array.from({ length: LANES }, async () => {
      for (let v = queue.shift(); v; v = queue.shift()) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
        const thrown = [];
        page.on("pageerror", (e) => thrown.push(e.message));
        try {
          await page.goto(url(v));
          await page.waitForSelector(READY, { timeout: 15_000 });
          const shown = await page.evaluate(() => {
            const at = document.querySelector("[data-piq-screen]");
            const fault = document.querySelector("[data-app-fault]");
            return { screen: at?.getAttribute("data-piq-screen") ?? null, fault: fault?.getAttribute("data-app-fault") ?? null };
          });
          if (shown.fault) failed.set(v, shown.fault);
          else if (shown.screen !== v.screen) failed.set(v, "it did not open");
          else if (thrown.length) failed.set(v, thrown[0]);
        } catch (e) {
          failed.set(v, thrown[0] ?? String(e.message).split("\n")[0]);
        } finally { await page.close(); }
      }
    }));
  } finally { await browser.close(); }
  return failed;
}

export async function auditApp(definition, { widths = WIDTHS, appearances = ["light", "dark"], out = null } = {}) {
  const started = Date.now();
  const { visits, notOpened } = await visitsFor(definition);
  const theme = definition.extensions?.["umf.ux"]?.look?.theme ?? "plain";
  // A brand kit's colours are the host's to give (AppView's tokens), so they aren't on this page; the kit's own checks measure them.
  const contrast = !definition.extensions?.["umf.ux"]?.look?.brandKit;
  const served = await serveApp(definition);
  try {
    const url = (v) => addressOf(served.url, v);
    const failed = await openAll(visits, url);
    const byUrl = new Map(visits.map((v) => [url(v), v]));
    const good = visits.filter((v) => !failed.has(v)).map(url);
    const lanes = Array.from({ length: Math.min(LANES, good.length) }, (_, i) => good.filter((_, j) => j % LANES === i));
    const reports = await Promise.all(lanes.map((urls, i) =>
      audit({ urls, themes: [theme], appearances, widths, modalities: ["responsive-web"], contrast, wait: READY, launch: launchOptions(), cwd: import.meta.dirname, out: out ? `${out}/${i + 1}` : null })));

    /* The same thing on several elements or screens is one finding, with where it was seen (sizes and ratios aside). */
    const merged = new Map();
    const add = (f, screen, seen) => {
      const key = [f.severity, f.rule, f.message.replace(/\d+(\.\d+)?/g, "0")].join("|");
      const m = merged.get(key) ?? merged.set(key, { ...f, screens: [], seen: [], count: 0 }).get(key);
      if (!m.screens.includes(screen)) m.screens.push(screen);
      for (const s of seen) if (!m.seen.includes(s)) m.seen.push(s);
      m.count++;
    };
    for (const [v, why] of failed) add({ severity: "error", rule: "screen.opens", title: "Every screen opens", message: `${v.screen} can't be shown to ${v.person}: ${why}`, fix: "Fix what the message names, then look at the screen in the preview.", selector: null }, v.screen, []);
    for (const f of reports.flatMap((r) => r.findings)) {
      if (f.severity === "info") continue;
      const id = f.ruleId ?? f.rule;
      add({ severity: f.severity, rule: id, title: TITLES.get(id) ?? id, message: f.message, fix: f.fix ?? null, selector: f.selector ?? f.rule_selector ?? null }, byUrl.get(f.url)?.screen ?? "", (f.runs ?? []).map((r) => r.replace(/^[^/]*\//, "")));
    }
    const findings = [...merged.values()].sort((a, b) => (a.severity === b.severity ? b.screens.length - a.screens.length : a.severity === "error" ? -1 : 1));
    const count = (s) => findings.filter((f) => f.severity === s).length;
    return { theme, widths, appearances, screens: visits, notOpened, errors: count("error"), warnings: count("warning"), findings, ms: Date.now() - started };
  } finally { await served.close(); }
}
