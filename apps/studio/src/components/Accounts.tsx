/* The person's own accounts on an app's services (umf.connect oauth2-user):
   which they have connected, connecting one (to the service and back here),
   and disconnecting it. Shown above the released app, only when it has such
   services. */
import { useEffect, useState } from "react";
import { Button } from "../agent/generated/bound/ux-builder-ui";
import { api } from "../api";

export function Accounts({ appId }: { appId: string }) {
  const [list, setList] = useState<Array<{ id: string; title: string; connected: boolean }>>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api.connections(appId).then((r) => setList(r.connections), () => setList([]));
  useEffect(() => { void load(); }, [appId]);
  if (!list.length) return null;
  const back = () => window.location.pathname + window.location.search;
  return (
    <section className="accounts" aria-label="Your accounts">
      <strong>Your accounts</strong>
      <ul className="accounts__list">
        {list.map((c) => (
          <li key={c.id} className="accounts__item">
            <span>{c.title}: {c.connected ? "connected" : "not connected"}</span>
            {c.connected ? (
              <Button variant="text" size="sm" busy={busy === c.id} onClick={async () => { setBusy(c.id); try { await api.disconnect(appId, c.id); await load(); } finally { setBusy(null); } }}
                agent={{ nonAgent: "disconnecting one's own account from a service is the person's own decision" }}>Disconnect</Button>
            ) : (
              <Button variant="text" size="sm" onClick={() => window.location.assign(api.connectAddress(appId, c.id, back()))}
                agent={{ nonAgent: "connecting one's own account to a service is the person's own decision, and they sign in to it themselves" }}>Connect</Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
