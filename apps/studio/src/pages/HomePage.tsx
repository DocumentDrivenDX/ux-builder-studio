/* The home page. For a builder it opens on the App Expert: a greeting that
   says what needs them, the conversation itself in the middle of the page
   (agent/presentation.tsx), the apps that want something, examples to start
   from, and their apps. The form for those who would rather set an app up
   themselves stays one click away. Once the conversation is about one app, the
   studio opens that app and the conversation moves beside it. The App Expert
   uses the same catalog room to create and open apps. */
import { useEffect, useState } from "react";
import { Card, Notice, StatusPill } from "@ux-builder/ui";
import { Grid, Page, PageHeader, Stack } from "@ux-builder/ui/patterns";
import { Button, ChoicePicker, Select, TextArea, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type AppKind, type CatalogEntry, type CatalogInfo, type CatalogTree, type LibraryItem } from "../api";
import { buildTeams, useAccount } from "../account";
import { navigate } from "../router";
import { examplesFor, exampleMeta, START_STEPS, type Example } from "../start";
import { askAppExpert, startWithAppExpert } from "../studio";
import { AgentSlot, useAgentPlace, usePresentation } from "../agent/presentation";
import { greeting, needsYou, summaryLine, type NeedsYou } from "../home";
import type { AppStatus } from "../status-strip";
import { CatalogRoom } from "../rooms/catalog/CatalogRoom";
import { useSession } from "../session";

const KINDS: Array<{ value: AppKind; label: string; about: string }> = [
  { value: "reporting", label: "Reporting on our data", about: "Dashboards, charts and lists over tables in the data catalog. Read only; everyone sees what the catalog lets them see." },
  { value: "data-management", label: "Managing our data", about: "Look up, add and correct rows in catalog tables. Only the people the catalog lets change a table can change it." },
  { value: "own-data", label: "Its own data", about: "The App Expert designs the app's own records, with sample data to try it out." },
];

