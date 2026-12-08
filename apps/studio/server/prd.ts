/* The app's requirements document (a HELIX PRD) as a file: Markdown, the
   document as @ux-builder/app-definition writes it (prdMarkdown), and PDF,
   that Markdown printed by the studio's browser in the app's own look.

   The PDF is the Markdown, never a second telling of it: what one says the
   other says. Nothing in the document runs when it is printed: the page has
   no scripts, any HTML in the app's text is shown as text, and it may not
   load anything from anywhere. */

import { Marked } from "marked";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import { launchBrowser } from "./brand/capture.js";
import { kitTokens } from "./brand/routes.js";
import { getAsset } from "./library.js";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/* Markdown to HTML, with any HTML in it shown as text. */
const marked = new Marked({
  gfm: true,
  renderer: { html: ({ text }: { text: string }) => esc(text) },
});

export type DocumentStyle = { accent: string; text: string; muted: string; body: string; heading: string };
const PLAIN: DocumentStyle = {
  accent: "#1f5f8b",
  text: "#1d232a",
  muted: "#5b6570",
  body: `"Inter", "Segoe UI", system-ui, -apple-system, sans-serif`,
  heading: `"Inter", "Segoe UI", system-ui, -apple-system, sans-serif`,
};
const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|oklch\([^)]*\)|hsla?\([^)]*\))$/i;
const FONT = /^[\w\s"',.-]+$/;

/* The document in the app's look: its brand kit's accent, text colours and fonts (light), else a plain one. */
export function documentStyle(doc: AppDefinition): DocumentStyle {
  const look = (doc.extensions as any)?.["umf.ux"]?.look ?? {};
  const kit = typeof look.brandKit === "string" ? getAsset(look.brandKit) : null;
  if (!kit) return PLAIN;
  let t: Record<string, string>;
  try { t = kitTokens(kit, look.brandKitVersion ?? null).light; } catch { return PLAIN; }
  const pick = (name: string, ok: RegExp, fallback: string) => (typeof t[name] === "string" && ok.test(t[name].trim()) ? t[name].trim() : fallback);
  return {
    accent: pick("piq-color-accent", COLOUR, PLAIN.accent),
    text: pick("piq-color-text", COLOUR, PLAIN.text),
    muted: pick("piq-color-text-muted", COLOUR, PLAIN.muted),
    body: pick("piq-font-body", FONT, PLAIN.body),
    heading: pick("piq-font-heading", FONT, PLAIN.heading),
  };
}

/* The Markdown as a page to print: its front matter left out (it is for tools), the rest as written. */
export function documentHtml(markdown: string, { title, style = PLAIN }: { title: string; style?: DocumentStyle }) {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, "");
  const s = style;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
  @page { size: Letter; margin: 22mm 18mm 20mm; }
  html { color: ${s.text}; font-family: ${s.body}; font-size: 10.5pt; line-height: 1.5; }
  body { margin: 0; }
  h1, h2, h3 { font-family: ${s.heading}; line-height: 1.25; break-after: avoid; }
  h1 { font-size: 22pt; margin: 0 0 6pt; padding-bottom: 8pt; border-bottom: 3pt solid ${s.accent}; }
  h1 + p em { display: block; font-size: 12pt; color: ${s.muted}; font-style: normal; margin-bottom: 6pt; }
  h2 { font-size: 15pt; color: ${s.accent}; margin: 22pt 0 6pt; padding-bottom: 3pt; border-bottom: 0.75pt solid #d6dbe0; }
  h3 { font-size: 11.5pt; margin: 14pt 0 4pt; }
  p, ul, ol { margin: 0 0 7pt; }
  li { margin: 2pt 0; }
  blockquote { margin: 8pt 0 12pt; padding: 6pt 10pt; border-left: 3pt solid ${s.accent}; background: #f4f6f8; color: ${s.muted}; font-size: 9.5pt; }
  blockquote p { margin: 0; }
  table { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-size: 9pt; break-inside: auto; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th { text-align: left; font-weight: 600; background: #eef1f4; border-bottom: 1pt solid #c4ccd4; }
  th, td { padding: 4pt 6pt; vertical-align: top; border-bottom: 0.5pt solid #dde2e7; }
  code { font-size: 9pt; }
  em { color: ${s.muted}; }
  strong { font-weight: 600; }
  del { color: ${s.muted}; }
  input[type=checkbox] { margin: 0 4pt 0 0; }
</style></head>
<body>${marked.parse(body, { async: false }) as string}</body></html>`;
}

/* The page printed to PDF, with the app's name at the top of each page and its number at the foot. */
export async function documentPdf(html: string, { title }: { title: string }): Promise<Buffer> {
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    const small = `font-family: system-ui, sans-serif; font-size: 7.5pt; color: #6b747d; width: 100%; padding: 0 18mm;`;
    return await page.pdf({
      format: "Letter",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: `<div style="${small} text-align: right;">${esc(title)}</div>`,
      footerTemplate: `<div style="${small} text-align: center;"><span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
      tagged: true,
      outline: true,
    });
  } finally {
    await browser.close().catch(() => {});
  }
}
