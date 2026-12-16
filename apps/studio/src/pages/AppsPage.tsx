/* Every app the person may use or change, grouped by where it lives (their
   own, each team's, those shared with them). The home page shows only the
   few they worked on last, with a way here. */
import { useEffect, useState } from "react";
import { Card, Notice, StatusPill } from "@ux-builder/ui";
import { Grid, Page, PageHeader, Stack } from "@ux-builder/ui/patterns";
import { Button } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type CatalogEntry } from "../api";
import { navigate } from "../router";
import { CatalogRoom } from "../rooms/catalog/CatalogRoom";
import { useSession } from "../session";

export function AppsPage() {
  const { me } = useSession();
  const [apps, setApps] = useState<CatalogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const load = () => api.apps().then((r) => setApps(r.apps), (e) => setError(String(e?.message ?? e)));
    load();
    return onChange(() => load());
  }, []);
  return (
    <Page className="studio-apps">
      <CatalogRoom apps={apps ?? []} />
      <Stack gap={6}>
        <PageHeader title="Apps" description={me?.builder ? "Every app you make, your teams make, and others share with you." : "The apps shared with you. Studio builders make apps; ask one to share theirs with you."} />
        {error ? <Notice tone="error" title={error} role="alert" /> : null}
        {apps === null ? null : apps.length === 0 ? (
          <Notice tone="info" title="No apps yet">{me?.builder ? "The apps you make will be here." : "Nobody has shared an app with you yet."}</Notice>
        ) : (
          <Stack gap={6}>
            {groupApps(apps).map((g) => (
              <section key={g.key} aria-labelledby={`apps-${g.key}`}>
                <h2 id={`apps-${g.key}`} className="studio-group-title">{g.title}</h2>
                <AppGrid apps={g.apps} />
              </section>
            ))}
          </Stack>
        )}
      </Stack>
    </Page>
  );
}

/** The apps the person changed or opened most recently, newest first (archived ones left out). */
export function recentApps(apps: CatalogEntry[], n = 3): CatalogEntry[] {
  return apps
    .filter((a) => a.lifecycle?.state !== "archived")
    .slice()
    .sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")))
    .slice(0, n);
}

export function AppGrid({ apps }: { apps: CatalogEntry[] }) {
  return (
    <Grid columns={{ compact: 1, medium: 2, expanded: 3 }} gap={4}>
      {apps.map((a) => <AppCard key={a.id} app={a} />)}
    </Grid>
  );
}

function AppCard({ app: a }: { app: CatalogEntry }) {
  return (
    <Card title={a.name} actions={a.access && !a.access.edit
      ? <Button variant="secondary" onClick={() => navigate(`/run/${encodeURIComponent(a.id)}`)} agent={{ nonAgent: "using an app is the person's own; the App Expert opens apps to change them (catalog/action/open-app)" }}>Use</Button>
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
  return [
    ...(mine.length ? [{ key: "mine", title: teams.size || shared.length ? "Yours" : "Your apps", apps: mine }] : []),
    ...[...teams.entries()].map(([id, t]) => ({ key: `team-${id}`, title: t.title, apps: t.apps })),
    ...(shared.length ? [{ key: "shared", title: "Shared with you", apps: shared }] : []),
  ];
}
