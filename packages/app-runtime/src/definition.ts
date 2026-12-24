/* The umf.ux 0.1 shapes the renderer reads (vocabularies/umf.ux.0.1.0.json).
   A definition that validates guarantees these; the renderer still reads
   every optional part defensively, so a half-edited definition in the studio
   renders what it can. */
import type { Ref, Rule } from "./definition-api";

export type { Ref, Rule };

/** Literal text, or an expression whose value is the text. */
export type Text = string | Rule;

export type Format = "text" | "number" | "currency" | "hours" | "date" | "datetime" | "time" | "percent" | "status" | "email" | "multiline";

export type Tone = "live" | "limited" | "purchasing" | "evaluation" | "closed" | "neutral";

export type StatusMap = Record<string, { tone: Tone; label?: string }>;

export interface Navigate {
  screen: string;
  /** The value passed as the target screen's parameter. */
  param?: Rule;
}

/** A column or display value: a core field, a derived value (by id) or an expression. */
export interface ValueRef {
  field?: Ref;
  derived?: string;
  value?: Rule;
  label?: string;
  format?: Format;
  status?: StatusMap;
  link?: Navigate;
  secondary?: Rule;
  priority?: boolean;
  numeric?: boolean;
  wide?: boolean;
}

export interface Binding {
  parameter: string;
  from?: "row" | "param" | "user" | "value" | "selection" | "input";
  value?: Rule;
}

export type ControlKind = "text" | "textarea" | "number" | "currency" | "hours" | "date" | "time" | "datetime" | "select" | "choice" | "checkbox" | "switch" | "email" | "file" | "upload";

/** The choices of a select or choice: rows of a record (value = key, label = field) or fixed values. */
export interface ControlOptions {
  record?: Ref;
  label?: Ref;
  filter?: Rule;
  values?: Array<{ value: unknown; label: string }>;
}

export interface Control {
  parameter: string;
  label?: string;
  hint?: string;
  control?: ControlKind;
  options?: ControlOptions;
  default?: Rule;
}

export interface Success {
  toast?: Text;
  navigate?: Navigate;
}

export interface Placement {
  action: string;
  label?: string;
  emphasis?: "primary" | "secondary" | "text" | "destructive";
  bind?: Binding[];
  inputs?: Control[];
  confirm?: { title: Text; message?: Text; confirmLabel?: string };
  when?: Rule;
  roles?: string[];
  success?: Success;
}

export interface Empty {
  title: Text;
  message?: Text;
}

export interface DocumentSection {
  id: string;
  title?: Text;
  fields?: ValueRef[];
  relationship?: string;
  columns?: ValueRef[];
  rowActions?: Placement[];
  totals?: ValueRef[];
  empty?: Text;
}

export type RegionKind = "collection" | "record" | "related" | "form" | "schedule" | "week-grid" | "stats" | "chart" | "graph" | "board" | "queue" | "notice" | "actions" | "document" | "history";

export interface GraphEdgeSet {
  record?: Ref;
  from?: Ref;
  to?: Ref;
  filter?: Rule;
  label?: ValueRef;
  unknown?: Rule;
  muted?: Rule;
}

export interface FormStep {
  id: string;
  title: Text;
  description?: Text;
  parameters: string[];
}

export interface RegionExport {
  /** The button's words (default Export). */
  label?: string;
  /** csv, json, or both (the default), in the order offered. */
  formats?: Array<"csv" | "json">;
  /** Fields of the listed record to offer besides the columns, e.g. a note the list leaves out. */
  fields?: ValueRef[];
  /** Only these roles see the button (default: everyone who sees the list). */
  roles?: string[];
}

export interface Region {
  id: string;
  kind: RegionKind;
  title?: Text;
  description?: Text;
  when?: Rule;
  roles?: string[];
  /** The id of the screen's tab this region is shown in; none: above the tab strip. */
  tab?: string;

  record?: Ref;
  relationship?: string;
  filter?: Rule;
  sort?: Array<{ by: ValueRef; direction?: "ascending" | "descending" }>;
  columns?: ValueRef[];
  fields?: ValueRef[];
  search?: Ref[];
  /** collection: filters people choose for themselves, each a field of the listed record. */
  filterBy?: FilterBy[];
  groupBy?: ValueRef;
  rowActions?: Placement[];
  bulkActions?: Placement[];
  rowLink?: Navigate;
  /** collection: the row its rowLink opens is shown beside the list. */
  openBeside?: boolean;
  empty?: Empty;
  totals?: ValueRef[];
  /** collection: people can take the rows the list shows (every page, as filtered, searched and sorted) out to a file,
      choosing the format and which fields; the fields are its columns and any added here. */
  export?: RegionExport;

  action?: string;
  inputs?: Control[];
  bind?: Binding[];
  submitLabel?: string;
  success?: Success;
  /** form: the inputs asked in steps (each step's parameters, in order), ending with a check of every answer. */
  steps?: FormStep[];

