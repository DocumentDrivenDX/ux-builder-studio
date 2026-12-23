/* A board region: a record's rows as cards in columns by a field's value (a
   pipeline by stage, work by status; board-data.ts says what is shown). A
   card's title opens its row (the region's rowLink). With a move placement,
   the cards the person may run it on move by dragging or by their "Move to"
   menu, so dragging is never the only way; the placement runs quietly with
   move.to, move.from and the card's row in scope, and a refusal says why
   while the card stays where it was. Below the medium size class one column
   shows at a time, with tabs. */
import { useMemo } from "react";
import { Skeleton, useToast } from "@ux-builder/ui";
import { Board, StatePanel } from "@ux-builder/ui/patterns";
import { hrefOf, useApp } from "../context";
import { useActions } from "../actions";
import { renderResolved } from "../cells";
import { boardOf, type BoardCard, type BoardMove } from "../board-data";
import { resolveNavigate, text, type Scope } from "../runtime";
import type { Region } from "../definition";

export function BoardRegion({ region, scope, screenKey, title }: { region: Region; scope: Scope; screenKey?: string; title: string }) {
  const { rt, loading, navigate } = useApp();
  const { perform } = useActions();
  const toast = useToast();
  const data = useMemo(() => (loading ? null : boardOf(rt, region, scope)), [rt, region, scope, loading]);

  if (loading) return <div aria-busy="true"><Skeleton lines={4} /></div>;
  if (!data) return null;
  if (!data.cards.length) {
    return (
      <StatePanel kind="empty" title={region.empty ? text(region.empty.title, scope) : "Nothing here yet"}>
        {region.empty?.message ? <p>{text(region.empty.message, scope)}</p> : undefined}
      </StatePanel>
    );
  }

  const byId = new Map(data.cards.map((c) => [c.id, c]));
  const valueOf = new Map(data.columns.map((c) => [c.id, c.value]));
  const linkOf = (c: BoardCard) => (region.rowLink ? resolveNavigate(region.rowLink, { ...scope, row: c.row }) : undefined);

  const move = async (card: { id: string }, to: string) => {
    const c = byId.get(card.id);
    if (!region.move || !c) return;
    const vars: BoardMove = { to: valueOf.get(to) ?? null, from: valueOf.get(c.column) ?? null };
    const done = await perform(region.move, { scope: { ...scope, row: c.row, move: vars }, row: c.row, screenKey }, { quiet: true, undo: "Moved" });
    if ("ok" in done && !done.ok) toast.show({ message: done.message });
  };
  const open = (card: { id: string }) => {
    const c = byId.get(card.id);
    const to = c && linkOf(c);
    if (to) navigate(to);
  };

  const cards = data.cards.map((c) => {
    const to = linkOf(c);
    return {
      id: c.id,
      title: c.title,
      status: c.column,
      href: to ? hrefOf(to) : undefined,
      movable: c.movable,
      content: c.facts.length ? (
        <dl className="app-rt-board__facts">
          {c.facts.map((f, i) => (
            <div key={i} className="app-rt-board__fact"><dt>{f.label}</dt><dd>{renderResolved(f.value)}</dd></div>
          ))}
        </dl>
      ) : undefined,
    };
  });
  const more = Object.entries(data.more);
  return (
    <div className="app-rt-board">
      <Board label={title || `By ${data.fieldTitle.toLowerCase()}`} columns={data.columns.map((c) => ({ id: c.id, title: c.title }))} cards={cards}
        onMove={region.move ? move : undefined} onOpen={region.rowLink ? open : undefined} />
      {more.length ? (
        <p className="app-rt-board__more">
          {more.map(([col, n]) => `${n} more in ${data.columns.find((c) => c.id === col)?.title ?? col}`).join("; ")} not shown.
        </p>
      ) : null}
    </div>
  );
}
