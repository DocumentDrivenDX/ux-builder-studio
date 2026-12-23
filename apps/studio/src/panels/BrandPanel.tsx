/* Brand and style: the up-front step that decides how an app looks.

   1. Source: the organisation's website (the studio opens it in a browser on
      this machine, screenshots it, reads its CSS and its logo) or a logo
      file.
   2. What was found: the brand's colours with where each was seen, fonts,
      and the style its buttons suggest.
   3. Style: the design system (Databricks, Material, Fluent, Carbon), each
      with what it settles of ux-builder's theme rules.
   4. Three palette options from ux-builder's palette engine, fitted to the
      contrast margin and checked against the colour rules, each tried on
      real widgets in light and dark.
   5. Adjust: an option that is not quite right is made again, live as its
      sliders move, with changed settings (hue, strength, tint, page
      lightness), never by picking colours by hand, so it still passes the
      rules; Reset puts it back as offered. Open larger shows one option big,
      light and dark side by side, with the same sliders.
   6. Keep: the chosen option becomes the app's own brand kit (a new
      version of it each time), and the app wears it at once. Nothing goes
      to the library: Save to library is a step of its own, as a new item
      (personal, a team's or the organisation's) or a new version of one the
      person may change. Every kit keeps the capture it came from: Sources
      shows it again, read-only (the site, when it was read, the screenshot,
      what was found and what was chosen).
   7. Or wear a brand kit from the library (the Library page keeps them):
      the app wears it at a version, and is offered the later ones.
 */
import { useEffect, useState } from "react";
import { placesFor, useAccount } from "../account";
import { navigate } from "../router";
import { Card, Dialog, Notice, StatusPill, ThemeProvider } from "@ux-builder/ui";
import { Cluster, Stack } from "@ux-builder/ui/patterns";
import { Button, ChoicePicker, Select, TextField } from "../agent/generated/bound/ux-builder-ui";
import { useBrand, type Appearance } from "../brand/brand";
import { api, type AdjustRange, type BrandKit, type ColourFinding, type KitSources, type PaletteOption } from "../api";
import { useStudio } from "../studio";

const APPEARANCES = [{ value: "system", label: "Auto" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }];

function Swatch({ hex, label }: { hex?: string; label: string }) {
  if (!hex) return null;
  return (
    <span className="studio-swatch">
      <span className="studio-swatch__chip" style={{ background: hex }} aria-hidden="true" />
      <span>{label} <code>{hex.toLowerCase()}</code></span>
    </span>
  );
}

/* A few real widgets in the option's colours: what the app will look like. Inert: it is a sample. Large adds a fuller screen for the larger view. */
function Specimen({ option, appearance, large = false }: { option: PaletteOption; appearance: "light" | "dark"; large?: boolean }) {
  return (
    <ThemeProvider tokens={option.tokens[appearance]} appearance={appearance} favicon={false} className={`studio-brand__specimen${large ? " studio-brand__specimen--large" : ""}`} data-option={option.id} data-appearance-shown={appearance}>
      <div inert data-non-agent="a sample of the option's colours, not a control">
        <Stack gap={3}>
          <p className="studio-brand__specimen-title">Matters this week</p>
          <p className="studio-brand__specimen-text">Three need a decision. <a href="#sample" onClick={(e) => e.preventDefault()} data-non-agent="a sample link in the option's colours">Open the list</a></p>
          <Cluster gap={2}>
            <StatusPill state="live">On track</StatusPill>
            <StatusPill state="limited">Due soon</StatusPill>
            <StatusPill state="closed">Overdue</StatusPill>
          </Cluster>
          {large ? (
            <Card title="Halvorsen v. Marsh">
              <Stack gap={2}>
                <p className="studio-brand__specimen-text">Discovery closes Friday. Two exhibits still need review.</p>
                <Notice tone="info" title="Hearing moved to 10:30" />
                <Notice tone="error" title="One invoice is missing its receipt" />
              </Stack>
            </Card>
          ) : null}
          <TextField label="Client" value="Halvorsen" readOnly onChange={() => {}} agent={{ nonAgent: "a sample field in the option's colours" }} />
          <Cluster gap={2}>
            <Button agent={{ nonAgent: "a sample button in the option's colours" }}>Approve</Button>
            <Button variant="secondary" agent={{ nonAgent: "a sample button in the option's colours" }}>Send back</Button>
            {large ? <Button variant="text" agent={{ nonAgent: "a sample button in the option's colours" }}>Add a note</Button> : null}
          </Cluster>
        </Stack>
      </div>
    </ThemeProvider>
  );
}

