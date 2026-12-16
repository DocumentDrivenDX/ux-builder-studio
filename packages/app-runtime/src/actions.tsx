/* Running umf.actions actions from their placements: the button or menu item,
   the questions (a QuickEdit of inputs), the confirmation before anything
   destructive, the run itself, and what follows it (a toast, navigation, a
   fresh snapshot). One host per app holds the open dialog, so a row's menu,
   a header button and a schedule event all ask the same way. */
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Checkbox, ChoicePicker, DatePicker, Icon, Notice, Switch, TextArea, TextField, useToast } from "@ux-builder/ui";
import { ConfirmDialog, QuickEdit, useFormState } from "@ux-builder/ui/patterns";
import { useApp } from "./context";
import type { Placement } from "./definition";
import { runPlacement } from "./run";
import { PickOne } from "./pick";
import {
  actionInputs,
  actionLabel,
  initialValues,
  isDestructive,
  placementVisible,
  text,
  validateInputs,
  type ActionContext,
  type InputSpec,
  type Scope,
} from "./runtime";

type Failure = { message: string; field?: string; value?: unknown };
type Connect = { title: string; url: string; label: string };

export type Performed = { ok: true } | { ok: false; message: string } | { asked: true };

interface ActionsValue {
  /** Offer an action: ask for inputs or confirmation as the placement says, then run it. Resolves once it has run, or once a dialog has opened. */
  request(p: Placement, ctx: ActionContext): Promise<void>;
  /** Run an action straight away with its bindings and its inputs' defaults (a week grid's cell). When it needs
      confirmation, or an input has no value, it asks instead, as request does. quiet: no toast on success, unless it can be undone and undo says what to show with Undo. */
  perform(p: Placement, ctx: ActionContext, opts?: { quiet?: boolean; undo?: string; background?: boolean }): Promise<Performed>;
}

const ActionsContext = createContext<ActionsValue | null>(null);

export function useActions(): ActionsValue {
  const v = useContext(ActionsContext);
  if (!v) throw new Error("app-runtime: useActions() outside the action host");
  return v;
}

interface Open {
  id: number;
  placement: Placement;
  ctx: ActionContext;
  stage: "inputs" | "confirm";
  inputs: InputSpec[];
  open: boolean;
}

