/* The app's requirements document: a HELIX product requirements document
   (docs/helix/01-frame/prd.md, kind product) made from the app's definition.

   Nothing in it is written twice. The product section (umf.app product) says
   what the app is for: the problem, goals, metrics, non-goals, personas,
   needs, constraints, dependencies and risks. The backlog gives the
   requirements (each with its priority, status, subsystem and stable FR
   reference), the open questions, decisions and assumptions. The checks are
   the acceptance tests, with whether each passes. The rest of the definition
   (roles, records, data sources, connections, schedules, channels) gives the
   technical context. Whatever the definition doesn't say yet is listed as a
   gap, not made up.

   prdOf builds the document as data (for the studio's view, its Markdown and
   its PDF); prdMarkdown writes it in HELIX's template, section for section.
   This module is pure: no I/O. */

import { indexDefinition } from "./model.mjs";
import { describeWhen } from "./schedule.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clean = (s) => (typeof s === "string" && s.trim() ? s.trim() : null);

export const PRIORITIES = Object.freeze([
  { key: "now", label: "Must Have (P0)", short: "P0" },
  { key: "next", label: "Should Have (P1)", short: "P1" },
  { key: "later", label: "Nice to Have (P2)", short: "P2" },
]);
const STATUS_LABEL = { proposed: "Proposed", planned: "Planned", building: "Being built", built: "Built", blocked: "Blocked", dropped: "Dropped" };

/* Each requirement's FR reference: its own, else one its source names (PRD FR-13), else the next free number, in backlog order. */
function references(reqs) {
  const taken = new Set(reqs.map((r) => r.ref).filter(Boolean));
  const fromSource = new Map();
  for (const r of reqs) {
    const m = !r.ref && /\bFR-(\d+)\b/.exec(r.source ?? "");
    if (m && !taken.has(`FR-${m[1]}`)) { taken.add(`FR-${m[1]}`); fromSource.set(r.id, `FR-${m[1]}`); }
  }
  let n = Math.max(0, ...[...taken].map((x) => Number(/^FR-(\d+)$/.exec(x)?.[1] ?? 0)));
  return new Map(reqs.map((r) => [r.id, { ref: r.ref ?? fromSource.get(r.id) ?? `FR-${++n}`, given: !!(r.ref ?? fromSource.get(r.id)) }]));
}

/**
 * The requirements document as data.
 * @param doc the app's UMF definition
 * @param opts.version the definition's version number; opts.release the release it is, if any;
 *   opts.results the checks' results (runChecks), to say which pass
 */
