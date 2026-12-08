/* The library from inside an app: keep one of the app's connections or
   channels in the library (for oneself, a team or everyone), or add one from
   the library to the app. Adding copies it: the app's copy then changes on
   its own, and the library's stays as it was. A connection goes with the
   secrets it needs, declared by purpose; their values never leave the app. */
import { useEffect, useState } from "react";
import { Dialog, Notice } from "@ux-builder/ui";
import { Cluster, Stack } from "@ux-builder/ui/patterns";
import { Button, Select, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, type LibraryItem } from "../api";
import { placesFor, useAccount } from "../account";

const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);
type Kind = "connection" | "channel";

/* The operations that copy a connection (with its secrets' declarations) or a channel into an app. */
export function libraryOps(item: LibraryItem): Array<{ op: string; args: unknown }> {
  const c = item.content ?? {};
  if (item.kind === "connection") return [
    ...(c.secrets ?? []).map((s: any) => ({ op: "putSecret", args: { id: s.id, title: s.title ?? s.id, ...(s.description ? { description: s.description } : {}) } })),
    { op: "putConnection", args: c.connection },
  ];
  if (item.kind === "channel") return [{ op: "putChannel", args: c.channel }];
  return [];
}

/* What the library keeps of one of an app's connections: the connection and the secrets it signs in with (declared, never their values). */
export function connectionContent(connect: any, connection: any) {
  const uses = [connection?.auth?.secret, connection?.baseUrl?.secret].filter(Boolean);
  const secrets = (connect?.secrets ?? []).filter((s: any) => uses.includes(s.id)).map((s: any) => ({ id: s.id, title: s.title ?? s.id, ...(s.description ? { description: s.description } : {}) }));
  return { connection, secrets };
}

/* "Save to library" for one connection or channel of the app. */
export function KeepInLibrary({ kind, name, content, app }: { kind: Kind; name: string; content: unknown; app: { id: string; name: string } }) {
  const account = useAccount();
  const places = placesFor(account);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(name);
  const [where, setWhere] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setLabel(name); setWhere(places[0]?.value ?? ""); setProblem(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!places.length) return null;
  const save = async () => {
    const place = places.find((p) => p.value === where);
    if (!place) return setProblem("Choose who can use it");
    setBusy(true);
    try {
      const r = await api.keepInLibrary({ kind, name: label.trim() || name, scope: place.scope, content, madeIn: { app: app.id, name: app.name } });
      setDone(r.existing ? `The library already has this as ${r.name} (version ${r.version})` : `Kept in the library as ${r.name}, for ${r.kept}`);
      setOpen(false);
    } catch (e) { setProblem(message(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <Button variant="text" size="sm" onClick={() => { setDone(null); setOpen(true); }} agent={{ nonAgent: "keeping something in the library is the person's own decision: sharing is theirs" }}>Save to library</Button>
      {done ? <span className="studio-meta" role="status">{done}</span> : null}
      <Dialog open={open} onClose={() => setOpen(false)} title={`Save ${name} to the library`}
        description={kind === "connection" ? "Other apps can then add it. The secrets it needs go with it by name and purpose; each app sets their values itself, and the library never keeps them." : "Other apps can then add it, with its message templates."}
        data-non-agent="keeping something in the library is the person's own decision"
        actions={<Cluster gap={2}><Button variant="secondary" onClick={() => setOpen(false)} agent={{ nonAgent: "closes the dialog" }}>Cancel</Button><Button busy={busy} onClick={save} agent={{ nonAgent: "keeps it in the library" }}>Save to library</Button></Cluster>}>
        <Stack gap={4}>
          <TextField label="Name" value={label} onChange={(e: any) => setLabel(e.target.value)} agent={{ nonAgent: "part of keeping something in the library" }} />
          <Select label="Who can use it" value={where} options={places.map((p) => ({ value: p.value, label: p.label }))} onChange={(e: any) => setWhere(e.target.value)} agent={{ nonAgent: "part of keeping something in the library" }} />
          {problem ? <Notice tone="error" title={problem} /> : null}
        </Stack>
      </Dialog>
    </>
  );
}

/* "Add from the library": the library's connections or channels this person may use, copied into the app. */
export function AddFromLibrary({ kind, appId, have }: { kind: Kind; appId: string; have: string[] }) {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [picked, setPicked] = useState("");
  const [note, setNote] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.library(kind).then((r) => setItems(r.items), () => {}); }, [kind]);
  if (!items.length) return null;
  const idOf = (i: LibraryItem) => (kind === "connection" ? i.content?.connection?.id : i.content?.channel?.id);
  const add = async () => {
    const item = items.find((i) => i.id === picked);
    if (!item) return;
    setBusy(true);
    try {
      await api.apply(appId, libraryOps(item), `Added ${item.name} from the library (version ${item.latestVersion})`);
      setNote({ tone: "success", text: `${item.name} is in the app${kind === "connection" && item.connection?.secrets.length ? `; set ${item.connection.secrets.map((s) => s.title).join(", ")} in the Services section` : ""}` });
      setPicked("");
    } catch (e) { setNote({ tone: "error", text: message(e) }); } finally { setBusy(false); }
  };
  return (
    <Stack gap={2}>
      <Cluster gap={2} align="end">
        <Select label={kind === "connection" ? "Add a connection from the library" : "Add a channel from the library"} value={picked}
          options={[{ value: "", label: "Choose one" }, ...items.map((i) => ({ value: i.id, label: `${i.name} (${i.kept}, version ${i.latestVersion})${have.includes(idOf(i)) ? ": replaces the app's own" : ""}` }))]}
          onChange={(e: any) => setPicked(e.target.value)} agent={{ nonAgent: "adding from the library is the person's own decision" }} />
        <Button variant="secondary" busy={busy} disabled={!picked} onClick={add} agent={{ nonAgent: "adds the library item to the app" }}>Add</Button>
      </Cluster>
      {note ? <Notice tone={note.tone} title={note.text} /> : null}
    </Stack>
  );
}
