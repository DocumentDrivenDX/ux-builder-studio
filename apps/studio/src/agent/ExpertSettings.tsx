/* The App Expert's settings: how it works with this person (their own choices,
   for their own conversations), and, for the organisation's admins, the models
   it may use. The person's own tool, like the panel it opens from: the agent
   never changes these. */
import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Notice, RadioGroup, Select, StatusPill, Switch, TextField } from "@ux-builder/ui";
import { Stack } from "@ux-builder/ui/patterns";
import { useAccount } from "../account";
import { useSession } from "../session";
import {
  addModel, checkModel, currentModels, loadExpertSettings, modelStatus, removeModel, saveModelKey, savePreferences, useExpertSettings,
  type ExpertModel, type ModelStatus, type Preferences, type Provider,
} from "./expert-settings";

const NON_AGENT = "how the App Expert works is the person's own choice";

const WORKING_OPTIONS = [
  { value: "plan-first", label: "Plan first, then build: it shows a short plan and builds once you say go" },
  { value: "build-now", label: "Build straight away: it says what it assumed and builds" },
  { value: "interview", label: "Interview me first: a few questions, one at a time, then the plan" },
];
const THOROUGHNESS_OPTIONS = [
  { value: "thorough", label: "Thorough: tries every role's journey and writes a check for each rule" },
  { value: "quick", label: "Quick: the smallest app that does the job; extras when you ask" },
];
const PROVIDERS: Array<{ value: Provider; label: string; key: "own" | "optional" | "none"; address: boolean }> = [
  { value: "anthropic", label: "Anthropic (Claude)", key: "optional", address: false },
  { value: "openai", label: "OpenAI", key: "optional", address: false },
  { value: "databricks", label: "Databricks serving endpoint", key: "none", address: false },
  { value: "openai-compatible", label: "OpenAI-compatible service", key: "own", address: true },
  { value: "ollama", label: "Ollama", key: "none", address: true },
];
const providerOf = (p: Provider) => PROVIDERS.find((x) => x.value === p)!;

export function ExpertSettings({ open, onClose, studioLabel }: { open: boolean; onClose(): void; studioLabel: string }) {
  const { me } = useSession();
  const account = useAccount();
  const admin = !!account?.me.roles.admin;
  const settings = useExpertSettings();
  const [status, setStatus] = useState<Record<string, ModelStatus>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const ids = settings.models.map((m) => m.id).join(",");
  useEffect(() => {
    if (!open || !me) return;
    setError(null);
    setSaved(false);
    void loadExpertSettings(me);
  }, [open, me]);
  // Always about the models as they are now, and only the latest answer is shown.
  const asked = useRef(0);
  const refreshStatus = () => {
    const n = ++asked.current;
    return modelStatus(currentModels().map((m) => m.id)).then((r) => { if (n === asked.current) setStatus(r.models); }, (e) => setError(e.message));
  };
  useEffect(() => { if (open) void refreshStatus(); }, [open, ids]);

  const choose = async (patch: Partial<Preferences>) => {
    if (!me) return;
    try {
      await savePreferences(me, { ...settings.preferences, ...patch });
      setSaved(true);
      setError(null);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    }
  };

  const p = settings.preferences;
  const modelOptions = [
    { value: "", label: `The studio's own (${studioLabel})` },
    ...settings.models.map((m) => ({ value: m.id, label: `${m.label}${status[m.id] && !status[m.id].ready ? " (not set up on this studio)" : ""}`, disabled: !!status[m.id] && !status[m.id].ready })),
  ];

  return (
    <Dialog open={open} onClose={onClose} title="App Expert settings" className="studio-expert-settings"
      description="How the App Expert works with you. These are yours: they change only your own conversations, from your next message."
      data-non-agent={NON_AGENT}
      actions={<Button variant="secondary" onClick={onClose}>Done</Button>}>
      <Stack gap={4}>
        {settings.problem ? <Notice tone="warning" title="Your settings can't be read right now">{settings.problem} The App Expert works the usual way meanwhile.</Notice> : null}
        {error ? <Notice tone="error" title={error} role="alert" /> : saved ? <Notice tone="success" title="Saved: your next message uses it" /> : null}
        <RadioGroup label="How it works with you" options={WORKING_OPTIONS} value={p.working} onChange={(v: string) => void choose({ working: v as Preferences["working"] })} disabled={!settings.loaded} />
        <RadioGroup label="Thoroughness" options={THOROUGHNESS_OPTIONS} value={p.thoroughness} onChange={(v: string) => void choose({ thoroughness: v as Preferences["thoroughness"] })} disabled={!settings.loaded} />
        <div>
          <Switch label="Keep going until it's done" checked={p.keepGoing} disabled={!settings.loaded} onChange={(e: any) => void choose({ keepGoing: e.target.checked })} />
          <p className="studio-meta">{p.keepGoing ? "Once you say build it, it builds and checks the whole plan in one go, stopping only for what only you can decide." : "It stops every 24 steps to say where it is, and goes on when you say so."}</p>
        </div>
        <Select label="Model it uses for you" hint={settings.models.length ? "Which AI model the App Expert uses for you" : admin ? "Add models below to give people a choice" : "Your organisation's admins can add more models"}
          value={p.model ?? ""} options={modelOptions} disabled={!settings.loaded} onChange={(e: any) => void choose({ model: e.target.value || null })} />
        {admin && me ? <Models models={settings.models} status={status} onChanged={() => void refreshStatus()} onError={setError} /> : null}
      </Stack>
    </Dialog>
  );
}

