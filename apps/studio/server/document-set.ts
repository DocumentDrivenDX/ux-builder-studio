/* A document set: a .zip of a folder of documents (the composer zips a
   folder, or files a message couldn't take one by one), given to the App
   Expert as one file. Its text is an index, then every document after it:

     Document set "PulseReach": 51 documents, …
     Read these first:  - 00-discover/product-vision.md: "…" (from 4210, 8,402 characters)
     All documents:     - …
     Left out:          - a picture, a file it can't read
     === 00-discover/product-vision.md ===
     …

   A message gives the App Expert the index alone (a read that starts in the
   index stops at its end), so a large set costs a message only its index;
   the App Expert then reads the documents it needs with attachment_read,
   from the offsets the index gives, up to what one reply may read
   (agent/reading.ts: more than the largest set). */

import { unzipSync } from "fflate";
import { SET_MAX_DOCUMENTS, SET_MAX_TEXT_CHARS, kindOf, mediaTypeOf, readableInSet } from "../src/attachment-types.js";

/** Entries a .zip may have at all, and the bytes its documents may unpack to: a guard against a zip bomb. */
const MAX_ENTRIES = 5_000;
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
/** How many documents the index names to read first. */
const FIRST = 5;

export type SetRefusal = { message: string };
export type DocumentText = (path: string, mediaType: string, bytes: Buffer) => Promise<string>;
export type DocumentSet = { name: string; text: string; indexChars: number; documents: number; leftOut: number };

const refusal = (message: string): SetRefusal => ({ message });
export const isSetRefusal = (e: unknown): e is SetRefusal => !!e && typeof e === "object" && typeof (e as any).message === "string" && !(e instanceof Error);

