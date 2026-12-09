/* The app's requirements document: a HELIX product requirements document
   made from the app itself (@ux-builder/app-definition prdOf), never written
   by hand. What the app is for comes from its product section (umf.app
   product); its requirements, questions, decisions and assumptions from its
   backlog; its acceptance tests are its checks, run here on the sample data;
   its technical context is the rest of the definition. What the app doesn't
   say yet is listed first, so the person can ask the App Expert to fill it in.

   The draft's document, or a release's. The browser makes both files: the
   Markdown (HELIX's template, for a repository's docs/helix/01-frame/prd.md)
   from the same data with prdMarkdown, and the PDF by printing this document
   with the browser's own print dialog ("Save as PDF"). No server renders it. */
import { prdMarkdown } from "@ux-builder/app-definition";
import { useEffect, useState, type ReactNode } from "react";
import { Card, DataTable, Notice, StatusPill } from "@ux-builder/ui";
import { Cluster, Stack } from "@ux-builder/ui/patterns";
import { Button, Select } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type Prd, type PrdRequirement } from "../api";
import { useStudio } from "../studio";

type Tone = "live" | "limited" | "purchasing" | "evaluation" | "closed" | "neutral";
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);
const STATUS_TONE: Record<string, Tone> = { built: "live", building: "evaluation", planned: "neutral", proposed: "neutral", blocked: "closed", dropped: "neutral" };
const PRIORITY: Array<{ key: "now" | "next" | "later"; label: string }> = [
  { key: "now", label: "Must Have (P0)" },
  { key: "next", label: "Should Have (P1)" },
  { key: "later", label: "Nice to Have (P2)" },
];
const short = (p: PrdRequirement["priority"]) => (p === "now" ? "P0" : p === "next" ? "P1" : p === "later" ? "P2" : "Not prioritised");

const fileName = (appId: string, release: number | null) => `${appId}-requirements${release != null ? `-release-${release}` : ""}`;

/* Print only the document: the page is marked while the print dialog is open,
   and print styles (studio.css, html.prd-printing) hide everything else. The
   page title becomes the PDF's suggested file name. */
function printDocument(name: string) {
  const root = document.documentElement;
  const title = document.title;
  const done = () => {
    root.classList.remove("prd-printing");
    document.title = title;
    window.removeEventListener("afterprint", done);
  };
  root.classList.add("prd-printing");
  document.title = name;
  window.addEventListener("afterprint", done);
  window.print();
}

function save({ name, blob }: { name: string; blob: Blob }) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Result({ ok }: { ok: boolean | null }) {
  return ok === true ? <StatusPill state="live">Passes</StatusPill> : ok === false ? <StatusPill state="closed">Fails</StatusPill> : <StatusPill state="neutral">Not run</StatusPill>;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="prd__section" aria-labelledby={`prd-${id}`}>
      <h3 id={`prd-${id}`} className="prd__heading">{title}</h3>
      {children}
    </section>
  );
}
const Sub = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="prd__sub"><h4 className="prd__subheading">{title}</h4>{children}</div>
);
const Missing = ({ what }: { what: string }) => <p className="prd__missing">Not stated yet: {what}.</p>;
const Bullets = ({ items }: { items: ReactNode[] }) => <ul className="prd__list">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

function Requirement({ r, detail = false }: { r: PrdRequirement; detail?: boolean }) {
  return (
    <li className="prd__req">
      <div className="prd__req-head">
        <span className="prd__ref" title={r.refGiven ? "The app's own reference" : "Numbered here: the app doesn't keep this number yet"}>{r.ref}{r.refGiven ? "" : "*"}</span>
        <strong>{r.title}</strong>
        <StatusPill state={STATUS_TONE[r.status] ?? "neutral"}>{r.statusLabel}</StatusPill>
        {detail ? <span className="studio-meta">{short(r.priority)}</span> : null}
      </div>
      {detail && r.detail ? <p>{r.detail}</p> : null}
      {r.blocked ? <p><strong>Blocked:</strong> {r.blocked.why}</p> : null}
      {r.checks.length ? (
        <p className="studio-meta">Proved by {r.checks.map((c, i) => <span key={c.id}>{i ? ", " : ""}{c.title} ({c.ok === true ? "passes" : c.ok === false ? "fails" : "not run"})</span>)}</p>
      ) : r.priority === "now" ? <p className="studio-meta">No check proves it yet.</p> : null}
      {detail && r.source ? <p className="studio-meta">From {r.source}</p> : null}
    </li>
  );
}

