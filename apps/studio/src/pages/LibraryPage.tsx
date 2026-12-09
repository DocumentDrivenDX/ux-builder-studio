/* The library: things kept once and used in many apps (server/library.ts).
   Brand kits, connections to other services, and message channels. Each is
   kept for a person, a team or the organisation, and has versions. An app
   wears a brand kit at a version (it is offered later ones); a connection or
   channel is copied into an app, which then changes on its own. An app's own
   brand is never here until someone saves it here. */
import { useEffect, useMemo, useState } from "react";
import { Card, Dialog, Notice, Skeleton, StatusPill } from "@ux-builder/ui";
import { Cluster, ConfirmDialog, Grid, Page, PageHeader, Stack } from "@ux-builder/ui/patterns";
import { Button, ChoicePicker, Select, TextArea, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type AssetKind, type CatalogEntry, type LibraryItem } from "../api";
import { placesFor, useAccount } from "../account";
import { SourcesDialog } from "../panels/BrandPanel";
import { libraryOps } from "../components/Library";
import { navigate } from "../router";

const KIND_LABEL: Record<AssetKind, string> = { "brand-kit": "Brand kit", connection: "Connection", channel: "Message channel" };
const KINDS = [{ value: "", label: "Everything" }, { value: "brand-kit", label: "Brand kits" }, { value: "connection", label: "Connections" }, { value: "channel", label: "Message channels" }];
const scopeValue = (i: LibraryItem) => (i.scope.kind === "team" ? `team:${i.scope.team}` : i.scope.kind);
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);

/** What people keep to use in more than one app: brand kits, connections to other services and message channels, each kept for a person, a team or everyone. */
export function LibraryPage() {
  const account = useAccount();
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState("");
  const [kept, setKept] = useState("");
  const [sources, setSources] = useState<{ id: string; version: number | null } | null>(null);
  const [editing, setEditing] = useState<LibraryItem | null>(null);
  const [removing, setRemoving] = useState<LibraryItem | null>(null);
  const [adding, setAdding] = useState<LibraryItem | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const load = () => api.library().then((r) => { setItems(r.items); setError(null); }, (e) => setError(message(e)));
  useEffect(() => { load(); return onChange(() => load()); }, []);

  const keptFor = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items ?? []) seen.set(scopeValue(i), i.kept);
    return [...seen.entries()].map(([value, label]) => ({ value, label }));
  }, [items]);
  const shown = (items ?? []).filter((i) => (!kind || i.kind === kind) && (!kept || scopeValue(i) === kept));
  const solo = !!account?.organisation.solo;

  return (
    <Page>
      <Stack gap={5}>
        <PageHeader title="Library" description={solo
          ? "What you keep to use in more than one app: brand kits, connections to other services and message channels. An app's own brand stays with the app until you save it here."
          : "What people here keep to use in more than one app: brand kits, connections to other services and message channels. Each is kept for one person, a team, or everyone; you see what is kept for you, your teams and the organisation. An app's own brand stays with the app until someone saves it here."} />
        {error ? <Notice tone="error" title={error} role="alert" /> : null}
        {done ? <Notice tone="success" title={done} /> : null}
        <Cluster gap={3} align="end">
          <ChoicePicker label="Show" value={kind} onChange={(v: string) => setKind(v)} options={KINDS} agent={{ id: "library.show-kind", description: "Which kind of library item the Library page lists" }} />
          {keptFor.length > 1 ? (
            <Select label="Kept for" value={kept} options={[{ value: "", label: "Anyone I can see" }, ...keptFor]} onChange={(e: any) => setKept(e.target.value)} agent={{ id: "library.kept-for", description: "List only what is kept for one person, team or everyone" }} />
          ) : null}
        </Cluster>
        {items === null ? <Skeleton lines={6} /> : !shown.length ? (
          <Notice tone="info" title={items.length ? "Nothing kept here matches" : "The library is empty"}>
            {items.length ? "Change what is shown above." : "Keep an app's brand here from its Brand and style section, a connection from its Services section, or a message channel from its Schedules section."}
          </Notice>
        ) : (
          <Grid columns={{ compact: 1, medium: 2, expanded: 3 }} gap={4}>
            {shown.map((i) => <ItemCard key={i.id} item={i} onSources={() => setSources({ id: i.id, version: null })} onEdit={() => setEditing(i)} onRemove={() => setRemoving(i)} onAdd={() => { setDone(null); setAdding(i); }} />)}
          </Grid>
        )}
      </Stack>
      <SourcesDialog target={sources} onClose={() => setSources(null)} />
      <EditDialog item={editing} places={placesFor(account)} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      <AddToAppDialog item={adding} onClose={() => setAdding(null)} onAdded={(app) => { setAdding(null); setDone(`${adding?.name} is in ${app.name} now. Its copy there changes on its own; the library's stays as it is.`); }} />
      <ConfirmDialog
        open={!!removing}
        title={`Remove ${removing?.name ?? ""} from the library?`}
        objectName={removing?.name ?? ""}
        consequence={removing?.kind === "brand-kit" ? "It is removed with every version. A kit an app wears can't be removed: stop using it there first." : "It is removed with every version. Apps it was added to keep their own copy."}
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={async () => { const r = removing; setRemoving(null); if (!r) return; try { await api.removeLibraryItem(r.id); load(); } catch (e) { setError(message(e)); } }}
        data-non-agent="removing from the library is the person's own decision"
      />
    </Page>
  );
}

