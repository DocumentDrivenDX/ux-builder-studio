/* The design system's coverage: what an app built in the studio gets of ux-builder's
   design system through umf.ux (design-coverage.json), checked against the sources
   it describes, and the page made from it.

   Checks, each way round:
   - every export in the design system's catalogue has one entry, and every entry is
     in the catalogue;
   - what the map says the runtime renders (offered, frame) is what the runtime
     imports, and everything it imports is in the map as offered or frame;
   - what comes inside another part (inside) is in that part's source;
   - what the studio uses (studio) is imported by the studio's screens and not by
     the runtime;
   - every umf.ux construct the map names is in the vocabulary, and every region
     kind, control and frame the vocabulary offers is backed by an offered part;
   - the page is the one the map makes.

   node packages/app-runtime/scripts/design-coverage.mjs           check, exit 1 on problems
   node packages/app-runtime/scripts/design-coverage.mjs --write   also write the page */
import { readFileSync, readdirSync, writeFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const at = (...p) => join(repo, ...p);
const json = (...p) => JSON.parse(readFileSync(at(...p), "utf8"));

export const PAGE = "docs/helix/02-design/design-system-coverage.md";
export const GROUPS = { widgets: "Widgets", patterns: "Patterns", assistant: "Assistant", adaptiveCards: "Adaptive Cards" };
const STATUSES = ["offered", "inside", "frame", "studio", "not-offered", "not-ui"];
/* The vocabulary's choices each of which must be backed by something offered. */
const BACKED = [["region", "kind"], ["control", "control"], ["shell", "frame"]];

export function coverage() { return json("packages", "app-runtime", "design-coverage.json"); }

function files(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === "node_modules" ? [] : files(p);
    return /\.(tsx?|jsx?|mjs)$/.test(f) && !/\.(test|stories)\./.test(f) ? [p] : [];
  });
}

/** The names a source tree imports from the design system's packages. */
function designImports(dir) {
  const names = new Set();
  for (const f of files(dir)) {
    for (const m of readFileSync(f, "utf8").matchAll(/import\s*\{([^}]*)\}\s*from\s*"@ux-builder\/ui(?:\/(?:patterns|assistant|adaptive-cards))?"/g)) {
      for (const part of m[1].split(",")) {
        const name = part.replace(/^\s*type\s+/, "").split(/\s+as\s+/)[0].trim();
        if (name) names.add(name);
      }
    }
  }
  return names;
}

/** umf.ux's constructs: "<definition>.<property>" and the values of its enumerations. */
function vocabulary() {
  const schema = json("packages", "app-definition", "vocabularies", "umf.ux.0.1.0.json").schema;
  const defs = { ...schema.$defs, ...Object.fromEntries(Object.entries(schema.properties).filter(([, v]) => v.properties)) };
  const props = (def, prop) => defs[def]?.properties?.[prop];
  const values = (def, prop) => props(def, prop)?.enum ?? props(def, prop)?.items?.enum ?? null;
  return { has: (def, prop) => !!props(def, prop), values };
}

export function problems(map = coverage()) {
  const out = [];
  const catalogue = json("vendor", "ux-builder", "packages", "ui", "catalogue.json");
  const listed = new Map();
  for (const group of Object.keys(GROUPS)) for (const e of catalogue[group]) listed.set(`${group}/${e.name}`, e);
  const entries = new Map();
  for (const e of map.entries) {
    const key = `${e.group}/${e.name}`;
    if (entries.has(key)) out.push(`${e.name}: listed twice`);
    entries.set(key, e);
    if (!listed.has(key)) out.push(`${e.name}: not in the design system's catalogue (${e.group}); remove it or correct its group`);
    if (!STATUSES.includes(e.status)) out.push(`${e.name}: status ${e.status} is not one of ${STATUSES.join(", ")}`);
    if (!e.note) out.push(`${e.name}: says nothing about what it is (note)`);
    if (e.status === "offered" && !e.umf?.length) out.push(`${e.name}: offered, but names no umf.ux construct that gives it`);
    if (e.status === "not-offered" && !e.instead) out.push(`${e.name}: not offered, but doesn't say what to build meanwhile (instead)`);
  }
  for (const key of listed.keys()) if (!entries.has(key)) out.push(`${key.split("/")[1]}: new in the design system's catalogue (${key.split("/")[0]}); decide what apps get of it`);

  const runtime = designImports(at("packages", "app-runtime", "src"));
  const studio = designImports(at("apps", "studio", "src"));
  const byName = new Map(map.entries.map((e) => [e.name, e]));
  for (const e of map.entries) {
    const renders = e.status === "offered" || e.status === "frame";
    if (renders && !runtime.has(e.name)) out.push(`${e.name}: the map says the runtime uses it (${e.status}), but the runtime doesn't import it`);
    if (!renders && runtime.has(e.name)) out.push(`${e.name}: the runtime imports it, but the map says ${e.status}`);
    if (e.status === "studio" && !studio.has(e.name)) out.push(`${e.name}: the map says the studio uses it, but the studio's screens don't import it`);
    if (e.status === "inside") {
      const via = byName.get(e.via);
      if (!via || !["offered", "frame"].includes(via.status)) out.push(`${e.name}: comes inside ${e.via}, which apps don't get`);
      const source = via && listed.get(`${via.group}/${via.name}`)?.source;
      const file = source && at("vendor", "ux-builder", "packages", "ui", source.split("#")[0]);
      if (!file || !new RegExp(`\\b${e.name}\\b`).test(readFileSync(file, "utf8"))) out.push(`${e.name}: not found in ${e.via}'s source (${source ?? "unknown"})`);
    }
  }
  for (const name of runtime) if (!byName.has(name) && !/^icon[A-Z]/.test(name)) out.push(`${name}: the runtime imports it, but it isn't in the map`);

  const vocab = vocabulary();
  const backed = new Set();
  for (const e of map.entries) {
    for (const ref of e.umf ?? []) {
      const m = /^(\w+)\.(\w+)(?:=(.+))?$/.exec(ref);
      if (!m) { out.push(`${e.name}: ${ref} isn't <definition>.<property>[=<value>]`); continue; }
      const [, def, prop, value] = m;
      if (!vocab.has(def, prop)) out.push(`${e.name}: umf.ux has no ${def}.${prop}`);
      else if (value && !(vocab.values(def, prop) ?? []).includes(value)) out.push(`${e.name}: umf.ux ${def}.${prop} has no value ${value}`);
      if (value && ["offered", "inside"].includes(e.status)) backed.add(ref);
    }
  }
  for (const [def, prop] of BACKED) {
    for (const value of vocab.values(def, prop) ?? []) if (!backed.has(`${def}.${prop}=${value}`)) out.push(`umf.ux ${def}.${prop}=${value}: no design-system part is mapped to it`);
  }
  return out;
}