export function ActionHost({ children }: { children: ReactNode }) {
  const app = useApp();
  const { rt } = app;
  const toast = useToast();
  const [current, setCurrent] = useState<Open | null>(null);
  const [connect, setConnect] = useState<Connect | null>(null);
  const seq = useRef(0);
  const appRef = useRef(app);
  appRef.current = app;

  /* Undo puts back what the run changed (newest change first), unless someone has changed those rows since. */
  const undoRun = useCallback(async (tokens: string[]) => {
    const { client, reload } = appRef.current;
    let refused: string | null = null;
    for (const t of [...tokens].reverse()) {
      const r = await client.undo!(t).catch((e: unknown) => ({ ok: false as const, code: "CLIENT", message: e instanceof Error ? e.message : "The undo could not be sent. Try again." }));
      if (!r.ok) { refused = r.message; break; }
    }
    await reload();
    toast.show({ message: refused ?? "Undone" });
  }, [toast]);

  /* Run with the bound parameters plus input values (run.ts, shared with agents). Returns the failure to show, or null on success. */
  const run = useCallback(async (p: Placement, ctx: ActionContext, inputs: InputSpec[], values: Record<string, unknown>, quiet = false, undoMessage?: string, background = false): Promise<Failure | null> => {
    const { rt, client, emit, reload, navigate } = appRef.current;
    const out = await runPlacement(rt, client, p, ctx, inputs, values, emit);
    if (background && !out.ok && out.connect?.url) {
      // Bringing data in as a screen opens: no dialog in the person's way, an offer to connect instead.
      const back = typeof window !== "undefined" ? window.location.pathname + window.location.search + window.location.hash : "/";
      const url = `${out.connect.url}?return=${encodeURIComponent(back)}`;
      toast.show({ message: `Connect your ${out.connect.title} account to ${actionLabel(rt, p).toLowerCase()}`, actionLabel: "Connect", onAction: () => window.location.assign(url), duration: 10000 });
      return null;
    }
    if (!out.ok && out.connect?.url) {
      // The person connects their own account to the service, and comes back here to try again.
      const back = typeof window !== "undefined" ? window.location.pathname + window.location.search + window.location.hash : "/";
      setCurrent((c) => (c ? { ...c, open: false } : c));
      setConnect({ title: out.connect.title, url: `${out.connect.url}?return=${encodeURIComponent(back)}`, label: actionLabel(rt, p) });
      return null;
    }
    if (!out.ok) {
      if (out.done > 0) await reload();
      return { message: out.message, field: out.field, value: out.field ? values[out.field] : undefined };
    }
    if (out.done === 0) return null; // an empty selection: nothing ran
    if (background) { await reload(); return null; }
    const canUndo = !!(out.undo && client.undo);
    if (!quiet || (canUndo && undoMessage)) toast.show({ message: quiet ? undoMessage! : out.message, ...(canUndo ? { actionLabel: "Undo", onAction: () => void undoRun(out.undo!) } : {}) });
    ctx.onDone?.();
    await reload();
    if (out.navigate) navigate(out.navigate);
    return null;
  }, [toast, undoRun]);

  const request = useCallback(async (p: Placement, ctx: ActionContext) => {
    const { rt } = appRef.current;
    if (!placementVisible(rt, p, ctx.scope)) return;
    const inputs = actionInputs(rt, p);
    if (inputs.length || p.confirm || isDestructive(rt, p)) {
      setCurrent({ id: ++seq.current, placement: p, ctx, inputs, stage: inputs.length ? "inputs" : "confirm", open: true });
      return;
    }
    const failure = await run(p, ctx, [], {});
    if (failure) toast.show({ message: failure.message });
  }, [run, toast]);

  const perform = useCallback(async (p: Placement, ctx: ActionContext, opts: { quiet?: boolean; undo?: string; background?: boolean } = {}): Promise<Performed> => {
    const { rt } = appRef.current;
    if (!placementVisible(rt, p, ctx.scope)) return { ok: false, message: `You can't ${actionLabel(rt, p).toLowerCase()} here` };
    const inputs = actionInputs(rt, p);
    const values = initialValues(inputs, { ...ctx.scope, row: ctx.row ?? ctx.scope.row, selection: ctx.selection });
    const missing = Object.values(validateInputs(inputs, values)).some(Boolean);
    if (p.confirm || isDestructive(rt, p) || missing) {
      if (opts.background) return { ok: false, message: "It needs the person's answer, so it doesn't run on its own" };
      await request(p, ctx);
      return { asked: true };
    }
    const failure = await run(p, ctx, inputs, values, opts.quiet, opts.undo, opts.background);
    return failure ? { ok: false, message: failure.message } : { ok: true };
  }, [run, request]);

  const close = useCallback(() => setCurrent((c) => (c ? { ...c, open: false } : c)), []);
  const value = useMemo(() => ({ request, perform }), [request, perform]);

  let dialog: ReactNode = null;
  if (current) {
    const { placement: p, ctx } = current;
    const scope: Scope = { ...ctx.scope, row: ctx.row ?? ctx.scope.row, selection: ctx.selection };
    const label = actionLabel(rt, p);
    const confirmTitle = p.confirm ? text(p.confirm.title, scope) : undefined;
    const confirmMessage = p.confirm?.message ? text(p.confirm.message, scope) : undefined;
    if (current.stage === "inputs") {
      dialog = (
        <InputsDialog key={current.id} open={current.open} title={confirmTitle || label} submitLabel={p.confirm?.confirmLabel ?? label}
          warning={confirmTitle ? confirmMessage : undefined} destructive={isDestructive(rt, p)} inputs={current.inputs} scope={scope}
          onSubmit={(values) => run(p, ctx, current.inputs, values)} onClose={close} />
      );
    } else {
      dialog = (
        <ConfirmDialog key={current.id} open={current.open} title={confirmTitle || `${label}?`} consequence={confirmMessage}
          confirmLabel={p.confirm?.confirmLabel ?? label} onCancel={close}
          onConfirm={async () => { close(); const failure = await run(p, ctx, [], {}); if (failure) toast.show({ message: failure.message }); }} />
      );
    }
  }

  return (
    <ActionsContext.Provider value={value}>
      {children}
      {dialog}
      {connect && (
        <ConfirmDialog open title={`Connect your ${connect.title} account`}
          consequence={`To ${connect.label.toLowerCase()}, this app uses your own ${connect.title} account. You'll sign in to ${connect.title}, come back here, and can then try again. You can disconnect it at any time.`}
          confirmLabel={`Connect ${connect.title}`} onCancel={() => setConnect(null)}
          onConfirm={() => { window.location.assign(connect.url); }} />
      )}
    </ActionsContext.Provider>
  );
}