  start?: Ref;
  end?: Ref;
  label?: ValueRef;
  detail?: ValueRef;
  colorBy?: ValueRef;
  hours?: { from?: number; to?: number };
  eventActions?: Placement[];
  /** schedule: dragging an event (or its bottom edge, or arrow keys) runs this placement; its bindings read move.start, move.end,
      move.day, move.minutes, move.hours, move.kind and the event's row. Only events it may run on can be moved.
      board: dragging a card to a column (or its Move to menu) runs it, with move.to and move.from (the columns' values) and the card's row. */
  move?: Placement;
  /** schedule: the minutes a moved event snaps to (default 15). */
  step?: number;
  legend?: Array<{ label: string; description?: string }>;

  /** week-grid: the day field, the fields that make a line, how many weeks' lines a week starts with,
      what typing into a cell runs, and the shown week's actions and status. */
  date?: Ref;
  rowBy?: Array<{ field: Ref; label?: string; options?: ControlOptions }>;
  carryWeeks?: number;
  cell?: { create?: Placement; change?: Placement; remove?: Placement };
  weekActions?: Placement[];
  weekStatus?: ValueRef;

  tiles?: Array<{ label: string; value: Rule; format?: "text" | "number" | "currency" | "hours" | "percent" }>;

  /** chart: the kind of chart, what each bar or point shows, date periods for groupBy, and the most groups shown. */
  chart?: "bar" | "column" | "line";
  measure?: { aggregate: "count" | "sum" | "average" | "min" | "max"; field?: Ref; derived?: string; label?: string; format?: "number" | "currency" | "hours" | "percent" };
  bucket?: "day" | "week" | "month" | "quarter" | "year";
  limit?: number;

  /** graph: the links between the record's rows (each set the rows of a link record whose from and to fields hold
      node keys, or a field of the node record that keys another node), a node standing for the person signed in
      (an empty end of a link is theirs), only the screen's row and its neighbours, and which nodes are not known
      yet (drawn dashed) or set back (muted). */
  edges?: GraphEdgeSet[];
  center?: { label: Text };
  around?: { depth?: number };
  unknown?: Rule;
  muted?: Rule;

  tone?: "info" | "accent" | "success" | "warning" | "error";
  message?: Text;

  items?: Placement[];

  /** queue: working through the record's rows one at a time (filter: what is waiting; sort: in what order; label and
      fields: the item as shown). approve runs on the item's row; reject too, after asking a comment, which its
      bindings read as reject.comment; assign with the person picked as assign.to (its choices are the bound
      parameter's). Each is offered on the items the person may run it on. */
  approve?: Placement;
  reject?: Placement;
  assign?: Placement;
  /** queue: what the comment a reject asks for is called (default Comment), and a line under it. */
  comment?: { label?: string; hint?: string };

  sections?: DocumentSection[];
}

export interface Screen {
  id: string;
  title: Text;
  description?: Text;
  pattern: "collection" | "record" | "form" | "schedule" | "dashboard" | "queue" | "home";
  roles?: string[];
  param?: { id: string; record: Ref };
  back?: Navigate;
  actions?: Placement[];
  /** Bring fresh data in from a service as the screen opens, at most once every `minutes` (default 30) per person. */
  onOpen?: Array<{ run: Placement; minutes?: number }>;
  /** A tab strip across the main content; each region names its tab. */
  tabs?: Array<{ id: string; title: Text }>;
  /** Filters chosen once above the screen that narrow every region on it (a dashboard's client and dates). */
  filters?: ScreenFilter[];
  regions: Region[];
}

/** One of a screen's filters: the fields it filters by (one per record it applies to; rows of other records are left
    whole), and either a choice (its options, else its first field's choices) or dates (a period, or from and to). */
export interface ScreenFilter {
  id: string;
  label: string;
  fields: Ref[];
  dates?: boolean;
  /** dates: the period it starts with (this-month, last-30-days, …; default all); a choice: the value it starts with (default all). */
  default?: string;
  options?: ControlOptions;
}

export interface NavItem {
  id: string;
  label: Text;
  icon?: string;
  screen: string;
  roles?: string[];
}

export interface UxExtension {
  modality: "responsive-web";
  look: { theme: string; appearance?: "system" | "light" | "dark"; designSystem?: string; brandKit?: string };
  shell: {
    title: string;
    frame: "side-nav" | "top-nav" | "top-bar";
    navigation: NavItem[];
    home?: Array<{ roles: string[]; screen: string }>;
  };
  screens: Screen[];
}

/** A filter people choose on a collection: values of a field to tick, or a from and to date. */
export interface FilterBy {
  field: Ref;
  label?: Text;
  /** For a key to another record: how its rows are named. */
  options?: { record?: Ref; label?: Ref };
}
