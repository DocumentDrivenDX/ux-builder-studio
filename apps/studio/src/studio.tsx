/* The builder's state for the open app: its definition and verdict (reloaded
   whenever the server says the app changed), the preview (who it is signed in
   as, which screen), the panel shown, and every edit, through the same API the
   agent's room uses. Pages read it through useStudio(), so routed pages pass
   no callbacks around: their only callbacks are bound ux-builder controls. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Identity, Location } from "@ux-builder/app-runtime/contract";
import { api, onChange, type AppView, type NoticeInput } from "./api";
import { navigate } from "./router";
import { rolesFor, useSession, type Me } from "./session";

/* Who the preview runs as. On sample data: the app's sample people. On the
   organisation's data (an app with catalog sources): the signed-in person,
   with the roles their groups give them, or trying one role at a time; the
   catalog answers as them either way, so nobody sees anyone else's data. */
export function previewPeople(view: AppView | null, me: Me | null): Identity[] {
  const app = view?.definition.extensions?.["umf.app"];
  if (!app) return [];
  if (!(app.sources ?? []).length) return app.samples?.identities ?? [];
  if (!me) return [];
  const roles: Array<{ id: string; name: string; groups?: string[] }> = app.roles ?? [];
  const mine = rolesFor(me, roles);
  const you: Identity = { id: "me", name: `${me.name} (you)`, email: me.email, roles: mine.length || !view?.access?.edit ? mine : roles.map((r) => r.id), attributes: { groups: me.groups } };
  const tries: Identity[] = view?.access?.edit ? roles.map((r) => ({ id: `role:${r.id}`, name: `You, as ${r.name}`, email: me.email, roles: [r.id], attributes: { groups: me.groups } })) : [];
  return [you, ...tries];
}

export type Panel = "ready" | "overview" | "backlog" | "prd" | "brand" | "data" | "screens" | "actions" | "schedules" | "diagrams" | "rules" | "versions" | "services" | "releases" | "activity" | "notices" | "deployment";

/* The builder's tabs follow the builder's tasks (the product assessment's
   O3): the app itself first, then designing it, its data, checking and
   publishing it, running it once people use it, and the technical views one
   click away under Advanced. Each task tab holds the panels for that task. */
export type BuilderTab = "preview" | "design" | "data" | "check" | "run" | "advanced";
export const BUILDER_TABS: Array<{ id: BuilderTab; label: string }> = [
  { id: "preview", label: "Preview" },
  { id: "design", label: "Design" },
  { id: "data", label: "Data" },
  { id: "check", label: "Check and publish" },
  { id: "run", label: "Run" },
  { id: "advanced", label: "Advanced" },
];
export type TaskTab = Exclude<BuilderTab, "preview">;
export const PANELS: Array<{ id: Panel; label: string; tab: TaskTab }> = [
  { id: "overview", label: "Overview", tab: "design" },
  { id: "brand", label: "Brand and style", tab: "design" },
  { id: "screens", label: "Screens", tab: "design" },
  { id: "actions", label: "Actions", tab: "design" },
  { id: "backlog", label: "Backlog", tab: "design" },
  { id: "data", label: "Data", tab: "data" },
  { id: "services", label: "Services", tab: "data" },
  { id: "ready", label: "Get it ready", tab: "check" },
  { id: "rules", label: "Rules", tab: "check" },
  { id: "versions", label: "Versions", tab: "check" },
  { id: "releases", label: "Releases", tab: "check" },
  { id: "activity", label: "Activity", tab: "run" },
  { id: "notices", label: "Notices", tab: "run" },
  { id: "schedules", label: "Schedules and messages", tab: "run" },
  { id: "prd", label: "Requirements document", tab: "advanced" },
  { id: "diagrams", label: "Diagrams", tab: "advanced" },
  { id: "deployment", label: "Database", tab: "advanced" },
];
export const tabOf = (p: Panel): TaskTab => PANELS.find((x) => x.id === p)!.tab;
export const panelsOf = (t: TaskTab) => PANELS.filter((p) => p.tab === t);

export type ApplyResult = { ok: true; version: number; redeployed: boolean; checks?: import("./api").ChecksAfterChange | null; unchanged?: boolean } | { ok: false; code: string; message: string; errors?: Array<{ code: string; path: string; message: string }> };

