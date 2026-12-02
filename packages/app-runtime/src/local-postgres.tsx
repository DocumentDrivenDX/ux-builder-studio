import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "@ux-builder/tokens/themes/plain.css";
import "@ux-builder/ui/ui.css";
import "@ux-builder/ui/patterns.css";
import "./runtime.css";
import { AppView } from "./AppView";
import type { ActionResult, AppDefinition, DataClient, Identity, Json, Snapshot } from "./contract";

type Outcome = { status: string; code?: string; result: unknown };

async function post(path: string, body: object): Promise<Outcome> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.json();
}

function clientFor(identity: Identity): DataClient {
  const listeners = new Set<() => void>();
  const pending = new Map<string, { key: string; phase: string }>();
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
      const call = pending.get(lookup) ?? { key: crypto.randomUUID(), phase: "invoke" };
      pending.set(lookup, { key: call.key, phase: "observe" });
      const response = await post(`/api/operations/${encodeURIComponent(action)}`, { inputs, ...call }).catch(() => null);
      if (!response || response.status === "uncertain") {
        if (response?.code === "outcome_not_observed") pending.set(lookup, { key: call.key, phase: "invoke" });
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

function LocalApp() {
  const [definition, setDefinition] = useState<AppDefinition>();
  const [people, setPeople] = useState<Identity[]>([]);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [error, setError] = useState("");
  const client = useMemo(() => identity ? clientFor(identity) : null, [identity]);
  useEffect(() => {
    Promise.all([
      fetch("/assets/definition.json").then((response) => response.json()),
      fetch("/assets/actors.json").then((response) => response.json()),
      fetch("/api/session").then((response) => response.json()),
    ]).then(([doc, actors, session]) => {
      setDefinition(doc);
      setPeople(actors);
      setIdentity(session.actor);
    }).catch(() => setError("Unable to load the local app"));
  }, []);
  async function signIn(actor: string) {
    setError("");
    try {
      const result = await post("/api/local-session", { actor });
      if (result.status !== "succeeded") throw new Error("actor refused");
      const session = await fetch("/api/session").then((response) => response.json());
      setIdentity(session.actor);
    } catch {
      setError("Unable to switch local actor");
    }
  }
  return <>
    <label>Local actor{" "}
      <select value={identity?.id ?? ""} onChange={(event) => void signIn(event.currentTarget.value)}>
        <option value="" disabled>Choose a person</option>
        {people.map((person) => <option key={person.id} value={person.id}>{person.name} ({person.roles.join(", ")})</option>)}
      </select>
    </label>
    {error && <p role="alert">{error}</p>}
    {definition && client && <AppView key={identity?.id} definition={definition} client={client} />}
  </>;
}

createRoot(document.getElementById("app")!).render(<LocalApp />);
