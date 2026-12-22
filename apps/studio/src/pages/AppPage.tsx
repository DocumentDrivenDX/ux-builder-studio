/* The builder: a status strip that says whether the app is ready and what to
   do next, then tabs that follow the builder's tasks (the app's live preview,
   designing it, its data, checking and publishing it, running it, and the
   technical views under Advanced), each with the whole width. The preview is
   the app itself (rendered from its definition by @ux-builder/app-runtime, on
   the Postgres tables UMF deployed), seen as one of its sample people. */
import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { Dialog, Notice, StatusPill, registerIcons } from "@ux-builder/ui";
import { iconCalendarClock, iconListTodo, iconActivity, iconBlocks, iconDatabase, iconMegaphone, iconHistory, iconInfo, iconListChecks, iconNetwork, iconPalette, iconPanelsTopLeft, iconRocket, iconServer, iconZap } from "@ux-builder/ui/icons";
import { Cluster, ConfirmDialog, Page, PageHeader, PrimaryNav, Stack } from "@ux-builder/ui/patterns";
import { AppBoundary, AppView } from "@ux-builder/app-runtime";
import { Button, ChoicePicker, Select, Tabs, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, httpClient, onChange, type AppStatus } from "../api";
import { useParams } from "../router";
import { AppRoom } from "../rooms/app/AppRoom";
import { ActionsPanel, DataPanel, DeploymentPanel, OverviewPanel, RulesPanel, ScreensPanel, VersionsPanel } from "../panels/Panels";
import { ReleasesPanel } from "../panels/ReleasesPanel";
import { ReadyPanel } from "../panels/ReadyPanel";
import { ServicesPanel } from "../panels/ServicesPanel";
import { DiagramsPanel } from "../panels/DiagramsPanel";
import { BrandPanel } from "../panels/BrandPanel";
import { ActivityPanel } from "../panels/ActivityPanel";
import { NoticesPanel } from "../panels/NoticesPanel";
import { BacklogPanel } from "../panels/BacklogPanel";
import { PrdPanel } from "../panels/PrdPanel";
import { SchedulesPanel } from "../panels/SchedulesPanel";
import { Inbox } from "../components/Inbox";
import { BrandProvider, useBrand, useKitTokens } from "../brand/brand";
import { BUILDER_TABS, PANELS, StudioProvider, panelsOf, useStudio, type BuilderTab, type Panel, type TaskTab } from "../studio";
import { nextStep, statusFacts, type Fact, type Go } from "../status-strip";
import { ShareDialog } from "../components/ShareDialog";
import { navigate } from "../router";

export function AppPage() {
  const { appId } = useParams();
  return (
    <StudioProvider appId={appId}>
      <BrandProvider>
        <StartFromLink />
        <AppRoom />
        <Builder />
      </BrandProvider>
    </StudioProvider>
  );
}

/* A link into the builder may ask for a section and a brand to read first:
   ?panel=brand&brand=<website> (the New app form's "Our website's brand").
   It is acted on once, then dropped from the address. */
function StartFromLink() {
  const s = useStudio();
  const b = useBrand();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !s.view) return;
    done.current = true;
    const q = new URLSearchParams(window.location.search);
    const panel = q.get("panel"), site = q.get("brand");
    if (!panel && !site) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (panel && PANELS.some((p) => p.id === panel)) s.setPanel(panel as Panel);
    if (site) void b.captureFromUrl(site);
  }, [s.view, s, b]);
  return null;
}

registerIcons(iconCalendarClock, iconListTodo, iconActivity, iconMegaphone, iconBlocks, iconInfo, iconPalette, iconDatabase, iconPanelsTopLeft, iconZap, iconNetwork, iconListChecks, iconHistory, iconRocket, iconServer);
const PANEL_ICONS: Record<Panel, string> = { ready: "rocket", overview: "info", backlog: "list-todo", prd: "file-text", brand: "palette", data: "database", screens: "panels-top-left", actions: "zap", schedules: "calendar-clock", diagrams: "network", rules: "list-checks", versions: "history", services: "blocks", releases: "rocket", activity: "activity", notices: "megaphone", deployment: "server" };

