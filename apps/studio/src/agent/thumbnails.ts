/* Thumbnails of the files a person gives the App Expert, made in the browser
   from the file itself when it is attached: an image scaled down, a PDF's first
   page, the start of a Word document, spreadsheet or text file drawn as a page.

   Each is a small JPEG data URL. Once the file has uploaded, its thumbnail and
   the file itself are kept in this browser (IndexedDB) under the file's id, so
   the message it was sent with shows the thumbnail again later and the file
   opens in a preview (FilePreview). On another browser, or for a file whose
   thumbnail couldn't be made, the card shows the file's type instead. */
import { useMemo, useState } from "react";
import { DOCX, XLSX, mediaTypeOf } from "../attachment-types";

export type Thumbnail = { thumbnail?: string; detail?: string };

const WIDTH = 272; // twice the card's thumbnail width, for sharp screens
const PAGE = { width: WIDTH, height: 352 };
const QUALITY = 0.82;

/* ---------- making one ---------- */

function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  const g = c.getContext("2d");
  if (!g) throw new Error("no 2D canvas");
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, c.width, c.height);
  return { c, g };
}

const jpeg = (c: HTMLCanvasElement) => c.toDataURL("image/jpeg", QUALITY);

async function image(file: File, type: string): Promise<Thumbnail> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || WIDTH;
    const h = img.naturalHeight || WIDTH;
    const scale = Math.min(1, WIDTH / w, (WIDTH * 1.5) / h);
    const { c, g } = canvas(w * scale, h * scale);
    g.drawImage(img, 0, 0, c.width, c.height);
    return { thumbnail: jpeg(c), detail: type === "image/svg+xml" ? undefined : `${w}×${h}` };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function pdf(file: File): Promise<Thumbnail> {
  const { getDocumentProxy } = await import("unpdf");
  const doc = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: WIDTH / base.width });
    const { c, g } = canvas(viewport.width, viewport.height);
    await page.render({ canvasContext: g, viewport, canvas: c } as any).promise;
    return { thumbnail: jpeg(c), detail: `${doc.numPages} page${doc.numPages === 1 ? "" : "s"}` };
  } finally {
    await (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
}

/* The start of a document, drawn as the top of a page. */
function page(lines: string[], { mono = false, title }: { mono?: boolean; title?: string } = {}): string {
  const { c, g } = canvas(PAGE.width, PAGE.height);
  const pad = 18;
  let y = pad;
  g.textBaseline = "top";
  if (title) {
    g.fillStyle = "#1f2328";
    g.font = "600 15px system-ui, sans-serif";
    y = wrap(g, title, pad, y, PAGE.width - pad * 2, 19, 2) + 6;
  }
  g.fillStyle = "#3d444d";
  g.font = mono ? "10px ui-monospace, SFMono-Regular, Menlo, monospace" : "11px system-ui, sans-serif";
  for (const line of lines) {
    if (y > PAGE.height - pad) break;
    y = mono ? clip(g, line, pad, y, PAGE.width - pad * 2, 13) : wrap(g, line, pad, y, PAGE.width - pad * 2, 15, 6) + 3;
  }
  return jpeg(c);
}

function clip(g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, step: number) {
  let t = text.replace(/\t/g, "  ");
  while (t && g.measureText(t).width > width) t = t.slice(0, -1);
  g.fillText(t, x, y);
  return y + step;
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, step: number, maxLines: number) {
  let line = "";
  let drawn = 0;
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > width && line) {
      g.fillText(line, x, y);
      y += step;
      line = word;
      if (++drawn >= maxLines) return y;
    } else line = next;
  }
  if (line) {
    g.fillText(line, x, y);
    y += step;
  }
  return y;
}

