/* The app room's host: the agent's actions here run through the same studio
   state and API as the person's own edits, after the same JSON Schema check
   the agent's input already passed. */
import { useEffect, useMemo, useState } from "react";
import Ajv from "ajv";
import { catalogData, type RoomResult } from "@ouispec/bindings";
import { useRoomRegistration } from "@ouispec/bindings/react";
import { describePart, prdOf } from "@ux-builder/app-definition";
import { tryExpression } from "./try-expression";
import { createRuntime, describeScreen, indexOf, runOffer } from "@ux-builder/app-runtime";
import { appRoom, type AppCtx } from "./catalog";
import { describeProblem, PANELS, reportAppOpen, useStudio, type Panel } from "../../studio";
import { useBrand, type BrandResult } from "../../brand/brand";
import { setStudioAppearance, useStudioAppearance } from "../../appearance";
import { planShown } from "../plan";
import { placesFor, useAccount } from "../../account";
import { noteGap } from "../../batten";
import { useSession } from "../../session";
import { api, httpClient, onChange, type Activity, type AppNotice, type Needs, type ServiceCatalog } from "../../api";

const asRoom = (r: BrandResult): RoomResult => (r.ok ? { ok: true, ...(r.data ? { data: r.data } : {}) } : { ok: false, code: r.code, message: r.message });

const DATA = catalogData(appRoom);
const ajv = new Ajv({ allErrors: true, strict: false });
const validators = Object.fromEntries(appRoom.actions.map((a) => [a.id, ajv.compile(a.input as object)]));

const NEED_WORD = { ready: "ready", missing: "missing", unchecked: "declared (only a real call shows it)" } as const;

/* The app's services, as its Services panel shows them, for the agent. */
function useAppServices(appId: string, version: number | undefined) {
  const [needs, setNeeds] = useState<Needs | null>(null);
  const [catalog, setCatalog] = useState<ServiceCatalog | null>(null);
  useEffect(() => { api.services().then(setCatalog, () => {}); }, []);
  useEffect(() => {
    const load = () => api.needs(appId).then(setNeeds, () => {});
    void load();
    return onChange((e) => { if (e.appId === appId && e.kind === "release") void load(); });
  }, [appId, version]);
  return useMemo(() => {
    if (!needs || !catalog) return { host: "", ready: false, uses: [], couldUse: [], notExpressible: [] };
    const title = (iface: string) => catalog.services.find((x) => x.interface?.id === iface)?.title ?? iface;
    const used = new Set(needs.requirements.map((n) => n.interface.id));
    return {
      host: needs.host.id,
      ready: needs.ready,
      uses: needs.requirements.map((n) => `${title(n.interface.id)}: ${n.title}${n.required ? "" : " (optional)"} [${NEED_WORD[n.status]}]${n.provider ? `, from ${n.provider}` : ""}`),
      couldUse: catalog.services.filter((x) => x.use === "apps" && !used.has(x.interface?.id ?? "")).map((x) => `${x.title}: ${x.apps?.uses ?? x.summary}`),
      notExpressible: needs.gaps.map((g) => `${g.what}: ${g.why}`),
    };
  }, [needs, catalog]);
}

/* The app's activity and notices, for the agent: numbers only (never who used it). */
function useAppActivity(appId: string, canEdit: boolean) {
  const [activity, setActivity] = useState<Activity | null>(null);
  const [notices, setNotices] = useState<AppNotice[]>([]);
  useEffect(() => {
    if (!canEdit) return;
    const load = () => {
      api.activity(appId).then(setActivity, () => {});
      api.allNotices(appId).then((r) => setNotices(r.notices), () => {});
    };
    load();
    return onChange((e) => { if (e.appId === appId && (e.kind === "release" || e.kind === "notices")) load(); });
  }, [appId, canEdit]);
  return useMemo(() => {
    if (!activity) return { summary: "" };
    const u = activity.usage;
    return {
      summary: JSON.stringify({
        people7: u.people7, people30: u.people30, visits30: u.visits30, changes30: u.changes30, lastUsed: u.lastUsed,
        releases: u.releases.map((r) => `${r.release === 0 ? "draft" : `release ${r.release}`}: ${r.people} people`),
        liveData: activity.data.live?.exists ? { rows: activity.data.live.rows, bytes: activity.data.live.bytes, records: activity.data.live.tables.map((t) => `${t.record}: ${t.rows}`) } : "not published",
        lifecycle: activity.lifecycle, purge: activity.purge.why,
        notices: notices.map((n) => `${n.tone}: ${n.title ? `${n.title}. ` : ""}${n.message}${n.current ? "" : " (not showing now)"}`),
      }),
    };
  }, [activity, notices]);
}

