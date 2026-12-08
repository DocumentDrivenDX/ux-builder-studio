/* When a schedule fires (umf.app `schedules`, carried to Batten as
   batten.jobs.schedules/1, CONTRACT-020): a five-field cron expression or an
   ISO 8601 repeating interval, in an IANA time zone.

   The rules are Batten's (docs/helix/guide/developer/jobs.md):
   - cron fields are minute, hour, day of month, month and day of week, with
     numbers, ranges, lists and steps; no names. A cron that restricts both
     day of month and day of week means either (as Vixie cron does);
   - cron times are wall-clock in the zone: a time that does not exist that
     day does not fire, and a repeated hour fires once;
   - an interval is R/<start with offset>/<duration>, no shorter than a minute.

   Pure: no I/O and no clock of its own, so the validator, the studio's
   scheduler and the UI share it. Instants are milliseconds since the epoch. */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
];

export class ScheduleError extends Error {
  constructor(message) {
    super(message);
    this.code = "SCHEDULE_INVALID";
  }
}

function parseField(text, { name, min, max }) {
  const values = new Set();
  for (const part of text.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) throw new ScheduleError(`The ${name} field "${part}" is not a number, range (1-5), list (1,3) or step (*/15); names such as MON are not allowed, use numbers`);
    const step = m[4] === undefined ? 1 : Number(m[4]);
    if (step < 1) throw new ScheduleError(`The ${name} field's step must be at least 1`);
    let lo = min;
    let hi = max;
    if (m[1] !== "*") {
      lo = Number(m[2]);
      hi = m[3] === undefined ? (m[4] === undefined ? lo : max) : Number(m[3]);
    }
    if (lo < min || hi > max || lo > hi) throw new ScheduleError(`The ${name} field "${part}" is outside ${min} to ${max}`);
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return values;
}

const DURATION = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/**
 * A schedule's `when`, parsed. Throws ScheduleError, in plain words, when it is not one.
 * @returns {{kind: "cron", minute: Set<number>, hour: Set<number>, dom: Set<number>, month: Set<number>, dow: Set<number>, domAny: boolean, dowAny: boolean} | {kind: "interval", start: number, every: number, times: number | null}}
 */
export function parseWhen(when) {
  const text = String(when ?? "").trim();
  if (text.startsWith("R")) {
    const m = /^R(\d*)\/([^/]+)\/(P[^/]+)$/.exec(text);
    if (!m) throw new ScheduleError(`"${text}" is not a repeating interval: write R/<start with its offset>/<duration>, e.g. R/2026-01-05T09:00:00-05:00/P1W`);
    const start = Date.parse(m[2]);
    if (Number.isNaN(start) || !/(Z|[+-]\d\d:?\d\d)$/.test(m[2])) throw new ScheduleError(`The interval's start "${m[2]}" must be a date and time with its offset, e.g. 2026-01-05T09:00:00-05:00`);
    const d = DURATION.exec(m[3]);
    if (!d || m[3] === "P" || m[3].endsWith("T")) throw new ScheduleError(`"${m[3]}" is not a duration such as PT15M, PT1H, P1D or P1W (months and years vary in length; use a cron instead)`);
    const [w, dd, h, mm, ss] = d.slice(1).map((x) => Number(x ?? 0));
    const every = (((w * 7 + dd) * 24 + h) * 60 + mm) * MINUTE + ss * 1000;
    if (every < MINUTE) throw new ScheduleError("A schedule repeats at most once a minute");
    if (every % MINUTE) throw new ScheduleError("A schedule's interval is a whole number of minutes");
    return { kind: "interval", start, every, times: m[1] === "" ? null : Number(m[1]) };
  }
  const parts = text.split(/\s+/);
  if (parts.length !== 5) throw new ScheduleError(`"${text}" is not a cron expression: it has five fields (minute hour day-of-month month day-of-week), e.g. "0 16 * * 5" for Fridays at 4 pm`);
  const [minute, hour, dom, month, dow] = parts.map((p, i) => parseField(p, FIELDS[i]));
  if (dow.has(7)) dow.add(0);
  return { kind: "cron", minute, hour, dom, month, dow, domAny: parts[2] === "*", dowAny: parts[4] === "*" };
}

const formatters = new Map();
function formatter(timezone) {
  let f = formatters.get(timezone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" });
    formatters.set(timezone, f);
  }
  return f;
}

/** Is this an IANA time zone this runtime knows? */
export function validTimeZone(timezone) {
  if (typeof timezone !== "string" || !timezone) return false;
  try {
    formatter(timezone);
    return true;
  } catch {
    return false;
  }
}

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** The wall clock in a zone at an instant. */
export function wallClock(ms, timezone) {
  const parts = {};
  for (const p of formatter(timezone).formatToParts(new Date(ms))) parts[p.type] = p.value;
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: WEEKDAYS[parts.weekday] };
}

