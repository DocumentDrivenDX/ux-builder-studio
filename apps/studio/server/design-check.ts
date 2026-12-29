/* The design check: ux-builder's audit on an app's own screens, before people get them.

   It is the headless audit (packages/app-audit), run beside this server in a process
   of its own: it opens every screen on the app's sample data, in light and dark, on a
   phone and a desktop. The studio only asks for it, keeps the answer for each
   definition, and says it: in the Rules panel, to the App Expert (check-design) and
   before publishing, where an error stops the release.

   It needs a browser, and the page it opens the app on: built for each app with bun, or
   in a deployed studio built ahead for any app (scripts/design-check-bundle.mjs). A studio
   without them (STUDIO_BROWSER=none, or one deployed without the audit) says the check is
   off, and publishing goes on without it. */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { constants, setPriority } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { bundledChromium } from "./browser.js";

export type DesignFinding = { severity: "error" | "warning"; rule: string; title: string; message: string; fix: string | null; screens: string[]; seen: string[]; count: number; whose: "app" | "studio" };
export type DesignReport = { theme: string; screens: Array<{ screen: string; person: string }>; notOpened: Array<{ screen: string; why: string }>; errors: number; warnings: number; findings: DesignFinding[]; ms: number };
export type DesignCheck = { status: "off" | "failed"; why: string } | { status: "running" } | { status: "done"; report: DesignReport };

// About 10 seconds on a laptop; a deployed studio has less to run it on.
const TIME_LIMIT = 240_000;
const KEEP = 30;
type Run = (definition: AppDefinition) => Promise<DesignReport>;
let run: Run | null = null;
let off = "This studio doesn't check screens.";
const kept = new Map<string, { now: DesignCheck; ends: Promise<DesignCheck> }>();
let last: Promise<unknown> = Promise.resolve();

/* What decides how the screens look: everything but the backlog. */
function keyOf(definition: AppDefinition) {
  const d = structuredClone(definition) as any;
  if (d.extensions?.["umf.app"]) delete d.extensions["umf.app"].backlog;
  return createHash("sha256").update(JSON.stringify(d)).digest("hex");
}

/* The audit in its own process, with only the environment it needs (never the studio's keys). */
const audited = (cli: string): Run => (definition) => new Promise((ok, no) => {
  const browser = bundledChromium();
  const page = process.env.STUDIO_DESIGN_CHECK_PAGE;
  const env: Record<string, string> = Object.fromEntries(["PATH", "HOME", "TMPDIR", "LANG", "PLAYWRIGHT_BROWSERS_PATH"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  if (browser) env.APP_AUDIT_BROWSER = JSON.stringify(browser);
  if (page) env.APP_AUDIT_PAGE = resolve(page);
  const child = spawn(process.execPath, [cli, "-", "--json"], { env, stdio: ["pipe", "pipe", "pipe"] });
  // People using the studio come first: it shares this machine with it.
  try { if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it runs as it is */ }
  let out = "", err = "";
  const stop = () => child.kill();
  process.once("exit", stop);
  const timer = setTimeout(() => { child.kill(); no(new Error(`it took over ${TIME_LIMIT / 1000} seconds`)); }, TIME_LIMIT);
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
  child.stdin.on("error", () => {});
  child.on("error", no);
  child.on("close", (code) => {
    clearTimeout(timer);
    process.off("exit", stop);
    // 0 and 1 are answers (without and with errors); anything else is a check that didn't happen.
    if (code !== 0 && code !== 1) return no(new Error(err.trim().split("\n").at(-1) || `it stopped (${code})`));
    try { ok(JSON.parse(out)); } catch { no(new Error("its answer could not be read")); }
  });
  child.stdin.end(JSON.stringify(definition));
});

/** Turn the check on (main.ts). `with` replaces the audit, for tests; null turns it off. */
export function startDesignCheck(options: { with?: Run | null } = {}) {
  kept.clear();
  run = null;
  if (options.with !== undefined) { run = options.with; return; }
  if (process.env.STUDIO_BROWSER === "none") { off = "This studio has no browser to open the app's screens with."; return; }
  try { run = audited(join(dirname(createRequire(import.meta.url).resolve("@ux-builder/app-audit/package.json")), "src", "cli.mjs")); }
  catch { off = "This studio was deployed without the design check."; }
}

/* Whose it is to fix: what the definition decides is the app's; how a widget is drawn is the studio's. */
const APP_FAMILIES = new Set(["nav", "screen", "flow", "action", "emphasis", "modal"]);
const whoseIs = (f: { rule: string }) => (APP_FAMILIES.has(f.rule.split(".")[0]) ? "app" as const : "studio" as const);

function start(definition: AppDefinition) {
  const key = keyOf(definition);
  const found = kept.get(key);
  if (found) return found;
  const go = run!;
  // One at a time: each opens several browser pages.
  const mine = last.then(() => go(definition));
  last = mine.catch(() => {});
  const entry = { now: { status: "running" } as DesignCheck, ends: null as unknown as Promise<DesignCheck> };
  entry.ends = mine.then(
    (r): DesignCheck => ({ status: "done", report: { ...r, findings: r.findings.map((f) => ({ ...f, whose: whoseIs(f) })) } }),
    // Asked again, it tries again.
    (e: Error): DesignCheck => { kept.delete(key); return { status: "failed", why: `The design check could not run: ${e.message}` }; },
  ).then((r) => (entry.now = r));
  kept.set(key, entry);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
  return entry;
}

/** The check as it is now, started when it hasn't been; `ended` runs once it finishes, if it is still running. */
export function designCheck(definition: AppDefinition, ended?: () => void): DesignCheck {
  if (!run) return { status: "off", why: off };
  const e = start(definition);
  if (e.now.status === "running" && ended) void e.ends.then(ended);
  return e.now;
}

/** The check, waited for. */
export async function designChecked(definition: AppDefinition): Promise<DesignCheck> {
  return run ? start(definition).ends : { status: "off", why: off };
}

/** Why the design check stops this version being published, if it does. */
export function designBlocks(check: DesignCheck): string[] {
  if (check.status !== "done" || !check.report.errors) return [];
  const errors = check.report.findings.filter((f) => f.severity === "error");
  return [`Its screens have ${errors.length} design error${errors.length === 1 ? "" : "s"}: ${errors.slice(0, 5).map((f) => `${f.message} (${f.screens.slice(0, 3).join(", ")})`).join("; ")}`];
}
