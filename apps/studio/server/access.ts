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

   An app with no owner is closed: nobody may open, change or run it, whatever
   else says they may. That is every app whose sharing file is missing (one
   from before apps were shared, too) or can't be read. The organisation's
   admins see which those are and name an owner, whose alone it then is. */

import { readFileSync } from "node:fs";
import { mkdirSync, renameSync, writeFileSync } from "./files.js";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { User } from "./auth.js";
import { atLeast, isAdmin, teamRole } from "./account.js";

export type Principal = string;
/** With no owner, the app is closed. */
export type AppAccess = { owner: string | null; editors: Principal[]; users: Principal[]; roles?: Record<string, Principal[]>; team?: string | null };

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = () => join(process.env.STUDIO_DATA_DIR ?? join(here, "..", ".data"), "apps");
const fileOf = (appId: string) => join(ROOT(), appId.replace(/[^a-z0-9.-]/gi, "_"), "access.json");
export const NOBODYS: AppAccess = { owner: null, editors: [], users: [] };

const principals = (v: unknown) => Array.isArray(v) && v.every((p) => typeof p === "string");
const readable = (a: any): a is AppAccess => typeof a?.owner === "string" && !!a.owner && principals(a.editors) && principals(a.users)
  && (a.team == null || typeof a.team === "string")
  && (a.roles === undefined || (!!a.roles && typeof a.roles === "object" && Object.values(a.roles).every(principals)));

export function readAccess(appId: string): AppAccess {
  try {
    const a = JSON.parse(readFileSync(fileOf(appId), "utf8"));
    if (readable(a)) return a;
  } catch { /* closed */ }
  return NOBODYS;
}

/* Written whole, then moved into place, so a crash never leaves half a file. */
export function writeAccess(appId: string, access: AppAccess) {
  const file = fileOf(appId), tmp = `${file}.${process.pid}.tmp`;
  mkdirSync(dirname(file), { recursive: true }); // a new app is shared before the rest of it is written
  writeFileSync(tmp, JSON.stringify(access, null, 2));
  renameSync(tmp, file);
}

const PRINCIPAL = /^(everyone|user:[^\s]+|group:[A-Za-z0-9_.-]+)$/;
export const EMAIL = /^[^\s@]+@[^\s@]+$/;
export const validPrincipal = (p: string) => PRINCIPAL.test(p);

export const matches = (user: User, p: Principal) =>
  p === "everyone" || (p.startsWith("user:") && p.slice(5).toLowerCase() === user.email.toLowerCase()) || (p.startsWith("group:") && user.groups.includes(p.slice(6)));

export const isOwner = (user: User, a: AppAccess) => !!a.owner && a.owner.toLowerCase() === user.email.toLowerCase();
const inTeam = (user: User, a: AppAccess) => (a.team ? teamRole(user, a.team) : null);
export const canEdit = (user: User, a: AppAccess) => user.builder && (isOwner(user, a) || a.editors.some((p) => matches(user, p)) || atLeast(inTeam(user, a), "builder"));
export const canUse = (user: User, a: AppAccess) => isOwner(user, a) || canEdit(user, a) || a.users.some((p) => matches(user, p)) || !!inTeam(user, a);
export const canShare = (user: User, a: AppAccess) => isOwner(user, a) || atLeast(inTeam(user, a), "admin") || isAdmin(user);
