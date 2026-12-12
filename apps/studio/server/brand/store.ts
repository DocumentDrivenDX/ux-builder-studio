/* Brand captures, as files under apps/studio/.data/brand/captures
   (STUDIO_DATA_DIR/brand).

   A capture is one reading of a website: its screenshot, its logo, what was
   found, and the options made from it. A brand kit is the option a person
   chose: its content (KitContent) is kept as a versioned item, the app's own
   until someone saves it to the library (../library.ts). An app wears a kit
   at a version (umf.ux look.brandKit, brandKitVersion); the kit's tokens are
   composed when the app is shown. */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "../files.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrandAnalysis } from "./analyse.js";
import type { Finding } from "./checks.js";
import type { BrandDoc } from "./tokens.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = () => join(process.env.STUDIO_DATA_DIR ?? join(here, "..", "..", ".data"), "brand");
const ID = /^[a-z0-9-]{1,80}$/;

export type CaptureRecord = {
  id: string;
  /** Who made it (their email): it is theirs alone. Captures from before they had owners have none. */
  owner?: string;
  /** Where the brand came from: a website, or a logo file. */
  source?: "website" | "logo";
  url: string;
  finalUrl: string;
  title: string;
  siteName: string | null;
  capturedAt: string;
  /** The stored screenshot's height in px (the page from the top, at most 2000); older captures kept only the first screen. */
  screenshotHeight?: number;
  hasLogo: boolean;
  /** The logo's file type (a website's logo is always a PNG screenshot). */
  logoType?: "png" | "svg";
  analysis: BrandAnalysis;
};

/* What a brand kit is, at one version. */
export type KitContent = {
  source: { url: string; title: string; captureId: string } | null;
  designSystem: string;
  /** The option chosen: settings are the engine settings it was made with (kits made before they were kept have none; they are worked out again from the capture). */
  option: { id: string; title: string; description: string; strategy: string; settings?: Record<string, number>; adjusted?: Record<string, number> };
  brand: BrandDoc & { generation?: unknown };
  colours: Array<{ hex: string; sources: string[] }>;
  findings: Finding[];
};

const write = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2));
  renameSync(tmp, file);
};
const read = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8"));
const safe = (id: string) => { if (!ID.test(id)) throw new Error(`Invalid id ${id}`); return id; };

export const captureDir = (id: string) => join(root(), "captures", safe(id));
export const newId = () => randomUUID().slice(0, 8);

export function saveCapture(rec: CaptureRecord, files: { screenshot: Buffer | null; logo: Buffer | null }) {
  const dir = captureDir(rec.id);
  try {
    if (files.screenshot) write(join(dir, "screenshot.png"), files.screenshot);
    if (files.logo) write(join(dir, `logo.${rec.logoType ?? "png"}`), files.logo);
    write(join(dir, "capture.json"), rec);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true }); // all of a capture is kept, or none of it
    throw e;
  }
}
export function getCapture(id: string): CaptureRecord | null {
  if (!ID.test(id)) return null;
  const file = join(captureDir(id), "capture.json");
  return existsSync(file) ? read<CaptureRecord>(file) : null;
}
export function captureFile(id: string, name: "screenshot.png" | "logo.png" | "logo.svg") {
  if (!ID.test(id)) return null;
  const file = join(captureDir(id), name);
  return existsSync(file) ? file : null;
}
