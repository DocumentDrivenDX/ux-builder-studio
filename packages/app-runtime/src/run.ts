/* Running an action placement, without React: its bound parameters and input
   values become the action's parameters, the host runs it (each selected row
   in one change when the host can), and the success says what to show and
   where to go. The screens' buttons (actions.tsx) and an agent driving the
   app (agent.ts) run actions through this one path, so they can't disagree. */
import { fileImportOf, fileItemsOf, fileParts, mayRun } from "./engine";
import type { ActionResult, ConnectPrompt, DataClient, Json, Location } from "./contract";
import type { Placement } from "./definition";
import type { AppEvent } from "./context";
import {
  actionOf,
  boundParams,
  createKeyParam,
  defaultSuccess,
  failureField,
  inputParams,
  isUpload,
  UPLOAD_PARAM,
  resolveNavigate,
  text,
  type ActionContext,
  type InputSpec,
  type Runtime,
  type Scope,
} from "./runtime";

export type RunOutcome =
  /** undo: the hosts' tokens for putting it back, oldest first (one per change the host made). */
  | { ok: true; message: string; navigate?: Location; created?: { record: string; key: string }; done: number; params: Record<string, Json>; undo?: string[] }
  /** done: how many of a selection ran before one was refused (each in its own change). */
  | { ok: false; code: string; message: string; field?: string; done: number; connect?: ConnectPrompt };

/** Run a placement as the runtime's person, with its bindings and these input values. */
export async function runPlacement(
  rt: Runtime,
  client: DataClient,
  p: Placement,
  ctx: ActionContext,
  inputs: InputSpec[],
  values: Record<string, unknown>,
  emit: (e: AppEvent) => void = () => {},
): Promise<RunOutcome> {
  const a = actionOf(rt, p.action);
  // The host enforces authorization again; the renderer never even asks for an action the person may not run.
  if (!a || !mayRun(rt.idx, p.action, rt.identity)) return { ok: false, code: "NOT_ALLOWED", message: `${rt.identity.name} may not ${(a?.name ?? p.action).toLowerCase()}`, done: 0 };
  const { params: bound, perSelection } = boundParams(rt, p, ctx);
  const params: Record<string, Json> = { ...bound, ...inputParams(inputs, values) };
  const imp = fileImportOf(rt.idx, p.action);
  if (imp && isUpload(values[UPLOAD_PARAM])) return runFile(rt, client, p, ctx, imp, params, values, emit);
  const keys = perSelection ? (ctx.selection ?? []) : [null];
  let last: ActionResult | null = null;
  let done = 0;
  const undo: string[] = [];
  if (perSelection && client.runEach && keys.length) {
    // A selection runs as one change on the host: every row, or none.
    const each = keys.map((key) => ({ ...params, [perSelection]: key }));
    try {
      last = await client.runEach(p.action, each);
    } catch (e) {
      last = { ok: false, code: "CLIENT", message: e instanceof Error ? e.message : "The action could not be sent. Try again." };
    }
    emit({ type: "action", action: p.action, params: { ...params, [perSelection]: keys }, result: last });
    done = last.ok ? keys.length : 0;
    if (last.ok && last.undo) undo.push(last.undo);
  }
  for (const key of last ? [] : keys) {
    const sent = key == null ? params : { ...params, [perSelection!]: key };
    let result: ActionResult;
    try {
      result = await client.run(p.action, sent);
    } catch (e) {
      result = { ok: false, code: "CLIENT", message: e instanceof Error ? e.message : "The action could not be sent. Try again." };
    }
    emit({ type: "action", action: p.action, params: sent, result });
    last = result;
    if (!result.ok) break;
    if (result.undo) undo.push(result.undo);
    done++;
  }
  if (!last) return { ok: true, message: "", done: 0, params };
  if (!last.ok) {
    const field = failureField(rt, p.action, last, inputs);
    const prefix = perSelection && done > 0 ? `${done} of ${keys.length} done. ` : "";
    return { ok: false, code: last.code, message: prefix + last.message, ...(field ? { field } : {}), ...(last.connect ? { connect: last.connect } : {}), done };
  }
  // After a create, the new row's key is known: success text and navigation can use it as params.<key>.
  const created = last.created?.key;
  const keyParam = created ? createKeyParam(rt, a) : undefined;
  const runParams = { ...params, ...(keyParam && created ? { [keyParam.id]: created } : {}) };
  const scope: Scope = { ...ctx.scope, row: ctx.row ?? ctx.scope.row, selection: ctx.selection, input: values, params: runParams, param: runParams, ...(last.created ? { created: last.created } : {}) };
  const message = (p.success?.toast ? text(p.success.toast, scope) : last.message ?? (perSelection ? `${done} ${done === 1 ? "item" : "items"} updated` : defaultSuccess(rt, p.action))) || defaultSuccess(rt, p.action);
  return {
    ok: true,
    message,
    done,
    params: runParams,
    ...(last.created ? { created: last.created } : {}),
    ...(p.success?.navigate ? { navigate: resolveNavigate(p.success.navigate, scope) } : {}),
    ...(undo.length && undo.length === done ? { undo } : {}),
  };
}

