/* An app on its own: its definition, its sample people and data, and the design
   system. No studio, no server, no database and no model: the definition's engine
   runs in the page (memoryHost). What an app is checked and audited on, and the
   smallest host an app needs. Its server links the stylesheets as they are published
   (app-audit/src/page.mjs): a bundler rewrites them, and the audit would take the
   rewritten rules for the app restyling the design system.

     ?as=<person id>          one of the app's sample people (default: the first)
     ?appearance=light|dark   instead of the app's own
     #<screen>/<key>          a screen, and its row; without one, the person's home */
import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppView } from "../src/AppView";
import { useAddress } from "../src/address";
import type { AppDefinition, DataClient, Identity } from "../src/contract";
import { memoryHost } from "../src/engine";

const query = new URLSearchParams(window.location.search);
const appearance = (["light", "dark"] as const).find((a) => a === query.get("appearance"));

function StandaloneApp({ definition }: { definition: AppDefinition }) {
  const host = useMemo(() => memoryHost(definition), [definition]);
  const people: Identity[] = definition.extensions["umf.app"]?.samples?.identities ?? [];
  const identity = people.find((p) => p.id === query.get("as")) ?? people[0];
  const client = useMemo<DataClient | null>(() => identity ? {
    identity,
    snapshot: async () => host.snapshot(identity) as ReturnType<DataClient["snapshot"]>,
    run: (action, params) => host.run(identity, action, params),
    history: (q) => host.history(identity, q),
    subscribe: (l) => host.subscribe(l),
  } : null, [host, identity]);
  const { location, onLocationChange } = useAddress();
  if (!client) return <p role="alert">This app has no sample people to open it as.</p>;
  return <AppView definition={definition} client={client} appearance={appearance} location={location} onLocationChange={onLocationChange} />;
}

function Page() {
  const [definition, setDefinition] = useState<AppDefinition>();
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("definition.json").then((r) => (r.ok ? r.json() : Promise.reject(new Error(`definition.json: ${r.status}`)))).then(setDefinition, (e: Error) => setError(e.message));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  return definition ? <StandaloneApp definition={definition} /> : <p role="status">Opening…</p>;
}

createRoot(document.getElementById("app")!).render(<Page />);