type Studio = {
  appId: string;
  view: AppView | null;
  error: string | null;
  tab: BuilderTab;
  setTab(t: BuilderTab): void;
  panel: Panel;
  /** Shows a panel, on the task tab that holds it. */
  setPanel(p: Panel): void;
  people: Identity[];
  person: Identity | null;
  setPerson(id: string): void;
  location: Location | undefined;
  setLocation(l: Location | undefined): void;
  /** Regions the preview marks as just changed (the change card's Show me), on one screen of one version. */
  highlight: { version: number; screen: string; regions: Record<string, "added" | "changed"> } | null;
  /** The App Expert building a plan it showed: which step of how many. */
  building: Building | null;
  appearance: "system" | "light" | "dark";
  apply(operations: Array<{ op: string; args?: unknown }>, summary: string, by?: string): Promise<ApplyResult>;
  variant(name: string, note?: string, by?: string): Promise<{ ok: boolean; id?: string; message?: string }>;
  restore(version: number, by?: string): Promise<{ ok: boolean; message?: string }>;
  reset(): Promise<void>;
  reload(): Promise<void>;
  previewKey: number;
  /** The app reads the organisation's data catalog (as whoever uses it). */
  live: boolean;
  /** A notice the App Expert drafted, for a person to check and post (the Notices panel). */
  noticeDraft: NoticeInput | null;
  setNoticeDraft(d: NoticeInput | null): void;
};

const StudioContext = createContext<Studio | null>(null);
/* "Show me" on the App Expert's change card: where a change can be seen. */
export const SHOW_CHANGE = "studio:show-change";
export type ShowChange = { appId: string; version: number; show: { screen: string; regions: Record<string, "added" | "changed"> } | null; panel: Panel | null };
export const showChange = (d: ShowChange) => window.dispatchEvent(new CustomEvent(SHOW_CHANGE, { detail: d }));
/* A start on a message to the App Expert, for the person to finish and send (it opens the panel; it never sends). */
export const ASK = "studio:ask";
export const askAppExpert = (text: string) => window.dispatchEvent(new CustomEvent(ASK, { detail: { text } }));
/* The guided start: the person's description goes to the App Expert as the first message of a new conversation. */
export const START = "studio:start";
export const startWithAppExpert = (text: string) => window.dispatchEvent(new CustomEvent(START, { detail: { text } }));
/* An app has opened: its room says what is on the page (rooms/app/AppRoom.tsx).
   Opening an app waits for this, so the App Expert never acts on the page it
   left (whenAppOpen). */
export const APP_OPEN = "studio:app-open";
let openNow: string | null = null;
export function reportAppOpen(appId: string | null) {
  openNow = appId;
  if (appId) window.dispatchEvent(new CustomEvent(APP_OPEN, { detail: { appId } }));
}
/** Resolves true once the app is open and its room reads it, or false after ms. */
export function whenAppOpen(appId: string, ms = 15000): Promise<boolean> {
  if (openNow === appId) return Promise.resolve(true);
  return new Promise((resolve) => {
    const on = (e: Event) => { if ((e as CustomEvent<{ appId: string }>).detail?.appId === appId) done(true); };
    const t = setTimeout(() => done(false), ms);
    const done = (ok: boolean) => { clearTimeout(t); window.removeEventListener(APP_OPEN, on); resolve(ok); };
    window.addEventListener(APP_OPEN, on);
  });
}
/* While the App Expert builds a plan it showed: the step it is on (null once the turn ends). */
export const BUILDING = "studio:building";
export type Building = { appId: string; step: number; of: number; title: string };
export const reportBuilding = (d: Building | { appId: string | null; done: true }) => window.dispatchEvent(new CustomEvent(BUILDING, { detail: d }));

export const useStudio = () => {
  const s = useContext(StudioContext);
  if (!s) throw new Error("useStudio outside StudioProvider");
  return s;
};

