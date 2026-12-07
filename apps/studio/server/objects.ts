/* The studio's object storage: bytes kept by key, in Batten's terms
   (CONTRACT-006, interface batten.storage.objects/1). The studio declares
   what it needs in its own batten.application document (requirement
   "storage", resource "conversation-files": read, stat, write, delete and
   list, with create_only) and each host profile binds it:

     local       uxbs.objects.local    a folder under the studio's data folder
     databricks  uxbs.objects.volumes  a Unity Catalog volume, through the
                                       workspace Files API, as the app's
                                       service principal

   Batten's own providers (batten.storage.local, batten.databricks.volumes)
   are Python and run in Batten's host; the studio is a Node process, so it
   carries these two adapters of the same contract, for the part of it the
   studio asks for. What they keep to:

   - keys: nonempty, "/"-separated segments; no leading or trailing "/", no
     empty, "." or ".." segment, no backslash, colon, NUL or control
     character; compared exactly, never decoded, trimmed or folded;
   - write is create-only (condition "absent"): an existing key refuses with
     precondition_failed and is never overwritten; a write publishes whole
     or not at all;
   - delete removes exactly one object; a missing one is "absent";
   - list is shallow by default (immediate objects and child prefixes),
     recursive when asked, bounded by a limit, with an opaque cursor;
   - errors are a StorageError with the contract's code and effect, and
     never carry a native path or a native error's body.

   No application metadata lives here: what a key holds (a file's name,
   type, who attached it) is the studio's own record. */

import { createHash, randomUUID } from "node:crypto";
import { constants, promises as fsp } from "node:fs";
import { join, sep } from "node:path";
import { dataDir } from "./files.js";
import { binding } from "./host.js";
import { needHost, serviceToken } from "./databricks.js";

export type StorageErrorCode = "invalid_key" | "invalid_request" | "denied" | "not_found" | "precondition_failed" | "path_conflict" | "unsupported" | "limit_exceeded" | "unavailable" | "timeout" | "io_failure";
export class StorageError extends Error {
  constructor(public code: StorageErrorCode, message: string, public effect: "none" | "unknown" = "none") {
    super(message);
  }
}

export type ObjectInfo = { key: string; size_bytes: number; modified_at: string | null; version: string | null };
export type ListPage = { items: ObjectInfo[]; common_prefixes: string[]; cursor: string | null };

export interface ObjectStore {
  /** The provider, and where the bytes are, said plainly (no credentials). */
  provider: string;
  where: string;
  stat(key: string): Promise<ObjectInfo>;
  read(key: string, range?: { offset: number; length?: number | null }): Promise<Buffer>;
  /** Create-only: refuses with precondition_failed when the key exists. */
  write(key: string, bytes: Uint8Array): Promise<ObjectInfo>;
  delete(key: string): Promise<"deleted" | "absent">;
  list(options: { prefix?: string; recursive?: boolean; limit: number; cursor?: string | null }): Promise<ListPage>;
}

/* ---------- keys ---------- */

