/* The builder's status strip (the product assessment's O2): one line that
   answers "is it ready?" in plain words, from where the app stands (the
   server's /status), and the one thing to do next. Pure: tested on its own. */

export type AppStatus = {
  version: number;
  renderable: boolean;
  problems: number;
  warnings: number;
  checks: { ran: number; passed: number; failed: number } | null;
  services: { ready: boolean; missing: string[] };
  release: { release: number; version: number; at: string } | null;
  upToDate: boolean;
  sharing: { shared: boolean; principals: number; team: boolean };
  people: number;
};

/** Everyone the app is shared with beyond its owner (the owner is always in). */
export function sharingOf(access: { owner: string | null; editors: string[]; users: string[]; team?: string | null }) {
  const own = access.owner ? `user:${access.owner}` : null;
  const others = new Set([...access.users, ...access.editors].filter((p) => p !== own));
  return { shared: others.size > 0 || !!access.team, principals: others.size, team: !!access.team };
}

/** A fact on the strip; its tone says whether it is in hand (good), wants attention (warn) or stops publishing (bad). */
export type Fact = { id: "stage" | "problems" | "checks" | "services" | "sharing" | "people"; label: string; tone: "neutral" | "good" | "warn" | "bad" };
/** Where the next step's button goes: a panel (ready is the Get it ready checklist), or the app itself. */
export type Go = "rules" | "services" | "ready" | "open";
export type Next = { says: string; button: { label: string; go: Go } | null };

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function statusFacts(s: AppStatus): Fact[] {
  const out: Fact[] = [];
  out.push(!s.release
    ? { id: "stage", label: "Draft", tone: "neutral" }
    : s.upToDate
      ? { id: "stage", label: `Release ${s.release.release} is live`, tone: "good" }
      : { id: "stage", label: `Changed since release ${s.release.release}`, tone: "neutral" });
  if (s.problems) out.push({ id: "problems", label: n(s.problems, "problem"), tone: "bad" });
  out.push(!s.checks || !s.checks.ran
    ? { id: "checks", label: "No checks yet", tone: "warn" }
    : s.checks.failed
      ? { id: "checks", label: `${s.checks.passed} of ${s.checks.ran} checks pass`, tone: "bad" }
      : { id: "checks", label: `${s.checks.ran} of ${s.checks.ran} checks pass`, tone: "good" });
  out.push(s.services.ready
    ? { id: "services", label: "Services ready", tone: "good" }
    : { id: "services", label: `${n(s.services.missing.length || 1, "service")} to set up`, tone: "warn" });
  out.push(!s.sharing.shared
    ? { id: "sharing", label: "Not shared yet", tone: "warn" }
    : { id: "sharing", label: s.sharing.team && !s.sharing.principals ? "Shared with its team" : `Shared with ${n(s.sharing.principals, "person or group", "people or groups")}${s.sharing.team ? " and its team" : ""}`, tone: "good" });
  // Building is not using: a draft nobody else has opened has no one to count, and "Draft" already says so.
  if (s.release || s.people) out.push({ id: "people", label: `${n(s.people, "person", "people")} this month`, tone: "neutral" });
  return out;
}

/* The one next step, in the order a builder meets them: make it work, prove
   it, let others try it, set up what it needs, publish, then it is live. */
export function nextStep(s: AppStatus, may: { share: boolean }): Next {
  if (s.problems || !s.renderable) return { says: "Next: fix the problems, so it can be tried and published", button: { label: "See the problems", go: "rules" } };
  if (s.checks?.failed) return { says: `Next: fix the ${s.checks.failed === 1 ? "failing check" : `${s.checks.failed} failing checks`}, or ask the App Expert to`, button: { label: "See the checks", go: "rules" } };
  if (!s.sharing.shared && may.share) return { says: "Next: try it as each person, then share it for review", button: { label: "Share for review", go: "ready" } };
  if (!s.services.ready) return { says: "Next: set up what it needs on this host before publishing", button: { label: "Set up services", go: "services" } };
  if (!s.release) return { says: "Next: publish it, so the people it is shared with can use it", button: { label: "Publish", go: "ready" } };
  if (!s.upToDate) return { says: `Next: publish these changes; people still use release ${s.release.release}`, button: { label: "Publish", go: "ready" } };
  return { says: "Live and up to date", button: { label: "Open the app", go: "open" } };
}
