/* The app room: the app being built. The agent designs the app by applying
   operations here (validated by UMF on the server; a refused batch changes
   nothing), drives the live preview, and manages versions, variants and the
   preview's data. Pure: loaded by OUI's generator through Vite SSR. */
import type { RoomCatalog, RoomResult } from "@ouispec/bindings";
import { OPERATIONS_INPUT } from "@ux-builder/app-definition";
import { PLAN_DESCRIPTION, PLAN_INPUT, type Plan } from "../plan";

/* apply-operations' input: the operations, and (while building a plan) the plan step they build. */
const APPLY_INPUT = {
  ...OPERATIONS_INPUT,
  properties: {
    ...(OPERATIONS_INPUT as any).properties,
    step: { type: "integer", minimum: 1, maximum: 8, description: "While building a plan you showed with propose-plan: the step (1 for the first) these operations build. The preview shows the step and follows the work. Leave it out otherwise" },
  },
};

export interface AppCtx {
  applyOperations(input: { summary: string; operations: Array<{ op: string; args: unknown }>; step?: number }): Promise<RoomResult>;
  proposePlan(input: Plan): RoomResult;
  setPreview(input: { person?: string; screen?: string; param?: string; appearance?: "system" | "light" | "dark" }): RoomResult;
  readPreview(input: { person?: string; screen?: string; param?: string; week?: string; rows?: number; filters?: Record<string, unknown> }): Promise<RoomResult>;
  usePreview(input: { person?: string; screen?: string; param?: string; ref: string; row?: string; selection?: string[]; inputs?: Record<string, unknown>; line?: Record<string, unknown>; day?: string; amount?: number; week?: string; start?: string; end?: string; to?: string | null; comment?: string }): Promise<RoomResult>;
  tryExpression(input: { expression: unknown; record?: string; person?: string; params?: Record<string, unknown>; limit?: number }): Promise<RoomResult>;
  showPanel(input: { panel: string }): RoomResult;
  createVariant(input: { name: string; note?: string }): Promise<RoomResult>;
  restoreVersion(input: { version: number }): Promise<RoomResult>;
  resetData(): Promise<RoomResult>;
  captureBrand(input: { url: string }): Promise<RoomResult>;
  setBrandDesignSystem(input: { designSystem: string }): Promise<RoomResult>;
  chooseBrandOption(input: { option: string; name?: string; appearance?: "system" | "light" | "dark" }): Promise<RoomResult>;
  adjustBrandOption(input: { option: string; hueShift?: number; chromaScale?: number; neutralTint?: number; stateHarmony?: number; groundLight?: number; groundDark?: number }): Promise<RoomResult>;
  resetBrandOption(input: { option: string }): RoomResult;
  captureBrandLogo(): RoomResult;
  showBrandSources(input: { kit: string; version?: number }): RoomResult;
  setStudioAppearance(input: { appearance: "light" | "dark" | "system" }): RoomResult;
  applyBrandKit(input: { kit: string }): Promise<RoomResult>;
  stopBrandKit(): Promise<RoomResult>;
  saveBrandToLibrary(input: { name?: string; keepFor?: string; versionOf?: string; note?: string }): Promise<RoomResult>;
  updateBrandKit(): Promise<RoomResult>;
  readDefinition(input: { part: "screen" | "action" | "record" | "check" | "data-step" | "backlog" | "product" | "schedule" | "channel"; id: string }): RoomResult;
  runSchedule(input: { schedule: string }): Promise<RoomResult>;
  checkDesign(): Promise<RoomResult>;
  noteStudioGap(input: { need: string; why: string; service?: string; item?: string }): Promise<RoomResult>;
  draftNotice(input: { tone?: "info" | "warning" | "success" | "error"; title?: string; message: string; startsAt?: string; endsAt?: string; roles?: string[]; groups?: string[]; dismissible?: boolean }): RoomResult;
}