/* A grid of a spreadsheet's first rows. */
function grid(rows: unknown[][]): string {
  const { c, g } = canvas(PAGE.width, PAGE.height);
  const cols = Math.min(4, Math.max(1, ...rows.map((r) => r.length)));
  const cell = { w: PAGE.width / cols, h: 18 };
  g.font = "10px system-ui, sans-serif";
  g.textBaseline = "middle";
  rows.slice(0, Math.floor(PAGE.height / cell.h)).forEach((row, i) => {
    if (i === 0) {
      g.fillStyle = "#eef1f4";
      g.fillRect(0, 0, PAGE.width, cell.h);
    }
    for (let j = 0; j < cols; j++) {
      g.fillStyle = i === 0 ? "#1f2328" : "#3d444d";
      const x = j * cell.w;
      clip(g, String(row[j] ?? ""), x + 4, i * cell.h + cell.h / 2, cell.w - 8, 0);
    }
    g.strokeStyle = "#d8dee4";
    g.beginPath();
    g.moveTo(0, (i + 1) * cell.h + 0.5);
    g.lineTo(PAGE.width, (i + 1) * cell.h + 0.5);
    g.stroke();
  });
  for (let j = 1; j < cols; j++) {
    g.beginPath();
    g.moveTo(j * cell.w + 0.5, 0);
    g.lineTo(j * cell.w + 0.5, PAGE.height);
    g.stroke();
  }
  return jpeg(c);
}

const CODE = /^(application\/(json|xml|javascript|typescript|x-yaml)|text\/(csv|tab-separated-values|xml|html|css|javascript|x-python|yaml))$/;