/* The organisation's admins: the models the App Expert may use, each one's key, and adding one. */
function Models({ models, status, onChanged, onError }: { models: ExpertModel[]; status: Record<string, ModelStatus>; onChanged(): void; onError(m: string | null): void }) {
  const { me } = useSession();
  const [checks, setChecks] = useState<Record<string, string>>({});
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const run = async (f: () => Promise<unknown>) => {
    try {
      await f();
      onError(null);
      onChanged();
    } catch (e: any) {
      onError(e?.message ?? String(e));
    }
  };
  const check = async (m: ExpertModel) => {
    setChecks((c) => ({ ...c, [m.id]: "Checking…" }));
    const r = await checkModel(m.id).catch((e) => ({ ok: false, problem: e.message }));
    setChecks((c) => ({ ...c, [m.id]: r.ok ? "It answered" : r.problem ?? "It didn't answer" }));
  };
  const keyLine = (m: ExpertModel) => {
    const s = status[m.id];
    if (!s) return "…";
    if (!s.provider) return "Not set up on this studio: remove it and add it again";
    if (providerOf(m.provider).key === "none") return m.provider === "databricks" ? "Called as each person, with no key" : "No key needed";
    if (s.keySet) return "Its own key is saved";
    return s.ready ? "Uses the studio's own key" : "Needs a key";
  };
  return (
    <section className="studio-expert-models" aria-labelledby="expert-models-title">
      <h3 id="expert-models-title" className="studio-expert-models__title">Models the App Expert may use</h3>
      <p className="studio-meta">Only your organisation's admins see this. Keys are kept in the studio's secret store: nobody, you included, can read one back.</p>
      {models.length ? (
        <ul className="studio-expert-models__list">
          {models.map((m) => (
            <li key={m.id} className="studio-expert-models__row">
              <div className="studio-expert-models__what">
                <strong>{m.label}</strong>
                <span className="studio-meta">{providerOf(m.provider)?.label ?? m.provider} · {m.model}{m.base_url ? ` · ${m.base_url}` : ""}</span>
                <span className="studio-meta">
                  <StatusPill state={status[m.id]?.ready ? "live" : "limited"}>{status[m.id]?.ready ? "Ready" : "Not ready"}</StatusPill> {keyLine(m)}
                  {checks[m.id] ? ` · ${checks[m.id]}` : ""}
                </span>
                {keyFor === m.id ? (
                  <div className="studio-expert-models__key">
                    <TextField label="API key" type="password" autoComplete="off" value={key} onChange={(e: any) => setKey(e.target.value)} hint="Leave it empty to remove its own key" />
                    <Button size="sm" onClick={() => void run(async () => { await saveModelKey(m, key); setKey(""); setKeyFor(null); })}>Save key</Button>
                    <Button size="sm" variant="text" onClick={() => { setKey(""); setKeyFor(null); }}>Cancel</Button>
                  </div>
                ) : null}
              </div>
              <div className="studio-expert-models__actions">
                <Button size="sm" variant="secondary" disabled={!status[m.id]?.provider} onClick={() => void check(m)}>Check</Button>
                {providerOf(m.provider)?.key !== "none" && status[m.id]?.provider ? <Button size="sm" variant="text" onClick={() => { setKey(""); setKeyFor(m.id); }}>Change key</Button> : null}
                <Button size="sm" variant="text" onClick={() => me && void run(() => removeModel(me, m.id))}>Remove</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="studio-meta">None yet: everyone uses the studio's own model.</p>}
      <AddModel onAdded={onChanged} onError={onError} />
    </section>
  );
}

function AddModel({ onAdded, onError }: { onAdded(): void; onError(m: string | null): void }) {
  const { me } = useSession();
  const [form, setForm] = useState({ label: "", provider: "anthropic" as Provider, model: "", baseUrl: "", key: "" });
  const [busy, setBusy] = useState(false);
  const p = providerOf(form.provider);
  const ready = form.label.trim() && form.model.trim() && (!p.address || form.baseUrl.trim()) && (p.key !== "own" || form.key.trim());
  const add = async () => {
    if (!me || !ready) return;
    setBusy(true);
    try {
      await addModel(me, { label: form.label.trim(), provider: form.provider, model: form.model.trim(), ...(p.address ? { baseUrl: form.baseUrl.trim() } : {}), ...(p.key !== "none" && form.key ? { key: form.key } : {}) });
      setForm({ label: "", provider: form.provider, model: "", baseUrl: "", key: "" });
      onError(null);
      onAdded();
    } catch (e: any) {
      onError(e?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };
  const modelHint = {
    anthropic: "For example claude-opus-5-5 or claude-sonnet-5-5",
    openai: "For example gpt-4.1",
    databricks: "The serving endpoint's name, for example databricks-claude-opus-5-5",
    "openai-compatible": "The model's name on that service",
    ollama: "For example qwen3:32b",
  }[form.provider];
  return (
    <form className="studio-expert-models__add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <h4 className="studio-expert-models__subtitle">Add a model</h4>
      <TextField label="Name people see" value={form.label} onChange={(e: any) => setForm({ ...form, label: e.target.value })} placeholder="Claude Opus" />
      <Select label="Provider" value={form.provider} options={PROVIDERS.map(({ value, label }) => ({ value, label }))} onChange={(e: any) => setForm({ ...form, provider: e.target.value })} />
      <TextField label="Provider's model id" hint={modelHint} value={form.model} onChange={(e: any) => setForm({ ...form, model: e.target.value })} />
      {p.address ? <TextField label="Address" hint="The service's OpenAI-compatible address, ending in /v1" value={form.baseUrl} onChange={(e: any) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://…/v1" /> : null}
      {p.key !== "none" ? (
        <TextField label={p.key === "own" ? "API key" : "API key (optional)"} type="password" autoComplete="off" value={form.key} onChange={(e: any) => setForm({ ...form, key: e.target.value })}
          hint={p.key === "own" ? "Kept in the studio's secret store" : "Leave it empty to use the studio's own key for this provider"} />
      ) : null}
      <div><Button type="submit" disabled={!ready || busy}>{busy ? "Adding…" : "Add model"}</Button></div>
    </form>
  );
}
