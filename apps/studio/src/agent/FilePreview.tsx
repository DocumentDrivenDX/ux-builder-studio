/* A file the person gave the App Expert, opened large from its card: a picture
   at full size, every page of a PDF, a Word document as its formatted text, a
   spreadsheet's sheets as tables, CSV as a table, Markdown rendered, and
   other text as it is. The file comes from this browser (the studio doesn't
   serve files back); a file attached in another browser shows its thumbnail,
   or says it isn't here. Only the person looks at a file, so it is not part
   of what the agent can do on the page. */
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Notice, Tabs } from "@ux-builder/ui";
import { Markdown } from "@ux-builder/ui/assistant";
import { DOCX, XLSX, mediaTypeOf } from "../attachment-types";

export type PreviewFile = {
  key?: string; id?: string; name: string; mediaType?: string; bytes?: number;
  thumbnail?: string; detail?: string; ref?: { id: string; mediaType?: string };
};

const MAX_PAGES = 50;
const MAX_ROWS = 1000;
const MAX_TEXT = 2 * 1024 * 1024;

const sizeText = (n?: number) => (n == null || !Number.isFinite(n) ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

type Shown =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "failed"; why: string }
  | { kind: "image"; url: string }
  | { kind: "pdf"; data: Uint8Array }
  | { kind: "html"; html: string }
  | { kind: "sheets"; sheets: Array<{ name: string; rows: unknown[][]; total: number }> }
  | { kind: "markdown"; text: string; cut: boolean }
  | { kind: "text"; text: string; cut: boolean };

const TABLE = /^(text\/csv|text\/tab-separated-values)$/;

async function show(blob: Blob, type: string): Promise<Shown> {
  if (type.startsWith("image/")) return { kind: "image", url: URL.createObjectURL(blob) };
  if (type === "application/pdf") return { kind: "pdf", data: new Uint8Array(await blob.arrayBuffer()) };
  if (type === DOCX) {
    const mammoth = (await import("mammoth")).default as any;
    const { value } = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
    return { kind: "html", html: String(value) };
  }
  if (type === XLSX) {
    const { default: readXlsxFile } = await import("read-excel-file/browser");
    const sheets = (await readXlsxFile(blob as File)) as Array<{ sheet: string; data: unknown[][] }>;
    return { kind: "sheets", sheets: sheets.map((s) => ({ name: s.sheet, rows: s.data.slice(0, MAX_ROWS + 1), total: s.data.length })) };
  }
  const cut = blob.size > MAX_TEXT;
  const text = await blob.slice(0, MAX_TEXT).text();
  if (TABLE.test(type)) {
    const rows = delimited(text, type === "text/csv" ? "," : "\t");
    return { kind: "sheets", sheets: [{ name: "", rows: rows.slice(0, MAX_ROWS + 1), total: rows.length }] };
  }
  if (type === "text/markdown") return { kind: "markdown", text, cut };
  if (type === "application/json") {
    try { return { kind: "text", text: JSON.stringify(JSON.parse(text), null, 2), cut }; } catch { /* shown as it is */ }
  }
  return { kind: "text", text, cut };
}

/* CSV or TSV rows: quoted fields may hold the delimiter, quotes ("") and new lines. */
function delimited(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === "") quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function PdfPages({ data }: { data: Uint8Array }) {
  const host = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    let doc: any = null;
    (async () => {
      const { getDocumentProxy } = await import("unpdf");
      doc = await getDocumentProxy(data.slice());
      if (stop) return;
      setPages(doc.numPages);
      const width = Math.min(host.current?.clientWidth || 880, 1100);
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES) && !stop; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: (width / base.width) * ratio });
        const c = document.createElement("canvas");
        c.width = Math.round(viewport.width);
        c.height = Math.round(viewport.height);
        c.className = "studio-file-preview__page";
        c.setAttribute("role", "img");
        c.setAttribute("aria-label", `Page ${n}`);
        await page.render({ canvasContext: c.getContext("2d")!, viewport, canvas: c } as any).promise;
        if (!stop) host.current?.append(c);
      }
    })().catch((e) => { if (!stop) setProblem(e instanceof Error ? e.message : String(e)); });
    return () => {
      stop = true;
      host.current?.replaceChildren();
      void doc?.destroy?.();
    };
  }, [data]);
  return (
    <>
      {problem ? <Notice tone="warning" title="This PDF couldn't be shown">{problem}</Notice> : null}
      {pages != null && pages > MAX_PAGES ? <p className="studio-meta">The first {MAX_PAGES} of {pages} pages.</p> : null}
      <div ref={host} className="studio-file-preview__pages" />
    </>
  );
}

