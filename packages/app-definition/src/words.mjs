/* What the app keeps, in plain words (the product assessment's O4): each
   record as a sentence, its fields as things each row has, its calculated
   values in words, and who sees its rows. Written words come first (the
   descriptions the App Expert gives records, fields, calculated values and
   access rules); where there are none, the words are made from the
   definition, and an expression too involved to say plainly is left to the
   technical view (null) rather than said wrongly. */

import { parseRule } from "./expr.mjs";
import { refKey } from "./model.mjs";
import { actionCreates } from "./steps.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const lower = (s) => String(s ?? "").replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase());
const quote = (s) => `“${s}”`;

/** A record title as more than one (Time entry → time entries). */
export function plural(title) {
  const t = String(title ?? "");
  if (/[^aeiou]y$/i.test(t)) return `${t.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/i.test(t)) return `${t}es`;
  if (/person$/i.test(t)) return `${t.slice(0, -6)}${t.at(-6) === "P" ? "People" : "people"}`;
  return `${t}s`;
}

/** "a, b or c" */
export function orList(items, last = "or") {
  const xs = items.map(String);
  return xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} ${last} ${xs.at(-1)}`;
}

const article = (word) => (/^[aeiou]/i.test(word) ? "an" : "a");

/* What a field's type adds in words, where its name doesn't say it already. */
const TYPE_WORDS = {
  email: "an email address", hours: "in hours", money: "an amount of money", integer: "a whole number", number: "a number",
  date: "a date", time: "a time of day", datetime: "a date and time", longtext: "a longer text",
};

/* A link field's own name: "Lead" for lead_id, else the record it points at. */
const linkName = (idx, link, field) => lower(String(field.title ?? "").replace(/\s+(id|key)$/i, "") || idx.record(link.target)?.title || field.name);

/* The relationship whose key field this is (a link to another record), if any. */
const linkOf = (idx, rec, field) => [...idx.relationships.values()].find((r) => refKey(r.source) === refKey(rec.ref) && r.fieldName === field.name) ?? null;

/** One field as a thing each row has: "its rating: a whole number", "its lead (a person)", "whether it is billable", "its notes: a longer text (optional)". */
export function fieldWords(idx, rec, field) {
  const optional = field.nullability !== "required" ? " (optional)" : "";
  const link = linkOf(idx, rec, field);
  if (link) {
    const name = linkName(idx, link, field);
    const target = lower(idx.record(link.target)?.title ?? "");
    return `its ${name}${target && target !== name ? ` (${article(target)} ${target})` : ""}${field.description ? `: ${field.description}` : ""}${optional}`;
  }
  const name = lower(field.title);
  if (field.description) return `its ${name}: ${field.description}${optional}`;
  // Yes-or-no fields: "whether it is active", "whether edited by the person".
  if (field.type === "boolean") { const n = name.replace(/^is /, ""); return /\s/.test(n) ? `whether ${n}` : `whether it is ${n}`; }
  const kind = field.allowedValues.length ? orList(field.allowedValues) : TYPE_WORDS[field.type] ?? "";
  return `its ${name}${kind ? `: ${kind}` : ""}${optional}`;
}

/* ---------- expressions in words ---------- */

/* The words for one expression, seen from a row of `rec`. Collections carry
   the record their rows are, so a filter or sum inside them speaks of that
   record. Anything it can't say plainly makes the whole thing null. */
