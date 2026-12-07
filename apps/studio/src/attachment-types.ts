/* The files a person may give the App Expert, shared by the composer (which
   refuses a file before uploading it) and the server (which checks again
   and makes what the model is given). OUI's AttachmentLimits shape; the
   kinds are OUI's: an image, text (and Word and Excel files, given as their
   text), a PDF (given as its text). Anything else is refused: the App Expert
   could do nothing with it but read its name. */
import { attachmentKindOf, type AttachmentKind, type AttachmentLimits } from "@ouispec/agent-core";

const MB = 1024 * 1024;
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const STUDIO_ATTACHMENT_LIMITS: AttachmentLimits = {
  perMessage: 5,
  maxBytes: { image: 20 * MB, text: 10 * MB, pdf: 20 * MB, other: 10 * MB },
  perConversation: 50,
  bytesPerConversation: 200 * MB,
  mediaTypes: {
    image: ["image/png", "image/jpeg", "image/webp", "image/gif"],
    text: [
      "text/plain", "text/markdown", "text/csv", "text/tab-separated-values", "application/json", "application/xml", "text/xml", "image/svg+xml",
      "text/html", "text/css", "text/javascript", "application/javascript", "application/typescript", "text/x-python", "application/x-yaml", "text/yaml",
      DOCX, XLSX,
    ],
    pdf: ["application/pdf"],
  },
};

/* Browsers often give no type (or a vague one) for these; the name's extension then says. */
const BY_EXTENSION: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml",
  pdf: "application/pdf", docx: DOCX, xlsx: XLSX,
  txt: "text/plain", md: "text/markdown", markdown: "text/markdown", csv: "text/csv", tsv: "text/tab-separated-values",
  json: "application/json", xml: "application/xml", html: "text/html", htm: "text/html", css: "text/css",
  js: "text/javascript", mjs: "text/javascript", ts: "application/typescript", tsx: "application/typescript", py: "text/x-python",
  yaml: "application/x-yaml", yml: "application/x-yaml", sql: "text/plain", log: "text/plain",
};
const VAGUE = new Set(["", "application/octet-stream", "binary/octet-stream", "application/zip", "application/x-zip-compressed"]);

/** A file's media type: the one given, unless it is missing or vague and the name's extension says better. */
export function mediaTypeOf(name: string, given: string | null | undefined) {
  const type = String(given ?? "").split(";")[0].trim().toLowerCase();
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  if (VAGUE.has(type) && BY_EXTENSION[ext]) return BY_EXTENSION[ext];
  return type || "application/octet-stream";
}

export const kindOf = (mediaType: string): AttachmentKind => attachmentKindOf(mediaType, STUDIO_ATTACHMENT_LIMITS);

/** Why the App Expert can't take a file of this type, or null when it can. */
export function unreadableReason(name: string, mediaType: string) {
  if (kindOf(mediaType) !== "other") return null;
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase();
  return `The App Expert can't read ${ext ? `.${ext} files` : "this kind of file"}. It reads pictures, PDFs, Word and Excel files, and text.`;
}

/** What the file picker offers. */
export const ACCEPT = [...STUDIO_ATTACHMENT_LIMITS.mediaTypes.image, ...STUDIO_ATTACHMENT_LIMITS.mediaTypes.pdf, ...STUDIO_ATTACHMENT_LIMITS.mediaTypes.text, ...Object.keys(BY_EXTENSION).map((e) => `.${e}`)].join(",");
