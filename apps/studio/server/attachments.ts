/* The files a person gives the App Expert: each one uploaded into its
   conversation's file area, checked, and kept with what the model is given
   of it. OUI owns how a file travels (by reference, never its bytes, on a
   message and a turn), what the model is given and the attachment tools
   (attachment_list, attachment_view, attachment_read); the studio is the
   platform under it:

   - the record of each file (its name, checked type, size, who attached it
     and whether it was removed) is the conversation's own, kept with its
     messages (conversations.ts);
   - its bytes, and what the model is given, are objects in the studio's
     object storage (objects.ts; on Databricks a Unity Catalog volume):
       conversations/<conversation>/<file>/original
       conversations/<conversation>/<file>/model      a picture's rendition
       conversations/<conversation>/<file>/text       a document's text
   - the worker reads them through the AttachmentStore here, which checks on
     every call that the file is the turn's own conversation's and person's.

   What the model is given of each kind:
   - a picture: a rendition at most 1,568 px on its longest edge and 1 MB,
     PNG when it has transparency, else JPEG (OUI's MODEL_IMAGE_* limits);
   - a PDF: its text (pdfAsDocument stays off until a provider eval passes);
   - a Word file: its text; an Excel file: each sheet as CSV under its name;
   - text: the file's own text (it must be UTF-8);
   - a document set (a .zip of a folder): its index, then each document's
     text (document-set.ts); a message gives the index, and a read that
     starts in it stops at its end.

   Files are not scanned for malware here (no file is ever pending): they are
   read by the studio's own parsers and given to the model as text or a
   re-encoded picture, never served to another person. */

import { randomBytes } from "node:crypto";
import sharp, { type Metadata } from "sharp";
import type { AttachmentRef } from "@ouispec/agent-core";
import type { AttachmentContent, AttachmentLoadAs, AttachmentOwner, AttachmentStore } from "@ouispec/agent-worker";
import { DOCX, STUDIO_ATTACHMENT_LIMITS, XLSX, isDocumentSetUpload, kindOf, mediaTypeOf, overloadReason, unreadableReason } from "../src/attachment-types.js";
import { buildDocumentSet, isSetRefusal } from "./document-set.js";
import { conversations, ConversationError, type FileRecord } from "./agent/conversations.js";
import { objectStore, sha256Of, StorageError } from "./objects.js";

export const LIMITS = STUDIO_ATTACHMENT_LIMITS;
const MODEL_EDGE = 1568;
const MODEL_BYTES = 1024 * 1024;

const prefixOf = (conversationId: string, fileId: string) => `conversations/${conversationId}/${fileId}`;
const newId = () => `f_${randomBytes(12).toString("base64url")}`;

export const refOf = (r: FileRecord): AttachmentRef => ({
  id: r.id, name: r.name, mediaType: r.mediaType, kind: r.kind, bytes: r.bytes,
  ...(r.width ? { width: r.width, height: r.height } : {}),
  ...(r.pages ? { pages: r.pages } : {}),
  ...(r.removed ? { removed: true } : {}),
});

const refuse = (message: string, status = 422) => new ConversationError(status, "FILE_REFUSED", message);
/* A parser's own failure, for the server's log (never the person's message: it may quote the file). */
const unreadable = (what: string, e: unknown, message: string) => {
  console.warn(`attachments: ${what} could not be read: ${String((e as any)?.message ?? e).slice(0, 200)}`);
  return refuse(message);
};

/* ---------- checking and making what the model is given ---------- */

const startsWith = (b: Uint8Array, ...bytes: number[]) => bytes.every((x, i) => b[i] === x);
const isZip = (b: Uint8Array) => startsWith(b, 0x50, 0x4b, 0x03, 0x04);