function say(idx, tree, ctx) {
  const t = (x, c = ctx) => say(idx, x, c);
  if (tree === null || tree === undefined) return { text: "nothing" };
  if (tree === "") return { text: "nothing" };
  if (typeof tree === "string") return { text: quote(tree) };
  if (typeof tree === "number") return { text: String(tree) };
  if (typeof tree === "boolean") return { text: tree ? "yes" : "no" };
  if (Array.isArray(tree)) {
    const parts = tree.map((x) => t(x));
    return parts.every(Boolean) ? { text: orList(parts.map((p) => p.text)), many: true } : null;
  }
  const op = Object.keys(tree)[0];
  const raw = tree[op];
  const args = Array.isArray(raw) ? raw : [raw];
  const all = (xs, c) => { const out = xs.map((x) => t(x, c)); return out.every(Boolean) ? out.map((o) => o.text) : null; };
  const join = (sep) => { const xs = all(args); return xs ? { text: xs.join(sep) } : null; };

  switch (op) {
    case "var": {
      const path = String(args[0] ?? "");
      if (path === "user.key" || path === "user.id") return { text: "the person using the app", person: true };
      if (path === "user.roles") return { text: "their roles", roles: true };
      if (path === "user.name") return { text: "their name" };
      const [scope, name] = path.split(".");
      if ((scope === "row" || scope === "outer") && name) {
        const rec = scope === "outer" ? ctx.outer ?? ctx.rec : ctx.rec;
        const f = rec?.fields.find((x) => x.name === name);
        const d = rec ? list(idx.derived.get(refKey(rec.ref))).find((x) => x.name === name) : null;
        const link = f && rec ? linkOf(idx, rec, f) : null;
        const word = link ? linkName(idx, link, f) : f ? lower(f.title) : d ? lower(d.title ?? d.name) : null;
        if (!word) return null;
        return { text: scope === "outer" ? `the ${lower(ctx.outer?.title ?? "")}'s ${word}`.replace("the 's ", "its ") : `its ${word}`, field: f, link };
      }
      if (scope === "params" && name) return { text: `the ${name.replace(/_/g, " ")} given` };
      return null;
    }
    case "==": case "!=": {
      const [a, b] = args.map((x) => t(x));
      if (!a || !b) return null;
      const not = op === "!=";
      if (b.person && a.link) return { text: `${a.text} is ${not ? "not " : ""}the person using the app` };
      if (args[1] === "") return { text: `${a.text} is ${not ? "filled in" : "empty"}` };
      return { text: `${a.text} is ${not ? "not " : ""}${b.text}` };
    }
    case "<": case "<=": case ">": case ">=": {
      const [a, b] = args.map((x) => t(x));
      if (!a || !b) return null;
      const dated = a.field && /date|time/.test(a.field.type);
      const words = dated
        ? { "<": "is before", "<=": "is on or before", ">": "is after", ">=": "is on or after" }[op]
        : { "<": "is less than", "<=": "is at most", ">": "is more than", ">=": "is at least" }[op];
      return { text: `${a.text} ${words} ${b.text}` };
    }
    case "and": return join(" and ");
    case "or": return join(", or ");
    case "not": { const a = t(args[0]); return a ? { text: `not (${a.text})` } : null; }
    case "present": { const a = t(args[0]); return a ? { text: `${a.text} is filled in` } : null; }
    case "in": {
      const [needle, hay] = args;
      if (typeof needle === "string" && hay && typeof hay === "object" && !Array.isArray(hay) && hay.var === "user.roles") {
        const role = idx.roles.get(needle);
        return { text: `the person using the app is ${article(role?.name ?? needle)} ${lower(role?.name ?? needle)}` };
      }
      const a = t(needle), b = t(hay);
      return a && b ? { text: `${a.text} is ${b.text}` } : null;
    }
    case "related": {
      const rel = idx.relationships.get(args[0]) ?? [...idx.relationships.values()].find((r) => r.name === args[0]);
      if (!rel || !ctx.rec) return null;
      // From the one side, the rows that point here; from the many side, the one row it points at.
      const many = refKey(rel.target) === refKey(ctx.rec.ref);
      const other = idx.record(many ? rel.source : rel.target);
      if (!other) return null;
      return { text: many ? `its ${lower(plural(other.title))}` : `its ${lower(other.title)}`, rows: other };
    }
    case "rows": {
      const rec = idx.recordById(args[0]);
      return rec ? { text: `all ${lower(plural(rec.title))}`, rows: rec } : null;
    }
    case "filter": {
      const from = t(args[0]);
      if (!from?.rows) return null;
      const cond = t(args[1], { rec: from.rows, outer: ctx.rec });
      return cond ? { text: `${from.text} where ${cond.text.replace(/\bits /g, "their ")}`, rows: from.rows } : null;
    }
    case "count": {
      const from = t(args[0]);
      if (!from?.rows) return null;
      if (args.length > 1) {
        const cond = t(args[1], { rec: from.rows, outer: ctx.rec });
        return cond ? { text: `the number of ${from.text} where ${cond.text.replace(/\bits /g, "their ")}` } : null;
      }
      return { text: `the number of ${from.text}` };
    }
    case "sum": case "min": case "max": {
      const from = t(args[0]);
      if (!from?.rows) return null;
      const fname = typeof args[1] === "string" ? args[1] : null;
      const f = fname ? from.rows.fields.find((x) => x.name === fname) ?? list(idx.derived.get(refKey(from.rows.ref))).find((x) => x.name === fname) : null;
      if (!f) return null;
      const what = { sum: "the total", min: "the smallest", max: "the largest" }[op];
      return { text: `${what} ${lower(f.title ?? f.name)} of ${from.text}` };
    }
    case "some": case "all": {
      const from = t(args[0]);
      if (!from?.rows) return null;
      const cond = t(args[1], { rec: from.rows, outer: ctx.rec });
      if (!cond) return null;
      const c = cond.text.replace(/\bits /g, "their ");
      return { text: op === "some" ? `there is one of ${from.text} where ${c}` : `for every one of ${from.text}, ${c}` };
    }
    case "+": return join(" plus ");
    case "-": return args.length === 1 ? (t(args[0]) ? { text: `minus ${t(args[0]).text}` } : null) : join(" minus ");
    case "*": return join(" times ");
    case "/": return join(" divided by ");
    case "round": { const a = t(args[0]); return a ? { text: `${a.text}, rounded` } : null; }
    case "coalesce": { const xs = all(args); return xs ? { text: `${xs.join(", or else ")}` } : null; }
    case "if": {
      const xs = all(args);
      if (!xs) return null;
      const parts = [];
      let i = 0;
      for (; i + 1 < xs.length; i += 2) parts.push(`if ${xs[i]}, ${xs[i + 1]}`);
      return { text: `${parts.join("; ")}; otherwise ${xs[i]}` };
    }
    case "today": return { text: "today" };
    case "now": return { text: "now" };
    case "date": { const a = t(args[0]); return a ? { text: `the date of ${a.text}` } : null; }
    case "month": { const a = t(args[0]); return a ? { text: `the month of ${a.text}` } : null; }
    case "start-of-week": { const a = t(args[0]); return a ? { text: `the Monday of the week of ${a.text}` } : null; }
    case "start-of-month": { const a = t(args[0]); return a ? { text: `the first day of the month of ${a.text}` } : null; }
    case "add-days": { const [a, n] = [t(args[0]), args[1]]; return a && typeof n === "number" ? { text: `${n} day${Math.abs(n) === 1 ? "" : "s"} ${n < 0 ? "before" : "after"} ${a.text}`.replace(/^-/, "") } : null; }
    case "hours": { const [a, b] = [t(args[0]), t(args[1])]; return a && b ? { text: `the hours from ${a.text} to ${b.text}` } : null; }
    case "trim": { const a = t(args[0]); return a ? { text: a.text } : null; }
    case "number": { const a = t(args[0]); return a ? { text: `${a.text} as a number` } : null; }
    case "duration-hours": { const a = t(args[0]); return a ? { text: `${a.text} in hours` } : null; }
    case "parse-date": { const a = t(args[0]); return a ? { text: `${a.text} as a date` } : null; }
    default: return null;
  }
}

