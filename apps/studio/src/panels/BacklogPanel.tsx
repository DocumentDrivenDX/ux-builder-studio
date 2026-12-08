/* The app's backlog: what it is for and where it stands, kept with the app
   (umf.app backlog). The App Expert writes and keeps it as it builds (from a
   requirements document or the conversation); the person reads here what is
   built and what proves it, what is planned, what is blocked and why, what it
   still needs them to answer, and what was decided or assumed. Answers and
   changes go through the conversation, so the App Expert can act on them. */
import { useEffect, useMemo, useState } from "react";
import { Card, Notice, StatusPill } from "@ux-builder/ui";
import { Stack } from "@ux-builder/ui/patterns";
import { api, type CheckRun } from "../api";
import { useStudio } from "../studio";

type Item = {
  id: string;
  kind: "requirement" | "question" | "decision" | "assumption";
  title: string;
  status: string;
  detail?: string;
  source?: string;
  priority?: "now" | "next" | "later";
  answer?: string;
  assumed?: string;
  checks?: string[];
  blocked?: { why: string; service?: string };
};

const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : []);
type Tone = "live" | "limited" | "purchasing" | "evaluation" | "closed" | "neutral";
const STATUS: Record<string, { label: string; tone: Tone }> = {
  proposed: { label: "Proposed", tone: "neutral" },
  planned: { label: "Planned", tone: "neutral" },
  building: { label: "Building", tone: "evaluation" },
  built: { label: "Built", tone: "live" },
  blocked: { label: "Blocked", tone: "closed" },
  dropped: { label: "Dropped", tone: "neutral" },
  open: { label: "Open", tone: "limited" },
  answered: { label: "Answered", tone: "live" },
  decided: { label: "Decided", tone: "live" },
  assumed: { label: "Assumed", tone: "limited" },
  confirmed: { label: "Confirmed", tone: "live" },
  rejected: { label: "Rejected", tone: "closed" },
};
const PRIORITIES: Array<{ id: Item["priority"] | "none"; title: string }> = [
  { id: "now", title: "Now" },
  { id: "next", title: "Next" },
  { id: "later", title: "Later" },
  { id: "none", title: "Not prioritised" },
];

/* What proves a requirement: its checks and how they last ran. */
function proof(item: Item, run: CheckRun | null) {
  const ids = list(item.checks);
  if (!ids.length) return item.status === "built" ? "No check proves it yet" : null;
  if (!run) return `${ids.length} check${ids.length === 1 ? "" : "s"}`;
  const results = ids.map((id) => run.checks.find((c) => c.id === id));
  const failing = results.filter((c) => c && !c.ok).length;
  return failing ? `${failing} of ${ids.length} check${ids.length === 1 ? "" : "s"} failing` : `${ids.length} check${ids.length === 1 ? "" : "s"} passing`;
}

function Entry({ item, run }: { item: Item; run: CheckRun | null }) {
  const s = STATUS[item.status] ?? { label: item.status, tone: "neutral" as Tone };
  const p = item.kind === "requirement" ? proof(item, run) : null;
  return (
    <li className="backlog__item">
      <div className="backlog__head">
        <StatusPill state={s.tone}>{s.label}</StatusPill>
        <strong className="backlog__title">{item.title}</strong>
      </div>
      <div className="backlog__body">
        {item.detail ? <p>{item.detail}</p> : null}
        {item.kind === "question" && item.status === "open" && item.assumed ? <p><strong>Built on meanwhile:</strong> {item.assumed}</p> : null}
        {item.answer ? <p><strong>{item.kind === "question" ? "Answer" : item.kind === "decision" ? "Decided" : "Note"}:</strong> {item.answer}</p> : null}
        {item.status === "blocked" && item.blocked ? <p><strong>Blocked:</strong> {item.blocked.why}</p> : null}
        <p className="studio-meta">{[item.source, p].filter(Boolean).join(" · ")}</p>
      </div>
    </li>
  );
}

export function BacklogPanel() {
  const { appId, view } = useStudio();
  const items = list<Item>(view?.definition.extensions?.["umf.app"]?.backlog);
  const cited = useMemo(() => [...new Set(items.flatMap((x) => list(x.checks)))], [items]);
  const [run, setRun] = useState<CheckRun | null>(null);
  // How the checks a requirement cites last ran, on this version.
  useEffect(() => {
    setRun(null);
    if (!cited.length) return;
    let live = true;
    api.checks(appId, cited).then((r) => { if (live) setRun(r); }, () => {});
    return () => { live = false; };
  }, [appId, view?.version, cited.join(",")]);

  if (!view) return null;
  if (!items.length) {
    return (
      <Notice tone="info" title="No backlog yet">
        When you describe the app, or give the App Expert a requirements document, it writes down here what the app must do, what it assumed and what it still needs you to answer, and keeps it up to date as it builds.
      </Notice>
    );
  }
  const requirements = items.filter((x) => x.kind === "requirement");
  const questions = items.filter((x) => x.kind === "question" && x.status === "open");
  const settled = items.filter((x) => x.kind === "decision" || x.kind === "assumption" || (x.kind === "question" && x.status !== "open"));
  const count = (status: string) => requirements.filter((x) => x.status === status).length;
  const summary = [
    `${requirements.length} requirement${requirements.length === 1 ? "" : "s"}`,
    ...["built", "building", "planned", "blocked"].filter((st) => count(st)).map((st) => `${count(st)} ${STATUS[st].label.toLowerCase()}`),
    questions.length ? `${questions.length} question${questions.length === 1 ? "" : "s"} for you` : "",
  ].filter(Boolean).join(" · ");

  return (
    <Stack gap={4}>
      <p className="studio-meta">{summary}. Ask the App Expert to change any of it.</p>
      {questions.length ? (
        <Card title={`Questions for you (${questions.length})`}>
          <p className="studio-meta">The app is built on the answer shown until you give one. Answer in the conversation, and the App Expert changes the app to match.</p>
          <ul className="backlog">{questions.map((q) => <Entry key={q.id} item={q} run={run} />)}</ul>
        </Card>
      ) : null}
      {PRIORITIES.map(({ id, title }) => {
        const group = requirements.filter((x) => (x.priority ?? "none") === id);
        return group.length ? (
          <Card key={id} title={`${title} (${group.length})`}>
            <ul className="backlog">{group.map((x) => <Entry key={x.id} item={x} run={run} />)}</ul>
          </Card>
        ) : null;
      })}
      {settled.length ? (
        <Card title={`Decisions and assumptions (${settled.length})`}>
          <ul className="backlog">{settled.map((x) => <Entry key={x.id} item={x} run={run} />)}</ul>
        </Card>
      ) : null}
    </Stack>
  );
}
