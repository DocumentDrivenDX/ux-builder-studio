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

export type Panel = "overview" | "backlog" | "prd" | "brand" | "data" | "screens" | "actions" | "schedules" | "diagrams" | "rules" | "versions" | "services" | "releases" | "activity" | "notices" | "deployment";
/* The configuration panels, in two groups: first what the person sets and
   decides themselves (the brand, notices, connections, releases, versions,
   schedules, the app's lifecycle), then what the App Expert makes from the
   conversation (the definition and the documents about it). */
export type PanelGroup = "yours" | "made";
export const PANEL_GROUPS: Array<{ id: PanelGroup; label: string }> = [
  { id: "yours", label: "You set" },
  { id: "made", label: "Made with the App Expert" },
];
export const PANELS: Array<{ id: Panel; label: string; group: PanelGroup }> = [
  { id: "brand", label: "Brand and style", group: "yours" },
  { id: "notices", label: "Notices", group: "yours" },
  { id: "services", label: "Services", group: "yours" },
  { id: "releases", label: "Releases", group: "yours" },
  { id: "versions", label: "Versions", group: "yours" },
  { id: "schedules", label: "Schedules and messages", group: "yours" },
  { id: "activity", label: "Activity", group: "yours" },
  { id: "overview", label: "Overview", group: "made" },
  { id: "backlog", label: "Backlog", group: "made" },
  { id: "prd", label: "Requirements document", group: "made" },
  { id: "data", label: "Data", group: "made" },
  { id: "screens", label: "Screens", group: "made" },
  { id: "actions", label: "Actions", group: "made" },
  { id: "rules", label: "Rules", group: "made" },
  { id: "diagrams", label: "Diagrams", group: "made" },
  { id: "deployment", label: "Database", group: "made" },
];

/* The builder shows one of two tabs at a time: the app's live preview (first, and shown on opening: the app is what matters), or its configuration panels. */
export type BuilderTab = "configuration" | "preview";
export const BUILDER_TABS: Array<{ id: BuilderTab; label: string }> = [
  { id: "preview", label: "App preview" },
  { id: "configuration", label: "App configuration" },
];

export type ApplyResult = { ok: true; version: number; redeployed: boolean; checks?: import("./api").ChecksAfterChange | null; unchanged?: boolean } | { ok: false; code: string; message: string; errors?: Array<{ code: string; path: string; message: string }> };

type Studio = {
  appId: string;
  view: AppView | null;
  error: string | null;
  tab: BuilderTab;
  setTab(t: BuilderTab): void;
  panel: Panel;
  /** Shows a configuration panel (and the configuration tab). */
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
  const [tab, setTab] = useState<BuilderTab>("preview");
  const [panel, setPanelState] = useState<Panel>(PANELS[0].id);
  const [noticeDraft, setNoticeDraft] = useState<NoticeInput | null>(null);
  const setPanel = useCallback((p: Panel) => { setPanelState(p); setTab("configuration"); }, []);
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
        setTab("preview");
        setLocation({ screen: d.show.screen });
        setHighlight({ version: version.current, screen: d.show.screen, regions: d.show.regions });
      } else if (d.panel) {
        setPanelState(d.panel);
        setTab("configuration");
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
  }, [appId]);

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
  }), [appId, view, error, tab, panel, setPanel, people, person, location, appearance, highlight, building, reload, previewKey, live, noticeDraft]);

  return <StudioContext.Provider value={value}>{children}</StudioContext.Provider>;
}

/* Short, plain descriptions of validation problems for people and the agent. */
export const describeProblem = (d: { code: string; path: string; message: string }) => `${d.message} (${d.code} at ${d.path || "/"})`;