/* What the findings are: ux-builder's proposed theme and colour rules, measured here. */
const FINDINGS_ABOUT = {
  option: "These are ux-builder's theme and colour rules (most of them still proposed in its rules catalog), measured on this option in light and dark. Items to review don't stop you using it: an option that broke contrast or put red on buttons and links would not be offered.",
  style: "These are ux-builder's proposed theme rules, measured on this style. They come from the design system itself (its focus ring, shadows and type), not from the brand's colours, so they are fixed in ux-builder's design-system tokens. They don't stop you using it.",
};

function Findings({ findings, ok = "Meets the colour rules", about }: { findings: ColourFinding[]; ok?: string; about: keyof typeof FINDINGS_ABOUT }) {
  if (!findings.length) return <StatusPill state="live">{ok}</StatusPill>;
  return (
    <details className="studio-brand__findings">
      <summary><StatusPill state="limited">{`${findings.length} to review`}</StatusPill></summary>
      <p className="studio-brand__findings-about">{FINDINGS_ABOUT[about]}</p>
      <FindingList findings={findings} />
    </details>
  );
}
const FindingList = ({ findings }: { findings: ColourFinding[] }) => (
  <ul className="studio-brand__finding-list">
    {findings.map((f, i) => <li key={i}><strong>{f.title}</strong>{f.appearance === "both" ? "" : ` (${f.appearance})`}: {f.message.replace(/\.$/, "")}. <span className="studio-meta">{f.rule}</span></li>)}
  </ul>
);

/* The engine's settings for one option, as sliders. Moving one makes the option again at once; the state is the provider's, so the card and the larger view show the same thing. */
function Sliders({ option, ranges, where }: { option: PaletteOption; ranges: AdjustRange[]; where: "card" | "popout" }) {
  const b = useBrand();
  const state = b.live[option.id];
  const values = state?.values ?? option.settings;
  const changed = b.isChanged(option.id);
  return (
    <div className="studio-brand__adjust-body">
      <div className="studio-brand__sliders" data-non-agent="adjusting is the app room's adjust-brand-option action">
        {ranges.map((r) => (
          <label key={r.name} className="studio-brand__slider">
            <span>{r.label} <code>{Number(values[r.name] ?? r.default).toFixed(r.step >= 1 ? 0 : 2)}</code></span>
            <input type="range" data-non-agent="adjusting is the app room's adjust-brand-option action" min={r.min} max={r.max} step={r.step} value={values[r.name] ?? r.default}
              aria-label={`${r.label} for ${option.title}${where === "popout" ? " (larger view)" : ""}`}
              onChange={(e) => b.setSetting(option.id, r.name, Number(e.target.value))} />
          </label>
        ))}
      </div>
      <div className="studio-brand__adjust-foot">
        <Button size="sm" variant="secondary" disabled={!changed} onClick={() => b.resetOption(option.id)}
          agent={{ nonAgent: "resetting an option is the app room's reset-brand-option action" }}>Reset to the original</Button>
        <span className="studio-brand__updating studio-meta" role="status" data-updating={state?.updating ? "" : undefined}>{state?.updating ? "Updating…" : ""}</span>
      </div>
      {state?.problem ? <p className="studio-brand__adjust-problem" role="alert">{`${state.problem} The option shows the last settings that fit.`}</p> : null}
    </div>
  );
}

function Adjust({ option, ranges }: { option: PaletteOption; ranges: AdjustRange[] }) {
  const b = useBrand();
  return (
    <details className="studio-brand__adjust" open={b.isChanged(option.id) || undefined}>
      <summary>Adjust this option</summary>
      <p className="studio-meta">Each change makes the option again with the palette engine, so it still meets the contrast rules. Or tell the App Expert, for example "a bit darker and less saturated".</p>
      <Sliders option={option} ranges={ranges} where="card" />
    </details>
  );
}