export function HomePage() {
  const { me, catalog: canReadCatalog } = useSession();
  const query = new URLSearchParams(window.location.search);
  const [apps, setApps] = useState<CatalogEntry[] | null>(null);
  // What the app is for, and (for apps on the organisation's data) which tables.
  const [catalog, setCatalog] = useState<CatalogInfo | null>(null);
  const [tree, setTree] = useState<CatalogTree | null>(null);
  const [kind, setKind] = useState<AppKind>(() => (["reporting", "data-management", "own-data"].includes(query.get("kind") ?? "") ? (query.get("kind") as AppKind) : "own-data"));
  const [picked, setPicked] = useState<Record<string, "read" | "change">>(() => Object.fromEntries((query.get("tables") ?? "").split(",").filter(Boolean).map((t) => [t, query.get("kind") === "data-management" ? "change" : "read"])));
  const [name, setName] = useState("");
  const [useCase, setUseCase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // How it should look, decided before anything is built.
  const [lookFrom, setLookFrom] = useState<"website" | "logo" | "kit" | "theme">("website");
  const [website, setWebsite] = useState("");
  const [kits, setKits] = useState<LibraryItem[]>([]);
  const [kit, setKit] = useState("");
  const [themes, setThemes] = useState<Array<{ value: string; label: string }>>([]);
  const [theme, setTheme] = useState("plain");
  // Where the app lives: the builder's own space, or a team they build in.
  const account = useAccount();
  const teams = buildTeams(account);
  const [space, setSpace] = useState("");

  // For each app the person may change, where it stands (its status strip), for "needs you".
  const [statuses, setStatuses] = useState<Record<string, AppStatus> | null>(null);
  useEffect(() => {
    const load = () => api.apps().then((r) => {
      setApps(r.apps);
      const mine = r.apps.filter((a) => a.access?.edit && a.lifecycle?.state !== "archived");
      Promise.all(mine.map((a) => api.status(a.id).then((st) => [a.id, st] as const, () => null)))
        .then((all) => setStatuses(Object.fromEntries(all.filter((x): x is readonly [string, AppStatus] => !!x))));
    }, (e) => setError(String(e?.message ?? e)));
    load();
    api.library("brand-kit").then((r) => { setKits(r.items); setKit((k) => k || r.items[0]?.id || ""); }).catch(() => {});
    api.themes().then((r) => setThemes(r.themes.map((t) => ({ value: t.name, label: t.title })))).catch(() => {});
    api.catalog().then((c) => { setCatalog(c); if (c.available && canReadCatalog) api.catalogTree().then((r) => setTree(r.tree)).catch(() => setTree([])); }).catch(() => {});
    if (query.get("kind")) window.history.replaceState(null, "", "/");
    return onChange(() => load());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onData = kind === "reporting" || kind === "data-management";
  const tables = (tree ?? []).flatMap((c) => c.schemas.flatMap((s) => s.tables.map((t) => ({ ...t, schema: s.name }))));
  const toggle = (fullName: string, on: boolean, change: boolean) => setPicked((p) => {
    const next = { ...p };
    if (on) next[fullName] = kind === "data-management" && change ? "change" : "read";
    else delete next[fullName];
    return next;
  });

  const create = async () => {
    if (!name.trim()) return setError("Give the app a name");
    if (lookFrom === "kit" && !kit) return setError("Choose a brand kit, or another way to set the look");
    const sources = Object.entries(picked).map(([asset, access]) => ({ asset, access: kind === "data-management" ? access : ("read" as const) }));
    if (onData && !sources.length) return setError("Choose at least one table from the data catalog");
    if (kind === "data-management" && !sources.some((s) => s.access === "change")) return setError("A data management app changes at least one table: choose one you may change, with Change it on");
    setBusy(true);
    setError(null);
    try {
      const chosenKit = kits.find((k) => k.id === kit);
      const v = await api.createApp({
        name: name.trim(), useCase: useCase.trim(), kind,
        ...(onData ? { sources } : {}),
        ...(lookFrom === "kit" && chosenKit ? { brandKit: chosenKit.id, brandKitVersion: chosenKit.latestVersion, ...(chosenKit.brandKit ? { designSystem: chosenKit.brandKit.designSystem } : {}) } : {}),
        ...(space ? { team: space } : {}),
        ...(lookFrom === "theme" ? { theme } : {}),
      });
      const at = `/apps/${encodeURIComponent(v.definition.id)}`;
      // The brand step opens first, already reading the website.
      if (lookFrom === "website" && website.trim()) navigate(`${at}?panel=brand&brand=${encodeURIComponent(website.trim())}`);
      else if (lookFrom === "logo" || lookFrom === "website") navigate(`${at}?panel=brand`);
      else navigate(at);
    } catch (e: any) {
      setError(e?.body?.message ?? String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  // The App Expert is the start: an example fills in its message box; the form stays one click away.
  const [setUp, setSetUp] = useState(() => !!query.get("kind"));
  const examples = examplesFor(!!(catalog?.available && canReadCatalog));
  const useExample = (e: Example) => {
    setError(null);
    askAppExpert(e.prompt);
  };
  const place = useAgentPlace();
  const presentation = usePresentation();
  const items = statuses ? needsYou((apps ?? []).filter((a) => statuses[a.id]).map((a) => ({ id: a.id, name: a.name, status: statuses[a.id], share: !!a.access?.share }))) : [];
  const editable = (apps ?? []).filter((a) => a.access?.edit && a.lifecycle?.state !== "archived").length;

  return (
    <Page className="studio-home">
      <CatalogRoom apps={apps ?? []} />
      <Stack gap={6}>
        {me?.builder ? (
        <section className="studio-start" aria-labelledby="studio-start-title">
          {/* With no sign-in the person is the stand-in "Studio owner", which is no one's name: greet without one. */}
          <h1 id="studio-start-title" className="studio-start__title">{greeting(me.id === "owner" ? null : me.name, new Date().getHours())}</h1>
          <p className="studio-start__lead">{apps === null || statuses === null ? "\u00a0" : summaryLine(items, editable)}</p>
          <AgentSlot active={place === "hero"} className="studio-start__agent" />
          {place === "hero" ? null : (
            <Notice tone="info" title="The App Expert is beside the page">
              Describe an app to it there, or <Button variant="text" onClick={() => presentation?.setHome("middle")} agent={{ nonAgent: "where the App Expert sits is the person's own choice" }}>bring it to the middle</Button>.
            </Notice>
          )}
          {items.length ? <NeedsYouList items={items} /> : null}
          <h2 className="studio-start__sub">Start from an example</h2>
          <div className="studio-start__examples">
            {examples.map((e) => (
              <button key={e.id} type="button" className="studio-start__example" onClick={() => useExample(e)}
                data-non-agent="an example only fills in the person's message to the App Expert">
                <strong>{e.title}</strong>
                <span className="studio-meta">{exampleMeta(e)}</span>
              </button>
            ))}
          </div>
          <ol className="studio-start__steps" aria-label="What happens next">
            {START_STEPS.map((s, i) => (
              <li key={s.title} className="studio-start__step" aria-current={i === 0 ? "step" : undefined}>
                <strong>{i + 1} {s.title}</strong>
                <span className="studio-meta">{s.about}</span>
              </li>
            ))}
          </ol>
          {error && !setUp ? <Notice tone="error" title={error} role="alert" /> : null}
          <div>
            <Button variant="text" aria-expanded={setUp} onClick={() => { setSetUp((o) => !o); setError(null); }}
              agent={{ nonAgent: "the form is the person's alternative to describing the app; the App Expert creates apps with the catalog room's create-app action" }}>
              {setUp ? "Hide the form" : "Or set it up yourself, with a form"}
            </Button>
          </div>
        </section>
        ) : (
          <PageHeader title="Your apps" description="The apps shared with you. Studio builders make apps; ask one to share theirs with you." />
        )}
        {me?.builder && setUp ? (
        <Card title="New app">
          <Stack gap={4}>
            <TextField label="App name" value={name} onChange={(e: any) => setName(e.target.value)} placeholder="Time tracker" agent={{ id: "new-app.name", description: "The new app's name" }} />
            <TextArea label="What should it do?" hint="Who uses it, and what they need to get done" value={useCase} onChange={(e: any) => setUseCase(e.target.value)} rows={3} agent={{ id: "new-app.use-case", description: "The new app's use case, in the person's words" }} />
            {catalog?.available && canReadCatalog ? (
              <div className="studio-new-look">
                <ChoicePicker label="What kind of app?" value={kind} onChange={(v: string) => setKind(v as AppKind)}
                  options={KINDS.map((k) => ({ value: k.value, label: k.label }))}
                  agent={{ id: "new-app.kind", description: "What the new app is for: reporting on catalog data (read only), managing catalog data (read and change), or its own data model" }} />
                <p className="studio-meta">{KINDS.find((k) => k.value === kind)?.about}</p>
                {onData ? (
                  <fieldset className="studio-pick">
                    <legend className="studio-pick__legend">Which tables? <span className="studio-meta">From {catalog.label}, as you may use them</span></legend>
                    {tree === null ? <p className="studio-meta">Reading the catalog…</p> : !tables.length ? <p className="studio-meta">There are no tables you may read.</p> : tables.map((t) => {
                      const on = t.fullName in picked;
                      return (
                        <div key={t.fullName} className="studio-pick__table" data-checked={on ? "true" : undefined}>
                          <label className="studio-pick__check">
                            <input type="checkbox" checked={on} onChange={(e) => toggle(t.fullName, e.target.checked, t.access.change)} data-non-agent="the App Expert chooses tables with the catalog room's create-app action" />
                            <span className="studio-pick__name">{t.schema}.{t.name}</span>
                          </label>
                          <StatusPill state={t.access.change ? "live" : "neutral"}>{t.access.change ? "You may change it" : "Read only"}</StatusPill>
                          {t.comment ? <span className="studio-pick__about studio-meta">{t.comment}</span> : null}
                          {kind === "data-management" && on && t.access.change ? (
                            <span className="studio-pick__access">
                              <label><input type="checkbox" checked={picked[t.fullName] === "change"} onChange={(e) => setPicked((p) => ({ ...p, [t.fullName]: e.target.checked ? "change" : "read" }))} data-non-agent="the App Expert sets each table's access with the catalog room's create-app action" /> Change it in this app</label>
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </fieldset>
                ) : null}
              </div>
            ) : null}
            <div className="studio-new-look">
              <ChoicePicker label="How should it look?" value={lookFrom} onChange={(v: string) => setLookFrom(v as typeof lookFrom)}
                options={[{ value: "website", label: "Our website's brand" }, { value: "logo", label: "Our logo" }, { value: "kit", label: "A brand kit" }, { value: "theme", label: "A built-in theme" }]}
                agent={{ id: "new-app.look-from", description: "Where the new app's look comes from: the organisation's website, its logo, a brand kit in the library, or a built-in theme" }} />
              {lookFrom === "website" ? (
                <TextField label="Website" hint="The studio reads its colours, fonts and style, then shows three options to choose from" placeholder="www.example.com" value={website} onChange={(e: any) => setWebsite(e.target.value)}
                  agent={{ id: "new-app.website", description: "The organisation's website, whose brand the new app takes" }} />
              ) : lookFrom === "logo" ? (
                <p className="studio-meta">The app opens on its Brand and style section, where you add the logo file.</p>
              ) : lookFrom === "kit" ? (
                kits.length ? (
                  <Select label="Brand kit" value={kit} options={kits.map((k) => ({ value: k.id, label: `${k.name} (${k.kept}, version ${k.latestVersion})` }))} onChange={(e: any) => setKit(e.target.value)}
                    agent={{ id: "new-app.kit", description: "The brand kit from the library the new app wears" }} />
                ) : <p className="studio-meta">Your library has no brand kits yet. Save an app's brand to the library from its Brand and style section to use it here.</p>
              ) : (
                <Select label="Theme" value={theme} options={themes.length ? themes : [{ value: "plain", label: "Plain" }]} onChange={(e: any) => setTheme(e.target.value)}
                  agent={{ id: "new-app.theme", description: "The built-in theme the new app starts with" }} />
              )}
            </div>
            {teams.length ? (
              <Select label="Where it lives" hint="A team's builders can change its apps and everyone in the team can use them"
                value={space} options={[{ value: "", label: "Just me (personal)" }, ...teams.map((t) => ({ value: t.id, label: `Team: ${t.name}` }))]}
                onChange={(e: any) => setSpace(e.target.value)}
                agent={{ id: "new-app.space", description: "Where the new app lives: the builder's own space, or one of the teams they build in" }} />
            ) : null}
            {error ? <Notice tone="error" title={error} role="alert" /> : null}
            <div>
              <Button busy={busy} onClick={create} agent={{ id: "new-app.create", description: "Create the new app from the name, use case and look, and open it (on its Brand and style section when the look comes from a website or logo)" }}>Create app</Button>
            </div>
          </Stack>
        </Card>
        ) : null}
        {apps === null ? null : apps.length === 0 ? (
          <Notice tone="info" title="No apps yet">{me?.builder ? "The apps you make will be here." : "Nobody has shared an app with you yet."}</Notice>
        ) : (
          <Stack gap={6}>
            {groupApps(apps).map((g) => (
              <section key={g.key} aria-labelledby={`apps-${g.key}`}>
                <h2 id={`apps-${g.key}`} className="studio-group-title">{g.title}</h2>
                <Grid columns={{ compact: 1, medium: 2, expanded: 3 }} gap={4}>
                  {g.apps.map((a) => (
                    <Card key={a.id} title={a.name} actions={a.access && !a.access.edit
                      ? <Button variant="secondary" onClick={() => navigate(`/run/${encodeURIComponent(a.id)}`)} agent={{ nonAgent: "using an app is the person's own; the App Expert opens apps to change them" }}>Use</Button>
                      : <Button variant="secondary" onClick={() => navigate(`/apps/${encodeURIComponent(a.id)}`)} agent={{ nonAgent: "opening an app is the catalog room's open-app action" }}>Open</Button>}>
                      <Stack gap={2}>
                        <p>{a.description || a.useCase || "No description yet."}</p>
                        <p className="studio-meta">
                          v{a.version} · revision {a.revision}
                          {a.variantOf ? <> · variant of {a.variantOf.id}</> : null}
                          {a.brandKit ? <> · a library brand kit{a.brandKitVersion ? ` (version ${a.brandKitVersion})` : ""}</> : a.theme ? <> · {a.theme}</> : null}
                        </p>
                        {a.access && !a.access.mine && a.access.owner ? <p className="studio-meta">Shared with you by {a.access.owner}{a.access.edit ? ", to change" : ", to use"}</p> : null}
                        {/* Building is not using (usage.ts): an unpublished app's own builders previewing it are not counted. */}
                        <p className="studio-meta">{a.peopleThisMonth ? `${a.peopleThisMonth} ${a.peopleThisMonth === 1 ? "person" : "people"} this month` : a.published === false ? "Not published yet: previews by the people building it don't count as use" : "Nobody has used it this month"}</p>
                        {a.lifecycle?.state === "archived" ? <StatusPill state="closed">Archived: only you and its editors see it</StatusPill>
                          : a.lifecycle?.state === "archiving" ? <StatusPill state="limited">{`To be archived ${new Date(a.lifecycle.archiveAt!).toLocaleDateString()}`}</StatusPill> : null}
                        {a.variantOf ? <StatusPill state="evaluation">Variant</StatusPill> : null}
                      </Stack>
                    </Card>
                  ))}
                </Grid>
              </section>
            ))}
          </Stack>
        )}
      </Stack>
    </Page>
  );
}

/* Apps grouped by where they live: the person's own, each team's, then the
   ones others shared with them. With no teams it is one group. */
function groupApps(apps: CatalogEntry[]) {
  const mine: CatalogEntry[] = [];
  const shared: CatalogEntry[] = [];
  const teams = new Map<string, { title: string; apps: CatalogEntry[] }>();
  for (const a of apps) {
    const team = a.access?.team;
    if (team) {
      if (!teams.has(team.id)) teams.set(team.id, { title: `Team: ${team.name}`, apps: [] });
      teams.get(team.id)!.apps.push(a);
    } else if (!a.access || a.access.mine || !a.access.owner) mine.push(a);
    else shared.push(a);
  }
  const groups = [
    ...(mine.length ? [{ key: "mine", title: teams.size || shared.length ? "Yours" : "Your apps", apps: mine }] : []),
    ...[...teams.entries()].map(([id, t]) => ({ key: `team-${id}`, title: t.title, apps: t.apps })),
    ...(shared.length ? [{ key: "shared", title: "Shared with you", apps: shared }] : []),
  ];
  return groups;
}

/* The apps that want something from the person: what, and two ways on (ask
   the App Expert about it, or go straight to the place in the app). */
function NeedsYouList({ items }: { items: NeedsYou[] }) {
  return (
    <section className="studio-needs" aria-labelledby="studio-needs-title">
      <h2 id="studio-needs-title" className="studio-start__sub">Needs you</h2>
      <ul className="studio-needs__list">
        {items.map((i) => (
          <li key={i.appId} className="studio-needs__item" data-tone={i.tone}>
            <span className="studio-needs__what">
              <strong>{i.name}</strong>
              <span className="studio-meta">{i.says}</span>
            </span>
            <span className="studio-needs__go">
              <Button variant="text" onClick={() => startWithAppExpert(i.ask)}
                agent={{ nonAgent: "asking the App Expert is the person's own; it starts a conversation about this app" }}>Ask the App Expert</Button>
              <Button variant="secondary" onClick={() => navigate(`/apps/${encodeURIComponent(i.appId)}?panel=${i.go}`)}
                agent={{ nonAgent: "opening an app is the catalog room's open-app action" }}>{i.button}</Button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