const APPEARANCES = [
  { value: "system", label: "Auto" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

function Builder() {
  const s = useStudio();
  const brand = useBrand();
  const [themes, setThemes] = useState<Array<{ value: string; label: string }>>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [variantOpen, setVariantOpen] = useState(false);
  const [variantName, setVariantName] = useState("");
  const [variantNote, setVariantNote] = useState("");
  const [lookError, setLookError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  useEffect(() => {
    api.themes().then((r) => setThemes(r.themes.map((t) => ({ value: t.name, label: t.title }))));
  }, []);

  // Someone who may only use the app uses it; the builder is for those who may change it.
  const readOnly = !!s.view?.access && !s.view.access.edit;
  useEffect(() => { if (readOnly) navigate(`/run/${encodeURIComponent(s.appId)}`); }, [readOnly, s.appId]);

  const client = useMemo(() => (s.person ? httpClient(s.appId, s.person) : null), [s.appId, s.person?.id]);
  const kitTokens = useKitTokens(s.view?.definition.extensions?.["umf.ux"]?.look);

  if (s.error) return <Page><Notice tone="error" title="Could not open this app">{s.error}</Notice></Page>;
  if (!s.view) return <Page><p className="studio-meta">Opening…</p></Page>;
  if (s.view.access && !s.view.access.edit) return null;

  const def = s.view.definition;
  const app = def.extensions["umf.app"];
  const look = def.extensions["umf.ux"].look;
  const problems = s.view.verdict.errors.length;
  const warnings = s.view.verdict.warnings.length;

  const setLook = async (args: Record<string, string>, summary: string) => {
    const r = await s.apply([{ op: "setLook", args }], summary);
    setLookError(r.ok ? null : r.message);
  };

  const panels: Record<Panel, ReactElement> = {
    ready: <ReadyPanel />,
    overview: <OverviewPanel />,
    backlog: <BacklogPanel />,
    prd: <PrdPanel />,
    brand: <BrandPanel />,
    data: <DataPanel />,
    screens: <ScreensPanel />,
    actions: <ActionsPanel />,
    schedules: <SchedulesPanel />,
    rules: <RulesPanel />,
    versions: <VersionsPanel />,
    services: <ServicesPanel />,
    releases: <ReleasesPanel />,
    activity: <ActivityPanel />,
    notices: <NoticesPanel />,
    diagrams: <DiagramsPanel />,
    deployment: <DeploymentPanel />,
  };

  // A task tab: its panels as a nav beside the one shown; only the panel scrolls.
  const rulesCount = problems + warnings;
  const taskPanel = (t: TaskTab) => s.tab !== t ? null : (
    <div className="builder__config">
      <div className="builder__config-nav">
        <PrimaryNav
          label={`${BUILDER_TABS.find((x) => x.id === t)?.label}: panels`}
          current={s.panel}
          items={panelsOf(t).map((p) => ({ id: p.id, label: p.id === "rules" && rulesCount ? `${p.label} (${rulesCount})` : p.label, href: `?panel=${p.id}`, icon: PANEL_ICONS[p.id] }))}
          onNavigate={(item: { id: string }) => s.setPanel(item.id as Panel)}
          data-non-agent="the panels are the app room's show-panel action"
        />
      </div>
      <section key={s.panel} className="builder__config-section" aria-labelledby="builder-section-title">
        <h2 id="builder-section-title" className="builder__section-title">{PANELS.find((p) => p.id === s.panel)?.label}</h2>
        {panels[s.panel]}
      </section>
    </div>
  );

  // The preview stays mounted while a task tab is shown, so it keeps its screen and data.
  const preview = (
    <section className="builder__preview" aria-label="Live preview">
      <div className="builder__toolbar">
        <Cluster gap={3} align="end">
          {s.people.length && s.people.length <= SEE_AS_CHOICES ? (
            <div className="builder__see-as">
              <span className="builder__see-as-label" aria-hidden="true">{s.live ? "Previewing as" : "See it as"}</span>
              <ChoicePicker
                label={s.live ? "Previewing as" : "See it as"}
                value={s.person?.id ?? ""}
                options={s.people.map((p) => ({ value: p.id, label: personLabel(p, s.view!.definition) }))}
                onChange={(v: string) => s.setPerson(v)}
                agent={{ id: "preview.person", description: "Which sample person the live preview is signed in as" }}
              />
            </div>
          ) : (
            <Select
              label={s.live ? "Previewing as" : "See it as"}
              value={s.person?.id ?? ""}
              options={s.people.map((p) => ({ value: p.id, label: personLabel(p, s.view!.definition) }))}
              placeholder={s.people.length ? undefined : "No sample people yet"}
              onChange={(e: any) => s.setPerson(e.target.value)}
              agent={{ id: "preview.person-list", description: "Which sample person the live preview is signed in as, when the app has more than a few" }}
            />
          )}
          {look.brandKit ? (
            <p className="studio-meta builder__kit">
              {`Brand kit: ${brand.current?.name ?? look.brandKit}`}{" "}
              <a className="studio-link" href="?panel=brand" onClick={(e) => { e.preventDefault(); s.setPanel("brand"); }} data-non-agent="the Brand and style panel is the app room's show-panel action">Change</a>
            </p>
          ) : (
            <Select
              label="Theme"
              value={look.theme}
              options={themes.length ? themes : [{ value: look.theme, label: look.theme }]}
              onChange={(e: any) => setLook({ theme: e.target.value }, `Theme ${e.target.value}`)}
              agent={{ id: "look.theme", description: "The app's built-in theme (brand and design system), when it uses no brand kit" }}
            />
          )}
          <ChoicePicker
            label="Appearance"
            value={look.appearance ?? "system"}
            options={APPEARANCES}
            onChange={(v: string) => setLook({ appearance: v }, `${v} appearance`)}
            agent={{ id: "look.appearance", description: "The app's default appearance: automatic, light or dark" }}
          />
          {s.view.definition.extensions?.["umf.app"]?.samples?.records?.length ? (
            <Button variant="secondary" onClick={() => setConfirmReset(true)} agent={{ id: "preview.reset", description: "Reset the preview's data to the app's sample data (asks first)" }}>Reset sample data</Button>
          ) : null}
        </Cluster>
        {!s.live && s.people.length ? <p className="studio-meta builder__sample">Sample data: what you do here changes only the preview's sample data, never anyone's real data.</p> : null}
        {s.live ? <p className="studio-meta builder__live">Live data from the data catalog, read as you: you see only what the catalog lets you see. Trying a role changes what the app shows, not what the catalog lets you see or change.</p> : null}
        {lookError ? <Notice tone="error" title={lookError} /> : null}
      </div>
      <div className="builder__frame">
        {!s.view.verdict.renderable ? (
          <Notice tone="error" title="This version cannot render">Open Check and publish, then Rules, to see what to fix.</Notice>
        ) : client ? (
          <>
          {!s.live && s.person ? <Inbox appId={def.id} live={false} as={s.person.id} /> : null}
          <AppBoundary key={`${def.id}:${s.view.version}:${s.person?.id}`} what="The app"><AppView definition={def} client={client} tokens={kitTokens} location={s.location} onLocationChange={s.setLocation} highlight={s.highlight && s.highlight.version === s.view.version && s.highlight.screen === s.location?.screen ? s.highlight.regions : undefined} adapt="container" data-non-agent="the preview is the app itself; the agent drives it through the app room's set-preview action" /></AppBoundary>
          </>
        ) : (
          <Notice tone="info" title="Add sample people to preview the app">The preview signs in as one of the app's sample people.</Notice>
        )}
      </div>
    </section>
  );

  return (
    <div className="builder">
      <header className="builder__head">
        <StatusStrip refresh={shareOpen} />
        <PageHeader
          title={app.name}
          description={<>
            {app.description || app.useCase || "Tell the App Expert what this app is for to start building it."}
            {s.view.access?.team ? <span className="studio-meta"> · Team: {s.view.access.team.name}</span> : null}
          </>}
          actions={<Cluster gap={2}>
            {s.view.access?.share ? <Button variant="secondary" onClick={() => setShareOpen(true)} agent={{ id: "builder.share", description: "Open the sharing dialog: who may use or change this app" }}>Share</Button> : null}
            <Button variant="secondary" onClick={() => { setVariantName(`${app.name} variant`); setVariantOpen(true); }} agent={{ id: "builder.variant", description: "Start creating a variant of this app (asks for its name)" }}>Create variant</Button>
          </Cluster>}
          secondaryActions={<a className="studio-link" href={`/run/${encodeURIComponent(def.id)}`} target="_blank" rel="noreferrer">Open the app</a>}
        />
      </header>
      <Tabs
        className="builder__tabs"
        label="Builder"
        value={s.tab}
        onChange={(id: string) => s.setTab(id as BuilderTab)}
        tabs={BUILDER_TABS.map((t) => ({ id: t.id, label: t.label, panel: t.id === "preview" ? preview : taskPanel(t.id) }))}
        agent={{ id: "builder.tab", description: "Which builder tab is shown: Preview (the live app), or a task tab with its panels: Design (overview, brand and style, screens, actions, backlog), Data (data, services), Check and publish (Get it ready: the share checklist; rules, versions, releases), Run (activity, notices, schedules and messages) or Advanced (requirements document, diagrams, database)" }}
      />
      <ShareDialog appId={s.appId} appName={app.name} open={shareOpen} onClose={() => setShareOpen(false)} />
      <ConfirmDialog
        open={confirmReset}
        title="Reset the sample data?"
        objectName="the preview's changes"
        consequence="Every change made in the preview is thrown away and the app's sample data is loaded again."
        confirmLabel="Reset"
        onCancel={() => setConfirmReset(false)}
        onConfirm={async () => { setConfirmReset(false); await s.reset(); }}
        data-non-agent="resetting is the app room's reset-data action, which asks the person to approve"
      />
      <Dialog
        open={variantOpen}
        onClose={() => setVariantOpen(false)}
        title="Create a variant"
        description="A copy of this app in the catalog, recorded as a variant of it. This app does not change."
        data-non-agent="variants are the app room's create-variant action"
        actions={
          <>
            <Button onClick={async () => { const r = await s.variant(variantName, variantNote); if (r.ok) setVariantOpen(false); else setLookError(r.message ?? "Could not create the variant"); }} agent={{ id: "variant.create", description: "Create the variant with this name and note" }}>Create variant</Button>
            <Button variant="secondary" onClick={() => setVariantOpen(false)} agent={{ id: "variant.cancel", description: "Close without creating a variant" }}>Cancel</Button>
          </>
        }
      >
        <Stack gap={3}>
          {lookError && variantOpen ? <Notice tone="error" title={lookError} /> : null}
          <TextField label="Name" value={variantName} onChange={(e: any) => setVariantName(e.target.value)} agent={{ id: "variant.name", description: "The variant's name" }} />
          <TextField label="What differs" value={variantNote} onChange={(e: any) => setVariantNote(e.target.value)} agent={{ id: "variant.note", description: "What the variant changes" }} />
        </Stack>
      </Dialog>
    </div>
  );
}

/* "See it as": a few sample people are shown as choices, more as a list. */
const SEE_AS_CHOICES = 5;
/* A person as the builder knows them: their name and role names (Maya Chen, member). */
function personLabel(p: { name: string; roles: string[] }, def: any) {
  const roles: Array<{ id: string; name: string }> = def.extensions?.["umf.app"]?.roles ?? [];
  const names = p.roles.map((r) => roles.find((x) => x.id === r)?.name ?? r).map((r) => r.toLowerCase());
  return names.length ? `${p.name}, ${names.join(" and ")}` : `${p.name}, no role`;
}

const FACT_STATE: Record<Fact["tone"], string> = { good: "live", warn: "limited", bad: "closed", neutral: "neutral" };

/* The status strip (the product assessment's O2): whether the app is ready, in
   a few plain facts, and the one next step with its button. It reads the
   server's /status again whenever the app, its releases or its sharing change. */
function StatusStrip({ refresh }: { refresh: unknown }) {
  const s = useStudio();
  const [status, setStatus] = useState<AppStatus | null>(null);
  const [bump, setBump] = useState(0);
  useEffect(() => onChange((e) => { if (e.appId === s.appId && e.kind !== "data" && e.kind !== "inbox") setBump((b) => b + 1); }), [s.appId]);
  useEffect(() => {
    let live = true;
    api.status(s.appId).then((r) => { if (live) setStatus(r); }, () => { if (live) setStatus(null); });
    return () => { live = false; };
  }, [s.appId, s.view?.version, refresh, bump]);
  if (!status) return null;
  const next = nextStep(status, { share: !!s.view?.access?.share });
  const go = (g: Go) => {
    if (g === "open") window.open(`/run/${encodeURIComponent(s.appId)}`, "_blank", "noreferrer");
    else s.setPanel(g as Panel);
  };
  return (
    <div className="status-strip" role="region" aria-label="Where this app stands">
      <ul className="status-strip__facts">
        {statusFacts(status).map((f) => <li key={f.id}><StatusPill state={FACT_STATE[f.tone] as any}>{f.label}</StatusPill></li>)}
      </ul>
      <p className="status-strip__next" role="status">
        {s.building ? `Building · step ${s.building.step} of ${s.building.of}: ${s.building.title}` : next.says}
      </p>
      {next.button && !s.building ? (
        <Button variant="primary" onClick={() => go(next.button!.go)} agent={{ id: "status.next", description: "The status strip's next step: show the problems or checks, the Get it ready checklist (to share or publish), or the services; or open the app" }}>{next.button.label}</Button>
      ) : null}
    </div>
  );
}
