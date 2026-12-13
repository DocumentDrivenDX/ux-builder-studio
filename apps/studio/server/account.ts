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

   Kept in the studio's data folder (account.json), started with the studio.
   STUDIO_ADMIN_GROUPS (comma separated) always grants admin, so whoever runs
   the studio can't be locked out; otherwise the admins are the ones chosen
   here, which the file says in so many words (chosen: true). Until then there
   are none, and some may choose the first, which is all they may do as one:
   in a new studio (chosen: false) any builder; in a record from before this
   was marked (no chosen), the people and groups it lists, and nobody else.

   An account.json that can't be read, or is missing from a studio that has
   anything else people made (KEPT), makes nobody an admin and nobody part of a team, and
   nobody there may choose: an admin from STUDIO_ADMIN_GROUPS starts the record
   again by choosing the admins. */

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, mkdirSync, renameSync, writeFileSync } from "./files.js";
import { matches, validPrincipal, type Principal } from "./access.js";
import { AppError } from "./apps.js";
import type { User } from "./auth.js";

export type TeamRole = "admin" | "builder" | "member";
export type TeamMember = { principal: Principal; role: TeamRole };
export type Team = { id: string; name: string; description: string; members: TeamMember[]; createdAt: string; createdBy: string };
type Account = { /** Admins once chosen; before that, who may choose them. */ admins: Principal[]; /** Someone chose them; false in a new studio, missing in a record from before this was marked. */ chosen?: boolean; teams: Team[]; damaged?: true };

const RANK: Record<TeamRole, number> = { member: 1, builder: 2, admin: 3 };
export const TEAM_ROLES: TeamRole[] = ["admin", "builder", "member"];
const fileOf = () => join(dataDir(), "account.json");

/* What the studio was started with: whether it is one person's, and its name. A new studio's record starts here, so one that is missing later is known to be lost. */
let setup = { solo: true, name: "This studio" };
export function configureAccount(s: typeof setup) {
  setup = s;
  if (!existsSync(fileOf()) && !read().damaged) write({ admins: [], chosen: false, teams: [] });
}
export const organisationName = () => setup.name;
export const isSolo = () => setup.solo;

const principals = (v: unknown): v is Principal[] => Array.isArray(v) && v.every((p) => typeof p === "string");
const readableTeam = (t: any) => !!t && typeof t.id === "string" && typeof t.name === "string" && Array.isArray(t.members) && t.members.every((m: any) => typeof m?.principal === "string" && TEAM_ROLES.includes(m.role));

const has = (folder: string) => { const d = join(dataDir(), folder); return existsSync(d) && readdirSync(d).length > 0; };

/* What people make in a studio: with any of it there, the studio isn't new. */
const KEPT = ["apps", "conversations", "library", "brand/kits", "brand/captures"];

function read(): Account {
  if (!existsSync(fileOf()) && !KEPT.some(has)) return { admins: [], chosen: false, teams: [] };
  try {
    const { admins = [], chosen, teams } = JSON.parse(readFileSync(fileOf(), "utf8"));
    if (Array.isArray(teams) && teams.every(readableTeam) && principals(admins) && [true, false, undefined].includes(chosen)) return { admins, chosen, teams };
  } catch { /* damaged, or lost */ }
  return { admins: [], teams: [], damaged: true };
}
function write({ admins, chosen, teams, damaged }: Account) {
  const f = fileOf();
  mkdirSync(dataDir(), { recursive: true });
  // What is left of a damaged record is kept, for whoever can still read something in it.
  if (damaged && existsSync(f)) renameSync(f, join(dataDir(), `account.damaged-${Date.now()}.json`));
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ chosen, admins, teams }, null, 2));
  renameSync(tmp, f);
}
/* The record, to change a team in it. */
function readWhole(): Account {
  const a = read();
  if (a.damaged) throw new AppError(423, "ACCOUNT_DAMAGED", "The record of this organisation's admins and teams is damaged or missing, so teams can't be changed until an admin named in the studio's settings (STUDIO_ADMIN_GROUPS) chooses its admins again");
  return a;
}

const envAdmin = (u: User) => (process.env.STUDIO_ADMIN_GROUPS ?? "").split(",").some((g) => g.trim() && u.groups.includes(g.trim()));

/* ---------- studio roles ---------- */

export const isAdmin = (u: User) => !!u.solo || envAdmin(u) || admins().some((p) => matches(u, p));
/** An admin; before any is chosen, a builder in a new studio, or whoever an older record lists. */
export const mayChooseAdmins = (u: User) => { const a = read(); return isAdmin(u) || (a.chosen === false ? u.builder : a.admins.some((p) => matches(u, p))); };
export const accountState = () => { const { chosen, damaged } = read(); return { adminsChosen: !!chosen, ...(damaged ? { damaged } : {}) }; };
export const studioRoles = (u: User) => ({ admin: isAdmin(u), builder: u.builder });
export const admins = () => { const a = read(); return a.chosen ? a.admins : []; };

export function setAdmins(u: User, next: unknown) {
  if (!mayChooseAdmins(u)) throw new AppError(403, "NOT_ADMIN", "Only the organisation's admins may change who its admins are");
  const list = [...new Set((Array.isArray(next) ? next : []).map(String).filter(validPrincipal))];
  if (!list.length) throw new AppError(422, "ADMINS_REQUIRED", "The organisation needs at least one admin");
  // Whoever changes the list stays able to change it, unless the studio's own setting already makes them an admin.
  if (!list.some((p) => matches(u, p)) && !envAdmin(u)) throw new AppError(422, "ADMIN_SELF", "You would no longer be an admin: keep yourself, or a group you are in, on the list");
  const a = read();
  write({ ...a, admins: list, chosen: true });
  return list;
}

