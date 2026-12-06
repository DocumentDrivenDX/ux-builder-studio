// Renders website/static/img/og.png (1200x630) from og-card.html. Slack and most
// unfurlers ignore SVG, so the card is a PNG. Run: node website/scripts/og-image.mjs
import { chromium } from "playwright";
import { fileURLToPath } from "node:url";
import path from "node:path";
const here = path.dirname(fileURLToPath(import.meta.url));
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.goto("file://" + path.join(here, "og-card.html"));
await p.evaluate(() => document.fonts.ready);
await p.waitForTimeout(500);
await p.screenshot({ path: path.join(here, "../static/img/og.png") });
await b.close();
