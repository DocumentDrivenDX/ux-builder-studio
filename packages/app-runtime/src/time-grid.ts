/* The schedule's time grid without React: how many days fit a width, which
   days are shown, and moving or resizing an event (by pointer or keyboard),
   snapped to a step of minutes. The schedule on screen (WeekSchedule.tsx and
   regions/ScheduleRegion.tsx) reads all of its arithmetic from here, so it can
   be tested on its own.

   Times are wall-clock values stored as UTC ("…T09:00:00Z" is 9:00 for
   everyone), so every day boundary is computed in UTC. */
import { startOfWeek, weekRangeLabel } from "./week-grid";

const MINUTE = 6e4;

/** The minutes events snap to when a region declares no step. */
export const DEFAULT_STEP = 15;

/** A region's step as a usable number of minutes: a whole number from 1 to 240, default 15. */
export function stepOf(step: unknown): number {
  const n = typeof step === "number" && Number.isFinite(step) ? Math.round(step) : DEFAULT_STEP;
  return Math.min(240, Math.max(1, n));
}

/** Midnight (UTC) of the day of `d`. */
export const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const addDays = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
export const sameDay = (a: Date, b: Date) => dayOf(a).getTime() === dayOf(b).getTime();
/** Minutes from `day` (a midnight) to `d`. */
export const minutesOf = (d: Date, day: Date) => (d.getTime() - day.getTime()) / MINUTE;

export const snapMinutes = (minutes: number, step: number) => Math.round(minutes / step) * step;

export interface Span {
  start: Date;
  end: Date;
}

export const sameSpan = (a: Span, b: Span) => a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();

/** The minutes of a day a change may use, [lo, hi]: the hours shown while dragging, the whole day from the keyboard. */
export interface Bounds {
  lo: number;
  hi: number;
}

export const WHOLE_DAY: Bounds = { lo: 0, hi: 1440 };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Move a span by whole days and some minutes: its start lands on the step
 * (counted from midnight), its length is kept, and it stays inside the day's
 * bounds when it fits in them.
 */
export function moveSpan(span: Span, days: number, minutes: number, step: number, bounds: Bounds = WHOLE_DAY): Span {
  const length = span.end.getTime() - span.start.getTime();
  // The day it moves to is its own day plus `days`; minutes never carry it into another day when it fits in the bounds.
  const day = addDays(dayOf(span.start), days);
  let m = snapMinutes(minutesOf(span.start, dayOf(span.start)) + minutes, step);
  const lengthMin = length / MINUTE;
  if (lengthMin <= bounds.hi - bounds.lo) m = clamp(m, bounds.lo, bounds.hi - lengthMin);
  const start = new Date(day.getTime() + m * MINUTE);
  return { start, end: new Date(start.getTime() + length) };
}

/** Whether a span's end can be dragged: it starts and ends on the same day (or ends at that day's midnight). */
export function canResize(span: Span): boolean {
  const day = dayOf(span.start);
  return span.end > span.start && minutesOf(span.end, day) <= 1440;
}

/**
 * Move a span's end by some minutes: it lands on the step, at least one step
 * after the start, and no later than the bounds of the start's day.
 */
export function resizeSpan(span: Span, minutes: number, step: number, bounds: Bounds = WHOLE_DAY): Span {
  const day = dayOf(span.start);
  const startMin = minutesOf(span.start, day);
  const least = startMin + step;
  const most = Math.max(least, bounds.hi);
  const m = clamp(snapMinutes(minutesOf(span.end, day) + minutes, step), least, most);
  return { start: span.start, end: new Date(day.getTime() + m * MINUTE) };
}

/** The minute of the day at a pointer's y in a day column showing [fromMin, toMin), within the column. */
export function minuteAt(y: number, top: number, height: number, fromMin: number, toMin: number): number {
  if (height <= 0) return fromMin;
  return fromMin + clamp((y - top) / height, 0, 1) * (toMin - fromMin);
}