export function prdOf(doc, { version = null, release = null, results = null } = {}) {
  const idx = indexDefinition(doc);
  const app = idx.app;
  const p = app.product ?? {};
  const backlog = list(app.backlog);
  const roles = list(app.roles);
  const roleName = (id) => roles.find((r) => r.id === id)?.name ?? id;
  const people = list(app.samples?.identities);
  const personName = (id) => people.find((x) => x.id === id)?.name ?? id;
  const actionName = (id) => idx.actions.get(id)?.name ?? id;
  const checks = list(app.checks);
  const resultOf = (id) => {
    const r = list(results?.checks).find((c) => c.id === id);
    return r ? !!r.ok : null;
  };

  // Requirements, with their references, subsystems and the checks that prove them.
  const reqItems = backlog.filter((x) => x.kind === "requirement");
  const refs = references(reqItems);
  const requirement = (x) => ({
    id: x.id, ref: refs.get(x.id).ref, refGiven: refs.get(x.id).given, title: x.title, detail: clean(x.detail), area: clean(x.area), source: clean(x.source),
    priority: x.priority ?? null, status: x.status, statusLabel: STATUS_LABEL[x.status] ?? x.status,
    blocked: x.status === "blocked" ? { why: x.blocked?.why ?? "", service: x.blocked?.service ?? null } : null,
    checks: list(x.checks).map((c) => ({ id: c, title: checks.find((k) => k.id === c)?.title ?? c, ok: resultOf(c) })),
  });
  const reqs = reqItems.map(requirement);
  const live = reqs.filter((r) => r.status !== "dropped");
  const byPriority = Object.fromEntries(PRIORITIES.map((pr) => [pr.key, live.filter((r) => r.priority === pr.key)]));
  const unprioritised = live.filter((r) => !r.priority);
  const areas = [...new Set(live.map((r) => r.area ?? "Other requirements"))];
  const subsystems = areas.map((name) => ({ name, requirements: live.filter((r) => (r.area ?? "Other requirements") === name) }));

  // Personas: the product's, else one per role the app has, from its description.
  const personas = list(p.personas).length
    ? list(p.personas).map((x) => ({ name: x.name, primary: !!x.primary, who: clean(x.who), goals: clean(x.goals), painPoints: clean(x.painPoints), role: x.role ? { id: x.role, name: roleName(x.role) } : null, fromRoles: false }))
    : roles.map((r, i) => ({ name: r.name ?? r.id, primary: i === 0, who: clean(r.description), goals: null, painPoints: null, role: { id: r.id, name: r.name ?? r.id }, fromRoles: true }));

  // Acceptance: each check as a scenario, with the requirement it proves.
  const provedBy = new Map();
  for (const r of reqs) for (const c of r.checks) provedBy.set(c.id, [...(provedBy.get(c.id) ?? []), r]);
  const stepText = (s) => {
    if (s.note) return `${personName(s.as)}: ${s.note}`;
    if (s.action) return `${personName(s.as)} runs ${actionName(s.action)}${s.params && Object.keys(s.params).length ? ` (${Object.entries(s.params).map(([k, v]) => `${k} ${typeof v === "object" ? JSON.stringify(v) : v}`).join(", ")})` : ""}${s.outcome && s.outcome !== "ok" ? `, which is refused${s.outcome !== "refused" ? ` (${s.outcome})` : ""}` : ""}${s.notified != null ? `, sending ${s.notified} message${s.notified === 1 ? "" : "s"}` : ""}`;
    return `${personName(s.as)} sees what the check expects`;
  };
  const acceptance = checks.map((c) => {
    const steps = list(c.steps);
    const last = steps[steps.length - 1];
    return {
      id: c.id, title: c.title, requirements: (provedBy.get(c.id) ?? []).map((r) => ({ ref: r.ref, title: r.title, priority: r.priority })),
      input: `The sample data${c.clock ?? app.samples?.clock ? `, at ${c.clock ?? app.samples.clock}` : ""}${steps[0] ? `, as ${personName(steps[0].as)}` : ""}`,
      scenario: steps.map(stepText),
      expected: clean(c.description) ?? (last ? stepText(last) : ""),
      ok: resultOf(c.id),
    };
  });

  // What the app is built on, from its definition.
  const connections = list(idx.connect.connections).map((c) => ({ title: c.title ?? c.id, address: typeof c.baseUrl === "string" ? c.baseUrl : "an address kept as a secret", operations: list(c.operations).length, description: clean(c.description) }));
  const sources = list(app.sources).map((s) => ({ table: s.asset, access: s.access ?? "read", record: s.record?.element }));
  const data = [...idx.records.values()].filter((r) => !sources.some((s) => s.record === r.id)).map((r) => ({ name: r.title ?? r.id, description: clean(r.description), fields: list(r.fields).map((f) => f.title ?? f.name) }));
  const schedules = list(app.schedules).map((s) => ({ title: s.title ?? s.id, when: describeWhen(s.when, s.timezone), action: actionName(s.action), role: roleName(s.role) }));
  const channels = list(app.channels).map((c) => ({ title: c.title ?? c.id, kind: c.kind, templates: list(c.templates).length }));

  const assumptions = [
    ...backlog.filter((x) => x.kind === "assumption").map((x) => ({ text: x.title, detail: clean(x.detail), status: x.status, source: clean(x.source) })),
    ...backlog.filter((x) => x.kind === "question" && x.status === "open" && x.assumed).map((x) => ({ text: `${x.title}: assumed ${x.assumed}`, detail: null, status: "assumed", source: "an open question" })),
  ];
  const decisions = [
    ...backlog.filter((x) => x.kind === "decision").map((x) => ({ title: x.title, answer: clean(x.answer), source: clean(x.source) })),
    ...backlog.filter((x) => x.kind === "question" && x.status === "answered").map((x) => ({ title: x.title, answer: clean(x.answer), source: clean(x.source) })),
  ];
  const blockedBy = [...new Set(live.filter((r) => r.blocked?.service).map((r) => r.blocked.service))];
  const dependencies = [
    ...connections.map((c) => `${c.title} (${c.address})${c.description ? `: ${c.description}` : ""}`),
    ...sources.map((s) => `The data catalog table ${s.table} (${s.access === "change" ? "read and changed" : "read"} as the person using the app)`),
    ...blockedBy.map((s) => `The platform service ${s}, which requirements wait for`),
    ...list(p.dependencies),
  ];
  const questions = backlog.filter((x) => x.kind === "question" && x.status === "open").map((x) => ({
    title: x.title, detail: clean(x.detail), assumed: clean(x.assumed),
    blocks: reqs.filter((r) => list(backlog.find((b) => b.id === r.id)?.relates).includes(x.id) || list(x.relates).includes(r.id)).map((r) => r.ref),
  }));

  const ran = results ? { ran: results.ran ?? list(results.checks).length, passed: results.passed ?? list(results.checks).filter((c) => c.ok).length, failed: results.failed ?? list(results.checks).filter((c) => !c.ok).length } : null;
  const built = live.filter((r) => r.status === "built");

  // What the document can't say yet, so it is asked for rather than invented.
  const gaps = [];
  const gap = (section, what) => gaps.push({ section, what });
  if (!clean(p.summary)) gap("Summary", "No summary yet: what the app is, who uses it, the problem it solves and how");
  if (!clean(p.problem)) gap("Problem and Goals", "No problem statement yet");
  if (!list(p.goals).length) gap("Problem and Goals", "No goals yet");
  if (!list(p.metrics).length) gap("Problem and Goals", "No success metrics yet");
  if (!list(p.nonGoals).length) gap("Problem and Goals", "No non-goals yet");
  if (!list(p.personas).length) gap("Users and Scope", roles.length ? "No personas yet: the app's roles stand in for them" : "No personas or roles yet");
  if (!live.length) gap("Requirements", "No requirements in the backlog yet");
  if (live.some((r) => !r.priority)) gap("Requirements", `${count(live.filter((r) => !r.priority).length, "requirement")} without a priority`);
  if (live.some((r) => !r.area)) gap("Functional Requirements", `${count(live.filter((r) => !r.area).length, "requirement")} not in a subsystem`);
  if (live.some((r) => !r.refGiven)) gap("Functional Requirements", `${count(live.filter((r) => !r.refGiven).length, "requirement")} numbered here, not in the app (so the number can change)`);
  const unproven = byPriority.now.filter((r) => !r.checks.length);
  if (unproven.length) gap("Acceptance Test Sketches", `${count(unproven.length, "P0 requirement")} no check proves: ${unproven.map((r) => r.ref).join(", ")}`);
  if (!list(p.risks).length) gap("Risks", "No risks yet");

  return {
    kind: "product",
    title: "Product Requirements Document",
    app: { id: doc.id, name: app.name ?? doc.id, version: app.version ?? null, revision: version, release },
    subtitle: clean(app.description) ?? clean(app.useCase) ?? null,
    summary: {
      text: clean(p.summary),
      facts: [
        roles.length ? `For ${roles.map((r) => r.name ?? r.id).join(", ")}.` : null,
        live.length ? `${live.length} requirement${live.length === 1 ? "" : "s"}: ${built.length} built, ${live.filter((r) => r.status === "blocked").length} blocked, ${live.filter((r) => !["built", "blocked"].includes(r.status)).length} to build.` : null,
        checks.length ? `${checks.length} check${checks.length === 1 ? "" : "s"}${ran ? `, ${ran.passed} passing` : ""}.` : null,
      ].filter(Boolean),
    },
    problem: clean(p.problem),
    goals: list(p.goals),
    metrics: list(p.metrics).map((m) => ({ metric: m.metric, target: m.target ?? null, method: m.method ?? null, basis: m.basis ?? "hypothesis" })),
    nonGoals: list(p.nonGoals),
    personas,
    segments: list(p.segments),
    needs: list(p.needs),
    requirements: { now: byPriority.now, next: byPriority.next, later: byPriority.later, unprioritised, dropped: reqs.filter((r) => r.status === "dropped") },
    subsystems,
    acceptance,
    technical: {
      platform: [
        "Built in UX Builder Studio: the app is a UMF definition (its data model, actions, screens and checks), with no code of its own.",
        "Rendered with ux-builder's design system, in the app's own look.",
        "Published to Batten, which hosts its data, sign-in and services.",
      ],
      roles: roles.map((r) => ({ name: r.name ?? r.id, description: clean(r.description), groups: list(r.groups) })),
      data, sources, connections, schedules, channels,
    },
    constraints: list(p.constraints).map((c) => ({ kind: c.kind ?? null, text: c.text })),
    assumptions, decisions, dependencies,
    risks: list(p.risks).map((r) => ({ risk: r.risk, probability: r.probability ?? null, impact: r.impact ?? null, mitigation: r.mitigation ?? null })),
    questions,
    successCriteria: { items: list(p.successCriteria), checks: ran, built: built.length, total: live.length },
    gaps,
  };
}