const sameWall = (a, b) => a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;

function dayMatches(c, w) {
  if (!c.month.has(w.month)) return false;
  const dom = c.dom.has(w.day);
  const dow = c.dow.has(w.weekday);
  if (c.domAny && c.dowAny) return true;
  if (c.domAny) return dow;
  if (c.dowAny) return dom;
  return dom || dow;
}

/* How far to move from a wall-clock minute that cannot fire, never past one
   that might: within the hour by minutes; else to the next hour; else to the
   next day, landing an hour early so a short (daylight saving) day never
   skips a firing. */
function skip(c, w) {
  if (!dayMatches(c, w)) {
    const left = (23 - w.hour) * 60 + (60 - w.minute);
    return Math.max(1, left - 60) * MINUTE;
  }
  if (!c.hour.has(w.hour)) return (60 - w.minute) * MINUTE;
  return MINUTE;
}

/**
 * The instants a schedule fires after `from` (exclusive) up to `to` (inclusive), oldest first, at most `max`.
 * @param {string | ReturnType<typeof parseWhen>} when
 */
export function firingsBetween(when, timezone, from, to, { max = 1000 } = {}) {
  const spec = typeof when === "string" ? parseWhen(when) : when;
  const out = [];
  if (to <= from) return out;
  if (spec.kind === "interval") {
    let k = Math.max(0, Math.floor((from - spec.start) / spec.every) + 1);
    for (let t = spec.start + k * spec.every; t <= to && out.length < max; k++, t = spec.start + k * spec.every) {
      if (spec.times !== null && k >= spec.times) break;
      if (t > from) out.push(t);
    }
    return out;
  }
  if (!validTimeZone(timezone)) throw new ScheduleError(`"${timezone}" is not a time zone; use an IANA name such as America/New_York or UTC`);
  let t = Math.floor(from / MINUTE) * MINUTE + MINUTE;
  while (t <= to && out.length < max) {
    const w = wallClock(t, timezone);
    if (dayMatches(spec, w) && spec.hour.has(w.hour) && spec.minute.has(w.minute)) {
      // A repeated hour (clocks going back) fires once: skip the second time the wall clock reads this.
      if (!sameWall(wallClock(t - HOUR, timezone), w)) out.push(t);
      t += MINUTE;
    } else t += skip(spec, w);
  }
  return out;
}

/** The next `n` instants a schedule fires after `from`, looking at most a year and a day ahead. */
export function nextFirings(when, timezone, from, n = 3) {
  return firingsBetween(when, timezone, from, from + 366 * DAY, { max: n });
}

/**
 * What a schedule should fire now, by its catch-up rule (Batten CONTRACT-020):
 * none fires only a firing within a minute of `now` (one missed while the host
 * was down is skipped); latest fires the most recent missed firing once.
 * `since` is when the host last looked.
 * @returns {number | null} the instant to fire, or null
 */
export function dueFiring(when, timezone, catchUp, since, now) {
  const due = firingsBetween(when, timezone, since, now, { max: 100000 });
  if (!due.length) return null;
  const latest = due[due.length - 1];
  if (catchUp === "latest") return latest;
  return now - latest <= MINUTE ? latest : null;
}

/** A schedule's `when` in words, for people: "every Friday at 16:00 (America/New_York)". Best effort; falls back to the expression. */
export function describeWhen(when, timezone) {
  let spec;
  try {
    spec = parseWhen(when);
  } catch {
    return String(when);
  }
  const zone = timezone ? ` (${timezone})` : "";
  if (spec.kind === "interval") {
    const m = spec.every / MINUTE;
    const unit = m % (7 * 1440) === 0 ? [m / (7 * 1440), "week"] : m % 1440 === 0 ? [m / 1440, "day"] : m % 60 === 0 ? [m / 60, "hour"] : [m, "minute"];
    return `every ${unit[0] === 1 ? "" : `${unit[0]} `}${unit[1]}${unit[0] === 1 ? "" : "s"} from ${new Date(spec.start).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  }
  const one = (s) => (s.size === 1 ? [...s][0] : null);
  const h = one(spec.hour);
  const mi = one(spec.minute);
  const at = h !== null && mi !== null ? ` at ${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}` : "";
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const days = [...spec.dow].filter((d) => d < 7).sort();
  let on = "every day";
  if (!spec.dowAny && spec.domAny) on = days.length === 5 && days.join() === "1,2,3,4,5" ? "every weekday" : `every ${days.map((d) => names[d]).join(", ")}`;
  else if (!spec.domAny && spec.dowAny) on = `on day ${[...spec.dom].sort((a, b) => a - b).join(", ")} of the month`;
  else if (!spec.domAny && !spec.dowAny) on = `on day ${[...spec.dom].join(", ")} of the month or every ${days.map((d) => names[d]).join(", ")}`;
  if (!at) return `${String(when)}${zone}`;
  return `${on}${at}${zone}`;
}