/* A picture, as sharp reads it: its real type, and the model's rendition. */
async function picture(bytes: Buffer) {
  let meta: Metadata;
  try {
    meta = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
  } catch {
    throw refuse("That file is not a picture the studio can read.");
  }
  const TYPES: Record<string, string> = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
  const type = TYPES[String(meta.format ?? "")];
  if (!type) throw refuse(`The App Expert reads PNG, JPEG, WebP and GIF pictures, not ${meta.format ?? "this kind"}.`);
  // The rendition: upright (EXIF), within the longest edge, without metadata, re-encoded until it is small enough.
  const alpha = !!meta.hasAlpha;
  let edge = MODEL_EDGE;
  for (let attempt = 0; attempt < 6; attempt++) {
    const base = sharp(bytes, { limitInputPixels: 100_000_000, animated: false }).rotate().resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: true });
    const out = alpha ? await base.png({ compressionLevel: 9, palette: attempt > 1 }).toBuffer({ resolveWithObject: true }) : await base.jpeg({ quality: Math.max(50, 85 - attempt * 10), mozjpeg: true }).toBuffer({ resolveWithObject: true });
    if (out.data.byteLength <= MODEL_BYTES) return { mediaType: type, model: { bytes: out.data, mediaType: alpha ? "image/png" : "image/jpeg" }, width: out.info.width, height: out.info.height };
    edge = Math.round(edge * 0.8);
  }
  throw refuse("That picture could not be made small enough for the App Expert to look at.");
}

/* Text from the documents the studio reads. */
async function pdfText(bytes: Buffer) {
  if (!startsWith(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d)) throw refuse("That file is not a PDF.");
  try {
    const { getDocumentProxy, extractText } = await import("unpdf");
    const doc = await getDocumentProxy(new Uint8Array(bytes));
    const { totalPages, text } = await extractText(doc, { mergePages: false });
    await (doc as any).destroy?.();
    const pages = (text as string[]).map((t, i) => `--- Page ${i + 1} ---\n${t.trim()}`);
    return { text: pages.join("\n\n"), pages: totalPages };
  } catch (e: any) {
    if (/password/i.test(String(e?.message ?? e))) throw refuse("That PDF is protected by a password; save a copy without one and attach that.");
    throw unreadable("a PDF", e, "The studio couldn't read that PDF.");
  }
}

async function docxText(bytes: Buffer) {
  if (!isZip(bytes)) throw refuse("That file is not a Word document (.docx).");
  try {
    const mammoth = (await import("mammoth")).default;
    const { value } = await mammoth.extractRawText({ buffer: bytes });
    return value.replace(/\n{3,}/g, "\n\n").trim();
  } catch (e) {
    throw unreadable("a Word document", e, "The studio couldn't read that Word document.");
  }
}

const csvCell = (v: unknown) => {
  if (v == null) return "";
  const s = v instanceof Date ? v.toISOString().replace(/T00:00:00\.000Z$/, "") : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
async function xlsxText(bytes: Buffer) {
  if (!isZip(bytes)) throw refuse("That file is not an Excel workbook (.xlsx).");
  try {
    const readXlsxFile = (await import("read-excel-file/node")).default;
    const sheets = await readXlsxFile(bytes);
    return sheets.map((s) => `--- Sheet "${s.sheet}" (${s.data.length} rows) ---\n${s.data.map((row) => row.map(csvCell).join(",")).join("\n")}`).join("\n\n");
  } catch (e) {
    throw unreadable("an Excel workbook", e, "The studio couldn't read that Excel workbook.");
  }
}

function utf8(bytes: Buffer) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\u0000")) throw new Error("NUL");
    return text.replace(/^﻿/, "");
  } catch {
    throw refuse("That file is not text the studio can read (it must be UTF-8).");
  }
}

/** A document of a set, as text: a picture or a file it can't read is refused, with why. */
async function documentText(path: string, mediaType: string, bytes: Buffer) {
  const kind = kindOf(mediaType);
  if (kind === "pdf") return (await pdfText(bytes)).text;
  if (mediaType === DOCX) return docxText(bytes);
  if (mediaType === XLSX) return xlsxText(bytes);
  if (kind === "text") return utf8(bytes);
  throw refuse(unreadableReason(path, mediaType) ?? "Not a document.");
}

/* ---------- the conversation's file area ---------- */

export type Upload = { conversationId: string; person: string; name: string; type: string | null; bytes: Buffer };

