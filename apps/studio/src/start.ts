/* The guided start on the home page: one prompt to the App Expert, examples to
   start from, and the four steps from a description to an app people use. */
import type { AppKind } from "./api";

export type Example = { id: string; title: string; kind: AppKind; screens: number; prompt: string };

export const KIND_WORDS: Record<AppKind, string> = {
  "own-data": "Its own data",
  reporting: "Reporting on our data",
  "data-management": "Managing our data",
};

const EXAMPLES: Example[] = [
  {
    id: "weekly-time",
    title: "Weekly time review",
    kind: "own-data",
    screens: 3,
    prompt: "Our team logs time each week against projects. Each person reviews their week and submits it. Project leads approve or send back the hours on their projects, and approved weeks are locked.",
  },
  {
    id: "request-approve",
    title: "Request and approve",
    kind: "own-data",
    screens: 4,
    prompt: "People ask for things they need (equipment, access, a purchase) with a reason and a cost. Their manager approves or declines with a note, the person sees the answer, and finance sees everything approved this month.",
  },
  {
    id: "report-table",
    title: "Report on a table",
    kind: "reporting",
    screens: 2,
    prompt: "A report on one of our data catalog tables: the totals by month, the ten largest, and a list I can filter and search.",
  },
];

/* Reporting on the organisation's data needs a data catalog this person may read. */
export function examplesFor(catalogReadable: boolean): Example[] {
  return EXAMPLES.filter((e) => catalogReadable || e.kind === "own-data");
}

export const exampleMeta = (e: Example) => `${KIND_WORDS[e.kind]} · ${e.screens} screens`;

/* What happens after Start: the same four steps for every app. */
export const START_STEPS: Array<{ title: string; about: string }> = [
  { title: "Describe", about: "Say who uses it and what they need to get done." },
  { title: "Review the plan", about: "The App Expert asks a few questions and shows what it will build. Build it, or change the plan." },
  { title: "Try it as each person", about: "It builds in front of you. See it as each person, on sample data." },
  { title: "Share", about: "Get it ready takes you through checking, sharing and publishing." },
];
