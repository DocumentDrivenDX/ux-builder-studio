/* The reply umf.app.local-postgres/2 expects from the worker (Batten
   CONTRACT-911 umf.actions.tx/2, CONTRACT-912 umf.actions.sets/1, CONTRACT-913
   umf.actions.emit/1): `{outcome, effects, messages}`, checked whole by the host.

   The engine reports every row change in the order it made it, and may change a
   row more than once (a create then a link, two steps on one row). The host
   refuses two effects on one (record, key), so each row's changes are folded
   into one effect here, at the position of its first change. The worker never
   chooses a message id or a causation id: the host derives both from the call. */

export const MAX_EFFECTS = 256;
export const MAX_MESSAGES = 256;

const refusal = (code, message) => ({ outcome: { ok: false, code, message }, effects: [], messages: [] });

/** Fold the changes the engine made to each row into one effect per row. */
export function foldEffects(idx, changes) {
  const slots = new Map();
  const order = [];
  for (const change of changes) {
    // A selector effect (local-postgres-selectors.mjs) stands as it is, at its place in the order.
    if (change.where) {
      const id = `selector:${order.length}`;
      slots.set(id, { selector: change });
      order.push(id);
      continue;
    }
    const keyName = idx.recordById(change.record).keyName;
    const key = String(change.kind === "insert" ? change.values[keyName] : change.key);
    const id = JSON.stringify([change.record, key]);
    if (!slots.has(id)) { slots.set(id, { record: change.record, keyName, key, state: null }); order.push(id); }
    const slot = slots.get(id);
    const values = change.values ? { ...change.values } : {};
    const before = slot.state;
    if (change.kind === "insert") {
      // A row deleted and made again keeps its key: it ends as an update of the new values.
      slot.state = before?.kind === "delete"
        ? { kind: "update", values: Object.fromEntries(Object.entries(values).filter(([name]) => name !== keyName)) }
        : { kind: "insert", values };
    } else if (change.kind === "update") {
      slot.state = before ? { kind: before.kind, values: { ...before.values, ...values } } : { kind: "update", values };
    } else {
      // A row made and removed in one action never reaches the database.
      slot.state = before?.kind === "insert" ? { kind: "none" } : { kind: "delete" };
    }
  }
  const effects = [];
  for (const id of order) {
    const { record, key, state, selector } = slots.get(id);
    if (selector) { effects.push(selector); continue; }
    if (state.kind === "none") continue;
    if (state.kind === "delete") effects.push({ record, kind: "delete", key });
    else {
      const values = Object.fromEntries(Object.entries(state.values).map(([name, v]) => [name, v === undefined ? null : v]));
      if (!Object.keys(values).length) continue;
      effects.push(state.kind === "insert" ? { record, kind: "insert", values } : { record, kind: "update", key, values });
    }
  }
  return effects;
}

/** The messages an action's notify steps ask for, one for each person each goes to. */
export function messagesFrom(notifications) {
  const messages = [];
  for (const n of notifications ?? []) {
    for (const to of n.to) {
      messages.push({
        id: `m${messages.length + 1}`,
        channel: n.channel,
        payload: { template: n.template, to, values: n.values ?? {}, about: n.about ?? {}, step: n.step },
      });
    }
  }
  return messages;
}

/** A worker result `{outcome, effects}` (postgres-worker.mjs) as a /2 reply. */
export function multiReply(idx, { outcome, effects }) {
  if (!outcome.ok) return { outcome, effects: [], messages: [] };
  const { notifications, ...rest } = outcome;
  const folded = foldEffects(idx, effects);
  const messages = messagesFrom(notifications);
  if (folded.length > MAX_EFFECTS) return refusal("TOO_MANY_ROWS", `This would change ${folded.length} rows at once; an action changes at most ${MAX_EFFECTS}`);
  if (messages.length > MAX_MESSAGES) return refusal("TOO_MANY_ROWS", `This would send ${messages.length} messages at once; an action sends at most ${MAX_MESSAGES}`);
  return { outcome: rest, effects: folded, messages };
}

export const multiRefusal = refusal;