export function StudioProvider({ appId, children }: { appId: string; children: ReactNode }) {
  const [view, setView] = useState<AppView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTabState] = useState<BuilderTab>("preview");
  const [panel, setPanelState] = useState<Panel>(PANELS[0].id);
  const [noticeDraft, setNoticeDraft] = useState<NoticeInput | null>(null);
  // Each task tab opens on the panel last shown on it (else its first).
  const lastPanel = useRef<Partial<Record<TaskTab, Panel>>>({});
  const setPanel = useCallback((p: Panel) => { lastPanel.current[tabOf(p)] = p; setPanelState(p); setTabState(tabOf(p)); }, []);
  const setTab = useCallback((t: BuilderTab) => {
    if (t !== "preview") setPanelState(lastPanel.current[t] ?? panelsOf(t)[0].id);
    setTabState(t);
  }, []);
  const [personId, setPersonId] = useState<string | null>(null);
  const [location, setLocation] = useState<Location | undefined>(undefined);
  const [previewKey, setPreviewKey] = useState(0);
  const [highlight, setHighlight] = useState<Studio["highlight"]>(null);
  const [building, setBuilding] = useState<Building | null>(null);
  const version = useRef(0);

  const reload = useCallback(async () => {
    try {
      const v = await api.app(appId);
      version.current = v.version;
      setView(v);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    }
  }, [appId]);

  useEffect(() => {
    setView(null);
    setPersonId(null);
    setLocation(undefined);
    reload();
    return onChange((e) => {
      if (e.appId !== appId) return;
      if (e.kind === "definition" && e.version !== version.current) reload();
      if (e.kind === "data") setPreviewKey((k) => k + 1);
    });
  }, [appId, reload]);

  // The change card's Show me (ChatPanel, outside this tree): the preview on the changed screen with the change marked, or the panel that holds it.
  useEffect(() => {
    const show = (e: Event) => {
      const d = (e as CustomEvent<ShowChange>).detail;
      if (!d || d.appId !== appId) return;
      if (d.show) {
        setTabState("preview");
        setLocation({ screen: d.show.screen });
        setHighlight({ version: version.current, screen: d.show.screen, regions: d.show.regions });
      } else if (d.panel) {
        setPanel(d.panel);
      }
    };
    const build = (e: Event) => {
      const d = (e as CustomEvent<Building | { appId: string | null; done: true }>).detail;
      if ("done" in d) setBuilding(null);
      else if (d.appId === appId) setBuilding(d);
    };
    window.addEventListener(SHOW_CHANGE, show);
    window.addEventListener(BUILDING, build);
    return () => { window.removeEventListener(SHOW_CHANGE, show); window.removeEventListener(BUILDING, build); };
  }, [appId, setPanel]);

  const { me } = useSession();
  const live = !!(view?.definition.extensions?.["umf.app"]?.sources ?? []).length;
  const people: Identity[] = useMemo(() => previewPeople(view, me), [view, me]);
  const person = people.find((p) => p.id === personId) ?? people[0] ?? null;
  const appearance = view?.definition.extensions?.["umf.ux"]?.look?.appearance ?? "system";

  const value = useMemo<Studio>(() => ({
    appId, view, error, tab, setTab, panel, setPanel, people, person, previewKey, live,
    setPerson: (id) => { setPersonId(id); setLocation(undefined); },
    location, setLocation, appearance, highlight, building,
    reload,
    async apply(operations, summary, by = "person") {
      try {
        const v = await api.apply(appId, operations, summary, by);
        version.current = v.version;
        setView(v);
        setPreviewKey((k) => k + 1);
        return { ok: true, version: v.version, redeployed: v.redeployed, checks: v.checks, unchanged: !!v.unchanged };
      } catch (e: any) {
        const b = e?.body ?? {};
        return { ok: false, code: b.code ?? "ERROR", message: b.message ?? String(e?.message ?? e), errors: b.details?.errors };
      }
    },
    async variant(name, note, by = "person") {
      try {
        const v = await api.variant(appId, { name, note, by });
        navigate(`/apps/${encodeURIComponent(v.definition.id)}`);
        return { ok: true, id: v.definition.id };
      } catch (e: any) {
        return { ok: false, message: e?.body?.message ?? String(e?.message ?? e) };
      }
    },
    async restore(v, by = "person") {
      try {
        const r = await api.restore(appId, v, by);
        version.current = r.version;
        setView(r);
        setPreviewKey((k) => k + 1);
        return { ok: true };
      } catch (e: any) {
        return { ok: false, message: e?.body?.message ?? String(e?.message ?? e) };
      }
    },
    async reset() {
      await api.reset(appId);
      setPreviewKey((k) => k + 1);
    },
    noticeDraft,
    setNoticeDraft,
  }), [appId, view, error, tab, setTab, panel, setPanel, people, person, location, appearance, highlight, building, reload, previewKey, live, noticeDraft]);

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

/* Short, plain descriptions of validation problems for people and the agent. */
export const describeProblem = (d: { code: string; path: string; message: string }) => `${d.message} (${d.code} at ${d.path || "/"})`;
