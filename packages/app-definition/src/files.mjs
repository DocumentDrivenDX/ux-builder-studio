/* Files people bring into an app: a spreadsheet saved as CSV, a calendar
   exported as iCalendar (.ics), or a JSON list. An import (umf.connect) that
   takes its items from a file instead of a service reads them through here, in
   the browser (to show what a file holds and send it in parts) and on the host
   (to check and write it) alike. Pure: no I/O.

   Every format becomes a list of plain items, which the import's map reads as
   item.<name>:
   - CSV: one item per row, by its heading as written (item["Task name"] is
     {"var": "item.Task name"}) and as a lower-case name with underscores
     (item.task_name). Commas, semicolons or tabs; quotes as spreadsheets write them.
   - iCalendar: one item per meeting, repeating meetings expanded into each
     time they happen (within the import's range), moved meetings and removed
     occurrences applied, cancelled ones left out. Times are wall-clock times
     in the import's time zone (or the calendar's own), written as UTC the way
     app definitions keep wall-clock time.
   - JSON: a list, or the list at a JSON pointer in an object. */

import { validTimeZone, wallClock } from "./schedule.mjs";

export const FILE_FORMATS = ["csv", "ics", "json"];
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILE_ITEMS = 10000;
/** How many items one run of an import writes (the umf.actions write frame); a larger file is sent in parts. */
export const FILE_PART_ITEMS = 256;

export class FileError extends Error {
  constructor(message) {
    super(message);
    this.code = "FILE_INVALID";
  }
}

const EXTENSIONS = { csv: "csv", tsv: "csv", txt: "csv", ics: "ics", ical: "ics", ifb: "ics", icalendar: "ics", json: "json" };