export function AppRoom() {
  const s = useStudio();
  const b = useBrand();
  const look = useStudioAppearance();
  const account = useAccount();
  const { me } = useSession();
  const places = useMemo(() => placesFor(account), [account]);
  const services = useAppServices(s.appId, s.view?.version);
  const activity = useAppActivity(s.appId, !!s.view?.access?.edit);
  /* The preview as a sample person has it now: their runtime (the app's definition and their
     sample data) and where they are (the screen asked for, else the preview's, else their home). */
  const previewAt = async (input: { person?: string; screen?: string; param?: string }) => {
    const def = s.view?.definition;
    if (!def) return { ok: false as const, code: "NO_APP", message: "No app is open" };
    const person = s.people.find((p) => p.id === (input.person ?? s.person?.id)) ?? s.people[0];
    if (!person) return { ok: false as const, code: "NO_PEOPLE", message: "The app has no sample people yet: add them (setIdentities, with a person for each role) before using the preview" };
    const client = httpClient(def.id, person);
    const rt = createRuntime(def, indexOf(def), person, await client.snapshot());
    const location = input.screen ? { screen: input.screen, ...(input.param != null ? { param: input.param } : {}) } : input.person && input.person !== s.person?.id ? null : s.location ?? null;
    return { ok: true as const, person, client, rt, location };
  };
  const inboxOf = async (person: string) => {
    try {
      const r = await api.inbox(s.appId, { live: false, as: person });
      return r.messages.slice(0, 10).map((m) => ({ subject: m.subject ?? "", body: m.body.slice(0, 300), sentAt: m.sentAt, unread: !m.readAt }));
    } catch {
      return [];
    }
  };
  const ctx: AppCtx = useMemo((): AppCtx => ({
    setStudioAppearance: (input) => setStudioAppearance(look, input.appearance),
    proposePlan: (input) => planShown(input),
    async applyOperations(input) {
      const previous = s.view?.version ?? null;
      const r = await s.apply(input.operations as never, input.summary, "assistant");
      if (r.ok) {
        const c = r.checks;
        const checks = !c ? "This app has no checks yet." : c.failed
          ? `${c.failed} of ${c.ran} checks fail: ${c.failing.map((f) => `${f.id} "${f.title}" (step ${f.step}): ${f.message}`).join("; ")}. Fix each: if the app is wrong, change the app; if the check is wrong (a step runs as someone who can't see the row, or expects the wrong code), change the check.`
          : `All ${c.ran} checks pass.`;
        if (r.unchanged) return { ok: true, data: { version: r.version, unchanged: "These operations change nothing in the app, so no version was saved.", checks } };
        // app, previous and checkCount are for the person's change card (ChatPanel), not the model.
        return { ok: true, data: { app: s.appId, version: r.version, previous, databaseRedeployed: r.redeployed, checks, ...(c ? { checkCount: { ran: c.ran, failed: c.failed } } : {}) } };
      }
      const problems = (r.errors ?? []).slice(0, 25).map(describeProblem);
      return { ok: false, code: r.code, message: problems.length ? `${r.message}\n- ${problems.join("\n- ")}` : r.message };
    },
    setPreview(input) {
      s.setTab("preview");
      if (input.person) {
        if (!s.people.some((p) => p.id === input.person)) return { ok: false, code: "UNKNOWN_PERSON", message: `No sample person ${input.person}; people: ${s.people.map((p) => p.id).join(", ")}` };
        s.setPerson(input.person);
      }
      if (input.screen) {
        const screens = s.view?.definition.extensions?.["umf.ux"]?.screens ?? [];
        if (!screens.some((x: any) => x.id === input.screen)) return { ok: false, code: "UNKNOWN_SCREEN", message: `No screen ${input.screen}` };
        s.setLocation({ screen: input.screen, param: input.param });
      }
      if (input.appearance) s.apply([{ op: "setLook", args: { appearance: input.appearance } }], `Preview in ${input.appearance} appearance`, "assistant");
      return { ok: true };
    },
    async readPreview(input) {
      const shown = ctx.setPreview(input);
      if (!shown.ok) return shown;
      const at = await previewAt(input);
      if (!at.ok) return at;
      const report = describeScreen(at.rt, at.location, { week: input.week, rows: input.rows, filters: input.filters });
      if ("ok" in report) return report;
      return { ok: true, data: { ...report, inbox: await inboxOf(at.person.id) } };
    },
    async usePreview(input) {
      const shown = ctx.setPreview({ person: input.person, screen: input.screen, param: input.param });
      if (!shown.ok) return shown;
      const at = await previewAt(input);
      if (!at.ok) return at;
      const { ref, row, selection, inputs, line, day, amount, week, start, end, to, comment } = input;
      const out = await runOffer(at.rt, at.client, at.location, { ref, row, selection, inputs, line, day, amount, week, start, end, ...(to !== undefined ? { to } : {}), ...(comment !== undefined ? { comment } : {}) });
      if (!out.ok) return { ok: false, code: out.code, message: out.message };
      // Where the person is now: where the action took them, else the same screen; read afresh.
      const next = "navigate" in out && out.navigate ? out.navigate : at.location;
      if (next) s.setLocation(next);
      const after = await previewAt({ person: at.person.id, screen: next?.screen, param: next?.param });
      const screen = after.ok ? describeScreen(after.rt, next, { week: week ?? day }) : after;
      return { ok: true, data: { told: out.message, ...("created" in out && out.created ? { created: out.created } : {}), ...("same" in out ? { nothingRan: true } : {}), screen } };
    },
    async tryExpression(input) {
      if (!s.view) return { ok: false, code: "NO_APP", message: "No app is open" };
      const person = s.people.find((p) => p.id === (input.person ?? s.person?.id)) ?? s.people[0];
      if (!person) return { ok: false, code: "NO_PEOPLE", message: "The app has no sample people yet: add them (setIdentities, with a person for each role) before using the preview" };
      const early = tryExpression(s.view.definition, null, person, input);
      if (early) return early;
      try {
        return tryExpression(s.view.definition, await httpClient(s.view.definition.id, person).snapshot(), person, input)!;
      } catch (e: any) {
        return { ok: false, code: e?.code ?? "EXPR_FAILED", message: e?.message ?? String(e) };
      }
    },
    async runSchedule(input) {
      if (!s.view) return { ok: false, code: "NO_APP", message: "No app is open" };
      try {
        const r = await api.runSchedule(s.view.definition.id, input.schedule);
        if (!r.ok) return { ok: false, code: r.code ?? "REFUSED", message: r.message ?? "The schedule's action was refused" };
        return { ok: true, data: { changed: r.changed, sent: r.delivery.sent, notSent: r.delivery.refused } };
      } catch (e: any) {
        return { ok: false, code: e?.body?.code ?? "SCHEDULE_FAILED", message: e?.body?.message ?? e?.message ?? String(e) };
      }
    },
    async checkDesign() {
      if (!s.view) return { ok: false, code: "NO_APP", message: "No app is open" };
      try {
        const r = await api.designCheck(s.view.definition.id, true);
        if (r.status !== "done") return { ok: false, code: r.status === "off" ? "DESIGN_CHECK_OFF" : "DESIGN_CHECK_FAILED", message: `${"why" in r ? r.why : "It is still running"} The app can still be published.` };
        const { findings, notOpened, screens } = r.report;
        const mine = findings.filter((f) => f.whose === "app");
        const studioErrors = findings.filter((f) => f.whose === "studio" && f.severity === "error");
        return { ok: true, data: { version: r.version, screensOpened: screens.length, toFix: mine.slice(0, 25).map((f) => ({ severity: f.severity, rule: f.rule, what: f.message, screens: f.screens, seenIn: f.seen, ...(f.fix ? { fix: f.fix } : {}) })), notOpened, ...(studioErrors.length ? { studioErrors: studioErrors.slice(0, 10).map((f) => ({ rule: f.rule, what: f.message, screens: f.screens })) } : {}), inTheStudio: findings.length - mine.length - studioErrors.length } };
      } catch (e: any) {
        return { ok: false, code: e?.body?.code ?? "DESIGN_CHECK_FAILED", message: e?.body?.message ?? e?.message ?? String(e) };
      }
    },
    readDefinition(input) {
      if (!s.view) return { ok: false, code: "NO_APP", message: "No app is open" };
      try {
        return { ok: true, data: describePart(s.view.definition, input) };
      } catch (e: any) {
        return { ok: false, code: e?.code ?? "UNKNOWN_PART", message: e?.message ?? String(e) };
      }
    },
    async noteStudioGap(input) {
      try {
        if (!me) return { ok: false, code: "SIGNED_OUT", message: "Sign in to note a gap" };
        await noteGap(me, { ...input, appId: s.view?.definition.id });
        return { ok: true, message: "Noted for the studio's builders" };
      } catch (e: any) {
        return { ok: false, code: "GAP_NOT_NOTED", message: e?.message ?? String(e) };
      }
    },
    showPanel(input) {
      if (!PANELS.some((p) => p.id === input.panel)) return { ok: false, code: "UNKNOWN_PANEL", message: `No panel ${input.panel}` };
      s.setPanel(input.panel as Panel);
      return { ok: true };
    },
    async createVariant(input) {
      const r = await s.variant(input.name, input.note, "assistant");
      return r.ok ? { ok: true, data: { id: r.id } } : { ok: false, code: "VARIANT_FAILED", message: r.message ?? "Could not create the variant" };
    },
    async restoreVersion(input) {
      const r = await s.restore(input.version, "assistant");
      return r.ok ? { ok: true } : { ok: false, code: "RESTORE_FAILED", message: r.message ?? "Could not restore" };
    },
    async resetData() {
      await s.reset();
      return { ok: true };
    },
    async captureBrand(input) {
      s.setPanel("brand");
      return asRoom(await b.captureFromUrl(input.url));
    },
    async setBrandDesignSystem(input) {
      s.setPanel("brand");
      return asRoom(await b.setDesignSystem(input.designSystem));
    },
    async chooseBrandOption(input) {
      s.setPanel("brand");
      if (input.appearance) b.setAppearance(input.appearance);
      return asRoom(await b.chooseOption(input.option, input.name, "assistant"));
    },
    async adjustBrandOption({ option, ...adjust }) {
      s.setPanel("brand");
      return asRoom(await b.adjustOption(option, adjust as Record<string, number>));
    },
    resetBrandOption(input) {
      s.setPanel("brand");
      return asRoom(b.resetOption(input.option));
    },
    showBrandSources(input) {
      s.setPanel("brand");
      return asRoom(b.showSources(input.kit, input.version ?? null));
    },
    captureBrandLogo() {
      s.setPanel("brand");
      return { ok: true, data: { shown: "The Brand and style panel; the person adds the logo file there" } };
    },
    async applyBrandKit(input) {
      return asRoom(await b.applyKit(input.kit, "assistant"));
    },
    async stopBrandKit() {
      return asRoom(await b.stopUsingKit("assistant"));
    },
    async saveBrandToLibrary(input) {
      s.setPanel("brand");
      if (input.versionOf) return asRoom(await b.saveToLibrary({ versionOf: input.versionOf, ...(input.note ? { note: input.note } : {}) }, "assistant"));
      const place = input.keepFor ? places.find((p) => p.value === input.keepFor) : places[0];
      if (!place) return { ok: false, code: "UNKNOWN_PLACE", message: `Can't keep it for ${input.keepFor ?? "anyone"}; places: ${places.map((p) => p.value).join(", ") || "none (only builders keep brand kits)"}` };
      return asRoom(await b.saveToLibrary({ name: input.name?.trim() || b.current?.name || "Brand", scope: place.scope }, "assistant"));
    },
    async updateBrandKit() {
      return asRoom(await b.updateKit("assistant"));
    },
    draftNotice({ roles, groups, ...rest }) {
      if (!s.view?.access?.edit) return { ok: false, code: "READ_ONLY", message: "Only those who may change the app post its notices" };
      s.setNoticeDraft({ ...rest, ...(roles?.length || groups?.length ? { audience: { ...(roles?.length ? { roles } : {}), ...(groups?.length ? { groups } : {}) } } : {}) });
      s.setPanel("notices");
      return { ok: true, data: { shown: "The draft is in the Notices panel; the person checks it and posts it (you don't)" } };
    },
  }), [s, b, look, places, me]);

  const run = (actionId: string, input: Record<string, unknown>): RoomResult | Promise<RoomResult> => {
    const action = appRoom.actions.find((a) => a.id === actionId);
    const validate = validators[actionId];
    if (!action || !validate) return { ok: false, code: "UNKNOWN_ACTION", message: `No action ${actionId}` };
    if (!validate(input)) return { ok: false, code: "INVALID_INPUT", message: ajv.errorsText(validate.errors) };
    return action.run(ctx, input as never);
  };

  const def = s.view?.definition;
  const summary = s.view?.summary;
  const screens: string[] = (def?.extensions?.["umf.ux"]?.screens ?? []).map((x: any) => `${x.id}${x.param ? ` (param ${x.param.id})` : ""}`);
  // The requirements document's gaps, from the definition alone (the panel adds the checks' results).
  const requirements = useMemo(() => {
    if (!def) return { gaps: [], sections: "{}" };
    const m = prdOf(def, { version: s.view?.version ?? null });
    return {
      gaps: m.gaps.map((g: { section: string; what: string }) => `${g.section}: ${g.what}`),
      sections: JSON.stringify({
        summary: !!m.summary.text, problem: !!m.problem, goals: m.goals.length, metrics: m.metrics.length, nonGoals: m.nonGoals.length,
        personas: m.personas.filter((x: { fromRoles: boolean }) => !x.fromRoles).length, needs: m.needs.length,
        requirements: { P0: m.requirements.now.length, P1: m.requirements.next.length, P2: m.requirements.later.length, unprioritised: m.requirements.unprioritised.length },
        subsystems: m.subsystems.map((x: { name: string }) => x.name), checks: m.acceptance.length, constraints: m.constraints.length, risks: m.risks.length, openQuestions: m.questions.length, successCriteria: m.successCriteria.items.length,
      }),
    };
  }, [def, s.view?.version]);
  useRoomRegistration(DATA, {
    run,
    observations: {
      definition: { id: def?.id ?? "", name: summary?.name ?? "", version: s.view?.version ?? 0, summary: JSON.stringify(summary ?? {}) },
      validation: {
        renderable: !!s.view?.verdict.renderable,
        errors: (s.view?.verdict.errors ?? []).map(describeProblem),
        warnings: (s.view?.verdict.warnings ?? []).map(describeProblem),
      },
      brand: {
        look: b.current ? `${b.current.scope.kind === "app" ? "its own brand" : `library kit, version ${b.current.version}${b.current.latestVersion > b.current.version ? ` (version ${b.current.latestVersion} is newer)` : ""}, kept for ${b.current.kept}`}: ${b.current.id} (${b.current.name}: ${b.current.option.title}, ${b.current.designSystem} style)` : `theme ${def?.extensions?.["umf.ux"]?.look?.theme ?? "plain"}`,
        busy: b.busy ?? "",
        capture: b.capture ? JSON.stringify({
          site: b.capture.finalUrl, name: b.capture.name,
          colours: b.capture.analysis.colours.map((c) => `${c.hex} (${c.sources.map((x) => x.label).join(", ")})`),
          fonts: b.capture.analysis.fonts, style: b.capture.analysis.style.reason, designSystem: b.capture.designSystem,
          source: b.capture.source,
          styles: b.capture.styles.map((x) => `${x.name}${x.name === b.capture!.analysis.style.designSystem ? " (suggested)" : ""}: ${x.findings.length ? x.findings.map((f) => `${f.rule}: ${f.message}`).join("; ") : "meets the style rules"}`),
          defaultAppearance: b.appearance,
          options: b.options.map((o) => ({ id: o.id, title: o.title, description: o.description, buttons: o.swatches.light.structure, links: o.swatches.light.accent, page: o.swatches.light.ground, settings: o.settings, adjusted: o.adjusted ?? null, adjusting: b.live[o.id]?.problem ? `the person's last slider setting cannot meet the contrast rules: ${b.live[o.id]!.problem}` : null, review: o.findings.map((f) => `${f.rule} (${f.appearance}): ${f.message}`) })),
          notes: b.capture.notes,
        }) : "",
        kits: b.kits.map((k) => `${k.id}: ${k.name} (kept for ${k.kept}, version ${k.latestVersion}${k.mayChange ? ", you may change it" : ""})`),
        places: places.map((p) => `${p.value}: ${p.label}`),
      },
      services,
      activity,
      "requirements-document": requirements,
      preview: { tab: s.tab, person: s.person?.id ?? "", screen: s.location?.screen ?? "", people: s.people.map((p) => `${p.id}: ${p.name} (${p.roles.join(", ")})`), screens },
    },
    problems: [],
  } as any);
  // Once the room reads the app, opening it is done (whenAppOpen).
  useEffect(() => {
    if (!def?.id) return;
    reportAppOpen(def.id);
    return () => reportAppOpen(null);
  }, [def?.id]);
  return null;
}
