/* The brand API: capture a website's brand, see the palette options for a
   design system, and make a brand kit's content from the option chosen.
   Kits themselves are versioned items (../library.ts): an app's own, or the
   library's; this module also says what one is (its summary, sources, tokens
   and DTCG export) at a version. Everything runs locally; the only network
   request is the browser opening the website.

   Only builders capture, and a capture is its maker's own: anyone else is
   told there is none, as they are for one that doesn't exist. Whoever may see
   a kit made from one sees where it came from through the kit
   (/api/library/<id>/sources), not through the capture. */

import { readFileSync } from "node:fs";
import type express from "express";
import { type NextFunction, type Request, type Response } from "express";
import { mayOpenUnowned } from "../account.js";
import { AppError } from "../apps.js";
import { userOf, type User } from "../auth.js";
import { scopeLabel, versionOf, type Asset } from "../library.js";
import { analyseCapture, analyseLogo } from "./analyse.js";
import { capture, CaptureError, rasteriseSvg } from "./capture.js";
import { toDtcg } from "./dtcg.js";
import { LIMITS } from "./guard.js";
import { adjustOption, adjustRanges, paletteOptions, type Adjustment } from "./options.js";
import { captureFile, getCapture, newId, saveCapture, type CaptureRecord, type KitContent } from "./store.js";
import { DESIGN_SYSTEMS, resolveBoth, type Resolved } from "./tokens.js";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown> | unknown) => (req: Request, res: Response, next: NextFunction) => Promise.resolve().then(() => fn(req, res)).catch(next);
const isDesignSystem = (v: unknown): v is string => DESIGN_SYSTEMS.some((d) => d.name === v);

const builder = (req: Request) => {
  const u = userOf(req);
  if (!u.builder) throw new AppError(403, "NOT_A_BUILDER", "Only studio builders may read a website's or a logo's brand");
  return u;
};
/* The capture, if it is this person's (one from before captures had owners: a chosen admin's). */
const ownCapture = (u: User, id: unknown): CaptureRecord => {
  const rec = getCapture(String(id ?? ""));
  if (!rec || !(u.solo || (rec.owner ? rec.owner.toLowerCase() === u.email.toLowerCase() : mayOpenUnowned(u)))) throw new AppError(404, "CAPTURE_NOT_FOUND", `There is no capture ${id}`);
  return rec;
};

/* One capture at a time: each starts a browser. A few may wait; more are asked to come back. */
let queue: Promise<unknown> = Promise.resolve();
let inLine = 0;
const serial = <T>(fn: () => Promise<T>) => {
  if (inLine > LIMITS.waiting) throw new AppError(429, "CAPTURES_BUSY", "The studio is reading several brands already. Try again in a minute");
  inLine++;
  const next = queue.then(fn, fn).finally(() => { inLine--; });
  queue = next.catch(() => {});
  return next;
};

/* "Acme | Legal software for…" → "Acme"; a logo file is named after the file. */
const nameOf = (rec: CaptureRecord) => rec.source === "logo"
  ? rec.title
  : (rec.siteName ?? rec.title.split(/\s+[|–—·:-]\s+/)[0] ?? rec.title).trim() || new URL(rec.finalUrl).hostname;

function captureView(rec: CaptureRecord, designSystem?: string) {
  const ds = isDesignSystem(designSystem) ? designSystem : rec.analysis.style.designSystem;
  const { options, notes, styles } = paletteOptions(rec.analysis, ds);
  const logoFile = rec.logoType === "svg" ? "logo.svg" : "logo.png";
  return {
    id: rec.id, source: rec.source ?? "website", url: rec.url, finalUrl: rec.finalUrl, title: rec.title, name: nameOf(rec), capturedAt: rec.capturedAt,
    screenshot: rec.source === "logo" ? null : `/api/brand/captures/${rec.id}/screenshot.png`, screenshotHeight: rec.source === "logo" ? null : rec.screenshotHeight ?? 900, logo: rec.hasLogo ? `/api/brand/captures/${rec.id}/${logoFile}` : null,
    analysis: rec.analysis, designSystem: ds, options, styles, adjustable: adjustRanges(), notes: [...rec.analysis.warnings, ...notes],
  };
}

