/* Where the App Expert's work stands, for the line at the foot of its
   conversation: what it is doing now (from the step that is running), the plan
   step it is building, how long so far, and about how long is left. When it
   is not working: waiting for the person, stopped by a problem, or done.
   Pure: tested on its own (test/progress.test.ts). */

export type ProgressState = "working" | "waiting" | "done" | "problem";
export type Progress = { text: string; lines: string[]; state: ProgressState };

/* What a batch of UMF operations is mostly about, in words. */
const OP_AREAS: Array<[RegExp, string]> = [
  [/^(addRecord|addField|updateField|removeField|removeRecord|addRelationship|addDerived|removeDerived|addSource|removeSource|setSourceAccess)$/, "Building the data model"],
  [/^(addRole|removeRole|setRoleGroups|addAccess)$/, "Setting who can see what"],
  [/^(addAction|addStepsAction|addRecipeAction|addConnectorAction|removeAction)$/, "Adding what people can do"],
  [/^(putScreen|removeScreen|setNavigation|setShell)$/, "Laying out the screens"],
  [/^(putConnection|removeConnection|putSecret|removeSecret|putImport|removeImport|putAsk|removeAsk)$/, "Connecting services"],
  [/^(putSchedule|removeSchedule|putChannel|removeChannel|putDataStep|removeDataStep)$/, "Setting up schedules and messages"],
  [/^(setSamples|setIdentity|setIdentities)$/, "Adding sample data"],
  [/^(putCheck|removeCheck)$/, "Writing the checks"],
  [/^(putBacklogItem|removeBacklogItem|setProduct)$/, "Updating the backlog"],
  [/^setLook$/, "Styling the app"],
];

export function operationsPhrase(operations: unknown): string {
  const counts = new Map<string, number>();
  for (const o of Array.isArray(operations) ? operations : []) {
    const op = String((o as any)?.op ?? "");
    const area = OP_AREAS.find(([re]) => re.test(op))?.[1];
    if (area) counts.set(area, (counts.get(area) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : "Changing the app";
}

const ACTION_PHRASES: Record<string, (input: any) => string> = {
  app_apply_operations: (i) => operationsPhrase(i?.operations),
  app_propose_plan: () => "Writing the plan",
  catalog_propose_plan: () => "Writing the plan",
  catalog_create_app: () => "Creating the app",
  catalog_open_app: () => "Opening the app",
  app_read_definition: () => "Reading the app",
  app_read_preview: () => "Looking at the preview",
  app_set_preview: () => "Trying it in the preview",
  app_use_preview: () => "Trying it in the preview",
  app_navigate: () => "Moving around the preview",
  app_show_panel: () => "Opening a panel",
  app_run_schedule: () => "Running a schedule",
  app_try_expression: () => "Testing a rule",
  app_restore_version: () => "Restoring a version",
  app_reset_data: () => "Resetting the sample data",
  app_create_variant: () => "Making a variant",
  app_capture_brand: () => "Capturing your brand",
  app_draft_notice: () => "Drafting a notice",
  app_note_studio_gap: () => "Noting something the studio can't do yet",
};

/** What a running step is doing, in a few words. */
export function toolPhrase(name: string, args: any): string {
  const action = name === "ui_act" ? String(args?.action ?? "") : name;
  const input = name === "ui_act" ? args?.input : args;
  if (ACTION_PHRASES[action]) return ACTION_PHRASES[action](input);
  if (/brand/.test(action)) return "Working on the look";
  if (/attachment|file/.test(action)) return "Reading your file";
  if (/^ui_(read|describe|wait)$/.test(action)) return "Looking at the page";
  if (action === "ui_guide") return "Reading the studio guide";
  return "Working";
}

/** 75 → "1:15"; 3725 → "1:02:05". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

/** "about 6 min left", from the steps done so far in this turn (once two are) or the plan's own guess. */
export function estimate(o: { elapsed: number; done: number; total: number; planMinutes?: number | null }): string | null {
  const { elapsed, done, total, planMinutes } = o;
  if (total > 0 && done >= total) return "finishing up: checking what it built";
  let left: number | null = null;
  if (done >= 2 && elapsed >= 60) left = (elapsed / done) * (total - done);
  else if (planMinutes) left = planMinutes * 60 - elapsed;
  if (left == null) return null;
  if (left <= 45) return "taking a little longer than estimated";
  return `about ${Math.ceil(left / 60)} min left`;
}

export type ProgressInput = {
  busy: boolean;
  /** OUI's status: working, needs-you, problem, done, idle. */
  state: string;
  /** The model's problem, when it can't reply. */
  problem?: string | null;
  /** The step running now, if one is. */
  running?: { name: string; args: any } | null;
  /** The reply's words are arriving. */
  writing?: boolean;
  /** Building a plan it showed: the last step it saved, of how many, that step's title, the plan's minutes, and steps saved before this turn. */
  building?: { step: number; of: number; title: string; planMinutes?: number | null; before: number; nextTitle?: string } | null;
  /** When this turn started, and when anything last happened in it (ms). */
  startedAt: number | null;
  lastEventAt: number | null;
  now: number;
  /** The person has buttons to answer with. */
  offered?: boolean;
  /** The last turn: how long it took (when it ran here) and whether it said anything. */
  last?: { ms: number | null; replied: boolean } | null;
};

const QUIET_MS = 150_000;

export function describeProgress(i: ProgressInput): Progress | null {
  if (i.busy) {
    const text = i.running ? toolPhrase(i.running.name, i.running.args) : i.writing ? "Writing the reply" : "Thinking";
    const lines: string[] = [];
    const elapsed = i.startedAt ? (i.now - i.startedAt) / 1000 : null;
    const b = i.building;
    if (b && b.of > 0) {
      lines.push(b.step > 0 ? `Step ${b.step} of ${b.of}: ${b.title}` : `Starting step 1 of ${b.of}${b.nextTitle ? `: ${b.nextTitle}` : ""}`);
      const left = elapsed == null ? null : estimate({ elapsed, done: Math.max(0, b.step - b.before), total: b.of - b.before, planMinutes: b.before ? null : b.planMinutes });
      lines.push([elapsed == null ? null : `${clock(elapsed)} so far`, left].filter(Boolean).join(" · "));
    } else if (elapsed != null) {
      lines.push(`${clock(elapsed)} so far`);
    }
    if (i.lastEventAt && i.now - i.lastEventAt > QUIET_MS && !i.running) {
      lines.push(`Nothing new for ${Math.floor((i.now - i.lastEventAt) / 60000)} min. A big change can take a while to write; Stop ends the turn if it seems stuck.`);
    }
    return { text, lines: lines.filter(Boolean), state: "working" };
  }
  if (i.state === "problem") return { text: "Stopped by a problem", lines: [i.problem || "Try again, or start a new chat."], state: "problem" };
  if (i.state === "needs-you") return { text: "Waiting for you", lines: [i.offered ? "Choose an answer below, or type your own." : "Answer the question above to go on."], state: "waiting" };
  if (i.last && (i.last.ms != null || !i.last.replied)) {
    const took = i.last.ms != null ? ` in ${clock(i.last.ms / 1000)}` : "";
    return { text: `Done${took}`, lines: i.last.replied ? [] : ["It finished without a reply. Ask it to go on, or say what you'd like next."], state: "done" };
  }
  return null;
}