function Sheet({ rows, total }: { rows: unknown[][]; total: number }) {
  const [head, ...body] = rows;
  const cols = Math.max(0, ...rows.map((r) => r.length));
  const cell = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? "" : String(v));
  return (
    <>
      <div className="piq-table-wrap studio-file-preview__sheet">
        <table className="piq-table">
          {head ? <thead><tr>{Array.from({ length: cols }, (_, j) => <th key={j} scope="col">{cell(head[j])}</th>)}</tr></thead> : null}
          <tbody>
            {body.slice(0, MAX_ROWS).map((r, i) => <tr key={i}>{Array.from({ length: cols }, (_, j) => <td key={j}>{cell(r[j])}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      {total > MAX_ROWS + 1 ? <p className="studio-meta">The first {MAX_ROWS} of {total - 1} rows.</p> : null}
    </>
  );
}

/* A Word document's HTML is shown in a frame that runs no script and reaches nothing. */
const frameDoc = (html: string) => `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>
body{margin:0;padding:32px 40px;font:15px/1.6 system-ui,sans-serif;color:#1f2328;background:#fff}
h1,h2,h3{line-height:1.25}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:4px 8px}
</style></head><body>${html}</body></html>`;

function Body({ shown, file }: { shown: Shown; file: PreviewFile }) {
  switch (shown.kind) {
    case "loading": return <p className="studio-meta" role="status">Opening {file.name}…</p>;
    case "missing":
      return (
        <>
          {file.thumbnail ? <img className="studio-file-preview__image" src={file.thumbnail} alt={`The start of ${file.name}`} /> : null}
          <Notice tone="info" title="The file itself isn't in this browser">It was attached in another browser, or long enough ago that this browser let it go. The App Expert still has it.</Notice>
        </>
      );
    case "failed": return <Notice tone="warning" title="This file couldn't be shown">{shown.why}</Notice>;
    case "image": return <img className="studio-file-preview__image" src={shown.url} alt={file.name} />;
    case "pdf": return <PdfPages data={shown.data} />;
    case "html": return <iframe className="studio-file-preview__doc" title={file.name} sandbox="" srcDoc={frameDoc(shown.html)} />;
    case "sheets":
      return shown.sheets.length > 1
        ? <Tabs label="Sheets" tabs={shown.sheets.map((s, i) => ({ id: String(i), label: s.name || `Sheet ${i + 1}`, panel: <Sheet rows={s.rows} total={s.total} /> }))} />
        : shown.sheets[0] ? <Sheet rows={shown.sheets[0].rows} total={shown.sheets[0].total} /> : <p className="studio-meta">This spreadsheet is empty.</p>;
    case "markdown":
      return <div className="studio-file-preview__text studio-file-preview__markdown"><Markdown text={shown.text} />{shown.cut ? <p className="studio-meta">The first 2 MB.</p> : null}</div>;
    case "text":
      return <><pre className="studio-file-preview__text">{shown.text}</pre>{shown.cut ? <p className="studio-meta">The first 2 MB.</p> : null}</>;
  }
}

export function FilePreview({ file, load, onClose }: { file: PreviewFile | null; load: (f: PreviewFile) => Promise<Blob | null>; onClose: () => void }) {
  const [shown, setShown] = useState<Shown>({ kind: "loading" });
  const [blob, setBlob] = useState<Blob | null>(null);
  const type = file ? mediaTypeOf(file.name, file.mediaType ?? file.ref?.mediaType ?? null) : "";
  useEffect(() => {
    if (!file) return;
    let stop = false;
    setShown({ kind: "loading" });
    setBlob(null);
    load(file)
      .then(async (b) => {
        if (stop) return;
        if (!b) { setShown({ kind: "missing" }); return; }
        setBlob(b);
        const s = await show(b, type);
        if (!stop) setShown(s); else if (s.kind === "image") URL.revokeObjectURL(s.url);
      })
      .catch((e) => { if (!stop) setShown({ kind: "failed", why: e instanceof Error ? e.message : String(e) }); });
    return () => { stop = true; };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (shown.kind === "image") URL.revokeObjectURL(shown.url); }, [shown]);
  const download = () => {
    if (!blob || !file) return;
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: file.name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const ext = /\.([a-z0-9]{1,5})$/i.exec(file?.name ?? "")?.[1]?.toUpperCase();
  const about = file ? [file.detail, sizeText(file.bytes), ext].filter(Boolean).join(" · ") : undefined;
  return (
    <Dialog
      data-non-agent="looking at a file the person attached is the person's own"
      className="studio-file-preview"
      open={!!file}
      onClose={onClose}
      title={file?.name ?? ""}
      description={about}
      actions={blob ? <Button variant="secondary" onClick={download}>Download</Button> : <Button variant="secondary" onClick={onClose}>Close</Button>}
    >
      {file ? <div className="studio-file-preview__body" data-kind={shown.kind}><Body shown={shown} file={file} /></div> : null}
    </Dialog>
  );
}
