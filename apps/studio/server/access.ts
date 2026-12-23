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
   else says they may. That is an app from before the studio kept sharing, or
   one whose sharing could not be read. The organisation's admins see which
   those are (the Organisation page) and name an owner. In a studio of one
   person's it is theirs.

   Kept on the studio's Batten host and changed there by the browser
   (src/batten.ts); the studio's server registers the apps it makes and removes
   (sharing.ts) and reads the rest. */

import { OWNER, type User } from "./auth.js";
import { atLeast, isAdmin, isSolo, teamRole } from "./account.js";
import { recordsInUse, rowsOf } from "./records.js";

export type Principal = string;
export type AppAccess = { owner: string | null; editors: Principal[]; users: Principal[]; roles?: Record<string, Principal[]>; team?: string | null };

/* An app the records don't have: nobody uses it until the studio's server registers it. */
const UNREGISTERED: AppAccess = { owner: null, editors: [], users: [] };

/* Who may do what with an app: kept on the studio's Batten host (records app and
   app_share, deploy/studio-records.mjs), read here from what the server last read
   (records.ts). Without a records host, a studio of one person's is all theirs, and
   any other can't say who may use an app. */
export function readAccess(appId: string): AppAccess {
  if (!recordsInUse()) return isSolo() ? { owner: OWNER.email, editors: [], users: [] } : UNREGISTERED;
  const app = rowsOf("app").find((r) => r.id === appId);
  if (!app) return UNREGISTERED;
  const shares = rowsOf("app_share").filter((r) => r.app === appId);
  const as = (kind: string) => shares.filter((r) => r.as === kind).map((r) => String(r.principal));
  const roles: Record<string, Principal[]> = {};
  for (const r of shares) if (r.as === "role" && r.role) (roles[r.role] ??= []).push(String(r.principal));
  return { owner: app.owner || (isSolo() ? OWNER.email : null), editors: as("editor"), users: as("user"), ...(Object.keys(roles).length ? { roles } : {}), ...(app.team ? { team: String(app.team) } : {}) };
}

const PRINCIPAL = /^(everyone|user:[^\s]+|group:[A-Za-z0-9_.-]+)$/;
export const validPrincipal = (p: string) => PRINCIPAL.test(p);

export const matches = (user: User, p: Principal) =>
  p === "everyone" || (p.startsWith("user:") && p.slice(5).toLowerCase() === user.email.toLowerCase()) || (p.startsWith("group:") && user.groups.includes(p.slice(6)));

export const isOwner = (user: User, a: AppAccess) => !!a.owner && a.owner.toLowerCase() === user.email.toLowerCase();
const inTeam = (user: User, a: AppAccess) => (a.owner && a.team ? teamRole(user, a.team) : null);
export const canEdit = (user: User, a: AppAccess) => user.builder && !!a.owner && (isOwner(user, a) || a.editors.some((p) => matches(user, p)) || atLeast(inTeam(user, a), "builder"));
export const canUse = (user: User, a: AppAccess) => !!a.owner && (isOwner(user, a) || canEdit(user, a) || a.users.some((p) => matches(user, p)) || !!inTeam(user, a));
export const canShare = (user: User, a: AppAccess) => isOwner(user, a) || atLeast(inTeam(user, a), "admin") || isAdmin(user);
