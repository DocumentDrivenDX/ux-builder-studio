/* A queue region: working through what is waiting one item at a time (a
   lead's submitted timesheets, introduction requests to accept), with its
   position, previous and next, and the queue's decisions: approve, reject
   (a comment is always asked, and its bindings read it as reject.comment)
   and assign (to one of the bound parameter's choices, as assign.to). Each
   decision runs its placement on the item's row as a button would, and is
   offered only on the items the person may make it on (queue-data.ts). An
   item that leaves the queue once decided gives way to the next; one that
   stays is stepped past. The item's title opens its row (rowLink). */
import { useEffect, useMemo, useState } from "react";
import { Skeleton } from "@ux-builder/ui";
import { WorkQueue } from "@ux-builder/ui/patterns";
import { hrefOf, useApp } from "../context";
import { useActions } from "../actions";
import { renderResolved } from "../cells";
import { queueOf, type QueueData, type QueueItem } from "../queue-data";
import { actionLabel, resolveNavigate, text, type Scope } from "../runtime";
import type { Placement, Region } from "../definition";

export function QueueRegion({ region, scope, screenKey, title }: { region: Region; scope: Scope; screenKey?: string; title: string }) {
  const { rt, loading, navigate } = useApp();
  const { perform } = useActions();
  const data = useMemo(() => (loading ? null : queueOf(rt, region, scope)), [rt, region, scope, loading]);
  const [pos, setPos] = useState(0);
  const [busy, setBusy] = useState(false);
  // The item just decided and the data it was decided on: once the data changes, step past it if it is still waiting.
  const [decided, setDecided] = useState<{ id: string; on: QueueData } | null>(null);
  useEffect(() => {
    if (!decided || !data || data === decided.on) return;
    const k = data.items.findIndex((i) => i.id === decided.id);
    if (k >= 0 && k + 1 < data.items.length) setPos(k + 1);
    setDecided(null);
  }, [data, decided]);

  if (loading) return <div aria-busy="true"><Skeleton lines={4} /></div>;
  if (!data) return null;

  const byId = new Map(data.items.map((i) => [i.id, i]));
  const linkOf = (i: QueueItem) => (region.rowLink ? resolveNavigate(region.rowLink, { ...scope, row: i.row }) : undefined);
  const decide = async (p: Placement | undefined, item: { id: string }, extra: Partial<Scope>) => {
    const i = byId.get(item.id);
    if (!p || !i || busy) return;
    setBusy(true);
    try {
      const done = await perform(p, { scope: { ...scope, row: i.row, ...extra }, row: i.row, screenKey });
      if (!("ok" in done) || done.ok) setDecided({ id: i.id, on: data });
    } finally {
      setBusy(false);
    }
  };

  const items = data.items.map((i) => {
    const to = linkOf(i);
    return {
      id: i.id,
      title: i.title,
      href: to ? hrefOf(to) : undefined,
      approvable: i.approvable,
      rejectable: i.rejectable,
      assignable: i.assignable,
      content: i.facts.length ? (
        <dl className="app-rt-queue__facts">
          {i.facts.map((f, k) => (
            <div key={k} className="app-rt-queue__fact"><dt>{f.label}</dt><dd>{renderResolved(f.value)}</dd></div>
          ))}
        </dl>
      ) : undefined,
    };
  });
  const index = Math.min(pos, Math.max(items.length - 1, 0));
  return (
    <div className="app-rt-queue">
      <WorkQueue
        title={title || "Review queue"}
        items={items}
        index={index}
        onIndexChange={setPos}
        busy={busy}
        people={data.people}
        approveLabel={region.approve ? actionLabel(rt, region.approve) : undefined}
        rejectLabel={region.reject ? actionLabel(rt, region.reject) : undefined}
        commentLabel={region.comment?.label}
        commentHint={region.comment?.hint}
        onApprove={region.approve ? (item: { id: string }) => decide(region.approve, item, {}) : undefined}
        onReject={region.reject ? (item: { id: string }, comment: string) => decide(region.reject, item, { reject: { comment } }) : undefined}
        onAssign={region.assign ? (item: { id: string }, person: { id: string }) => decide(region.assign, item, { assign: { to: person.id } }) : undefined}
        onOpen={region.rowLink ? (item: { id: string }) => { const i = byId.get(item.id); const to = i && linkOf(i); if (to) navigate(to); } : undefined}
        emptyTitle={region.empty ? text(region.empty.title, scope) : undefined}
        emptyText={region.empty?.message ? text(region.empty.message, scope) : undefined}
      />
      {data.more ? <p className="app-rt-queue__more">{data.more} more waiting after these.</p> : null}
    </div>
  );
}
