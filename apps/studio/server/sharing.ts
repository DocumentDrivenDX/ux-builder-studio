/* The studio server's part in sharing apps, now that who may use each app is kept on
   the studio's Batten host (records app and app_share, deploy/studio-records.mjs):

   - it registers each app it makes (its owner, and its team) and unregisters each it
     removes, as its own identity there, since the apps themselves are still its own;
   - once, it brings in the sharing apps had before (each app's access.json, renamed
     access.imported.json once brought in, and kept);
   - it says when an app's sharing changed, so the pages showing it read it again.

   Everything else about sharing (who it is shared with, its team, its owner) is changed
   by the browser on Batten (src/batten.ts), with the records' rules. */

import { existsSync, readFileSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readAccess, validPrincipal, type AppAccess } from "./access.js";
import { isSolo } from "./account.js";
import { AppError } from "./apps.js";
import { OWNER } from "./auth.js";
import { recordsInUse, RecordsRefused, rowsOf, serverChange } from "./records.js";

const here = dirname(fileURLToPath(import.meta.url));
const appsDir = () => join(process.env.STUDIO_DATA_DIR ?? join(here, "..", ".data"), "apps");
const dirOf = (appId: string) => join(appsDir(), appId.replace(/[^a-z0-9.-]/gi, "_"));

const refused = (e: unknown) => {
  if (e instanceof RecordsRefused) return new AppError(409, e.code, e.message);
  return e;
};

/* Register an app the server just made: whoever made it owns it, in their own space or a team. */
export async function registerApp(appId: string, { owner, team }: { owner: string | null; team?: string | null }) {
  if (!recordsInUse()) return;
  await serverChange("register-app", { id: appId, ...(owner ? { owner: owner.toLowerCase() } : {}), ...(team ? { team } : {}) }).catch((e) => { throw refused(e); });
}

/* Forget an app the server removed, with everyone it was shared with. */
export async function unregisterApp(appId: string) {
  if (!recordsInUse() || !rowsOf("app").some((r) => r.id === appId)) return;
  await serverChange("unregister-app", { target: appId }).catch((e) => { throw refused(e); });
}

/* ---------- the sharing apps had before ---------- */

const OLD = ["access.json", "access.imported.json"];
const principals = (v: unknown) => Array.isArray(v) && v.every((p) => typeof p === "string");
const readable = (a: any): a is AppAccess => typeof a?.owner === "string" && !!a.owner && principals(a.editors ?? []) && principals(a.users ?? [])
  && (a.team == null || typeof a.team === "string")
  && (a.roles == null || (typeof a.roles === "object" && Object.values(a.roles).every(principals)));
/* What the app's file says. With no file, a damaged one, or one naming no owner: nobody's,
   shared with nobody, so the app is closed until an admin names its owner (access.ts). */
function oldAccess(appId: string): { file: string | null; access: AppAccess } {
  for (const name of OLD) {
    const f = join(dirOf(appId), name);
    if (!existsSync(f)) continue;
    try {
      const a = JSON.parse(readFileSync(f, "utf8"));
      if (readable(a)) return { file: f, access: a };
    } catch { /* damaged */ }
    console.warn(`sharing: ${appId}'s ${name} can't be read or names no owner: the app is closed until an admin names one. The file is kept`);
    break;
  }
  return { file: null, access: { owner: isSolo() ? OWNER.email : null, editors: [], users: [] } };
}

/* Bring in each app the records don't have yet: its owner, team and shares as its
   access.json said. A team the records don't know is left out. */
export async function importSharing(appIds: string[]) {
  if (!recordsInUse()) return { imported: [] as string[] };
  const known = new Set(rowsOf("app").map((r) => String(r.id)));
  const teams = new Set(rowsOf("team").map((r) => String(r.id)));
  const imported: string[] = [];
  for (const id of appIds) {
    if (known.has(id)) continue;
    const { file, access } = oldAccess(id);
    await serverChange("register-app", { id, ...(access.owner ? { owner: access.owner.toLowerCase() } : {}), ...(access.team && teams.has(access.team) ? { team: access.team } : {}) });
    const share = async (principal: string, as: string, role?: string) => {
      if (!validPrincipal(principal)) return;
      await serverChange("share-app", { id: crypto.randomUUID(), app: id, principal, as, ...(role ? { role } : {}) }).catch((e) => { if (!(e instanceof RecordsRefused)) throw e; });
    };
    for (const p of access.editors ?? []) await share(p, "editor");
    for (const p of access.users ?? []) await share(p, "user");
    for (const [role, list] of Object.entries(access.roles ?? {})) for (const p of list ?? []) await share(p, "role", role);
    if (file?.endsWith("access.json")) renameSync(file, join(dirname(file), "access.imported.json"));
    imported.push(id);
  }
  return { imported };
}

/* ---------- changes ---------- */

/* What the records keep about each app, by the kind of change the studio's pages listen
   for: its sharing, its notices, its paused schedules, and its release channels and
   groups. Each as last read, to tell which changed on Batten since. */
const KINDS: Array<[kind: string, of: (appId: string) => unknown]> = [
  ["access", (id) => readAccess(id)],
  ["notices", (id) => [rowsOf("app_notice").filter((r) => r.app === id), rowsOf("notice_dismissal").length]],
  ["schedules", (id) => rowsOf("schedule_pause").filter((r) => r.app === id)],
  ["release", (id) => [rowsOf("release_channel").filter((r) => r.app === id), rowsOf("release_group_member").filter((r) => r.app === id)]],
];
let seen = new Map<string, string>();
export function recordChanges(appIds: string[]): Array<{ appId: string; kind: string }> {
  const now = new Map<string, string>();
  for (const id of appIds) for (const [kind, of] of KINDS) now.set(`${kind}\u0000${id}`, JSON.stringify(of(id)));
  const changed = [...now].filter(([k, sig]) => seen.has(k) && seen.get(k) !== sig).map(([k]) => { const [kind, appId] = k.split("\u0000"); return { appId, kind }; });
  seen = now;
  return changed;
}