function OptionCard({ option, index, appearance, current, ranges, busy, onChoose, onOpen }: { option: PaletteOption; index: number; appearance: "light" | "dark"; current: boolean; ranges: AdjustRange[]; busy: string | null; onChoose(): void; onOpen(): void }) {
  const sw = option.swatches[appearance];
  return (
    <article className="studio-brand__option" aria-labelledby={`brand-option-${option.id}`} data-option-id={option.id} data-adjusted={option.adjusted ? "" : undefined}>
      <header className="studio-brand__option-head">
        <h4 id={`brand-option-${option.id}`}>{`${index + 1}. ${option.title}`}</h4>
        <Cluster gap={2}>
          {option.adjusted ? <StatusPill state="evaluation">Adjusted</StatusPill> : null}
          <Findings findings={option.findings} about="option" />
        </Cluster>
      </header>
      <p className="studio-meta">{option.description}</p>
      <Specimen option={option} appearance={appearance} />
      <div className="studio-brand__swatches">
        <Swatch hex={sw.structure} label="Buttons" />
        <Swatch hex={sw.accent} label="Links" />
        <Swatch hex={sw.ground} label="Page" />
      </div>
      <Adjust option={option} ranges={ranges} />
      <Cluster gap={2}>
        <Button onClick={onChoose} busy={busy === "saving"} disabled={current} agent={{ nonAgent: "choosing an option is the app room's choose-brand-option action" }}>
          {current ? "In use" : "Use this option"}
        </Button>
        <Button variant="secondary" onClick={onOpen} aria-label={`Open ${option.title} larger`} agent={{ nonAgent: "the larger view is for the person to look at; the App Expert reads the options from the brand observation" }}>Open larger</Button>
      </Cluster>
    </article>
  );
}

/* One option, large: light and dark side by side on a fuller sample screen,
   its colours, the style, the same live sliders and reset as its card, and
   what it leaves to review. ux-builder's Dialog: focus stays inside, Escape
   closes it, and focus returns to the button that opened it. */
function OptionPopout({ option, index, open, current, ranges, onClose, onChoose, busy }: { option: PaletteOption | null; index: number; open: boolean; current: boolean; ranges: AdjustRange[]; onClose(): void; onChoose(): void; busy: string | null }) {
  const b = useBrand();
  const c = b.capture;
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Dialog open={open} onClose={onClose} className="studio-brand__popout" closeLabel="Close the larger view"
      title={option ? `${index + 1}. ${option.title}` : ""} description={option?.description}
      data-non-agent="the larger view of an option; its controls repeat the card's, which the app room's brand actions cover"
      actions={option ? (
        <>
          <Button variant="secondary" onClick={onClose} agent={{ nonAgent: "closes the larger view" }}>Close</Button>
          <Button onClick={onChoose} busy={busy === "saving"} disabled={current} agent={{ nonAgent: "choosing an option is the app room's choose-brand-option action" }}>{current ? "In use" : "Use this option"}</Button>
        </>
      ) : undefined}>
      {open && option && c ? (
        <div className="studio-brand__popout-grid" data-option-id={option.id}>
          <div className="studio-brand__popout-stage">
            {(["light", "dark"] as const).map((ap) => (
              <figure key={ap} className="studio-brand__popout-shot">
                <figcaption className="studio-meta">{ap === "light" ? "Light" : "Dark"}</figcaption>
                <Specimen option={option} appearance={ap} large />
                <div className="studio-brand__swatches">
                  <Swatch hex={option.swatches[ap].structure} label="Buttons" />
                  <Swatch hex={option.swatches[ap].accent} label="Links" />
                  <Swatch hex={option.swatches[ap].ground} label="Page" />
                  <Swatch hex={option.swatches[ap].surface} label="Cards" />
                  <Swatch hex={option.swatches[ap].text} label="Text" />
                </div>
              </figure>
            ))}
          </div>
          <aside className="studio-brand__popout-side" aria-label="Style, adjustments and rules">
            <Select label="Style (design system)" value={c.designSystem}
              options={c.styles.map((d) => ({ value: d.name, label: `${d.title}${d.name === c.analysis.style.designSystem ? " (suggested)" : ""}` }))}
              onChange={async (e: any) => { const r = await b.setDesignSystem(e.target.value); setProblem(r.ok ? null : r.message); }}
              agent={{ nonAgent: "the same choice as the panel's style; the App Expert uses set-brand-design-system" }} />
            {problem ? <Notice tone="error" title={problem} /> : null}
            <section aria-labelledby="popout-adjust" className="studio-brand__popout-section">
              <h3 id="popout-adjust">{option.adjusted ? "Adjust (adjusted)" : "Adjust"}</h3>
              <Sliders option={option} ranges={ranges} where="popout" />
            </section>
            <section aria-labelledby="popout-rules" className="studio-brand__popout-section">
              <h3 id="popout-rules">Rules</h3>
              {option.findings.length ? (
                <>
                  <p className="studio-brand__findings-about">{FINDINGS_ABOUT.option}</p>
                  <FindingList findings={option.findings} />
                </>
              ) : <StatusPill state="live">Meets the colour rules</StatusPill>}
            </section>
          </aside>
        </div>
      ) : null}
    </Dialog>
  );
}

