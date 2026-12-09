/* A person's messages from an app (its notify steps, delivered by the studio:
   server/notifications.ts), shown above the app where they use it. On the
   draft it is the inbox of the sample person the preview is signed in as; on
   a release, the signed-in person's own. New messages show in full, so a
   person (and the App Expert reading the preview) sees what arrived; older
   ones are a click away. */
import { useEffect, useState } from "react";
import { Button } from "../agent/generated/bound/ux-builder-ui";
import { api, onChange, type InboxMessage } from "../api";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function Inbox({ appId, live, as }: { appId: string; live: boolean; as?: string }) {
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [unread, setUnread] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let current = true;
    const load = () => api.inbox(appId, { live, as }).then((r) => { if (current) { setMessages(r.messages); setUnread(r.unread); } }, () => {});
    void load();
    const off = onChange((e) => { if (e.appId === appId && (e.kind === "inbox" || e.kind === (live ? "live" : "data"))) void load(); });
    return () => { current = false; off(); };
  }, [appId, live, as]);
  if (!messages.length) return null;
  const shown = all ? messages : messages.filter((m) => !m.readAt).slice(0, 5);
  const read = () => api.inboxRead(appId, { live, as }).then(() => { setUnread(0); setMessages((ms) => ms.map((m) => ({ ...m, readAt: m.readAt ?? new Date().toISOString() }))); }, () => {});
  return (
    <section className="inbox" aria-label="Inbox">
      <div className="inbox__head">
        <strong>{unread ? `Inbox: ${unread} new message${unread === 1 ? "" : "s"}` : `Inbox (${messages.length})`}</strong>
        {unread ? <Button variant="text" size="sm" onClick={read} agent={{ id: "inbox.mark-read", description: "Mark the inbox's new messages read, for the sample person the preview shows" }}>Mark as read</Button> : null}
        <Button variant="text" size="sm" onClick={() => setAll(!all)} agent={{ id: "inbox.show-all", description: "Show every inbox message, or only the new ones" }}>{all ? "Show new only" : `Show all (${messages.length})`}</Button>
      </div>
      {shown.length ? (
        <ul className="inbox__list">
          {shown.map((m) => (
            <li key={m.id} className={`inbox__item${m.readAt ? "" : " inbox__item--new"}`}>
              <p className="inbox__subject">{m.subject ?? m.sender ?? "Message"}</p>
              <p className="inbox__body">{m.body}</p>
              <p className="studio-meta">{[m.sender ? `From ${m.sender}` : null, when(m.sentAt)].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
