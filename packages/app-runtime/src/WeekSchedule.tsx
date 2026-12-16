/* A week as a time grid: a column per day, Monday to Sunday, hour rows, and
   each event a block placed and sized by its start and end. @ux-builder/ui's
   Calendar lists a week's events but has no time grid, so the renderer draws
   this one from plain elements styled with role tokens (runtime.css).

   - Events are buttons, in reading order (day by day, by start time), each
     inside its day's section, which is labelled by the day's heading.
   - Overlapping events share their day's width side by side.
   - Colour is never the only signal: the colour's meaning is in the legend
     and in each event's accessible name.
   - The grid shows as many days as fit its own width (not the window's): a
     week, three days, or one day, with previous and next to move along.
   - A movable event (onMove, event.movable) can be dragged to another time or
     day, and its bottom edge dragged to change its end, snapping to the step;
     on a touch screen, touch and hold first. From the keyboard: arrow keys
     move it (up and down a step, left and right a day), Shift with up or down
     changes its end, Enter saves and Escape cancels. A refused change puts
     the event back. The arithmetic is in time-grid.ts.
   - Times are wall-clock values stored as UTC ("…T09:00:00Z" is 9:00 for
     everyone), so every day boundary and label is computed in UTC. */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button, Icon } from "@ux-builder/ui";
import { formatClock } from "./format";
import { startOfWeek, weekRangeLabel } from "./week-grid";
import {
  addDays, canResize, columnAt, dayOf, daysFor, dragSpan, firstDay, inView, keySpan, minuteAt, minutesOf, MOVE_KEYS, rangeLabel, sameDay, sameSpan, stepOf,
  type Span,
} from "./time-grid";
import { useWidth } from "./use-width";

export interface ScheduleEvent {
  id: string;
  start: Date;
  end: Date;
  label: string;
  detail?: string;
  /** The colour: 1 to 8, one of the theme's --piq-color-series-N. */
  series?: number;
  /** What the colour stands for, for the accessible name. */
  seriesLabel?: string;
  /** The person may move this event (and change its end, when it starts and ends on one day). Needs onMove. */
  movable?: boolean;
}

export interface WeekScheduleProps {
  events: ScheduleEvent[];
  /** The clock the app runs at: the first week shown is the one containing it, and its day is marked Today. */
  today: Date;
  /** The hours shown, [from, to); widened to fit any event shown. Default 8 to 18. */
  hours?: { from?: number; to?: number };
  /** Called when an event is chosen. */
  onSelect?(event: ScheduleEvent): void;
  /** Save a moved or resized event (span: its new start and end). Resolves whether it was saved; false puts it back. */
  onMove?(event: ScheduleEvent, span: Span, kind: "move" | "resize"): Promise<boolean>;
  /** The minutes a moved event snaps to. Default 15. */
  step?: number;
  /** The accessible name of the schedule. */
  label: string;
  /** Colour key: what each series colour stands for. */
  colors?: Array<{ series: number; label: string }>;
  /** Extra legend lines. */
  legend?: Array<{ label: string; description?: string }>;
  /** Shown instead of the grid when the days shown have no events. */
  empty?: ReactNode;
  className?: string;
}

const MAX_SERIES = 8;
/** How long a finger rests on an event before it can be dragged (so a swipe still scrolls). */
const HOLD_MS = 400;

export { startOfWeek, weekRangeLabel };

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

interface Placed {
  event: ScheduleEvent;
  top: number; // minutes from midnight
  length: number; // minutes
  lane: number;
  lanes: number;
}