const when = (iso: string) => { try { return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); } catch { return iso; } };

/* A website's screenshot, as tall as it was kept, in a frame that scrolls.
   Activating it (click, Enter or Space) opens it at full size in ux-builder's
   Dialog, with where and when it was taken; Escape closes it and focus comes
   back here. */
function Screenshot({ src, alt, url, capturedAt, height }: { src: string; alt: string; url: string; capturedAt: string; height?: number | null }) {
  const [open, setOpen] = useState(false);
  return (
    <figure className="studio-brand__shot">
      <div className="studio-brand__shot-frame">
        <button type="button" className="studio-brand__shot-button" onClick={() => setOpen(true)} aria-label={`${alt}: open it larger`} data-non-agent="opens the screenshot larger for the person to look at">
          <img src={src} alt={alt} width={1366} height={height ?? undefined} />
        </button>
      </div>
      <figcaption className="studio-meta">
        <a className="studio-link" href={url} target="_blank" rel="noreferrer" data-non-agent="opens the website itself">{url}</a>{` · read ${when(capturedAt)}`}
      </figcaption>
      <Dialog open={open} onClose={() => setOpen(false)} className="studio-brand__image-preview" closeLabel="Close the screenshot"
        title={alt} description={`${url} · read ${when(capturedAt)}${height ? ` · 1366 × ${height} px` : ""}`}
        data-non-agent="the screenshot at full size, for the person to look at"
        // Escape closes this one only: React passes a dialog's cancel up its tree, which would also close a Sources dialog around it.
        onCancel={(e: any) => { e.preventDefault(); e.stopPropagation(); setOpen(false); }}
        actions={<a className="studio-link" href={src} target="_blank" rel="noreferrer" data-non-agent="opens the image in a new tab">Open the image in a new tab</a>}>
        {open ? <div className="studio-brand__image-scroll" tabIndex={0} aria-label="The screenshot at full size; scroll to see all of it"><img src={src} alt={alt} /></div> : null}
      </Dialog>
    </figure>
  );
}

const SETTING_LABELS: Record<string, string> = {
  hueShift: "Hue shift (degrees)", chromaScale: "Colour strength", neutralTint: "Tint of greys and backgrounds",
  stateHarmony: "Status colours lean to the brand", groundLight: "Page lightness (light)", groundDark: "Page lightness (dark)",
};