/** Which of the accepted formats a file is in, from its name, else its content. */
export function fileFormat(name, text, accepted = FILE_FORMATS) {
  const ext = String(name ?? "").toLowerCase().split(".").pop();
  const byName = EXTENSIONS[ext];
  if (byName && accepted.includes(byName)) return byName;
  const head = String(text ?? "").replace(/^﻿/, "").trimStart().slice(0, 64);
  const byContent = /^BEGIN:VCALENDAR/i.test(head) ? "ics" : /^[[{]/.test(head) ? "json" : "csv";
  if (accepted.includes(byContent)) return byContent;
  throw new FileError(`This file isn't ${accepted.map(describeFormat).join(" or ")}`);
}

export const describeFormat = (f) => ({ csv: "a CSV file", ics: "a calendar file (.ics)", json: "a JSON file" })[f] ?? f;

/** The items a file holds. options: format (else from name/content), accepted formats, pointer (JSON), timezone, from/to (YYYY-MM-DD, for calendars), now. */
export function readFile({ name, text }, { format, accepted = FILE_FORMATS, pointer, timezone, from, to, now } = {}) {
  const body = String(text ?? "");
  if (!body.trim()) throw new FileError("The file is empty");
  if (body.length > MAX_FILE_BYTES) throw new FileError(`The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`);
  const f = format ?? fileFormat(name, body, accepted);
  if (!accepted.includes(f)) throw new FileError(`This import takes ${accepted.map(describeFormat).join(" or ")}`);
  const items = f === "csv" ? parseCsv(body) : f === "ics" ? parseIcs(body, { timezone, from, to, now }) : parseJsonItems(body, pointer);
  if (items.length > MAX_FILE_ITEMS) throw new FileError(`The file holds ${items.length} items; at most ${MAX_FILE_ITEMS} are brought in at once, so split it`);
  return { format: f, items };
}

/** Items in parts of at most FILE_PART_ITEMS, for one run each. */
export function fileParts(items, size = FILE_PART_ITEMS) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/* ---------- CSV ---------- */

export const columnName = (heading) =>
  String(heading).normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

function delimiterOf(text) {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const count = (ch) => {
    let n = 0, quoted = false;
    for (const c of first) {
      if (c === '"') quoted = !quoted;
      else if (c === ch && !quoted) n++;
    }
    return n;
  };
  return [",", ";", "\t"].map((d) => [d, count(d)]).sort((a, b) => b[1] - a[1])[0][0];
}

/** Rows of a CSV file as arrays of text. */
export function csvRows(text) {
  const s = String(text).replace(/^﻿/, "");
  const d = delimiterOf(s);
  const rows = [];
  let row = [], cell = "", quoted = false, i = 0;
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      cell += c; i++; continue;
    }
    if (c === '"' && cell === "") { quoted = true; i++; continue; }
    if (c === d) { row.push(cell); cell = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      row.push(cell); rows.push(row); row = []; cell = "";
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += c; i++;
  }
  if (quoted) throw new FileError("A quoted value in the file is never closed");
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

/** A CSV file as items keyed by its headings (as written, and as lower-case names). */
export function parseCsv(text) {
  const rows = csvRows(text);
  if (!rows.length) throw new FileError("The file has no rows");
  const headings = rows[0].map((h) => h.trim());
  if (headings.every((h) => !h)) throw new FileError("The file's first row must name its columns");
  return rows.slice(1).map((r) => {
    const item = {};
    headings.forEach((h, i) => {
      if (!h) return;
      const v = (r[i] ?? "").trim();
      item[h] = v;
      const alias = columnName(h);
      if (alias && !(alias in item)) item[alias] = v;
    });
    return item;
  });
}

/* ---------- JSON ---------- */

function parseJsonItems(text, pointer) {
  let doc;
  try { doc = JSON.parse(String(text).replace(/^﻿/, "")); } catch { throw new FileError("The file isn't valid JSON"); }
  let cur = doc;
  if (pointer) for (const raw of pointer.slice(1).split("/")) cur = cur == null ? undefined : cur[raw.replace(/~1/g, "/").replace(/~0/g, "~")];
  if (Array.isArray(cur)) return cur.filter((x) => x && typeof x === "object");
  if (cur && typeof cur === "object") return [cur];
  throw new FileError(pointer ? `The file has no list at ${pointer}` : "The file isn't a list");
}

/* ---------- iCalendar ---------- */

/* Common Windows zone names (Outlook writes them as TZID) as IANA zones. */
const WINDOWS_ZONES = {
  "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago", "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix", "Pacific Standard Time": "America/Los_Angeles", "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu", "Atlantic Standard Time": "America/Halifax", "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik", "W. Europe Standard Time": "Europe/Berlin", "Romance Standard Time": "Europe/Paris",
  "Central Europe Standard Time": "Europe/Budapest", "Central European Standard Time": "Europe/Warsaw", "E. Europe Standard Time": "Europe/Bucharest",
  "FLE Standard Time": "Europe/Kiev", "India Standard Time": "Asia/Kolkata", "China Standard Time": "Asia/Shanghai", "Tokyo Standard Time": "Asia/Tokyo",
  "AUS Eastern Standard Time": "Australia/Sydney", "UTC": "UTC", "Coordinated Universal Time": "UTC",
};
const zoneOf = (tzid) => {
  if (!tzid) return null;
  const z = String(tzid).replace(/^\/+/, "").replace(/^"|"$/g, "");
  if (validTimeZone(z)) return z;
  const w = WINDOWS_ZONES[z];
  return w && validTimeZone(w) ? w : null;
};

/* Times are kept as "floating" milliseconds: Date.UTC of a wall clock in some zone. */
const floatOfInstant = (ms, tz) => {
  if (!tz || tz === "UTC") return ms;
  const w = wallClock(ms, tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) + (((ms % 60000) + 60000) % 60000);
};
const instantOfFloat = (f, tz) => {
  if (!tz || tz === "UTC") return f;
  const offset = (ms) => floatOfInstant(ms, tz) - ms;
  const guess = f - offset(f);
  return f - offset(guess);
};

function unfold(text) {
  return String(text).replace(/^﻿/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

const unescape = (v) => v.replace(/\\([\\;,nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));

function parseLine(line) {
  // NAME;PARAM=a;PARAM="b:c":VALUE
  let i = 0, quoted = false;
  for (; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ":" && !quoted) break;
  }
  const head = line.slice(0, i);
  const value = line.slice(i + 1);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [head];
  const name = parts[0].toUpperCase();
  const params = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name, params, value };
}

/* A DATE or DATE-TIME value: {float, zone, allDay}; zone null means "the calendar's own". */
function parseTime(value, params, fallbackZone) {
  const v = String(value).trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h || params.VALUE === "DATE") return { float: Date.UTC(+y, +mo - 1, +d), zone: null, allDay: true };
  const float = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0));
  if (z) return { float, zone: "UTC", allDay: false };
  return { float, zone: zoneOf(params.TZID) ?? fallbackZone, allDay: false };
}

const DUR = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;
function durationMs(v) {
  const m = DUR.exec(String(v).trim());
  if (!m) return null;
  const [, sign, w, d, h, mi, s] = m;
  const ms = (((+(w ?? 0) * 7 + +(d ?? 0)) * 24 + +(h ?? 0)) * 60 + +(mi ?? 0)) * 60000 + +(s ?? 0) * 1000;
  return sign === "-" ? -ms : ms;
}

