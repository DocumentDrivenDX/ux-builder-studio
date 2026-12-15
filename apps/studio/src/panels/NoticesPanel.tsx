/* The app's notices: what its people see above the app, for a while, or until
   they dismiss it. Anyone who may change the app posts them here. The App
   Expert drafts one (the app room's draft-notice action fills this form); a
   person reads it and posts it. The notice an archive date posts comes and
   goes with the archive (Activity panel). */
import { useEffect, useState } from "react";
import { Card, DataTable, Notice } from "@ux-builder/ui";
import { Cluster, Stack } from "@ux-builder/ui/patterns";
import { Button, Select, Switch, TextArea, TextField } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type AppNotice, type NoticeInput, type NoticeTone } from "../api";
import { changeNotice, dismissNotice, postNotice, removeNotice } from "../app-records";
import { useSession } from "../session";
import { useStudio } from "../studio";

const NOT_AGENT = { nonAgent: "a person posts, changes and removes notices; the App Expert drafts them with the app room's draft-notice action" };
const message = (e: any) => String(e?.body?.message ?? e?.message ?? e);
const TONES: Array<{ value: NoticeTone; label: string }> = [
  { value: "info", label: "Information" },
  { value: "warning", label: "Warning" },
  { value: "success", label: "Good news" },
  { value: "error", label: "Problem" },
];
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const localInput = (iso?: string | null) => (iso ? new Date(Date.parse(iso) - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "");
const audienceText = (n: AppNotice) => ("everyone" in n.audience ? "Everyone" : [...(n.audience.roles ?? []).map((r) => `role ${r}`), ...(n.audience.groups ?? []).map((g) => `group ${g}`)].join(", "));

type Form = { tone: NoticeTone; title: string; message: string; startsAt: string; endsAt: string; roles: string; groups: string; dismissible: boolean };
const blank: Form = { tone: "info", title: "", message: "", startsAt: "", endsAt: "", roles: "", groups: "", dismissible: true };
const fromInput = (d: NoticeInput): Form => ({
  tone: d.tone ?? "info", title: d.title ?? "", message: d.message ?? "",
  startsAt: localInput(d.startsAt), endsAt: localInput(d.endsAt),
  roles: d.audience && "roles" in d.audience ? (d.audience.roles ?? []).join(", ") : "",
  groups: d.audience && "groups" in d.audience ? (d.audience.groups ?? []).join(", ") : "",
  dismissible: d.dismissible ?? true,
});
const toInput = (f: Form): NoticeInput => {
  const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const roles = split(f.roles), groups = split(f.groups);
  return {
    tone: f.tone, title: f.title || undefined, message: f.message,
    startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : null, endsAt: f.endsAt ? new Date(f.endsAt).toISOString() : null,
    audience: roles.length || groups.length ? { ...(roles.length ? { roles } : {}), ...(groups.length ? { groups } : {}) } : { everyone: true },
    dismissible: f.dismissible,
  };
};

export function NoticesPanel() {
  const { appId, view, noticeDraft, setNoticeDraft } = useStudio();
  const { me } = useSession();
  const [notices, setNotices] = useState<AppNotice[] | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.allNotices(appId).then((r) => setNotices(r.notices), (e) => setProblem(message(e)));
  useEffect(() => {
    void load();
    return onChange((e) => { if (e.appId === appId && (e.kind === "notices" || e.kind === "release")) void load(); });
  }, [appId]);
  // The App Expert's draft fills the form; the person posts it.
  useEffect(() => {
    if (!noticeDraft) return;
    setForm(fromInput(noticeDraft));
    setEditing(null);
  }, [noticeDraft]);
  const roles: Array<{ id: string; name?: string }> = view?.definition.extensions?.["umf.app"]?.roles ?? [];
  const set = (k: keyof Form) => (e: any) => setForm((f) => ({ ...f, [k]: k === "dismissible" ? e.target.checked : e.target.value }));
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(null);
    try {
      await fn();
      setForm(blank);
      setEditing(null);
      setNoticeDraft(null);
      await load();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack gap={4}>
      {problem ? <Notice tone="error" title={problem} role="alert" /> : null}
      <Card title={editing ? "Change the notice" : noticeDraft ? "The App Expert's draft: check it, then post it" : "Post a notice"}>
        <Stack gap={3}>
          <Cluster gap={3} align="end">
            <Select label="Tone" value={form.tone} options={TONES} onChange={set("tone")} agent={{ id: "notice.tone", description: "The notice's tone: info, warning, success (good news) or error (a problem)" }} />
            <TextField label="Title (optional)" value={form.title} onChange={set("title")} agent={{ id: "notice.title", description: "The notice's short title" }} />
          </Cluster>
          <TextArea label="Message" value={form.message} onChange={set("message")} rows={3} agent={{ id: "notice.message", description: "What the app's people should know, in a sentence or two" }} />
          <Cluster gap={3} align="end">
            <TextField label="Show from (optional)" type="datetime-local" value={form.startsAt} onChange={set("startsAt")} agent={{ id: "notice.starts", description: "When the notice starts showing (local date and time); empty for now" }} />
            <TextField label="Until (optional)" type="datetime-local" value={form.endsAt} onChange={set("endsAt")} agent={{ id: "notice.ends", description: "When the notice stops showing (local date and time); empty to keep it" }} />
          </Cluster>
          <Cluster gap={3} align="end">
            <TextField label={`Only for roles (optional: ${roles.map((r) => r.id).join(", ") || "none yet"})`} value={form.roles} onChange={set("roles")} agent={{ id: "notice.roles", description: "Comma-separated role ids the notice is for; empty (with no groups) for everyone" }} />
            <TextField label="Only for groups (optional)" value={form.groups} onChange={set("groups")} agent={{ id: "notice.groups", description: "Comma-separated organisation groups the notice is for; empty (with no roles) for everyone" }} />
          </Cluster>
          <Switch label="People may dismiss it" checked={form.dismissible} onChange={set("dismissible")} agent={{ id: "notice.dismissible", description: "Whether each person may dismiss the notice" }} />
          <Cluster gap={2}>
            <Button disabled={busy || !form.message.trim()} onClick={() => act(() => (editing ? changeNotice(me!, editing, toInput(form)) : postNotice(me!, appId, toInput(form))))} agent={NOT_AGENT}>{editing ? "Save the notice" : "Post the notice"}</Button>
            {editing || noticeDraft || form.message ? <Button variant="text" onClick={() => { setForm(blank); setEditing(null); setNoticeDraft(null); }} agent={NOT_AGENT}>Clear</Button> : null}
          </Cluster>
        </Stack>
      </Card>
      <Card title="Notices">
        {notices === null ? <p className="studio-meta">Reading…</p> : notices.length ? (
          <Stack gap={3}>
            {notices.map((n) => (
              <div key={n.id} className="notice-row">
                <Notice tone={n.tone} title={n.title ?? n.message}>{n.title ? n.message : undefined}</Notice>
                <p className="studio-meta">
                  {[n.current ? "Showing now" : n.startsAt && Date.parse(n.startsAt) > Date.now() ? `From ${when(n.startsAt)}` : "Ended", n.endsAt ? `until ${when(n.endsAt)}` : "", audienceText(n), n.dismissible ? "people may dismiss it" : "stays until it ends", n.source === "archive" ? "posted with the archive date" : `posted by ${n.by}`].filter(Boolean).join(" · ")}
                </p>
                {n.source !== "archive" ? (
                  <Cluster gap={2}>
                    <Button variant="text" onClick={() => { setEditing(n.id); setForm(fromInput(n)); }} agent={NOT_AGENT}>Change</Button>
                    <Button variant="text" disabled={busy} onClick={() => act(() => removeNotice(me!, n.id))} agent={NOT_AGENT}>Remove</Button>
                  </Cluster>
                ) : null}
              </div>
            ))}
          </Stack>
        ) : <p className="studio-meta">No notices. Its people see the app as it is.</p>}
      </Card>
      <DataTable caption="Tones" columns={[{ key: "tone", label: "Tone" }, { key: "use", label: "Use it for" }]} rows={[
        { id: "info", tone: "Information", use: "Something to know: a new screen, a deadline" },
        { id: "warning", tone: "Warning", use: "Something that changes for them: archiving, downtime, a rule that changes" },
        { id: "success", tone: "Good news", use: "Something done: data fixed, a feature they asked for" },
        { id: "error", tone: "Problem", use: "Something wrong now: a source not answering, numbers being corrected" },
      ]} />
    </Stack>
  );
}

/* The notices a person sees above an app, with a dismiss button on those they may dismiss. */
export function NoticeBar({ appId }: { appId: string }) {
  const { me } = useSession();
  const [notices, setNotices] = useState<AppNotice[]>([]);
  const load = () => api.notices(appId).then((r) => setNotices(r.notices), () => setNotices([]));
  useEffect(() => {
    void load();
    return onChange((e) => { if (e.appId === appId && (e.kind === "notices" || e.kind === "release")) void load(); });
  }, [appId]);
  if (!notices.length) return null;
  return (
    <div className="notice-bar" role="region" aria-label="Notices">
      {notices.map((n) => (
        <div key={n.id} className="notice-bar__item">
          <Notice tone={n.tone} title={n.title ?? n.message}>{n.title ? n.message : undefined}</Notice>
          {n.dismissible ? <Button variant="text" size="sm" aria-label={`Dismiss: ${n.title ?? n.message}`} onClick={() => dismissNotice(me!, n.id).then(load, load)} agent={{ nonAgent: "dismissing a notice is the person's own" }}>Dismiss</Button> : null}
        </div>
      ))}
    </div>
  );
}
