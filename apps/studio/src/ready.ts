/* Get it ready for people (the product assessment's share checklist): three
   plain steps to publish. It works as you described, who can use it, then
   publish. Each step is done, the one to do now, or waits for the one
   before. Nothing changes for anyone until Publish. Pure: tested on its own. */

export type StepState = "done" | "now" | "later";
export type ReadyStep = { id: "works" | "who" | "publish"; title: string; says: string; state: StepState; warn?: string; blocked?: string[] };

export type ReadyInput = {
  problems: number;
  checks: { ran: number; passed: number; failed: number } | null;
  /** Who it is shared with beyond its owner, in words; empty when nobody is. */
  sharedWith: string;
  services: { ready: boolean; missing: string[] };
  /** What stops publishing now (the release plan's blocked), checks and services included. */
  blocked: string[];
  version: number;
  latest: { release: number; version: number } | null;
  upToDate: boolean;
  /** The first release: the live data starts empty. */
  first: boolean;
};

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function readySteps(r: ReadyInput): ReadyStep[] {
  const works: ReadyStep = r.problems
    ? { id: "works", title: "It works as you described", says: `${n(r.problems, "problem")} stop${r.problems === 1 ? "s" : ""} it from working. Fix them, or ask the App Expert to.`, state: "now" }
    : r.checks?.failed
      ? { id: "works", title: "It works as you described", says: `${r.checks.passed} of ${r.checks.ran} checks pass on the sample people; ${n(r.checks.failed, "check")} still fail${r.checks.failed === 1 ? "s" : ""}.`, state: "now" }
      : r.checks?.ran
        ? { id: "works", title: "It works as you described", says: `${r.checks.ran} of ${r.checks.ran} checks pass on the sample people.`, state: "done" }
        : { id: "works", title: "It works as you described", says: "Try it as each person in the preview.", state: "done", warn: "No checks prove its rules yet: ask the App Expert to write them." };
  const who: ReadyStep = r.sharedWith
    ? { id: "who", title: "Who can use it", says: `Shared with ${r.sharedWith}.`, state: "done" }
    : { id: "who", title: "Who can use it", says: "Pick people or groups, and what each may do. Sharing never shares data: each person sees only what they may.", state: "now" };
  // Checks and problems are step 1's; what else stops publishing is said here.
  const others = r.blocked.filter((b) => !/check|problem/i.test(b));
  const publish: ReadyStep = r.upToDate
    ? { id: "publish", title: "Publish", says: `Release ${r.latest?.release} is live: people use version ${r.latest?.version}.`, state: "done" }
    : {
        id: "publish", title: "Publish",
        says: r.latest
          ? `People get these changes, and the data they already have is kept. You can roll back to release ${r.latest.release}.`
          : "People get the app with the screens you tried. Their data starts empty: the sample data stays in the preview. You can roll back.",
        state: "now",
        ...(others.length ? { blocked: others } : {}),
      };
  // The first step not done is the one to do now; the ones after it wait.
  const steps = [works, who, publish];
  const at = steps.findIndex((s) => s.state !== "done");
  return steps.map((s, i) => (at >= 0 && i > at && s.state !== "done" ? { ...s, state: "later" } : s));
}

/** Who it is shared with, in words: people by email, groups by name, everyone, its team. */
export function sharedWith(access: { owner: string | null; editors: string[]; users: string[]; team?: string | null }, teamName?: string | null, groupName: (id: string) => string = (id) => id) {
  const own = access.owner ? `user:${access.owner}` : null;
  const all = [...new Set([...access.editors, ...access.users])].filter((p) => p !== own);
  const words = all.map((p) => (p === "everyone" ? "everyone in the organisation" : p.startsWith("group:") ? `the ${groupName(p.slice(6))} group` : p.replace(/^user:/, "")));
  if (access.team) words.unshift(`its team${teamName ? `, ${teamName}` : ""}`);
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
