/* Which screens of an app to open, and as whom: every screen once, as the first
   sample person whose roles may see it, and a screen about one row on the first row
   that person can see. Then everyone not yet seen, on a screen of their navigation. A screen nobody can open is said, with why, never skipped
   in silence. */
import { memoryHost } from "@ux-builder/app-definition";

const list = (v) => (Array.isArray(v) ? v : []);
const allows = (roles, person) => !list(roles).length || list(roles).some((r) => person.roles.includes(r));

export async function visitsFor(definition) {
  const ux = definition.extensions?.["umf.ux"] ?? {};
  const people = list(definition.extensions?.["umf.app"]?.samples?.identities);
  const host = memoryHost(definition);
  const seen = new Map();
  const rowsFor = async (person) => {
    if (!seen.has(person.id)) seen.set(person.id, (await host.snapshot(person)).records);
    return seen.get(person.id);
  };
  const visits = [], notOpened = [];
  for (const screen of list(ux.screens)) {
    const may = people.filter((p) => allows(screen.roles, p));
    if (!may.length) { notOpened.push({ screen: screen.id, why: "no sample person has a role that may see it" }); continue; }
    if (!screen.param) { visits.push({ screen: screen.id, person: may[0].id }); continue; }
    const record = host.idx.record(screen.param.record);
    let found = null;
    for (const p of may) {
      const row = list((await rowsFor(p))[record?.id])[0];
      if (row) { found = { screen: screen.id, person: p.id, param: String(row[record.keyName]) }; break; }
    }
    if (found) visits.push(found);
    else notOpened.push({ screen: screen.id, why: `no one who may see it has a ${record?.name ?? "row"} in the sample data to open it on` });
  }
  /* Navigation is each person's own, so everyone is seen in the app at least once: on a screen they start from. */
  for (const p of people) {
    if (visits.some((v) => v.person === p.id)) continue;
    const start = list(ux.shell?.navigation).find((n) => allows(n.roles, p) && list(ux.screens).some((x) => x.id === n.screen && !x.param && allows(x.roles, p)));
    if (start) visits.push({ screen: start.screen, person: p.id });
  }
  return { visits, notOpened };
}

/* The page's address for a visit: the same address the app gives the screen (hrefOf). */
export const addressOf = (base, { screen, person, param }) =>
  `${base}?as=${encodeURIComponent(person)}#${encodeURIComponent(screen)}${param != null ? `/${encodeURIComponent(param)}` : ""}`;