function ItemCard({ item: i, onSources, onEdit, onRemove, onAdd }: { item: LibraryItem; onSources(): void; onEdit(): void; onRemove(): void; onAdd(): void }) {
  const kit = i.brandKit;
  const wornBy = kit ? [...new Map(kit.usedBy.map((u) => [u.id, u])).values()] : [];
  return (
    <Card title={i.name} actions={<StatusPill state="neutral">{KIND_LABEL[i.kind]}</StatusPill>}>
      <Stack gap={2}>
        {i.description ? <p>{i.description}</p> : null}
        {kit ? (
          <div className="studio-swatches" aria-label="Its colours">
            {Object.entries(kit.swatches).filter(([, hex]) => hex).map(([k, hex]) => <span key={k} className="studio-swatch__chip" style={{ background: hex }} title={`${k}: ${hex}`} />)}
            <span className="studio-meta">{kit.option.title}, {kit.designSystem} style</span>
          </div>
        ) : null}
        {i.connection ? <p className="studio-meta">{i.connection.baseUrl} · signs in with {i.connection.auth} · {i.connection.operations.length} {i.connection.operations.length === 1 ? "operation" : "operations"}{i.connection.secrets.length ? ` · needs ${i.connection.secrets.map((s) => s.title).join(", ")} (set in each app)` : ""}</p> : null}
        {i.channel ? <p className="studio-meta">{i.channel.kind === "email" ? "Email" : "Chat"} · templates {i.channel.templates.map((t) => t.id).join(", ")}</p> : null}
        <p className="studio-meta">Kept for {i.kept} · version {i.latestVersion}{i.madeIn ? ` · made in ${i.madeIn.name}` : ""}</p>
        {kit ? <p className="studio-meta">{wornBy.length ? `Worn by ${wornBy.map((u) => `${u.name}${u.version ? ` (version ${u.version}${u.release ? `, release ${u.release}` : ""})` : ""}`).join(", ")}` : "No app wears it"}</p> : null}
        {i.versions.length > 1 ? (
          <details>
            <summary className="studio-meta">Versions</summary>
            <ul className="studio-list">
              {[...i.versions].reverse().map((v) => <li key={v.version}>Version {v.version}: {new Date(v.at).toLocaleDateString()} by {v.by}{v.note ? `: ${v.note}` : ""}</li>)}
            </ul>
          </details>
        ) : null}
        <Cluster gap={2}>
          {kit ? <Button variant="secondary" onClick={onSources} agent={{ nonAgent: "shows a library kit's sources, read-only" }}>Sources</Button> : null}
          {kit ? <a className="studio-link" href={api.brandKitDownload(i.id)} download data-non-agent="downloads the kit's design tokens">Download tokens</a> : null}
          {i.kind !== "brand-kit" ? <Button variant="secondary" onClick={onAdd} agent={{ nonAgent: "adding a library item to an app is the person's own decision" }}>Add to an app</Button> : null}
          {i.rights.change ? <Button variant="text" onClick={onEdit} agent={{ nonAgent: "renaming or sharing a library item is the person's own decision" }}>Rename or share</Button> : null}
          {i.rights.change ? <Button variant="text" onClick={onRemove} agent={{ nonAgent: "removing a library item is the person's own decision" }}>Remove</Button> : null}
        </Cluster>
      </Stack>
    </Card>
  );
}