const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const umfList = (e) => (e.umf ?? []).map((u) => `\`${u}\``).join(", ");

/** The page: a summary, what apps get, what they don't yet (the next ones first), and the rest. */
export function page(map = coverage()) {
  const n = (status) => map.entries.filter((e) => e.status === status).length;
  const lines = [
    "# Design system coverage",
    "",
    "What an app built in the studio gets of ux-builder's design system (`@ux-builder/ui`) through umf.ux. umf.ux says what each part of a screen is for; the app runtime chooses the design system's parts that draw it. This page lists every export of the design system's catalogue and what an app gets of it.",
    "",
    "It is made from [design-coverage.json](../../../packages/app-runtime/design-coverage.json) by `node packages/app-runtime/scripts/design-coverage.mjs --write`. The studio's tests check the map against the catalogue, the runtime's and the studio's imports, the design system's sources and the umf.ux vocabulary, so a part added to the design system, or a change in what the runtime draws, fails the tests until the map says what apps get of it.",
    "",
    `Of the catalogue's ${map.entries.length} exports: ${n("offered")} are offered to apps, ${n("inside")} come inside those, ${n("frame")} are in every app's frame, ${n("studio")} are used only by the studio's own screens, ${n("not-offered")} are not offered yet, and ${n("not-ui")} are hooks, functions and constants with nothing on screen.`,
    "",
    "Screen patterns (`screen.pattern`: collection, record, form, schedule, dashboard, queue, home) are hints only: a screen draws its regions whatever its pattern, so a queue screen is not the design system's WorkQueue, nor a dashboard screen its Dashboard.",
    "",
    "## What apps get",
    "",
    "| Part | Kind | Comes from umf.ux | What it is |",
    "| --- | --- | --- | --- |",
  ];
  const kind = (e) => ({ offered: "offered", inside: `inside ${e.via}`, frame: "every app" })[e.status];
  for (const e of map.entries.filter((e) => ["offered", "inside", "frame"].includes(e.status))) {
    lines.push(`| ${e.name} | ${kind(e)} | ${umfList(e)} | ${cell(e.note)} |`);
  }
  const missing = map.entries.filter((e) => e.status === "not-offered").sort((a, b) => Number(!!b.next) - Number(!!a.next));
  lines.push("", "## Not offered yet", "", "The ones to add first are marked **next**.", "", "| Part | | What it is | Meanwhile |", "| --- | --- | --- | --- |");
  for (const e of missing) lines.push(`| ${e.name} | ${e.next ? "**next**" : ""} | ${cell(e.note)} | ${cell(e.instead)} |`);
  lines.push("", "## Used only by the studio", "", "| Part | What it is |", "| --- | --- |");
  for (const e of map.entries.filter((e) => e.status === "studio")) lines.push(`| ${e.name} | ${cell(e.note)}${e.instead ? ` ${cell(e.instead)}` : ""} |`);
  lines.push("", "## Hooks, functions and constants", "", map.entries.filter((e) => e.status === "not-ui").map((e) => e.name).join(", ") + ".", "");
  return lines.join("\n");
}

/** For the App Expert: what apps can't have yet, and what to build meanwhile. */
export function notOffered(map = coverage()) {
  return map.entries.filter((e) => e.status === "not-offered").map((e) => ({ name: e.name, what: e.note, instead: e.instead, next: !!e.next }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = problems();
  if (process.argv.includes("--write")) writeFileSync(at(PAGE), page());
  else if (readFileSync(at(PAGE), "utf8") !== page()) found.push(`${PAGE} is out of date: run with --write`);
  for (const p of found) console.log(`- ${p}`);
  console.log(found.length ? `${found.length} problems` : "The design system's coverage is up to date");
  process.exit(found.length ? 1 : 0);
}