async function text(file: File, type: string): Promise<Thumbnail> {
  const head = await file.slice(0, 6000).text();
  const lines = head.split(/\r?\n/).slice(0, 40);
  if (type === "text/markdown") {
    const [first, ...rest] = lines.filter((l) => l.trim());
    const title = first?.startsWith("#") ? first.replace(/^#+\s*/, "") : undefined;
    return { thumbnail: page(title ? rest.map((l) => l.replace(/^[#>*-]+\s*/, "")) : lines, { title }) };
  }
  return { thumbnail: page(lines, { mono: CODE.test(type) || type === "text/plain" && /[{};=<>]/.test(head.slice(0, 400)) }) };
}

async function docx(file: File): Promise<Thumbnail> {
  const mammoth = (await import("mammoth")).default as any;
  const { value } = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  const paragraphs = String(value).split(/\n+/).map((p) => p.trim()).filter(Boolean).slice(0, 30);
  const [title, ...rest] = paragraphs;
  return { thumbnail: page(rest, { title }) };
}

async function xlsx(file: File): Promise<Thumbnail> {
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const sheets = await readXlsxFile(file);
  const rows = (sheets[0]?.data ?? []) as unknown[][];
  return { thumbnail: grid(rows.slice(0, 20)), detail: `${rows.length} row${rows.length === 1 ? "" : "s"}` };
}

/** A thumbnail for a file, or {} when this browser can't make one. */
export async function makeThumbnail(file: File): Promise<Thumbnail> {
  const type = mediaTypeOf(file.name, file.type);
  try {
    if (type.startsWith("image/")) return await image(file, type);
    if (type === "application/pdf") return await pdf(file);
    if (type === DOCX) return await docx(file);
    if (type === XLSX) return await xlsx(file);
    if (type.startsWith("text/") || CODE.test(type)) return await text(file, type);
  } catch {
    // A file the browser can't read shows its type instead.
  }
  return {};
}

/* ---------- keeping them ---------- */

const DB = "studio-attachment-thumbnails";
const STORE = "thumbnails";
const FILES = "files";
const KEEP = 500;
/* The files themselves, for their previews: the newest 100, within 300 MB. */
const KEEP_FILES = 100;
const FILE_BUDGET = 300 * 1024 * 1024;

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE).createIndex("at", "at");
      if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES).createIndex("at", "at");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}
let db: Promise<IDBDatabase | null> | null = null;
const database = () => (db ??= open());

async function remember(id: string, t: Thumbnail) {
  const d = await database();
  if (!d || !t.thumbnail) return;
  const tx = d.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  store.put({ ...t, at: Date.now() }, id);
  // Keep the newest few hundred: older ones fall back to the file's type.
  const count = store.count();
  count.onsuccess = () => {
    let extra = count.result - KEEP;
    if (extra <= 0) return;
    store.index("at").openCursor().onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (cursor && extra-- > 0) {
        cursor.delete();
        cursor.continue();
      }
    };
  };
}

async function keepFile(id: string, file: Blob) {
  const d = await database();
  if (!d) return;
  const tx = d.transaction(FILES, "readwrite");
  const store = tx.objectStore(FILES);
  store.put({ file, bytes: file.size, at: Date.now() }, id);
  // Newest first: past the count or the budget, older files are let go.
  let count = 0;
  let bytes = 0;
  store.index("at").openCursor(null, "prev").onsuccess = (e) => {
    const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
    if (!cursor) return;
    count += 1;
    bytes += Number(cursor.value?.bytes ?? 0);
    if (count > KEEP_FILES || bytes > FILE_BUDGET) cursor.delete();
    cursor.continue();
  };
}

async function recallFile(id: string): Promise<Blob | null> {
  const d = await database();
  if (!d) return null;
  return new Promise((resolve) => {
    const req = d.transaction(FILES).objectStore(FILES).get(id);
    req.onsuccess = () => resolve(req.result?.file instanceof Blob ? req.result.file : null);
    req.onerror = () => resolve(null);
  });
}

async function recall(id: string): Promise<Thumbnail | null> {
  const d = await database();
  if (!d) return null;
  return new Promise((resolve) => {
    const req = d.transaction(STORE).objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result ? { thumbnail: req.result.thumbnail, detail: req.result.detail } : null);
    req.onerror = () => resolve(null);
  });
}

/* ---------- the composer's and the conversation's files ---------- */

type Item = { key?: string; id?: string; name: string; bytes: number; ref?: { id: string } };
type Pending = { file: File; name: string; bytes: number; made: Promise<Thumbnail>; result?: Thumbnail; taken?: string; refId?: string };

/**
 * Thumbnails for the files on the message being written and on the messages
 * already sent. `attached` takes the files as they are attached (before OUI
 * uploads them) and makes their thumbnails; `composerItems` and `messages`
 * return the items with `thumbnail` and `detail` added where known; `fileOf`
 * gives back the file behind a card (a composer item or a sent message's
 * file), from memory or this browser's store, or null when it isn't here.
 */
export function useThumbnails() {
  const [version, setVersion] = useState(0);
  const [state] = useState(() => ({
    pending: [] as Pending[],
    byKey: new Map<string, Pending>(),
    byId: new Map<string, Thumbnail | null>(),
    asked: new Set<string>(),
  }));
  const bump = () => setVersion((v) => v + 1);
  /* Once a file has uploaded, its thumbnail is kept under its id for the message it goes with. */
  const keep = (id: string, t: Thumbnail) => {
    state.byId.set(id, t);
    void remember(id, t);
  };
  const uploaded = (p: Pending, id: string) => {
    p.refId = id;
    void keepFile(id, p.file);
    if (p.result) keep(id, p.result);
  };

  const attached = (files: Iterable<File> | ArrayLike<File>) => {
    for (const file of Array.from(files)) {
      const p: Pending = { file, name: file.name, bytes: file.size, made: makeThumbnail(file) };
      p.made.then((t) => {
        p.result = t;
        if (p.refId) keep(p.refId, t);
        bump();
      });
      state.pending.push(p);
    }
  };

  /* An item is matched to the file it came from by name and size, first come first served. */
  const forItem = (item: Item): Thumbnail | undefined => {
    const key = item.key ?? item.id ?? "";
    let p = state.byKey.get(key);
    if (!p) {
      p = state.pending.find((x) => !x.taken && x.name === item.name && x.bytes === item.bytes);
      if (!p) return undefined;
      p.taken = key;
      state.byKey.set(key, p);
    }
    if (item.ref?.id && !p.refId) uploaded(p, item.ref.id);
    return p.result;
  };

  const forSent = (ref: { id: string }): Thumbnail | undefined => {
    if (state.byId.has(ref.id)) return state.byId.get(ref.id) ?? undefined;
    if (!state.asked.has(ref.id)) {
      state.asked.add(ref.id);
      recall(ref.id).then((t) => { state.byId.set(ref.id, t); if (t) bump(); });
    }
    return undefined;
  };

  const fileOf = async (f: { key?: string; id?: string; ref?: { id: string } }): Promise<Blob | null> => {
    const id = f.ref?.id ?? f.id;
    const p = (f.key ? state.byKey.get(f.key) : undefined) ?? state.pending.find((x) => id && x.refId === id);
    if (p) return p.file;
    return id ? recallFile(id) : null;
  };

  return useMemo(() => ({
    attached,
    fileOf,
    composerItems: <T extends Item>(items: T[]) => items.map((i) => ({ ...i, ...forItem(i) })),
    messages: <M extends { attachments?: Array<{ id: string }> }>(messages: M[]) =>
      messages.map((m) => (m.attachments?.length ? { ...m, attachments: m.attachments.map((a) => ({ ...a, ...forSent(a) })) } : m)),
    version,
  }), [version]); // eslint-disable-line react-hooks/exhaustive-deps
}
