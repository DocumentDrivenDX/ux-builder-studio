import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "@ux-builder/tokens/themes/plain.css";
import "@ux-builder/ui/ui.css";
import "@ux-builder/ui/patterns.css";
import "./runtime.css";
import { AppView } from "./AppView";
import type { AppDefinition, Identity } from "./contract";
import { useAddress } from "./address";
import { clientFor } from "./batten-client";

async function json<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(response.status === 403 ? "Access denied" : "Unable to load the application");
  return response.json();
}

function HostedApp() {
  const [application, setApplication] = useState<{ definition: AppDefinition; actor: Identity }>();
  const [error, setError] = useState("");
  const { location, onLocationChange } = useAddress();
  const actor = application?.actor;
  const client = useMemo(() => actor ? clientFor(actor) : null, [actor]);
  useEffect(() => {
    Promise.all([json<AppDefinition>("/assets/definition.json"), json<{ actor: Identity }>("/api/session")])
      .then(([definition, { actor }]) => setApplication({ definition, actor }))
      .catch((problem: Error) => setError(problem.message));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!application || !client) return <p role="status">Loading application…</p>;
  return <AppView definition={application.definition} client={client} location={location} onLocationChange={onLocationChange} />;
}

createRoot(document.getElementById("app")!).render(<HostedApp />);
