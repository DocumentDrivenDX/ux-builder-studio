/* The expression cases both engines must agree on: [tree, scope?]. record.mjs
   records what the JavaScript engine makes of each in expressions.json. */

const v = (path) => ({ var: path });
const lines = [{ id: "a", hours: 1.5, day: "2026-11-09", done: true }, { id: "b", hours: "2.25", day: "2026-11-02", done: false }, { id: "c", hours: null, day: "2026-12-01" }];
const scope = {
  $now: "2026-11-25T15:04:05.678Z",
  user: { key: "alex", roles: ["member", "lead"], row: { name: "Alex" } },
  row: { id: "p1", name: "Acme", rate: 120, text: "12", zero: 0, empty: "", none: null, yes: true, no: false, tags: ["x", "y", "x"], lines },
  params: { target: { status: "draft" }, hours: "7.5" },
  data: { rows: { line: lines }, related: { lines, nothing: [] } },
};

const values = [null, true, false, 0, 1, -1, 1.5, "", "0", "1", "1.50", "-2", "abc", "ABC", " 7 ", "1e3", "0x10", "2026-11-09", []];
const comparisons = ["==", "!=", "<", "<=", ">", ">="].flatMap((op) => values.flatMap((a) => values.map((b) => ({ [op]: [a, b] }))));

const written = {
  number: ["1,234.50", "$12", "15%", "1.234,50", "3,5", "3,500", "(42)", "(1,5)", "-", "", " ", "abc", "1 234", "€ 9.99", "1e3", "0x1f", "Infinity", "+5", "--5", ".5", "5.", "1.2.3", "-1.234.567,8", "(-3)", "()", null, true, 7, 7.25],
  "duration-hours": ["1.5", "1:30", "1h 30m", "90m", "1:30:00", "-0:45", "2 hours", "45 mins", "1h", "30s", "1h30", "1,5h", "1:5", "1:234", "h", "", " ", "abc", null, true, 3, "0:20", "1H 15MIN", "2hrs 10 minutes 30 seconds"],
  "parse-date": ["12/31/2026", "31/12/2026", "2/30/2026", "2026-11-09", "2026-11-09T23:30:00Z", "2026-13-45", "1.2.26", "9-11-2026", "2026/3/4", "9 Nov 2026", "Nov 9, 2026", "November 9 2026", "Mon, 9 Nov 2026 10:00 GMT", "Sept 5, 2026", "nonsense", "", null, "02/29/2028", "02/29/2026", "0/1/2026", "1/2/123"],
  date: ["2026-11-09T10:00:00Z", "2026-11-09", "", null, 20261109],
  month: ["2026-11-09T10:00:00Z", "2026-11-09", "", null],
  "start-of-month": ["2026-11-09T10:00:00Z", "2026-11-09", "", null],
  "start-of-week": ["2026-11-09", "2026-11-15", "2026-11-16", "2026-01-01", "1969-12-31", "2024-02-29T23:59:59Z", "", null, "nope"],
  "short-date": ["2026-11-09", "2025-11-09", "2026-11-09T10:00:00Z", "", null, "nope"],
  trim: ["  a b\t", "\u00a0x\ufeff", "", null, 5],
  lower: ["ÀÉ Straße", "", null, true, 12],
  not: values,
  present: values,
  first: [[[]], [["a", "b"]], null, "text"],
  last: [[[]], [["a", "b"]], null, "text"],
  cat: [...values, 0.1, 1e21, 1e-7, 123456789012345680000, 0.000001, -1.5e-9, 1.7976931348623157e308, 100],
  "-": values,
  round: [2.5, -2.5, 0.49999999999999994, 1.005, "3.7", null, "x", 1e21],
  distinct: [[["b", "a", "b", 1, "1", 1, null, null, true, 1.0]], [[["x"], ["x"], ["y"]]], [["[1", "a"]], null, "text"],
  join: [[["a", null, "", "b", 3, 1.5, true]], [[]], null, "text"],
  count: [[[]], [["a"]], null, "text", 5],
  sum: [[[1, "2", null, true, 0.1, 0.2]], [["x"]], [[]], null, "text"],
  min: [[[3, "2", null, "", 10]], [["2026-11-09", "2026-01-01"]], [[]], [["b", "a", 1]], [["b", "x"]], null, "text"],
  max: [[[3, "2", null, "", 10]], [["2026-11-09", "2026-01-01"]], [[]], [["b", "a", 1]], [["\ufb01", "\ud83d\ude00"]], null, "text"],
};
// An argument that is itself a list is written as the operator's only argument.
const unary = Object.entries(written).flatMap(([op, args]) => args.map((a) => ({ [op]: Array.isArray(a) ? a : [a] })));

