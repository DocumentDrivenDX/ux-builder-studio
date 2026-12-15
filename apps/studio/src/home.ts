/* The home page's opening line and its "needs you" list: for each app the
   person may change, the one next step from its status strip (status-strip.ts),
   unless it is live and up to date. Pure: tested on its own. */
import { nextStep, type AppStatus, type Go } from "./status-strip";

export type NeedsYou = { appId: string; name: string; says: string; go: Go; button: string; tone: "bad" | "warn" | "neutral"; ask: string };

/** "Good morning, Alex." from the person's name and the hour where they are. */
export function greeting(name: string | null | undefined, hour: number): string {
  const part = hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = (name ?? "").trim().split(/\s+/)[0];
  return first ? `${part}, ${first}.` : `${part}.`;
}

/** The apps that want something from the person, the ones that stop publishing first. */
export function needsYou(apps: Array<{ id: string; name: string; status: AppStatus; share: boolean }>): NeedsYou[] {
  const out: NeedsYou[] = [];
  for (const a of apps) {
    const next = nextStep(a.status, { share: a.share });
    if (!next.button || next.button.go === "open") continue;
    const tone = a.status.problems || a.status.checks?.failed ? "bad" : next.button.go === "services" ? "warn" : "neutral";
    // The step without its "Next: " lead, as the App Expert is asked about it.
    const step = next.says.replace(/^Next:\s*/, "").replace(/, or ask the App Expert to$/, "");
    out.push({ appId: a.id, name: a.name, says: next.says, go: next.button.go, button: next.button.label, tone, ask: `Help me with ${a.name}: ${step}.` });
  }
  const rank = { bad: 0, warn: 1, neutral: 2 } as const;
  return out.sort((x, y) => rank[x.tone] - rank[y.tone]);
}

/** The line under the greeting: what needs the person, in a sentence. */
export function summaryLine(items: NeedsYou[], apps: number): string {
  if (!apps) return "Describe an app and the App Expert will plan it with you, then build it in front of you.";
  if (!items.length) return apps === 1 ? "Your app is live and up to date. What would you like to make or change?" : `Your ${apps} apps are live and up to date. What would you like to make or change?`;
  const fixing = items.filter((i) => i.tone === "bad").length;
  const publish = items.filter((i) => i.go === "ready").length;
  const parts = [
    fixing ? `${fixing} ${fixing === 1 ? "has" : "have"} something to fix` : null,
    publish ? `${publish} ${publish === 1 ? "is" : "are"} ready to share or publish` : null,
  ].filter(Boolean);
  const lead = `${items.length} ${items.length === 1 ? "app needs" : "apps need"} you`;
  return parts.length ? `${lead}: ${parts.join(", and ")}.` : `${lead}.`;
}