/* Events of one day, clipped to the day (minutes from midnight), with side-by-side lanes for overlaps. */
function placeDay(events: ScheduleEvent[], day: Date): Placed[] {
  const next = addDays(day, 1);
  const parts = events
    .filter((e) => e.start < next && e.end > day)
    .map((e) => {
      const s = Math.max(0, minutesOf(e.start < day ? day : e.start, day));
      const t = Math.min(1440, minutesOf(e.end > next ? next : e.end, day));
      return { event: e, s, t: Math.max(t, Math.min(1440, s + 15)) };
    })
    .sort((a, b) => a.s - b.s || b.t - a.t);
  // Group overlapping runs; inside a run, give each event the first free lane.
  const out: Placed[] = [];
  let run: Array<{ p: Placed; t: number }> = [];
  let runEnd = -Infinity;
  const flush = () => {
    const lanes = run.reduce((n, x) => Math.max(n, x.p.lane + 1), 0);
    for (const x of run) x.p.lanes = lanes;
    run = [];
  };
  for (const x of parts) {
    if (x.s >= runEnd) { flush(); runEnd = -Infinity; }
    const busy = new Set(run.filter((r) => r.t > x.s).map((r) => r.p.lane));
    let lane = 0;
    while (busy.has(lane)) lane++;
    const p: Placed = { event: x.event, top: x.s, length: x.t - x.s, lane, lanes: 1 };
    run.push({ p, t: x.t });
    out.push(p);
    runEnd = Math.max(runEnd, x.t);
  }
  flush();
  return out;
}

const seriesStyle = (n?: number): CSSProperties | undefined =>
  n ? ({ "--app-rt-series": `var(--piq-color-series-${((n - 1) % MAX_SERIES) + 1})` } as CSSProperties) : undefined;

const timeRange = (e: Span) => `${formatClock(e.start)}–${formatClock(e.end)}`;
const spanWords = (s: Span) => `${longDay.format(s.start)}, ${timeRange(s)}`;

/** A change on its way: where the event shows while it is dragged or moved by keys, and while it saves. */
interface Draft extends Span {
  id: string;
  kind: "move" | "resize";
  via: "pointer" | "keyboard";
  saving?: boolean;
}