/* ---------- the dialog of inputs ---------- */

function InputsDialog({ open, title, submitLabel, warning, destructive, inputs, scope, onSubmit, onClose }: {
  open: boolean;
  title: string;
  submitLabel: string;
  warning?: string;
  destructive: boolean;
  inputs: InputSpec[];
  scope: Scope;
  onSubmit(values: Record<string, unknown>): Promise<Failure | null>;
  onClose(): void;
}) {
  const [failure, setFailure] = useState<Failure | null>(null);
  // QuickEdit closes itself after a submit that passed validation; a failed run keeps it open.
  const keepOpen = useRef(false);
  const initial = useMemo(() => initialValues(inputs, scope), []); // eslint-disable-line react-hooks/exhaustive-deps
  const validate = useCallback((v: Record<string, unknown>) => {
    const errors = validateInputs(inputs, v);
    if (failure?.field && v[failure.field] === failure.value && !errors[failure.field]) errors[failure.field] = failure.message;
    return errors;
  }, [inputs, failure]);
  const form = useFormState({
    initial,
    validate,
    onSubmit: async (values: Record<string, unknown>) => {
      setFailure(null);
      const f = await onSubmit(values);
      if (f) {
        keepOpen.current = true;
        setFailure(f);
      }
    },
  });
  const general = failure && !failure.field ? failure.message : null;
  return (
    <QuickEdit open={open} title={title} form={form} submitLabel={submitLabel}
      onClose={() => { if (keepOpen.current) { keepOpen.current = false; return; } onClose(); }}>
      {warning && <Notice tone={destructive ? "warning" : "info"} title={warning} />}
      {general && <Notice tone="error" title={general} role="alert" />}
      {inputs.map((s) => <InputControl key={s.id} spec={s} form={form} scope={scope} />)}
    </QuickEdit>
  );
}

/* ---------- one input ---------- */

type Form = ReturnType<typeof useFormState>;

export function InputControl({ spec, form, scope }: { spec: InputSpec; form: Form; scope: Scope }) {
  const f = form.field(spec.id);
  const label = spec.required || spec.control === "checkbox" || spec.control === "switch" ? spec.label : `${spec.label} (optional)`;
  const options = spec.options?.(scope) ?? [];
  switch (spec.control) {
    case "upload":
      return <UploadControl spec={spec} value={form.values[spec.id]} error={f.error} onChange={(v) => f.onChange(v)} />;
    case "textarea":
      return <TextArea label={label} hint={spec.hint} {...f} />;
    case "select":
      return <PickOne label={label} hint={spec.hint} options={options} placeholder={`Choose ${spec.label.toLowerCase()}`} id={f.id} name={f.name} value={f.value as string} onChange={f.onChange} onBlur={f.onBlur} error={f.error} />;
    case "choice":
      // ChoicePicker shows no error of its own: the error summary lists it, and a hint repeats it beside the control.
      return (
        <div className="app-rt-choice">
          <ChoicePicker label={label} options={options} value={f.value} onChange={f.onChange} />
          {f.error ? <p className="app-rt-choice__error" id={`${f.id}-error`}>{f.error}</p> : spec.hint ? <p className="app-rt-choice__hint">{spec.hint}</p> : null}
        </div>
      );
    case "checkbox":
      return <Checkbox label={label} name={f.name} checked={!!form.values[spec.id]} onChange={f.onChange} />;
    case "switch":
      return <Switch label={label} name={f.name} checked={!!form.values[spec.id]} onChange={f.onChange} />;
    case "date":
      return <DatePicker label={label} hint={spec.hint} id={f.id} value={f.value} onChange={f.onChange} error={f.error} />;
    case "time":
      return <TextField label={label} hint={spec.hint} type="time" {...f} />;
    case "datetime":
      return <TextField label={label} hint={spec.hint} type="datetime-local" {...f} />;
    case "number":
      return <TextField label={label} hint={spec.hint} inputMode={spec.integer ? "numeric" : "decimal"} {...f} />;
    case "currency":
      return <TextField label={label} hint={spec.hint ?? "In US dollars"} inputMode="decimal" {...f} />;
    case "hours":
      return <TextField label={label} hint={spec.hint ?? "In hours, for example 1.5"} inputMode="decimal" {...f} />;
    case "email":
      return <TextField label={label} hint={spec.hint} type="email" autoComplete="email" {...f} />;
    case "file":
      return <TextField label={label} hint={spec.hint ?? "A link to the file"} type="url" {...f} />;
    default:
      return <TextField label={label} hint={spec.hint} {...f} />;
  }
}