/* ---------- teams ---------- */

export const listTeams = () => read().teams;
export const getTeam = (id: string) => read().teams.find((t) => t.id === id) ?? null;

/* A person's role in a team: the highest any of their principals has there. */
export function teamRole(u: User, team: Team | string | null | undefined): TeamRole | null {
  const t = typeof team === "string" ? getTeam(team) : team;
  if (!t) return null;
  let best: TeamRole | null = null;
  for (const m of t.members) if (matches(u, m.principal) && (!best || RANK[m.role] > RANK[best])) best = m.role;
  return best;
}
export const atLeast = (role: TeamRole | null, need: TeamRole) => !!role && RANK[role] >= RANK[need];

/* The teams a person is in, with their role (an admin sees every team, as admin of none it isn't in). */
export function teamsOf(u: User) {
  return read().teams.map((t) => ({ team: t, role: teamRole(u, t) })).filter((x) => x.role);
}
export const mayManageTeam = (u: User, t: Team) => isAdmin(u) || atLeast(teamRole(u, t), "admin");
/** May they make and change the team's apps and library items? */
export const mayBuildIn = (u: User, t: Team | string | null | undefined) => u.builder && atLeast(teamRole(u, t), "builder");

const cleanMembers = (v: unknown): TeamMember[] => {
  const out = new Map<string, TeamMember>();
  for (const m of Array.isArray(v) ? v : []) {
    const principal = String((m as any)?.principal ?? "");
    const role = String((m as any)?.role ?? "member") as TeamRole;
    if (!validPrincipal(principal) || principal === "everyone" || !TEAM_ROLES.includes(role)) continue;
    const prev = out.get(principal);
    if (!prev || RANK[role] > RANK[prev.role]) out.set(principal, { principal, role });
  }
  return [...out.values()];
};

export function createTeam(u: User, { name, description, members }: { name?: unknown; description?: unknown; members?: unknown }): Team {
  if (isSolo()) throw new AppError(409, "SOLO", "Teams are for working with others; this studio is yours alone. Sign in with your organisation to make teams");
  if (!u.builder && !isAdmin(u)) throw new AppError(403, "NOT_A_BUILDER", "Only studio builders and admins may make teams");
  const n = String(name ?? "").trim();
  if (!n) throw new AppError(400, "NAME_REQUIRED", "Give the team a name");
  const a = readWhole();
  if (a.teams.some((t) => t.name.toLowerCase() === n.toLowerCase())) throw new AppError(409, "TEAM_EXISTS", `There is already a team called ${n}`);
  const me = `user:${u.email}`;
  // Whoever makes the team runs it.
  // Its id is never another team's, not even a lost one's: apps and library items may still name that.
  const team: Team = { id: randomUUID(), name: n, description: String(description ?? "").trim(), members: cleanMembers([{ principal: me, role: "admin" }, ...(Array.isArray(members) ? members : [])]), createdAt: new Date().toISOString(), createdBy: u.email };
  write({ ...a, teams: [...a.teams, team] });
  return team;
}

export function changeTeam(u: User, id: string, change: { name?: unknown; description?: unknown; members?: unknown }): Team {
  const a = readWhole();
  const t = a.teams.find((x) => x.id === id);
  if (!t) throw new AppError(404, "TEAM_NOT_FOUND", `There is no team ${id}`);
  if (!mayManageTeam(u, t)) throw new AppError(403, "NOT_TEAM_ADMIN", `Only ${t.name}'s admins (or the organisation's) may change the team`);
  const next: Team = { ...t };
  if (change.name !== undefined) {
    const n = String(change.name).trim();
    if (!n) throw new AppError(400, "NAME_REQUIRED", "Give the team a name");
    if (a.teams.some((x) => x.id !== id && x.name.toLowerCase() === n.toLowerCase())) throw new AppError(409, "TEAM_EXISTS", `There is already a team called ${n}`);
    next.name = n;
  }
  if (change.description !== undefined) next.description = String(change.description).trim();
  if (change.members !== undefined) {
    next.members = cleanMembers(change.members);
    if (!next.members.some((m) => m.role === "admin")) throw new AppError(422, "TEAM_ADMIN_REQUIRED", "A team needs at least one admin");
    // A team admin can't remove their own way to run it (an organisation admin always can).
    if (!isAdmin(u) && !atLeast(teamRole(u, next), "admin")) throw new AppError(422, "ADMIN_SELF", "You would no longer be this team's admin: keep yourself, or a group you are in, as an admin");
  }
  write({ ...a, teams: a.teams.map((x) => (x.id === id ? next : x)) });
  return next;
}

/* A team is removed only when nothing belongs to it: its apps and library items move first. */
export function removeTeam(u: User, id: string, inUse: { apps: string[]; assets: string[] }) {
  const a = readWhole();
  const t = a.teams.find((x) => x.id === id);
  if (!t) throw new AppError(404, "TEAM_NOT_FOUND", `There is no team ${id}`);
  if (!mayManageTeam(u, t)) throw new AppError(403, "NOT_TEAM_ADMIN", `Only ${t.name}'s admins (or the organisation's) may remove the team`);
  if (inUse.apps.length || inUse.assets.length) {
    const what = [inUse.apps.length ? `${inUse.apps.length} app${inUse.apps.length === 1 ? "" : "s"} (${inUse.apps.join(", ")})` : "", inUse.assets.length ? `${inUse.assets.length} library item${inUse.assets.length === 1 ? "" : "s"} (${inUse.assets.join(", ")})` : ""].filter(Boolean).join(" and ");
    throw new AppError(409, "TEAM_IN_USE", `${t.name} still has ${what}; move them to someone or another team first`);
  }
  write({ ...a, teams: a.teams.filter((x) => x.id !== id) });
}