export async function captureBrand(owner: string, url: string, designSystem?: string) {
  const rec = await serial(async () => {
    const cap = await capture(url);
    const analysis = await analyseCapture(cap);
    const r: CaptureRecord = { id: newId(), owner, source: "website", url: cap.url, finalUrl: cap.finalUrl, title: cap.facts.title, siteName: cap.facts.siteName, capturedAt: new Date().toISOString(), screenshotHeight: cap.screenshotHeight, hasLogo: !!cap.logo, analysis };
    saveCapture(r, { screenshot: cap.screenshot, logo: cap.logo });
    return r;
  });
  return captureView(rec, designSystem);
}

/* A brand from a logo file the person gives (SVG or PNG, at most 2 MB). */
export async function logoBrand(owner: string, filename: string, bytes: Buffer, designSystem?: string) {
  const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isSvg = !isPng && /<svg[\s>]/i.test(bytes.subarray(0, 4096).toString("utf8"));
  if (!isPng && !isSvg) throw new AppError(400, "LOGO_UNSUPPORTED", "The logo must be an SVG or PNG file");
  if (bytes.length > 2 * 1024 * 1024) throw new AppError(413, "LOGO_TOO_LARGE", "The logo is larger than 2 MB");
  const measured = isSvg ? await (async () => serial(() => rasteriseSvg(bytes)))().catch(() => bytes) : bytes;
  const analysis = await analyseLogo(new Uint8Array(measured));
  const title = filename.replace(/\.(svg|png)$/i, "").replace(/[-_]+/g, " ").replace(/\blogo\b/i, "").trim() || "Brand";
  const r: CaptureRecord = { id: newId(), owner, source: "logo", url: `file:${filename}`, finalUrl: `file:${filename}`, title, siteName: null, capturedAt: new Date().toISOString(), hasLogo: true, logoType: isSvg ? "svg" : "png", analysis };
  saveCapture(r, { screenshot: null, logo: bytes });
  return captureView(r, designSystem);
}

/* A brand kit at one version, as the studio shows it: what it looks like, where it is kept, its versions (onlyThis: for someone who sees it only through an app that wears it, this one) and the apps wearing it. */
export type UsedBy = Array<{ id: string; name: string; version: number | null; release?: number }>;
export function kitSummary(a: Asset, version?: number | null, usedBy: UsedBy = [], onlyThis = false) {
  const v = versionOf(a, version);
  const k = v.content as KitContent;
  const light = (k.brand?.appearances as any)?.light?.color ?? {};
  return {
    id: a.id, name: a.name, description: a.description, version: v.version, latestVersion: onlyThis ? v.version : a.versions[a.versions.length - 1].version,
    versions: a.versions.filter((x) => !onlyThis || x === v).map((x) => ({ version: x.version, at: x.at, by: x.by, note: x.note ?? null })),
    scope: a.scope, kept: scopeLabel(a.scope), madeIn: a.madeIn ?? null, createdAt: a.createdAt, createdBy: a.createdBy,
    source: k.source, designSystem: k.designSystem, option: k.option,
    swatches: { structure: light.structure?.$value, accent: light.accent?.$value, ground: light.ground?.$value, surface: light.surface?.$value },
    colours: k.colours, findings: k.findings, usedBy,
  };
}

/* A brand kit's content from a capture's option (adjusted, if asked). */
export function kitContent(u: User, { captureId, optionId, designSystem, adjust }: { captureId: unknown; optionId: unknown; designSystem: unknown; adjust?: unknown }): { content: KitContent; name: string } {
  const rec = ownCapture(u, captureId);
  if (!isDesignSystem(designSystem)) throw new AppError(400, "DESIGN_SYSTEM_UNKNOWN", `Choose a design system: ${DESIGN_SYSTEMS.map((d) => d.name).join(", ")}`);
  const { options } = paletteOptions(rec.analysis, designSystem);
  let option = options.find((o) => o.id === optionId);
  if (!option) throw new AppError(404, "OPTION_NOT_FOUND", `There is no option ${optionId}; options: ${options.map((o) => o.id).join(", ")}`);
  if (adjust && typeof adjust === "object" && Object.keys(adjust).length) {
    try { option = adjustOption(rec.analysis, designSystem, option.id, adjust as Adjustment); }
    catch (e: any) { throw new AppError(422, "ADJUST_FAILED", String(e?.message ?? e)); }
  }
  return {
    name: nameOf(rec),
    content: {
      source: { url: rec.finalUrl, title: rec.title, captureId: rec.id },
      designSystem,
      option: { id: option.id, title: option.title, description: option.description, strategy: option.strategy, settings: option.settings, ...(option.adjusted ? { adjusted: option.adjusted } : {}) },
      brand: option.brand,
      colours: rec.analysis.colours.map((c) => ({ hex: c.hex, sources: c.sources.map((s) => s.label) })),
      findings: option.findings,
    },
  };
}