/** The column under a pointer's x: the one containing it, else the nearest. */
export function columnAt(x: number, columns: Array<{ left: number; right: number }>): number {
  let best = 0;
  let bestDistance = Infinity;
  columns.forEach((c, i) => {
    const distance = x < c.left ? c.left - x : x > c.right ? x - c.right : 0;
    if (distance < bestDistance) { best = i; bestDistance = distance; }
  });
  return best;
}

/** What a pointer drag has done to a span so far: moved (by columns and minutes) or resized (by minutes). */
export function dragSpan(
  span: Span,
  kind: "move" | "resize",
  drag: { columns: number; minutes: number },
  step: number,
  bounds: Bounds,
): Span {
  return kind === "resize" ? resizeSpan(span, drag.minutes, step, bounds) : moveSpan(span, drag.columns, drag.minutes, step, bounds);
}

export type MoveKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";
export const MOVE_KEYS: ReadonlySet<string> = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);

/**
 * A key's change to a span: up and down move it a step, left and right a day;
 * with Shift, up and down move its end a step (left and right do nothing).
 * null when the key changes nothing.
 */
export function keySpan(span: Span, key: string, shift: boolean, step: number, resizable = true): { span: Span; kind: "move" | "resize" } | null {
  if (!MOVE_KEYS.has(key)) return null;
  if (shift) {
    if (!resizable || (key !== "ArrowUp" && key !== "ArrowDown")) return null;
    const next = resizeSpan(span, key === "ArrowUp" ? -step : step, step);
    return sameSpan(next, span) ? null : { span: next, kind: "resize" };
  }
  const next = key === "ArrowUp" || key === "ArrowDown"
    ? moveSpan(span, 0, key === "ArrowUp" ? -step : step, step)
    : moveSpan(span, key === "ArrowLeft" ? -1 : 1, 0, step);
  return sameSpan(next, span) ? null : { span: next, kind: "move" };
}

/** What a move placement's bindings read as move.*: the new start and end, its day, and its length. */
export interface MoveVars {
  start: string;
  end: string;
  /** The new start's day, YYYY-MM-DD. */
  day: string;
  minutes: number;
  hours: number;
  /** move: the event was moved; resize: only its end changed. */
  kind: "move" | "resize";
}

export function moveVars(span: Span, kind: "move" | "resize"): MoveVars {
  const minutes = Math.round((span.end.getTime() - span.start.getTime()) / MINUTE);
  return {
    start: span.start.toISOString(),
    end: span.end.toISOString(),
    day: span.start.toISOString().slice(0, 10),
    minutes,
    hours: Math.round((minutes / 60) * 100) / 100,
    kind,
  };
}

/* ---------- the days shown ---------- */

/** How many days the time grid shows in a width: a week, three days, or one. */
export function daysFor(width: number | null): 1 | 3 | 7 {
  if (width == null) return 7;
  if (width < 440) return 1;
  if (width < 640) return 3;
  return 7;
}

/** The first day shown when `focus` is in view: a week starts on Monday; fewer days start on the focus day. */
export const firstDay = (focus: Date, days: number) => (days === 7 ? startOfWeek(focus) : dayOf(focus));

const longDay = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const monthDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const monthDayYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The days shown, as words: "Tuesday 15 December 2026", "15–17 Dec 2026", or a week's range. */
export function rangeLabel(first: Date, days: number): string {
  if (days === 7) return weekRangeLabel(first);
  if (days === 1) return `${longDay.format(first)} ${first.getUTCFullYear()}`;
  const last = addDays(first, days - 1);
  if (first.getUTCMonth() === last.getUTCMonth() && first.getUTCFullYear() === last.getUTCFullYear()) return `${first.getUTCDate()}–${monthDayYear.format(last)}`;
  return `${first.getUTCFullYear() === last.getUTCFullYear() ? monthDay.format(first) : monthDayYear.format(first)} – ${monthDayYear.format(last)}`;
}

/** Is `d`'s day among the `days` days from `first`? */
export const inView = (d: Date, first: Date, days: number) => {
  const t = dayOf(d).getTime();
  return t >= first.getTime() && t < addDays(first, days).getTime();
};
