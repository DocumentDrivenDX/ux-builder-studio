/* Plan first, then build (the product assessment's O1 and O5): before a new
   app or a change bigger than a small edit, the App Expert shows its plan
   (who uses it, what it keeps, its screens, the rules its checks prove, its
   steps, what it still assumes and about how long) for the person to approve.
   The chat shows the plan as a card; its answers (Build it, Change the plan)
   are OUI's present_options. While it builds, each change names the plan
   step it builds, so the preview shows the step and follows the work.
   Pure (loaded by OUI's generator): no DOM at module scope. */
import type { RoomResult } from "@ouispec/bindings";

const lines = (description: string, max = 12) => ({ type: "array", maxItems: max, description, items: { type: "string", minLength: 1, maxLength: 200 } });

export const PLAN_INPUT = {
  type: "object",
  properties: {
    title: { type: "string", minLength: 1, maxLength: 80, description: "What is being built: the app's name, or the change (e.g. Friday reminders)" },
    summary: { type: "string", minLength: 1, maxLength: 400, description: "In a sentence or two, in the person's words: what it does for whom" },
    people: lines("Who uses it, one line per role: the role, then what they do (Member: logs and submits their week)", 8),
    keeps: lines("What it keeps, one line per record, in words (Time entry: hours on a project for a day)"),
    screens: lines("Its screens, one line each: the title, then what it's for (My week: a grid of projects by day)"),
    checks: lines("The rules its checks will prove, in words (A lead approves only their own project's time)"),
    steps: {
      type: "array", minItems: 1, maxItems: 8,
      description: "The order you will build in (2 to 6 steps is usual). Each apply-operations while building names its step",
      items: { type: "object", properties: { title: { type: "string", minLength: 1, maxLength: 60, description: "Short, e.g. Data and sample people" }, does: { type: "string", maxLength: 200, description: "What this step makes" } }, required: ["title"], additionalProperties: false },
    },
    questions: lines("What you still don't know, each with what you'll assume meanwhile (Do weeks start on Monday? I'll assume Monday)", 6),
    minutes: { type: "integer", minimum: 1, maximum: 60, "x-unit": "minutes", description: "About how long building it takes you" },
  },
  required: ["title", "summary", "steps"],
  additionalProperties: false,
} as const;

export type Plan = {
  title: string; summary: string; people?: string[]; keeps?: string[]; screens?: string[]; checks?: string[];
  steps: Array<{ title: string; does?: string }>; questions?: string[]; minutes?: number;
};

export const PLAN_DESCRIPTION = "Shows the person your plan as a card in the chat, before you build a new app or any change bigger than a small edit (new records, screens, or several actions): who uses it, what it keeps, its screens, the rules its checks will prove, the steps you'll build in, what you still assume, and about how long. Then offer Build it and Change the plan with present_options and end your turn. Changes nothing.";

/* The answer the plan action gives the model: what to do next. */
export const planShown = (p: Plan): RoomResult => ({
  ok: true,
  data: { shown: true, steps: p.steps.length, next: "Now offer Build it and Change the plan with present_options and end your turn. When the person says build it, build every step, giving each apply-operations its step (1 to " + p.steps.length + ")." },
});