/* Where a kit came from, read-only: the capture behind it, and what was chosen from it (at the version shown). */
export function SourcesDialog({ target, onClose }: { target: { id: string; version: number | null } | null; onClose(): void }) {
  const id = target ? `${target.id}@${target.version ?? "latest"}` : null;
  const [data, setData] = useState<{ id: string; sources: KitSources } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (!target || !id) return;
    let live = true;
    setProblem(null);
    api.brandKitSources(target.id, target.version).then((r) => { if (live) setData({ id, sources: r }); }, (e) => { if (live) setProblem(String(e?.body?.message ?? e?.message ?? e)); });
    return () => { live = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const src = id && data?.id === id ? data.sources : null;
  const c = src?.capture;
  return (
    <Dialog open={!!id} onClose={onClose} className="studio-brand__sources" closeLabel="Close the sources"
      title={src ? `Sources of ${src.kit.name}` : "Sources"}
      description={src ? "Where this brand kit came from and what was chosen from it, as it was read. Nothing here can be changed." : undefined}
      data-non-agent="a kit's sources, read-only; the App Expert opens it with show-brand-sources"
      actions={<Button variant="secondary" onClick={onClose} agent={{ nonAgent: "closes the sources" }}>Close</Button>}>
      {!id ? null : problem ? <Notice tone="error" title={problem} /> : !src ? <p className="studio-meta">Loading…</p> : (
        <div className="studio-brand__sources-grid" data-kit-id={src.kit.id}>
          {src.missing ? <Notice tone="warning" title={src.missing} /> : null}
          {c ? (
            <>
              <section aria-labelledby="sources-origin" className="studio-brand__sources-section">
                <h3 id="sources-origin">{c.source === "logo" ? "From a logo file" : "From the website"}</h3>
                <dl className="studio-brand__facts">
                  {c.source === "logo" ? (<><dt>File</dt><dd>{c.url.replace(/^file:/, "")}</dd></>) : (
                    <>
                      <dt>Address given</dt><dd><a className="studio-link" href={c.url} target="_blank" rel="noreferrer" data-non-agent="opens the website itself">{c.url}</a></dd>
                      {c.finalUrl !== c.url ? (<><dt>Page read</dt><dd><a className="studio-link" href={c.finalUrl} target="_blank" rel="noreferrer" data-non-agent="opens the website itself">{c.finalUrl}</a></dd></>) : null}
                    </>
                  )}
                  <dt>Title</dt><dd>{c.title}</dd>
                  <dt>Read</dt><dd>{when(c.capturedAt)}</dd>
                  <dt>Capture</dt><dd><code>{c.id}</code></dd>
                </dl>
              </section>
              <div className="studio-brand__sources-evidence">
                {c.screenshot ? <Screenshot src={c.screenshot} alt={`Screenshot of ${c.title}`} url={c.finalUrl} capturedAt={c.capturedAt} height={c.screenshotHeight} /> : null}
                <section aria-labelledby="sources-found" className="studio-brand__sources-section">
                  <h3 id="sources-found">What was found</h3>
                  {c.logo ? <img className="studio-brand__logo" src={c.logo} alt={`${c.name} logo`} /> : null}
                  <ul className="studio-brand__colours">
                    {c.colours.length ? c.colours.map((col) => (
                      <li key={col.hex}><Swatch hex={col.hex} label={`${Math.round(col.share * 100)}%`} /><span className="studio-meta">{col.sources.map((x) => x.label).join(", ")}</span></li>
                    )) : <li>No brand colour: only black, white and greys.</li>}
                  </ul>
                  {c.fonts.body ? <p className="studio-brand__fact">{`Text font: ${c.fonts.body}${c.fonts.heading && c.fonts.heading !== c.fonts.body ? `; headings: ${c.fonts.heading}` : ""}`}</p> : null}
                  <p className="studio-brand__fact">{c.style.reason}</p>
                  {c.notes.length ? <Notice tone="info" title="Notes from the reading">{c.notes.map((n, i) => <span key={i} className="studio-brand__note">{n}</span>)}</Notice> : null}
                </section>
              </div>
            </>
          ) : null}
          <section aria-labelledby="sources-chosen" className="studio-brand__sources-section">
            <h3 id="sources-chosen">What was chosen</h3>
            <dl className="studio-brand__facts">
              <dt>Option</dt><dd>{`${src.chosen.option.title} (${src.chosen.option.strategy})`}</dd>
              <dt>Style</dt><dd>{src.chosen.designSystem}</dd>
              <dt>Adjusted</dt><dd>{src.chosen.adjusted && Object.keys(src.chosen.adjusted).length ? Object.entries(src.chosen.adjusted).map(([k, v]) => `${SETTING_LABELS[k] ?? k} ${v}`).join("; ") : "No: as offered"}</dd>
              <dt>Kept</dt><dd>{`${src.kit.kept}, version ${src.kit.version} of ${src.kit.latestVersion}, ${when(src.kit.versions.find((v) => v.version === src.kit.version)?.at ?? src.kit.createdAt)}`}</dd>
            </dl>
            {src.chosen.settings ? (
              <table className="studio-brand__settings">
                <caption className="studio-meta">The palette engine's settings it was made with</caption>
                <tbody>{Object.entries(src.chosen.settings).map(([k, v]) => <tr key={k}><th scope="row">{SETTING_LABELS[k] ?? k}</th><td><code>{v}</code></td></tr>)}</tbody>
              </table>
            ) : null}
          </section>
        </div>
      )}
    </Dialog>
  );
}

/* Keep the app's own brand in the library: as a new item where the person may keep things, or as a new version of a library kit they may change. */
function SaveToLibraryDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const b = useBrand();
  const account = useAccount();
  const places = placesFor(account);
  const changeable = b.kits.filter((k) => k.mayChange);
  const [how, setHow] = useState<"new" | "version">("new");
  const [name, setName] = useState("");
  const [where, setWhere] = useState("personal");
  const [of, setOf] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setName(b.current?.name ?? ""); setProblem(null); setWhere(places[0]?.value ?? "personal"); setOf(""); setHow("new"); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true);
    const scope = places.find((p) => p.value === where)?.scope;
    const r = how === "version"
      ? (of ? await b.saveToLibrary({ versionOf: of }) : { ok: false as const, code: "CHOOSE", message: "Choose the library kit this is a new version of" })
      : scope ? await b.saveToLibrary({ name: name.trim() || (b.current?.name ?? "Brand"), scope }) : { ok: false as const, code: "CHOOSE", message: "Choose where to keep it" };
    setBusy(false);
    if (r.ok) onClose(); else setProblem((r as any).message);
  };
  return (
    <Dialog open={open} onClose={onClose} title="Save this brand to the library"
      description="Kept in the library, it can dress other apps: yours, or your team's or organisation's if you keep it there. This app then wears the library's kit, and is offered its later versions."
      data-non-agent="saving to the library is the app room's save-brand-to-library action"
      actions={<Cluster gap={2}><Button variant="secondary" onClick={onClose} agent={{ nonAgent: "closes the dialog" }}>Cancel</Button><Button busy={busy} onClick={save} agent={{ nonAgent: "the app room's save-brand-to-library action" }}>Save to library</Button></Cluster>}>
      <Stack gap={4}>
        {changeable.length ? (
          <ChoicePicker label="Save as" value={how} onChange={(v: string) => setHow(v as "new" | "version")}
            options={[{ value: "new", label: "A new library item" }, { value: "version", label: "A new version of a library kit" }]}
            agent={{ nonAgent: "part of the save-brand-to-library action" }} />
        ) : null}
        {how === "new" ? (
          <>
            <TextField label="Name" value={name} onChange={(e: any) => setName(e.target.value)} agent={{ nonAgent: "part of the save-brand-to-library action" }} />
            <Select label="Who can use it" value={where} options={places.map((p) => ({ value: p.value, label: p.label }))} onChange={(e: any) => setWhere(e.target.value)} agent={{ nonAgent: "part of the save-brand-to-library action" }} />
          </>
        ) : (
          <Select label="A new version of" value={of} options={[{ value: "", label: "Choose a kit" }, ...changeable.map((k) => ({ value: k.id, label: `${k.name} (${k.kept}, now version ${k.latestVersion})` }))]} onChange={(e: any) => setOf(e.target.value)}
            hint="Apps wearing it keep the version they wear until someone updates them" agent={{ nonAgent: "part of the save-brand-to-library action" }} />
        )}
        {problem ? <Notice tone="error" title={problem} /> : null}
      </Stack>
    </Dialog>
  );
}

