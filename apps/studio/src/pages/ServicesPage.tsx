/* The platform's services: every capability Batten provides, read from
   Batten's own service inventory, grouped by what the studio does with it
   (apps built here use it; the studio itself uses it; not in the studio yet),
   with which provider answers each on this host. */
import { useEffect, useState } from "react";
import { Card, Notice, Skeleton } from "@ux-builder/ui";
import { Page, PageHeader, Stack } from "@ux-builder/ui/patterns";
import type { StudioService } from "../api";
import { gaps as readGaps, type StudioGap } from "../batten";
import { useSession } from "../session";
import { ServiceDetail, USE_LABEL, useServices } from "../components/Services";

const GROUPS: StudioService["use"][] = ["apps", "studio", "not-yet"];

/** The platform services apps here can use (Batten's), what each is for, and the gaps the App Expert has noted for the studio's builders. */
export function ServicesPage() {
  const { catalog, error } = useServices();
  const [selected, setSelected] = useState<string | null>(() => new URLSearchParams(window.location.search).get("service"));
  useEffect(() => {
    if (!catalog) return;
    if (!selected || !catalog.services.some((s) => s.id === selected)) setSelected(catalog.services[0]?.id ?? null);
  }, [catalog, selected]);
  useEffect(() => { if (selected) window.history.replaceState(null, "", `/services?service=${encodeURIComponent(selected)}`); }, [selected]);

  const service = catalog?.services.find((s) => s.id === selected) ?? null;
  return (
    <Page>
      <Stack gap={5}>
        <PageHeader title="Services" description={
          <>
            What apps here can run on. These are the services of{" "}
            <a className="studio-link" href={catalog?.source.repository ?? "https://github.com/DocumentDrivenDX/batten"} target="_blank" rel="noreferrer">Batten</a>,
            the platform apps are published to, as its service inventory lists them. Apps built here use the first group; the rest is what Batten offers that the studio doesn't build with yet.
          </>
        } />
        {error ? <Notice tone="error" title={error} role="alert" /> : null}
        <div className="catalog">
          <nav className="catalog__tree" aria-label="Services">
            {catalog === null ? <Skeleton lines={8} /> : GROUPS.map((g) => {
              const items = catalog.services.filter((s) => s.use === g);
              return items.length ? (
                <section key={g} className="catalog__schema" aria-label={USE_LABEL[g]}>
                  <h2 className="catalog__schema-name">{USE_LABEL[g]}</h2>
                  <ul className="catalog__tables">
                    {items.map((s) => (
                      <li key={s.id}>
                        <button type="button" className="catalog__table" aria-current={selected === s.id ? "true" : undefined} onClick={() => setSelected(s.id)} data-non-agent="choosing a service only changes which one this page describes">
                          <span className="catalog__table-name">{s.title}</span>
                          <span className="catalog__table-access">{s.status === "shipped" ? (s.provider ? "On this host" : "Shipped") : s.status === "designed" ? "Designed" : "Requested"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null;
            })}
          </nav>
          <div className="catalog__detail">
            {catalog && service ? <ServiceDetail service={service} host={catalog.host} /> : <Skeleton lines={8} />}
          </div>
        </div>
        <Gaps />
      </Stack>
    </Page>
  );
}

/* What people asked the App Expert for that the studio can't build yet, as it
   noted each one: what to add to the studio next. Shown to people who build.
   Read from the studio's records on the Batten host, which shows them to
   builders only. */
function Gaps() {
  const { me } = useSession();
  const [gaps, setGaps] = useState<StudioGap[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!me?.builder) return;
    readGaps(me).then((g) => { setGaps(g); setError(null); }, (e: Error) => setError(e.message));
  }, [me]);
  if (!me?.builder) return null;
  if (error) return <Notice tone="warning" title={`The studio's records host didn't answer: ${error}`} />;
  if (!gaps) return null;
  return (
    <Card title="What people needed that the studio can't build yet">
      {gaps.length ? (
        <ul className="studio-list">
          {gaps.map((g) => (
            <li key={g.id}>
              <strong>{g.need}</strong>: {g.why}
              <span className="studio-meta"> {g.service ? `Needs ${g.service}. ` : ""}{g.appId ? `In ${g.appId}, ` : ""}{new Date(g.at).toLocaleDateString()}</span>
            </li>
          ))}
        </ul>
      ) : <p className="studio-meta">Nothing yet. When the App Expert can't build something someone asks for, it notes it here.</p>}
    </Card>
  );
}