function Document({ m }: { m: Prd }) {
  const t = m.technical;
  const p0 = m.requirements.now;
  return (
    <article className="prd" aria-label={`${m.title}: ${m.app.name}`}>
      <header className="prd__cover">
        <p className="prd__kind">{m.title}</p>
        <h2 className="prd__title">{m.app.name}</h2>
        {m.subtitle ? <p className="prd__subtitle">{m.subtitle}</p> : null}
        <p className="studio-meta">
          {[m.app.release != null ? `Release ${m.app.release}` : "Draft", m.app.revision != null ? `revision ${m.app.revision}` : null, m.app.version ? `app version ${m.app.version}` : null].filter(Boolean).join(" · ")}
        </p>
      </header>

      <Section id="summary" title="Summary">
        {m.summary.text ? <p>{m.summary.text}</p> : <Missing what="what the app is, who uses it, the problem it solves and how" />}
        {m.summary.facts.length ? <Bullets items={m.summary.facts} /> : null}
      </Section>

      <Section id="problem" title="Problem and Goals">
        <Sub title="Problem">{m.problem ? <p>{m.problem}</p> : <Missing what="the problem" />}</Sub>
        <Sub title="Goals">{m.goals.length ? <ol className="prd__list">{m.goals.map((g, i) => <li key={i}>{g}</li>)}</ol> : <Missing what="goals" />}</Sub>
        <Sub title="Success Metrics">
          {m.metrics.length ? (
            <DataTable caption="Success metrics" columns={[{ key: "metric", label: "Metric" }, { key: "target", label: "Target" }, { key: "method", label: "Measurement method" }, { key: "basis", label: "Basis" }]}
              rows={m.metrics.map((x, i) => ({ id: String(i), metric: x.metric, target: x.target ?? "—", method: x.method ?? "—", basis: x.basis === "supported" ? "Supported" : "Hypothesis" }))} />
          ) : <Missing what="success metrics" />}
        </Sub>
        <Sub title="Non-Goals">{m.nonGoals.length ? <Bullets items={m.nonGoals} /> : <Missing what="non-goals" />}</Sub>
      </Section>

      <Section id="users" title="Users and Scope">
        {m.personas.length ? (
          <div className="prd__personas">
            {m.personas.map((x, i) => (
              <Card key={i} title={`${x.primary ? "Primary" : "Secondary"} persona: ${x.name}`}>
                <dl className="prd__facts">
                  <dt>Role</dt><dd>{x.who ?? (x.role ? `The app's ${x.role.name} role` : "Not stated yet")}{x.role && x.who ? ` (the app's ${x.role.name} role)` : ""}</dd>
                  <dt>Goals</dt><dd>{x.goals ?? "Not stated yet"}</dd>
                  <dt>Pain points</dt><dd>{x.painPoints ?? "Not stated yet"}</dd>
                </dl>
                {x.fromRoles ? <p className="studio-meta">From the app's roles: no persona is written yet.</p> : null}
              </Card>
            ))}
          </div>
        ) : <Missing what="who the app is for" />}
        {m.segments.length ? (
          <Sub title="User Segments">
            <DataTable caption="User segments" columns={[{ key: "user", label: "User" }, { key: "context", label: "Context" }, { key: "needs", label: "Needs" }, { key: "evidence", label: "Evidence" }, { key: "confidence", label: "Confidence" }, { key: "status", label: "Status" }]}
              rows={m.segments.map((s, i) => ({ id: String(i), user: s.user, context: s.context ?? "—", needs: (s.needs ?? []).join("; ") || "—", evidence: s.evidence ?? "—", confidence: s.confidence ?? "—", status: s.status ?? "—" }))} />
          </Sub>
        ) : null}
        {m.needs.length ? (
          <Sub title="User Needs">
            <DataTable caption="User needs" columns={[{ key: "need", label: "Need" }, { key: "importance", label: "Importance" }, { key: "evidence", label: "Evidence" }, { key: "confidence", label: "Confidence" }, { key: "status", label: "Status" }]}
              rows={m.needs.map((n, i) => ({ id: String(i), need: n.need, importance: n.importance ?? "—", evidence: n.evidence ?? "—", confidence: n.confidence ?? "—", status: n.status ?? "—" }))} />
          </Sub>
        ) : null}
      </Section>

      <Section id="requirements" title="Requirements">
        {PRIORITY.map(({ key, label }) => (
          <Sub key={key} title={`${label} (${m.requirements[key].length})`}>
            {m.requirements[key].length ? <ul className="prd__reqs">{m.requirements[key].map((r) => <Requirement key={r.id} r={r} />)}</ul> : <p className="studio-meta">None.</p>}
          </Sub>
        ))}
        {m.requirements.unprioritised.length ? (
          <Sub title={`Not prioritised yet (${m.requirements.unprioritised.length})`}>
            <ul className="prd__reqs">{m.requirements.unprioritised.map((r) => <Requirement key={r.id} r={r} />)}</ul>
          </Sub>
        ) : null}
        {m.requirements.dropped.length ? <Sub title="Dropped"><Bullets items={m.requirements.dropped.map((r) => <del key={r.id}>{r.ref}: {r.title}</del>)} /></Sub> : null}
        {[...p0, ...m.requirements.next, ...m.requirements.later, ...m.requirements.unprioritised].some((r) => !r.refGiven) ? (
          <p className="studio-meta">* Numbered here: the app doesn't keep this number yet, so it can change.</p>
        ) : null}
      </Section>

      <Section id="functional" title="Functional Requirements">
        {m.subsystems.length ? m.subsystems.map((s) => (
          <Sub key={s.name} title={`Subsystem: ${s.name}`}>
            <ul className="prd__reqs">{s.requirements.map((r) => <Requirement key={r.id} r={r} detail />)}</ul>
          </Sub>
        )) : <Missing what="functional requirements" />}
      </Section>

      <Section id="acceptance" title="Acceptance Test Sketches">
        <p className="studio-meta">Each is one of the app's checks, run on its sample data.</p>
        {m.acceptance.length ? (
          <DataTable caption="Acceptance tests: the app's checks and whether they pass" columns={[{ key: "req", label: "Requirement" }, { key: "check", label: "Scenario" }, { key: "input", label: "Input" }, { key: "expected", label: "Expected output" }, { key: "result", label: "Result" }]}
            rows={m.acceptance.map((a) => ({
              id: a.id,
              req: a.requirements.map((r) => r.ref).join(", ") || "—",
              check: <div><strong>{a.title}</strong><ol className="prd__steps">{a.scenario.map((s, i) => <li key={i}>{s}</li>)}</ol></div>,
              input: a.input,
              expected: a.expected || "—",
              result: <Result ok={a.ok} />,
            }))} />
        ) : <Missing what="checks" />}
      </Section>

      <Section id="technical" title="Technical Context">
        <Bullets items={t.platform} />
        {t.roles.length ? <Sub title="Roles"><Bullets items={t.roles.map((r) => `${r.name}${r.description ? `: ${r.description}` : ""}${r.groups.length ? ` (organisation groups: ${r.groups.join(", ")})` : ""}`)} /></Sub> : null}
        {t.data.length ? <Sub title="Data it keeps"><Bullets items={t.data.map((d) => `${d.name}${d.description ? `: ${d.description}` : ""} (${d.fields.join(", ")})`)} /></Sub> : null}
        {t.sources.length ? <Sub title="Data catalog tables"><Bullets items={t.sources.map((s) => `${s.table} (${s.access === "change" ? "read and changed" : "read"})`)} /></Sub> : null}
        {t.connections.length ? <Sub title="Connections"><Bullets items={t.connections.map((c) => `${c.title}: ${c.address}, ${c.operations} operation${c.operations === 1 ? "" : "s"}`)} /></Sub> : null}
        {t.schedules.length ? <Sub title="Schedules"><Bullets items={t.schedules.map((s) => `${s.title}: ${s.action}, ${s.when}, as ${s.role}`)} /></Sub> : null}
        {t.channels.length ? <Sub title="Messages"><Bullets items={t.channels.map((c) => `${c.title} (${c.kind}, ${c.templates} template${c.templates === 1 ? "" : "s"})`)} /></Sub> : null}
      </Section>

      <Section id="constraints" title="Constraints, Assumptions, Dependencies">
        <Sub title="Constraints">{m.constraints.length ? <Bullets items={m.constraints.map((c) => <>{c.kind ? <strong>{c.kind[0].toUpperCase() + c.kind.slice(1)}: </strong> : null}{c.text}</>)} /> : <Missing what="constraints" />}</Sub>
        <Sub title="Assumptions">{m.assumptions.length ? <Bullets items={m.assumptions.map((a) => `${a.text}${a.status !== "assumed" ? ` (${a.status})` : ""}${a.source ? `, from ${a.source}` : ""}`)} /> : <p className="studio-meta">None recorded.</p>}</Sub>
        {m.decisions.length ? <Sub title="Decisions"><Bullets items={m.decisions.map((d) => <><strong>{d.title}</strong>{d.answer ? `: ${d.answer}` : ""}</>)} /></Sub> : null}
        <Sub title="Dependencies">{m.dependencies.length ? <Bullets items={m.dependencies} /> : <p className="studio-meta">None.</p>}</Sub>
      </Section>

      <Section id="risks" title="Risks">
        {m.risks.length ? (
          <DataTable caption="Risks" columns={[{ key: "risk", label: "Risk" }, { key: "probability", label: "Probability" }, { key: "impact", label: "Impact" }, { key: "mitigation", label: "Mitigation" }]}
            rows={m.risks.map((r, i) => ({ id: String(i), risk: r.risk, probability: r.probability ?? "—", impact: r.impact ?? "—", mitigation: r.mitigation ?? "—" }))} />
        ) : <Missing what="risks" />}
      </Section>

      <Section id="questions" title="Open Questions">
        {m.questions.length ? <Bullets items={m.questions.map((q) => <>{q.title}{q.assumed ? <span className="studio-meta"> Built meanwhile on: {q.assumed}.</span> : null}{q.blocks.length ? <span className="studio-meta"> Blocks {q.blocks.join(", ")}.</span> : null}</>)} /> : <p className="studio-meta">None open.</p>}
      </Section>

      <Section id="success" title="Success Criteria">
        <Bullets items={[
          ...m.successCriteria.items,
          `Every P0 requirement is built and proved by a check: ${p0.filter((r) => r.status === "built" && r.checks.length).length} of ${p0.length} today.`,
          ...(m.successCriteria.checks ? [`The app's checks pass: ${m.successCriteria.checks.passed} of ${m.successCriteria.checks.ran} today.`] : []),
        ]} />
      </Section>
    </article>
  );
}

export function PrdPanel() {
  const { appId, view } = useStudio();
  const [release, setRelease] = useState<number | null>(null);
  const [got, setGot] = useState<{ prd: Prd; releases: Array<{ release: number; version: number; note: string }> } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => api.prd(appId, release).then((x) => { if (live) { setGot(x); setError(null); } }, (e) => { if (live) setError(message(e)); });
    void load();
    const off = onChange((e) => { if (e.appId === appId && e.kind === "release") void load(); });
    return () => { live = false; off(); };
  }, [appId, release, view?.version]);


  if (error) return <Notice tone="error" title={error} />;
  if (!got) return <p className="studio-meta">Writing the requirements document from the app…</p>;
  const m = got.prd;
  return (
    <Stack gap={4}>
      <p className="studio-meta">
        Written from the app itself: what it is for, its backlog, its checks (run now on the sample data) and how it is built. Change the app, or ask the App Expert to, and the document changes with it.
      </p>
      <Cluster gap={3} align="end">
        {got.releases.length ? (
          <Select
            label="Document for"
            value={release == null ? "draft" : String(release)}
            options={[{ value: "draft", label: "The draft" }, ...[...got.releases].reverse().map((r) => ({ value: String(r.release), label: `Release ${r.release}${r.note ? `: ${r.note}` : ""}` }))]}
            onChange={(e: any) => setRelease(e.target.value === "draft" ? null : Number(e.target.value))}
            agent={{ id: "prd.version", description: "Whose requirements document is shown and downloaded: the draft's or a release's" }}
          />
        ) : null}
        <Button variant="secondary" onClick={() => printDocument(fileName(appId, release))} agent={{ id: "prd.download-pdf", description: "Open the browser's print dialog for the requirements document; choose Save as PDF there" }}>
          Print or save as PDF
        </Button>
        <Button variant="secondary" onClick={() => save({ name: `${fileName(appId, release)}.md`, blob: new Blob([prdMarkdown(m)], { type: "text/markdown;charset=utf-8" }) })} agent={{ id: "prd.download-markdown", description: "Download the requirements document as Markdown, in HELIX's PRD template (docs/helix/01-frame/prd.md)" }}>
          Download Markdown
        </Button>
      </Cluster>
      {m.gaps.length ? (
        <Card title={`What it doesn't say yet (${m.gaps.length})`}>
          <ul className="prd__list">{m.gaps.map((g, i) => <li key={i}><strong>{g.section}:</strong> {g.what}</li>)}</ul>
          <p className="studio-meta">Ask the App Expert to write these: it fills in what it can from the app and the documents you gave it, and asks you for the rest.</p>
        </Card>
      ) : null}
      <Document m={m} />
    </Stack>
  );
}