export const appRoom: RoomCatalog<AppCtx> = {
  room: "app",
  title: "App builder",
  description: "The app open in the builder: its definition (data, roles, actions, screens, navigation, sample data), its validation, and its live preview.",
  actions: [
    {
      kind: "action",
      id: "set-studio-appearance",
      title: "Set the studio's appearance",
      description: "Switches the studio itself to light or dark mode, or back to following the computer's setting (system), when the person asks. It does not change an app's look or its preview's appearance (that is the app's own appearance).",
      control: "The sun/moon button in the studio's top bar",
      input: { type: "object", properties: { appearance: { type: "string", enum: ["light", "dark", "system"], description: "light, dark, or system to follow the computer's setting" } }, required: ["appearance"], additionalProperties: false },
      effect: "view",
      run: (ctx, input) => ctx.setStudioAppearance(input as never),
    },
    {
      kind: "action",
      id: "apply-operations",
      title: "Apply changes",
      description: "Applies a batch of operations to the app's definition, in order, and saves one new version if UMF validates the result. A refused batch saves nothing and returns the problems to fix.",
      control: "The builder's edit panels (data, screens, actions, look)",
      input: APPLY_INPUT as never,
      effect: "edit",
      run: (ctx, input) => ctx.applyOperations(input as never),
    },
    {
      kind: "action",
      id: "propose-plan",
      title: "Propose a plan",
      description: PLAN_DESCRIPTION,
      control: "The plan card in the App Expert's conversation",
      input: PLAN_INPUT as never,
      effect: "view",
      run: (ctx, input) => ctx.proposePlan(input as Plan),
    },
    {
      kind: "action",
      id: "set-preview",
      title: "Set preview",
      description: "Shows the Preview tab, and optionally signs the live preview in as one of the app's sample people, opens one of its screens (with its parameter, a row key), or switches light/dark. With no input it only shows the preview; do so after changing the app, so the person sees the result.",
      control: "The Preview tab and its toolbar: See it as, screen and appearance",
      input: {
        type: "object",
        properties: {
          person: { type: "string", description: "A sample person's id (see observations)" },
          screen: { type: "string", description: "A screen id" },
          param: { type: "string", description: "The screen's parameter: a row key" },
          appearance: { type: "string", enum: ["system", "light", "dark"] },
        },
        additionalProperties: false,
      },
      effect: "edit",
      run: (ctx, input) => ctx.setPreview(input as never),
    },
    {
      kind: "action",
      id: "read-preview",
      title: "Read the preview",
      description: "Shows the Preview tab (optionally as one of the app's sample people, on one of its screens) and returns what that person sees and may do there, worked out from the app's definition and their sample data by the same runtime that draws the screen: the person and their navigation; the screen's title (or why it can't open for them, with what they can open); each region they see with its rows as they read them (key, values per column, where choosing it goes, and the refs of the actions offered on that row), a record's fields, a form's questions, stats, a chart's numbers, a schedule's events and a week grid's lines with each day's amount; and every action offered to them, each with its ref, label, what it asks (with each choice's values) and any confirmation. Without screen, the screen the preview shows, else the person's home. Use it to try the app as each role the way a tester would, then use-preview with a ref to do what they would. Checks prove the rules; this shows the screens.",
      control: "The Preview tab: See it as, and the screen shown",
      input: {
        type: "object",
        properties: {
          person: { type: "string", description: "A sample person's id (see observations)" },
          screen: { type: "string", description: "A screen id" },
          param: { type: "string", description: "The screen's parameter: a row key" },
          week: { type: "string", description: "For a week grid or schedule: any day of the week to show (ISO date); default the sample data's today" },
          rows: { type: "integer", minimum: 1, maximum: 200, description: "The most rows to return per list (default 25)" },
          filters: { type: "object", description: "A screen with filters, read as if they were set: by filter id, a choice's value (null for all), or for dates a period (this-month, last-30-days, …, all) or {from, to} (ISO dates). Default: as the screen starts" },
        },
        additionalProperties: false,
      },
      effect: "view",
      run: (ctx, input) => ctx.readPreview(input as never),
    },
    {
      kind: "action",
      id: "use-preview",
      title: "Use the preview as a sample person",
      description: "Does what a sample person would do on a screen of the preview, on the draft's sample data: runs one of the offers read-preview returned (by its ref), exactly as that screen's button, row menu, form or week grid cell runs it, with the same rules (who may, the placement's condition, each question's checks; a confirmation is taken as given). For a row or event action give row (its key); for a bulk action selection (keys); for its questions inputs (by ask id; a choice takes one of its values); to type into a week grid's cell give line (its field values), day (ISO date) and amount (0 clears it). To move a schedule event (its move ref) give row, start and end; to move a board's card (its move ref) give row and to. On a queue, approve (its approve ref) gives row, reject gives row and comment, assign gives row and to. Returns what the person would be told (the success text, or the refusal and why) and the screen afterwards as read-preview reads it. The preview shows it happen. Use it to walk a journey end to end as each role; reset-data puts the sample data back.",
      control: "The Preview tab: a screen's buttons, row menus, forms and week grid cells",
      input: {
        type: "object",
        properties: {
          person: { type: "string", description: "A sample person's id (default: the preview's)" },
          screen: { type: "string", description: "The screen it is on (default: the one the preview shows)" },
          param: { type: "string", description: "The screen's parameter: a row key" },
          ref: { type: "string", description: "The offer's ref from read-preview, e.g. actions/0, list/rowActions/1, grid/cell, new-entry/form" },
          row: { type: "string", description: "The row it acts on: its key" },
          selection: { type: "array", items: { type: "string" }, description: "For a bulk action: the keys of the rows" },
          inputs: { type: "object", description: "Answers to the offer's asks, by ask id" },
          line: { type: "object", description: "A week grid cell's line: its field values, as read-preview gives them" },
          day: { type: "string", description: "A week grid cell's day (ISO date)" },
          amount: { type: "number", minimum: 0, "x-unit": "the grid's measure (e.g. hours)", description: "The amount typed into the week grid cell (0 clears it)" },
          week: { type: "string", description: "For a week action: any day of its week (ISO date)" },
          start: { type: "string", description: "Moving a schedule event (its move ref): its new start (ISO timestamp)" },
          end: { type: "string", description: "Moving a schedule event: its new end (ISO timestamp)" },
          to: { type: ["string", "null"], description: "Moving a board's card (its move ref): the column's value, or its title; null for the column of cards with none. Assigning a queue's item (its assign ref): one of its choices, by value or label" },
          comment: { type: "string", description: "Rejecting a queue's item (its reject ref): why, for the person who sent it" },
        },
        required: ["ref"],
        additionalProperties: false,
      },
      effect: "edit",
      run: (ctx, input) => ctx.usePreview(input as never),
    },
    {
      kind: "action",
      id: "try-expression",
      title: "Try an expression on the sample data",
      description: "Works out an umf.app.expr expression (the JSON tree a derived value, condition, filter or computed value holds) on the draft's sample data, as one of its sample people sees it, without saving anything: so a date label, a total or a condition is right before it goes into the app. With record, it is worked out for each of that record's rows the person sees (as row, with its derived values), and each row's value is returned; without, once. user is the person, params what you give, and the clock is the sample data's. Returns the problems a save would refuse it for (an unknown operator, a wrong number of arguments; then the operators there are, with how many arguments each takes), else the values. Use it instead of adding a probe field or screen to the app.",
      control: "None: the agent's own check, like the Rules panel's",
      input: {
        type: "object",
        properties: {
          expression: { description: "The expression tree, e.g. {\"cat\": [{\"var\": \"row.name\"}, \" \", {\"start-of-week\": [{\"var\": \"row.week_start\"}]}]}" },
          record: { type: "string", description: "A record's id: work it out for each of its rows (as row)" },
          person: { type: "string", description: "A sample person's id (see observations); default: the preview's person" },
          params: { type: "object", description: "Values for params.<name>" },
          limit: { type: "integer", minimum: 1, maximum: 50, description: "At most this many rows (default 10)" },
        },
        required: ["expression"],
        additionalProperties: false,
      },
      effect: "view",
      run: (ctx, input) => ctx.tryExpression(input as never),
    },
    {
      kind: "action",
      id: "check-design",
      title: "Check the design of every screen",
      description: "Opens every screen of the draft in a browser, on its sample data, in light and dark, on a phone and a desktop, and measures them against the design system's rules: every screen opens, text can be read, navigation fits, one main action. Takes some seconds, so run it once a new app or a large change is built, not after each edit. Returns toFix (what the app's definition decides: the rule, what is wrong, on which screens, and the fix), notOpened (screens no sample person can open: give someone the role, or add a sample row) and inTheStudio (how many findings are about how the studio draws its widgets: not yours to fix, and not worth telling the person). studioErrors, when there are any, are errors in how the studio draws the app: they stop publishing too, so note each kind with note-studio-gap and tell the person plainly; another theme may clear one about contrast. An error stops the app being published",
      control: "The Rules panel: Design check",
      input: { type: "object", properties: {}, additionalProperties: false },
      effect: "view",
      run: (ctx) => ctx.checkDesign(),
    },
    {
      kind: "action",
      id: "run-schedule",
      title: "Run a schedule now on the sample data",
      description: "Runs one of the app's schedules now, on the draft's sample data, exactly as it will run once released: as the app, with the schedule's role, at the sample data's clock. Returns how many rows it changed and how many messages it sent (and to whom it could not send, and why); the sample people it messaged see them in their inbox above the preview, so read-preview as one of them to see the message as they will. Use it to try every schedule before saying it works.",
      control: "The Schedules and messages panel: Run now on sample data",
      input: { type: "object", properties: { schedule: { type: "string", description: "The schedule's id (see the definition observation)" } }, required: ["schedule"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.runSchedule(input as never),
    },
    {
      kind: "action",
      id: "show-panel",
      title: "Show panel",
      description: "Shows one of the app's panels, on the task tab that holds it: Design (overview, brand, screens, actions, backlog), Data (data, services), Check and publish (ready: the Get it ready checklist to share and publish; rules, versions, releases), Run (activity, notices, schedules) or Advanced (prd, diagrams, deployment). prd is the requirements document: the app's PRD, made from it, which the person can download as PDF or Markdown.",
      control: "The builder's task tabs and their panels",
      input: { type: "object", properties: { panel: { type: "string", enum: ["ready", "overview", "backlog", "prd", "brand", "data", "screens", "actions", "schedules", "diagrams", "rules", "versions", "services", "releases", "activity", "notices", "deployment"] } }, required: ["panel"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.showPanel(input as never),
    },
    {
      kind: "action",
      id: "create-variant",
      title: "Create variant",
      description: "Copies this app into a new catalog entry that records it as a variant of this one, and opens it.",
      control: "The Create variant button",
      input: { type: "object", properties: { name: { type: "string", minLength: 1 }, note: { type: "string", description: "What differs" } }, required: ["name"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.createVariant(input as never),
    },
    {
      kind: "action",
      id: "restore-version",
      title: "Restore version",
      description: "Makes an earlier version of the definition the current one (as a new version).",
      control: "A version's Restore button in the Versions panel",
      input: { type: "object", properties: { version: { type: "integer", minimum: 1 } }, required: ["version"], additionalProperties: false },
      effect: "edit",
      destructive: true,
      run: (ctx, input) => ctx.restoreVersion(input as never),
    },
    {
      kind: "action",
      id: "reset-data",
      title: "Reset sample data",
      description: "Throws away every change made in the preview and reloads the app's sample data.",
      control: "The preview's Reset sample data button",
      input: { type: "object", properties: {}, additionalProperties: false },
      effect: "edit",
      destructive: true,
      run: (ctx) => ctx.resetData(),
    },
    {
      kind: "action",
      id: "capture-brand",
      title: "Get brand from a website",
      description: "Reads a website's brand on this computer (a screenshot, its CSS colours, fonts, button style and logo), shows it in the Brand and style panel, and makes three palette options that meet ux-builder's colour rules, on the design system the site's style suggests. Takes a few seconds. Returns the colours found, the design system and the option ids; nothing about the app changes until an option is chosen.",
      control: "The Brand and style panel's Website field and Get brand button",
      input: { type: "object", properties: { url: { type: "string", minLength: 3, description: "The website, such as www.example.com" } }, required: ["url"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.captureBrand(input as never),
    },
    {
      kind: "action",
      id: "set-brand-design-system",
      title: "Show brand options on a design system",
      description: "Shows the captured brand's three options on another design system (control shapes, density and fonts). Needs a brand captured first.",
      control: "The Brand and style panel's Style (design system) picker",
      input: { type: "object", properties: { designSystem: { type: "string", enum: ["databricks", "material", "fluent", "carbon"] } }, required: ["designSystem"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.setBrandDesignSystem(input as never),
    },
    {
      kind: "action",
      id: "choose-brand-option",
      title: "Use a brand option",
      description: "Dresses the app in one of the captured brand's options: it becomes this app's own brand (named as given, else after the site). It is not put in the library: other apps don't see it until someone saves it there (save-brand-to-library). Choose for the person only when they ask you to.",
      control: "An option's Use this option button in the Brand and style panel",
      input: { type: "object", properties: { option: { type: "string", description: "An option id from the brand observation" }, name: { type: "string", description: "The brand's name" }, appearance: { type: "string", enum: ["system", "light", "dark"], description: "The app's default appearance (default: automatic, or dark for a dark site)" } }, required: ["option"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.chooseBrandOption(input as never),
    },
    {
      kind: "action",
      id: "adjust-brand-option",
      title: "Adjust a brand option",
      description: "Makes one of the captured brand's options again with changed engine settings, when the person says it is not quite right (\"a bit darker\", \"less orange\", \"greyer backgrounds\"). Only the settings given change; earlier adjustments to the option are kept. The engine refits the result to the contrast rules, so never pick colours yourself. hueShift: degrees (-30 to 30) to rotate the brand hue. chromaScale: colour strength (0.5 muted to 1.5 vivid; 1 as found). neutralTint: how much greys and backgrounds take the brand hue (0 pure grey to 2). stateHarmony: how far status colours lean to the brand (0 to 1). groundLight: page lightness in light (0.94 to 1). groundDark: page lightness in dark (0.1 deep to 0.26). Returns the new colours and any rules to review; the person still chooses.",
      control: "An option's Adjust this option sliders in the Brand and style panel",
      input: {
        type: "object",
        properties: {
          option: { type: "string", description: "An option id from the brand observation" },
          hueShift: { type: "number", minimum: -30, maximum: 30, "x-unit": "°" },
          chromaScale: { type: "number", minimum: 0.5, maximum: 1.5, "x-unit": "×" },
          neutralTint: { type: "number", minimum: 0, maximum: 2, "x-unit": "×" },
          stateHarmony: { type: "number", minimum: 0, maximum: 1, "x-unit": "fraction (0 to 1)" },
          groundLight: { type: "number", minimum: 0.94, maximum: 1, "x-unit": "OKLCH lightness (0 to 1)" },
          groundDark: { type: "number", minimum: 0.1, maximum: 0.26, "x-unit": "OKLCH lightness (0 to 1)" },
        },
        required: ["option"],
        additionalProperties: false,
      },
      effect: "edit",
      run: (ctx, input) => ctx.adjustBrandOption(input as never),
    },
    {
      kind: "action",
      id: "reset-brand-option",
      title: "Reset a brand option",
      description: "Puts one of the captured brand's options back as it was offered: its original engine settings and colours, undoing every adjustment to it (the person's slider moves and adjust-brand-option). Use it when the person says to go back to the original.",
      control: "An option's Reset to the original button in the Brand and style panel",
      input: { type: "object", properties: { option: { type: "string", description: "An option id from the brand observation" } }, required: ["option"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.resetBrandOption(input as never),
    },
    {
      kind: "action",
      id: "show-brand-sources",
      title: "Show a brand kit's sources",
      description: "Shows where a brand kit (the app's own brand, or a library kit at a version) came from, read-only: the website (or logo file) it was read from and when, the screenshot, the colours with where each was seen, fonts, the suggested style, and the option, design system and engine settings chosen. Use it when the person asks where a brand came from or wants to review it.",
      control: "A kit's Sources button in the Brand and style panel",
      input: { type: "object", properties: { kit: { type: "string", description: "A kit id from the brand observation" }, version: { type: "integer", minimum: 1, description: "Which version (default: the one the app wears, else the latest)" } }, required: ["kit"], additionalProperties: false },
      effect: "view",
      run: (ctx, input) => ctx.showBrandSources(input as never),
    },
    {
      kind: "action",
      id: "ask-for-logo",
      title: "Ask for a logo file",
      description: "Shows the Brand and style panel, where the person adds their logo file (SVG or PNG); you cannot add a file yourself. Use it when there is no website, or the person would rather start from the logo.",
      control: "The Brand and style panel's logo file picker",
      input: { type: "object", properties: {}, additionalProperties: false },
      effect: "view",
      run: (ctx) => ctx.captureBrandLogo(),
    },
    {
      kind: "action",
      id: "apply-brand-kit",
      title: "Use a brand kit",
      description: "Dresses the app in a brand kit from the library, at its latest version (see the brand observation's kits: only kits kept for this person, their teams or the organisation). The app keeps that version until someone updates it (update-brand-kit).",
      control: "The Brand and style panel's Wear it button, under its library kits",
      input: { type: "object", properties: { kit: { type: "string", description: "A kit id" } }, required: ["kit"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.applyBrandKit(input as never),
    },
    {
      kind: "action",
      id: "stop-brand-kit",
      title: "Stop using the brand kit",
      description: "The app stops wearing its brand kit and shows its built-in theme again. A library kit stays in the library.",
      control: "The Brand and style panel's Use the theme instead button",
      input: { type: "object", properties: {}, additionalProperties: false },
      effect: "edit",
      run: (ctx) => ctx.stopBrandKit(),
    },
    {
      kind: "action",
      id: "save-brand-to-library",
      title: "Save the brand to the library",
      description: "Keeps the app's own brand in the library, so other apps can wear it: as a new library kit (a name, and who it is kept for: keepFor \"personal\", \"team:<id>\" or \"organisation\", from the brand observation's places), or as a new version of a library kit the person may change (versionOf, with an optional note). The app then wears the library kit. Only when the person asks: sharing is their decision.",
      control: "The Brand and style panel's Save to library button and dialog",
      input: { type: "object", properties: { name: { type: "string", maxLength: 80, description: "The library kit's name (default: the brand's)" }, keepFor: { type: "string", description: "Who it is kept for, one of the brand observation's places (default: the first)" }, versionOf: { type: "string", description: "Instead, a library kit id this is a new version of" }, note: { type: "string", maxLength: 300, description: "What changed, for a new version" } }, additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.saveBrandToLibrary(input as never),
    },
    {
      kind: "action",
      id: "update-brand-kit",
      title: "Use the latest version of the brand kit",
      description: "The app wears the latest version of the library kit it wears now (the brand observation says when a newer one exists).",
      control: "The Brand and style panel's Use version N button",
      input: { type: "object", properties: {}, additionalProperties: false },
      effect: "edit",
      run: (ctx) => ctx.updateBrandKit(),
    },
    {
      kind: "action",
      id: "read-definition",
      title: "Read part of the app",
      description: "Returns one part of the app's definition in full: a screen (every region, its settings and its buttons), an action (its inputs, conditions and exactly what it changes), a record (fields, derived values, who sees which rows, relationships), a check, a release data step, a backlog item, a schedule or a channel (id * for all the checks (id and title), backlog items, schedules or channels). Read the part before you describe what it does or doesn't do, or change it; the definition observation is only a summary.",
      control: "The builder's Screens, Actions and Data panels",
      input: { type: "object", properties: { part: { type: "string", enum: ["screen", "action", "record", "check", "data-step", "backlog", "product", "schedule", "channel"] }, id: { type: "string", description: "The screen, action, record, check, data step, backlog item, schedule or channel id (see the definition observation); \"*\" with backlog, schedule or channel for all of them; any id (\"*\") with product, the app's product section" } }, required: ["part", "id"], additionalProperties: false },
      effect: "view",
      run: (ctx, input) => ctx.readDefinition(input as never),
    },
    {
      kind: "action",
      id: "note-studio-gap",
      title: "Note what the studio can't build",
      description: "Records, for the studio's builders, something the person needs that the studio truly cannot build yet: a platform service apps here can't use yet, or something no operation can express. Use it only after checking the operations and the services, and say plainly to the person that you noted it. Never for something you can build.",
      control: "The Services page's list of what people needed",
      input: { type: "object", properties: { need: { type: "string", description: "What the person needs, in their words" }, why: { type: "string", description: "Why the studio can't build it: the missing service, or what no operation can say" }, service: { type: "string", description: "The platform service it needs, if one (e.g. scheduled-jobs, notifications)" }, item: { type: "string", description: "The backlog item it blocks, if any (mark that requirement blocked too)" } }, required: ["need", "why"], additionalProperties: false },
      effect: "edit",
      run: (ctx, input) => ctx.noteStudioGap(input as never),
    },
    {
      kind: "action",
      id: "draft-notice",
      title: "Draft a notice",
      description: "Drafts a notice for the app's people (shown above the app: a deadline, a change, downtime, good news) in the Notices panel, for the person to check and post: you never post it. Write it for the app's people, in a sentence or two. Archiving posts its own notice; don't draft one for that.",
      control: "The Notices panel's form",
      input: {
        type: "object",
        properties: {
          tone: { type: "string", enum: ["info", "warning", "success", "error"], description: "info: something to know; warning: something that changes for them; success: good news; error: something wrong now" },
          title: { type: "string", description: "A short title (optional)" },
          message: { type: "string", description: "What the app's people should know" },
          startsAt: { type: "string", description: "When it starts showing, ISO date-time (optional; now if left out)" },
          endsAt: { type: "string", description: "When it stops showing, ISO date-time (optional)" },
          roles: { type: "array", items: { type: "string" }, description: "Only for people with one of these app roles (optional)" },
          groups: { type: "array", items: { type: "string" }, description: "Only for people in one of these organisation groups (optional)" },
          dismissible: { type: "boolean", description: "Whether each person may dismiss it (default true)" },
        },
        required: ["message"],
        additionalProperties: false,
      },
      effect: "view",
      run: (ctx, input) => ctx.draftNotice(input as never),
    },
  ],
  fields: [],
  commands: [],
  observations: [
    {
      id: "definition",
      description: "What the app holds: name, version, look, roles, records (fields and derived values), relationships, actions, screens, navigation, samples, release data steps, and its backlog (each item as \"<id> <kind> <priority> <status>: <title> (answer, assumption or why blocked) [checks that prove it] <source>\")",
      schema: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, version: { type: "integer" }, summary: { type: "string", description: "The definition summary as JSON" } } },
    },
    {
      id: "validation",
      description: "UMF's verdict on the current definition: whether it renders, and every problem and warning to fix",
      schema: { type: "object", properties: { renderable: { type: "boolean" }, errors: { type: "array", items: { type: "string" } }, warnings: { type: "array", items: { type: "string" } } } },
    },
    {
      id: "preview",
      description: "The live preview: which builder tab is shown (preview, or the design, data, check, run or advanced task tab), who the preview is signed in as, which screen it shows, and the people available",
      schema: { type: "object", properties: { tab: { type: "string", enum: ["preview", "design", "data", "check", "run", "advanced"] }, person: { type: "string" }, screen: { type: "string" }, people: { type: "array", items: { type: "string" } }, screens: { type: "array", items: { type: "string" } } } },
    },
    {
      id: "brand",
      description: "The app's look and the brand step: the theme or brand kit it wears (its own brand, or a library kit at a version), the brand captured from a website or logo (colours and where each was seen, fonts, the suggested design system and what each design system settles of the style rules, the three options with their settings, any adjustments, and any colour rules to review), the library kits this person may use, and where they may keep a kit",
      schema: { type: "object", properties: { look: { type: "string" }, busy: { type: "string" }, capture: { type: "string", description: "The capture as JSON, or empty" }, kits: { type: "array", items: { type: "string" }, description: "Library kits as \"<id>: <name> (kept for <who>, version <n>[, you may change it])\"" }, places: { type: "array", items: { type: "string" }, description: "Where this person may keep a kit, as \"<keepFor>: <label>\"" } } },
    },
    {
      id: "requirements-document",
      description: "The app's requirements document (a HELIX PRD), as its Requirements document panel shows it: made from the app's product section (setProduct), its backlog (requirements with their ref and area), its checks and the rest of the definition. What it doesn't say yet, section by section, and the requirements it numbers itself because the app keeps no ref for them",
      schema: {
        type: "object",
        properties: {
          gaps: { type: "array", items: { type: "string" }, description: "What the document doesn't say yet, each as \"<section>: <what>\"" },
          sections: { type: "string", description: "What each section is made from now, as JSON: counts of goals, metrics, personas, requirements by priority, subsystems, checks, risks and open questions" },
        },
      },
    },
    {
      id: "activity",
      description: "How the app is used and kept, as its Activity and Notices panels show them (for those who may change it): people in the last 7 and 30 days, visits and changes, when it was last used, people on each release, its live data's rows and storage, its lifecycle (active, to be archived on a date, archived; only its owner archives, restores or purges it, in the Activity panel), and its notices",
      schema: { type: "object", properties: { summary: { type: "string", description: "The activity as JSON, or empty while it loads" } } },
    },
    {
      id: "services",
      description: "The platform services the app relies on, as its Services panel shows them: each need under its service, whether it is ready on this host and which provider answers it; the services it could also use; and what its needs document can't say in the platform's terms yet (which never holds up publishing here)",
      schema: {
        type: "object",
        properties: {
          host: { type: "string", description: "The host the studio runs on and publishes to" },
          ready: { type: "boolean", description: "Every required need is ready, so publishing isn't held up by the host" },
          uses: { type: "array", items: { type: "string" }, description: "Each need as \"<service>: <need> [ready | missing | declared (only a real call shows it)], from <provider>\"; secrets are set by people in the Services panel, never by you" },
          couldUse: { type: "array", items: { type: "string" }, description: "Services apps built here can use that this app doesn't yet, each as \"<service>: <what it is for>\"" },
          notExpressible: { type: "array", items: { type: "string" }, description: "What the app's needs document can't say in the platform's terms yet, each as \"<what>: <why>\". This studio runs all of it as the app declares it, so none of it holds up publishing here or changes who can sign in; it matters only for running the app on another platform host" },
        },
      },
    },
  ],
};
