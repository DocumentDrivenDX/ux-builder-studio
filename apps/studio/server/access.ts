/* Who may do what with an app in the studio: separate from the app's
   definition (its design) and from its data (which the catalog governs).

   - The owner (who created it) may change it and share it.
   - Editors may change it; users may open and use it.
   - Editors and users are people ("user:<email>"), groups ("group:<id>") or
     everyone in the organisation ("everyone").
   - Changing any app needs a builder (a member of the builder groups).
   - Roles: who has each of the app's roles when they use its live data,
     beyond the groups its definition names (the owner manages them here).

   - An app belongs to its owner's own space, or to a team (account.ts): a
     team's builders and admins may change it (if they are studio builders),
     its members may use it, and its admins may share it and move it.
   - The organisation's admins may share and move any app, to recover one
     whose owner has left; they don't change apps they can't otherwise.

   Apps made before sign-in existed have no sharing file and no owner: every
   builder may change them, and everyone may use them. They are told by when
   they were made: every app since has had a sharing file from the start.

   An app whose sharing file is missing or can't be read (damaged, or without
   what it must say) is closed: nobody may open, change or run it, and its
   owner and the organisation's admins are told why. Sharing it again opens
   it. Who owns it is kept beside the file (owner.json) for that. */

import { existsSync, readFileSync } from "node:fs";
import { mkdirSync, renameSync, writeFileSync } from "./files.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { User } from "./auth.js";
import { atLeast, isAdmin, teamRole } from "./account.js";

export type Principal = string;
export type AppAccess = { owner: string | null; editors: Principal[]; users: Principal[]; roles?: Record<string, Principal[]>; team?: string | null; /** The sharing file is missing or can't be read: the app is closed. */ damaged?: true };

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = () => join(process.env.STUDIO_DATA_DIR ?? join(here, "..", ".data"), "apps");
const fileOf = (appId: string) => join(ROOT(), appId.replace(/[^a-z0-9.-]/gi, "_"), "access.json");
const LEGACY: AppAccess = { owner: null, editors: ["everyone"], users: ["everyone"] };

/* When the studio began to keep who an app is shared with (its first version that did). */
const SHARING_SINCE = Date.parse("2026-11-17T18:35:49Z");
const madeBeforeSharing = (appId: string) => {
  try { return Date.parse(JSON.parse(readFileSync(join(dirname(fileOf(appId)), "history.json"), "utf8"))[0].at) < SHARING_SINCE; } catch { return false; }
};
const ownerFileOf = (appId: string) => join(dirname(fileOf(appId)), "owner.json");

/* Written whole, then moved into place, so a crash never leaves half a file. */
const write = (file: string, value: unknown) => {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
};

const principals = (v: unknown) => Array.isArray(v) && v.every((p) => typeof p === "string");
const nameOrNone = (v: unknown) => v === null || typeof v === "string";
const readable = (a: any): a is AppAccess => !!a && typeof a === "object" && nameOrNone(a.owner) && principals(a.editors) && principals(a.users)
  && (a.team === undefined || nameOrNone(a.team))
  && (a.roles === undefined || (!!a.roles && typeof a.roles === "object" && Object.values(a.roles).every(principals)));

/* Whose a closed app is: what is kept beside the file, or what is left of the file itself. */
function ownerOf(appId: string, rest: string): string | null {
  try {
    const kept = JSON.parse(readFileSync(ownerFileOf(appId), "utf8"))?.owner;
    if (typeof kept === "string") return kept;
  } catch { /* none kept */ }
  return /"owner"\s*:\s*"([^"\\]+)"/.exec(rest)?.[1] ?? null;
}

export function readAccess(appId: string): AppAccess {
  const f = fileOf(appId);
  if (!existsSync(f) && !existsSync(ownerFileOf(appId)) && madeBeforeSharing(appId)) return LEGACY;
  let text = "";
  try {
    text = readFileSync(f, "utf8");
    const { damaged: _, ...a } = JSON.parse(text);
    if (readable(a)) {
      // Apps shared before the owner was kept beside the file. Not being able to keep it now changes nothing.
      if (a.owner && !existsSync(ownerFileOf(appId))) try { write(ownerFileOf(appId), { owner: a.owner }); } catch { /* the next reading tries again */ }
      return a;
    }
  } catch { /* closed, below */ }
  return { owner: ownerOf(appId, text), editors: [], users: [], damaged: true };
}

export function writeAccess(appId: string, access: AppAccess) {
  mkdirSync(dirname(fileOf(appId)), { recursive: true }); // a new app is shared before the rest of it is written
  write(ownerFileOf(appId), { owner: access.owner });
  write(fileOf(appId), access);
}

const PRINCIPAL = /^(everyone|user:[^\s]+|group:[A-Za-z0-9_.-]+)$/;
export const validPrincipal = (p: string) => PRINCIPAL.test(p);

export const matches = (user: User, p: Principal) =>
  p === "everyone" || (p.startsWith("user:") && p.slice(5).toLowerCase() === user.email.toLowerCase()) || (p.startsWith("group:") && user.groups.includes(p.slice(6)));

export const isOwner = (user: User, a: AppAccess) => !!a.owner && a.owner.toLowerCase() === user.email.toLowerCase();
const inTeam = (user: User, a: AppAccess) => (a.team ? teamRole(user, a.team) : null);
export const canEdit = (user: User, a: AppAccess) => !a.damaged && user.builder && (isOwner(user, a) || a.editors.some((p) => matches(user, p)) || atLeast(inTeam(user, a), "builder"));
export const canUse = (user: User, a: AppAccess) => !a.damaged && (isOwner(user, a) || canEdit(user, a) || a.users.some((p) => matches(user, p)) || !!inTeam(user, a));
export const canShare = (user: User, a: AppAccess) => isOwner(user, a) || (!a.owner && !a.damaged && user.builder) || atLeast(inTeam(user, a), "admin") || isAdmin(user);
