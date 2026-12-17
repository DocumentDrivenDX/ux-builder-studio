/* Files a person gives the App Expert: kept in the studio's object storage
   (Batten CONTRACT-006 semantics, on this machine and on a Unity Catalog
   volume), checked, turned into what the model is given (a picture's
   rendition, a document's text), recorded with the conversation, and given
   to a turn only when they are its own conversation's and person's. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { strToU8, zipSync } from "fflate";

const dir = mkdtempSync(join(tmpdir(), "studio-attachments-"));
process.env.STUDIO_DATA_DIR = dir;
const { localObjects, volumeObjects, StorageError, objectStore, volumeRootOf } = await import("../server/objects.ts");
const { attach, attachmentStore, detach, forgetFiles, refsFor } = await import("../server/attachments.ts");
const { conversations } = await import("../server/agent/conversations.ts");
const { attachmentTools, AttachmentGuard } = await import("@ouispec/agent-worker");

const fails = async (p: Promise<unknown>, code: string) => {
  await assert.rejects(p, (e: any) => { assert.equal(e.code, code, e.message); return true; });
};

/* ---------- object storage ---------- */

test("keys follow the contract: no leading slash, empty, '.', '..', backslash, colon or control character", async () => {
  const s = localObjects(join(dir, "keys"));
  for (const bad of ["", "/a", "a/", "a//b", "a/./b", "a/../b", "a\\b", "a:b", "a\u0000b", "a\nb"]) await fails(s.write(bad, Buffer.from("x")), "invalid_key");
  await s.write("Reviews/Ünïcode name.txt", Buffer.from("kept as it is"));
  assert.equal((await s.read("Reviews/Ünïcode name.txt")).toString(), "kept as it is");
  await fails(s.stat("reviews/ünïcode name.txt"), "not_found");
});

test("writes are create-only and whole; delete takes one object; ranges read a slice", async () => {
  const s = localObjects(join(dir, "objects-a"));
  const info = await s.write("a/b/one", Buffer.from("0123456789"));
  assert.equal(info.size_bytes, 10);
  await fails(s.write("a/b/one", Buffer.from("other")), "precondition_failed");
  assert.equal((await s.read("a/b/one")).toString(), "0123456789", "an existing object is never overwritten");
  assert.equal((await s.read("a/b/one", { offset: 3, length: 4 })).toString(), "3456");
  assert.equal((await s.read("a/b/one", { offset: 10 })).length, 0, "a range at the end is empty");
  await fails(s.read("a/b/one", { offset: 11 }), "invalid_request");
  await fails(s.write("a/b/one/two", Buffer.from("x")), "path_conflict");
  assert.equal(await s.delete("a/b/one"), "deleted");
  assert.equal(await s.delete("a/b/one"), "absent");
  await fails(s.read("a/b/one"), "not_found");
});

test("list is shallow by default, recursive when asked, and pages with a cursor", async () => {
  const s = localObjects(join(dir, "objects-list"));
  for (const k of ["c/1", "c/2", "c/3", "c/d/4", "c/d/e/5", "x"]) await s.write(k, Buffer.from(k));
  const shallow = await s.list({ prefix: "c/", limit: 10 });
  assert.deepEqual(shallow.items.map((i) => i.key), ["c/1", "c/2", "c/3"]);
  assert.deepEqual(shallow.common_prefixes, ["c/d/"]);
  const deep = await s.list({ prefix: "c/", recursive: true, limit: 10 });
  assert.deepEqual(deep.items.map((i) => i.key).sort(), ["c/1", "c/2", "c/3", "c/d/4", "c/d/e/5"]);
  const first = await s.list({ prefix: "c/", recursive: true, limit: 2 });
  assert.equal(first.items.length, 2);
  assert.ok(first.cursor);
  const rest = await s.list({ prefix: "c/", recursive: true, limit: 10, cursor: first.cursor });
  assert.deepEqual([...first.items, ...rest.items].map((i) => i.key).sort(), deep.items.map((i) => i.key).sort());
  assert.equal(rest.cursor, null);
  await fails(s.list({ prefix: "c", limit: 10 }), "invalid_request");
  assert.deepEqual((await s.list({ prefix: "nothing/", limit: 10 })).items, []);
});