export function BrandPanel() {
  const s = useStudio();
  const b = useBrand();
  const [shownIn, setShownIn] = useState<"light" | "dark">("light");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [picked, setPicked] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [popped, setPopped] = useState<string | null>(null);
  const look = s.view?.definition.extensions?.["umf.ux"]?.look ?? { theme: "plain" };
  const c = b.capture;
  const style = c?.styles.find((x) => x.name === c.designSystem);
  const popIndex = b.options.findIndex((o) => o.id === popped);
  const popOption = popIndex >= 0 ? b.options[popIndex] : null;
  const isCurrent = (o: PaletteOption) => !!c && !!b.current && b.current.source?.captureId === c.id && b.current.option.id === o.id && b.current.designSystem === c.designSystem && JSON.stringify(b.current.option.adjusted ?? {}) === JSON.stringify(o.adjusted ?? {});

  const report = (r: { ok: boolean; message?: string }) => setProblem(r.ok ? null : (r as any).message ?? "Something went wrong");

  return (
    <Stack gap={5}>
      <section aria-labelledby="brand-now" className="studio-brand__now">
        <h3 id="brand-now">The app's look now</h3>
        {b.current ? (
          <Stack gap={2}>
            <Cluster gap={3} align="center">
              <span>{b.current.scope.kind === "app"
                ? `This app's own brand: ${b.current.name} (${b.current.option.title}, ${b.current.designSystem} style)${b.current.source && !b.current.source.url.startsWith("file:") ? `, from ${new URL(b.current.source.url).hostname}` : ""}`
                : `${b.current.name} from the library (${b.current.kept}), version ${b.current.version}`}</span>
              {b.current.scope.kind === "app"
                ? <Button size="sm" onClick={() => setSaving(true)} agent={{ id: "brand.save-to-library", description: "Save the app's own brand to the library so other apps can wear it" }}>Save to library</Button>
                : b.current.version < b.current.latestVersion
                  ? <Button size="sm" onClick={async () => report(await b.updateKit())} agent={{ id: "brand.update-kit", description: "Wear the library kit's latest version" }}>{`Use version ${b.current.latestVersion}`}</Button>
                  : <StatusPill state="live">Latest version</StatusPill>}
              <Button size="sm" variant="secondary" onClick={() => b.showSources(b.current!.id, b.current!.version)} aria-label={`Sources of ${b.current.name}`} agent={{ nonAgent: "a kit's sources are the app room's show-brand-sources action" }}>Sources</Button>
              <a className="studio-link" href={api.brandKitDownload(b.current.id, b.current.version)} download data-non-agent="downloads the kit as a file for the person">Download tokens</a>
              <Button size="sm" variant="secondary" onClick={async () => report(await b.stopUsingKit())} agent={{ id: "brand.stop-kit", description: "Stop using the brand kit; the app shows its theme again" }}>Use the theme instead</Button>
            </Cluster>
            {b.current.scope.kind === "app" ? <p className="studio-meta">Only this app wears it. Save it to the library to use it in your other apps, or to share it with a team.</p> : null}
          </Stack>
        ) : (
          <p>{`The built-in theme ${look.theme}. Bring in the organisation's brand from its website or its logo below, or wear a brand kit from the library.`}</p>
        )}
      </section>

      <section aria-labelledby="brand-source">
        <h3 id="brand-source">1. Where the brand comes from</h3>
        {b.noWebsites ? <Notice tone="info" title="Start from a logo file">{b.noWebsites}</Notice> : (<>
        <p className="studio-meta">The studio opens the website in its own browser, takes a screenshot, and reads its colours, fonts and button style from the page and its CSS. Nothing is sent anywhere else.</p>
        <form className="studio-brand__form" data-non-agent="submitting is the brand.capture button, or the app room's capture-brand action" onSubmit={async (e) => { e.preventDefault(); await b.captureFromUrl(); }}>
          <TextField label="Website" placeholder="www.example.com" value={b.url} onChange={(e: any) => b.setUrl(e.target.value)}
            agent={{ id: "brand.url", description: "The website whose brand to read, such as the organisation's home page" }} />
          <Button type="submit" busy={b.busy === "capturing"} agent={{ id: "brand.capture", description: "Read the website's brand: screenshot, colours, fonts and style, then show three palette options" }}>
            {b.busy === "capturing" ? "Reading…" : "Get brand"}
          </Button>
        </form>
        </>)}
        <label className="studio-brand__file" data-non-agent="a logo file is the person's to give">
          <span>{b.noWebsites ? "Logo file (SVG or PNG)" : "Or start from a logo file (SVG or PNG)"}</span>
          <input type="file" data-non-agent="a logo file is the person's to give" accept=".svg,.png,image/svg+xml,image/png" onChange={async (e) => { const f = e.target.files?.[0]; if (f) await b.captureFromLogo(f); e.target.value = ""; }} />
        </label>
        {b.error ? <Notice tone="error" title="Could not read the brand">{b.error}</Notice> : null}
      </section>

      {c ? (
        <section aria-labelledby="brand-found" className="studio-brand__found">
          <h3 id="brand-found">{`2. What ${c.name} looks like`}</h3>
          <div className="studio-brand__evidence" data-source={c.source}>
            {c.screenshot ? <Screenshot src={c.screenshot} alt={`Screenshot of ${c.title}`} url={c.finalUrl} capturedAt={c.capturedAt} height={c.screenshotHeight} /> : null}
            <Card title={c.source === "logo" ? "Found in the logo" : "Found on the site"}>
              <Stack gap={3}>
                {c.logo ? <img className="studio-brand__logo" src={c.logo} alt={`${c.name} logo`} /> : null}
                <ul className="studio-brand__colours">
                  {c.analysis.colours.length ? c.analysis.colours.map((col) => (
                    <li key={col.hex}><Swatch hex={col.hex} label={`${Math.round(col.share * 100)}%`} /><span className="studio-meta">{col.sources.map((x) => x.label).join(", ")}</span></li>
                  )) : <li>No brand colour: only black, white and greys.</li>}
                </ul>
                {c.analysis.fonts.body ? <p className="studio-brand__fact">{`Text font: ${c.analysis.fonts.body}${c.analysis.fonts.heading && c.analysis.fonts.heading !== c.analysis.fonts.body ? `; headings: ${c.analysis.fonts.heading}` : ""}`}</p> : null}
                <p className="studio-brand__fact">{c.analysis.style.reason}</p>
              </Stack>
            </Card>
          </div>
          {c.notes.length ? <Notice tone="info" title="Good to know">{c.notes.map((n, i) => <span key={i} className="studio-brand__note">{n}</span>)}</Notice> : null}

          <h3>3. Style</h3>
          <Cluster gap={4} align="end">
            <Select label="Style (design system)" value={c.designSystem}
              options={c.styles.map((d) => ({ value: d.name, label: `${d.title}: ${d.summary}${d.name === c.analysis.style.designSystem ? " (suggested)" : ""}${d.findings.length ? ` · ${d.findings.length} to review` : ""}` }))}
              onChange={async (e: any) => report(await b.setDesignSystem(e.target.value))}
              agent={{ id: "brand.design-system", description: "The design system the app is built on: control shapes, density and fonts (Databricks, Material, Fluent or Carbon)" }} />
            <ChoicePicker label="The app's default appearance" value={b.appearance} options={APPEARANCES} onChange={(v: string) => b.setAppearance(v as Appearance)}
              agent={{ id: "brand.appearance", description: "The appearance the app opens in once an option is chosen: automatic (the person's setting), light or dark" }} />
          </Cluster>
          {style ? (
            <div className="studio-brand__style" data-style={style.name}>
              <Findings findings={style.findings} ok={`${style.title} meets the style rules`} about="style" />
            </div>
          ) : null}

          <h3>4. Three options</h3>
          <Cluster gap={4} align="end">
            <ChoicePicker label="Show in" value={shownIn} options={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} onChange={(v: string) => setShownIn(v as "light" | "dark")}
              agent={{ id: "brand.preview-appearance", description: "Whether the options are shown in light or dark" }} />
            <TextField label="Kit name" placeholder={c.name} value={name} onChange={(e: any) => setName(e.target.value)}
              agent={{ id: "brand.kit-name", description: "The name the chosen option is kept under in the brand kit library" }} />
          </Cluster>
          <div className="studio-brand__options" aria-busy={b.busy === "options" || undefined}>
            {b.options.map((o, i) => (
              <OptionCard key={`${c.designSystem}:${o.id}`} option={o} index={i} appearance={shownIn} busy={b.busy} ranges={c.adjustable}
                current={isCurrent(o)}
                onChoose={async () => report(await b.chooseOption(o.id, name))}
                onOpen={() => setPopped(o.id)} />
            ))}
          </div>
          <OptionPopout option={popOption} index={popIndex} open={!!popOption} current={!!popOption && isCurrent(popOption)} ranges={c.adjustable} busy={b.busy}
            onClose={() => setPopped(null)}
            onChoose={async () => { if (!popOption) return; const r = await b.chooseOption(popOption.id, name); report(r); if (r.ok) setPopped(null); }} />
        </section>
      ) : null}
      {problem ? <Notice tone="error" title={problem} /> : null}

      <section aria-labelledby="brand-kits">
        <h3 id="brand-kits">Or wear a brand kit from the library</h3>
        {b.kits.length ? (
          <Cluster gap={3} align="end">
            <Select label="Brand kit" value={picked} options={[{ value: "", label: "Choose a kit" }, ...b.kits.map((k) => ({ value: k.id, label: `${k.name} (${k.kept}, version ${k.latestVersion})` }))]}
              onChange={(e: any) => setPicked(e.target.value)} agent={{ nonAgent: "the App Expert uses the app room's apply-brand-kit action" }} />
            <Button variant="secondary" disabled={!picked || picked === b.current?.id} onClick={async () => report(await b.applyKit(picked))} agent={{ nonAgent: "the app room's apply-brand-kit action" }}>Wear it</Button>
            <Button variant="text" onClick={() => navigate("/library")} agent={{ id: "brand.open-library", description: "Open the Library page, where brand kits are kept" }}>Open the library</Button>
          </Cluster>
        ) : <p className="studio-meta">Your library has no brand kits yet. Save this app's brand there to use it in other apps; the Library page keeps them.</p>}
      </section>

      <SourcesDialog target={b.sourcesOf} onClose={() => b.showSources(null)} />
      <SaveToLibraryDialog open={saving} onClose={() => setSaving(false)} />
    </Stack>
  );
}
