/* The app on its own, as its people use it: full page, no builder.

   A published app runs the release on the person's channel, on its live data,
   signed in as them. Someone who may change it can also try one role. An app
   that has not been published yet runs its draft on sample data, as one of its
   sample people (as the builder's preview does). */
import { useEffect, useMemo, useState } from "react";
import { Notice } from "@ux-builder/ui";
import { Page } from "@ux-builder/ui/patterns";
import { AppBoundary, AppView, useAddress } from "@ux-builder/app-runtime";
import type { Identity } from "@ux-builder/app-runtime/contract";
import { Select } from "../agent/generated/bound/ux-builder-ui";
import { api, CHANNEL_LABEL, httpClient, onChange, type AppView as View, type LiveView } from "../api";
import { navigate, useParams } from "../router";
import { useKitTokens } from "../brand/brand";
import { previewPeople } from "../studio";
import { NoticeBar } from "../panels/NoticesPanel";
import { Inbox } from "../components/Inbox";
import { Accounts } from "../components/Accounts";
import { useSession } from "../session";

const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);

/* The way back to the builder, for someone who may change the app. */
function ToStudio({ appId }: { appId: string }) {
  const href = `/apps/${encodeURIComponent(appId)}`;
  return <a className="studio-link run__studio" href={href} onClick={(e) => { e.preventDefault(); navigate(href); }} data-non-agent="leaves the running app for the builder">Back to the studio</a>;
}

export function RunPage() {
  const { appId } = useParams();
  const [mode, setMode] = useState<"live" | "draft" | null>(null);
  const [notice, setNotice] = useState<{ title: string; body: string } | null>(null);
  useEffect(() => {
    setMode(null);
    setNotice(null);
    const open = () => api.live(appId).then((r) => {
      if (r.available) { setNotice(null); setMode("live"); }
      else if (r.reason === "NOT_PUBLISHED") setMode("draft");
      else setNotice({ title: "Not released to you yet", body: "This app is published, but its current release is for a smaller group. Ask its owner when it reaches you." });
    }, (e) => setNotice({ title: "Could not open this app", body: message(e) }));
    void open();
    return onChange((e) => { if (e.appId === appId && e.kind === "release") void open(); });
  }, [appId]);
  if (notice) return <Page><Notice tone={notice.title.startsWith("Could not") ? "error" : "info"} title={notice.title}>{notice.body}</Notice></Page>;
  if (mode === "live") return <LiveRun appId={appId} />;
  if (mode === "draft") return <DraftRun appId={appId} />;
  return <Page><p className="studio-meta">Opening…</p></Page>;
}

function LiveRun({ appId }: { appId: string }) {
  const [as, setAs] = useState("me");
  const { location, onLocationChange, home } = useAddress();
  const [view, setView] = useState<LiveView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () => api.live(appId, as === "me" ? undefined : as).then((v) => { if (v.available) { setView(v); setError(null); } else setError("This app is no longer released to you"); }, (e) => setError(message(e)));
    load();
    return onChange((e) => { if (e.appId === appId && e.kind === "release") load(); });
  }, [appId, as]);
  const client = useMemo(() => (view ? httpClient(appId, view.identity, { live: true }) : null), [appId, view?.identity.id, view?.release.release, view?.identity.key, view?.identity.roles.join(",")]);
  const kitTokens = useKitTokens(view?.definition.extensions?.["umf.ux"]?.look);
  if (error) return <Page><Notice tone="error" title="Could not open this app">{error}</Notice></Page>;
  if (!view || !client) return <Page><p className="studio-meta">Opening…</p></Page>;
  if (!view.identity.roles.length) return <Page><Notice tone="info" title="You have no role in this app">Ask its owner to give you a role, or one of your groups.</Notice></Page>;
  const options = [{ value: "me", label: "You, with your own roles" }, ...view.tries.map((t) => ({ value: t.id, label: t.name }))];
  return (
    <div className="run">
      <div className="run__bar">
        {view.tries.length ? (
          <Select label="Using it as" value={as} options={options} onChange={(e: any) => { home(); setAs(e.target.value); }} agent={{ id: "run.as", description: "Use the released app as yourself, or try one of its roles (on its live data)" }} />
        ) : null}
        <p className="studio-meta">{`Release ${view.release.release} · ${CHANNEL_LABEL[view.channel]}${view.lifecycle?.state === "archived" ? " · Archived: read only" : ""}${view.identity.note ? ` · ${view.identity.note}` : ""}`}</p>
        {view.tries.length ? <ToStudio appId={appId} /> : null}
      </div>
      <NoticeBar appId={appId} />
      <Inbox appId={appId} live />
      <Accounts appId={appId} />
      <AppBoundary key={`live:${view.release.release}:${view.identity.id}`} what="The app"><AppView definition={view.definition} client={client} tokens={kitTokens} location={location} onLocationChange={onLocationChange} adapt="container" data-non-agent="the app is operated by its own people here; the studio's agent works in the builder" /></AppBoundary>
    </div>
  );
}

function DraftRun({ appId }: { appId: string }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [personId, setPersonId] = useState<string | null>(null);
  const { location, onLocationChange, home } = useAddress();
  useEffect(() => {
    const load = () => api.app(appId).then(setView, (e) => setError(message(e)));
    load();
    return onChange((e) => { if (e.appId === appId && e.kind === "definition") load(); });
  }, [appId]);
  const { me } = useSession();
  const live = !!(view?.definition.extensions?.["umf.app"]?.sources ?? []).length;
  const people: Identity[] = useMemo(() => previewPeople(view, me), [view, me]);
  const person = people.find((p) => p.id === personId) ?? people[0];
  const client = useMemo(() => (person ? httpClient(appId, person) : null), [appId, person]);
  const kitTokens = useKitTokens(view?.definition.extensions?.["umf.ux"]?.look);
  if (error) return <Page><Notice tone="error" title="Could not open this app">{error}</Notice></Page>;
  if (view && (!client || (live && !person?.roles.length))) return <Page><Notice tone="info" title={live ? "You have no role in this app" : "This app has no people to sign in as yet"}>{live ? "Ask its owner to give one of your groups a role." : "The App Expert adds sample people as it builds the app."}</Notice></Page>;
  if (!view || !client) return <Page><p className="studio-meta">Opening…</p></Page>;
  return (
    <div className="run">
      <div className="run__bar">
        <Select label={live ? "Using it as" : "Signed in as (sample person)"} value={person?.id} options={people.map((p) => ({ value: p.id, label: `${p.name} (${p.roles.join(", ")})` }))} onChange={(e: any) => { home(); setPersonId(e.target.value); }} agent={{ id: "run.person", description: "Which sample person the app is signed in as" }} />
        {!live ? <p className="studio-meta">Not published yet: sample data</p> : null}
        <ToStudio appId={appId} />
      </div>
      <NoticeBar appId={appId} />
      {!live && person ? <Inbox appId={appId} live={false} as={person.id} /> : null}
      <AppBoundary key={`${view.version}:${person?.id}`} what="The app"><AppView definition={view.definition} client={client} tokens={kitTokens} location={location} onLocationChange={onLocationChange} adapt="container" data-non-agent="the app is operated by its own people here; the studio's agent works in the builder" /></AppBoundary>
    </div>
  );
}
