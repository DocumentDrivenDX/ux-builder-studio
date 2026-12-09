/* Running an action placement, without React: its bound parameters and input
   values become the action's parameters, the host runs it (each selected row
   in one change when the host can), and the success says what to show and
   where to go. The screens' buttons (actions.tsx) and an agent driving the
   app (agent.ts) run actions through this one path, so they can't disagree. */
import { mayRun } from "./engine";
import type { ActionResult, DataClient, Json, Location } from "./contract";
import type { Placement } from "./definition";
import type { AppEvent } from "./context";
import {
  actionOf,
  boundParams,
  createKeyParam,
  defaultSuccess,
  failureField,
  inputParams,
  resolveNavigate,
  text,
  type ActionContext,
  type InputSpec,
  type Runtime,
  type Scope,
} from "./runtime";

export type RunOutcome =
  | { ok: true; message: string; navigate?: Location; created?: { record: string; key: string }; done: number; params: Record<string, Json> }
  /** done: how many of a selection ran before one was refused (each in its own change). */
  | { ok: false; code: string; message: string; field?: string; done: number };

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
  const keys = perSelection ? (ctx.selection ?? []) : [null];
  let last: ActionResult | null = null;
  let done = 0;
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
    done++;
  }
  if (!last) return { ok: true, message: "", done: 0, params };
  if (!last.ok) {
    const field = failureField(rt, p.action, last, inputs);
    const prefix = perSelection && done > 0 ? `${done} of ${keys.length} done. ` : "";
    return { ok: false, code: last.code, message: prefix + last.message, ...(field ? { field } : {}), done };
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
  };
}