const DAY_MS = 86400000;
const WEEKDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const MAX_PERIODS = 5000;
const MAX_OCCURRENCES = 2000;

function parseRrule(v, zone) {
  const r = {};
  for (const part of String(v).split(";")) {
    const [k, x] = part.split("=");
    if (k && x !== undefined) r[k.toUpperCase()] = x;
  }
  const until = r.UNTIL ? parseTime(r.UNTIL, {}, zone) : null;
  return {
    freq: (r.FREQ ?? "").toUpperCase(),
    interval: Math.max(1, Number(r.INTERVAL ?? 1) || 1),
    count: r.COUNT ? Number(r.COUNT) : null,
    // UNTIL is compared in the series' own wall clock.
    until: until ? (until.zone === "UTC" ? floatOfInstant(until.float, zone) : until.float + (until.allDay ? DAY_MS - 1 : 0)) : null,
    byDay: r.BYDAY ? r.BYDAY.split(",").map((x) => { const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(x.trim().toUpperCase()); return m ? { n: m[1] ? Number(m[1]) : null, day: WEEKDAY[m[2]] } : null; }).filter((x) => x && x.day !== undefined) : [],
    byMonthDay: r.BYMONTHDAY ? r.BYMONTHDAY.split(",").map(Number).filter((n) => n && Math.abs(n) <= 31) : [],
    byMonth: r.BYMONTH ? r.BYMONTH.split(",").map(Number).filter((n) => n >= 1 && n <= 12) : [],
    wkst: WEEKDAY[(r.WKST ?? "MO").toUpperCase()] ?? 1,
  };
}

const daysInMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/* Occurrence starts (floating ms in the series' zone) of a rule, from the first start, up to `horizon`. */
function expandRule(start, rule, horizon) {
  const out = [];
  const d0 = new Date(start);
  const timeOfDay = start - Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate());
  let made = 0;
  const take = (t) => {
    if (t < start) return true;
    if (rule.until != null && t > rule.until) return false;
    if (rule.count != null && made >= rule.count) return false;
    made++;
    if (t <= horizon) out.push(t);
    return out.length < MAX_OCCURRENCES;
  };
  const monthOk = (t) => !rule.byMonth.length || rule.byMonth.includes(new Date(t).getUTCMonth() + 1);
  for (let k = 0; k < MAX_PERIODS; k++) {
    let candidates = [];
    if (rule.freq === "DAILY") {
      const t = start + k * rule.interval * DAY_MS;
      if (t > horizon) break;
      if ((!rule.byDay.length || rule.byDay.some((b) => b.day === new Date(t).getUTCDay())) && monthOk(t)) candidates = [t];
    } else if (rule.freq === "WEEKLY") {
      const back = (d0.getUTCDay() - rule.wkst + 7) % 7;
      const weekStart = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() - back) + k * rule.interval * 7 * DAY_MS;
      if (weekStart > horizon) break;
      const days = rule.byDay.length ? rule.byDay.map((b) => b.day) : [d0.getUTCDay()];
      candidates = days.map((day) => weekStart + ((day - rule.wkst + 7) % 7) * DAY_MS + timeOfDay).filter(monthOk).sort((a, b) => a - b);
    } else if (rule.freq === "MONTHLY" || rule.freq === "YEARLY") {
      const months = rule.freq === "MONTHLY" ? [d0.getUTCMonth() + k * rule.interval] : (rule.byMonth.length ? rule.byMonth.map((m) => m - 1) : [d0.getUTCMonth()]).map((m) => m + 12 * k * rule.interval);
      let past = true;
      for (const mAbs of months) {
        const y = d0.getUTCFullYear() + Math.floor(mAbs / 12);
        const m = ((mAbs % 12) + 12) % 12;
        const first = Date.UTC(y, m, 1);
        if (first <= horizon) past = false;
        const dim = daysInMonth(y, m);
        let days = [];
        if (rule.byMonthDay.length) days = rule.byMonthDay.map((n) => (n > 0 ? n : dim + n + 1)).filter((n) => n >= 1 && n <= dim);
        else if (rule.byDay.length) {
          for (const b of rule.byDay) {
            const all = [];
            for (let day = 1; day <= dim; day++) if (new Date(Date.UTC(y, m, day)).getUTCDay() === b.day) all.push(day);
            if (b.n == null) days.push(...all);
            else { const pick = b.n > 0 ? all[b.n - 1] : all[all.length + b.n]; if (pick) days.push(pick); }
          }
        } else if (d0.getUTCDate() <= dim) days = [d0.getUTCDate()];
        candidates.push(...[...new Set(days)].sort((a, b) => a - b).map((day) => Date.UTC(y, m, day) + timeOfDay).filter(monthOk));
      }
      if (past) break;
    } else {
      // An unknown frequency: the first time only.
      take(start);
      break;
    }
    let more = true;
    for (const t of candidates) if (!(more = take(t))) break;
    if (!more) break;
  }
  return out;
}