/** A pointer pressed on an event (or its bottom edge); started once it has moved far enough (or, by touch, been held). */
interface Drag {
  id: string;
  kind: "move" | "resize";
  pointerId: number;
  x0: number;
  y0: number;
  col0: number;
  span: Span;
  hold: boolean;
  started: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

export function WeekSchedule({ events, today, hours, onSelect, onMove, step: stepProp, label, colors = [], legend = [], empty, className }: WeekScheduleProps) {
  const root = useRef<HTMLDivElement>(null);
  const width = useWidth(root);
  const count = daysFor(width);
  const ids = useId();
  const step = stepOf(stepProp);
  const [focus, setFocus] = useState(() => dayOf(today));
  const first = firstDay(focus, count);
  const firstTime = first.getTime();
  const days = useMemo(() => Array.from({ length: count }, (_, i) => addDays(new Date(firstTime), i)), [firstTime, count]);
  const after = addDays(first, count);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [said, setSaid] = useState("");

  const byId = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const shown = useMemo(() => (draft ? events.map((e) => (e.id === draft.id ? { ...e, start: draft.start, end: draft.end } : e)) : events), [events, draft]);
  const inRange = useMemo(() => shown.filter((e) => e.start < after && e.end > first).sort((a, b) => a.start.getTime() - b.start.getTime()), [shown, firstTime, count]); // eslint-disable-line react-hooks/exhaustive-deps

  // The hours shown: the configured span, widened to fit the events shown.
  const perDay = useMemo(() => days.map((d) => placeDay(inRange, d)), [days, inRange]);
  let from = Math.max(0, Math.min(23, hours?.from ?? 8));
  let to = Math.max(from + 1, Math.min(24, hours?.to ?? 18));
  for (const p of perDay.flat()) {
    from = Math.min(from, Math.floor(p.top / 60));
    to = Math.max(to, Math.ceil((p.top + p.length) / 60));
  }
  const fromMin = from * 60, toMin = to * 60, span = toMin - fromMin;
  const hourList = Array.from({ length: to - from }, (_, i) => from + i);
  const isCurrent = inView(today, first, count);
  const canMove = !!onMove;

  /* ---------- moving ---------- */

  // What the window listeners and the async save read: the latest render's values.
  const live = useRef({ events, byId, count, fromMin, toMin, step, onMove, first });
  live.current = { events, byId, count, fromMin, toMin, step, onMove, first };
  const dayEls = useRef<Array<HTMLElement | null>>([]);
  const drag = useRef<Drag | null>(null);
  const swallowClick = useRef(false);
  const refocus = useRef<string | null>(null);

  const save = async (id: string, next: Span, kind: "move" | "resize", via: Draft["via"]) => {
    const { byId: known, onMove: move } = live.current;
    const ev = known.get(id);
    if (!ev || !move || sameSpan(next, ev)) { setDraft(null); return; }
    setDraft({ id, ...next, kind, via, saving: true });
    let ok = false;
    try { ok = await move(ev, next, kind); } finally { setDraft(null); }
    setSaid(ok ? `${ev.label}: ${spanWords(next)}` : `${ev.label} was not moved`);
  };

  // Window listeners for one drag at a time, made once; they read the latest values through refs.
  const pointer = useMemo(() => {
    const columns = () => dayEls.current.slice(0, live.current.count).map((el) => el?.getBoundingClientRect() ?? null);
    const spanAt = (d: Drag, x: number, y: number): Span => {
      const { fromMin: lo, toMin: hi, step: s } = live.current;
      const rects = columns();
      const r = rects[d.col0] ?? rects.find(Boolean);
      const at = (yy: number) => (r ? minuteAt(yy, r.top, r.height, lo, hi) : lo);
      const col = columnAt(x, rects.map((c) => (c ? { left: c.left, right: c.right } : { left: Infinity, right: Infinity })));
      return dragSpan(d.span, d.kind, { columns: col - d.col0, minutes: at(y) - at(d.y0) }, s, { lo, hi });
    };
    const begin = (d: Drag) => {
      d.started = true;
      setSaid("");
      setDraft({ id: d.id, ...d.span, kind: d.kind, via: "pointer" });
    };
    const stop = () => {
      const d = drag.current;
      if (d?.timer) clearTimeout(d.timer);
      drag.current = null;
      window.removeEventListener("pointermove", onMoveEvt);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("keydown", onKey, true);
    };
    const swallow = () => { swallowClick.current = true; setTimeout(() => { swallowClick.current = false; }, 0); };
    function onMoveEvt(e: PointerEvent) {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      if (!d.started) {
        const far = Math.hypot(e.clientX - d.x0, e.clientY - d.y0);
        if (d.hold) { if (far > 8) stop(); return; } // a swipe, not a hold: let it scroll
        if (far < 4) return;
        begin(d);
      }
      setDraft({ id: d.id, ...spanAt(d, e.clientX, e.clientY), kind: d.kind, via: "pointer" });
    }
    function onUp(e: PointerEvent) {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      stop();
      if (!d.started) return; // a click
      swallow();
      void save(d.id, spanAt(d, e.clientX, e.clientY), d.kind, "pointer");
    }
    function onCancel(e: PointerEvent) {
      const d = drag.current;
      if (!d || e.pointerId !== d.pointerId) return;
      stop();
      if (d.started) setDraft(null);
    }
    function onTouchMove(e: TouchEvent) {
      if (drag.current?.started && e.cancelable) e.preventDefault(); // dragging, not scrolling
    }
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.key !== "Escape" || !drag.current?.started) return;
      e.preventDefault();
      e.stopPropagation();
      stop();
      swallow();
      setDraft(null);
      setSaid("Move cancelled");
    }
    const down = (e: ReactPointerEvent, ev: ScheduleEvent, kind: "move" | "resize") => {
      if (drag.current || !e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
      const rects = columns();
      const d: Drag = {
        id: ev.id, kind, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY,
        col0: columnAt(e.clientX, rects.map((c) => (c ? { left: c.left, right: c.right } : { left: Infinity, right: Infinity }))),
        span: { start: ev.start, end: ev.end },
        hold: e.pointerType === "touch" && kind === "move",
        started: false,
      };
      drag.current = d;
      if (d.hold) d.timer = setTimeout(() => { if (drag.current === d) begin(d); }, HOLD_MS);
      window.addEventListener("pointermove", onMoveEvt);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("touchmove", onTouchMove, { passive: false });
      window.addEventListener("keydown", onKey, true);
    };
    return { down, stop };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => pointer.stop(), [pointer]);

  // A moved event can land in another day's column (a new element): keep the keyboard on it.
  useLayoutEffect(() => {
    const id = refocus.current;
    if (!id) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(id)}"]`);
    if (el && document.activeElement !== el) el.focus();
    if (!draft || draft.id !== id) refocus.current = null;
  });

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, ev: ScheduleEvent) => {
    const current = draft && draft.id === ev.id ? draft : null;
    if (current?.saving || current?.via === "pointer") {
      if (MOVE_KEYS.has(e.key) || e.key === "Enter") e.preventDefault();
      return;
    }
    if (e.key === "Escape") {
      if (!current) return;
      e.preventDefault();
      e.stopPropagation();
      setDraft(null);
      setSaid("Move cancelled");
      return;
    }
    if (e.key === "Enter") {
      if (!current) return;
      e.preventDefault();
      refocus.current = ev.id;
      void save(ev.id, current, current.kind, "keyboard");
      return;
    }
    if (!MOVE_KEYS.has(e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const from_ = current ?? ev;
    const next = keySpan(from_, e.key, e.shiftKey, step, canResize(from_));
    if (!next) return;
    const kind = next.span.start.getTime() !== ev.start.getTime() ? "move" : "resize";
    refocus.current = ev.id;
    setDraft({ id: ev.id, ...next.span, kind, via: "keyboard" });
    if (!inView(next.span.start, first, count)) setFocus(dayOf(next.span.start));
    setSaid(`${spanWords(next.span)}. Enter to save, Escape to cancel.`);
  };

  const onBlur = (ev: ScheduleEvent) => {
    if (!draft || draft.id !== ev.id || draft.via !== "keyboard" || draft.saving) return;
    // Focus that leaves the event (not its own move into another column) cancels the move.
    requestAnimationFrame(() => {
      const a = document.activeElement;
      if (a instanceof HTMLElement && a.dataset.eventId === ev.id) return;
      setDraft((d) => (d && d.id === ev.id && d.via === "keyboard" && !d.saving ? null : d));
      setSaid("Move cancelled");
    });
  };

  /* ---------- the view ---------- */

  const eventName = (e: ScheduleEvent, day?: Date) =>
    [...new Set([day ? longDay.format(day) : undefined, timeRange(e), e.label, e.detail, e.seriesLabel].filter(Boolean))].join(", ");

  const unit = count === 7 ? "week" : count === 1 ? "day" : `${count} days`;
  const toolbar = (
    <div className="app-rt-week__toolbar">
      <p className="app-rt-week__range" aria-live="polite" id={`${ids}-range`}>
        {rangeLabel(first, count)}
        {isCurrent && count === 7 && <span className="app-rt-week__badge">This week</span>}
      </p>
      <div className="app-rt-week__nav">
        <Button variant="secondary" size="sm" aria-label={`Previous ${unit}`} onClick={() => setFocus(addDays(first, -count))}><Icon name="chevron-left" /></Button>
        <Button variant="secondary" size="sm" disabled={count === 7 ? isCurrent : sameDay(first, today)} onClick={() => setFocus(dayOf(today))}>{count === 7 ? "This week" : "Today"}</Button>
        <Button variant="secondary" size="sm" aria-label={`Next ${unit}`} onClick={() => setFocus(addDays(first, count))}><Icon name="chevron-right" /></Button>
      </div>
    </div>
  );

  const anyMovable = canMove && inRange.some((e) => byId.get(e.id)?.movable);
  const key = (colors.length > 0 || legend.length > 0 || anyMovable) && (
    <div className="app-rt-week__legend">
      {colors.length > 0 && (
        <ul className="app-rt-week__key" aria-label="Colour key">
          {colors.map((c) => (
            <li key={c.series} className="app-rt-week__key-item" style={seriesStyle(c.series)}>
              <span className="app-rt-week__swatch" aria-hidden="true" />
              {c.label}
            </li>
          ))}
        </ul>
      )}
      {legend.map((l, i) => (
        <p key={i} className="app-rt-week__note"><strong>{l.label}</strong>{l.description ? ` ${l.description}` : null}</p>
      ))}
      {anyMovable && <p className="app-rt-week__note">Drag an event to move it, or its bottom edge to change when it ends. On a touch screen, touch and hold first.</p>}
    </div>
  );

  let body: ReactNode;
  if (!inRange.length) {
    body = empty;
  } else {
    const nowMin = isCurrent ? minutesOf(today, dayOf(today)) : -1;
    body = (
      <div className="app-rt-week__grid" data-days={count} style={{ "--app-rt-hours": String(to - from), "--app-rt-days": String(count) } as CSSProperties}>
        <div className="app-rt-week__corner" aria-hidden="true" />
        {days.map((d, i) => (
          <h3 key={i} id={`${ids}-d${i}`} className="app-rt-week__dayhead" data-today={sameDay(d, today) || undefined}>
            <span className="app-rt-week__weekday">{weekday.format(d)}</span>
            <span className="app-rt-week__date">{d.getUTCDate()}</span>
            {sameDay(d, today) && <span className="app-rt-week__badge">Today</span>}
          </h3>
        ))}
        <div className="app-rt-week__gutter" aria-hidden="true">
          {hourList.map((h) => <span key={h} className="app-rt-week__hour">{`${String(h).padStart(2, "0")}:00`}</span>)}
        </div>
        {days.map((d, i) => {
          const placed = perDay[i];
          const today_ = sameDay(d, today);
          return (
            <section key={i} ref={(el) => { dayEls.current[i] = el; }} className="app-rt-week__day" aria-labelledby={`${ids}-d${i}`} data-today={today_ || undefined}>
              {hourList.map((h) => <span key={h} className="app-rt-week__slot" aria-hidden="true" />)}
              {today_ && nowMin >= fromMin && nowMin <= toMin && (
                <span className="app-rt-week__now" style={{ top: `${((nowMin - fromMin) / span) * 100}%` }} aria-hidden="true" />
              )}
              {placed.length > 0 && (
                <ul className="app-rt-week__events">
                  {placed.map((p) => {
                    const original = byId.get(p.event.id) ?? p.event;
                    const movable = canMove && !!original.movable;
                    const mine = draft?.id === p.event.id ? draft : null;
                    // The bottom edge is the event's end only in the column where it ends.
                    const endsHere = minutesOf(p.event.end, d) <= 1440;
                    return (
                      <li key={p.event.id} className="app-rt-week__slotted" data-moving={mine ? (mine.saving ? "saving" : "yes") : undefined}
                        style={{ top: `${((p.top - fromMin) / span) * 100}%`, height: `${(p.length / span) * 100}%`, left: `${(p.lane / p.lanes) * 100}%`, width: `${100 / p.lanes}%` }}>
                        <button type="button" className="app-rt-week__event" style={seriesStyle(p.event.series)} data-short={p.length < 45 || undefined}
                          data-event-id={p.event.id} data-movable={movable || undefined}
                          aria-label={eventName(p.event, d)} aria-describedby={movable ? `${ids}-howto` : undefined}
                          onClick={() => { if (swallowClick.current || mine) return; onSelect?.(original); }}
                          onPointerDown={movable ? (e) => pointer.down(e, original, "move") : undefined}
                          onKeyDown={movable ? (e) => onKeyDown(e, original) : undefined}
                          onBlur={movable ? () => onBlur(original) : undefined}
                          onContextMenu={movable ? (e) => { if (drag.current) e.preventDefault(); } : undefined}>
                          <span className="app-rt-week__event-label">{p.event.label}</span>
                          <span className="app-rt-week__event-time">{timeRange(p.event)}</span>
                          {p.event.detail && <span className="app-rt-week__event-detail">{p.event.detail}</span>}
                        </button>
                        {movable && endsHere && canResize(original) && (
                          <span className="app-rt-week__resize" aria-hidden="true" onPointerDown={(e) => pointer.down(e, original, "resize")} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div ref={root} role="group" aria-label={label} className={`app-rt-week${className ? ` ${className}` : ""}`} data-days={count}>
      {toolbar}
      {body}
      {inRange.length > 0 && key}
      {canMove && (
        <>
          <p id={`${ids}-howto`} hidden>
            {`To move it, use the arrow keys: up and down by ${step} minutes, left and right by a day. Shift with up or down changes when it ends. Enter saves, Escape cancels.`}
          </p>
          <p className="piq-visually-hidden" aria-live="polite">{said}</p>
        </>
      )}
    </div>
  );
}
