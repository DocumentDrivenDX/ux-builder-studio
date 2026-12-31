/* The meaning umf.app.expr/2 gives an expression (UMF CONTRACT-091), for the change
   report only. It reads the same trees as version 1 and covers the operators the example
   app uses; any other operator is an error, so nothing is silently guessed.

   Values are typed: null, boolean, text (a string), number (Dec), date (Day), instant
   (Instant), list (an array) and row (a plain object). */

export class Expr2Error extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const typeError = (message) => new Expr2Error("EXPR_TYPE", message);

/* An exact decimal: units / 10^scale, without trailing zeros. */
export class Dec {
  constructor(units, scale = 0) {
    while (scale > 0 && units % 10n === 0n) { units /= 10n; scale -= 1; }
    this.units = units;
    this.scale = scale;
  }
  static of(v) {
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(v));
    if (!m) throw typeError(`${v} is not an exact number`);
    const f = m[3] ?? "";
    return new Dec(BigInt(m[1] + m[2] + f), f.length);
  }
  at(scale) { return this.units * 10n ** BigInt(scale - this.scale); }
  add(o) { const s = Math.max(this.scale, o.scale); return new Dec(this.at(s) + o.at(s), s); }
  neg() { return new Dec(-this.units, this.scale); }
  mul(o) { return new Dec(this.units * o.units, this.scale + o.scale); }
  /* Half away from zero, as SQL's round(numeric). */
  round(places) { return this.scale <= places ? this : new Dec(halfAway(this.units, 10n ** BigInt(this.scale - places)), places); }
  div(o) { return o.units === 0n ? null : new Dec(halfAway(this.units * 10n ** BigInt(16 + o.scale), o.units * 10n ** BigInt(this.scale)), 16); }
  cmp(o) { const s = Math.max(this.scale, o.scale); const a = this.at(s), b = o.at(s); return a < b ? -1 : a > b ? 1 : 0; }
  toString() {
    const t = String(this.units < 0n ? -this.units : this.units).padStart(this.scale + 1, "0");
    return `${this.units < 0n ? "-" : ""}${this.scale ? `${t.slice(0, -this.scale)}.${t.slice(-this.scale)}` : t}`;
  }
}
function halfAway(n, d) {
  if (d < 0n) { n = -n; d = -d; }
  const a = n < 0n ? -n : n;
  const q = (2n * a + d) / (2n * d);
  return n < 0n ? -q : q;
}

