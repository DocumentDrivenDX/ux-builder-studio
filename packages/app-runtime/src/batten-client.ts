import type { ActionResult, DataClient, Identity, Json, Snapshot } from "./contract";

type Outcome = { status: string; code?: string; result: unknown };

export async function post(path: string, body: object): Promise<Outcome> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.json();
}

/* `reviewing`: the review page's client. Its host takes the chosen person with each action, and
   answers a read, which can carry nothing, with every sample person's view. */
export function clientFor(identity: Identity, reviewing = false): DataClient {
  const sent: Record<string, Json> = reviewing ? { review_as: identity.id } : {};
  const listeners = new Set<() => void>();
  // Batten's /2 hosts refuse a keyed call without `issued_at`. It is made once with the key and sent unchanged on every retry.
  const pending = new Map<string, { key: string; phase: string; issued_at: string }>();
  let revision = 0;
  return {
    identity,
    async snapshot() {
      let response = await post("/api/operations/snapshot", { inputs: {} });
      // A busy host turns a read away rather than queue it. Reading again changes nothing.
      for (let wait = 500; response.status === "unavailable" && wait <= 4000; wait *= 2) {
        await new Promise((resume) => setTimeout(resume, wait));
        response = await post("/api/operations/snapshot", { inputs: {} });
      }
      if (response.status !== "succeeded") throw new Error("Unable to load the application data");
      const result = reviewing ? (response.result as { views: Record<string, Snapshot> }).views[identity.id] : response.result as Snapshot;
      return { ...result, revision };
    },
    async run(action: string, inputs: Record<string, Json>): Promise<ActionResult> {
      const lookup = JSON.stringify([action, Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b))]);
      const call = pending.get(lookup) ?? { key: crypto.randomUUID(), phase: "invoke", issued_at: new Date().toISOString() };
      pending.set(lookup, { ...call, phase: "observe" });
      const response = await post(`/api/operations/${encodeURIComponent(action)}`, { inputs: { ...inputs, ...sent }, ...call }).catch(() => null);
      if (!response || response.status === "uncertain") {
        if (response?.code === "outcome_not_observed") pending.set(lookup, { ...call, phase: "invoke" });
        return { ok: false, code: "OUTCOME_UNCONFIRMED", message: "The outcome is unconfirmed. Repeat the action with the same inputs to check it." };
      }
      pending.delete(lookup);
      if (response.status === "succeeded") {
        revision++;
        for (const listener of listeners) listener();
        return response.result as ActionResult;
      }
      const problem = response.result as { message?: string; field?: string } | undefined;
      return { ok: false, code: response.code ?? "ACTION_FAILED", message: problem?.message ?? "The action was refused", field: problem?.field };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
