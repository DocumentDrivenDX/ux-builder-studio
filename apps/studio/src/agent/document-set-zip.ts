/* A folder of documents, or files a message couldn't take one by one, made
   into one .zip for the App Expert: the server reads it as a document set
   (server/document-set.ts), an index first and each document after it. */
import { zipSync } from "fflate";
import { readableInSet } from "../attachment-types";

export type SetDocument = { path: string; file: File };

/** A folder the person picked: its name, and the documents of it a set takes (not pictures, hidden files or kinds it can't read). */
export function folderDocuments(files: ArrayLike<File>): { name: string; documents: SetDocument[] } {
  const all = Array.from(files).map((file) => ({ path: (file as any).webkitRelativePath || file.name, file }));
  const name = all[0]?.path.includes("/") ? all[0].path.split("/")[0] : "Documents";
  const strip = (p: string) => (p.startsWith(name + "/") ? p.slice(name.length + 1) : p);
  const documents = all.filter((d) => readableInSet(strip(d.path))).map((d) => ({ path: strip(d.path), file: d.file }));
  return { name, documents };
}

/** One .zip of the documents, each under its path (a repeated name gets a number). */
export async function zipDocuments(name: string, documents: SetDocument[]): Promise<File> {
  const entries: Record<string, Uint8Array> = {};
  for (const { path, file } of documents) {
    let p = path;
    for (let k = 2; entries[p]; k++) p = path.replace(/(\.[^./]+)?$/, ` (${k})$1`);
    entries[p] = new Uint8Array(await file.arrayBuffer());
  }
  return new File([zipSync(entries, { level: 6 }) as BlobPart], `${name}.zip`, { type: "application/zip" });
}
