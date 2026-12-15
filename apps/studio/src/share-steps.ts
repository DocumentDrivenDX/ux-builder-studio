/* The Batten operations that take an app's sharing from what the records have to
   what a form says (src/sharing.ts runs them in the browser; the studio's tests run
   them against the same rules in memory). Only the kinds of share the form speaks
   for change; new shares come before those taken away, then the team, then the
   owner last (giving an app away can take away the right to change the rest). */

export type ShareInput = { editors?: string[]; users?: string[]; roles?: Record<string, string[]>; team?: string | null; owner?: string };
type Row = Record<string, any>;
type Share = { principal: string; as: string; role?: string | null };
const keyOf = (s: Share) => `${s.as}|${s.role ?? ""}|${s.principal.toLowerCase()}`;

export function shareSteps(app: Row, shares: Row[], input: ShareInput): Array<[string, Record<string, unknown>]> {
  const steps: Array<[string, Record<string, unknown>]> = [];
  const wanted: Share[] = [];
  const kinds = new Set<string>();
  if (input.editors) { kinds.add("editor"); wanted.push(...input.editors.map((principal) => ({ principal, as: "editor" }))); }
  if (input.users) { kinds.add("user"); wanted.push(...input.users.map((principal) => ({ principal, as: "user" }))); }
  if (input.roles) { kinds.add("role"); for (const [role, list] of Object.entries(input.roles)) wanted.push(...list.map((principal) => ({ principal, as: "role", role }))); }
  const have = new Map(shares.map((r) => [keyOf(r as Share), r]));
  const want = new Map(wanted.map((s) => [keyOf(s), s]));
  for (const [k, s] of want) if (!have.has(k)) steps.push(["share-app", { id: crypto.randomUUID(), app: app.id, principal: s.principal, as: s.as, ...(s.role ? { role: s.role } : {}) }]);
  for (const [k, r] of have) if (kinds.has(r.as) && !want.has(k)) steps.push(["unshare-app", { target: r.id }]);
  if (input.team !== undefined && (input.team || null) !== (app.team ?? null)) steps.push(["move-app", { target: app.id, team: input.team || null }]);
  if (input.owner !== undefined && input.owner.trim().toLowerCase() !== String(app.owner ?? "").toLowerCase()) steps.push(["give-app", { target: app.id, owner: input.owner.trim().toLowerCase() }]);
  return steps;
}