export class Day {
  constructor(text) {
    const t = new Date(`${text}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== text) throw typeError(`${text} is not a date`);
    this.text = text;
  }
  plus(n) { const d = new Date(`${this.text}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return new Day(d.toISOString().slice(0, 10)); }
  weekday() { return (new Date(`${this.text}T00:00:00Z`).getUTCDay() + 6) % 7; }
  toString() { return this.text; }
}
export class Instant {
  constructor(text) {
    this.ms = /^\d{4}-\d{2}-\d{2}T/.test(text) ? Date.parse(text) : NaN;
    if (Number.isNaN(this.ms)) throw typeError(`${text} is not an instant`);
    this.text = text;
  }
  toString() { return this.text; }
}

/* A stored value as its field's type. */
export function typed(scalarType, v) {
  if (v === null || v === undefined) return null;
  if (scalarType === "decimal" || scalarType === "integer") return Dec.of(v);
  if (scalarType === "float") throw typeError("float fields are refused");
  if (scalarType === "date") return new Day(String(v));
  if (scalarType === "timestamp") return new Instant(String(v));
  return v;
}
/* And back, to compare with what version 1 gives. */
export function plain(v) {
  if (v instanceof Dec) return Number(v.toString());
  if (v instanceof Day || v instanceof Instant) return v.text;
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v ?? null;
}

const kind = (v) => (v === null ? "null" : v instanceof Dec ? "number" : v instanceof Day ? "date" : v instanceof Instant ? "instant" : Array.isArray(v) ? "list" : typeof v === "string" ? "text" : typeof v === "boolean" ? "boolean" : "row");
const compare = (a, b) => {
  const k = kind(a);
  if (k !== kind(b)) throw typeError(`${k} compared with ${kind(b)}`);
  if (k === "number") return a.cmp(b);
  if (k === "instant") return Math.sign(a.ms - b.ms);
  if (k === "date") return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
  if (k === "text") return byCodePoint(a, b);
  if (k === "boolean") return Number(a) - Number(b);
  throw typeError(`a ${k} can't be compared`);
};
export const byCodePoint = (a, b) => {
  const x = [...a], y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].codePointAt(0) - y[i].codePointAt(0);
  return x.length - y.length;
};
const same = (a, b) => kind(a) === kind(b) && (["row", "list"].includes(kind(a)) ? JSON.stringify(plain(a)) === JSON.stringify(plain(b)) : a === null || compare(a, b) === 0);
const isDay = (v) => (v === null ? null : v instanceof Day ? v : v instanceof Instant ? new Day(new Date(v.ms).toISOString().slice(0, 10)) : typeof v === "string" ? (v.includes("T") ? isDay(new Instant(v)) : new Day(v)) : fail(v));
const fail = (v) => { throw typeError(`${kind(v)} is not a date`); };
const number = (v) => { if (v !== null && !(v instanceof Dec)) throw typeError(`${kind(v)} is not a number`); return v; };
const items = (v) => { if (v === null) return []; if (!Array.isArray(v)) throw typeError(`${kind(v)} is not a list`); return v; };
const text = (v) => { if (["list", "row"].includes(kind(v))) throw typeError(`the text of a ${kind(v)}`); return v === null ? "" : String(v); };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* scope: the context's roots, with $rows(record), $related(row, relationship) and $now
   (an instant's text). Rows are given in ascending key order. With $dates, text beside a
   date is read as one: the report uses it to look past checks that write dates as text. */
export function evaluate2(tree, scope) {
  const roots = new Set(Object.keys(scope).filter((k) => !k.startsWith("$")));
  const ev = (node, sc) => {
    if (Array.isArray(node)) return node.map((n) => ev(n, sc));
    if (node === null || typeof node === "string" || typeof node === "boolean") return node;
    if (typeof node === "number") return Dec.of(node);
    const [op] = Object.keys(node);
    const raw = node[op];
    const args = Array.isArray(raw) ? raw : raw === null ? [] : [raw];
    const A = (i) => ev(args[i], sc);
    const inner = (row) => ({ ...sc, row, item: row, outer: sc.row ?? null });
    const holds = (n, s) => { const v = ev(n, s); if (v !== null && typeof v !== "boolean") throw typeError(`${kind(v)} used as a condition`); return v === true; };
    const where = (rows) => (args.length > 1 ? rows.filter((r) => holds(args[1], inner(r))) : rows);
    const project = () => items(A(0)).map((x) => (args.length < 2 ? x : typeof args[1] === "string" ? x[args[1]] ?? null : ev(args[1], inner(x))));
    const logic = (stop) => {
      let out = !stop;
      for (const a of args) {
        const v = ev(a, sc);
        if (v === stop) return stop;
        if (v === null) out = null;
        else if (typeof v !== "boolean") throw typeError(`${kind(v)} in ${op}`);
      }
      return out;
    };
    switch (op) {
      case "var": {
        if (typeof args[0] !== "string") throw new Expr2Error("EXPR_INVALID", "a path must be literal text");
        const [root, ...path] = args[0].split(".");
        if (!roots.has(root) && !["row", "item", "outer"].includes(root)) throw new Expr2Error("EXPR_INVALID", `no root ${root}`);
        let v = sc[root] ?? null;
        for (const p of path) v = v !== null && typeof v === "object" && Object.hasOwn(v, p) ? v[p] ?? null : null;
        return v === null && args.length > 1 ? A(1) : v;
      }
      case "==": case "!=": case "<": case "<=": case ">": case ">=": {
        let a = A(0), b = A(1);
        if (a === null || b === null) return null;
        if (sc.$dates && a instanceof Day && typeof b === "string") b = new Day(b);
        if (sc.$dates && b instanceof Day && typeof a === "string") a = new Day(a);
        const c = compare(a, b);
        return { "==": c === 0, "!=": c !== 0, "<": c < 0, "<=": c <= 0, ">": c > 0, ">=": c >= 0 }[op];
      }
      case "and": return logic(false);
      case "or": return logic(true);
      case "not": { const v = A(0); if (v !== null && typeof v !== "boolean") throw typeError(`not of ${kind(v)}`); return v === null ? null : !v; }
      case "if": { let i = 0; for (; i + 1 < args.length; i += 2) if (holds(args[i], sc)) return A(i + 1); return A(i); }
      case "in": {
        const a = A(0), b = A(1);
        if (a === null || b === null) return null;
        if (Array.isArray(b)) return b.some((x) => same(a, x));
        if (typeof a !== "string" || typeof b !== "string") throw typeError("in needs a list or text");
        return b.includes(a);
      }
      case "present": { const v = A(0); return v !== null && v !== "" && !(Array.isArray(v) && !v.length); }
      case "+": case "*": { let out = null; for (const [i, a] of args.entries()) { const v = number(ev(a, sc)); if (v === null) return null; out = i ? (op === "+" ? out.add(v) : out.mul(v)) : v; } return out; }
      case "/": { const a = number(A(0)), b = number(A(1)); return a === null || b === null ? null : a.div(b); }
      case "round": { const v = number(A(0)); return v === null ? null : v.round(args.length > 1 ? Number(A(1).toString()) : 0); }
      case "sum": return project().reduce((s, v) => (number(v) === null ? s : s.add(v)), Dec.of(0));
      case "count": return Dec.of((args.length > 1 ? items(A(0)).filter((x) => holds(args[1], inner(x))) : items(A(0))).length);
      case "max": return project().filter((v) => v !== null && v !== "").reduce((m, v) => (m === null || compare(v, m) > 0 ? v : m), null);
      case "rows": return where(sc.$rows(A(0)));
      case "related": return where(sc.$related(sc.row, A(0)));
      case "map": return items(A(0)).map((x) => ev(args[1], inner(x)));
      case "some": return items(A(0)).some((x) => holds(args[1], inner(x)));
      case "all": return items(A(0)).every((x) => holds(args[1], inner(x)));
      case "first": return items(A(0))[0] ?? null;
      case "distinct": return items(A(0)).filter((v, i, l) => l.findIndex((x) => same(x, v)) === i);
      case "join": { const sep = args.length > 1 ? A(1) : ", "; return items(A(0)).filter((v) => v !== null && v !== "").map(text).join(sep); }
      case "cat": return args.map((a) => text(ev(a, sc))).join("");
      case "coalesce": { for (const a of args) { const v = ev(a, sc); if (v !== null && v !== "") return v; } return null; }
      case "lower": { const v = A(0); return v === null ? null : v.toLowerCase(); }
      case "today": return new Day(new Date(Date.parse(sc.$now)).toISOString().slice(0, 10));
      case "month": { const d = isDay(A(0)); return d === null ? null : d.text.slice(0, 7); }
      case "start-of-month": { const d = isDay(A(0)); return d === null ? null : new Day(`${d.text.slice(0, 7)}-01`); }
      case "start-of-week": { const d = isDay(A(0)); return d === null ? null : d.plus(-d.weekday()); }
      case "add-days": { const d = isDay(A(0)), n = number(A(1)); return d === null || n === null ? null : d.plus(Number(n.toString())); }
      case "short-date": { const d = isDay(A(0)); return d === null ? null : `${Number(d.text.slice(8))} ${MONTHS[Number(d.text.slice(5, 7)) - 1]}${d.text.slice(0, 4) === sc.$now.slice(0, 4) ? "" : ` ${d.text.slice(0, 4)}`}`; }
      default: throw new Expr2Error("EXPR_OPERATOR", `${op} is not covered by this evaluator`);
    }
  };
  return ev(tree, scope);
}
