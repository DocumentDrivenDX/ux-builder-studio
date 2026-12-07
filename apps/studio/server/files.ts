/* The studio's own files (apps and their versions, sharing, brand kits and
   captures, conversations) live in its data folder (STUDIO_DATA_DIR). On this
   machine that folder is the record. Where the local disk does not last (a
   Databricks App's disk is gone after a restart or a redeploy), set
   STUDIO_STATE=database and the folder is kept in the studio's database too:

   - restoreFiles(), once at start-up and before anything reads the folder,
     writes every kept file back into it;
   - every change the studio makes to the folder goes through the functions
     here (the same names and arguments as node:fs), which change the folder
     and mark the path; marked paths are copied to the database straight
     after, as they are on disk then (so a burst of writes to one file is one
     copy, and the last write always wins);
   - flushFiles() waits for every copy; the server calls it before it exits.

   Reads stay plain node:fs, from the folder. One studio process owns the
   folder and the table (a Databricks App runs one). */

import * as fs from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { database } from "./db.js";

const here = dirname(fileURLToPath(import.meta.url));
export const dataDir = () => process.env.STUDIO_DATA_DIR ?? join(here, "..", ".data");
const enabled = () => process.env.STUDIO_STATE === "database";
const TABLE = `"studio"."files"`;
// The embedded database's own files, the local sample organisation, secrets and stored objects are never kept: they are not the studio's records (secrets stay in the host's secret store, objects in its object storage).
const KEPT = (rel: string) => !rel.startsWith("..") && !/^(pg|org|secrets|objects)(\/|$)/.test(rel) && !rel.endsWith(".tmp");

const relOf = (path: string) => relative(dataDir(), path).split(sep).join("/");

const dirty = new Set<string>();
const removedDirs = new Set<string>();
let flushing: Promise<void> | null = null;
let scheduled = false;
let failures = 0;

function mark(path: string) {
  if (!enabled()) return;
  const rel = relOf(path);
  if (!KEPT(rel)) return;
  dirty.add(rel);
  schedule();
}

function markRemoved(path: string) {
  if (!enabled()) return;
  const rel = relOf(path);
  if (rel.startsWith("..") || rel === "") return;
  removedDirs.add(rel);
  schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setImmediate(() => { scheduled = false; void flushFiles(); });
}

async function copyOut() {
  const db = await database();
  const removed = [...removedDirs];
  removedDirs.clear();
  const paths = [...dirty];
  dirty.clear();
  try {
    for (const rel of removed) await db.query(`DELETE FROM ${TABLE} WHERE path = $1 OR path LIKE $2`, [rel, `${rel.replace(/[\\%_]/g, "\\$&")}/%`]);
    for (const rel of paths) {
      const abs = join(dataDir(), rel);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        await db.query(`INSERT INTO ${TABLE} (path, content, updated_at) VALUES ($1, $2, now()) ON CONFLICT (path) DO UPDATE SET content = EXCLUDED.content, updated_at = now()`, [rel, fs.readFileSync(abs)]);
      } else {
        await db.query(`DELETE FROM ${TABLE} WHERE path = $1`, [rel]);
      }
    }
    failures = 0;
  } catch (e: any) {
    // Put them back, to try again: a database that suspended or restarted is back in a moment.
    for (const r of removed) removedDirs.add(r);
    for (const p of paths) dirty.add(p);
    failures++;
    console.error(`files: could not keep ${paths.length + removed.length} change(s) in the database (attempt ${failures}): ${e?.message ?? e}`);
    setTimeout(schedule, Math.min(30_000, 500 * 2 ** Math.min(failures, 6))).unref();
  }
}

/* Copy every marked path now; resolves when the database has them (or the attempt failed and is queued again). */
export async function flushFiles(): Promise<void> {
  if (!enabled()) return;
  while (flushing) await flushing;
  if (!dirty.size && !removedDirs.size) return;
  flushing = copyOut().finally(() => { flushing = null; });
  await flushing;
}

export function pendingFiles() {
  return dirty.size + removedDirs.size;
}

/* Bring the kept files back into the data folder. Returns how many. */
export async function restoreFiles(): Promise<number> {
  if (!enabled()) return 0;
  const db = await database();
  await db.exec(`CREATE SCHEMA IF NOT EXISTS "studio"; CREATE TABLE IF NOT EXISTS ${TABLE} (path text PRIMARY KEY, content bytea NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`);
  const rows = await db.query<{ path: string; content: Buffer }>(`SELECT path, content FROM ${TABLE}`);
  for (const r of rows) {
    if (!KEPT(r.path)) continue;
    const abs = join(dataDir(), r.path);
    fs.mkdirSync(dirname(abs), { recursive: true });
    fs.writeFileSync(abs, r.content);
  }
  return rows.length;
}

/* The node:fs calls the studio changes its folder with. */
export function writeFileSync(path: string, data: string | NodeJS.ArrayBufferView, options?: fs.WriteFileOptions) {
  fs.writeFileSync(path, data, options);
  mark(path);
}

export function renameSync(from: string, to: string) {
  fs.renameSync(from, to);
  mark(from);
  mark(to);
}

export function rmSync(path: string, options?: fs.RmOptions) {
  const wasDir = fs.existsSync(path) && fs.statSync(path).isDirectory();
  fs.rmSync(path, options);
  if (wasDir) markRemoved(path);
  else mark(path);
}

export { mkdirSync, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