/* Rename it, describe it, or change who it is kept for (sharing it with a team or everyone, or keeping it to oneself). */
function EditDialog({ item, places, onClose, onSaved }: { item: LibraryItem | null; places: ReturnType<typeof placesFor>; onClose(): void; onSaved(): void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [where, setWhere] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (item) { setName(item.name); setDescription(item.description); setWhere(scopeValue(item)); setProblem(null); } }, [item]);
  const options = item && !places.some((p) => p.value === scopeValue(item)) ? [{ value: scopeValue(item), label: item.kept }, ...places] : places;
  const save = async () => {
    if (!item) return;
    setBusy(true);
    try {
      const place = places.find((p) => p.value === where);
      await api.changeLibraryItem(item.id, { name: name.trim(), description: description.trim(), ...(place && where !== scopeValue(item) ? { scope: place.scope } : {}) });
      onSaved();
    } catch (e) { setProblem(message(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!item} onClose={onClose} title={`Rename or share ${item?.name ?? ""}`}
      description="Keeping it for a team shares it with everyone in the team; keeping it for everyone shares it with the whole organisation. Apps that use it keep working either way."
      data-non-agent="renaming or sharing a library item is the person's own decision"
      actions={<Cluster gap={2}><Button variant="secondary" onClick={onClose} agent={{ nonAgent: "closes the dialog" }}>Cancel</Button><Button busy={busy} onClick={save} agent={{ nonAgent: "saves the library item's name and sharing" }}>Save</Button></Cluster>}>
      <Stack gap={4}>
        <TextField label="Name" value={name} onChange={(e: any) => setName(e.target.value)} agent={{ nonAgent: "part of renaming a library item" }} />
        <TextArea label="Description" rows={2} value={description} onChange={(e: any) => setDescription(e.target.value)} agent={{ nonAgent: "part of renaming a library item" }} />
        {options.length > 1 ? <Select label="Who can use it" value={where} options={options.map((p) => ({ value: p.value, label: p.label }))} onChange={(e: any) => setWhere(e.target.value)} agent={{ nonAgent: "part of sharing a library item" }} /> : null}
        {problem ? <Notice tone="error" title={problem} /> : null}
      </Stack>
    </Dialog>
  );
}

/* Copy a connection or channel into an app the person may change. */
function AddToAppDialog({ item, onClose, onAdded }: { item: LibraryItem | null; onClose(): void; onAdded(app: CatalogEntry): void }) {
  const [apps, setApps] = useState<CatalogEntry[]>([]);
  const [app, setApp] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!item) return;
    setProblem(null);
    api.apps().then((r) => { const mine = r.apps.filter((a) => a.access?.edit); setApps(mine); setApp(mine[0]?.id ?? ""); }, (e) => setProblem(message(e)));
  }, [item]);
  const add = async () => {
    const target = apps.find((a) => a.id === app);
    if (!item || !target) return;
    setBusy(true);
    try {
      await api.apply(target.id, libraryOps(item), `Added ${item.name} from the library (version ${item.latestVersion})`);
      onAdded(target);
    } catch (e) { setProblem(message(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!item} onClose={onClose} title={`Add ${item?.name ?? ""} to an app`}
      description={item?.kind === "connection" ? "The app gets its own copy of the connection, and the secrets it needs are declared there: someone who may change the app sets their values in its Services section. The library never keeps a secret's value." : "The app gets its own copy of the channel and its templates, to change as it needs."}
      data-non-agent="adding a library item to an app is the person's own decision"
      actions={<Cluster gap={2}><Button variant="secondary" onClick={onClose} agent={{ nonAgent: "closes the dialog" }}>Cancel</Button><Button busy={busy} disabled={!app} onClick={add} agent={{ nonAgent: "adds the library item to the app" }}>Add</Button>{app ? <Button variant="text" onClick={() => navigate(`/apps/${encodeURIComponent(app)}`)} agent={{ nonAgent: "opens the app" }}>Open the app</Button> : null}</Cluster>}>
      <Stack gap={4}>
        {apps.length ? <Select label="App" value={app} options={apps.map((a) => ({ value: a.id, label: a.name }))} onChange={(e: any) => setApp(e.target.value)} agent={{ nonAgent: "part of adding a library item to an app" }} />
          : <p className="studio-meta">There are no apps you may change.</p>}
        {problem ? <Notice tone="error" title={problem} /> : null}
      </Stack>
    </Dialog>
  );
}
