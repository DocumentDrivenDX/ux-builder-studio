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

export function clientFor(identity: Identity): DataClient {
  const listeners = new Set<() => void>();
  // A keyed call carries `issued_at` (UTC RFC 3339, Z), minted once with the key and resent unchanged on every retry:
  // umf.app.local-postgres/2 hosts require it and use it to keep receipts and derive message ids.
  const pending = new Map<string, { key: string; phase: string; issued_at: string }>();
  let revision = 0;
  return {
    identity,
    async snapshot() {
      const response = await post("/api/operations/snapshot", { inputs: {} });
      if (response.status !== "succeeded") throw new Error("Unable to load the application data");
      return { ...response.result as Snapshot, revision };
    },
    async run(action: string, inputs: Record<string, Json>): Promise<ActionResult> {
      const lookup = JSON.stringify([action, Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b))]);
      const call = pending.get(lookup) ?? { key: crypto.randomUUID(), phase: "invoke", issued_at: new Date().toISOString().replace(/\.\d+Z$/, "Z") };
      pending.set(lookup, { ...call, phase: "observe" });
      const response = await post(`/api/operations/${encodeURIComponent(action)}`, { inputs, ...call }).catch(() => null);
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
