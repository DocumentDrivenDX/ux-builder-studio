/* The studio's own records, as a studio app: the data the studio keeps for
   itself (not the apps it builds), served by a Batten host like any app the
   studio publishes. It is built from the same typed operations the App Expert
   uses (@ux-builder/app-definition), so the studio is built with its own tools.

   Records move here from the studio server one area at a time
   (docs/helix/02-design/studio-on-batten-plan.md). Each one here has no route
   left on the studio server.

   People: Batten's local host signs in its sample identities (loopback only).
   These are the studio's local people: the owner of a studio with no sign-in,
   and the sample organisation's people (server/org/sample-org.ts), each a
   builder when their groups make them one there. */
import { apply, createApp } from "../../../packages/app-definition/src/index.mjs";

export const STUDIO_RECORDS_ID = "studio.records";

/* The studio's local people, with the ids and groups the studio's own sign-in gives them. */
export const STUDIO_PEOPLE = [
  { id: "owner", name: "Studio owner", email: "owner@localhost", roles: ["builder"], note: "A studio with no sign-in" },
  { id: "alex", name: "Alex Morgan", email: "alex.morgan@harborvale.example", roles: ["builder"], attributes: { groups: ["partners", "studio-builders"] }, note: "Sample organisation: managing partner" },
  { id: "priya", name: "Priya Shah", email: "priya.shah@harborvale.example", roles: ["builder"], attributes: { groups: ["litigation", "studio-builders"] }, note: "Sample organisation: litigation associate" },
  { id: "sam", name: "Sam Okafor", email: "sam.okafor@harborvale.example", roles: ["builder"], attributes: { groups: ["finance", "data-stewards", "studio-builders"] }, note: "Sample organisation: finance operations" },
  { id: "jordan", name: "Jordan Lee", email: "jordan.lee@harborvale.example", roles: ["builder"], attributes: { groups: ["hr", "studio-builders"] }, note: "Sample organisation: head of people" },
  { id: "casey", name: "Casey Brooks", email: "casey.brooks@harborvale.example", roles: ["person"], attributes: { groups: ["corporate"] }, note: "Sample organisation: not a builder" },
];

const steps = [
  ["setIdentities", { identities: STUDIO_PEOPLE }],

  /* What people asked the App Expert for that the studio could not build:
     noted in the person's words so the studio's builders see what to add next
     (the Services page). Anyone may note one; only builders read them.

     Who noted it and when are worked out by the host when the action runs (the
     person Batten signed in, and the worker's clock), so the page can't set them. */
  ["addRecord", {
    id: "gap",
    title: "Studio gap",
    description: "Something a person needed that the studio can't build yet, as the App Expert noted it",
    fields: [
      { name: "need", type: "longtext", title: "What was needed" },
      { name: "why", type: "longtext", title: "Why the studio can't build it" },
      { name: "service", type: "text", title: "Batten service it would need", required: false },
      { name: "app_id", type: "text", title: "App", required: false },
      { name: "item", type: "text", title: "Backlog item it blocks", required: false },
      { name: "by", type: "email", title: "Noted by" },
      { name: "at", type: "datetime", title: "Noted at" },
    ],
  }],
  ["addAccess", { id: "gap_builders", record: "gap", roles: ["builder"], description: "Only builders see what the studio can't build yet" }],
  ["addAction", {
    id: "note-gap",
    name: "Note a gap",
    record: "gap",
    kind: "create",
    inputs: ["id", "need", "why", "service", "app_id", "item"],
    optional: ["service", "app_id", "item"],
    compute: { by: { var: "user.email" }, at: { now: [] } },
    preconditions: [
      { id: "need_given", when: { "!=": [{ var: "params.need" }, ""] }, message: "Say what was needed" },
      { id: "why_given", when: { "!=": [{ var: "params.why" }, ""] }, message: "Say why the studio can't build it" },
    ],
    roles: ["builder", "person"],
  }],
];

export function studioRecords() {
  let doc = createApp({
    id: STUDIO_RECORDS_ID,
    name: "UX Builder Studio records",
    description: "The data UX Builder Studio keeps for itself, served by Batten",
    roles: [
      { id: "builder", name: "Builder", description: "Builds apps in the studio" },
      { id: "person", name: "Person", description: "Uses apps shared with them" },
    ],
  });
  for (const [op, args] of steps) doc = apply(doc, op, args);
  return doc;
}