const clean = (s: string) => s.replace(/[\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim();
const n = (x: number) => x.toLocaleString("en-US");

/** A document's title: its front matter's title, else its first heading, else nothing. */
export function titleOf(text: string) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const fm = front && /^title:\s*["']?(.+?)["']?\s*$/m.exec(front[1]);
  if (fm) return clean(fm[1]).slice(0, 120);
  const h = /^#{1,2}\s+(.+)$/m.exec(text);
  return h ? clean(h[1].replace(/[*_`]/g, "")).slice(0, 120) : "";
}

/* What to read first: a vision, then requirements, then a feature list, then a readme or index. */
const FIRST_KINDS: RegExp[] = [
  /(^|\/)[^/]*vision[^/]*$/i,
  /(^|\/)(prd|product[-_ ]requirements?|requirements?)\.[a-z]+$/i,
  /(^|\/)[^/]*(feature[-_ ]?(registry|list|index)|features)\.[a-z]+$/i,
  /(^|\/)(readme|index|overview)\.[a-z]+$/i,
];
const firstRank = (path: string) => { const i = FIRST_KINDS.findIndex((re) => re.test(path)); return i < 0 ? 99 : i; };

/** The common folder every path starts with, if there is one. */
function commonFolder(paths: string[]) {
  const first = paths[0]?.split("/") ?? [];
  if (first.length < 2) return "";
  const top = first[0];
  return paths.every((p) => p.startsWith(top + "/")) ? top : "";
}

/** Build a set from a .zip's bytes: its documents' text through `textOf`, an index, and the text the model reads. */
export async function buildDocumentSet(zipName: string, bytes: Uint8Array, textOf: DocumentText): Promise<DocumentSet> {
  // What's in it, from its central directory, before anything is unpacked.
  const entries: { name: string; size: number }[] = [];
  let unpacking = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        if (f.name.endsWith("/")) return false;
        entries.push({ name: f.name, size: f.originalSize });
        if (entries.length > MAX_ENTRIES) throw refusal(`That .zip has more than ${n(MAX_ENTRIES)} files; a document set takes at most ${SET_MAX_DOCUMENTS} documents.`);
        const path = f.name.replace(/\\/g, "/");
        if (!readableInSet(path) || f.originalSize > MAX_DOCUMENT_BYTES) return false;
        unpacking += f.originalSize;
        if (unpacking > MAX_UNPACKED_BYTES) throw refusal(`That .zip's documents unpack to more than ${MAX_UNPACKED_BYTES / (1024 * 1024)} MB; a document set takes about ${Math.round(SET_MAX_TEXT_CHARS / 1000)} KB of text.`);
        return true;
      },
    });
  } catch (e) {
    if (isSetRefusal(e)) throw e;
    throw refusal("The studio couldn't open that .zip. Zip the folder again, or attach the folder itself.");
  }

  const visible = entries.filter((e) => !e.name.replace(/\\/g, "/").split("/").some((p) => p.startsWith(".") || p === "__MACOSX"));
  const top = commonFolder(visible.map((e) => e.name.replace(/\\/g, "/")));
  const rel = (p: string) => { const s = p.replace(/\\/g, "/"); return clean(top ? s.slice(top.length + 1) : s); };
  const leftOut: { path: string; why: string }[] = [];
  for (const e of visible) {
    if (files[e.name]) continue;
    const path = rel(e.name);
    const kind = kindOf(mediaTypeOf(path, null));
    leftOut.push({ path, why: kind === "image" ? "a picture" : e.size > MAX_DOCUMENT_BYTES ? "over 10 MB" : "a kind of file it can't read" });
  }

  const docs: { path: string; title: string; text: string }[] = [];
  for (const [name, data] of Object.entries(files)) {
    const path = rel(name);
    try {
      const text = (await textOf(path, mediaTypeOf(path, null), Buffer.from(data))).trim();
      if (!text) { leftOut.push({ path, why: "empty" }); continue; }
      docs.push({ path, title: titleOf(text), text });
    } catch (e: any) {
      leftOut.push({ path, why: String(e?.message ?? "it couldn't be read").replace(/^That file is /, "").replace(/\.$/, "").slice(0, 120) });
    }
  }
  if (!docs.length) throw refusal("That .zip has no documents the App Expert can read: it reads text and Markdown, PDFs, Word and Excel files.");
  if (docs.length > SET_MAX_DOCUMENTS) throw refusal(`That document set has ${docs.length} documents; a set takes at most ${SET_MAX_DOCUMENTS}. Attach the part that matters for this app (for a HELIX project: its discover and frame documents).`);
  const chars = docs.reduce((t, d) => t + d.text.length, 0);
  if (chars > SET_MAX_TEXT_CHARS) throw refusal(`That document set has ${n(chars)} characters of text; a set takes at most ${n(SET_MAX_TEXT_CHARS)} (about ${n(SET_MAX_TEXT_CHARS / 4)} tokens). Attach the part that matters for this app (for a HELIX project: its discover and frame documents).`);

  docs.sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  leftOut.sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  const setName = clean(zipName.replace(/\.zip$/i, "")) || top || "Documents";
  const sections = docs.map((d) => `\n\n=== ${d.path} ===\n${d.text}`);

  // The index names where each document starts, so its length depends on itself: settle it.
  const indexFor = (start: number) => {
    const at: number[] = [];
    let o = start;
    for (const s of sections) { at.push(o); o += s.length; }
    const line = (i: number) => `- ${docs[i].path}${docs[i].title ? `: "${docs[i].title.replace(/"/g, "'")}"` : ""} (from ${at[i]}, ${n(sections[i].length)} characters)`;
    const first = docs.map((d, i) => ({ i, r: firstRank(d.path) })).filter((x) => x.r < 99).sort((a, b) => a.r - b.r || a.i - b.i).slice(0, FIRST);
    return [
      `Document set "${setName}": ${docs.length} documents, ${n(chars)} characters of text.`,
      "This first part is the set's index; the documents follow it, in the order below. Read a document with attachment_read from its offset: a read from there gives it and the documents after it, up to the read's limit (20,000 characters). One reply can usually read the whole set: ask for several parts in one step, and read all of it before you plan an app from it.",
      ...(first.length ? ["", "Read these first:", ...first.map((x) => line(x.i))] : []),
      "", "All documents:", ...docs.map((_, i) => line(i)),
      ...(leftOut.length ? ["", `Left out (${leftOut.length}; the App Expert can't read these):`, ...leftOut.map((l) => `- ${l.path}: ${l.why}`)] : []),
    ].join("\n");
  };
  // Offsets only grow as the index does, so this settles in a step or two.
  let index = indexFor(0);
  for (let i = 0; i < 8 && indexFor(index.length).length !== index.length; i++) index = indexFor(index.length);
  index = indexFor(index.length);
  const text = index + sections.join("");
  return { name: `${setName} (${docs.length} documents)`, text, indexChars: index.length, documents: docs.length, leftOut: leftOut.length };
}
