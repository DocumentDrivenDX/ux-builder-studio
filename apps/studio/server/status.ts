/* Where an app stands, for the builder's status strip (the product
   assessment's O2): one read that answers "is it ready?". It gathers what the
   studio already knows (the draft's verdict and checks, what this host still
   needs to set up, the latest release, who it is shared with and how many
   people used it lately) and decides nothing; the strip words it. */
import { connectorHandlers, runChecks } from "@ux-builder/app-definition";
import type { AppDefinition } from "@ux-builder/app-runtime/contract";
import type { AppAccess } from "./access.js";
import { appNeeds, hostFacts } from "./needs.js";
import { draftIsReleased, readReleases } from "./releases.js";
import { sharingOf, type AppStatus } from "../src/status-strip.js";

export { sharingOf, type AppStatus };

type Verdict = { renderable: boolean; errors: unknown[]; warnings: unknown[] };

export async function appStatus(
  id: string,
  app: { definition: AppDefinition; version: number; verdict: Verdict },
  access: AppAccess,
  people: number,
): Promise<AppStatus> {
  const doc = app.definition as any;
  const hasChecks = !!(doc.extensions?.["umf.app"]?.checks ?? []).length;
  const [run, needs] = await Promise.all([
    hasChecks ? runChecks(app.definition, { handlers: connectorHandlers({ mode: "sample" }) }).catch(() => null) : Promise.resolve(null),
    appNeeds(app.definition, await hostFacts()),
  ]);
  const latest = readReleases(id).releases.at(-1) ?? null;
  return {
    version: app.version,
    renderable: app.verdict.renderable,
    problems: app.verdict.errors.length,
    warnings: app.verdict.warnings.length,
    checks: run ? { ran: run.ran, passed: run.passed, failed: run.failed } : null,
    services: { ready: needs.ready, missing: needs.missing },
    release: latest ? { release: latest.release, version: latest.version, at: latest.at } : null,
    upToDate: !!latest && draftIsReleased(id, latest, app.version, app.definition),
    sharing: sharingOf(access),
    people,
  };
}
