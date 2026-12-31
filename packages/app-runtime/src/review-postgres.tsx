/* The page of an app put up for review on its sample data: whoever signs in chooses which
   sample person to use it as (packages/app-host-python/src/app_host/review.py answers as them). */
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

// Put in when the page is bundled: Batten serves the definition without its samples.
declare const REVIEW_PEOPLE: Identity[];
const KEPT = "review_as";

function ReviewApp() {
  const [definition, setDefinition] = useState<AppDefinition>();
  const [person, setPerson] = useState(() => REVIEW_PEOPLE.find((p) => p.id === sessionStorage.getItem(KEPT)) ?? REVIEW_PEOPLE[0]);
  const [error, setError] = useState("");
  const { location, onLocationChange, home } = useAddress();
  const client = useMemo(() => clientFor(person, true), [person]);
  useEffect(() => {
    fetch("/assets/definition.json")
      .then((response) => response.ok ? response.json() : Promise.reject(new Error(response.status === 403 ? "Access denied" : "Unable to load the application")))
      .then(setDefinition)
      .catch((problem: Error) => setError(problem.message));
  }, []);
  function choose(id: string) {
    const next = REVIEW_PEOPLE.find((p) => p.id === id);
    if (!next) return;
    sessionStorage.setItem(KEPT, id);
    home();
    setPerson(next);
  }
  return <>
    <div className="review-bar"><label>Review as{" "}
      <select value={person.id} onChange={(event) => choose(event.currentTarget.value)}>
        {REVIEW_PEOPLE.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.roles.join(", ")})</option>)}
      </select>
    </label>
    <span>Sample data, shared by every reviewer</span></div>
    {error && <p role="alert">{error}</p>}
    {!error && !definition && <p role="status">Loading application…</p>}
    {definition && <AppView key={person.id} definition={definition} client={client} location={location} onLocationChange={onLocationChange} />}
  </>;
}

createRoot(document.getElementById("app")!).render(<ReviewApp />);