/* ---------- a file to bring in ---------- */

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function UploadControl({ spec, value, error, onChange }: { spec: InputSpec; value: unknown; error?: string | null; onChange(v: unknown): void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = `app-rt-upload-${spec.id}`;
  const take = async (file: File | undefined) => {
    setProblem(null);
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setProblem(`${file.name} is larger than 10 MB`); onChange(null); return; }
    onChange({ name: file.name, text: await file.text() });
  };
  const chosen = value && typeof value === "object" ? (value as { name: string; text: string }) : null;
  const said = chosen && spec.describe ? spec.describe(chosen) : null;
  const message = problem ?? (said && !said.ok ? said.text : null) ?? error ?? null;
  return (
    <div className="app-rt-upload">
      <span className="app-rt-upload__label" id={`${id}-label`}>{spec.label}</span>
      <div className={`app-rt-upload__drop${over ? " is-over" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void take(e.dataTransfer?.files?.[0]); }}>
        <Icon name="upload" />
        <input ref={input} id={id} type="file" accept={spec.accept} className="app-rt-visually-hidden" aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`} onChange={(e) => void take(e.target.files?.[0])} />
        <Button variant="secondary" onClick={() => input.current?.click()}>{chosen ? "Choose another file" : "Choose a file"}</Button>
        <span className="app-rt-upload__hint">or drop it here</span>
      </div>
      <p className="app-rt-upload__hint" id={`${id}-hint`}>{spec.hint}</p>
      {said?.ok && <p className="app-rt-upload__file" role="status">{said.text}</p>}
      {message && <p className="app-rt-choice__error" role="alert">{message}</p>}
    </div>
  );
}

/* ---------- buttons ---------- */

const VARIANT = { primary: "primary", secondary: "secondary", text: "text", destructive: "secondary" } as const;

/** A placement as a button; renders nothing when the person may not use it here. */
export function ActionButton({ placement, ctx, variant }: { placement: Placement; ctx: ActionContext; variant?: "primary" | "secondary" | "text" }) {
  const { rt } = useApp();
  const { request } = useActions();
  const [busy, setBusy] = useState(false);
  if (!placementVisible(rt, placement, ctx.scope)) return null;
  const v = variant ?? VARIANT[placement.emphasis ?? "secondary"];
  return (
    <Button variant={v} busy={busy} onClick={async () => { setBusy(true); try { await request(placement, ctx); } finally { setBusy(false); } }}>
      {actionLabel(rt, placement)}
    </Button>
  );
}

/** Placements as MenuButton items, for a row or an event. */
export function useActionItems() {
  const { rt } = useApp();
  const { request } = useActions();
  return useCallback((placements: Placement[] | undefined, ctx: ActionContext) =>
    (placements ?? []).filter((p) => placementVisible(rt, p, ctx.scope)).map((p) => ({ label: actionLabel(rt, p), onSelect: () => { void request(p, ctx); } })),
  [rt, request]);
}