/* A stand-in for the workspace Files API: what the volume adapter sends, and the API's answers. */
function filesApi() {
  const files = new Map<string, Buffer>();
  const calls: Array<{ method: string; url: string; auth: string | null; range: string | null }> = [];
  const fetcher = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    calls.push({ method: init.method, url: url.pathname + url.search, auth: headers.get("authorization"), range: headers.get("range") });
    const m = /^\/api\/2\.0\/fs\/(files|directories)(\/.*)$/.exec(url.pathname)!;
    const path = decodeURIComponent(m[2]);
    if (m[1] === "files") {
      if (init.method === "PUT") {
        if (files.has(path) && url.searchParams.get("overwrite") !== "true") return new Response(JSON.stringify({ error_code: "ALREADY_EXISTS" }), { status: 409 });
        files.set(path, Buffer.from(init.body));
        return new Response(null, { status: 204 });
      }
      const f = files.get(path);
      if (!f) return new Response(JSON.stringify({ error_code: "NOT_FOUND" }), { status: 404 });
      if (init.method === "DELETE") { files.delete(path); return new Response(null, { status: 204 }); }
      if (init.method === "HEAD") return new Response(null, { status: 200, headers: { "content-length": String(f.length), "last-modified": "Mon, 07 Dec 2026 10:00:00 GMT" } });
      const r = /bytes=(\d+)-(\d*)/.exec(headers.get("range") ?? "");
      if (r) return new Response(new Uint8Array(f.subarray(Number(r[1]), r[2] ? Number(r[2]) + 1 : undefined)), { status: 206 });
      return new Response(new Uint8Array(f), { status: 200 });
    }
    const base = path.replace(/\/$/, "");
    const kids = new Map<string, boolean>();
    for (const k of files.keys()) if (k.startsWith(`${base}/`)) { const rest = k.slice(base.length + 1); kids.set(rest.split("/")[0], rest.includes("/")); }
    if (!kids.size) return new Response(JSON.stringify({ error_code: "NOT_FOUND" }), { status: 404 });
    return new Response(JSON.stringify({ contents: [...kids].map(([name, isDir]) => ({ name, path: `${base}/${name}`, is_directory: isDir, file_size: isDir ? undefined : files.get(`${base}/${name}`)!.length })) }), { status: 200 });
  }) as typeof fetch;
  return { files, calls, fetcher };
}

test("a Unity Catalog volume: the Files API, as the service principal, with each segment encoded once and no overwrite", async () => {
  const api = filesApi();
  const s = volumeObjects("/Volumes/dev/uxstudio/uxstudio_files", { token: async () => "sp-token", host: () => "https://workspace.example", fetcher: api.fetcher });
  await s.write("conversations/c 1/f%1/original", Buffer.from("hello volume"));
  assert.ok(api.files.has("/Volumes/dev/uxstudio/uxstudio_files/conversations/c 1/f%1/original"));
  const put = api.calls[0];
  assert.equal(put.method, "PUT");
  assert.match(put.url, /\/conversations\/c%201\/f%251\/original\?overwrite=false$/, "each segment encoded once; overwrite explicitly false");
  assert.equal(put.auth, "Bearer sp-token");
  await fails(s.write("conversations/c 1/f%1/original", Buffer.from("again")), "precondition_failed");
  assert.equal((await s.read("conversations/c 1/f%1/original", { offset: 6, length: 6 })).toString(), "volume");
  assert.equal((await s.stat("conversations/c 1/f%1/original")).size_bytes, 12);
  const page = await s.list({ prefix: "conversations/", limit: 10 });
  assert.deepEqual(page.common_prefixes, ["conversations/c 1/"]);
  const deep = await s.list({ prefix: "conversations/", recursive: true, limit: 10 });
  assert.deepEqual(deep.items.map((i) => i.key), ["conversations/c 1/f%1/original"]);
  assert.equal(await s.delete("conversations/c 1/f%1/original"), "deleted");
  assert.equal(await s.delete("conversations/c 1/f%1/original"), "absent");
  assert.equal(volumeRootOf("dev.uxstudio.uxstudio_files"), "/Volumes/dev/uxstudio/uxstudio_files");
  assert.throws(() => volumeObjects("/tmp/not-a-volume"));
});