const MAX_KEY_BYTES = 1024;
const MAX_DEPTH = 16;
export function checkKey(key: string) {
  if (typeof key !== "string" || !key) throw new StorageError("invalid_key", "A key is nonempty text");
  if (Buffer.byteLength(key) > MAX_KEY_BYTES) throw new StorageError("invalid_key", `A key is at most ${MAX_KEY_BYTES} bytes`);
  if (key.startsWith("/") || key.endsWith("/")) throw new StorageError("invalid_key", "A key has no leading or trailing slash");
  const segments = key.split("/");
  if (segments.length > MAX_DEPTH) throw new StorageError("invalid_key", `A key has at most ${MAX_DEPTH} segments`);
  for (const s of segments) {
    if (!s || s === "." || s === "..") throw new StorageError("invalid_key", "A key has no empty, '.' or '..' segment");
    // eslint-disable-next-line no-control-regex
    if (/[\\:\u0000-\u001f\u007f]/.test(s)) throw new StorageError("invalid_key", "A key has no backslash, colon or control character");
  }
  return segments;
}
const checkPrefix = (prefix = "") => {
  if (!prefix) return "";
  if (!prefix.endsWith("/")) throw new StorageError("invalid_request", "A list prefix is empty, or a key followed by '/'");
  checkKey(prefix.slice(0, -1));
  return prefix;
};
const checkLimit = (limit: number) => {
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new StorageError("invalid_request", "A list limit is 1 to 1000");
};
const checkRange = (range?: { offset: number; length?: number | null }) => {
  if (!range) return;
  if (!Number.isInteger(range.offset) || range.offset < 0) throw new StorageError("invalid_request", "A range's offset is a whole number, 0 or more");
  if (range.length != null && (!Number.isInteger(range.length) || range.length < 0)) throw new StorageError("invalid_request", "A range's length is a whole number, 0 or more");
};
const cursorOf = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const fromCursor = <T>(c: string | null | undefined): T | null => {
  if (!c) return null;
  try {
    return JSON.parse(Buffer.from(c, "base64url").toString("utf8")) as T;
  } catch {
    throw new StorageError("invalid_request", "That list cursor is not one this store gave");
  }
};

/* ---------- on this machine ---------- */

/* Each key segment is one directory or file name under the root. A segment
   is written as itself when it is plain (letters, digits, "-", "_", "." and
   not starting with "."), else as "~" and its hex: an injective encoding, so
   two keys never share a file, even on a case-insensitive disk (plain
   segments that differ only in case are encoded too). */
const PLAIN = /^[a-z0-9_-][a-z0-9._-]*$/;
const encodeSegment = (s: string) => (PLAIN.test(s) ? s : `~${Buffer.from(s, "utf8").toString("hex")}`);
const decodeSegment = (s: string) => (s.startsWith("~") ? Buffer.from(s.slice(1), "hex").toString("utf8") : s);