/* Where a kit came from and what was chosen from it: the capture (read-only),
   the option, design system and engine settings. The capture is the record
   of the brand's origin; it is kept even when its kit is removed. */
export function kitSources(a: Asset, version?: number | null, usedBy: UsedBy = [], onlyThis = false) {
  const kit = versionOf(a, version).content as KitContent;
  const rec = kit.source ? getCapture(kit.source.captureId) : null;
  let settings = kit.option.settings ?? null;
  let notes: string[] = [];
  if (rec) {
    try {
      const { options, notes: n } = paletteOptions(rec.analysis, kit.designSystem);
      notes = [...rec.analysis.warnings, ...n];
      if (!settings) settings = kit.option.adjusted && Object.keys(kit.option.adjusted).length
        ? adjustOption(rec.analysis, kit.designSystem, kit.option.id, kit.option.adjusted as Adjustment).settings
        : options.find((o) => o.id === kit.option.id)?.settings ?? null;
    } catch { /* the settings can't be worked out again; the kit's colours are still its own */ }
  }
  const logoFile = rec?.logoType === "svg" ? "logo.svg" : "logo.png";
  const at = (file: string) => `/api/library/${a.id}/sources/${file}?version=${versionOf(a, version).version}`;
  const screenshot = rec && rec.source !== "logo" && captureFile(rec.id, "screenshot.png") ? at("screenshot.png") : null;
  const logo = rec?.hasLogo && captureFile(rec.id, logoFile) ? at(logoFile) : null;
  const missing = !kit.source ? "This kit has no recorded source."
    : !rec ? `The capture this kit was made from (${kit.source.captureId}) is no longer in the studio's data folder, so its screenshot and findings can't be shown. The kit's own colours are unaffected.`
    : rec.source !== "logo" && !screenshot ? "The capture's screenshot file is missing from the studio's data folder." : null;
  return {
    kit: kitSummary(a, version, usedBy, onlyThis),
    chosen: { option: { id: kit.option.id, title: kit.option.title, description: kit.option.description, strategy: kit.option.strategy }, designSystem: kit.designSystem, settings, adjusted: kit.option.adjusted ?? null, findings: kit.findings },
    capture: rec ? {
      id: rec.id, source: rec.source ?? "website", url: rec.url, finalUrl: rec.finalUrl, title: rec.title, name: nameOf(rec), capturedAt: rec.capturedAt,
      screenshot, screenshotHeight: screenshot ? rec.screenshotHeight ?? 900 : null, logo,
      colours: rec.analysis.colours, fonts: rec.analysis.fonts, style: rec.analysis.style, notes,
    } : null,
    missing,
  };
}