/** Take one file into a conversation: check it, store it and what the model is given, record it. */
export async function attach({ conversationId, person, name: rawName, type, bytes }: Upload): Promise<AttachmentRef> {
  const name = String(rawName ?? "").replace(/[\p{Cc}]/gu, " ").trim().slice(0, 255) || "unnamed";
  if (!bytes.byteLength) throw refuse("The file is empty.");
  const asSet = isDocumentSetUpload(name, type) && isZip(bytes);
  const mediaType = asSet ? "application/zip" : mediaTypeOf(name, type);
  const why = asSet ? null : unreadableReason(name, mediaType);
  if (why) throw refuse(why, 415);
  const kind = asSet ? "other" : kindOf(mediaType);
  if (bytes.byteLength > LIMITS.maxBytes[kind]) throw refuse(`Too large: the App Expert takes files of this kind up to ${Math.round(LIMITS.maxBytes[kind] / (1024 * 1024))} MB.`, 413);
  const existing = conversations.files(conversationId).filter((f) => !f.removed);
  if (existing.length >= LIMITS.perConversation) throw refuse(`A conversation takes at most ${LIMITS.perConversation} files.`, 409);
  if (existing.reduce((n, f) => n + f.bytes, 0) + bytes.byteLength > LIMITS.bytesPerConversation) throw refuse(`The conversation's files may total at most ${Math.round(LIMITS.bytesPerConversation / (1024 * 1024))} MB.`, 409);

  // Check it is what it says, and make what the model is given.
  let checkedType = mediaType;
  let model: { bytes: Buffer; mediaType: string } | null = null;
  let text: string | null = null;
  let extra: Partial<FileRecord> = {};
  let recordName = name;
  if (asSet) {
    // One file to the App Expert: its index, then its documents (document-set.ts).
    try {
      const set = await buildDocumentSet(name, bytes, documentText);
      text = set.text;
      checkedType = "text/markdown";
      recordName = set.name;
      extra = { set: { documents: set.documents, leftOut: set.leftOut, indexChars: set.indexChars } };
    } catch (e) {
      if (isSetRefusal(e)) throw refuse(e.message);
      throw e;
    }
  } else if (kind === "image") {
    const p = await picture(bytes);
    checkedType = p.mediaType;
    model = p.model;
    extra = { width: p.width, height: p.height, modelType: p.model.mediaType };
  } else if (kind === "pdf") {
    const p = await pdfText(bytes);
    text = p.text;
    extra = { pages: p.pages };
  } else if (mediaType === DOCX) text = await docxText(bytes);
  else if (mediaType === XLSX) text = await xlsxText(bytes);
  else utf8(bytes);

  const id = newId();
  const store = objectStore();
  const base = prefixOf(conversationId, id);
  const written: string[] = [];
  try {
    await store.write(`${base}/original`, bytes);
    written.push(`${base}/original`);
    if (model) { await store.write(`${base}/model`, model.bytes); written.push(`${base}/model`); }
    if (text != null) { await store.write(`${base}/text`, Buffer.from(text, "utf8")); written.push(`${base}/text`); }
  } catch (e) {
    for (const k of written) await store.delete(k).catch(() => {});
    if (e instanceof StorageError) throw new ConversationError(e.code === "denied" ? 503 : 502, "FILE_STORE", `The studio couldn't keep the file: ${e.message}`);
    throw e;
  }
  const record: FileRecord = {
    id, name: recordName, mediaType: checkedType, kind: asSet ? "text" : kind, bytes: bytes.byteLength,
    ...extra, ...(text != null ? { textChars: text.length } : {}),
    owner: person, at: new Date().toISOString(), sha256: sha256Of(bytes),
  };
  conversations.addFile(conversationId, record);
  return refOf(record);
}

/** Remove a file: its objects go; its record stays, marked removed, so earlier messages still say what was there. */
export async function detach(conversationId: string, fileId: string) {
  const r = conversations.files(conversationId).find((f) => f.id === fileId);
  if (!r) throw new ConversationError(404, "FILE_NOT_FOUND", "There is no such file in this conversation");
  if (r.removed) return;
  await removeObjects(conversationId, fileId);
  conversations.markFileRemoved(conversationId, fileId);
}

async function removeObjects(conversationId: string, fileId: string) {
  const store = objectStore();
  for (const part of ["original", "model", "text"]) await store.delete(`${prefixOf(conversationId, fileId)}/${part}`);
}