export function localObjects(root: string): ObjectStore {
  const pathOf = (key: string) => join(root, ...checkKey(key).map(encodeSegment));
  const STAGING = ".staging";
  const io = (e: any, key: string): never => {
    if (e instanceof StorageError) throw e;
    if (e?.code === "ENOENT") throw new StorageError("not_found", "There is no such object");
    if (e?.code === "ENOTDIR" || e?.code === "EISDIR") throw new StorageError("path_conflict", "A key collides with another object's path");
    if (e?.code === "EEXIST") throw new StorageError("precondition_failed", "An object with that key exists");
    throw new StorageError("io_failure", `The local store failed on ${key.split("/")[0]}/…`, "unknown");
  };
  // Links are refused: the store keeps regular files beneath its root, nothing else.
  const regular = async (p: string) => {
    const st = await fsp.lstat(p);
    if (!st.isFile()) throw new StorageError(st.isDirectory() ? "path_conflict" : "denied", "Not an object of this store");
    return st;
  };
  const info = (key: string, st: { size: number; mtimeMs: number; ino: number }): ObjectInfo => ({ key, size_bytes: st.size, modified_at: new Date(st.mtimeMs).toISOString(), version: null });
  return {
    provider: "uxbs.objects.local",
    where: "a folder in the studio's data folder",
    async stat(key) {
      const p = pathOf(key);
      try {
        return info(key, await regular(p));
      } catch (e) {
        return io(e, key);
      }
    },
    async read(key, range) {
      checkRange(range);
      const p = pathOf(key);
      try {
        const st = await regular(p);
        const offset = range?.offset ?? 0;
        if (offset > st.size) throw new StorageError("invalid_request", "That range starts past the object's end");
        const length = Math.min(range?.length ?? st.size - offset, st.size - offset);
        const fh = await fsp.open(p, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        try {
          const buf = Buffer.alloc(length);
          let got = 0;
          while (got < length) {
            const { bytesRead } = await fh.read(buf, got, length - got, offset + got);
            if (!bytesRead) break;
            got += bytesRead;
          }
          return buf.subarray(0, got);
        } finally {
          await fh.close();
        }
      } catch (e) {
        return io(e, key);
      }
    },
    async write(key, bytes) {
      const p = pathOf(key);
      const staging = join(root, STAGING, randomUUID());
      try {
        await fsp.mkdir(join(root, STAGING), { recursive: true });
        // A key whose parent is another object collides with it.
        await fsp.mkdir(p.slice(0, p.lastIndexOf(sep)), { recursive: true }).catch((e: any) => {
          throw e?.code === "EEXIST" || e?.code === "ENOTDIR" ? new StorageError("path_conflict", "A key collides with another object's path") : e;
        });
        await fsp.writeFile(staging, bytes, { flag: "wx", mode: 0o600 });
        // A hard link publishes the whole file at once, and fails if the key exists: create-only at the commit point.
        await fsp.link(staging, p);
        return info(key, await fsp.lstat(p));
      } catch (e: any) {
        if (e?.code === "EEXIST" && (await fsp.lstat(p).catch(() => null))?.isDirectory()) throw new StorageError("path_conflict", "A key collides with another object's path");
        return io(e, key);
      } finally {
        await fsp.rm(staging, { force: true }).catch(() => {});
      }
    },
    async delete(key) {
      const p = pathOf(key);
      try {
        await regular(p);
        await fsp.unlink(p);
        return "deleted";
      } catch (e: any) {
        if (e?.code === "ENOENT") return "absent";
        return io(e, key);
      }
    },
    async list({ prefix = "", recursive = false, limit, cursor }) {
      checkLimit(limit);
      const base = checkPrefix(prefix);
      const after = fromCursor<{ after: string }>(cursor)?.after ?? null;
      const dir = base ? pathOf(base.slice(0, -1)) : root;
      const items: ObjectInfo[] = [];
      const prefixes: string[] = [];
      const walk = async (d: string, keyPrefix: string): Promise<void> => {
        let entries: import("node:fs").Dirent[];
        try {
          entries = await fsp.readdir(d, { withFileTypes: true });
        } catch (e: any) {
          if (e?.code === "ENOENT") return;
          throw e;
        }
        entries.sort((a, b) => (a.name < b.name ? -1 : 1));
        for (const ent of entries) {
          if (!keyPrefix && ent.name === STAGING) continue;
          const key = keyPrefix + decodeSegment(ent.name);
          if (ent.isDirectory()) {
            if (recursive) await walk(join(d, ent.name), `${key}/`);
            else prefixes.push(`${key}/`);
          } else if (ent.isFile()) {
            const st = await fsp.lstat(join(d, ent.name));
            items.push(info(key, st));
          }
        }
      };
      try {
        await walk(dir, base);
      } catch (e) {
        return io(e, base || "(root)");
      }
      // One ordered sequence of objects and prefixes; the cursor is the last one given.
      const all = [...items.map((i) => ({ k: i.key, i })), ...prefixes.map((p) => ({ k: p, p }))].sort((a, b) => (a.k < b.k ? -1 : 1)).filter((x) => after === null || x.k > after);
      const page = all.slice(0, limit);
      return {
        items: page.flatMap((x) => ("i" in x && x.i ? [x.i] : [])),
        common_prefixes: page.flatMap((x) => ("p" in x && x.p ? [x.p] : [])),
        cursor: all.length > limit ? cursorOf({ after: page.at(-1)!.k }) : null,
      };
    },
  };
}

/* ---------- a Unity Catalog volume ---------- */

/* The workspace Files API (/api/2.0/fs/files and /fs/directories), as the
   app's service principal. Each key segment is encoded once; uploads say
   overwrite=false, so the Files API itself refuses an existing key (409).
   The service principal's grant on the volume is the native authority; the
   studio decides who may reach which key (a person reaches only their own
   conversations' files), so this binding claims no per-person enforcement
   in Unity Catalog (CONTRACT-006, "a host may use a service principal"). */
export function volumeObjects(volumeRoot: string, opts: { token?: () => Promise<string>; host?: () => string; fetcher?: typeof fetch } = {}): ObjectStore {
  const rootPath = volumeRoot.replace(/\/+$/, "");
  if (!/^\/Volumes\/[^/]+\/[^/]+\/[^/]+(\/.*)?$/.test(rootPath)) throw new Error(`A volume root is /Volumes/<catalog>/<schema>/<volume>[/prefix], not ${volumeRoot}`);
  const token = opts.token ?? serviceToken;
  const host = opts.host ?? needHost;
  const f = opts.fetcher ?? fetch;
  const encodePath = (path: string) => path.split("/").map((s) => encodeURIComponent(s)).join("/");
  const pathOf = (key: string) => `${rootPath}/${checkKey(key).join("/")}`;
  const call = async (method: string, api: "files" | "directories", path: string, init: { query?: Record<string, string>; headers?: Record<string, string>; body?: Uint8Array } = {}) => {
    const q = init.query ? `?${new URLSearchParams(init.query)}` : "";
    let res: Response;
    try {
      res = await f(`${host()}/api/2.0/fs/${api}${encodePath(path)}${q}`, {
        method,
        headers: { authorization: `Bearer ${await token()}`, ...(init.headers ?? {}) },
        ...(init.body ? { body: init.body as any } : {}),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e: any) {
      throw new StorageError(e?.name === "TimeoutError" ? "timeout" : "unavailable", "The workspace Files API did not answer", method === "GET" || method === "HEAD" ? "none" : "unknown");
    }
    return res;
  };
  const fail = async (res: Response, mutation: boolean): Promise<never> => {
    const body: any = await res.json().catch(() => ({}));
    const code = String(body?.error_code ?? "");
    if (res.status === 404 || code === "NOT_FOUND" || code === "RESOURCE_DOES_NOT_EXIST") throw new StorageError("not_found", "There is no such object");
    if (res.status === 409 || code === "ALREADY_EXISTS" || code === "RESOURCE_ALREADY_EXISTS") throw new StorageError("precondition_failed", "An object with that key exists");
    if (res.status === 401 || res.status === 403) throw new StorageError("denied", "The volume refused the studio's service principal");
    if (res.status === 416) throw new StorageError("invalid_request", "That range starts past the object's end");
    if (res.status === 413) throw new StorageError("limit_exceeded", "The object is larger than the volume takes", mutation ? "unknown" : "none");
    throw new StorageError(res.status >= 500 ? "unavailable" : "io_failure", `The volume answered ${res.status}`, mutation ? "unknown" : "none");
  };
  const infoOf = (key: string, res: Response): ObjectInfo => {
    const modified = res.headers.get("last-modified");
    return { key, size_bytes: Number(res.headers.get("content-length") ?? 0), modified_at: modified ? new Date(modified).toISOString() : null, version: null };
  };
  return {
    provider: "uxbs.objects.volumes",
    where: `the Unity Catalog volume ${rootPath.split("/").slice(2, 5).join(".")}`,
    async stat(key) {
      const res = await call("HEAD", "files", pathOf(key));
      if (!res.ok) return fail(res, false);
      return infoOf(key, res);
    },
    async read(key, range) {
      checkRange(range);
      const want = range && (range.offset > 0 || range.length != null);
      if (range?.length === 0) return Buffer.alloc(0);
      const res = await call("GET", "files", pathOf(key), want ? { headers: { range: `bytes=${range!.offset}-${range!.length != null ? range!.offset + range!.length - 1 : ""}` } } : {});
      if (!res.ok) return fail(res, false);
      const bytes = Buffer.from(await res.arrayBuffer());
      // A server that ignored the range would hand back the whole object: refuse that as a range.
      if (want && res.status !== 206) throw new StorageError("io_failure", "The volume did not honour the byte range");
      return bytes;
    },
    async write(key, bytes) {
      const res = await call("PUT", "files", pathOf(key), { query: { overwrite: "false" }, headers: { "content-type": "application/octet-stream" }, body: bytes });
      if (!res.ok) return fail(res, true);
      return { key, size_bytes: bytes.byteLength, modified_at: new Date().toISOString(), version: null };
    },
    async delete(key) {
      const res = await call("DELETE", "files", pathOf(key));
      if (res.ok) return "deleted";
      if (res.status === 404) return "absent";
      return fail(res, true);
    },
    async list({ prefix = "", recursive = false, limit, cursor }) {
      checkLimit(limit);
      const base = checkPrefix(prefix);
      type State = { stack: string[]; token: string | null };
      const state: State = fromCursor<State>(cursor) ?? { stack: [base], token: null };
      const items: ObjectInfo[] = [];
      const prefixes: string[] = [];
      // Native pages, one directory at a time; recursion keeps a bounded stack of directories still to read.
      let requests = 0;
      while (state.stack.length && items.length + prefixes.length < limit && requests < 20) {
        const dirKey = state.stack[0];
        const dirPath = dirKey ? `${rootPath}/${dirKey.slice(0, -1)}` : rootPath;
        const res = await call("GET", "directories", `${dirPath}/`, { query: { page_size: String(Math.min(1000, limit - items.length - prefixes.length)), ...(state.token ? { page_token: state.token } : {}) } });
        requests++;
        if (res.status === 404) { state.stack.shift(); state.token = null; continue; }
        if (!res.ok) return fail(res, false);
        const body: any = await res.json();
        for (const c of body.contents ?? []) {
          const name = String(c.name ?? String(c.path ?? "").split("/").pop());
          if (c.is_directory) {
            if (recursive) state.stack.push(`${dirKey}${name}/`);
            else prefixes.push(`${dirKey}${name}/`);
          } else {
            items.push({ key: `${dirKey}${name}`, size_bytes: Number(c.file_size ?? 0), modified_at: c.last_modified ? new Date(Number(c.last_modified)).toISOString() : null, version: null });
          }
        }
        state.token = body.next_page_token ?? null;
        if (!state.token) state.stack.shift();
      }
      return { items, common_prefixes: prefixes, cursor: state.stack.length ? cursorOf(state) : null };
    },
  };
}

/* ---------- the host's binding ---------- */

/** The volume root a host binds: STUDIO_FILES_VOLUME, as /Volumes/c/s/v[/prefix] or c.s.v. */
export function volumeRootOf(value: string) {
  const v = value.trim();
  if (v.startsWith("/Volumes/")) return v;
  const parts = v.split(".");
  if (parts.length === 3 && parts.every(Boolean)) return `/Volumes/${parts.join("/")}`;
  throw new Error(`STUDIO_FILES_VOLUME is a volume (catalog.schema.volume or /Volumes/catalog/schema/volume), not ${value}`);
}

const stores = new Map<string, ObjectStore>();
/** The store bound to one of the studio's storage requirements on this host. */
export function objectStore(requirement = "storage"): ObjectStore {
  const hit = stores.get(requirement);
  if (hit) return hit;
  const b = binding(requirement);
  let store: ObjectStore;
  if (b?.provider === "uxbs.objects.volumes") {
    // The binding names where the root comes from (env:NAME), or the root itself.
    const root = String((b.settings as any)?.storage?.volume_root ?? "env:STUDIO_FILES_VOLUME");
    const named = root.startsWith("env:") ? process.env[root.slice(4)] : root;
    if (!named) throw new Error(`This host keeps conversation files in a Unity Catalog volume: set ${root.startsWith("env:") ? root.slice(4) : "the binding's volume_root"} (the app's volume resource)`);
    store = volumeObjects(volumeRootOf(named));
  } else {
    const root = String((b?.settings as any)?.storage?.root ?? "data:objects");
    store = localObjects(root.startsWith("data:") ? join(dataDir(), root.slice(5)) : root);
  }
  stores.set(requirement, store);
  return store;
}
/* For tests: forget the chosen stores (e.g. after changing STUDIO_DATA_DIR). */
export const resetObjectStores = () => stores.clear();

export const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