/* A capture's pictures. */
export const CAPTURE_FILES = ["screenshot.png", "logo.png", "logo.svg"] as const;
type CaptureFile = (typeof CAPTURE_FILES)[number];
function sendCaptureFile(res: Response, captureId: string, name: CaptureFile) {
  const file = captureFile(captureId, name);
  if (!file) return res.status(404).end();
  // A person's SVG is shown as an image only: nothing in it may run, even opened directly.
  if (name.endsWith(".svg")) res.set("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  // Never kept by the browser or anything between: who may see it can change.
  // Sent from memory, not sendFile: the data folder (.data) is a dot-folder, which sendFile refuses.
  res.type(name.endsWith(".svg") ? "image/svg+xml" : "png").set("cache-control", "no-store").send(readFileSync(file));
}
export const sendKitSource = (res: Response, a: Asset, version: number | null, name: CaptureFile) =>
  sendCaptureFile(res, (versionOf(a, version).content as KitContent).source?.captureId ?? "", name);

/* A kit's provenance, as it travels in its DTCG file. */
export function kitProvenance(a: Asset, version?: number | null) {
  const v = versionOf(a, version);
  const kit = v.content as KitContent;
  const s = kitSources(a, v.version);
  return {
    source: s.capture ? (s.capture.source === "logo" ? { logoFile: s.capture.url.replace(/^file:/, "") } : { url: s.capture.url, finalUrl: s.capture.finalUrl }) : kit.source ? { url: kit.source.url } : null,
    title: s.capture?.title ?? kit.source?.title ?? null,
    capturedAt: s.capture?.capturedAt ?? null,
    captureId: kit.source?.captureId ?? null,
    option: { id: kit.option.id, strategy: kit.option.strategy, title: kit.option.title },
    designSystem: kit.designSystem,
    settings: s.chosen.settings,
    adjusted: kit.option.adjusted ?? null,
    kit: { id: a.id, name: a.name, version: v.version, at: v.at },
  };
}

/* A kit's tokens for both appearances, at a version (versions never change, so they are kept once made). */
const tokenCache = new Map<string, Resolved>();
export function kitTokens(a: Asset, version?: number | null) {
  const v = versionOf(a, version);
  const kit = v.content as KitContent;
  const key = `${a.id}:${v.version}:${v.hash}`;
  if (!tokenCache.has(key)) tokenCache.set(key, resolveBoth(kit.brand, kit.designSystem));
  return tokenCache.get(key)!;
}

/* The kit as a DTCG design tokens file, with where it came from. */
export function kitDtcg(a: Asset, version?: number | null) {
  const v = versionOf(a, version);
  return toDtcg({ ...(v.content as KitContent), name: a.name }, kitProvenance(a, v.version));
}

export function mountBrand(app: express.Express) {
  app.get("/api/brand/design-systems", (_req, res) => { res.json({ designSystems: DESIGN_SYSTEMS }); });

  app.post("/api/brand/captures", wrap(async (req, res) => {
    const u = builder(req);
    const { url, designSystem } = req.body ?? {};
    try {
      res.status(201).json(await captureBrand(u.email, String(url ?? ""), designSystem));
    } catch (e) {
      if (e instanceof CaptureError) throw new AppError(e.code === "SITE_UNREACHABLE" || e.code === "SITE_BLOCKED" ? 502 : e.code === "SITE_TOO_SLOW" ? 504 : e.code === "BROWSER_UNAVAILABLE" ? 503 : 400, e.code, e.message);
      throw e;
    }
  }));
  app.get("/api/brand/captures/:id", wrap((req, res) => {
    res.json(captureView(ownCapture(userOf(req), req.params.id), typeof req.query.designSystem === "string" ? req.query.designSystem : undefined));
  }));
  for (const name of CAPTURE_FILES) app.get(`/api/brand/captures/:id/${name}`, wrap((req, res) => sendCaptureFile(res, ownCapture(userOf(req), req.params.id).id, name)));
  app.post("/api/brand/captures/logo", wrap(async (req, res) => {
    const u = builder(req);
    const { filename, data, designSystem } = req.body ?? {};
    if (typeof data !== "string" || !data) throw new AppError(400, "LOGO_REQUIRED", "Give the logo file");
    res.status(201).json(await logoBrand(u.email, String(filename ?? "logo"), Buffer.from(data.replace(/^data:[^,]*,/, ""), "base64"), designSystem));
  }));
  app.post("/api/brand/captures/:id/adjust", wrap((req, res) => {
    const rec = ownCapture(userOf(req), req.params.id);
    const { optionId, designSystem, adjust } = req.body ?? {};
    if (!isDesignSystem(designSystem)) throw new AppError(400, "DESIGN_SYSTEM_UNKNOWN", `Choose a design system: ${DESIGN_SYSTEMS.map((d) => d.name).join(", ")}`);
    try {
      res.json(adjustOption(rec.analysis, designSystem, String(optionId ?? ""), (adjust ?? {}) as Adjustment));
    } catch (e: any) {
      throw new AppError(422, "ADJUST_FAILED", String(e?.message ?? e));
    }
  }));
}