/** Remove every file of conversations that are being deleted. */
export async function forgetFiles(conversationIds: string[]) {
  for (const id of conversationIds) for (const f of conversations.files(id)) if (!f.removed) await removeObjects(id, f.id).catch(() => {});
}

/** The references a message may carry: files of this conversation, not removed. Unknown ids are refused. */
export function refsFor(conversationId: string, ids: unknown): AttachmentRef[] {
  const wanted = (Array.isArray(ids) ? ids : []).map((x: any) => String(typeof x === "string" ? x : x?.id ?? ""));
  if (wanted.length > LIMITS.perMessage) throw refuse(`A message takes at most ${LIMITS.perMessage} files.`, 400);
  const files = conversations.files(conversationId);
  const records = wanted.map((id) => {
    const r = files.find((f) => f.id === id && !f.removed);
    if (!r) throw new ConversationError(400, "FILE_NOT_FOUND", "A file on that message is not in this conversation");
    return r;
  });
  // More text than the App Expert reads in one go: the message is refused whole, never half-read.
  // A document set counts as what a message gives of it: its index.
  const why = overloadReason({ adding: records.map((r) => ({ name: r.name, size: r.set ? r.set.indexChars : r.bytes, type: r.mediaType })) });
  if (why) throw refuse(why, 400);
  return records.map(refOf);
}

/* ---------- the worker's seam ---------- */

/* Every call names the turn's user and conversation: a file is given only
   when it is that conversation's and the conversation is that person's. */
export function attachmentStore(realtimeUserOf: (email: string) => string, reading?: { take(conversationId: string, chars: number): string | null }): AttachmentStore {
  const mine = (owner: AttachmentOwner) => {
    const c = conversations.owned(owner.conversationId);
    if (!c) return null;
    if (!c.owner || realtimeUserOf(c.owner) !== owner.userId) return null;
    return conversations.files(owner.conversationId);
  };
  return {
    async describe(ids, owner) {
      const files = mine(owner) ?? [];
      return ids.flatMap((id) => files.filter((f) => f.id === id).map(refOf));
    },
    async list(owner) {
      return (mine(owner) ?? []).map(refOf);
    },
    async load(id, owner, as: AttachmentLoadAs, options): Promise<AttachmentContent> {
      const r = (mine(owner) ?? []).find((f) => f.id === id);
      if (!r) return { ok: false, reason: "refused", message: "Not a file of this conversation" };
      if (r.removed) return { ok: false, reason: "gone", message: "The person removed this file" };
      const store = objectStore();
      const base = prefixOf(owner.conversationId, id);
      try {
        if (as === "image") {
          if (r.kind !== "image") return { ok: false, reason: "unsupported", message: "Not a picture" };
          return { ok: true, mediaType: r.modelType ?? "image/jpeg", bytes: new Uint8Array(await store.read(`${base}/model`)) };
        }
        if (as === "document") {
          if (r.kind !== "pdf") return { ok: false, reason: "unsupported", message: "Not a PDF" };
          return { ok: true, mediaType: "application/pdf", bytes: new Uint8Array(await store.read(`${base}/original`)) };
        }
        if (r.kind === "image") return { ok: false, reason: "unsupported", message: "A picture has no text; look at it instead" };
        const text = (await store.read(r.textChars != null ? `${base}/text` : `${base}/original`)).toString("utf8").replace(/^﻿/, "");
        const offset = Math.max(0, options?.range?.offset ?? 0);
        let limit = Math.max(0, options?.range?.limit ?? text.length);
        // A document set: a read that starts in its index stops at the index's end.
        if (r.set && offset < r.set.indexChars) limit = Math.min(limit, r.set.indexChars - offset);
        const given = text.slice(offset, offset + limit);
        // Text counts against what one reply reads (agent/reading.ts).
        const over = reading?.take(owner.conversationId, given.length);
        if (over) return { ok: false, reason: "refused", message: over };
        return { ok: true, text: given, totalChars: text.length };
      } catch (e) {
        if (e instanceof StorageError && e.code === "not_found") return { ok: false, reason: "gone", message: "The file is no longer stored" };
        throw e;
      }
    },
  };
}