export const EXPRESSIONS = [
  ...comparisons.map((t) => [t]),
  ...unary.map((t) => [t, { $now: scope.$now }]),
  ...[
    "text", 12, null, true, [1, v("row.name"), { "+": [1, 2] }],
    v("row.name"), v("row.missing"), v("missing.deep.path"), v("row.none.deep"), v("user.row.name"), v("row.tags.1"), v("row.tags.9"), v("row.tags.length"), v("row.name.length"), v("row.name.0"), v("row.lines.0.hours"), v("$now"), v(""), { var: null },
    { var: ["row.missing", "else"] }, { var: ["row.none", "else"] }, { var: [{ cat: ["row.", "name"] }] },
    { "==": [v("row.none"), null] }, { "==": [v("row.missing"), null] }, { "==": [v("row.text"), 12] }, { "==": [v("row.lines"), v("row.lines")] }, { "==": [["a"], ["a"]] }, { "!=": [v("row.lines.0"), { first: [v("row.lines")] }] }, { "==": [true, 1] },
    { and: [1, "x"] }, { and: [1, 0, "x"] }, { and: [[], 1] }, { and: null }, { or: [0, "", "x"] }, { or: [0, ""] }, { or: [[], null] }, { and: v("row.yes") }, { not: v("row.lines") }, { not: v("user") },
    { if: [true, 1, 2] }, { if: [0, 1, "", 2, 3] }, { if: [[], 1, 2] }, { if: [false, 1] }, { if: [{ present: [v("row.none")] }, "a", { ">": [v("row.rate"), 100] }, "b", "c"] },
    { in: ["1", [1, 2]] }, { in: [1, ["1.0"]] }, { in: ["me", "Acme"] }, { in: [null, "null"] }, { in: [null, [null]] }, { in: [v("row.missing"), [null]] }, { in: ["x", null] }, { in: ["lead", v("user.roles")] }, { in: [2, "12"] }, { in: [{ "+": ["x"] }, [{ "+": ["y"] }]] }, { in: [true, [1]] },
    { "+": [0.1, 0.2] }, { "+": ["1", "2"] }, { "+": [null, 1] }, { "+": ["x", 1] }, { "+": [v("row.lines"), 1] }, { "+": [1.7976931348623157e308, 1.7976931348623157e308] }, { "-": [5, "2"] }, { "-": ["x", 1] }, { "*": [1.1, 1.1, 3] }, { "*": ["2", null] }, { "*": [1e200, 1e200] }, { "/": [1, 3] }, { "/": [1, 0] }, { "/": [0, null] }, { "/": [9, "3"] }, { "/": ["x", 2] },
    ...[[1.005, 2], [2.345, 2], [-2.345, 2], [1234.5, -2], [1.23456, 4], [7, null], [2.5, "1"], [1e300, 20], [10.235, 2], [0.285, 2], [5, 400], [5, -400]].map((a) => ({ round: a })),
    { cat: ["a", null, 1, 1.0, 2.50, true, v("row.missing"), v("row.tags")] }, { cat: [v("user")] }, { coalesce: [null, "", 0, 5] }, { coalesce: [v("row.missing"), null] }, { coalesce: [false, 1] }, { coalesce: [[], 1] },
    { present: [v("row.missing")] }, { present: [v("user")] },
    { related: "lines" }, { related: ["lines", { ">": [v("row.hours"), 1] }] }, { related: ["nothing"] }, { related: ["unknown"] }, { rows: ["line"] }, { rows: ["line", { "==": [v("outer.id"), "p1"] }] }, { rows: "unknown" },
    { filter: [v("row.lines"), v("item.done")] }, { filter: [null, true] }, { filter: ["text", true] }, { filter: [v("row.lines"), v("outer.yes")] },
    { map: [v("row.lines"), v("row.hours")] }, { map: [v("row.lines"), { cat: [v("outer.name"), "-", v("row.id")] }] }, { map: [v("row.tags"), v("row")] }, { map: [[1, 2], { map: [["a"], { cat: [v("outer"), v("row")] }] }] }, { map: [null, 1] },
    { sum: [v("row.lines"), "hours"] }, { sum: [v("row.lines"), { "*": [v("row.hours"), v("outer.rate")] }] }, { sum: [v("row.lines"), "missing"] }, { sum: [v("row.lines"), null] }, { sum: [{ rows: ["line"] }, "hours"] }, { sum: [["a"], "length"] },
    { count: [v("row.lines"), v("row.done")] }, { count: [null, true] }, { count: v("row.lines") }, { count: v("user") },
    { min: [v("row.lines"), "day"] }, { max: [v("row.lines"), "day"] }, { max: [v("row.lines"), "hours"] }, { min: [v("row.lines"), { "+": [v("row.hours"), 1] }] },
    { some: [v("row.lines"), v("row.done")] }, { some: [[], true] }, { some: [null, true] }, { all: [v("row.lines"), v("row.done")] }, { all: [[], false] }, { all: [v("row.tags"), { present: [v("row")] }] },
    { join: [v("row.tags"), " / "] }, { join: [v("row.tags"), null] }, { join: [[["a", null], "b"]] }, { distinct: v("row.tags") }, { distinct: v("row.lines") },
    { today: [] }, { today: null }, { now: [] }, { now: null },
    ...[["2026-11-09", 1], ["2026-12-31", 1], ["2026-03-01", -1], ["2028-02-28", 1], ["2026-11-09T22:00:00Z", 7], ["2026-11-09", 1.9], ["2026-11-09", -1.5], ["2026-11-09", "3"], ["2026-11-09", null], ["2026-11-09", "x"], [null, 1], ["nope", 1], ["9999-12-31", 1], ["2026-11-09", 1e9]].map((a) => ({ "add-days": a })),
    ...[["2026-11-09T09:00:00Z", "2026-11-09T17:20:00Z"], ["2026-11-09T09:00:00+02:00", "2026-11-09T09:00:00Z"], ["2026-11-09T17:00:00Z", "2026-11-09T09:00:00Z"], ["2026-11-09T09:00", "2026-11-09T10:10:30.500"], ["2026-11-09", "2026-11-10"], ["2026-11-09 09:00", "2026-11-09 10:45:00"], [null, "2026-11-09"], ["2026-11-09T09:00:00-0530", "2026-11-09T24:00:00Z"]].map((a) => ({ hours: a })),
    ...[["31/12/2026", "DMY"], ["12/31/2026", "dmy"], ["26/3/4", "YMD"], ["1/2/2026", null], ["1/2/2026", "MDY"], ["9 Nov 2026", "DMY"]].map((a) => ({ "parse-date": a })),
    ...[["acme/web", "/"], [" a , ,b ", ","], ["abc", ""], ["", ","], [null, ","], [120, "2"], ["a-b", null], ["anullb", null]].map((a) => ({ split: a })),
    { last: { split: ["acme/web", "/"] } }, { first: [v("row.lines")] },
    { "/": [{ round: [{ "*": [{ sum: [{ related: "lines" }, "hours"] }, v("row.rate")] }, 2] }, { count: [{ rows: ["line"] }] }] },
    { nonsense: [1] }, {},
  ].map((t) => [t, scope]),
  [{ related: ["lines"] }, {}],
  [{ rows: ["line"] }, {}],
];

/* Trees the static check looks at, with the scope names it allows. */
export const CHECKED = [
  [{ "==": [1] }], [{ nope: 1 }], [{ var: "rowz.x" }, ["row", "user"]], [{ var: "row.x" }, ["row"]], [{ if: [1, 2] }], [{ if: [1, 2, 3, 4] }], [{ if: [1, 2, 3] }],
  [{ a: 1, b: 2 }], [{}], [{ today: null }], [{ count: null }], [{ and: [] }], [{ round: [1, 2, 3] }], [[{ nope: 1 }, { "+": [{ "*": [1] }] }]], ["text"], [{ var: [] }, ["row"]], [{ var: null }, ["row"]],
];