/* ---------- files in a conversation ---------- */

const ada = "ada@example.org";
const userOf = (email: string) => `u-${email}`;

function pdf(text: string) {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    (() => { const s = `BT /F1 14 Tf 20 100 Td (${text}) Tj ET`; return `<< /Length ${s.length} >>\nstream\n${s}\nendstream`; })(),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const docx = (text: string) => Buffer.from(zipSync({
  "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
  "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
  "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`),
}));

const xlsx = (rows: Array<Array<string | number>>) => Buffer.from(zipSync({
  "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
  "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
  "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Hours" sheetId="1" r:id="rId1"/></sheets></workbook>`),
  "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
  "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => { const ref = `${String.fromCharCode(65 + j)}${i + 1}`; return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`; }).join("")}</row>`).join("")}</sheetData></worksheet>`),
}));

conversations.create("conv-ada", ada);
conversations.create("conv-grace", "grace@example.org");

test("a large photo is kept, and the model is given a rendition within 1,568 px and 1 MB", async () => {
  const photo = await sharp({ create: { width: 4000, height: 2500, channels: 3, background: { r: 128, g: 128, b: 128 }, noise: { type: "gaussian", mean: 128, sigma: 40 } } }).jpeg({ quality: 95 }).toBuffer();
  const ref = await attach({ conversationId: "conv-ada", person: ada, name: "whiteboard.jpg", type: "image/jpeg", bytes: photo });
  assert.equal(ref.kind, "image");
  assert.equal(ref.mediaType, "image/jpeg");
  assert.ok(ref.width! <= 1568 && ref.height! <= 1568, `${ref.width}×${ref.height}`);
  const store = attachmentStore(userOf);
  const got: any = await store.load(ref.id, { userId: userOf(ada), accountId: "studio", conversationId: "conv-ada" }, "image");
  assert.equal(got.ok, true);
  assert.ok(got.bytes.byteLength <= 1024 * 1024, `${got.bytes.byteLength} bytes`);
  const meta = await sharp(Buffer.from(got.bytes)).metadata();
  assert.equal(Math.max(meta.width!, meta.height!), 1568);
  assert.ok(existsSync(join(dir, "objects", "conversations", "conv-ada")), "kept under the data folder's object store");
});

test("a picture with transparency stays PNG; a file that only claims to be a picture is refused", async () => {
  const logo = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const ref = await attach({ conversationId: "conv-ada", person: ada, name: "logo.png", type: "image/png", bytes: logo });
  const got: any = await attachmentStore(userOf).load(ref.id, { userId: userOf(ada), accountId: "studio", conversationId: "conv-ada" }, "image");
  assert.equal(got.mediaType, "image/png");
  await assert.rejects(attach({ conversationId: "conv-ada", person: ada, name: "fake.png", type: "image/png", bytes: Buffer.from("not a picture at all") }), /not a picture/);
});

