# Design system coverage

What an app built in the studio gets of ux-builder's design system (`@ux-builder/ui`) through umf.ux. umf.ux says what each part of a screen is for; the app runtime chooses the design system's parts that draw it. This page lists every export of the design system's catalogue and what an app gets of it.

It is made from [design-coverage.json](../../../packages/app-runtime/design-coverage.json) by `node packages/app-runtime/scripts/design-coverage.mjs --write`. The studio's tests check the map against the catalogue, the runtime's and the studio's imports, the design system's sources and the umf.ux vocabulary, so a part added to the design system, or a change in what the runtime draws, fails the tests until the map says what apps get of it.

Of the catalogue's 136 exports: 40 are offered to apps, 7 come inside those, 10 are in every app's frame, 6 are used only by the studio's own screens, 42 are not offered yet, and 31 are hooks, functions and constants with nothing on screen.

Screen patterns (`screen.pattern`: collection, record, form, schedule, dashboard, queue, home) are hints only: a screen draws its regions whatever its pattern, so a queue screen is not the design system's WorkQueue, nor a dashboard screen its Dashboard.

## What apps get

| Part | Kind | Comes from umf.ux | What it is |
| --- | --- | --- | --- |
| Breadcrumbs | offered | `screen.back` | Where a screen sits: shown above the heading of a screen with a back link. |
| Button | offered | `screen.actions`, `region.items`, `placement.emphasis` | Every action placed on a screen, in a region or a row. |
| Checkbox | offered | `control.control=checkbox`, `region.filterBy` | A yes/no question in an action's form, and each value to tick in a filter. |
| ChoicePicker | offered | `control.control=choice` | One of a few options, all in view, as segments. |
| Combobox | offered | `control.control=select` | A select control with more than 12 options: people type to narrow the list (clients, projects, people). |
| DataTable | offered | `region.kind=related`, `region.kind=document` | Related rows and a document's line sections, sortable. |
| DatePicker | offered | `control.control=date` | A date in an action's form. |
| DateRangePicker | offered | `region.filterBy` | A from and to date: a date filter on a collection (and the history's date filter, inside AuditLog). |
| Dialog | offered | `region.kind=schedule`, `region.kind=week-grid` | An event's details on a schedule, and a cell's rows on a week grid. |
| Icon | offered | `navItem.icon` | Navigation icons, and the icons inside buttons and menus. |
| MenuButton | offered | `region.rowActions` | A row's actions in its More menu. |
| Notice | offered | `region.kind=notice` | A message in the page, by tone; also a form's refusal. |
| Pagination | inside CollectionList | `region.kind=collection` | A long collection a page at a time. |
| Select | offered | `control.control=select` | One choice from a list of up to 12, from a record's rows or fixed values; longer lists are a Combobox. |
| Sheet | inside AppShell | `shell.frame` | The navigation drawer on a narrow screen; QuickEdit's form on a phone. |
| Skeleton | every app |  | What a region shows while its rows load. |
| StatusPill | offered | `valueRef.format=status` | A value shown as a status, with its tone and words. |
| Switch | offered | `control.control=switch` | A setting that is on or off. |
| Tabs | offered | `screen.tabs`, `region.tab` | A tab strip across a screen's main content, each region in its tab. |
| TextArea | offered | `control.control=textarea` | Several lines of text. |
| TextField | offered | `control.control=text`, `control.control=number`, `control.control=currency`, `control.control=hours`, `control.control=time`, `control.control=datetime`, `control.control=email`, `control.control=file` | Typed values: text, numbers, money, hours, times and emails. A file control is a link to the file, typed in. |
| ThemeProvider | every app | `look.theme`, `look.appearance` | The app's theme and appearance. |
| Toast | inside ToastProvider | `placement.success` | The confirmation after an action. |
| ToastProvider | every app | `placement.success` | Holds an app's toasts. |
| useToast | every app | `placement.success` | Shows the toast after an action. |
| ICON_NAMES | every app |  | The icon names a navigation item may use. |
| AppShell | offered | `shell.frame=side-nav`, `shell.frame=top-nav`, `shell.frame=top-bar`, `shell.navigation` | The app's frame: its navigation, top bar and content. |
| AuditLog | offered | `region.kind=history` | Who changed what and when, before and after, filtered by person, action and date: a history region, of one row or a record's rows. |
| Board | offered | `region.kind=board`, `region.move` | Records in columns by a field's value (a pipeline by stage), each card's title opening its row; with a move placement, cards move by dragging or a Move to menu. |
| BulkActionBar | inside CollectionList | `region.bulkActions` | The actions for the rows chosen in a collection. |
| ChartFrame | offered | `region.kind=chart`, `region.kind=graph` | A chart with its legend in words and the same numbers as a table; around a graph region, the network @ux-builder/visuals draws, with its nodes as a list. |
| Cluster | offered | `region.kind=actions` | A row of buttons that wraps. |
| CollectionList | offered | `region.kind=collection`, `region.search`, `region.sort`, `region.rowLink` | Finding and acting on rows: search, sort, pages, row and bulk actions. |
| ConfirmDialog | offered | `placement.confirm` | The question before a destructive action. |
| DescriptionList | offered | `region.kind=record`, `region.kind=document` | A record's fields as label and value. |
| ErrorScreen | every app |  | A screen that can't open: not found or no permission. |
| ErrorSummary | offered | `region.kind=form` | A form's problems at its top, each linked to its field. |
| ExportDialog | offered | `region.export` | Taking a collection's rows out to a file: CSV or JSON and the fields, for the rows the list shows. |
| FilterBar | inside CollectionList | `region.search`, `region.filterBy` | A collection's search field, its applied filters as chips, and the Filters button. |
| FilterPanel | inside CollectionList | `region.filterBy` | A collection's filters, beside the list on a wide window and in a sheet on a narrow one. |
| FilterSection | offered | `region.filterBy` | One filter in the filter panel, with how many values are ticked. |
| FormPage | offered | `region.kind=form` | A full-page form: a screen whose only region is a form. |
| FormSection | offered | `region.kind=form` | A form's fields under its heading. |
| Grid | offered | `region.kind=stats`, `region.kind=chart` | Tiles across the page, and charts side by side. |
| Page | every app |  | A screen's gutter and width. |
| PageHeader | offered | `screen.title`, `screen.description`, `screen.actions` | A screen's heading, description and header actions. |
| PrimaryNav | inside AppShell | `shell.navigation` | The app's navigation links. |
| QuickEdit | offered | `placement.inputs` | An action's questions in a dialog, without leaving the page. |
| ReviewConfirm | offered | `region.steps` | All answers shown for checking, each step's with a Change link back to it: the last step of a form in steps. |
| SplitView | offered | `region.openBeside` | A collection and the row opened from it, side by side on a wide window; one at a time on a narrow one. |
| Stack | every app |  | A screen's regions one under another. |
| StatePanel | offered | `region.empty` | What a region shows when it has nothing to show. |
| StatTile | offered | `region.kind=stats` | One figure that matters. |
| useFormState | every app |  | A form's values, errors and submission. |
| useUnsavedChangesWarning | every app |  | Warns before leaving a form page, or a form in steps, with unsaved changes. |
| Wizard | offered | `region.kind=form`, `region.steps` | A form in steps, each checked before the next, with a step list, ending with a check of every answer. |
| WorkQueue | offered | `region.kind=queue`, `region.approve`, `region.reject`, `region.assign` | Working through what is waiting one item at a time: approve, reject with a comment, assign, previous and next, with keyboard shortcuts that can be turned off. |

## Not offered yet

The ones to add first are marked **next**.

| Part | | What it is | Meanwhile |
| --- | --- | --- | --- |
| Logo | **next** | The brand's logo or mark in the app's frame. | The app's title stands in the top bar; the brand's colours, type and favicon come from its theme. |
| Attachments | **next** | A record's files: upload, list, version and remove. | A field holding a link to the file. |
| Calendar | **next** | Events in month, week and day views. | A schedule region: a week of events by day and time. |
| DrillDown | **next** | From a summary into the rows behind a number, level by level, with a trail back. | A chart or tile beside a collection of the same rows. |
| EditableGrid | **next** | Many rows edited in place, like a spreadsheet. | A week grid for amounts by day (a timesheet); other rows are edited one at a time. |
| PeriodComparison | **next** | A figure now against before or a target, with the difference in words. | Two stats tiles, one for each period. |
| PivotTable | **next** | Rows by columns with subtotals and a grand total. | A bar or column chart, whose numbers are also shown as a table. |
| ReportViewer | **next** | A report with its parameters (dates, client) and a Run action. | A dashboard screen; parameters need a screen per choice. |
| Timeline | **next** | What happened to a record, in time order: comments, changes and system events. | A related list of a history record, newest first. |
| AppearanceSwitch |  | Light, dark or the person's setting, chosen inside the app. | An app opens light, dark or following the person's device setting (look.appearance); people can't switch it from inside the app. |
| InfoPill |  | A label in a brand colour, naming a kind of thing (a type, a track, a team). | Show the kind as words, or as a status when it is one (format status). |
| JourneyProvider |  | Journey events (start, step, complete, abandon) handed to an app's own analytics. | Every change is in the app's audit trail; there are no usage analytics yet. |
| ProgressBar |  | How much of a long task is done. | The action's button shows it is busy until the action is done. |
| Tag |  | A short label for a category, without the status pill's dot. | Show a category as words, or as a status when it is one (format status). |
| ApiKeys |  | Giving out and revoking API keys. | An app calls other services with secrets set in the studio's Services panel; it has no keys of its own to give out. |
| CommandPalette |  | Search everything and go, with Ctrl+K. | The navigation, and search on each collection. |
| ContextMenu |  | Right-click shortcuts. | A row's actions in its More menu. |
| Dashboard |  | The design system's dashboard frame: a page header, a toolbar of filters with when the data was refreshed, and grids of tiles and charts. | A dashboard screen of stats tiles and charts with screen filters (screen.filters): a choice or a period under the heading that narrows every region on it. The frame itself, and when the data was refreshed, are not used. |
| HomeScreen |  | A first screen from slots: tiles, the person's work and their recent items. | A home screen made of regions (stats, collections of the person's rows); the screen pattern home is a hint only. |
| ImportFlow |  | Bringing rows in from a file in steps: upload, map columns, fix errors, confirm. | A file import action, whose column mapping is part of the app; people choose the file, not the mapping. |
| Integrations |  | A screen of connections to other services, each with Connect or Disconnect. | People are asked to connect their account the first time an action needs it. |
| ListDetail |  | A plain list of names with the chosen one's detail beside it. | A collection with openBeside: the opened row beside the list (SplitView), and the list keeps its columns, search and filters. |
| NotificationCentre |  | An app's own notifications panel, read and unread. | Messages arrive by email or chat, or in the studio's Inbox. |
| PermissionsMatrix |  | Which role may do what, as a table. | The studio shows who may do what; an app's roles and access are part of its design. |
| PrintLayout |  | A report laid out for paper: page breaks, repeated headers, the run date. | A document region reads like a statement on screen, but isn't laid out for paper. |
| RecordDetail |  | One record's header, fields, tabs and activity beside them. | A record screen of regions, with tabs for its sections; there is no activity panel. |
| ReportBuilder |  | People making their own reports from measures and groupings. | Charts and tiles designed into the app. |
| SettingsPage |  | Settings in sections with their own navigation. | A record screen of the settings record, with tabs. |
| Subscriptions |  | A report's scheduled deliveries and alerts, managed by people. | Schedules that send messages are part of the app's design. |
| TabsSection |  | Tabs whose choice is kept in the page's link, so a shared link opens the same tab. | A screen's tabs keep the choice while the person moves around the app, but not in the link. |
| TaskList |  | A long form in sections done in any order, each with its status. | Several actions, each its own short form. |
| UsersAndRoles |  | Inviting members and changing their roles inside the app. | Who may use an app, and in which role, is set in the studio. |
| WorkspaceSwitcher |  | Switching workspace or tenant in the top bar. | Each app is one workspace. |
| ApprovalCard |  | An assistant asking for approval before it changes anything. | Apps have AI steps inside actions, not an assistant to talk to. |
| AssistantPanel |  | An assistant beside the page. | As for ApprovalCard. |
| GenerativeComponent |  | A component an agent asked to render. | As for ApprovalCard. |
| InlineForm |  | A short form an assistant asks people to fill in. | As for ApprovalCard. |
| Reasoning |  | What an assistant reasoned, behind a disclosure. | As for ApprovalCard. |
| Sources |  | The sources a reply relies on. | As for ApprovalCard. |
| ToolCall |  | One tool an assistant used. | As for ApprovalCard. |
| ToolCalls |  | A reply's tool calls as one plan. | As for ApprovalCard. |
| AdaptiveCard |  | An Adaptive Card (as Teams and Outlook show them) drawn in the app's theme. | Messages to people are text, by email or chat. |

## Used only by the studio

| Part | What it is |
| --- | --- |
| Card | A bounded group with a title. Apps group content with regions. |
| RadioGroup | One of a short list, each with its own label. A choice control draws the options as segments (ChoicePicker). |
| Spinner | A short wait. In apps, a busy button shows it. |
| Tooltip | A short description of a control on hover or focus. |
| Conversation | A conversation with an assistant: the App Expert's chat. |
| Markdown | A model's text, rendered safely: the App Expert's replies. |

## Hooks, functions and constants

Favicon, useJourneySignal, useJourneyStep, useTheme, applyFavicon, brandTitleFor, iconSetFor, pickGlyph, registerIcons, resolveAppearance, INFO_PILL_COLORS, SOLID_TAG_TONES, STATES, TAG_TONES, sizeAtLeast, sizeClassOf, useDrillPath, useListQuery, useSizeClass, useStickyClearance, checkRenderable, RENDERABLE, fromAiSdk, useAiSdkConversation, fromAssistantUi, useAssistantUiConversation, cardSchema, checkCard, CHECKS, SUPPORTED_VERSION, traceWritten.
