/* The builder's panels: what the app is made of, in words a business user can
   follow (no JSON), plus UMF's verdict, the version history and the database
   UMF deploys. */
import { useEffect, useState } from "react";
import { Card, DataTable, Notice, StatusPill } from "@ux-builder/ui";
import { DescriptionList, Stack } from "@ux-builder/ui/patterns";
import { indexDefinition, parseRule } from "@ux-builder/app-definition";
import { Button, ChoicePicker } from "../agent/generated/bound/ux-builder-ui";
import { DataWords } from "./DataWords";
import { DesignResult } from "./DesignResult";
import { api, onChange, type CheckRun, type DesignCheck } from "../api";
import { useStudio } from "../studio";

const list = (v: any) => (Array.isArray(v) ? v : []);
const TYPE_LABEL: Record<string, string> = { text: "Text", longtext: "Long text", email: "Email", integer: "Whole number", number: "Number", money: "Money", hours: "Hours", boolean: "Yes / no", date: "Date", time: "Time", datetime: "Date and time", choice: "Choice", id: "Identifier" };

function exprText(r: unknown) {
  try {
    return JSON.stringify(parseRule(r));
  } catch {
    return String(r);
  }
}

export function OverviewPanel() {
  const { view } = useStudio();
  if (!view) return null;
  const app = view.definition.extensions["umf.app"];
  return (
    <Stack gap={4}>
      {!view.verdict.renderable ? <Notice tone="error" title="This version cannot render">Open Rules to see why.</Notice> : null}
      <DescriptionList
        items={[
          { label: "Name", value: app.name },
          { label: "What it does", value: app.description || "—", wide: true },
          { label: "Use case", value: app.useCase || "—", wide: true },
          { label: "Version", value: `${app.version} (revision ${view.version})` },
          { label: "Template", value: app.template ?? "custom" },
          { label: "Visibility", value: app.visibility ?? "private" },
          { label: "Variant of", value: app.variantOf ? `${app.variantOf.id} v${app.variantOf.version}${app.variantOf.note ? `: ${app.variantOf.note}` : ""}` : "—" },
          { label: "Roles", value: list(app.roles).map((r: any) => r.name).join(", ") },
          { label: "Records", value: String(view.summary?.records?.length ?? 0) },
          { label: "Screens", value: String(view.summary?.screens?.length ?? 0) },
        ]}
      />
    </Stack>
  );
}

/* The Data panel: what the app keeps in plain words, or the technical view
   (fields, types, links and expressions). The choice is kept in this browser. */
const DATA_VIEW = "ux-builder-studio.data-view";
const DATA_VIEWS = [{ value: "words", label: "Plain words" }, { value: "technical", label: "Technical" }];
export function DataPanel() {
  const { view } = useStudio();
  const [shown, setShown] = useState<string>(() => { try { return localStorage.getItem(DATA_VIEW) ?? "words"; } catch { return "words"; } });
  const choose = (v: string) => { setShown(v); try { localStorage.setItem(DATA_VIEW, v); } catch { /* not kept; it still switches */ } };
  if (!view) return null;
  return (
    <Stack gap={4}>
      <div className="data-words__view">
        <ChoicePicker label="Show the data" value={shown} options={DATA_VIEWS} onChange={choose}
          agent={{ id: "data.view", description: "How the Data panel shows what the app keeps: in plain words (sentences, calculated values in words, tried on the sample data) or technical (fields, types and expressions)" }} />
      </div>
      {shown === "technical" ? <TechnicalData /> : <DataWords definition={view.definition} />}
    </Stack>
  );
}