/* A file import: the file is read here as the host reads it, and sent in
   parts of at most 256 items, all in one change when the host can. */
async function runFile(rt: Runtime, client: DataClient, p: Placement, ctx: ActionContext, imp: NonNullable<ReturnType<typeof fileImportOf>>, params: Record<string, Json>, values: Record<string, unknown>, emit: (e: AppEvent) => void): Promise<RunOutcome> {
  const file = values[UPLOAD_PARAM] as { name: string; text: string };
  const { [UPLOAD_PARAM]: _file, ...rest } = params;
  let items: Record<string, unknown>[];
  try {
    items = fileItemsOf(rt.idx, imp, file, { params: rest, identity: rt.identity, now: rt.snapshot.now });
  } catch (e) {
    return { ok: false, code: "FILE_INVALID", message: e instanceof Error ? e.message : "The file can't be read", field: UPLOAD_PARAM, done: 0 };
  }
  if (!items.length) return { ok: false, code: "FILE_INVALID", message: `${file.name} has nothing to bring in`, field: UPLOAD_PARAM, done: 0 };
  const each = fileParts(items).map((part) => ({ ...rest, [UPLOAD_PARAM]: { name: file.name, items: part } as unknown as Json }));
  const totals = { created: 0, updated: 0, skipped: 0 };
  const add = (r: ActionResult) => {
    if (r.ok && r.imported) for (const k of ["created", "updated", "skipped"] as const) totals[k] += r.imported[k] ?? 0;
  };
  let last: ActionResult;
  const send = async (fn: () => Promise<ActionResult>) => {
    try { return await fn(); } catch (e) { return { ok: false as const, code: "CLIENT", message: e instanceof Error ? e.message : "The file could not be sent. Try again." }; }
  };
  let done = 0;
  const undo: string[] = [];
  let runs = 0;
  if (client.runEach && each.length > 1) {
    last = await send(() => client.runEach!(p.action, each));
    add(last);
    done = last.ok ? each.length : 0;
    runs = 1;
    if (last.ok && last.undo) undo.push(last.undo);
  } else {
    last = { ok: true, changed: [] };
    for (const one of each) {
      last = await send(() => client.run(p.action, one));
      if (!last.ok) break;
      add(last);
      runs++;
      if (last.undo) undo.push(last.undo);
      done++;
    }
  }
  emit({ type: "action", action: p.action, params: { ...rest, [UPLOAD_PARAM]: { name: file.name, items: items.length } }, result: last });
  if (!last.ok) return { ok: false, code: last.code, message: (done > 0 ? `${done} of ${each.length} parts brought in. ` : "") + last.message, done };
  const counted = [totals.created && `${totals.created} added`, totals.updated && `${totals.updated} updated`, totals.skipped && `${totals.skipped} left out`].filter(Boolean).join(", ");
  const scope: Scope = { ...ctx.scope, row: ctx.row ?? ctx.scope.row, selection: ctx.selection, input: values, params: rest, param: rest };
  const message = p.success?.toast ? text(p.success.toast, scope) : `${file.name}: ${counted || "nothing new"}`;
  return { ok: true, message, done: 1, params: rest, ...(p.success?.navigate ? { navigate: resolveNavigate(p.success.navigate, scope) } : {}), ...(undo.length && undo.length === runs ? { undo } : {}) };
}