test("PDFs, Word and Excel files are given as their text; plain text as itself", async () => {
  const owner = { userId: userOf(ada), accountId: "studio", conversationId: "conv-ada" };
  const store = attachmentStore(userOf);
  const p = await attach({ conversationId: "conv-ada", person: ada, name: "policy.pdf", type: "application/pdf", bytes: pdf("Timesheets are due every Friday") });
  assert.equal(p.kind, "pdf");
  assert.equal(p.pages, 1);
  const pt: any = await store.load(p.id, owner, "text");
  assert.match(pt.text, /Timesheets are due every Friday/);
  const w = await attach({ conversationId: "conv-ada", person: ada, name: "brief.docx", type: "", bytes: docx("Invoices go to accounts payable") });
  assert.equal(w.kind, "text", "a Word file is read as text");
  assert.match(((await store.load(w.id, owner, "text")) as any).text, /Invoices go to accounts payable/);
  const x = await attach({ conversationId: "conv-ada", person: ada, name: "hours.xlsx", type: "application/octet-stream", bytes: xlsx([["Person", "Hours"], ["Ada", 7.5], ["Grace, B.", 8]]) });
  const xt: any = await store.load(x.id, owner, "text");
  assert.match(xt.text, /Sheet "Hours"/);
  assert.match(xt.text, /Person,Hours\nAda,7\.5\n"Grace, B\.",8/);
  const t = await attach({ conversationId: "conv-ada", person: ada, name: "notes.md", type: "", bytes: Buffer.from("# Notes\nOvertime is paid at 1.5×") });
  assert.equal(t.mediaType, "text/markdown");
  const part: any = await store.load(t.id, owner, "text", { range: { offset: 8, limit: 8 } });
  assert.equal(part.text, "Overtime");
  assert.equal(part.totalChars, "# Notes\nOvertime is paid at 1.5×".length);
});