function TechnicalData() {
  const { view } = useStudio();
  if (!view) return null;
  const idx = indexDefinition(view.definition);
  const records = [...idx.records.values()] as any[];
  if (!records.length) return <Notice tone="info" title="No data yet">The assistant adds records (like Invoice or Project) as it designs the app.</Notice>;
  return (
    <Stack gap={4}>
      {records.map((rec) => {
        const derived = list(idx.derived.get(`${rec.ref.module}/${rec.ref.element}`));
        const access = list(idx.app.access).filter((a: any) => a.record.element === rec.id);
        const rels = [...idx.relationships.values()].filter((r: any) => r.source?.element === rec.id) as any[];
        const source = (idx as any).sourceOf?.(rec.id) as { asset: string; access: "read" | "change"; limit?: number } | null;
        return (
          <Card key={rec.id} title={rec.title} actions={source ? <StatusPill state={source.access === "change" ? "live" : "neutral"}>{source.access === "change" ? "Catalog: read and change" : "Catalog: read only"}</StatusPill> : undefined}>
            <Stack gap={3}>
              {rec.description ? <p>{rec.description}</p> : null}
              {source ? (
                <p className="studio-meta">
                  Rows live in the data catalog at <a className="studio-link" href={`/catalog?table=${encodeURIComponent(source.asset)}`} target="_blank" rel="noreferrer">{source.asset}</a>, read{source.access === "change" ? " and changed" : ""} as whoever uses the app, under the catalog's grants, row filters and masks (up to {source.limit ?? 5000} rows).
                </p>
              ) : null}
              <DataTable
                caption={`${rec.title} fields`}
                pageSize={50}
                columns={[{ key: "title", label: "Field" }, { key: "type", label: "Type" }, { key: "required", label: "Required" }, { key: "values", label: "Allowed values" }]}
                rows={rec.fields.map((f: any) => ({ id: f.name, title: f.title, type: TYPE_LABEL[f.type] ?? f.type, required: f.nullability === "required" ? "Yes" : "No", values: f.allowedValues.join(", ") || "—" }))}
              />
              {derived.length ? <DescriptionList items={derived.map((d: any) => ({ label: `${d.title} (calculated)`, value: exprText(d.expression), wide: true }))} /> : null}
              {rels.length ? <p className="studio-meta">Links: {rels.map((r) => `${r.fieldName ?? "?"} → ${idx.record(r.target)?.title}`).join("; ")}</p> : null}
              {access.length ? <p className="studio-meta">Who sees rows: {access.map((a: any) => `${a.roles.join(", ")}${a.when ? ` when ${exprText(a.when)}` : ""}`).join("; ")}</p> : <p className="studio-meta">Every role sees every row.</p>}
            </Stack>
          </Card>
        );
      })}
    </Stack>
  );
}

