import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import "@ux-builder/tokens/themes/plain.css";
import "@ux-builder/ui/ui.css";
import "@ux-builder/ui/patterns.css";
import "./runtime.css";
import { AppView } from "./AppView";
import type { AppDefinition, Identity } from "./contract";
import { useAddress } from "./address";
import { clientFor, post } from "./batten-client";

function LocalApp() {
  const [definition, setDefinition] = useState<AppDefinition>();
  const [people, setPeople] = useState<Identity[]>([]);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [error, setError] = useState("");
  const { location, onLocationChange, home } = useAddress();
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
      home();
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
    {definition && client && <AppView key={identity?.id} definition={definition} client={client} location={location} onLocationChange={onLocationChange} />}
  </>;
}

createRoot(document.getElementById("app")!).render(<LocalApp />);