test("what the App Expert can't read is refused, with why", async () => {
  await assert.rejects(attach({ conversationId: "conv-ada", person: ada, name: "deck.pptx", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", bytes: Buffer.from("PK\u0003\u0004") }), /can't read \.pptx files\. It reads pictures, PDFs, Word and Excel files/);
  await assert.rejects(attach({ conversationId: "conv-ada", person: ada, name: "data.txt", type: "text/plain", bytes: Buffer.from([0x00, 0xff, 0xfe, 0x01]) }), /UTF-8/);
  await assert.rejects(attach({ conversationId: "conv-ada", person: ada, name: "empty.txt", type: "text/plain", bytes: Buffer.alloc(0) }), /empty/);
});

test("a turn reads only its own conversation's files, and only as the person whose conversation it is", async () => {
  const store = attachmentStore(userOf);
  const [file] = conversations.files("conv-ada");
  const mine = { userId: userOf(ada), accountId: "studio", conversationId: "conv-ada" };
  assert.equal((await store.describe([file.id], mine)).length, 1);
  assert.deepEqual(await store.describe([file.id], { ...mine, conversationId: "conv-grace" }), [], "not another conversation's");
  assert.deepEqual(await store.describe([file.id], { ...mine, userId: userOf("grace@example.org") }), [], "not another person's");
  const refused: any = await store.load(file.id, { ...mine, userId: userOf("grace@example.org") }, "image");
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "refused");
  assert.throws(() => refsFor("conv-grace", [file.id]), /not in this conversation/);
});

test("OUI's attachment tools read the files through the studio's store", async () => {
  const owner = { userId: userOf(ada), accountId: "studio", conversationId: "conv-ada" };
  const tools = attachmentTools({ store: attachmentStore(userOf), owner, guard: new AttachmentGuard() });
  const list = tools.find((t: any) => t.name === "attachment_list") as any;
  const read = tools.find((t: any) => t.name === "attachment_read") as any;
  const listed = JSON.stringify(await list.execute({}, {}));
  assert.match(listed, /policy\.pdf/);
  const pdfRef = conversations.files("conv-ada").find((f) => f.name === "policy.pdf")!;
  const out = JSON.stringify(await read.execute({ id: pdfRef.id }, {}));
  assert.match(out, /Timesheets are due every Friday/);
});

test("a message carries its files by reference; removing one marks it removed; deleting the conversation removes the bytes", async () => {
  const files = conversations.files("conv-ada");
  const refs = refsFor("conv-ada", [files[0].id, files[2].id]);
  conversations.appendUser("conv-ada", "t1", "", null, refs);
  const history = conversations.historyFor("conv-ada", "t2");
  assert.deepEqual((history[0] as any).attachments.map((a: any) => a.id), [files[0].id, files[2].id]);
  assert.match(conversations.list({ owner: ada }).conversations.find((c) => c.conversationId === "conv-ada")!.preview!, /^Attached whiteboard\.jpg, /);
  await detach("conv-ada", files[0].id);
  const restored: any = conversations.get("conv-ada").messages[0];
  assert.equal(restored.attachments[0].removed, true, "the message still says what was attached, and that it was removed");
  assert.throws(() => refsFor("conv-ada", [files[0].id]), /not in this conversation/, "a removed file can't go on a new message");
  const gone: any = await attachmentStore(userOf).load(files[0].id, { userId: userOf(ada), accountId: "studio", conversationId: "conv-ada" }, "image");
  assert.equal(gone.reason, "gone");
  await forgetFiles(["conv-ada"]);
  conversations.remove(["conv-ada"]);
  const left = await objectStore().list({ prefix: "conversations/conv-ada/", recursive: true, limit: 100 });
  assert.deepEqual(left.items, [], "its files' bytes are gone");
});

test("too much at once is refused whole, with why: more than 5 files, a full conversation, more text than one message takes", async () => {
  const { overloadReason, TEXT_BYTES_PER_MESSAGE } = await import("../src/attachment-types.ts");
  const doc = (i: number, size = 2_000) => ({ name: `US-${i}.md`, size, type: "text/markdown" });
  const docs = Array.from({ length: 51 }, (_, i) => doc(i));
  assert.match(overloadReason({ adding: docs })!, /^None of those 51 files were attached: a message takes at most 5 files/);
  assert.equal(overloadReason({ adding: [doc(1), doc(2)], onMessage: [doc(3), doc(4), doc(5)] }), null, "five in all is fine");
  assert.match(overloadReason({ adding: [doc(6)], onMessage: [doc(1), doc(2), doc(3), doc(4), doc(5)] })!, /^That file wasn't attached: .* this would make 6/);
  assert.match(overloadReason({ adding: [doc(1)], inConversation: 50 })!, /a conversation takes at most 50 files, and it has 50/);
  assert.match(overloadReason({ adding: [doc(1, 60_000), doc(2, 70_000)] })!, /takes about 120 KB of text, and this would be 130 KB/);
  assert.equal(overloadReason({ adding: [doc(1, TEXT_BYTES_PER_MESSAGE)] }), null, "up to the budget is fine");
  assert.equal(overloadReason({ adding: [{ name: "big.png", size: 5_000_000, type: "image/png" }] }), null, "pictures aren't text");

  // The server refuses such a message too, whatever the composer let through.
  conversations.create("conv-heavy", ada);
  const big = Buffer.from("# Notes\n" + "x".repeat(70_000));
  const a = await attach({ conversationId: "conv-heavy", person: ada, name: "a.md", type: "text/markdown", bytes: big });
  const b = await attach({ conversationId: "conv-heavy", person: ada, name: "b.md", type: "text/markdown", bytes: big });
  assert.throws(() => refsFor("conv-heavy", [a.id, b.id]), (e: any) => e.status === 400 && /of text/.test(e.message));
  assert.equal(refsFor("conv-heavy", [a.id]).length, 1);
});

test("StorageError never carries a native path", async () => {
  const s = localObjects(join(dir, "objects-errors"));
  try {
    await s.read("secret/place");
    assert.fail("read a missing object");
  } catch (e: any) {
    assert.ok(e instanceof StorageError);
    assert.ok(!String(e.message).includes(dir), e.message);
  }
});
