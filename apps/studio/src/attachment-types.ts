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

/* How much text one message may bring: about 30,000 tokens, what the App Expert is
   given of a turn's files (OUI's DEFAULT_TURN_ATTACHMENT_TOKENS). More is not read
   well in one go, so it is refused rather than half-read. Word and Excel files are
   counted by their size, a little over their text. */
export const TEXT_BYTES_PER_MESSAGE = 120_000;

export type Brought = { name: string; size: number; type?: string | null };
const kb = (n: number) => `${Math.max(1, Math.round(n / 1000))} KB`;
const AFTER = "Attach the few that matter most (for a product's documents: the vision, the requirements and the feature list), and the App Expert asks for others when it needs them.";

/** Why a batch of files is refused whole, or null when the message can take them all. The
    composer checks it before any upload; the server checks a message's files again. */
export function overloadReason({ adding, onMessage = [], inConversation = 0 }: { adding: Brought[]; onMessage?: Brought[]; inConversation?: number }): string | null {
  const { perMessage, perConversation } = STUDIO_ATTACHMENT_LIMITS;
  const all = [...onMessage, ...adding];
  const what = adding.length === 1 ? "That file wasn't" : `None of those ${adding.length} files were`;
  if (all.length > perMessage) {
    return `${what} attached: a message takes at most ${perMessage} files, and this would make ${all.length}. ${AFTER}`;
  }
  if (inConversation + adding.length > perConversation) {
    return `${what} attached: a conversation takes at most ${perConversation} files, and it has ${inConversation}. Start a new chat for another set. ${AFTER}`;
  }
  const text = all.filter((f) => kindOf(mediaTypeOf(f.name, f.type)) === "text").reduce((n, f) => n + f.size, 0);
  if (text > TEXT_BYTES_PER_MESSAGE) {
    return `${what} attached: one message takes about ${kb(TEXT_BYTES_PER_MESSAGE)} of text, and this would be ${kb(text)}. ${AFTER}`;
  }
  return null;
}

/** What the file picker offers. */
export const ACCEPT = [...STUDIO_ATTACHMENT_LIMITS.mediaTypes.image, ...STUDIO_ATTACHMENT_LIMITS.mediaTypes.pdf, ...STUDIO_ATTACHMENT_LIMITS.mediaTypes.text, ...Object.keys(BY_EXTENSION).map((e) => `.${e}`)].join(",");
