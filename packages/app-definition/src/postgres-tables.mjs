const NATIVE = {
  string: () => ({ kind: "text" }),
  integer: () => ({ kind: "int8" }),
  decimal: (f) => ({ kind: "numeric", precision: f.facets?.precision ?? 18, scale: f.facets?.scale ?? 4 }),
  float: () => ({ kind: "float8" }),
  boolean: () => ({ kind: "boolean" }),
  date: () => ({ kind: "date" }),
  timestamp: () => ({ kind: "timestamptz" }),
  time: () => ({ kind: "text" }),
  uuid: () => ({ kind: "uuid" }),
};

const allow = { kind: "allow" };
const deny = { kind: "deny" };

/* The physical side of an app: a copy of the definition with umf.tables
   declarations for every record (columns, primary key, foreign keys and a
   row-level policy), which UMF compiles to PostgreSQL 18 SQL. The definition
   itself stays logical; this is derived per deployment. `indexed` (record id to field names) adds an index for each; `deferred` makes every foreign key DEFERRABLE INITIALLY
   DEFERRED, which umf.app.local-postgres/2 needs: an action's effects may
   touch parents and children in any order, and the host checks the keys once,
   after the last effect. */
export function withTables(doc, { deferred = false, indexed = new Map() } = {}) {
  const d = structuredClone(doc);
  const m = d.modules[0];
  // Records whose rows live in the data catalog get no table here, and links to them no database foreign key.
  const sourced = new Set((d.extensions?.["umf.app"]?.sources ?? []).map((s) => s.record?.element));
  if (sourced.size) {
    const gone = new Set();
    for (const e of m.elements) if (e.kind === "record" && sourced.has(e.id)) { gone.add(e.id); for (const mr of e.members ?? []) gone.add(mr.element); }
    m.elements = m.elements.filter((e) => !gone.has(e.id));
    m.relationships = (m.relationships ?? []).filter((r) => !sourced.has(r.source?.[0]?.element) && !sourced.has(r.target?.[0]?.element));
  }
  const els = new Map(m.elements.map((e) => [e.id, e]));
  const fks = d.extensions?.["umf.app"]?.foreignKeys ?? [];
  const rels = new Map((m.relationships ?? []).map((r) => [r.id, r]));
  const tables = m.elements
    .filter((e) => e.kind === "record")
    .map((rec) => ({
      id: rec.id,
      record: { module: m.id, element: rec.id },
      name: rec.id,
      columns: rec.members.map((mr) => {
        const f = els.get(mr.element);
        return { field: { module: m.id, element: f.id }, name: f.name ?? f.id, nativeType: (NATIVE[f.scalarType] ?? NATIVE.string)(f) };
      }),
      indexes: [...(indexed.get(rec.id) ?? [])].sort().map((name) => {
        const f = rec.members.map((mr) => els.get(mr.element)).find((el) => (el.name ?? el.id) === name);
        return { id: `ix_${name}`, name: `${rec.id}_${name}_ix`.slice(0, 63), fields: [{ module: m.id, element: f.id }], unique: false, include: [] };
      }),
      checks: [],
      foreignKeys: fks
        .filter((fk) => rels.get(fk.relationship)?.source?.[0]?.element === rec.id)
        .map((fk, i) => {
          const rel = rels.get(fk.relationship);
          return {
            id: `fk_${i}`,
            name: `${rec.id}_${fk.field.element.split("__")[1] ?? fk.field.element}_fk`.slice(0, 63),
            fields: [fk.field],
            target: { record: { module: m.id, element: rel.target[0].element }, key: rel.target[0].key ?? "pk" },
            onUpdate: "noAction",
            onDelete: "restrict",
            deferrable: deferred ? "deferred" : false,
          };
        }),
      // The studio runtime enforces umf.app access rules per person; the database
      // grants its person role full access and refuses batch writes.
      policy: { mode: "native-rls", person: { select: allow, insert: allow, update: allow, delete: allow }, batch: { select: allow, insert: deny, update: deny, delete: deny } },
    }));
  // UMF's table compiler sees only what it deploys: core records and relationships plus umf.tables.
  d.vocabularies = { "umf.tables": { version: "0.1.0" } };
  delete d.extensions;
  m.extensions = { "umf.tables": { profile: "postgresql18/0.1", tables, seedSets: [], commands: [] } };
  return d;
}