/* ---------- Markdown, in HELIX's PRD template ---------- */

const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n+/g, " ").trim() || "—";
const table = (head, rows) => rows.length ? [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`), ""].join("\n") : "";
const missing = (what) => `*Not stated yet: ${what}.*\n`;
const checkMark = (ok) => (ok === true ? "passes" : ok === false ? "fails" : "not run");
const reqLine = (r) => `- **${r.ref}**: ${r.title} *(${r.statusLabel}${r.blocked ? `: ${r.blocked.why}` : ""}${r.checks.length ? `; proved by ${r.checks.map((c) => `${c.title} (${checkMark(c.ok)})`).join(", ")}` : ""})*`;

export function prdMarkdown(m) {
  const out = [];
  const w = (...lines) => out.push(...lines);
  w("---", "ddx:", "  id: prd", "  authoring:", "    home: repo", "kind: product", `app: ${m.app.id}`, ...(m.app.version ? [`app_version: ${JSON.stringify(m.app.version)}`] : []), ...(m.app.revision != null ? [`revision: ${m.app.revision}`] : []), ...(m.app.release != null ? [`release: ${m.app.release}`] : []), "---", "");
  w(`# ${m.title}: ${m.app.name}`, "");
  if (m.subtitle) w(`*${m.subtitle}*`, "");
  w(`> Made by UX Builder Studio from the app's definition${m.app.release != null ? ` (release ${m.app.release})` : m.app.revision != null ? ` (revision ${m.app.revision})` : ""}. Its requirements, statuses and checks are the app's own; what the app doesn't say yet is marked as not stated.`, "");

  w("## Summary", "");
  if (m.summary.text) w(m.summary.text, "");
  else w(missing("what the app is, who uses it, the problem it solves and how"));
  if (m.summary.facts.length) w(...m.summary.facts.map((f) => `- ${f}`), "");

  w("## Problem and Goals", "", "### Problem", "", m.problem ? `${m.problem}\n` : missing("the problem"));
  w("### Goals", "", ...(m.goals.length ? [...m.goals.map((g, i) => `${i + 1}. ${g}`), ""] : [missing("goals")]));
  w("### Success Metrics", "", m.metrics.length ? table(["Metric", "Target", "Measurement Method", "Basis"], m.metrics.map((x) => [x.metric, x.target, x.method, x.basis])) : missing("success metrics"));
  w("### Non-Goals", "", ...(m.nonGoals.length ? [...m.nonGoals.map((g) => `- ${g}`), ""] : [missing("non-goals")]));

  w("## Users and Scope", "");
  if (!m.personas.length) w(missing("who the app is for"));
  for (const p of m.personas) {
    w(`### ${p.primary ? "Primary" : "Secondary"} Persona: ${p.name}`, "");
    w(`**Role**: ${p.who ?? (p.role ? `The app's ${p.role.name} role` : "Not stated yet")}${p.role && p.who ? ` (the app's ${p.role.name} role)` : ""}  `);
    w(`**Goals**: ${p.goals ?? "Not stated yet"}  `, `**Pain Points**: ${p.painPoints ?? "Not stated yet"}`, "");
  }
  if (m.segments.length) w("### User Segments", "", table(["User", "Context", "Needs", "Evidence", "Confidence", "Status"], m.segments.map((s) => [s.user, s.context, list(s.needs).join("; "), s.evidence, s.confidence, s.status])));
  if (m.needs.length) w("### User Needs", "", table(["Need", "Importance", "Evidence", "Confidence", "Status"], m.needs.map((n) => [n.need, n.importance, n.evidence, n.confidence, n.status])));

  w("## Requirements", "");
  for (const pr of PRIORITIES) {
    w(`### ${pr.label}`, "");
    const rs = m.requirements[pr.key];
    w(...(rs.length ? [...rs.map(reqLine), ""] : ["*None.*", ""]));
  }
  if (m.requirements.unprioritised.length) w("### Not Prioritised Yet", "", ...m.requirements.unprioritised.map(reqLine), "");
  if (m.requirements.dropped.length) w("### Dropped", "", ...m.requirements.dropped.map((r) => `- ~~${r.ref}: ${r.title}~~`), "");

  w("## Functional Requirements", "");
  if (!m.subsystems.length) w(missing("functional requirements"));
  for (const s of m.subsystems) {
    w(`### Subsystem: ${s.name}`, "");
    for (const r of s.requirements) {
      w(`- **${r.ref}**: ${r.title}${r.detail ? `. ${r.detail}` : ""} *(${PRIORITIES.find((x) => x.key === r.priority)?.short ?? "unprioritised"}, ${r.statusLabel.toLowerCase()}${r.source ? `; from ${r.source}` : ""})*`);
    }
    w("");
  }

  w("## Acceptance Test Sketches", "", "Each is one of the app's checks, run on its sample data.", "");
  w(m.acceptance.length ? table(["Requirement", "Scenario", "Input", "Expected Output", "Result"], m.acceptance.map((a) => [a.requirements.map((r) => r.ref).join(", ") || "—", `${a.title}: ${a.scenario.join("; then ")}`, a.input, a.expected, checkMark(a.ok)])) : missing("checks"));

  w("## Technical Context", "", ...m.technical.platform.map((x) => `- ${x}`), "");
  if (m.technical.roles.length) w("**Roles**:", "", ...m.technical.roles.map((r) => `- ${r.name}${r.description ? `: ${r.description}` : ""}${r.groups.length ? ` (organisation groups: ${r.groups.join(", ")})` : ""}`), "");
  if (m.technical.data.length) w("**Data it keeps**:", "", ...m.technical.data.map((d) => `- ${d.name}${d.description ? `: ${d.description}` : ""} (${d.fields.join(", ")})`), "");
  if (m.technical.sources.length) w("**Data catalog tables**:", "", ...m.technical.sources.map((s) => `- ${s.table} (${s.access === "change" ? "read and changed" : "read"})`), "");
  if (m.technical.connections.length) w("**Connections**:", "", ...m.technical.connections.map((c) => `- ${c.title}: ${c.address}, ${c.operations} operation${c.operations === 1 ? "" : "s"}`), "");
  if (m.technical.schedules.length) w("**Schedules**:", "", ...m.technical.schedules.map((s) => `- ${s.title}: ${s.action}, ${s.when}, as ${s.role}`), "");
  if (m.technical.channels.length) w("**Messages**:", "", ...m.technical.channels.map((c) => `- ${c.title} (${c.kind}, ${c.templates} template${c.templates === 1 ? "" : "s"})`), "");

  w("## Constraints, Assumptions, Dependencies", "", "### Constraints", "");
  w(...(m.constraints.length ? [...m.constraints.map((c) => `- ${c.kind ? `**${c.kind[0].toUpperCase()}${c.kind.slice(1)}**: ` : ""}${c.text}`), ""] : [missing("constraints")]));
  w("### Assumptions", "", ...(m.assumptions.length ? [...m.assumptions.map((a) => `- ${a.text}${a.status !== "assumed" ? ` *(${a.status})*` : ""}${a.source ? ` (${a.source})` : ""}`), ""] : ["*None recorded.*", ""]));
  if (m.decisions.length) w("### Decisions", "", ...m.decisions.map((d) => `- **${d.title}**${d.answer ? `: ${d.answer}` : ""}`), "");
  w("### Dependencies", "", ...(m.dependencies.length ? [...m.dependencies.map((d) => `- ${d}`), ""] : ["*None.*", ""]));

  w("## Risks", "", m.risks.length ? table(["Risk", "Probability", "Impact", "Mitigation"], m.risks.map((r) => [r.risk, r.probability, r.impact, r.mitigation])) : missing("risks"));

  w("## Open Questions", "", ...(m.questions.length ? [...m.questions.map((q) => `- [ ] ${q.title}${q.assumed ? `. Built meanwhile on: ${q.assumed}` : ""}${q.blocks.length ? `. Blocks ${q.blocks.join(", ")}` : ""}`), ""] : ["*None open.*", ""]));

  w("## Success Criteria", "");
  const sc = m.successCriteria;
  w(...sc.items.map((x) => `- ${x}`));
  w(`- Every P0 requirement is built and proved by a check: ${m.requirements.now.filter((r) => r.status === "built" && r.checks.length).length} of ${m.requirements.now.length} today.`);
  if (sc.checks) w(`- The app's checks pass: ${sc.checks.passed} of ${sc.checks.ran} today.`);
  w("");

  if (m.gaps.length) w("## What This Document Doesn't Say Yet", "", ...m.gaps.map((g) => `- **${g.section}**: ${g.what}`), "");
  return out.join("\n").replace(/\n{3,}/g, "\n\n");
}