const emailOf = (v) => String(v ?? "").replace(/^mailto:/i, "").trim().toLowerCase() || null;
const iso = (float) => new Date(float).toISOString().replace(".000Z", "Z");
const isoDate = (float) => new Date(float).toISOString().slice(0, 10);
const dayFloat = (date) => (/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? "")) ? Date.parse(`${date}T00:00:00Z`) : null);

/**
 * A calendar file's meetings, one item per time each happens.
 * @param {string} text
 * @param {{timezone?: string, from?: string, to?: string, now?: string}} options
 *   timezone: the wall clock items are written in (default the calendar's X-WR-TIMEZONE, else UTC);
 *   from/to: dates (inclusive) to keep; repeating meetings are expanded up to `to`, or a year after `now`.
 */
export function parseIcs(text, { timezone, from, to, now } = {}) {
  const lines = unfold(text);
  if (!lines.some((l) => /^BEGIN:VCALENDAR/i.test(l))) throw new FileError("This isn't a calendar file (it has no BEGIN:VCALENDAR)");
  let calZone = null, calName = null;
  const events = [];
  let cur = null, depth = 0;
  for (const raw of lines) {
    if (!raw) continue;
    const { name, params, value } = parseLine(raw);
    if (name === "BEGIN") {
      if (value.toUpperCase() === "VEVENT" && !cur) { cur = { props: [] }; depth = 0; }
      else if (cur) depth++;
      continue;
    }
    if (name === "END") {
      if (cur && depth > 0) depth--;
      else if (cur && value.toUpperCase() === "VEVENT") { events.push(cur); cur = null; }
      continue;
    }
    if (cur) { if (depth === 0) cur.props.push({ name, params, value }); continue; }
    if (name === "X-WR-TIMEZONE") calZone = zoneOf(value);
    if (name === "X-WR-CALNAME") calName = unescape(value);
  }
  const target = timezone && validTimeZone(timezone) ? timezone : calZone ?? "UTC";
  const fromF = dayFloat(from);
  const toF = dayFloat(to);
  const nowF = Date.parse(now ?? new Date().toISOString());
  const horizonInstant = toF != null ? toF + 2 * DAY_MS : nowF + 366 * DAY_MS;

  const toTarget = (t) => (t.allDay ? t.float : floatOfInstant(instantOfFloat(t.float, t.zone ?? target), target));

  const masters = new Map(); // uid -> event
  const overrides = new Map(); // uid -> Map(recurrence start in target -> event)
  const single = [];
  for (const e of events) {
    const one = (n) => e.props.find((p) => p.name === n);
    const all = (n) => e.props.filter((p) => p.name === n);
    const startP = one("DTSTART");
    if (!startP) continue;
    const start = parseTime(startP.value, startP.params, null);
    if (!start) continue;
    const endP = one("DTEND");
    let end = endP ? parseTime(endP.value, endP.params, null) : null;
    const dur = one("DURATION") ? durationMs(one("DURATION").value) : null;
    const status = (one("STATUS")?.value ?? "CONFIRMED").toUpperCase();
    const ev = {
      uid: one("UID")?.value?.trim() || null,
      summary: one("SUMMARY") ? unescape(one("SUMMARY").value).trim() : "",
      description: one("DESCRIPTION") ? unescape(one("DESCRIPTION").value).trim() : "",
      location: one("LOCATION") ? unescape(one("LOCATION").value).trim() : "",
      url: one("URL")?.value?.trim() || null,
      status,
      busy: (one("TRANSP")?.value ?? "OPAQUE").toUpperCase() !== "TRANSPARENT",
      organizer: one("ORGANIZER") ? { email: emailOf(one("ORGANIZER").value), name: one("ORGANIZER").params.CN ? unescape(one("ORGANIZER").params.CN) : null } : null,
      attendees: all("ATTENDEE").map((a) => ({ email: emailOf(a.value), name: a.params.CN ? unescape(a.params.CN) : null, response: (a.params.PARTSTAT ?? "NEEDS-ACTION").toLowerCase() })),
      start,
      // The meeting's length; an all-day meeting with no end is one day.
      length: end ? null : dur ?? (start.allDay ? DAY_MS : 0),
      end,
      rrule: one("RRULE") ? parseRrule(one("RRULE").value, start.zone ?? target) : null,
      rdates: all("RDATE").flatMap((p) => p.value.split(",").map((v) => parseTime(v, p.params, start.zone)).filter(Boolean)),
      exdates: all("EXDATE").flatMap((p) => p.value.split(",").map((v) => parseTime(v, p.params, start.zone)).filter(Boolean)),
      recurrenceId: one("RECURRENCE-ID") ? parseTime(one("RECURRENCE-ID").value, one("RECURRENCE-ID").params, start.zone) : null,
    };
    if (ev.recurrenceId && ev.uid) {
      if (!overrides.has(ev.uid)) overrides.set(ev.uid, new Map());
      overrides.get(ev.uid).set(toTarget(ev.recurrenceId), ev);
    } else if (ev.rrule || ev.rdates.length) {
      if (ev.uid && !masters.has(ev.uid)) masters.set(ev.uid, ev);
      else single.push(ev);
    } else single.push(ev);
  }

  const items = [];
  const lengthOf = (ev) => {
    if (ev.length != null) return ev.length;
    const s = ev.start.allDay ? ev.start.float : instantOfFloat(ev.start.float, ev.start.zone ?? target);
    const e = ev.end.allDay ? ev.end.float : instantOfFloat(ev.end.float, ev.end.zone ?? target);
    return Math.max(0, e - s);
  };
  const emit = (ev, startTarget, recurring) => {
    if (ev.status === "CANCELLED") return;
    const allDay = ev.start.allDay;
    const len = lengthOf(ev);
    // Lengths are kept as elapsed time, so a meeting across a clock change still lasts what it lasted.
    const endTarget = allDay ? startTarget + len : floatOfInstant(instantOfFloat(startTarget, target) + len, target);
    if (fromF != null && endTarget <= fromF && !(endTarget === startTarget && startTarget >= fromF)) return;
    if (toF != null && startTarget >= toF + DAY_MS) return;
    const startIso = allDay ? isoDate(startTarget) : iso(startTarget);
    items.push({
      id: ev.uid ? (recurring ? `${ev.uid}/${startIso}` : ev.uid) : `${startIso}/${ev.summary}`,
      uid: ev.uid,
      summary: ev.summary,
      description: ev.description,
      location: ev.location,
      url: ev.url,
      start: allDay ? `${startIso}T00:00:00Z` : startIso,
      end: allDay ? `${isoDate(endTarget)}T00:00:00Z` : iso(endTarget),
      date: isoDate(startTarget),
      all_day: allDay,
      hours: allDay ? 0 : Math.round((len / 3600000) * 100) / 100,
      busy: ev.busy,
      status: ev.status.toLowerCase(),
      organizer: ev.organizer?.email ?? null,
      organizer_name: ev.organizer?.name ?? null,
      attendees: ev.attendees,
      attendee_emails: ev.attendees.map((a) => a.email).filter(Boolean),
      attendee_count: ev.attendees.length,
      recurring,
      calendar: calName,
      timezone: target,
    });
  };

  for (const ev of single) emit(ev, toTarget(ev.start), false);
  for (const ev of masters.values()) {
    const zone = ev.start.allDay ? null : ev.start.zone ?? target;
    const horizon = ev.start.allDay ? horizonInstant : floatOfInstant(horizonInstant, zone);
    const starts = ev.rrule ? expandRule(ev.start.float, ev.rrule, horizon) : [ev.start.float];
    for (const r of ev.rdates) starts.push(r.allDay || !r.zone || r.zone === zone ? r.float : floatOfInstant(instantOfFloat(r.float, r.zone), zone));
    const toT = (f) => (ev.start.allDay ? f : floatOfInstant(instantOfFloat(f, zone), target));
    const excluded = new Set(ev.exdates.map((x) => (x.allDay ? x.float : toTarget({ ...x, zone: x.zone ?? zone }))));
    const moved = overrides.get(ev.uid) ?? new Map();
    for (const f of [...new Set(starts)].sort((a, b) => a - b)) {
      const t = toT(f);
      if (excluded.has(t) || (ev.start.allDay && excluded.has(Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), new Date(t).getUTCDate())))) continue;
      const o = moved.get(t);
      if (o) { emit(o, toTarget(o.start), true); moved.delete(t); continue; }
      emit(ev, t, true);
    }
  }
  // Moved occurrences whose series isn't in the file stand on their own.
  for (const [uid, m] of overrides) if (!masters.has(uid)) for (const o of m.values()) emit(o, toTarget(o.start), true);
  items.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return items;
}
