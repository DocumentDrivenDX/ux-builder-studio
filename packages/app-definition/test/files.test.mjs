/* Reading files people bring into an app: CSV, iCalendar (with repeating
   meetings) and JSON, and the operators that read written values. */
import test from "node:test";
import assert from "node:assert/strict";
import { csvRows, evaluate, fileFormat, parseCsv, parseIcs, readFile } from "../src/index.mjs";

const cal = (...events) => ["BEGIN:VCALENDAR", "X-WR-TIMEZONE:America/New_York", ...events.flatMap((e) => ["BEGIN:VEVENT", ...e, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");

test("CSV: quotes, doubled quotes, line breaks in a value, semicolons and tabs", () => {
  assert.deepEqual(csvRows('a,b\n"x, y","say ""hi""\nthere"\n'), [["a", "b"], ["x, y", 'say "hi"\nthere']]);
  assert.deepEqual(csvRows("a;b\r\n1;2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(csvRows("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
  const [row] = parseCsv("Task Name,Time (h)\nDesign,2");
  assert.equal(row["Task Name"], "Design");
  assert.equal(row.task_name, "Design");
  assert.equal(row.time_h, "2");
  assert.throws(() => parseCsv('a\n"open'), /never closed/);
});

test("formats come from the name, else the content, and only the accepted ones", () => {
  assert.equal(fileFormat("x.ICS", ""), "ics");
  assert.equal(fileFormat("export", "BEGIN:VCALENDAR\n"), "ics");
  assert.equal(fileFormat("export", "[{}]"), "json");
  assert.throws(() => readFile({ name: "a.csv", text: "a\n1" }, { accepted: ["ics"] }), /calendar file/);
  assert.deepEqual(readFile({ name: "a.json", text: '{"data":[{"x":1}]}' }, { pointer: "/data" }).items, [{ x: 1 }]);
});

test("a weekly meeting keeps its wall-clock time across the clock change", () => {
  const items = parseIcs(cal(["UID:w", "SUMMARY:Weekly", "DTSTART;TZID=America/New_York:20261026T100000", "DTEND;TZID=America/New_York:20261026T110000", "RRULE:FREQ=WEEKLY;UNTIL=20261110T000000Z"]), { now: "2026-10-01T00:00:00Z" });
  assert.deepEqual(items.map((i) => i.start), ["2026-10-26T10:00:00Z", "2026-11-02T10:00:00Z", "2026-11-09T10:00:00Z"]);
  assert.ok(items.every((i) => i.hours === 1));
});

test("UTC times are written in the import's zone; Windows zone names are understood", () => {
  const [a] = parseIcs(cal(["UID:a", "DTSTART:20260115T170000Z", "DTEND:20260115T173000Z"]), { timezone: "Europe/London" });
  assert.equal(a.start, "2026-01-15T17:00:00Z");
  const [b] = parseIcs(cal(["UID:b", "DTSTART:20260115T170000Z", "DTEND:20260115T173000Z"]));
  assert.equal(b.start, "2026-01-15T12:00:00Z", "the calendar's own zone by default");
  const [c] = parseIcs(cal(["UID:c", 'DTSTART;TZID="Pacific Standard Time":20260115T090000', "DURATION:PT45M"]), { timezone: "America/Los_Angeles" });
  assert.equal(c.start, "2026-01-15T09:00:00Z");
  assert.equal(c.hours, 0.75);
});

test("monthly rules by weekday, removed and moved occurrences, cancelled meetings", () => {
  const items = parseIcs(cal(
    ["UID:m", "SUMMARY:Board", "DTSTART;TZID=America/New_York:20260105T150000", "DURATION:PT2H", "RRULE:FREQ=MONTHLY;BYDAY=1MO;COUNT=4", "EXDATE;TZID=America/New_York:20260202T150000"],
    ["UID:m", "SUMMARY:Board (moved)", "RECURRENCE-ID;TZID=America/New_York:20260302T150000", "DTSTART;TZID=America/New_York:20260303T150000", "DURATION:PT2H"],
    ["UID:x", "SUMMARY:Gone", "STATUS:CANCELLED", "DTSTART:20260110T150000Z", "DURATION:PT1H"],
  ), { now: "2026-01-01T00:00:00Z" });
  assert.deepEqual(items.map((i) => `${i.date} ${i.summary}`), ["2026-01-05 Board", "2026-03-03 Board (moved)", "2026-04-06 Board"]);
});

test("a range keeps only the meetings in it, and bounds endless series", () => {
  const items = parseIcs(cal(["UID:d", "DTSTART;TZID=America/New_York:20260101T090000", "DURATION:PT15M", "RRULE:FREQ=DAILY"]), { from: "2026-06-01", to: "2026-06-03" });
  assert.deepEqual(items.map((i) => i.date), ["2026-06-01", "2026-06-02", "2026-06-03"]);
  assert.equal(items[0].id, "d/2026-06-01T09:00:00Z");
});

test("written values: numbers, lengths of time and dates", () => {
  const ev = (op, ...args) => evaluate({ [op]: args });
  assert.equal(ev("number", "1,234.50"), 1234.5);
  assert.equal(ev("number", "1.234,50"), 1234.5);
  assert.equal(ev("number", "(12)"), -12);
  assert.equal(ev("number", "n/a"), null);
  assert.equal(ev("duration-hours", "1:30"), 1.5);
  assert.equal(ev("duration-hours", "2h 15m"), 2.25);
  assert.equal(ev("duration-hours", "45 min"), 0.75);
  assert.equal(ev("duration-hours", "0:45:00"), 0.75);
  assert.equal(ev("parse-date", "3/4/2026"), "2026-03-04");
  assert.equal(ev("parse-date", "3/4/2026", "DMY"), "2026-04-03");
  assert.equal(ev("parse-date", "2026-04-03T10:00:00Z"), "2026-04-03");
  assert.equal(ev("parse-date", "2/30/2026"), null);
  assert.deepEqual(ev("split", "a, b,,c", ","), ["a", "b", "c"]);
  assert.equal(ev("trim", "  x "), "x");
});