export function ScreensPanel() {
  const { view } = useStudio();
  if (!view) return null;
  const ux = view.definition.extensions["umf.ux"];
  return (
    <Stack gap={4}>
      <p className="studio-meta">Navigation: {list(ux.shell?.navigation).map((n: any) => `${typeof n.label === "string" ? n.label : n.id}${n.roles?.length ? ` (${n.roles.join(", ")})` : ""}`).join(" · ")}</p>
      {list(ux.screens).map((s: any) => (
        <Card key={s.id} title={typeof s.title === "string" ? s.title : s.id}>
          <Stack gap={2}>
            <p className="studio-meta">{s.pattern} screen{s.roles?.length ? ` for ${s.roles.join(", ")}` : " for everyone"}{s.param ? ` · opens one ${s.param.record.element}` : ""}</p>
            <ul className="studio-list">
              {list(s.regions).map((r: any) => (
                <li key={r.id}>{r.kind}{r.title && typeof r.title === "string" ? `: ${r.title}` : ""}{r.record ? ` (${r.record.element})` : r.relationship ? ` (${r.relationship})` : r.action ? ` (${r.action})` : ""}</li>
              ))}
            </ul>
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

export function ActionsPanel() {
  const { view } = useStudio();
  if (!view) return null;
  const idx = indexDefinition(view.definition);
  const actions = [...idx.actions.values()] as any[];
  if (!actions.length) return <Notice tone="info" title="No actions yet">Actions are what people can do: submit, approve, return, pay.</Notice>;
  return (
    <DataTable
      caption="Actions"
      pageSize={50}
      columns={[{ key: "name", label: "Action" }, { key: "who", label: "Who" }, { key: "does", label: "What it does" }, { key: "checks", label: "Checks" }]}
      rows={actions.map((a) => ({
        id: a.id,
        name: a.name,
        who: list(a.authorization?.roles).map((r: string) => idx.roles.get(r)?.name ?? r).join(", "),
        does: a.binding?.kind === "handler" ? connectorText(idx, a.binding.handler?.id) : list(a.binding?.effects).map((e: any) => (e.kind === "create" ? `adds a ${e.record.element}` : e.kind === "delete" ? "deletes the row" : `sets ${list(e.values).map((v: any) => idx.field(v.field)?.name).join(", ")}`)).join("; "),
        checks: list(a.preconditions).map((c: any) => c.failure?.message).join("; ") || "—",
      }))}
    />
  );
}

/* What a connector action does, in words: which service, and what it brings in. */
function connectorText(idx: any, handler: string) {
  const connect = idx.connect ?? {};
  const ask = /^ask:(.+)$/.exec(handler ?? "")?.[1];
  if (ask) {
    const a = list(connect.asks).find((x: any) => x.id === ask);
    return a ? `asks the AI model to fill in ${Object.keys(a.write ?? {}).join(", ")} on ${a.record.element} rows` : `runs AI step ${ask}`;
  }
  const imp = /^import:(.+)$/.exec(handler ?? "")?.[1];
  if (imp) {
    const i = list(connect.imports).find((x: any) => x.id === imp);
    if (i?.file) return `brings ${i.record.element} rows in from a file the person chooses (${list(i.file.formats).join(", ")})`;
    const c = list(connect.connections).find((x: any) => x.id === i?.connection);
    return i ? `brings ${i.record.element} rows in from ${c?.title ?? i.connection}` : `runs import ${imp}`;
  }
  const call = /^call:([^.]+)\.(.+)$/.exec(handler ?? "");
  const c = call ? list(connect.connections).find((x: any) => x.id === call[1]) : null;
  return call ? `calls ${c?.title ?? call[1]} (${list(c?.operations).find((o: any) => o.id === call[2])?.title ?? call[2]})` : String(handler);
}

export function RulesPanel() {
  const { appId, view } = useStudio();
  const [run, setRun] = useState<CheckRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const checkCount = list(view?.definition.extensions?.["umf.app"]?.checks).length;
  const runChecks = async () => {
    setBusy(true);
    try { setRun(await api.checks(appId)); setFailed(null); } catch (e: any) { setFailed(String(e?.message ?? e)); } finally { setBusy(false); }
  };
  // Every version's checks run as soon as it is shown, so this panel and Releases always tell the same story.
  useEffect(() => { setRun(null); if (view && checkCount) void runChecks(); }, [appId, view?.version, checkCount]);
  // The screens are opened only when this panel is: it takes a browser some seconds.
  const [design, setDesign] = useState<DesignCheck | null>(null);
  useEffect(() => {
    setDesign(null);
    if (!view?.verdict.renderable) return;
    const read = () => api.designCheck(appId).then(setDesign, (e: any) => setDesign({ status: "failed", why: String(e?.body?.message ?? e?.message ?? e) }));
    void read();
    return onChange((e) => { if (e.appId === appId && e.kind === "design") void read(); });
  }, [appId, view?.version, view?.verdict.renderable]);
  if (!view) return null;
  const { errors, warnings, renderable } = view.verdict;
  const checks = list(view.definition.extensions?.["umf.app"]?.checks);
  const people = new Map(list(view.definition.extensions?.["umf.app"]?.samples?.identities).map((p: any) => [p.id, p.name]));
  return (
    <Stack gap={3}>
      {renderable && !warnings.length ? <Notice tone="success" title="UMF validated this version">Every reference resolves, the UX rules hold, and the app renders.</Notice> : null}
      {errors.map((d, i) => <Notice key={`e${i}`} tone="error" title={d.message}>{d.code} at {d.path || "/"}</Notice>)}
      {warnings.map((d, i) => <Notice key={`w${i}`} tone="warning" title={d.message}>{d.code} at {d.path || "/"}</Notice>)}
      <Card title={checks.length ? `Checks (${checks.length})` : "Checks"} actions={checks.length ? <Button variant="secondary" disabled={busy} onClick={runChecks} agent={{ id: "checks.run", description: "Run the app's checks on its sample data; each check's result shows in the Rules panel" }}>{busy ? "Running…" : run ? "Run again" : "Run checks"}</Button> : undefined}>
        <Stack gap={3}>
          {!checks.length ? <p className="studio-meta">No checks yet. Checks say how the app must behave (who sees what, what each rule refuses, each workflow from start to end); they run on the sample data before every release. Ask the assistant to write them.</p> : null}
          {failed ? <Notice tone="error" title="The checks could not run">{failed}</Notice> : null}
          {run ? <Notice tone={run.failed ? "error" : "success"} title={run.failed ? `${run.failed} of ${run.ran} checks fail` : `All ${run.ran} checks pass on version ${run.version}`} role="status" /> : null}
          {checks.length ? (
            <DataTable
              caption="Checks"
              pageSize={50}
              columns={[{ key: "title", label: "Check" }, { key: "steps", label: "Steps" }, { key: "result", label: "Result" }]}
              rows={checks.map((c: any) => {
                const r = run?.checks.find((x) => x.id === c.id);
                const last = r?.steps.at(-1);
                return {
                  id: c.id,
                  title: c.title,
                  steps: `${list(c.steps).length}, as ${[...new Set(list(c.steps).map((s: any) => people.get(s.as) ?? s.as))].join(", ")}`,
                  result: !r ? (busy ? "Running…" : "Not run") : r.ok ? "Passes" : `Step ${(last?.index ?? 0) + 1} fails: ${last?.message ?? ""}`,
                };
              })}
            />
          ) : null}
        </Stack>
      </Card>
      {design ? <Card title="Design check"><DesignResult check={design} /></Card> : null}
    </Stack>
  );
}

export function VersionsPanel() {
  const { view, restore } = useStudio();
  if (!view) return null;
  const rows = [...view.history].reverse();
  return (
    <Stack gap={3}>
      {rows.map((h) => (
        <Card key={h.version} title={`Version ${h.version}`}>
          <Stack gap={2}>
            <p>{h.summary}</p>
            <p className="studio-meta">
              {new Date(h.at).toLocaleString()} · by {h.by === "assistant" ? "the assistant" : h.by}
              {h.operations?.length ? ` · ${h.operations.length} change${h.operations.length === 1 ? "" : "s"}` : ""}
            </p>
            {h.version === view.version ? <StatusPill state="live">Current</StatusPill> : (
              <div><Button variant="secondary" size="sm" onClick={() => restore(h.version)} agent={{ nonAgent: "restoring is the app room's restore-version action" }}>Restore</Button></div>
            )}
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

export function DeploymentPanel() {
  const { appId, view } = useStudio();
  const [dep, setDep] = useState<{ schema: string; steps: Array<{ id: string; kind: string; sql: string }>; digest: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDep(null);
    api.deployment(appId).then(setDep, (e) => setError(e?.body?.message ?? String(e?.message ?? e)));
  }, [appId, view?.version]);
  if (error) return <Notice tone="error" title="UMF could not compile the deployment">{error}</Notice>;
  if (!dep) return <p className="studio-meta">Compiling…</p>;
  const count = (k: string) => dep.steps.filter((s) => s.kind === k).length;
  return (
    <Stack gap={3}>
      <Notice tone="info" title="PostgreSQL tables, generated by UMF">
        UMF's table compiler turned this app's records into {count("table")} tables with {count("foreignKey")} foreign keys and {count("policy")} row-level policies in schema {dep.schema}. The studio applies this SQL and seeds the sample data.
      </Notice>
      <pre className="studio-sql" tabIndex={0}>{dep.steps.map((s) => `${s.sql.trim().replace(/;?$/, ";")}`).join("\n")}</pre>
    </Stack>
  );
}