/** An expression in plain words, seen from a row of `rec`; null when it can't be said plainly. */
export function expressionWords(idx, rec, expression) {
  try {
    const tree = typeof expression === "object" && expression && "language" in expression ? parseRule(expression) : expression;
    const out = say(idx, tree, { rec });
    if (!out?.text) return null;
    return out.text.length > 320 ? null : out.text;
  } catch {
    return null;
  }
}

/* What one row is: the record's description as written when it already says so
   ("A book someone has read"), else made into "A person is someone who logs time." */
function sentenceOf(name, description) {
  const d = String(description ?? "").trim().replace(/\.$/, "");
  if (!d) return null;
  if (/^(a|an|the|one|each|every)\b/i.test(d)) return `${d[0].toUpperCase()}${d.slice(1)}.`;
  return `${article(name).replace(/^a/, "A")} ${name} is ${lower(d)}.`;
}

/** A record in words: what one row is, what each has, what the app works out, who sees them, and how rows come to be. */
export function recordWords(idx, recordId) {
  const rec = idx.recordById(recordId);
  if (!rec) return null;
  const name = lower(rec.title);
  const rows = list(idx.app.samples?.records).find((s) => s.record?.element === rec.id)?.rows ?? [];
  const makers = [...idx.actions.values()].filter((a) => { const r = actionCreates(idx, a); return (typeof r === "string" ? r : r?.element) === rec.id; });
  const derived = list(idx.derived.get(refKey(rec.ref))).map((d) => {
    const words = d.description ?? expressionWords(idx, rec, d.expression);
    return { id: d.id, name: d.name, title: d.title ?? d.name, words, written: !!d.description };
  });
  const access = list(idx.app.access).filter((a) => a.record?.element === rec.id).map((a) => {
    const who = orList(list(a.roles).map((r) => plural(idx.roles.get(r)?.name ?? r)), "and");
    if (a.description) return a.description;
    if (!a.when) return `${who} see every ${name}`;
    const when = expressionWords(idx, rec, a.when);
    return when ? `${who} see ${article(name)} ${name} when ${when}` : `${who} see some ${lower(plural(rec.title))}, by a rule (see Technical)`;
  });
  return {
    id: rec.id,
    title: rec.title,
    plural: plural(rec.title),
    sentence: sentenceOf(name, rec.description),
    has: [...new Set(rec.fields.filter((f) => f.name !== rec.keyName).map((f) => fieldWords(idx, rec, f)))],
    worksOut: derived,
    sees: access.length ? access : [`Everyone who uses the app sees every ${name}.`],
    samples: rows.length,
    madeBy: makers.map((a) => a.name ?? a.id),
    source: idx.sourceOf?.(rec.id) ?? null,
  };
}
