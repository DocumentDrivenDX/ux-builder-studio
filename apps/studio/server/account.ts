/* The studio's account: the organisation, its teams, and who may run it.

   - The organisation is this studio and its sign-in (one studio, one
     organisation). Everyone who signs in is a member.
   - Studio roles, separate from the roles inside each app:
     - admin: runs the organisation: its admins, every team, the
       organisation's library, and the sharing of any app (to recover one
       whose owner has left);
     - builder: makes and changes apps (the builder groups, auth.ts);
     - member: uses the apps shared with them.
   - A team is people and groups working together: its apps and its library
     belong to it. Each member is a team admin (manages the team), a builder
     (changes the team's apps, if they are a studio builder too) or a member
     (uses them). Members are people ("user:<email>") or the organisation's
     groups ("group:<id>"), so a team can follow a group the sign-in already
     keeps, or list people by hand.
   - Everyone also has their own space: the apps and library items they own.

   On your own (no sign-in, or the studio on this machine as you) you are the
   admin and a builder, and teams never get in the way: there is only you.

   Kept on the studio's Batten host with its other records
   (deploy/studio-records.mjs): the browser changes them there, through
   Batten's operations, whose rules are the ones described above; this
   server only reads them (records.ts), for its own routes' checks.
   STUDIO_ADMIN_GROUPS (comma separated) and the sign-in's admin groups (on
   Databricks, the workspace's "admins") always grant admin, so whoever runs
   the studio can't be locked out. Everyone who signs in is never an admin. */

import { matches, type Principal } from "./access.js";
import type { User } from "./auth.js";
import { rowsOf } from "./records.js";

export type TeamRole = "admin" | "builder" | "member";
export type TeamMember = { id: string; principal: Principal; role: TeamRole };
export type Team = { id: string; name: string; description: string; members: TeamMember[]; createdAt: string; createdBy: string };

const RANK: Record<TeamRole, number> = { member: 1, builder: 2, admin: 3 };
export const TEAM_ROLES: TeamRole[] = ["admin", "builder", "member"];

/* What the studio was started with: whether it is one person's, the groups
   the sign-in already makes admins, and the organisation's name. */
type Setup = { solo: boolean; adminGroups?: string[]; name: string };
let setup: Setup = { solo: true, name: "This studio" };
export function configureAccount(s: Setup) { setup = s; }
export const organisationName = () => setup.name;
export const isSolo = () => setup.solo;

const configAdmins = () => [...(setup.adminGroups ?? []), ...(process.env.STUDIO_ADMIN_GROUPS ?? "").split(",").map((s) => s.trim()).filter(Boolean)];

/* ---------- studio roles ---------- */

/* The admins the organisation keeps (its records), never everyone. */
export const admins = (): Principal[] => rowsOf("studio_admin").map((r) => String(r.principal)).filter((p) => p !== "everyone");

export function isAdmin(u: User): boolean {
  if (u.solo || setup.solo) return true;
  if (configAdmins().some((g) => u.groups.includes(g))) return true;
  return admins().some((p) => matches(u, p));
}
export const studioRoles = (u: User) => ({ admin: isAdmin(u), builder: u.builder });

/* ---------- teams ---------- */

export function listTeams(): Team[] {
  const members = rowsOf("team_member");
  return rowsOf("team").map((t) => ({
    id: String(t.id),
    name: String(t.name ?? ""),
    description: String(t.description ?? ""),
    createdAt: String(t.created_at ?? ""),
    createdBy: String(t.created_by ?? ""),
    members: members.filter((m) => String(m.team) === String(t.id)).map((m) => ({ id: String(m.id), principal: String(m.principal), role: m.role as TeamRole })),
  })).sort((a, b) => a.name.localeCompare(b.name));
}
export const getTeam = (id: string) => listTeams().find((t) => t.id === id) ?? null;

/* A person's role in a team: the highest any of their principals has there. */
export function teamRole(u: User, team: Team | string | null | undefined): TeamRole | null {
  const t = typeof team === "string" ? getTeam(team) : team;
  if (!t) return null;
  let best: TeamRole | null = null;
  for (const m of t.members) if (matches(u, m.principal) && (!best || RANK[m.role] > RANK[best])) best = m.role;
  return best;
}
export const atLeast = (role: TeamRole | null, need: TeamRole) => !!role && RANK[role] >= RANK[need];

/* The teams a person is in, with their role. */
export function teamsOf(u: User) {
  return listTeams().map((t) => ({ team: t, role: teamRole(u, t) })).filter((x) => x.role);
}
export const mayManageTeam = (u: User, t: Team) => isAdmin(u) || atLeast(teamRole(u, t), "admin");
/** May they make and change the team's apps and library items? */
export const mayBuildIn = (u: User, t: Team | string | null | undefined) => u.builder && atLeast(teamRole(u, t), "builder");
