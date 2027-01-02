# `logseq-advanced-task-manager` — Detailed Requirements & Technical Specification

> **Document Purpose:** Self-contained product and technical specification for the plugin. It describes the current implementation; when the code and this document disagree, the code is the source of truth and this document should be updated (or the discrepancy filed as a bug).

---

## 1. Overview & Goals

### Problem
In **Logseq OG** (`github.com/logseq/og`, Markdown graphs), tasks are simple block-level prefix markers (`TODO`, `DOING`, `DONE`). They tend to get scattered across journals and notes as throwaway text, lack a first-class concept of **Projects**, and require fragile workarounds (like `logseq-custom-workflow-plugin`) to support custom states such as `WAITING`.

### Goal
Build a standalone **Logseq OG plugin** (`logseq-advanced-task-manager`) that delivers a sophisticated, Linear/Notion-caliber **Tasks & Projects** system while staying 100% native to Logseq's Markdown graph, linking, backlinks, and outliner model:
- Every **Task** and **Project** is a full Logseq page that can hold arbitrary freeform content (notes, checklists, tables, images, embeds) and link natively anywhere in the graph.
- Identically named tasks/projects never collide and work with native `[[` search out of the box.
- Tasks and Projects render inline anywhere in Logseq as interactive status pills (`<status indicator> [T-42] Call dad`), where clicking the status indicator opens a dialog to change status in place.
- Opening a Task or Project page presents a clean custom header (ticket ID separated from an editable human title row, plus interactive metadata controls) right above the user's freeform notes and Linked References.
- A dedicated **`[[Tasks Hub]]` page** (plus left-sidebar and top-navbar shortcuts) provides a workspace with three panes — **Tasks**, **Projects**, and **Logseq TODOs** — organizing all Tasks and Projects (including standalone tasks without a project and empty projects without tasks), alongside a clean bridge for promoting native Logseq `TODO` blocks.

### Target Platform & Monorepo Context
- **Repository:** `logseq-tools` (multi-project monorepo — follow the root `AGENTS.md`).
- **Sub-project directory:** `logseq-advanced-task-manager/`
- **Target runtime:** **Logseq OG** (`@logseq/libs` `^0.0.17`, Markdown file graphs). Do **not** use Logseq DB-only APIs such as `logseq.Experiments.registerBlockRenderer`.
- **Reference sibling plugin:** Inspect `logseq-notion-table/` in this monorepo for proven Logseq OG build setup (`Vite 6`, `TypeScript 5.7`, `Vitest` + `jsdom`), host DOM enhancement conventions, and date formatting patterns.

### Explicit Non-Goals for v1
- Kanban Board view (Tasks offer List, Table, Calendar, and Timeline layouts; Projects offer List, Table, Card Grid, Calendar, and Timeline layouts).
- Per-project custom status workflow overrides (statuses are customizable per graph, separated into Task statuses vs. Project statuses).
- Dependencies/blockers (`blocked-by::`), recurring tasks, waiting-on/assignee fields, and Project Areas/sub-projects.

---

## 2. Core Entity & Page-Naming Contract

### 2.1 Page-Name-Driven Identity (Single Source of Truth)
**Do NOT create or rely on `task-type::`, `task-id::`, or `title::` page properties.**
Entity type, ticket ID, and display title are parsed **exclusively** from the Logseq page's `originalName`:

| Entity | Page Name Format | Example | Parsed Type | Parsed ID | Parsed Title |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Task** | `Tasks/(T-<N>) <Title>` | `Tasks/(T-42) Call dad` | `task` | `T-42` | `Call dad` |
| **Project** | `Projects/(P-<N>) <Title>` | `Projects/(P-5) Q4 Launch` | `project` | `P-5` | `Q4 Launch` |

#### Parsing Rules
- Match against `page.originalName` (falling back to `page.name` if `originalName` is unavailable):
  - Task regex: `/^Tasks\/\((T-(\d+))\)\s+(.+)$/i` (also handle empty-title edge case `/^Tasks\/\((T-(\d+))\)\s*(.*)$/i` gracefully).
  - Project regex: `/^Projects\/\((P-(\d+))\)\s+(.+)$/i` (and empty-title fallback `/^Projects\/\((P-(\d+))\)\s*(.*)$/i`).
- Preserve the exact casing of `<Title>` from `originalName`, and normalize ticket ID prefixes to uppercase (`T-42`, `P-5`).
- Any page matching `Tasks/(T-<N>) ...` is immediately recognized as a valid Task even if it has zero properties yet (e.g., created manually by typing `[[Tasks/(T-99) Quick fix]]`). Same for Projects.
- Using 2-level namespaces (`Tasks/...` and `Projects/...`) with parentheses around the ID avoids:
  - Square-bracket wiki-link parser breakage (`[[Tasks/[T-42] ...]]` must NOT be used).
  - Phantom 3-level intermediate namespace pages (`Tasks/T-42/...` must NOT be used).
  - Collisions with regular knowledge pages (`[[Q4 Launch]]` vs `[[Projects/(P-5) Q4 Launch]]`) and duplicate task titles (`Tasks/(T-42) Write tests` vs `Tasks/(T-43) Write tests`).

### 2.2 Sequential ID Allocation
- Linear-style monotonically increasing integers per entity type: `T-1`, `T-2`, ... and `P-1`, `P-2`, ....
- Compute the next ID by scanning all loaded pages matching the entity regex and taking `max(numericId) + 1` (starting at `1` if none exist).
- Before creating a new page, verify via `logseq.Editor.getPage(candidateName)` (or checking existing IDs) that no page with that ID already exists; increment if a conflict is detected.

### 2.3 Title Sanitization & Renaming
Because `<Title>` lives in the Logseq page name (which maps to a Markdown filename on disk):
- **Sanitization helper** (`sanitizeTitleForPageName(raw: string)`):
  - Remap forbidden filename characters one for one: `"` → `'`; `/`, `\`, `|` and `:` → `-`; `<` → `(`; `>` → `)`.
  - Replace the other unsafe characters with a space: `?`, `*`, `#`, newlines/tabs.
  - Keep single `[` and `]` exactly as typed, a last one included (`[v2] Fix`, `Fix [v2]`, `[v2] Ask [[Alice]]`). Only double brackets that are no link are replaced with a space: an unclosed `[[`, and a `]]` that would end the page's own link early (`a ]] b`).
  - **Links to titles with brackets:** Logseq OG ends a `[[...]]` link at the first `]]` that can close it, so it links `[[Tasks/(T-1) Fix [v2]]]` to a page `Tasks/(T-1) Fix [v2` (and creates it, empty), as it does when a title holds both a single bracket and a `[[Page]]` link. The plugin reads such links whole: properties, pills, TODO sync and renames follow the real page, and the empty page is ignored, also after the real page is renamed. A stray `]` typed after a link never renames its page. Logseq's own Linked References and graph view still use the shorter name, and a leftover `]` stays visible after an inline pill.
  - **Exception — embedded `[[Page]]` links:** top-level `[[...]]` links in the title are preserved (titles may link to other pages, e.g. `Review [[Q4 Plan]]`); inside a link the same characters are remapped or replaced except `/`, so namespaced page links survive (e.g. `Review [[Engineering/RFC]]: "v1"` → `Review [[Engineering/RFC]]- 'v1'`). Links nested in a link are kept too, and each level opens its own page, as in Logseq: in `Review [[Some page [[link]]]]`, `link` opens `link` and `Some page` opens `Some page [[link]]`.
  - Collapse consecutive whitespace to a single space and trim leading/trailing spaces and trailing dots.
  - Reject empty titles on creation/rename (show inline validation feedback).
  - If sanitization altered characters the user typed, show a non-blocking toast/hint noting the adjusted title.
- **Renaming a Task or Project:**
  - Triggered from the editable Title row in the custom Task/Project page header, inline in the `[[Tasks]]` Hub rows, or from the pencil button on an inline pill (opens a rename popover).
  - Format the new page name while preserving the existing ticket ID: e.g. `Tasks/(T-42) Call dad` → `Tasks/(T-42) Call mom`.
  - Rename via `logseq.Editor.renamePage(oldOriginalName, newOriginalName)` (wrapped so the current route is preserved), then bump `edited::` and show a `Renamed T-42 from "…" to "…"` toast.
  - **Reference integrity:** After every rename the plugin rewrites matching `project::` / `parent-task::` property links on affected Task pages, in case Logseq OG did not rewrite them itself.
  - If the target page name already exists as an empty stub page (no content, no children, confirmed via `isPageConfirmedEmpty`), the stub is deleted before renaming; if it has content (or its emptiness cannot be confirmed), the rename is refused with an error and nothing is changed. Every rename entry point gets this check from `renameEntity` itself.
  - The rename is verified before anything else is written: the rename has landed once the new name resolves to the entity's own page (same page uuid; for a case-only rename, also showing the new casing), whatever Logseq leaves at the old name. If `renamePage` silently did nothing (nothing, a uuid-less page, or a different page at the new name; or, when the entity's page uuid is unknown, the old page still holding content), the rename fails without repairing links or changing the cache. Once verified, the cache moves to the new name before link repair and the `edited::` write, so a later failure never leaves both names listed.
  - Renames of the same entity run one at a time (a second rename waits and applies on top of the first), and live ticket-conflict detection ignores that ticket while its rename is in progress.

---

## 3. Data Schema (Native Logseq Page Properties)

All structured workflow metadata is stored as standard Logseq page properties on **Block 1** of the Task or Project page, making everything natively queryable via Logseq Datalog and clean in plain Markdown.

### 3.1 Task Page Properties (`Tasks/(T-N) <Title>`)
```markdown
status:: In Progress
project:: [[Projects/(P-5) Q4 Launch]]
priority:: High
scheduled:: [[Nov 28th, 2026]]
due:: [[Dec 1st, 2026]]
parent-task:: [[Tasks/(T-12) Prepare release]]
labels:: backend, release
created:: Nov 26th, 2026 09:14
edited:: Nov 27th, 2026 16:02
status-changed:: Nov 27th, 2026 16:02
```

| Property | Type | Required | Notes |
| :--- | :--- | :--- | :--- |
| `status` | `string` | Optional (defaults to the Task status flagged **Default**, else the first `unstarted` status in the Active group, e.g. `TODO`) | Must match a configured Task status name (unknown values still display gracefully with a neutral badge). |
| `project` | `[[Projects/(P-N) ...]]` | Optional | Omitted for standalone/unassigned tasks. Single project per task. |
| `priority` | `'Urgent' \| 'High' \| 'Medium' \| 'Low'` | Optional | Omitted when priority is None. |
| `scheduled` | `[[<Journal Date>]]`, optionally followed by `HH:mm` | Optional | Formatted using the graph's `preferredDateFormat` (via `logseq.App.getUserConfigs()`), so tasks surface in daily journal Linked References. Without a time it is all-day; a 24h time goes after the link, never inside it (`[[Dec 28th, 2026]] 14:00`). |
| `due` | `[[<Journal Date>]]`, optionally followed by `HH:mm` | Optional | Same format as `scheduled`. Highlighted as overdue once past and the status is not closed (Section 4.1). |
| `parent-task` | `[[Tasks/(T-N) ...]]` | Optional | Links a subtask to its parent Task page. |
| `labels` | Comma-separated strings | Optional | e.g. `backend, urgent`. Rendered as colored multi-select pills. |
| `created` | Plaintext `<preferredDateFormat> HH:mm` | Plugin-managed | Stamped on creation. No `[[...]]` link. Read-only in the UI; sortable. |
| `edited` | Plaintext `<preferredDateFormat> HH:mm` | Plugin-managed | Stamped on creation and updated on real entity edits (plugin UI or hand-edits of the page). A hand edit that only adds or removes blank content (an empty newline/bullet, whitespace, `id::`/`collapsed::` lines) does not update it. Not touched by sort/reorder or housekeeping (e.g. Settings status migrations). |
| `status-changed` | Plaintext `<preferredDateFormat> HH:mm` | Plugin-managed | Stamped on creation and updated only when `status` actually changes (plugin UI, linked `TODO` sync, or a hand-edit of `status::`). Cached timestamp of the latest status transition (see Section 4.4). |

### 3.2 Project Page Properties (`Projects/(P-N) <Title>`)
```markdown
status:: Active
priority:: High
start-date:: [[Nov 26th, 2026]]
target-date:: [[Dec 15th, 2026]]
labels:: engineering, q4
created:: Nov 26th, 2026 09:14
edited:: Nov 26th, 2026 09:14
status-changed:: Nov 26th, 2026 09:14
```

| Property | Type | Required | Notes |
| :--- | :--- | :--- | :--- |
| `status` | `string` | Optional (defaults to the Project status flagged **Default**, else the first `planned` then `active` status in the Active group, e.g. `Planned`) | Must match a configured Project status name. |
| `priority` | `'Urgent' \| 'High' \| 'Medium' \| 'Low'` | Optional | Omitted when priority is None. |
| `start-date` | `[[<Journal Date>]]`, optionally followed by `HH:mm` | Optional | Same format as a Task's `scheduled`. |
| `target-date` | `[[<Journal Date>]]`, optionally followed by `HH:mm` | Optional | Same format as a Task's `scheduled`. Highlighted as overdue when past and the status is not closed. |
| `labels` | Comma-separated strings | Optional | Rendered as colored multi-select pills. |
| `created` / `edited` / `status-changed` | Plaintext `<preferredDateFormat> HH:mm` | Plugin-managed | Same rules as for Tasks. |

### 3.3 Property Mutation Rules
- **Non-destructive updates:** Updating or removing any managed property MUST preserve all other user-authored properties in Block 1 and MUST never overwrite or reorder Block 2+ content.
- **Missing Block 1 handling:** If a manually created Task/Project page has no blocks, prepend a page-properties block. If its first block is empty or already a properties block, patch it in place. If its first block is regular text (not a page-properties block), prepend a new properties block above it so the user's text moves to Block 2 unchanged.
- **Removing empty properties:** Setting a field to `None` / clearing it removes that property line cleanly rather than leaving `due:: ` blank.

### 3.4 Relationship & Integrity Rules
- **Standalone Tasks & Empty Projects:**
  - Tasks with no `project::` are valid and appear in the **Unassigned** group.
  - Projects with 0 tasks are valid and appear as collapsible project headers in the `[[Tasks]]` Hub when grouped by Project.
- **Subtasks (`parent-task::`):**
  - Prevent cycles: a task cannot be set as its own parent or as a child of any of its descendants.
  - Project inheritance: when a parent task's `project::` is changed (or cleared), cascade the same `project::` update to all descendant subtasks so a subtask tree stays in the same project.
  - Creating a subtask from a parent task automatically sets `parent-task:: [[<Parent>]]` and inherits the parent's `project::`.
  - Moving an existing task under a parent from the parent's Task page (Section 6.2) sets only its `parent-task::`; its descendants keep their own parents, so the subtree moves intact. When its `project::` differs from the parent's (Unassigned included), it takes the parent's and that cascades to its descendants. Removing a subtask there clears only its `parent-task::`; it keeps its project.
  - Setting the parent from the task itself (T-21226: the Properties table's `Parent` row, the drag handle menu, the bulk bar) follows the same rules. Its single-select picker looks like the Project picker (search by ticket ID or title, `No Parent`, the current parent checked and first) and lists every task except the edited ones and their descendants. Picking a parent outside the task's current project (another project or none) first shows `Parent task not in Project <Project ID>. Setting new parent will remove this task from the project.` with `Cancel` / `Set parent`; nothing is saved until confirmed. A task without a project gets no warning. A bulk edit warns once, with the projects and the number of selected tasks leaving them, and gives every selected task that parent, also those nested in each other. The New Task dialog has the same `Parent` row and warning, applied to the unsaved task. Header pills have no Parent, and Projects have no parent.
  - Progress rollups: parent tasks display a subtask progress counter (e.g. `2/4`) over direct + nested subtasks, excluding `canceled` subtasks from the total and counting a subtask as done when its category is `completed` or its status is in the Closed group. Completing all subtasks **does not** auto-complete the parent task.
- **Deleting Entities:**
  - **Delete Project:** Show a confirmation dialog reporting how many tasks are currently linked to the project. On confirm, clear `project::` on all linked tasks (moving them to Unassigned) and delete the Project page via `logseq.Editor.deletePage`.
  - **Delete Task:** Show a confirmation dialog. If the task has subtasks, re-parent direct subtasks to the deleted task's own `parent-task` (or clear `parent-task::` if top-level) before deleting the Task page.
  - Deleting either entity also removes its status-history block from `[[Tasks]]`. Bulk delete from the Hub applies the same rules to each selected entity.
- **Conversion (U-22):** Renames the page in place (body, uuid and links survive) and retires the old ticket ID like a delete (ID floor, `viewSorts`, project filters).
  - **Task → Project / Project → Task:** Next unused ID of the target type. `status` maps by name, else by matching category (`unstarted`/`planned`, `started`/`active`, `blocked`/`paused`, the others by name), else to the default; `scheduled` ↔ `start-date`, `due` ↔ `target-date`; `project` and `parent-task` are removed; `edited` (and `status-changed` when the status name changed) is stamped; everything else in Block 1 is kept, except the manual rank.
  - **Children:** A converted task's direct subtasks join the new project without a parent, and deeper ones join it keeping theirs. A converted project's top-level tasks become subtasks of the new task, nested ones keep their parent, and all have `project` cleared.
  - **To Page:** Named `<Title>`; Block 1 loses only its `latm` comment; subtasks / project tasks are detached. Refused with an error when a non-empty page (or a plugin page such as `[[Tasks]]`) has that name, and when it names a Logseq-reserved page (`Contents`, `card`, task markers, priorities, or a view name such as `Journals`/`Search`), a journal (existing or not) or a whiteboard, even an empty one. Asks for confirmation first, since the status history, manual order and detached links can't be restored.
  - **Page → Task / Project:** From Logseq's own page menu (Section 6.5). Next unused ID, titled with the page name. Existing properties are kept; a status known to either workflow and the other type's dates are mapped as above, otherwise the default status is set. `edited` and `status-changed` are stamped, and `created` when missing. Refused for journals, whiteboards, Logseq-reserved pages (`Contents`, `card`, view names such as `Favorites`, ...), plugin pages and pages with namespace children (Logseq would rename those into duplicate ticket IDs).
- **Edited links & duplicate ticket IDs (`TicketReconciler`):** When a changed block links to a ticket ID that already belongs to another page (e.g. the user edits `[[Tasks/(T-42) Call dad]]` into `[[Tasks/(T-42) Call mom]]`), handling is deferred until the user leaves the block editor, then:
  - If the new name is an empty stub page, the edit is treated as a rename of the existing entity (auto-rename).
  - If the existing page no longer exists (renamed outside the plugin), the store follows the external rename.
  - Otherwise (the block still links both names, the new page already has content, or the new title is empty) a **Ticket Conflict** dialog offers: rename the existing entity to the new title (merging notes), create the new title as a separate entity with a new ID, keep the existing entity and fix the links, or decide later. Each resolution re-points every link to the abandoned name and leaves no empty page there; if Logseq did not carry out a rename, the dialog stays open with an error and nothing else changes.

---

## 4. Customizable Workflows, Graph State & Plugin Settings

Configuration is split by scope:
- **Graph-scoped state** (status workflows, label colors, saved views, sort orders, Hub view state) travels with the graph and is stored **inside the graph** on the `[[Tasks]]` page (Section 4.3).
- **Machine-local preferences** are stored in `logseq.settings` (Section 4.2).

Both are editable from the in-app **Workflow & Status Settings** drawer (gear button in the `[[Tasks]]` Hub top bar); the local preferences are also exposed in Logseq's Plugin Settings via `logseq.useSettingsSchema`.

### 4.1 Separate Status Lists, Status Groups & Semantic Categories
Task statuses and Project statuses are separate lists. Every status definition has:
```ts
interface StatusDefinition {
  name: string        // Display & property value, e.g. "In Review"
  category: TaskStatusCategory | ProjectStatusCategory
  group: StatusGroupId  // 'backlog' | 'active' | 'closed'
  icon: StatusIconId    // from a fixed icon catalog (circle-dashed, circle-half, eye, ban, ...)
  color: string         // hex color
  isDefault?: boolean   // status used for newly created items
}

type TaskStatusCategory =
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'blocked'
  | 'completed'
  | 'canceled'

type ProjectStatusCategory =
  | 'backlog'
  | 'planned'
  | 'active'
  | 'paused'
  | 'completed'
  | 'canceled'
```

#### Fixed Status Groups
Every status belongs to one of three fixed groups, which users cannot create, rename, or delete: **Backlog**, **Active**, and **Closed** (Closed is the only "closed" group). Hub tabs show them in the order `Active` | `Backlog` | `Closed` (+ `All`); the Settings drawer shows them in lifecycle order Backlog → Active → Closed. Wherever tasks or projects are sorted or grouped by status (Hub, Project page and nested subtask lists), Backlog and Closed statuses keep their configured order and Active statuses are reversed (`In Review` above `In Progress`); a `Desc` status sort mirrors the whole `Asc` order. Controls that pick a status (status dropdowns, dialogs, filters) list statuses in the same order as the Settings drawer. A status's `category` is derived from its group (and icon) when it is moved between groups or its icon changes: Backlog → `backlog`; Closed → `canceled` for cancel-like icons (`x-circle`, `ban`) or an existing `canceled` category, else `completed`; Active keeps an existing active-group category or infers one from the icon.

#### Default Task Statuses
1. `Backlog` (`backlog`, Backlog group, dashed circle, slate)
2. `TODO` (`unstarted`, Active group, open circle, grey)
3. `In Progress` (`started`, Active group, half circle, blue)
4. `In Review` (`started`, Active group, eye, violet)
5. `Complete` (`completed`, Closed group, check circle, green)
6. `Canceled` (`canceled`, Closed group, x circle, grey)
7. `Duplicate` (`canceled`, Closed group, ban, slate)

#### Default Project Statuses
1. `Backlog` (`backlog`, Backlog group, slate)
2. `Planned` (`planned`, Active group, grey)
3. `Active` (`active`, Active group, blue)
4. `On Hold` (`paused`, Active group, amber)
5. `Complete` (`completed`, Closed group, green)
6. `Canceled` (`canceled`, Closed group, grey)

#### Default Status for New Items
The status flagged **Default** in Settings; otherwise the first `backlog` status in the Backlog group (`Backlog` with default settings, for both types); otherwise, for Tasks, the first `unstarted` status in the Active group (then any Active status); for Projects, the first `planned`, then `active`, status in the Active group (then any Active status).

#### How Groups & Categories Are Used
- **Hub status-group tabs:** `Active` / `Backlog` / `Closed` / `All` tabs filter Tasks and Projects by status group (Section 6.4).
- **Closed items:** A status is "closed" when it is in the Closed group or its category is `completed`/`canceled`. Closed items are de-emphasized, never overdue, and count as done in progress rollups.
- **Project progress bars:** done tasks ÷ non-`canceled` tasks (e.g. `4 / 7`).
- **Overdue calculation:** A task (`due`) or project (`target-date`) is overdue if the status is not closed and the date is before today or, when it has a time, that minute has passed (`09:00` is overdue from 09:01). The `Today` and `Upcoming` filters go by calendar day, whatever the time.
- **Date sorting:** By calendar day; within a day, all-day dates come before timed ones, which sort by time (`Desc` is the reverse). Empty dates are always last.
- **Unknown statuses:** A `status::` value not in the configured list renders with a neutral grey badge in the Active group and can be switched to any configured status.
- **Linked `TODO` 2-way marker sync:** Maps categories deterministically to Logseq markers (see Section 5.3).

#### Status Rename & Delete Migrations
- Renaming a status in Settings bulk-updates `status::` on every matching Task or Project page (without touching unrelated pages or blocks) and rewrites saved views that filter on it. These migrations do **not** update `edited::` / `status-changed::` and do not add status-history entries.
- Deleting a status that is in use prompts with the affected count and reassigns those items to the default status or another chosen status before deleting.

### 4.2 Machine-Local Settings (`logseq.settings`)
Exposed in `logseq.useSettingsSchema` (keys and defaults are a plugin contract):
- `hideRawPropertiesOnEntityPages`: `boolean` (default `true`) — visually hides Block 1 raw properties on Task/Project pages.
- `defaultHubGroupBy`: `'project' | 'status' | 'statusGroup' | 'priority' | 'none'` (default `'project'`) — grouping used when the Hub Tasks pane opens with no persisted view state. *(Currently the Hub starts grouped by `Status` regardless, and this setting is only used as a fallback when sanitizing persisted views — see Known Discrepancies.)*
- `showCompletedByDefault`: `boolean` (default `false`) — whether closed Projects appear as group headers in the Hub Tasks pane outside the `Closed`/`All` tabs. Task visibility is governed by the status-group tabs in the Hub and by the page's own filters on Project and Task pages (Section 6.2).
- `enableLinkedTodoSync`: `boolean` (default `true`) — toggles 2-way marker sync on blocks like `TODO [[Tasks/(T-42) ...]]`.
- `newTaskShortcut`: `string` (default `'mod+shift+d'`) — the New Task shortcut (Section 6.5): modifiers (`mod`, `ctrl`, `alt`, `shift`) and one letter or digit joined with `+`; `mod` is `Cmd` on macOS and `Ctrl` elsewhere. It needs `mod`, `ctrl` or `alt`. A missing or invalid value, and one that would take over copy, cut, paste, undo, redo, select all or a search (e.g. `mod+c`, `mod+k`), counts as the default. The Settings drawer records it from the keys pressed in its field.
- `showNotifications`: `boolean` (default `true`) — master toggle for plugin toast notifications (U-30). When `false`, no toast shows, regardless of the group toggles, whose values are kept.
- `showErrorNotifications`, `showInfoNotifications`: `boolean` (default `true`) — show toasts of the **Errors** group (`error` status: failed operations, mutations, commands, syncing, reconciliation; and `warning`: input validation and precondition notices, partial failures/conflicts, mid-edit graph-switch aborts) and the **Info** group (`success` / `info`: confirmations, routine action feedback and informational notices). Shown in the Settings drawer's **Notifications** section (group toggles disabled while the master is off; **Reset Defaults** turns all three on). Only toasts are filtered: console logging, inline validation, modals and the bulk-progress dialog always work.

### 4.3 Graph-Scoped State (`[[Tasks]]` metadata comment)
Persisted on the `[[Tasks]]` page (`pages/Tasks.md`) as a single-line HTML comment block: `<!-- latm-state: {"v":1,...} -->`. Fields:
- `taskStatuses`, `projectStatuses`: `StatusDefinition[]` (Section 4.1).
- `labelColors`: map of `labelName -> color`. A color is auto-assigned (hashed from a fixed palette) and persisted the first time a label is used.
- `savedViews`, `projectSavedViews`: Hub saved custom views for the Tasks and Projects panes.
- Layout of a view (`viewMode`, in saved views, `hubViewState` and the per-computer lists of Section 6.2): `list | table | calendar | timeline` for Tasks, plus `grid` for Projects. Optional `calendarMode` and `timelineZoom` (`day | week | month`) are stored only when not the default (`week` for Tasks, `month` for Projects); changing either marks an active saved view as modified.
- `viewSorts`: sort configs keyed by `preset:<tab>` (Hub status-group tab), each `{ sortBy, sortDir }`. `project:<P-N>` / `task:<T-N>` keys written by older versions are kept but unused: those lists' sorts are per computer (Section 6.2). Manual order is not stored here: it lives on each Task page (Section 4.5).
- `hubViewState`: active Hub pane, status-group tab, layout, filters, grouping, sort, Nested/Flat subtasks and Closed-subtask visibility, restored when the Hub reopens.

Rules: never embed `[[wiki-links]]` in the JSON; escape `-->` inside serialized strings; queue writes serially; suppress self-writes by comparing serialized payloads; when `logseq.DB.onChanged` reports changes on `[[Tasks]]` from elsewhere (e.g. Git or Logseq Sync), reload the state; merge and de-duplicate if more than one `latm-state` comment is found.

### 4.4 Status History (Block 1 `latm` comment)
- Each Task/Project's status transitions live on its own page, in the `history` key of the single hidden `<!-- latm: {"v":1,...} -->` comment that is always the last line of Block 1: a list of `{"at","from","to"}` entries (`from: null` marks the initial status at creation; capped at the newest 50; no wiki-links).
- A transition is written in the same Block 1 update as `status::`, `status-changed::` and `edited::`, so one native `Cmd+Z` / `Cmd+Shift+Z` reverts or reapplies all of them.
- The same comment holds the page's manual order (`order`, Section 4.5) and its expanded Properties and Tasks/Subtasks sections (`propsExpanded` / `tasksExpanded`, Section 6.2), each omitted when unset.
- Transitions are recorded by plugin status edits (UI, bulk edits, linked `TODO` sync), entity creation, and hand-edits of `status::`; never by Settings status migrations.
- `status-changed::` stays in Block 1 as the cached latest-transition timestamp for sorting and native queries. Recording started with this feature, so older entities show an empty history until their status next changes.

### 4.5 Manual Order (per Task / Project page)
- A Task's or Project's manual ("custom") sort rank lives on its own page, in the `order` key of Block 1's `latm` comment (Section 4.4), e.g. `<!-- latm: {"v":1,"order":"a0V"} -->`: a base-62 fractional-index key compared by code point; a missing or malformed key means unranked. Never in `latm-state`.
- Ranks are read with each page's Block 1 at hydration and refreshed when the page changes (e.g. Logseq Sync / Git, undo/redo).
- Manual mode is purely manual: ranked tasks in key order (reversed for `Desc`), then unranked tasks in ticket-number order. Status, priority and due date never affect it.
- A drop writes only the moved task(s) (plus, on the first drop deep into an unranked list, the unranked rows above the drop point so nothing else moves). Reordering never stamps `edited::` / `status-changed::`.

### 4.6 Comments (per Task / Project page)
- Comments are native blocks on the entity's page: direct children of one top-level `## Comments` block marked `latm-comments:: true` (never `collapsed::`), created with the first comment and removed with the last. Never in `latm-state`, `latm-hub-view` or the `latm` comment.
- Each comment holds its Markdown body plus `created::` and `edited::` with second precision. Editing keeps `created::`, `id::` and unknown properties. A multi-line body stays one block when Logseq re-indexes the page.
- Adding, editing or deleting a comment updates the entity's `edited::`.
- Task and Project pages (main view and Right Sidebar) show them in a collapsible **Comments** section with a count badge, below the page's notes and directly above Status Change History. Expanded by default; the collapsed state is saved per entity on this computer (`localStorage`), never in the graph. A page open in both the main view and the Right Sidebar folds separately in each; the last toggle is what either starts with next time.
- **Comments popover:** every task row (Hub Tasks List and Table, Project Tasks, Subtasks) and every project row or card (Hub Projects List, Table and Card Grid) has a comments button: `💬 N`, or without comments a `💬` that appears on row hover or keyboard focus (always shown on touch screens). It opens the entity's comment thread in a popover next to the row, focused on the composer, without opening the page.
  - The header shows the ticket ID and title, and **Open page** (`Shift+Click`: Right Sidebar).
  - The count updates in place; the popover, its draft and focus survive the list rendering again.
  - `Esc` closes page suggestions, then an open edit, then the popover. An outside click or a second click on the button closes it, and so does closing the view it was opened from.
  - Dimmed context rows show a read-only count, and no button without comments. A List narrower than 460px keeps the count.
- The native `## Comments` block is hidden (CSS only) in the outliner of its own page unless raw properties are shown there; it stays visible in embeds and queries. Editing never lands in the hidden block, and a page whose notes were all deleted offers `Add description...`, which adds a note above it.
- In Linked References (main view and Right Sidebar) a comment that references the page shows as one line: rendered text (cut with an ellipsis), created time, `(edited)`, edit and delete. No comment can be added there. Each Task's or Project's comments share one bordered, tinted container titled `Comments`, in place of Logseq's breadcrumb. Raw comment properties are hidden; other blocks, regular pages, Unlinked References, queries and embeds are unchanged.
- Blocks moved onto the page (Promote to Task, merging a duplicate's notes) go above the `## Comments` block. Merging a duplicate ticket ID also merges its comments into the remaining page's one `## Comments` block, oldest first, with their block uuids and timestamps.
- Startup reads only counts and container uuids; comment bodies load on demand and follow external changes and undo/redo.
- Comment bodies render these, and leave everything else (HTML, headings, list markers) as typed text:
  - `[[Page]]`, `[label]([[Page]])`, `#tag` and `#[[Multi Word Tag]]` open the page; `Shift+Click` opens it in the Right Sidebar.
  - Links to Tasks and Projects are pills with the entity's current status and title, even when the link has a name from before a rename.
  - `((block-uuid))` shows the block's first line and opens the block; it stays plain text when the block doesn't exist.
  - `[text](url)` and bare URLs open in a new tab (`noopener noreferrer`), only for `http:`, `https:` and `mailto:`, plus URLs starting with `www.` (any case), which open as `https://` but show as typed; the stored Markdown is unchanged. Other targets (`google.com`, `notes.md`, `<www.google.com>`) stay visible as text. Images are never loaded: `![alt](url)` shows as `!` and a link.
  - **Copy link (T-21321):** right-clicking any external URL link the plugin renders (comments, `link` values, and URLs in `text` values, configured or unmapped; also any added later) opens a menu with **Copy link**. It copies the URL the link opens, without its label or Markdown (`www.google.com` → `https://www.google.com/`), and never edits the page.
  - `**bold**`, `*italic*`, `~~strikethrough~~`, `==highlight==`, `` `code` ``, fenced code blocks, `>` quotes and line breaks. A comment's text is never inserted as HTML.
- The comment thread (one component for every place that shows comments) lists comments oldest first above a composer:
  - Each shows when it was created (full timestamp on hover) and `(edited)`, with the edit time on hover, once `edited` differs from `created`.
  - The composer grows with its text. `Enter` submits (never a blank text), `Shift+Enter` starts a new line (also while pages are suggested), `[[` suggests pages. On Task/Project pages, `Esc` closes the page suggestions if open, else takes focus off the composer and keeps its text; in the Comments popover it closes the popover instead.
  - **Edit** turns the comment into the same kind of field with **Save** (or `Enter`) and **Cancel** (or `Esc`, also when focus is on its buttons or was lost by clicking elsewhere on the page, but not from another text field; one press closes one thing: open pickers and dialogs go first, and without focus in the edit so does a row or block selection). **Delete** asks inline (`Delete` / `Cancel`), not in a modal.
  - Updates from elsewhere refresh the list but never touch the text, caret or focus of the composer or an open edit. When a comment being edited is deleted elsewhere, its text stays visible until cancelled (in Linked References only until Logseq removes the comment's block, which takes the line with it). A failed save keeps the text, and so does one after the page itself was deleted.

---

## 5. Native Logseq `TODO`/`DOING`/`DONE` Interoperability

No hidden/synthetic mirror `TODO` blocks are created on Task pages. Instead, interoperability works cleanly through three mechanisms:

### 5.1 Right-Click `"Promote to Task"` Dialog
- **Entry points:**
  1. **Block context menu** (`logseq.Editor.registerBlockContextMenuItem("Promote to Task", ...)` — triggered by right-clicking a block bullet, especially a `TODO` block).
  2. **Slash command** (`/Promote to Task`).
  3. **Command Palette** (`Advanced Task Manager: Promote Current Block to Task`).
- **Dialog fields (pre-populated from source block):**
  - **Title:** Source block's first line with leading Logseq task marker (`TODO`, `DOING`, `LATER`, `NOW`, `WAITING`, `DONE`, `CANCELED`) and Logseq priority cookie (`[#A]`, `[#B]`, `[#C]`) stripped.
  - **Status:** Mapped from the source marker if present, via its category (`TODO` → `unstarted`, `DOING`/`NOW` → `started`, `WAITING` → `blocked`, `DONE` → `completed`, `CANCELED`/`CANCELLED` → `canceled`, `LATER` → `backlog`). The chosen status is the **Default**-flagged status in that category, else the first status in that category, with fallbacks (`backlog` → first Backlog-group or `unstarted` status; `completed`/`canceled` → first Closed-group status; otherwise the default Task status). No marker → default Task status.
  - **Priority:** Mapped from `[#A]` → `High`, `[#B]` → `Medium`, `[#C]` → `Low` if present, else `None`.
  - **Project:** Project dropdown (optional, default `None`).
  - **Scheduled Date / Due Date:** Optional natural-language date inputs (pre-populated if the source block contains `SCHEDULED: <...>` or `DEADLINE: <...>` lines).
  - **Labels:** Optional comma-separated labels input.
  - **Move child blocks checkbox:** `"Move nested child blocks into the Task page"` — **checked by default**.
- **Execution on Confirm:**
  1. Allocate the next `T-<N>` ID and create page `Tasks/(T-N) <SanitizedTitle>` with Block 1 properties. Any extra (non-property) lines of the source block are added to the Task page body.
  2. If **"Move nested child blocks"** is checked and the source block has children, move the full nested child tree to the new Task page (below Block 1, via `Editor.moveBlock`, so blocks keep their UUIDs and `((block refs))` keep working).
  3. Update the source block's content to `[[Tasks/(T-N) <SanitizedTitle>]]` (removing the old `TODO` marker, priority cookie, and `SCHEDULED:`/`DEADLINE:` lines that were migrated).
  4. Immediately refresh the in-memory store so the new inline pill renders on the source line without needing a page reload.

### 5.2 `Logseq TODOs` Pane (in `[[Tasks]]` Hub)
An embedded triage list of open native Logseq marker blocks that have not been promoted to Tasks. (Code identifiers for this feature still use the `legacy` name, e.g. `legacy.ts` and the `'legacy'` Hub pane ID.)
- **Entry point:** The third segment of the Hub's top-bar pane switcher (`Tasks` | `Projects` | `Logseq TODOs`), also present in the compact right-sidebar Hub. The segment shows a count badge of all unpromoted open blocks, unaffected by search or marker filter and hidden when the count is zero.
- **Listed blocks:** Blocks across the graph with a leading `TODO`, `DOING`, `LATER`, `NOW`, or `WAITING` marker, **excluding** blocks that already contain a `[[Tasks/(T-N) ...]]` link.
- **Marker tabs:** `All` plus one tab for each marker present (ordered `TODO`, `DOING`, `NOW`, `WAITING`, `LATER`), each with its count. If the selected marker no longer has any blocks, the selection returns to `All`.
- **Search:** A top-bar search icon expands into an input that live-filters (case-insensitive) on marker, block content, and source page name, combined with the selected marker tab. `Escape` or the clear button clears and collapses it (see the Hub's `Escape` layering, Tasks Pane → Search).
- **Rows:** Marker badge, block content, and clickable source page name (`Shift+Click` opens the page in the right sidebar), plus actions:
  - **Open** — jumps to the block on its page (`Shift+Click` opens the block in the right sidebar).
  - **Promote...** — opens the `"Promote to Task"` dialog pre-filled for that block; the list and badge refresh after a successful promotion.
- **Refreshing:** The list and badge are re-queried when the main-view Hub mounts, after graph hydration, after a promotion from this pane, and via the pane's **Refresh** button. A right-sidebar Hub also loads them on mount if they are not loaded yet. Ordinary block edits do not update them live.
- **Loading & empty states:**
  - First load: `"Scanning graph for open Logseq TODO blocks..."`
  - No eligible blocks: `"No unpromoted open Logseq TODO/DOING/LATER/NOW/WAITING blocks found."`
  - Nothing matches search/marker tab: `"No Logseq TODOs match the current filter."`
- **Persistence:** The pane selection, search text, and marker tab are not saved in graph state; after a reload the Hub restores the last `Tasks` or `Projects` pane.

### 5.3 2-Way Marker Sync on Explicitly Linked `TODO` Blocks
If a user manually writes a block that combines a native Logseq marker with a Task link — e.g., `TODO [[Tasks/(T-42) Call dad]]`:
- Only active when `enableLinkedTodoSync` is on (default).
- **Category → Marker (Task page → block):**
  - `backlog` / `unstarted` → `TODO`
  - `started` → `DOING`
  - `blocked` → `WAITING`
  - `completed` → `DONE`
  - `canceled` → `CANCELED`
- **Marker → Category (block → Task page):** `TODO` → `unstarted`, `DOING`/`NOW` → `started`, `WAITING` → `blocked`, `DONE` → `completed`, `CANCELED`/`CANCELLED` → `canceled`, `LATER` → `backlog`.
- **Block → Task Page:** When `logseq.DB.onChanged` reports a block whose marker changed and whose content references a single `[[Tasks/(T-N) ...]]` page, update `status::` on that Task page to the primary status of the mapped category (Default-flagged status in that category, else the first one; see Section 5.1) — only if the task is not already in that category, avoiding clobbering a custom status like `In Review` within the same category, and the marker is not already the one written for the task's status: a `Backlog` task stays in `Backlog` when its `TODO` block is edited, also when the marker goes from `LATER` to `TODO`.
- **Task Page → Block:** When a Task page's `status::` changes through the plugin (UI, bulk edits, or a Settings status migration that changes the category; hand-edits of `status::` are not pushed to blocks), query blocks containing a native marker + link to that Task page and update their leading marker to match the new status category.
- **Loop prevention:** `TodoSyncManager` keeps a short-lived in-memory suppression map (`block:<uuid>` and `page:<lowerName>` keys, 1500ms TTL) around plugin-initiated writes so they never echo back into sync loops.

---

## 6. UI & Interaction Specifications

### Host DOM Safety Principles (Mandatory for Logseq OG)
All embedded views render inside Logseq OG's host document (`parent.document`) while preserving Logseq's stability:
1. **Never replace or destroy React-owned DOM elements** inside Logseq's page/block tree. Always either:
   - Mount plugin containers as cleanly marked sibling nodes (`data-latm-mount="..."`), and/or
   - Visually hide Logseq's original element via scoped CSS classes (e.g. `latm-hidden-native-title`) while keeping React's DOM nodes intact underneath.
2. **Never break editing mode:** When a user clicks into a block to edit raw Markdown, inline pill overlays only apply to rendered `a.page-ref` elements and never interfere with Logseq's `<textarea>` editor.
3. **Theme compatibility:** Style every component using Logseq CSS custom properties (`--ls-primary-background-color`, `--ls-secondary-background-color`, `--ls-tertiary-background-color`, `--ls-primary-text-color`, `--ls-secondary-text-color`, `--ls-border-color`, `--ls-link-text-color`) with sensible fallbacks so both light and dark Logseq themes look native.
4. **Full cleanup:** Disconnect all `MutationObserver`s, remove all injected DOM mounts/popovers, and clear listeners in `logseq.beforeunload`.

---

### 6.1 Inline Task & Project Pills (Rendered Graph-Wide)
Applies anywhere a rendered `a.page-ref` links to a Task (`Tasks/(T-N) ...`) or Project (`Projects/(P-N) ...`) — including journals, regular pages, right sidebar, Linked References, and query results.

- **Plain Markdown source:** `[[Tasks/(T-42) Call dad]]` and `[[Projects/(P-5) Q4 Launch]]`
- **Rendered DOM representation:**
  - Inline pill container with a subtle shaded/grey background (`var(--ls-tertiary-background-color)` / subtle translucent tint), rounded border radius, and crisp border:
    - **Task pill:** `<status indicator> [T-42] Call dad`
    - **Project pill:** `<status indicator> [P-5] Q4 Launch` (distinguished visually from Tasks via a subtle project icon or slightly distinct accent tint on the `[P-5]` badge so Tasks and Projects are unmistakable at a glance).
  - Status indicator uses the status's configured color + semantic category icon.
  - Closed Tasks and Projects (Section 4.1) display muted styling with subtle strikethrough on the title.
- **Interactions:**
  - **Click `<status indicator>`:**
    - `event.preventDefault()` + `event.stopPropagation()` (does NOT open the page or enter block edit mode).
    - Opens an anchored **Status Picker Popover** listing all configured statuses for that entity type (Tasks or Projects) under `Backlog`, `Active` and `Closed` status group headings (groups without statuses show no heading; headings can't be highlighted or picked), at most 9 statuses at a time plus their headings (T-21300; the rest scroll, and a short window shows fewer), with the current status marked (bold + check) and full keyboard navigation (`ArrowUp`/`ArrowDown`, `Enter`, `Escape`). Like every list picker (U-66) it opens with no row highlighted; the arrows move the highlight (wrapping) and `Enter` picks the highlighted status.
    - Selecting a status writes `status::` to the target page, triggers linked `TODO` sync if applicable, updates the in-memory store, and immediately refreshes **all** rendered pills for that Task/Project across main view and right sidebar.
  - **Click `[T-42] Call dad` (or pill body):**
    - Navigates to the Task/Project page (`logseq.App.pushState('page', { name })`).
    - **`Shift+Click`:** Opens the Task/Project page in the **Right Sidebar** (`logseq.Editor.openInRightSidebar(page.uuid)`).
    - `[[Page]]` links inside a title render as clickable links to those pages.
  - **Pencil (rename) button:** Opens an anchored rename popover (with `[[` page autocomplete) that renames the entity (Section 2.3).
  - **Hover tooltip (short delay):** Compact summary — Tasks: Status, Project, Priority, Due (red when overdue); Projects: Status, Priority, Target (red when overdue).
- **Recents (T-21320):** Task and Project pages in the left sidebar's Recents show as the inline pill (ticket ID, status indicator, title) instead of the page icon and raw page name, indented to start slightly left of other rows' page icons (T-21330). It is display-only: a click anywhere on it, the status indicator included, is Logseq's own click on the row (`Shift+Click` → Right Sidebar), and there is no status picker, rename button or link inside the title. It follows status and title changes. Other pages in Recents, and Favorites, keep their native look.
- **Logseq search integration:** Task/Project results in Logseq search (`Cmd+K`) and `[[` autocomplete render as status icon + ticket ID + title instead of the raw `Tasks/(T-N) …` name, preserving Logseq's match highlighting.
  - **`Cmd+K` (`Ctrl+K` on Windows/Linux) always opens Logseq search (T-21274):** also while a plugin picker, popover, menu, dialog or drawer is open (all are closed first; a running bulk update continues, only its progress dialog is hidden), while rows are selected (the selection stays), and from any plugin text field or comment. Input in progress in the focused field is discarded, never saved, unlike on other losses of focus: a title edit is cancelled without a rename or warning, a typed label color is not applied, and a half-written comment, comment edit, delete confirmation or quick-add title is dropped. A comment already being sent is still sent, and a Hub or task list search keeps its text, as it is a filter and not an edit. The shortcut is fixed: it does not follow a remapped search shortcut in Logseq. Presses with `Shift` or `Alt`, during IME composition, and `Ctrl+K` on macOS are left alone. All other keys stay isolated from Logseq as before.

---

### 6.2 Custom Task Page View (`[[Tasks/(T-N) <Title>]]`)
When the user navigates to any Task page in the main viewport:
- **Title bar replacement:** Visually hide Logseq's default page title element (which would otherwise show `Tasks/(T-42) Call dad`) and mount a dedicated **Task Page Header** directly above the page's blocks.
- **Raw properties visibility:** When `hideRawPropertiesOnEntityPages` is enabled (default `true`), visually hide Block 1's raw property block (only when Block 1 really is a properties block). The header must offer a `"Show raw properties"` / `"Hide raw properties"` toggle so users can inspect or hand-edit raw Markdown properties. The toggle is in the header's context menu; with the setting off raw properties always show, so it is omitted.
- **Native Hierarchy section:** Logseq's redundant namespace **Hierarchy** section is hidden on Task, Project, and `[[Tasks]]` pages.
- **Header layout:**
  1. **Breadcrumb / Identity Row:**
     - `Tasks` clickable breadcrumb (opens `[[Tasks Hub]]` on the Tasks pane; `Shift+Click` opens it in the right sidebar).
     - **Project breadcrumb** (if assigned — opens the Project page) and **Parent Task breadcrumb** (if this task is a subtask); `Shift+Click` opens either in the right sidebar.
     - **Ancestor chain (RED-10):** the whole cycle-safe ancestor chain is shown, the Project (if assigned) above the `parent-task::` chain (`Tasks / <Project> / <Grandparent> / <Parent> / <T-N>`); unresolved references show their raw name without a ticket pill and end the chain. The bar stays one line (`Tasks`, the current ticket pill with its copy button, and `(i)` / `•••` always visible) and re-fits on every width change, the ancestor count never forcing a layout: (1) task crumbs compress one at a time from the leftmost, each title cut with an ellipsis and then reduced to its ticket pill; (2) then the Project, likewise; (3) with 2+ ancestors, task pills then fold into one `…` from the left (the first fold takes two pills when there are two or more task ancestors, then one more per step, the direct parent last); (4) the Project pill folds in last. E.g. `Tasks / P-1 Project 1 / T-1 Task 1 / T-2 Task 2 / T-3` → `Tasks / P-1 Project 1 / T-1 / T-2 / T-3` → `Tasks / P-1 / T-1 / T-2 / T-3` → `Tasks / P-1 / … / T-3` → `Tasks / … / T-3`. The `…` sits where its crumbs were and opens the deepest ancestor it holds (`Shift+Click` in the right sidebar; its tooltip names it). A single ancestor ends at its pill. The real layout is checked after each fit and stepped further down while anything overflows, so crumbs never overlap or spill. Task crumbs carry no subtask icon (the Project crumb keeps its icon); `(i)` and `•••` use compact padding.
     - The current page, named only by a plain, non-interactive **`T-42`** ticket pill (RED-1): the title is not repeated, the heading below is its only full display.
     - **Copy button (T-21301)** directly right of the current ticket pill: copies the page reference (`[[Tasks/(T-42) Call dad]]`, never just the ticket ID), with the same toasts as **Copy page reference** in `...`. Ancestor crumbs have none.
     - **`(i)` Page Info** button directly left of `...` (RED-1): its popover lists read-only `Created`, `Edited` and `Last changed` (`status-changed::`) timestamps, then, only for a clone, `Clones` (the clone source's ticket pill; the row is omitted otherwise, RED-11). It is the only place the header shows timestamps; it closes on `Esc`, an outside click, a second click, or when another popover opens. `Esc` returns focus to `(i)` or `...` only when it was opened from the keyboard, never after a mouse click (T-21157).
     - **`...`** button opening the **context menu**, shared by Tasks and Projects: **Show / Hide raw properties**, **Copy page reference** (copies `[[Tasks/(T-42) Call dad]]`), **Clone** (Section 6.4), **Convert to Project** / **Convert to Task** and **Convert to Page** (Section 3.4), and **Delete** (opens the delete confirmation). Clicking a drag handle in any list without dragging opens the same menu with **Edit properties ›** instead of the raw properties toggle: a submenu of every editable built-in property plus the custom properties that apply, each opening its existing dialog (checkboxes toggle directly).
  2. **Editable Title Row:**
     - Displays **only** the human title (`Call dad`) in large page-title typography — no `Tasks/(T-42)` prefix; `[[Page]]` links in the title are clickable.
     - Clicking (or `Enter` / `Space` with the title focused) edits inline (with `[[` page autocomplete); `Enter` or `blur` sanitizes and renames to `Tasks/(T-42) <NewTitle>`; `Escape` reverts. The editor wraps a long title exactly where the heading does and grows and shrinks with its text and the pane's width; the title stays one logical line (pasted line breaks become spaces).
  3. **Properties region (RED-3):** a two-cell row: on the left, the built-in pills below on **one line that never wraps** (order `Status → Priority → Project → Dates → Labels`); on the right, a compact **Properties table toggle** (table icon + the number of custom properties holding a value, highlighted while expanded) that stays in place in both states. The toggle flips the page's persisted `propsExpanded` (Block 1 `latm` comment, default collapsed, no `edited::` stamp); expanded, the left cell shows the unified single-column Properties table (built-in rows in the same order, a divider, the built-in properties without a pill (a Task's `Parent`; future ones go here too), then the custom properties, empty ones behind a session-only `+ N empty`, except definitions with **Hide when empty** unchecked in Settings (`hideWhenEmpty: false`; checked by default), which always show and are not counted in `N`, T-21318). In the table (expanded, compact and side panel rail alike), the `Labels`, select, multi-select and Page rows are each **one line that never wraps** and re-fits as the table resizes (RED-8): whole pills in order up to the row's edge, the next one cut with `…` when at least 10 characters (plus `…`) fit, otherwise it and the rest are counted in a `+N` badge (tooltip: the hidden items; reserved whenever items are hidden); the first pill always shows, cut with `…` in a row too narrow for 10 characters; no per-pill width, pill count or character caps. URLs in `text` values (configured or unmapped; T-21257) follow the comment link rules (bare URLs, `[text](url)`, `<url>`; same safety rules) and open in a new tab without opening the editor; the label and the text around them open it. Other Markdown shows as typed, the row stays one line with the full value as its tooltip, and the stored value, filters and sorting are unaffected. Custom properties have no header pills (the retired `customPropertiesLayout` setting is ignored if still present).
     - **Status** picker pill (color + icon + name).
     - **Priority** picker (`Urgent`, `High`, `Medium`, `Low`, `None`).
     - **Project** picker (searchable list of all Projects + `"No Project"` + `"New Project..."` / `Create "<query>"`); the pill's width is capped and a long name is cut with `…` (full name in its tooltip); a `project::` naming no known Project shows that page name.
     - **Dates** pill (U-67): `Scheduled → Due` as one control (`<calendar> Dates` when both are unset, `—` for an unset side, red if Due is overdue). It opens the dual-date picker: two selectors that always show their fixed labels `Scheduled` / `Due` (U-85; never the date, which appears only in the text input for the active side) bridged by `→` above the calendar popover + natural-language text input (`today`, `tomorrow`, `+3d`, `Dec 1`, each optionally with a 24h or 12h time: `tomorrow 9am`, `Dec 1 14:00`) and Today/Tomorrow/+1w/Clear, all acting on the active selector. A day picked from the calendar or quick actions keeps the time. A time field under the input (T-21309) offers 15-minute slots (`00:00`–`23:45`; on `Due`, with the duration after a same-day timed `Scheduled`: `15:30 (1.5h)`) and typed 12h/24h times; its `×` makes the date all-day. Moving `Scheduled` moves `Due` along (same duration; `+1h` when a time is added to a one-day all-day range), and a `Due` before `Scheduled` moves `Scheduled` back; both are saved in one Block 1 write. Timed dates show their 24h time (`Dec 28, 14:00`); two times on one day show the day once (`Dec 28, 09:00 → 10:30`). It opens on the side clicked, or on `Due` from an empty pill.
     - **Labels** multi-select pill editor (pick existing labels or type to create new ones with auto-assigned colors). In this picker, and in every picker sharing it (custom select / multi-select / Page, the task picker, bulk bars, create modals), `Clear` removes all selected values, also those the search hides, only after a confirmation naming how many (T-21280; undoable in one step); with a single value selected `Clear`, like a value's `×`, removes it at once. The pill is the last one on the single metadata row (U-69, RED-3): it shows as many colored chips as fit the room left on that row (the next cut short with `…` when at least 3 characters fit, full name in each chip's tooltip), then the shared `+N` overflow badge naming the hidden labels; it re-fits on resize. When the row is short, room is given up in this order (RED-9): (1) the labels, down to one chip (cut short with `…`) plus `+N`; (2) the Dates pill (the first date cut with `…` down to 3 characters, then hidden with the arrow, leaving the icon and the second date, which is never cut; an empty or first-date-only Dates pill keeps its width); (3) the labels, down to `<tag> +N`, which is never cut further; (4) the Project pill (Tasks; its title cut with `…`, then hidden, the ticket ID always kept). (5) Priority drops its text and shows only its icon (name in the tooltip; RED-8); (6) the Dates pill is cut further with `…` until it disappears; (7) last, Status shows only its icon. From step (4) on the labels stay at `<tag> +N`, even when a step frees more room than was short. Steps that do not apply are skipped; the row clips only past every step; widening restores the pills in reverse. It never wraps to a second line.
  4. **Subtasks Section (RED-5):**
     - One header row that never wraps: a `▾ Subtasks` toggle (no count; collapsed by default, RED-12: persisted per task as `tasksExpanded` in Block 1's `latm` comment, written only when expanded, one Block 1 write with no `edited::` / `status-changed::` stamp, natively undoable, reverted with an error toast on failure, shared by the main view and Right Sidebar) with a progress bar and `completed / total` beside it (canceled subtasks left out; no bar or count when the task has no subtasks), then, while expanded, a **Search** icon button (opens a `Search subtasks...` row below the header that filters live; closing it or `Esc` clears the search, also when its input isn't focused, with the Hub search's `Escape` layering (Tasks Pane → Search) and at most one search cleared per press: a focused one, else the one in the view last clicked or focused; filters and display options stay; same on Project pages), a **Filter** and a **Display** button (see *Mini Tasks Hub* below), then an **Add Subtask** split button, shown collapsed and expanded: **Add Subtask** opens the Create Task modal with `parent-task::` set to this task and `project::` inherited from it; its chevron (`Add existing task`) opens the Project page's task picker (Section 6.3) to move existing tasks under this one (Section 3.4). Its **Selected** section lists this task's direct subtasks. This task and its ancestors are neither selectable nor listed (re-checked on selection, in case the hierarchy changed while it was open), and searching for one exactly says why. A task is tagged with its project only when that differs from this task's, and the bottom row creates a subtask of this task in its project. Below 560px Filter / Display / Add show icons only; in the compact header (below 350px) the bar narrows; when the row runs out of room the bar shrinks away before the count is cut.
     - **Show all / Show less (T-21242):** the expanded list is **compact** (the 300px box, the default) or **unfurled** (full height, flowing in the page with no inner scrolling and nothing sticky); Project pages' Tasks section too. A compact list with more tasks than fit the box has a **Show all `<N>`** text button below it that unfurls it; `<N>` counts the tasks the list shows now (filters, expanded groups and subtasks; not the dimmed context rows). An unfurled list has **Show less** there instead, and with 25 tasks or more (counted like `<N>`) also in the header row: centered while there is room, then the progress bar shrinks for it, and below 380px the `completed / total` count hides too. No button while the whole list fits the box or the section is collapsed. The state is kept while the section is collapsed. It is view state, remembered per page and graph on this computer only (`localStorage`, like the Comments section's; never in Block 1 or `[[Tasks]]`, so never undoable), and per view while the page is open twice. **Show all** and re-renders leave the page's scroll position alone; **Show less** keeps the button and what follows it in place, scrolling only as far as needed to show the header row.
     - The expanded list shows all descendant tasks with the same Grouped List rows used in the Hub (status, ticket, title, inline metadata, nested subtask expansion, multi-select + bulk bar), in manual order by default; a subtask hidden by the filters stays as a dimmed context row when a descendant matches. Compact, it scrolls inside a box capped at 300px (edge shadows show more above/below), so the notes below stay in view.
     - **Mini Tasks Hub (T-21283):** on Task pages (Subtasks) and Project pages (Tasks, Section 6.3) alike the list has the Hub Tasks pane's filters and display options, without status-group tabs or saved views:
       - **Filter** (count badge): Status Group, Status, Priority, Due Date, Labels and Custom Properties, combined like in the Hub, except that a chosen Status takes precedence over the Status Groups (picking `Complete` shows completed tasks although Closed is not among the groups); no Project filter. There is no row of filter chips: filters are seen, changed and cleared (**Clear all**) in the popover only. A page starts with the status groups `Backlog` + `Active`; Closed tasks show once `Closed` is added or no status group is filtered. **Clear all** removes every filter, the default ones included.
       - **Display**: layout `List` (default) or `Table` (grouped tables scroll sideways together); group by `Status`, `Status Group`, `Priority` or `None` (default `Status` on Projects, `None` on Tasks); every Hub sort including custom properties (default manual order; a dot on the button marks another sort, and dragging a row then asks to remove it); **Subtasks** `Nested` (default) or `Flat` (Section 6.4); **Show Closed sub-tasks** (off: on a Project page it adds closed subtasks below the tasks that match, on a Task page every closed subtask).
       - **Quick-add rows**: `Add task to <Group>...` / `Add subtask...` with a `+` that opens the Create Task modal, and `Add subtask to <TICKET_ID>...` below an expanded task. New tasks get the page's Project (on a Task page: that task as parent, and its Project), the group's value and the filters' first values. A status-group filter that includes the default task status sets no status.
       - Dragging a subtask into another group sets that group's value and keeps it under this task.
       - Remembered per page and graph on this computer only (`localStorage`, by ticket ID, so a rename keeps it; newest 500 pages), never in the graph and never undoable. Collapsing the section keeps it. Per view while the page is open twice; both start as last saved. Renaming or deleting a status, label, option or custom property key updates it like the Hub's filters; when that happened on another computer, the values that no longer exist are left out the next time the page opens.
       - An unsaved quick-add title and its cursor survive store updates; after `Enter` the row is ready for the next title.
       - With **Subtasks** set to `Flat` (Hub too), dragging changes the order and the group's value only, never the parent, except that moving a subtask to another project group in the Hub still makes it a top-level task.
     - Rows can be drag-reordered (manual order in each task's Block 1 `latm` comment).
- **Body below header:** Standard Logseq outliner blocks (user writes arbitrary notes, checklists, tables, images), then the **Comments** section (Section 4.6), then the **Status Change History** section, then Logseq's native Linked References.
- **Description placeholder (U-94):** While the page has no body content beyond Block 1 (a single blank, childless body bullet, or no body block at all), `Add description...` text at 35% opacity shows where the first body bullet would be, with that bullet hidden, in the main view and the Right Sidebar, whether raw Block 1 properties are hidden or shown. It is purely visual (never written to Markdown). Clicking or focusing it hides it and edits the first body block normally (when there is no body block, the placeholder row adds one blank bullet on click or Enter/Space, never on keyboard focus alone, so tabbing past it writes nothing), without inserting text or stamping `edited::`. It hides once the block has text or the page has any other body content (several or nested blocks) and returns when all body content is cleared. Never shown on other pages, `[[Tasks Hub]]`, embedded pages or Linked References.
- **Status Change History section:** A read-only, collapsible section (collapsed by default, styled like Linked References with Logseq's rotating fold arrow) mounted directly above Linked References (falling back to after the page blocks until Logseq renders references). Lists the entity's status transitions newest-first as `from → to` (or `Created as <status>`) with timestamps (Section 4.4). Shown on both Task and Project pages.
- **Child Tasks in Linked References (T-21261):** The Linked References of a Project or Task page (main view and Right Sidebar) leave out what the Tasks / Subtasks section already lists. Always on, no setting; Unlinked References, embeds, queries, journals and regular pages are never affected.
  - **Rule:** a Task's Block 1 is excluded when it links to the page through `project::` (on the Project) or `parent-task::` (on the parent Task) and through nothing else in Block 1, also not to an alias in the page's `alias::`. Only links Logseq itself counts matter: `[[Page]]`, `#[[Page]]`, `#tag`, and plain comma-separated names in `tags::` / `alias::`.
  - **Groups:** a page whose Block 1 is its only reference disappears entirely. With notes or comments that link to the page, its group stays for those and the count is one less.
  - **Count:** Logseq's number minus the excluded Block 1s, so it is right while the section is folded or partly loaded. With a Linked References filter (`F of N`), `N` drops by all of them and `F` by those that match the filter. Folding, including Logseq's own at 50 or more references, is unchanged and uses Logseq's number.
  - **Nothing left:** the section is hidden, unless a filter is active.
- **Clone indicator (U-116):** In a Task's or Project's Linked References (main view and Right Sidebar), the header of a page whose `clones::` points to it reads `<source ticket pill> cloned as <clone's inline pill>` on one line; the clone's Block 1 stays hidden. The source ticket pill and text are read-only and the pill works like any inline pill. No such text appears for other references, or for a clone listed on any page other than its source. It follows renames of either page.
- **Responsive layouts:** the header picks its layout from the width it has, by CSS alone (crossing a width never re-renders it; the Labels fit re-runs on resize):
  - **Default:** the header card above, with the single-line pills and the table toggle (and, in the main view at 860px or more, the side panel button right of it).
  - **Compact (RED-4, header below 350px wide, main view or right sidebar):** the pills row and table toggle are replaced by a full-width `▸ Properties (N)` / `▾ Properties (N)` toggle directly above Subtasks (`N`, RED-9: `Status`, plus `Priority`, `Project` and `Parent` (Tasks), `Dates` (once, either date) and `Labels` (once) when set, plus populated custom properties incl. unmapped Block 1 ones; the Default-width table toggle badge still counts populated custom properties only); it collapses all built-in and custom properties and flips the same persisted `propsExpanded`; expanded, it shows the Properties table with a narrow label column.
  - **Side panel (RED-6, main view only, main pane at least 860px wide):** opt-in from the side panel button (off by default; session-only, kept across entity pages and graph switches, never persisted). The page widens to `min(1000px, 100%)` (`min(1280px, 100%)` in Logseq Wide Mode, T-21304) and becomes two columns: on the left the header card, styled like the single-column header (same border, radius, padding and background, RED-18), holding the breadcrumb without `...` or `(i)`, the title and Subtasks, with no properties region and no divider below Tasks/Subtasks, then the notes, Status Change History and Linked References; on the right a sticky ~295px rail with the always-visible Properties table (`+ N empty` included) and **Details** (`Created`, `Edited`, `Last changed`, and `Clones` only for a clone). The rail's first row, level with the header card's identity (breadcrumb) row, shows the Properties heading on the left and, on the right, the entity's `...` actions button (the same detail-page menu as the header's) and the button that closes the panel; the rail's left divider starts at that row (RED-15, RED-18). Below 860px the rail hides and the Default or Compact header returns. Whenever the rail and the header's properties swap (panel button or resize), popovers opened from the side that hides close, and the `+ N empty` choice carries over. The rail is a plugin sibling inside Logseq's page; Logseq's own blocks and references are never moved.
- **Right sidebar:** Task/Project pages opened in the right sidebar get the same custom header, Comments and Status Change History as the main view, in a compact layout for narrow widths (the sidebar item's own title bar stays). The plugin also hides their Hierarchy section and (per `hideRawPropertiesOnEntityPages`) raw Block 1 properties. Each sidebar item keeps its own UI state (collapsed sections, filters, selection; the Comments section starts as last saved, Section 4.6); edits go through the store, so the main view, the Hub and other sidebar items update live.

---

### 6.3 Custom Project Page View (`[[Projects/(P-N) <Title>]]`)
When the user navigates to any Project page:
- **Title bar replacement, raw properties hiding & Hierarchy hiding:** Same pattern as Task Page View.
- **Header layout:**
  1. **Breadcrumb / Identity Row:**
     - `Projects` breadcrumb (opens the Hub's **Projects** pane; `Shift+Click` opens it in the right sidebar).
     - The current page, named only by a plain, non-interactive **`P-5`** ticket pill (RED-1), with a **copy button** directly right of it (T-21301) that copies the page reference (`[[Projects/(P-5) Q4 Launch]]`), as on Task pages.
     - **`(i)` Page Info** button and **`...`** button opening the context menu (Section 6.2).
  2. **Editable Title Row:**
     - Displays **only** `"Q4 Launch"`; editing renames to `Projects/(P-5) <NewTitle>` and repairs `project::` links on child tasks.
  3. **Properties region (RED-3):** the same two-cell row as on Tasks (single-line pills, table toggle, unified Properties table, persisted `propsExpanded`), without a Project pill:
     - **Project Status** picker, **Priority** picker, **Dates** pill (`Start → Target`, same dual-date picker as Tasks, opening on `Target` when empty; red if Target is overdue), **Labels** multi-select editor (fitted to the first row with `+N` overflow, as on Tasks). Timestamps are in the `(i)` Page Info popover.
  4. **Embedded Project Tasks View:**
     - Uses the same **Grouped List** component as `[[Tasks]]`, pre-filtered to tasks belonging to this Project.
     - One header row that never wraps (RED-5): a `▾ Tasks` toggle (no count) that opens/closes the section (collapsed by default; collapsing hides the controls and the list and closes an open Filter / Display popover; persisted per project as `tasksExpanded` in Block 1's `latm` comment exactly like the Subtasks toggle, RED-12; adding a task never changes it), with the Project's completion progress bar and `completed / total` beside it (Section 4.1).
     - Controls while expanded: a **Search** icon button (opens a `Search tasks...` row below the header that filters live; closing it clears the search) and the **Filter** and **Display** buttons of the *Mini Tasks Hub* (Section 6.2). Below 560px Filter / Display / Add show icons only; in the compact header (below 350px) the bar narrows; when the row runs out of room the bar shrinks away before the count is cut.
     - The expanded list scrolls inside a box capped at 300px (edge shadows show more above/below), so the notes below stay in view, until unfurled with **Show all `<N>`** below it (T-21242, Section 6.2).
     - An **Add Task** split button, right-justified in the header row and available whether the section is open or closed:
       - **Add Task** opens the Create Task modal pre-assigned to this Project.
       - The chevron opens a task picker (T-21262) on the multi-select picker shared with Labels, Select, Multi-select and Page properties: the title `Link to existing task`, search field, **Selected** (this Project's tasks, `Clear`, a `×` per row, at most 4 rows before it scrolls), then every other task (open tasks first, then newest). Rows show the status icon, `[T-N] <Title>` and, if the task belongs to another Project, that Project. The search matches ticket ID (also `(T-N)`) and title, and filters both sections. Picking a task sets its `project::` to this Project (reassigning it, and its subtasks, if needed); `×` / `Clear` (after a confirmation when there are several, T-21280) remove `project::` from the task(s) and those of their subtasks that are in this Project. The picker stays open, and `Cmd/Ctrl+Z` / `Cmd/Ctrl+Shift+Z` undo and redo each step, giving every task back its own previous project and parent. A bottom row always offers to create a new task in this Project from the typed text, but typing doesn't highlight it when a task with exactly that title or ticket ID exists; undoing a creation unlinks the task and keeps its page.
     - Supports drag-and-drop between groups and manual reordering, multi-select with a bulk-edit bar, and quick-add rows; each group header's `+` opens the Create Task modal for that group.
- **Body below header:** Standard Logseq outliner blocks (project specs, meeting notes, links), then the Comments section, then the Status Change History section, then native Linked References. The Task page's `Add description...` placeholder (U-94) applies here too.
- **Responsive layouts:** Default, Compact and Side panel, as on Task pages (Section 6.2).

---

### 6.4 `[[Tasks Hub]]` Page & Navigation Shortcuts
- **Navigation entry points:**
  - Inject a **"Task Manager"** item into Logseq's left sidebar navigation (alongside Journals / Flashcards / All Pages; highlighted while `[[Tasks Hub]]` is open; `Shift+Click` opens the Hub in the right sidebar), plus Command Palette command `Open Tasks Hub`.
  - A toggle icon at the right of the **"Task Manager"** row expands or collapses an inline list below it, by mouse or keyboard and without navigating: **Inbox** (disabled placeholder for a future feature), **Tasks** and **Projects**. Tasks / Projects open the Hub on that pane (`Shift+Click` → right sidebar). The list starts collapsed on plugin load and keeps its state when Logseq re-renders the sidebar (T-21315).
  - Inject a Tasks Hub icon button (same `inbox` icon, tooltip and accessible label) into Logseq's top navbar, first among the right-hand controls, so the Hub is reachable while the left sidebar is collapsed. Click opens `[[Tasks Hub]]` in the main view; `Shift+Click` opens it in the right sidebar. It is never duplicated, is restored after Logseq re-renders the navbar, and is removed on plugin unload.
  - Navigating to the `[[Tasks Hub]]` page (created if it does not yet exist) mounts the **Tasks Hub** UI inside the page, at most 1280px wide with and without Logseq Wide Mode (T-21304). The page is a read-only workspace: page references and outliner block editing are hidden/disabled there. It is a non-namespace leaf page with no hierarchy children or linked references, so Logseq has nothing heavy to render before the Hub mounts; `[[Tasks]]` (the namespace parent of every task) keeps holding the graph-state comments.
  - Loading the `[[Tasks]]` or `[[Projects]]` namespace page in the main view redirects (route replace, so Back does not bounce) to `[[Tasks Hub]]`, both on route change and when the plugin loads while either is open. `Tasks/(T-N) ...` / `Projects/(P-N) ...` pages are unaffected and no `alias::` is added.
  - **Right Sidebar Compact Hub:** Opening `[[Tasks Hub]]` in the right sidebar renders a compact Hub variant (List layouts; a Calendar or Timeline view is drawn as List and keeps its layout) whose view state is independent of, and never persisted over, the main Hub's.
  - **Scroll position on Back / Forward (T-21239, main view only):** returning to `[[Tasks Hub]]` through history navigation (toolbar arrows, `Cmd+[` / `Cmd+]`, mouse buttons) restores the scroll position of that visit, in every pane and view mode, stopping at the end of the page if it got shorter. The pane and temporary view themselves are not restored: if the Hub now shows another pane, or the visit was in a temporary view (closed by leaving it), it opens at the top. Going Back from a temporary view opened inside the Hub closes it and returns to the full list at its old position. Any other navigation (wiki-links, breadcrumbs, sidebar shortcut, navbar icon, command palette, search) opens at the top. Deleting or renaming an entity from the Hub keeps the position. Positions are session-only and cleared on graph switch and plugin unload; Right Sidebar Hubs are not involved. Opening the Hub from a plugin entry point (sidebar shortcut, navbar icon, command palette) while the main view already shows it goes to the top: from more than 50px down it adds one history entry, so Back returns to the previous position; within 50px of the top it adds none; links and search results Logseq handles itself still add one.
- **Top bar (shared by all panes):**
  - Segmented pane switcher: **Tasks** | **Projects** | **Logseq TODOs** (the last with a live unpromoted-count badge; see Section 5.2).
  - Pane-specific actions (search, layout toggle, `+ Filter`, `Display`, or `Refresh` for Logseq TODOs).
  - **Settings** button (gear icon) opening the Workflow & Status Settings drawer (Section 4).
  - One contextual primary create button: **New Project** on the Projects pane, otherwise **New Task**. On the `Active`, `Backlog` and `Closed` tabs, the create modal starts with a status of that group, so the new item shows up in the tab: the default status if it is in the group, otherwise the group's primary status (for `Active`: `TODO` / `Planned` with default settings). The pane's filters (status, status group, priority, labels, custom properties; for tasks also project and due date) pre-fill it too, with their first value.
- **Persistent Hub view state:** Active pane (Tasks/Projects), status-group tab, layout, filters, grouping, sort, and subtask visibility persist per graph in `hubViewState` (Section 4.3).

#### Tasks Pane
- **Status-group tabs:** `Active` *(default)* | `Backlog` | `Closed` | `All`.
- **Saved Views** bar (Notion-style): save the current tab/layout/filters/grouping/sort/subtask settings as a named view; switch views; `Update view`, `Save as new`, or `Reset` when the active view is modified; left-click the active tab or right-click any tab to rename / duplicate / delete; an `N more...` overflow picker with search and the same context menu; an active overflowed view is promoted into the last visible slot and at least one view always stays visible. Drag a view's tab, or its row in the `N more...` picker (not while searching), to reorder the views; `Esc` cancels. The order is the order of the stored list (never the promoted slot), and a local reorder survives a merge with external changes. The status-group tabs are fixed. Stored in `savedViews`.
- **Search:** expandable live search matching task title, ticket ID (`T-42`), labels, and the project's name/ticket ID. On every pane, `Escape` clears and collapses an active search even when its input isn't focused, one layer per press: an open picker, popover, menu, modal or drawer, an inline edit or other focused text field, a drag/keyboard reorder, a row selection, or a Logseq dialog, menu or block selection takes `Escape` first (a block selection only while the search input isn't focused). With several active searches, one press clears one: the focused one, else the one in the view last clicked or focused.
  - **`Cmd+F` / `Ctrl+F` (T-21237):** in the Hub, on every pane, expands and focuses this search instead of opening Logseq's find; if it is already expanded, focuses it and selects its text. `Ctrl+F` is left alone on macOS (it moves the text cursor there), and so are presses with `Shift` or `Alt`. Logseq's find still opens on Task, Project and all other pages; while the user is working in the Right Sidebar or the PDF viewer (last click or focus, until it is closed) beside the main Hub; in a text field outside the Hub; and while a plugin or Logseq dialog, menu or popover is open. A Right Sidebar Hub takes the shortcut only while the user is working in that Hub.
- **Layout toggle:** **List** | **Table** (Table columns: Task, Status, Priority, Parent (flat lists only), Project, Due, Labels).
- **Table layout (shared with Projects):** group headers render at the top level; each expanded group shows its own table header row directly below its group header (collapsed groups show none; an ungrouped table shows one). The select-all checkbox sits at the start of each table header row (one per expanded group, or the single header when ungrouped), aligned with the row checkboxes; the group header holds no checkbox. Either way the first column label ("Task") lines up with the ticket IDs below. List view keeps the select-all in the group header. Ungrouped (`None`): Table view renders no "All Tasks" group header (the table header row, rows and quick-add row render directly), while List view keeps the collapsible "All Tasks" header; collapsing it in List view never hides Table rows.
- **`+ Filter` popover:** Project (including `No Project (Standalone)`), Priority, Status Group, Status, Due Date (`Overdue`, `Due Today`, `Upcoming`, `No Due Date`), and Labels; active filters show as removable chips with a `Clear` action.
- **`Display` popover:**
  - Layout (List / Table / Calendar / Timeline).
  - Group by: `Status` (current initial grouping; see `defaultHubGroupBy` in Section 4.2), `Status Group`, `Project`, `Priority`, or `No Grouping`.
  - Sort: manual order by default (no sort selected), or `ID`, `Status`, `Priority`, `Due`, `Scheduled`, `Created Time`, `Edited Time`, `Status Changed Time`, `Name`, each `Asc`/`Desc`. Manual (custom) order is one global per-task rank (Section 4.5) shared by every view; only the sort choice is stored per tab (`viewSorts["preset:<tab>"]`) or per saved view.
  - `Subtasks` (T-21325): `Nested` (default) or `Flat`, and `Show Closed sub-tasks` (default off); both saved with the Hub state and with custom views (`Subtasks` as `showSubtasks`, `true` = `Nested`).
    - `Nested`: subtasks under their parent, with the expand/collapse toggle.
    - `Flat`: every matching task, at any depth, on one level in every grouping, without a subtask toggle, indentation or progress pill. Each task shows its parent in a pill (ticket ID and title) instead: Table in a `Parent` column directly left of `Project` (`—` without a parent), List directly left of the project pill (none without a parent), also where Project itself is hidden. Clicking the pill or the Table's `—` opens the parent task picker (T-21226), with its warning before a parent takes the task out of its project. The List pill is cut, then shows only the ticket ID, then hides, like the other row properties.
- **Hierarchy-preserving tabs:** with `Subtasks` set to `Nested`, a matching task pulls in its ancestors and subtasks even when they belong to another status group; Closed sub-tasks stay hidden unless `Show Closed sub-tasks` is on (always shown on `Closed`/`All`); rows in the Closed group are de-emphasized; an ancestor that fails explicit filters (e.g. search or labels) is kept as a dimmed, read-only context row.

#### Grouped List (Tasks pane, Project pages, Task subtasks)
- **When grouped by `Project`:**
  - Displays each Project (including projects with **0 tasks**; closed Projects only on the `Closed`/`All` tabs or when `showCompletedByDefault` is on) as a collapsible group header containing: expand/collapse chevron, clickable Project `<status indicator>`, `[P-5]` badge, clickable Project title (opens Project page; `Shift+Click` opens right sidebar), progress bar, target date pill (red when overdue), and a `+` button to add a task to that Project.
  - Displays an **"Unassigned"** group for standalone tasks with no `project::` (hidden when a Project filter excludes it).
- **When grouped by `Status`, `Status Group`, `Priority`, or `None`:** collapsible groups ordered by status display order (Section 4.1's fixed status groups: Active reversed, Backlog and Closed as configured), status-group order, or priority order (`Urgent → High → Medium → Low → None`); empty groups are hidden.
- **Group toggle scroll anchoring (U-76):** expanding or collapsing any group (Tasks Hub Tasks and Projects panes, Project page tasks subsection, Timeline swimlanes) keeps the clicked group header at the same place in the viewport, so its rows open and close below it and push later groups down (or pull them up); when collapsing shrinks the page below the current position, the view stops at the natural scroll bound.
- **Task Row Anatomy:**
  - Selection checkbox and drag handle.
  - Clickable `<status indicator>` (opens inline status picker popover).
  - Ticket chip (`T-42`) in an aligned ticket column.
  - Task title (click to rename inline; `[[Page]]` links clickable); hovering reveals an **Open** button (`Shift+Click` opens the page in the right sidebar). Its icon shows where a click opens the page: an outward arrow from a box by default, the sidebar icon while `Shift` is held (`Cmd` / `Ctrl` alone keep the arrow; losing window focus restores it). Every row with this button behaves the same: Tasks and Projects panes, Project page Tasks and Task page Subtasks, List and Table.
  - Comments button (`💬 N`, or `💬` on hover) that opens the Comments popover (Section 4.6), in List and Table.
  - Subtask expand chevron + progress pill (`2/4`) when the task has subtasks.
  - Inline-editable metadata pills: labels, project (hidden when grouped by Project or inside a Project page), priority, the `Scheduled → Due` dates control (red accent when overdue; the calendar icon marks an empty value: `📅 —`, `Dec 16 → 📅 —`, or no icon when both are set). The Table view's `Dates` column shows the same range.
- **Multi-select & bulk edit:** row checkboxes with `Shift+Click` range and drag selection show a floating bulk-edit bar (`Status`, `Priority`, `Project`, `Parent` (tasks, T-21226), `Dates` (dual-date picker, opens on `Due`), `Labels`, `Clone`, `Delete`) that exits on outside click or `Esc`. **Select all** (T-21291, next to the count; Projects and the Tasks / Subtasks cards too) selects every item the bar's own list shows, across groups, including rows that need scrolling to reach. It leaves out items excluded by the tab, search or filters, items in collapsed groups or under collapsed parent tasks, and dimmed context rows, and is disabled once everything shown is selected. In the Hub (Tasks and Projects panes) the bar floats over the views row (status-group tabs, saved views, layout toggle), so with the list scrolled to the top it never covers a row or card; it stays in view while scrolling (T-21297). In the Tasks / Subtasks cards it sits above the list. The bar is always one line (T-21324, every bulk bar): as its width shrinks, and only as far as needed, it (1) shows the property buttons as icons, (2) hides **Select all**, (3) keeps only the count, a `...` button, the Delete icon and `×`; it expands again when there is room. `...` opens a menu with **Edit properties ›** (the properties that bar offers) and **Clone**, for the whole selection. While that menu is open, `Esc` or an outside click only closes the menu; the next one clears the selection.
- **Clone (Tasks and Projects; bulk bar and context menu):** creates `Clone of <title>` with a new ticket ID, fresh `created::` / `edited::` / `status-changed::` stamps, and `clones:: [[<source>]]`. Its `status::` and initial status-history entry are always the configured default status for its type (Section 4.1), whatever the source's status (active, backlog, closed or unknown). The other properties and the notes are copied; comments, manual order, `id::`, `alias::` and the source's own `clones::` are not.
- **Drag-and-drop:**
  - Reordering within a group writes a fractional-index key only on the moved task(s) (one Block 1 write per moved task, in its hidden `latm` comment; its properties and `[[Tasks]]` are unchanged). Reordering while a sort is active asks `"Would you like to remove sorting?"`; confirming switches the view to manual order without moving anything (drag again to reorder).
  - Dropping a row onto another group updates the grouping attribute (`project::`, `status::`, or `priority::`); moving a parent task to another Project cascades `project::` to its subtasks.
  - Dropping one or more rows onto a task nests them as its subtasks and keeps its subtask toggle as it was, collapsed (also for its first subtask) or expanded. Rows dropped into a collapsed task are no longer shown, so they leave the selection, as when their group is collapsed. Nesting with the keyboard (`ArrowRight` on a grabbed row) expands the parent so the moved row stays visible and focused.
- **Group header `+`:** always opens the New Task dialog, whether the group is expanded or collapsed (List and Table), without scrolling the list or focusing the group's quick-add input. The dialog is pre-filled with the group's Project (or none for Unassigned), Status, Priority (or None), or its Status Group's primary status (unless the active filters already pick a status in that group), on top of the active tab/filter defaults, the locked Project (Project pages) and the parent task.
- **Inline Quick-Add Row:** each group has an `Add task to <group>...` input; `Enter` creates `Tasks/(T-N) <Title>` with that group's Project/Status/Priority (and the active tab's primary status when not on the default tab) pre-populated. An expanded task ends with an `Add subtask to <TICKET_ID>...` input naming that immediate parent, its `+` aligned with the drag handles of that parent's subtasks (List and Table, normal and compact, any depth). Both support `[[` page autocomplete.

#### Calendar (Tasks and Projects panes, Project pages, Task subtasks; T-21311)
- **What it shows:** the entities matching the current tab, view, filters and search, placed by `Scheduled → Due` (Tasks) or `Start → Target` (Projects); grouping, selection and the extra rows of `Subtasks: Nested` / `Show Closed sub-tasks` don't apply: a subtask shows when it matches itself. Chosen with the layout toggle or in `Display` (only there on Project and Task pages); the Right Sidebar Compact Hub has no Calendar.
- **Toolbar:** **Today** / `<` / `>` move by the shown range, whose name follows (`Mon, Dec 28, 2026`, `Dec 28, 2026 – Jan 3, 2027`, `December 2026`); **Day** | **Week** | **Month** is stored as `calendarMode`; **Unscheduled (N)** slides a drawer in and out with the entities that have no readable date (with scroll shadows, like the pickers). The day navigated to, the scroll position and the drawer are kept for the session, per pane or page, and never stored; the day starts as today.
- **Day / Week:** weeks start on the graph's first day of the week. Pinned day headers (Week only: in Day view the toolbar names the day) and an **All-day** strip (dates without times and ranges of 24 hours or more; three lines, then `+N more` or the chevron at the bottom of the label's cell expands it in place, and the chevron collapses it) over 24 hours. A range with both times that is shorter than 24 hours is a block on the hours; over midnight it has a part on each day (in Month view a bar over both). Blocks that overlap share the column. A block of 45 minutes or more shows the ticket ID, title and time range, from 75 minutes also priority and project; a shorter one is a single line. With a start only, the block is one hour with an open bottom edge; with a timed deadline only, it ends at the deadline. The hours start scrolled to an hour before now (07:30 at the earliest), or to the first timed item when today isn't shown. A red line and its `HH:mm` badge mark the current time on today.
- **Month:** one row per week. Spans are bars that continue over the rows, timed entities single lines with their time, and a lone date-only deadline a dashed marker with a flag. Four lines per day, then **`+N more`** opens a popover with all of that day's items (`Esc`, an outside click or a second click closes it; it follows edits made from it).
- **Every item** (also in the drawer and the day popover): its `<status indicator>` opens the status dialog in place, a click opens the page (`Shift+Click` → Right Sidebar), a right-click the action menu at the pointer, and hovering shows a card, the same as in the Timeline: ticket ID pill and title on one line (cut with `…`), then status and priority with their icons and colors, the project's inline pill, the dates (red when overdue), and for a project or a task with subtasks a progress bar with `completed/total`. Closed items are de-emphasized.
- **Moving:** dragging an item moves its whole range and keeps its duration; dropping it opens nothing. On the hours it snaps to 15 minutes, on the All-day strip and in Month to days (Month keeps times). A block dropped on the All-day strip loses its times (a range of 24 hours or more that only moves along the strip keeps them), an all-day item dropped on the hours starts at the pointer's quarter hour and lasts one hour. An item can also be dragged out of the `+N more` popover, which closes, and out of the **Unscheduled** drawer, onto an hour (one hour long), a day or a Month cell (one date: `Scheduled`, or `Start` for a project). A drop outside the grid, or where the item was, writes nothing.
- **Resizing:** the top and bottom edge of a block (15 minutes at least) and the left and right edge of a bar (one day at least) move only that date. An item with one date gets both, as the range shown: its block or bar is resized, not moved. An edge that lies in another day, week or range, or whose date can't be read, can't be dragged.
- **Creating on empty slots:** a click on the hours selects one hour from that quarter hour, a click on the All-day strip or a Month cell that day; dragging, in either direction, selects every quarter hour (within the day) or day it touches. Releasing opens New Task, or New Project in the Projects pane, with those dates and the defaults of the current tab, filters and list. A press that closes an open popover selects nothing.
- **Behind the create dialog:** what was selected stays highlighted until the dialog closes, and follows the dates picked in it: the Calendar goes to the day, week or month of the start if that isn't shown and scrolls to the time, and a range of 24 hours or more moves to the All-day strip (and back). Without dates nothing is highlighted. Closing the dialog leaves the range shown as it is.
- **Position of that dialog:** to the right of the selection, else to its left, at its height or higher up where it would leave the window, narrower (440px at least) when it fits on neither side; else below or above it (a selection as wide as the window, as in Day view); else in the middle of the window, as when opened from elsewhere. Beside the selection, the window behind it is dimmed less. It follows a resize of the window, and when a picked date puts the selection under it, it moves once the date picker is closed.
- **While dragging:** the range that a drop gives is highlighted on the grid, and a label at the pointer names the item and its new dates or times. The grid scrolls when the pointer is near its edges. `Escape`, `Cmd+K` / `Ctrl+K`, a canceled pointer, and any re-render of the view end the gesture without writing.
- **Writes:** a drop is one Block 1 write per entity, so one `Cmd+Z` reverts it. The entity is found by its current name if it was renamed meanwhile, and nothing is written after a graph switch.
- **Project and Task pages:** the Calendar is 480px tall and scrolls inside; **Show all** / **Show less** switch to its full height and back as for lists (Section 6.2), without a count.

#### Timeline (Tasks and Projects panes, Project pages, Task subtasks; T-21312)
- **What it shows:** the same entities and dates as the Calendar, as bars along the days, but grouped. Chosen in the same places; the Right Sidebar Compact Hub has no Timeline.
- **Toolbar:** as the Calendar's. It starts on **Today**, which puts now at 20% of the width, so that most of the view is what comes next. **Day** | **Week** | **Month** is stored as `timelineZoom` and keeps now there, or the day in the middle after moving elsewhere; `<` / `>` move by what is shown, and the range named is what is shown. The day in the middle, the scroll position and the drawer are kept for the session, per pane or page, and never stored.
- **Grid:** a column of names that stays at the left, and dates in two tiers that stay on top: months over days (Day) or weeks (Week, on the graph's first day of the week), years over months (Month). Weekends are shaded at Day and Week zoom. A red line marks the current time. Scrolling sideways never comes to an end.
- **Tasks:** one swimlane per group of `Group by`, collapsed and expanded together with the group of the list. By Project, it has the project's status indicator, `[P-N]`, title, progress and `+` (create a task in it), also for open projects without tasks, and `Unassigned` is last; other groups have their icon, name, count and `+`. Ungrouped subtasks, whose list has no group header either, have no column of names. Tasks that overlap are stacked in sub-rows, others share one. Subtasks have no hierarchy: one shows when it matches itself.
- **Projects:** one row per project in the pane's order: status indicator, `[P-N]`, title (opens its page). Its bar goes from Start to Target, with its progress as a line along the bottom; the bar of a project with only one of them has no line, as it has no length to show a share of. Grouped, the rows come under collapsible group headers.
- **Collapsed groups:** one bar with a dotted border, from the first start to the last end of the group's tasks (or projects), with their number and dates. A click on it expands the group. A group without dates has none.
- **Items:** the bar of an entity with one date fades out on the side without one: a lone deadline (with a flag) fades in and ends with its day, a lone start begins with its day and fades out. That bar is as wide as its icons and title (cut off when very long). A title that doesn't fit on its bar goes on after it, and the title of a bar that starts further left stays in view. At Day zoom, times are placed to the minute and shown. Clicks, menu and hover card are the Calendar's (also in the drawer). A project's name at the left, of its row or swimlane, shows that project's hover card.
- **Dragging (T-21313):** moving, resizing, the drawer and empty slots work as in the Calendar, always by whole days and keeping times, also at Day zoom. A task dropped in another swimlane also takes over its project, status or priority, in the same write; by Status Group it gets the group's main status, unless its own is in the group already. Another project applies to the task's subtasks too (one write each), and a subtask moved to another project than its parent's leaves its parent. Grouped by anything else, or within its own swimlane, only the dates change: a task in `Unassigned` whose project has no swimlane keeps its project. A project always stays in its row and group. The bar of a collapsed group can't be dragged, but its lane takes drops. A selection in a lane also pre-fills what its `+` does, in the Projects pane the status or priority of its group. It stays highlighted in that lane behind the create dialog; a picked start outside the dates shown scrolls there.
- **Project and Task pages:** the Timeline has the height and **Show all** / **Show less** of the Calendar.

#### Projects Pane
- **Status-group tabs:** `Active` *(default)* | `Backlog` | `Closed` | `All`.
- **Saved Views** bar with the same behavior as the Tasks pane (stored in `projectSavedViews`, with its own order).
- **Search**, **layout toggle** **List** | **Table** *(default)* | **Card Grid** | **Calendar** | **Timeline**.
- **Table layout:** the same shared table as Tasks (Table columns: Project, Status, Priority, Progress, Target, Labels): a header row per expanded group (or one when ungrouped); the select-all checkbox is at the start of each table header row, and the "Project" label lines up with the ticket IDs below. List and Card Grid keep the select-all in the group header. Ungrouped (`None`): List view shows a collapsible "All Projects" group header (chevron, label, count, select-all; disabled while collapsed), while Table and Card Grid render without one; collapsing it in List view never hides Table or Grid projects.
- **List layout:** rows match the Tasks List view. Left: checkbox, drag handle, priority, ticket ID, status, title, progress pill, comments button. Right: labels (up to 2 + `+N`, or a hover/focus tag button when empty), Start → Target dates (only when at least one is set), and the timestamp while sorted by created, edited or status changed time. The responsive fit and the narrow (< 460px) layout are the Tasks ones; there is no project pill and no per-row new-task button.
- **Shared table (U-53):** both tables use one implementation (`ui/table.ts`): columns shared with Tasks (Name, Status, Priority, Date, Labels) have identical widths, alignment, spacing and cell presentation, including row density, header styling and Compact mode; the Labels column shows fitted label pills with `+N` overflow and `—` when empty, like the Tasks table.
- **`+ Filter` popover:** Priority, Status Group, Status, Target Date (overdue/today/upcoming/none), and Labels.
- **`Display` popover:** layout; collapsible grouping by `Status`, `Status Group`, `Priority`, or `None` *(default)* that works in every layout; sort by `ID`, `Status`, `Priority`, `Target Date`, `Start Date`, `Created Time`, `Edited Time`, `Status Changed Time`, or `Name` (`Asc`/`Desc`).
- Inline status / priority / `Start → Target` dates / labels pickers, progress rollups, a comments button in every layout (Section 4.6), and, on Card Grid cards only, a `+` (new task in that project).
- Row/card checkboxes with `Shift+Click`/drag multi-select and per-group select-all; floating bulk-edit bar (**Select all** as in the Grouped List above, `Status`, `Priority`, `Dates` (dual-date picker, opens on `Target`), `Labels`, `Clone`, `Delete`, where delete detaches linked tasks to Unassigned) in every layout, exiting on outside click or `Esc`.

---

### 6.5 Quick Capture & Commands
- **Slash Commands:**
  - `/New Task` — opens the Create Task modal; on confirm, creates the Task page and inserts `[[Tasks/(T-N) <Title>]]` into the active block at the cursor. *(Currently appended to the end of the block — see Known Discrepancies.)*
  - `/New Project` — opens the Create Project modal; on confirm, creates the Project page and inserts `[[Projects/(P-N) <Title>]]` at the cursor. *(Same caveat.)*
  - `/Promote to Task` — opens the Promote to Task dialog for the current block.
- **Logseq page menu (`...`):** **Convert to Task** and **Convert to Project** (Section 3.4) for the open page. Shown on every page; on a Task/Project page they convert that entity, or report that it already is one.
- **Command Palette Commands:**
  - `Advanced Task Manager: Open Tasks Hub`
  - `Advanced Task Manager: New Task` (also inserts the link into the current block if one is being edited; otherwise just creates the Task)
  - `Advanced Task Manager: New Project` (creates the Project; no link insertion)
  - `Advanced Task Manager: Promote Current Block to Task`
- **New Task shortcut (T-21306):** `Cmd+Shift+D` (`Ctrl+Shift+D` on Windows/Linux), changeable with `newTaskShortcut` (Section 4.2; a change applies at once), opens the Create Task dialog from anywhere, also while a block or a plugin text field is edited. It inserts no link into the block.
  - **Pre-filled** like the create button of the view the user is in: the Hub's Tasks pane (active filters and tab), a Project page (that Project), a Task page (that task as parent, and its Project); nothing anywhere else, including the Hub's other panes. The view is the Right Sidebar page last clicked or focused, else the main view; navigating goes back to the main view.
  - **Nothing typed is lost:** it opens over an open plugin dialog or the Settings drawer, which keep their input. Open popovers close as on a click outside; unsaved comments and changed comment edits in the Comments popover are back when it is opened again. Closing the dialog returns the focus to the dialog or drawer below it. While the dialog is already open, the shortcut does nothing.
  - Does nothing while the bulk progress warning is shown. Left alone while a Logseq dialog, search or menu is open, and during IME composition.
- **Create Task dialog (T-21260, `src/ui/createTaskDialog.ts`):** the one dialog of every New Task / Add Task / Add Subtask / group `+` / project card `+` control and of the New Task commands:
  - **Title:** a large input with `[[` page autocomplete; `Enter` creates. An empty or invalid title is refused inline.
  - **Properties:** the detail page's expanded two-column Properties table over an unsaved draft (`Status`, `Priority`, `Project`, `Dates`, `Labels`, a divider, `Parent`, then the applicable custom properties), edited with the shared pickers without F1.6 filter / open-page buttons. Empty custom properties are hidden behind `+ N empty` / `Hide N empty` (unless **Hide when empty** is unchecked, T-21318). Page and URL values, and URLs in Text values, are plain text, so a click edits them instead of leaving the dialog.
  - **Defaults:** active Tasks Hub filters and tab, the group, the Project (page or card) and the parent task (with its project) pre-fill the matching built-in and custom properties; pre-filled custom properties are therefore visible.
  - **Description:** a bullet outliner that follows Logseq's editor: `Enter` splits / adds a bullet (outdents a blank last child), `Shift+Enter` adds a line, `Tab` / `Shift+Tab` indent / outdent with children, `Backspace` / `Delete` at an edge merge bullets, arrows cross bullets, `[[` page autocomplete, undo / redo, pasted Markdown lists become bullets, `Cmd/Ctrl+Enter` creates. On creation the bullets become nested body blocks below Block 1 (trailing blank ones dropped); an empty description keeps the initial blank block. Slash commands, `((` references and formatting shortcuts are out of scope.
- **Create Project modal:** Title, Status, Priority, Start Date, Target Date, and Labels, built from the fields in `src/ui/modalPickerFields.ts` (U-49): status popover, priority picker, Start and Target fields that each open the dual-date picker on their side (graph `dateFormat` / `startOfWeek`, natural-language entry, optional times, `No date` clear), and the labels picker with colored chips, label creation, color editing, and rename/delete kept in sync with the modal's selection; no native `<select>` or free-text date/label inputs, and no F1.6 filter/open-page buttons.

---

## 7. Technical Architecture & Repo Conventions

### 7.1 Sub-Project Scaffold & Toolchain
Follow `logseq-notion-table/` conventions inside `logseq-advanced-task-manager/`:
- `package.json`:
  - `"name": "logseq-advanced-task-manager"`
  - `"main": "dist/index.html"`
  - `"type": "module"`
  - `"logseq": { "id": "logseq-advanced-task-manager", "title": "Advanced Task Manager" }`
  - Dependencies: `"@logseq/libs": "^0.0.17"`
  - DevDependencies: `typescript`, `vite`, `vitest`, `jsdom`, `@types/node`, `eslint`, `typescript-eslint`
  - Scripts: `dev`, `build`, `typecheck` (`tsc --noEmit`), `lint` (`eslint src`), `test` (`vitest run`), `check` (typecheck, lint, test, build)
- `vite.config.ts`: `base: './'`, `outDir: 'dist'` (emptied on build, assets under `dist/assets/`), Vitest configured with `environment: 'jsdom'`.
- `tsconfig.json`: `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `target: "ES2020"`, `moduleResolution: "bundler"`, `noEmit: true`.
- `.gitignore`: ignore `node_modules/`, `dist/`, `.DS_Store` (plus logs, coverage, and temp files).
- No UI framework: all UI is vanilla TypeScript DOM code.
- `AGENTS.md`: concise sub-project guide per root `AGENTS.md` Section 3 (purpose, stack, commands, architecture, Logseq OG gotchas).
- `README.md`: setup, build/load-unpacked instructions, feature guide, and manual smoke-test checklist.

### 7.2 Module Layout
Keep pure domain logic decoupled from Logseq API calls and host DOM rendering so all core logic has fast, deterministic Vitest coverage:

```text
logseq-advanced-task-manager/
├── AGENTS.md
├── README.md
├── REQUIREMENTS.md
├── eslint.config.mjs
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── main.ts                          # Plugin entry: settings schema, styles, commands, hooks (route/DB/graph/settings), beforeunload cleanup
    ├── styles.ts                        # Scoped theme-aware .latm-* CSS injected via logseq.provideStyle
    ├── buildInfo.ts                     # QA build stamp (branch/commit) and the Tasks Hub QA badge
    ├── hubPage.ts                       # Hub page name, namespace page panes, reserved page names
    ├── reportFailure.ts                 # Shared handler that logs a rejection and shows an error toast
    ├── routeHash.ts                     # Page name from the host URL hash; pre-hide route classes
    ├── model/                           # 100% pure logic (zero @logseq/libs or DOM imports)
    │   ├── breadcrumb.ts                # Task ancestor chain and the plan that fits it on one line (RED-10)
    │   ├── calendarLayout.ts            # Calendar positions: week rows with overflow, overlapping blocks of a day
    │   ├── calendarRange.ts             # Calendar ranges: navigation, titles, time labels, first scroll position
    │   ├── commentJson.ts               # HTML-comment-safe JSON serialization
    │   ├── commentMarkdown.ts           # Comment body Markdown -> syntax tree (links, formatting, URL allowlist)
    │   ├── comments.ts                  # Comment blocks: parse, serialize, containers, summaries
    │   ├── contentSignature.ts          # Meaningful-content signature, so blank edits never stamp edited::
    │   ├── convertEntity.ts             # Status & property mapping of Task/Project conversions
    │   ├── customProperties.ts          # Custom property definitions: validation, value read/serialize, filter tokens, sort keys
    │   ├── dates.ts                     # preferredDateFormat formatting, timestamps, natural-language & Org date parsing, overdue checks
    │   ├── descriptionOutline.ts        # Bullet outline edits of the Create Task description, conversion to blocks
    │   ├── fractionalIndex.ts           # Base-62 fractional-index keys for manual order (generateKeyBetween, sanitize)
    │   ├── entityListView.ts            # Filters & display options of a Project / Task page's task list: defaults, sanitizing
    │   ├── graphState.ts                # <!-- latm-state: ... --> serialize/parse/merge/migrate helpers, view-sort keys
    │   ├── hierarchy.ts                 # Cycle-safe subtask trees, filtered trees with context rows, descendants, progress rollups
    │   ├── hubViewState.ts              # <!-- latm-hub-view: ... --> serialize/parse helpers
    │   ├── intervalPacking.ts           # First free track for overlapping intervals (Calendar & Timeline)
    │   ├── latmBlock1.ts                # Block 1 <!-- latm: ... --> comment: order, history, section toggles
    │   ├── legacy.ts                    # Promotion parsing (markers, priority cookies, SCHEDULED/DEADLINE), linked-TODO parsing
    │   ├── linkedReferences.ts          # Child Tasks left out of Linked References, count and filter rules
    │   ├── linkValue.ts                 # URL property parse/format and safe-URL check
    │   ├── logseqPageNames.ts           # Logseq's own reserved page names
    │   ├── naming.ts                    # Parse/format Tasks/(T-N) & Projects/(P-N), sanitizeTitle, nextId, wiki-link helpers
    │   ├── notifications.ts             # Toast groups (errors+warnings / info), notification setting toggles, createNotifier filter
    │   ├── optionEdits.ts               # Label / option rename & delete rules across views and values
    │   ├── pageIndex.ts                 # [[Page]] trigger detection, title link segments, page candidate ranking
    │   ├── properties.ts                # Parse/serialize/patch Block 1 properties non-destructively, rename link rewriting
    │   ├── query.ts                     # Filter/search/sort/group engine, hierarchy-preserving status-tab filtering, custom-order move planner
    │   ├── reconcile.ts                 # Duplicate ticket-ID detection, canonical entity choice, edited-link collision classification
    │   ├── schedulePlan.ts              # New dates of a moved or resized Calendar / Timeline item
    │   ├── scheduleSpan.ts              # Task / Project dates -> timed block, all-day span, milestone or unscheduled
    │   ├── statusHistory.ts             # Status transition entries: sanitize/merge/append/cap helpers
    │   ├── shortcut.ts                  # Configurable shortcuts: parse, validate, match key presses, display
    │   ├── taskLinks.ts                 # Plans linking / unlinking tasks to a Project or parent Task, with their undo
    │   ├── timelineLayout.ts            # Timeline positions: date <-> offset, header ticks, sub-rows of a lane
    │   ├── timelineRange.ts             # Days on the Timeline's canvas while the user scrolls
    │   ├── types.ts                     # Task, Project, StatusDefinition, status groups, filters, saved views, GraphState, PluginSettings
    │   ├── views.ts                     # Saved view snapshot/apply/dirty-check/sanitization helpers
    │   └── workflows.ts                 # Default statuses, fixed status groups, icon catalog, categories, marker <-> category, status migrations
    ├── data/                            # Logseq OG SDK integration & reactive in-memory store
    │   ├── blockMove.ts                 # UUID-preserving block moves between pages
    │   ├── commentsCollapse.ts          # Which pages have their Comments section collapsed (localStorage)
    │   ├── localEntityFlag.ts           # Per-page yes/no view state in localStorage (used by commentsCollapse, tasksUnfurl)
    │   ├── tasksUnfurl.ts               # Which pages have their Tasks/Subtasks list unfurled (localStorage)
    │   ├── dbChangeProcessor.ts         # DB.onChanged batching: refresh, edited:: stamps, TODO sync, reconciliation
    │   ├── editingState.ts              # Detects whether the user is typing in a block
    │   ├── entityListViews.ts           # Per-computer filters & display options of Project / Task page task lists
    │   ├── externalSync.ts              # ExternalSyncController: finds pages changed outside Logseq by their new uuid
    │   ├── graphChanged.ts              # GraphChangedError for writes interrupted by a graph switch
    │   ├── graphState.ts                # Read/write latm-state & latm-hub-view on [[Tasks]] with queued writes & self-write suppression
    │   ├── hydration.ts                 # GraphHydrationController: startup/graph-change hydration with retry & settle schedules
    │   ├── mutations.ts                 # Create/update/bulk/rename (+ ref repair)/delete, project cascade, timestamps, label colors
    │   ├── linkQuery.ts                 # Datalog clause for the pages Logseq indexes a link under
    │   ├── pageEmptiness.ts             # Fail-safe "page is empty" check required before deletes
    │   ├── pageIndex.ts                 # PageIndex: cached page search backing [[Page]] autocomplete
    │   ├── promote.ts                   # Promote block (+ recursive child block move) to Task page
    │   ├── reconcile.ts                 # TicketReconciler: edited-link / duplicate ticket-ID handling and conflict actions
    │   ├── store.ts                     # O(1) cache of Tasks & Projects (by page name & ticket ID), settings merge, graph state
    │   ├── todoSync.ts                  # Logseq TODO discovery + TTL-suppressed 2-way sync for linked TODO blocks
    │   └── uuid.ts                      # Block uuid normalization, page tree ids
    ├── host/                            # Host DOM observers & safe mounting
    │   ├── cloneIndicators.ts           # `T-N cloned as` before clones in their source's Linked References
    │   ├── commentsBlock.ts             # Hides the native ## Comments block and keeps editing out of it
    │   ├── descriptionPlaceholder.ts    # "Add description..." on Task/Project pages with an empty body (U-94)
    │   ├── hubScrollHistory.ts          # Main Hub scroll position per history entry (Back / Forward)
    │   ├── inlinePills.ts               # Enhances rendered a.page-ref links into interactive Task/Project pills
    │   ├── linkedReferences.ts          # Hides child Tasks in Linked References and corrects the count
    │   ├── observer.ts                  # Debounced MutationObserver on the host document body
    │   ├── pageMenuFilter.ts            # Shows only applicable conversion items in Logseq's page menu
    │   ├── pageViews.ts                 # Mounts Tasks Hub, Task Header, Project Header, Comments, Status History, side panel rail; compact sidebar Hub
    │   ├── projectsRedirect.ts          # Replaces the main-view [[Tasks]] / [[Projects]] route with [[Tasks Hub]]
    │   ├── recentPills.ts               # Display-only Task/Project pills in the left sidebar's Recents
    │   ├── referenceComments.ts         # Single-line comments in Linked References (edit/delete, no composer)
    │   ├── referenceProps.ts            # Hides entity pages' Block 1 in Linked/Unlinked References
    │   ├── searchResults.ts             # Task/Project rendering in Logseq search (Cmd+K) and autocomplete
    │   ├── sidebar.ts                   # Injects "Task Manager" item + toggle list into Logseq's left sidebar
    │   ├── staleEntityRedirect.ts       # Resolves pre-rename Task/Project names to the live page
    │   └── topbar.ts                    # Injects the Tasks Hub icon button into Logseq's top navbar
    ├── ui/                              # Vanilla TypeScript DOM components
    │   ├── bulkBar.ts                   # Task and project bulk bars: one line, collapse steps, ... menu
    │   ├── bulkProgress.ts              # Bulk operation progress dialog
    │   ├── bulkSelectAll.ts             # Select all button of the task and project bulk bars
    │   ├── calendarView.ts              # Calendar layout: Day / Week / Month, Unscheduled drawer, day popover
    │   ├── chips.ts                     # Removable chips & type-then-Enter input
    │   ├── commentBody.ts               # Safe DOM rendering of a comment body, live Task/Project pills
    │   ├── commentThread.ts             # Shared comment list + composer: add, inline edit, delete
    │   ├── commentsPopover.ts           # Comments button of rows/cards and its popover
    │   ├── commentsSection.ts           # Collapsible Comments section of Task/Project pages
    │   ├── context.ts                   # UiContext passed to all components
    │   ├── conversion.ts                # Starts conversions and reports their outcome
    │   ├── customPropertiesSettings.ts  # Settings → Custom Properties tab
    │   ├── createTaskDialog.ts          # Create Task dialog: title, draft properties, description
    │   ├── customPropertyFields.ts      # Per-type custom property value editors, Page link list
    │   ├── datePicker.ts                # Calendar + natural-language date popover
    │   ├── dateRange.ts                 # Scheduled → Due / Start → Target control
    │   ├── descriptionEditor.ts         # Bullet outliner of the Create Task dialog
    │   ├── dom.ts                       # Cross-realm element checks
    │   ├── dragReorder.ts               # Shared drag-to-reorder engine
    │   ├── entityContextMenu.ts         # Per-entity ... / drag handle / Calendar right-click menu
    │   ├── entityHeaderShell.ts         # Shared Task/Project header card, identity row, title editor, built-in pills
    │   ├── entityPill.ts                # Inline pill content & tooltip rows
    │   ├── entityPropertiesTable.ts     # Unified single-column Properties table (+ N empty)
    │   ├── entityPropertyDialogs.ts     # Single-entity property dialogs shared by headers and Hub rows
    │   ├── entityRail.ts                # Side panel's sticky right rail (Properties heading + actions row, Properties, Details)
    │   ├── entityTaskList.ts            # The Tasks/Subtasks list: its page's filters and display options, list options
    │   ├── entityTasksSection.ts        # Tasks/Subtasks toggle bar, progress, Search/Filter/Display toolbar, scroll box, Show all / Show less
    │   ├── entityTooltip.ts             # Hover card of inline pills and Calendar / Timeline items
    │   ├── externalLink.ts              # External URL <a> shared by comments and the Properties table
    │   ├── fitDom.ts                    # DOM helpers shared by the responsive fits
    │   ├── foldableSection.ts           # Fold header shared by Comments and Status Change History
    │   ├── groupHeader.ts               # Parts of group headers, shared by lists and Timeline swimlanes
    │   ├── groupScrollSync.ts           # Keeps grouped tables at one horizontal scroll position
    │   ├── groupedList.ts               # Grouped List / Table rows, quick-add, multi-select & bulk bar
    │   ├── headerLabelsFit.ts           # Header pills row fit and Labels pill
    │   ├── headerPropertiesRegion.ts    # Header pills / table toggle / ▸ Properties region, side panel button
    │   ├── hubBulkBar.ts                # Places the Hub's bulk bar over the views row
    │   ├── commentEditEscape.ts         # Escape for a comment edit whose text field is not focused
    │   ├── hubSearchEscape.ts           # Escape that clears the Hub topbar / Tasks card search
    │   ├── hubSearchShortcut.ts         # Cmd+F / Ctrl+F in the Hub opens the topbar search
    │   ├── iconPicker.ts                # Status icon & color picker (Settings)
    │   ├── icons.ts                     # Status & UI SVG icons
    │   ├── inlineTitleCell.ts           # Inline title rename + Open button + Cmd/Shift+Click open in list rows
    │   ├── inputDiscard.ts              # Drops the focused field's unsaved input on Cmd+K, keeps it on the New Task shortcut
    │   ├── labelColorPalette.ts         # Label / option color editor
    │   ├── labelFit.ts                  # Shared rule for which pills fit a width (+N)
    │   ├── linkContextMenu.ts           # Right-click "Copy link" menu of every external URL <a>
    │   ├── listNavigation.ts            # Keyboard navigation for list pickers
    │   ├── logseqSearchShortcut.ts      # Cmd+K / Ctrl+K in plugin UI closes it and opens Logseq search
    │   ├── metaPill.ts                  # Header property pill
    │   ├── modalPlacement.ts            # Create dialog beside the Calendar / Timeline slot it was opened from
    │   ├── modalPickerFields.ts         # Property fields of the New Project modal
    │   ├── modals.ts                    # Dialog shell; Create Project, Promote, Delete, Ticket Conflict, Remove Sorting, Delete Status dialogs
    │   ├── newTaskDefaults.ts           # What a view pre-fills in the create dialogs (its button, empty slots and the shortcut)
    │   ├── newTaskShortcut.ts           # The New Task shortcut, anywhere in Logseq
    │   ├── optionEditActions.ts         # Graph-wide label / option rename & delete
    │   ├── optionEditMenu.ts            # Option edit (pencil) menu
    │   ├── pageAutocomplete.ts          # [[Page]] autocomplete for title inputs
    │   ├── pageInfoPopover.ts           # (i) Page Info popover and shared Details rows
    │   ├── parentTaskPicker.ts          # Single-select picker of a task's parent
    │   ├── pickerClearConfirm.ts        # Confirmation of the option picker's Clear
    │   ├── pickers.ts                   # Project, Priority, and Labels pickers
    │   ├── pickerToggle.ts              # Second click on a property trigger dismisses its picker
    │   ├── popoverFollow.ts             # Keeps open popovers at their trigger while the window is resized
    │   ├── popoverManager.ts            # Registry of open popovers
    │   ├── popoverMenu.ts               # Action menu popover shared by the entity menu and the bulk bars
    │   ├── popoverPosition.ts           # Anchored popover positioning
    │   ├── projectHeader.ts             # Project Page Header + progress bar + embedded tasks
    │   ├── projectReorder.ts            # Projects pane drag adapter
    │   ├── projectSelection.ts          # Projects pane multi-select + bulk bar
    │   ├── propertyActions.ts           # Filter / open buttons of property dialogs
    │   ├── propsRowFit.ts               # Single-line fit of Properties table pill rows (RED-8)
    │   ├── renamePopover.ts             # Rename popover (inline pills)
    │   ├── richTitle.ts                 # Titles with clickable [[Page]] links
    │   ├── rowLayout.ts                 # Scroll anchoring across list re-renders
    │   ├── rowProps.ts                  # Property slots of List rows (RED-14)
    │   ├── rowPropsFit.ts               # Responsive fit of List row properties (RED-14)
    │   ├── rowSlots.ts                  # Slots shared by Tasks and Projects List rows
    │   ├── savedViewsBar.ts             # Saved view tabs, context menus & overflow picker
    │   ├── savedViewsReorder.ts         # Drag reordering of saved view tabs & picker rows
    │   ├── scheduleDrag.ts              # Moving, resizing & creating with the pointer on Calendar and Timeline
    │   ├── scheduleFrame.ts             # Toolbar, Unscheduled drawer, clock & cleanup of Calendar and Timeline
    │   ├── scheduleItem.ts              # Items of Calendar and Timeline: drawing, hover card, clicks
    │   ├── scrollShadows.ts             # More-above / more-below edge shadows
    │   ├── selectionController.ts       # Shared multi-select engine
    │   ├── settingsDrawer.ts            # Workflow & Status Settings drawer (graph state + local preferences)
    │   ├── sortUi.ts                    # Shared sort options & reorder handling
    │   ├── statusHistory.ts             # Collapsible Status Change History section
    │   ├── statusPopover.ts             # Anchored status picker popover (keyboard + mouse)
    │   ├── table.ts                     # Shared Tasks/Projects table: column layouts, scroll region, header row, cells
    │   ├── taskBreadcrumb.ts            # Task header ancestor breadcrumb (RED-10)
    │   ├── taskDragAdapter.ts           # Tasks list drag adapter
    │   ├── taskDraftProperties.ts       # Properties table of the Create Task dialog's unsaved draft
    │   ├── taskHeader.ts                # Task Page Header + editable title + subtasks section
    │   ├── taskLinkPicker.ts            # Link / unlink existing tasks of a Project, or subtasks of a Task
    │   ├── taskViewControls.ts          # Filter / Display popovers shared by the Hub and page task lists, Hub filter chips
    │   ├── tasksHub.ts                  # [[Tasks Hub]]: top bar, Tasks / Projects / Logseq TODOs panes, filters, display
    │   ├── textSelectionGuard.ts        # No accidental text selection in the Hub and on Task/Project pages
    │   ├── textUndo.ts                  # Word-grouped undo history for text inputs
    │   ├── ticketColumn.ts              # Aligned ticket-ID column
    │   ├── timelineMetrics.ts           # Timeline sizes shared by its layout and styles.ts
    │   ├── timelineView.ts              # Timeline layout: swimlanes / roadmap, Day / Week / Month zoom
    │   └── titleEditGuard.ts            # Holds re-renders during an inline title edit
    └── __tests__/                       # Vitest unit & jsdom tests, one or more <topic>.test.ts per module or feature
        ├── helpers/                     # Shared harness: in-memory Logseq fake, record/store/context factories
        └── perf/                        # Headless reorder benchmark (npm run perf; skipped by npm test)
```

### 7.3 Performance & Reactivity Requirements
- **O(1) Inline Pill Lookups:** Maintain an in-memory `TaskManagerStore` indexed by lowercase page name (`tasks/(t-42) call dad`) and ticket ID (`T-42`), with a monotonic `version` that views compare to skip unchanged re-renders. Hydrate via `logseq.Editor.getAllPages()` + a batch Datalog query for Block 1 (`:block/pre-block?`) properties, together with the `[[Tasks]]` graph state. `GraphHydrationController` retries and re-settles while Logseq is still indexing (startup, graph change, graph indexed). Never perform per-link async `logseq.Editor` calls during DOM observation.
- **Incremental Updates:** Subscribe to `logseq.DB.onChanged` (debounced ~180ms) to refresh only changed Task/Project pages (skipping notifications when nothing changed), reload graph state when `[[Tasks]]` changes, run linked-`TODO` sync and ticket reconciliation on changed blocks, plus optimistic local store updates on every plugin-initiated mutation so UI feels instantaneous.
- **External File Changes (T-21294):** `logseq.DB.onChanged` does not report files changed by another app, so look for them with one query of page names and uuids (a re-parsed page has a new uuid): on route changes and window focus (at most once per second), and about every 2.5 s while the Tasks Hub or a Task/Project view is open and Logseq is visible. Read only the pages that differ, re-read a Task/Project page when its view opens, never stamp `edited::` / `status-changed::` for these changes, and don't re-render when nothing shown changed.
- **Right Sidebar Awareness:** Inline pills MUST work in both the main viewport and the Right Sidebar (`#main-content-container` + `#right-sidebar`).
- **Zero DOM churn:** Host scans diff a render key per pill / mounted view and never rebuild unchanged DOM (rebuilding breaks `:hover`, drops clicks, and steals focus).

---

## 8. Key Edge Cases to Handle Explicitly

1. **Renaming a Project or Parent Task:** After `renamePage`, deterministically rewrite `[[...]]` links inside `project::` / `parent-task::` properties on affected Task pages, whether or not Logseq OG already updated them.
2. **Duplicate Rename / Concurrent Edits:** If a user edits a Task title to something identical after sanitization, skip `renamePage` as a no-op.
3. **Manually Created Empty Entity Pages:** A page named `Tasks/(T-50) Draft` with zero blocks (when opened) or a non-property Block 1 must render gracefully with the default status (`Backlog` with default settings), and setting any field must cleanly create/update Block 1 properties without losing user text. Until it has a file, a block or a property, such a page is only a name in Logseq's database, which is also what a renamed or deleted entity can leave behind: the Tasks Hub does not list it, and it never counts as a duplicate ticket ID.
4. **Unknown / Deleted Custom Statuses:** If a user removes a status from settings while existing tasks still have `status:: OldStatus`, display `OldStatus` with a neutral fallback badge and allow switching it to any valid configured status without crashing.
5. **2-Way Sync Loop Prevention:** Changing status on `Tasks/(T-42) Call dad` updates `TODO [[Tasks/(T-42) Call dad]]` → triggers `DB.onChanged` → must be ignored by the suppression guard so it doesn't bounce back.
6. **Subtask Cycles:** Reject or prevent setting `parent-task::` to self or any descendant; handle corrupted hand-edited cycles safely without infinite recursion when building the tree.
7. **Theme Switching:** Changing Logseq light/dark theme dynamically updates all pills, headers, popovers, and the Tasks Hub automatically via CSS variables.
8. **Unload / Hot Reload:** Reloading the unpacked plugin in Logseq Developer Mode leaves zero orphaned DOM containers, duplicate sidebar items, or stale event listeners.
9. **Edited Ticket Links:** Editing the title inside an existing `[[Tasks/(T-N) …]]` link must not silently create a second `T-N`; it is reconciled as described in Section 3.4.
10. **Duplicate Graph-State Comments:** If sync conflicts leave more than one `latm-state` comment on `[[Tasks]]`, merge them and rewrite a single comment.
11. **Graph Switching:** Switching graphs resets the store, graph state, status history, Hub view state, and raw-property overrides, then re-hydrates the new graph.
12. **Pages Changed Outside Logseq:** A Task/Project page whose uuid Logseq replaced (its file, or a file linking to it, was re-parsed) stays fully editable: writes find it again by name. A deleted page is never written to or created again, also when Logseq left an empty page at its name for a remaining link; it leaves the Tasks Hub instead of showing as an empty Task or Project. A page whose file is briefly missing (editors that replace files) is not dropped.

---

## 9. Suggested Implementation Milestones

> Historical build order for v1; kept for context. Later work (graph-scoped state, status groups, saved views, Table/Card Grid layouts, Logseq TODOs pane, status history, search integration, ticket reconciliation) built on these milestones.

1. **Milestone 1 — Project Scaffold & Pure Domain Core:** Set up `logseq-advanced-task-manager/` (`package.json`, Vite, TS, Vitest, `AGENTS.md`) and build + thoroughly unit-test all `src/model/*` modules (naming, sanitization, property patching, workflows, dates, subtask hierarchy/cycles, filtering/grouping, Logseq `TODO` marker stripping).
2. **Milestone 2 — Logseq Data Layer:** Implement `src/data/store.ts`, `mutations.ts` (CRUD, safe rename + property-ref repair, safe delete with detachment), `promote.ts` (recursive child-block move), and `todoSync.ts` (Logseq `TODO` discovery + loop-guarded 2-way marker sync).
3. **Milestone 3 — Inline Pills & Status Popover:** Implement `src/host/inlinePills.ts`, `src/ui/statusPopover.ts`, and theme-aware `src/styles.ts` so `[[Tasks/(T-N) ...]]` and `[[Projects/(P-N) ...]]` render as clickable `<status indicator> [T-N] Title` pills graph-wide (main view + right sidebar), plus jsdom tests.
4. **Milestone 4 — Custom Task & Project Page Views:** Implement `src/host/pageViews.ts`, `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`, and reusable pickers (`datePicker.ts`, `pickers.ts`) with clean editable title rows, metadata bars, subtasks section, and raw-properties toggle.
5. **Milestone 5 — `[[Tasks]]` Hub, Grouped List, Capture & Drawers:** Implement `src/ui/groupedList.ts` (with drag-and-drop and inline quick-add), `src/ui/tasksHub.ts` (including the `Logseq TODOs` pane), `src/host/sidebar.ts`, `src/ui/modals.ts` (New Task, New Project, Right-click Promote to Task dialog), `settingsDrawer.ts`, and slash/command-palette commands.
6. **Milestone 6 — Verification & Documentation:** Run `npm run typecheck`, `npm test`, and `npm run build`; write `README.md` with install steps and a manual Logseq OG smoke-test checklist covering every user workflow.

---

## 10. Verification & Acceptance Criteria

### Automated Checks (Must All Pass)
```bash
cd logseq-advanced-task-manager   # from the repository root
npm run check   # typecheck, lint, test, build
```
- Pure domain tests cover: page-name parsing/formatting, sanitization edge cases, sequential ID allocation, non-destructive Block 1 property patching, date parsing & overdue checks, subtask rollups & cycle prevention, filter/group/sort permutations, saved views, graph-state and status-history serialization, status migrations, ticket reconciliation, Logseq `TODO` marker/priority/date stripping, and timestamps.
- `jsdom` tests cover inline pill rendering + status popover interactions and host-DOM stability, page views, the Tasks Hub, modals, page autocomplete, search results, the `[[Projects]]` redirect, and hydration.
- `tsc` passes with `noUnusedLocals` / `noUnusedParameters`.
- ESLint passes (type-aware promise rules and core bug guards).
- Production build emits `dist/index.html` + `dist/assets/` cleanly with zero warnings/errors.

### Manual Logseq OG Smoke-Test Checklist
- [ ] Load unpacked plugin in Logseq OG (`Settings → Advanced → Developer mode` → `Plugins → Load unpacked plugin`).
- [ ] Click **"Task Manager"** in left sidebar → `[[Tasks Hub]]` renders cleanly in both light and dark themes.
- [ ] Click the toggle at the right of **"Task Manager"** → Inbox, Tasks and Projects are listed; Tasks and Projects open their Hub pane; Inbox does nothing.
- [ ] Collapse the left sidebar and click the Tasks Hub icon in the top navbar → the Hub opens in the main view; `Shift+Click` opens it in the right sidebar. Only one icon shows after changing routes, and none after disabling the plugin.
- [ ] Click a `[[Projects]]` link (and reload the plugin while on `[[Projects]]`) → lands on the `[[Tasks]]` Hub; Back does not bounce through `[[Projects]]`, and `Projects/(P-1) ...` pages still open normally.
- [ ] Create two identically named tasks (e.g. `"Write tests"`) in two different projects → receive distinct IDs (`T-1`, `T-2`), zero collision, both searchable via native `[[Write tests`.
- [ ] Create a Project with 0 tasks and a standalone Task with no Project → both appear properly in `[[Tasks]]` grouped by Project.
- [ ] Open a Task page (`[[Tasks/(T-1) ...]]`) → custom header hides raw title bar, separates `[T-1]` from editable `"Write tests"` title; editing the title renames the page and updates links across the graph.
- [ ] Open a Project page (`[[Projects/(P-1) ...]]`) → custom header, progress bar, and embedded project task list render above freeform project notes.
- [ ] On a Project page, click the chevron next to **Add Task** → pick an existing task → it moves into **Selected**, joins the task list and the progress bar updates; its `×` takes it out again and `Cmd+Z` brings it back.
- [ ] On a Task page, click the chevron next to **Add Subtask** → pick an existing task with subtasks from another project → its whole subtree moves under the current task, takes its project, and the progress bar updates.
- [ ] Link `[[Tasks/(T-1) ...]]` and `[[Projects/(P-1) ...]]` inside a Daily Journal → render as shaded pills `<status indicator> [T-1] ...` and `<status indicator> [P-1] ...`; clicking `<status indicator>` opens status picker and updates status live across all visible instances; `Shift+Click` opens in right sidebar.
- [ ] Right-click a native `TODO` block with nested child bullets → `"Promote to Task"` dialog opens pre-filled → confirming creates the Task page, moves child bullets into the Task page, and replaces the journal line with the interactive Task pill.
- [ ] Write `TODO [[Tasks/(T-1) ...]]` → toggling the `TODO` checkbox updates the Task page's status, and changing the Task page's status updates the `TODO` marker without looping.
- [ ] Add a custom status (e.g. `Blocked`) in Settings → immediately available in all status pickers and grouping; renaming it updates matching `status::` values and saved views; deleting it in use prompts for a replacement status.
- [ ] On the `Active` tab, a `Complete` parent with an `In Progress` subtask shows de-emphasized with the subtask nested beneath it; its `Complete` sub-tasks appear only after enabling `Display → Show Closed sub-tasks`, which survives a reload and is saved into custom views.
- [ ] Drag a Task between Project/Status/Priority groups in `[[Tasks]]` → updates properties cleanly (cascading `project::` to subtasks).
- [ ] Delete a Project that has tasks → confirmation dialog detaches tasks to Unassigned without deleting them.
- [ ] On the Projects pane (List, Table and Card Grid), check two projects (`Shift+Click` for a range) → the bulk bar appears; changing `Status`/`Priority`/`Labels` from it updates every selected project, and `Esc` or clicking empty space clears the selection.
- [ ] Open the **Logseq TODOs** pane → unpromoted open `TODO`/`DOING`/`LATER`/`NOW`/`WAITING` blocks are listed with marker tabs; **Promote...** converts one and the badge count drops.
- [ ] Change a Task's status from its header, a Hub row, a linked `TODO`, and by hand-editing `status::` → each appears in the page's **Status Change History** (collapsed by default, above Linked References) and updates `status-changed::`; renaming a status in Settings does not add an entry.
- [ ] Edit Settings, saved views, or Hub layout on one machine, sync the graph → the same `latm-state` appears on another machine; machine-local preferences do not.
- [ ] Reload plugin → zero duplicate DOM mounts or console errors.

---

## 11. Known Discrepancies (Code vs. Spec)

Cases where the current code does not meet this spec and looks like a bug rather than an intentional change. Fix the code (not this document) unless the requirement is deliberately dropped.

1. **`defaultHubGroupBy` is ignored on Hub open (Section 4.2).** `PageViewsManager.createInitialHubState()` in `src/host/pageViews.ts` overrides the grouping from `createDefaultFilterState()` with `groupBy: 'status'`, so the setting (default `'project'`, labelled "Default grouping mode when opening the [[Tasks]] Hub") has no visible effect; it is only used as a fallback when sanitizing persisted views.
2. **`/New Task` and `/New Project` append instead of inserting at the cursor (Section 6.5).** `insertLinkIntoBlock()` in `src/main.ts` sets the block to `<existing content> <link>`, so a slash command typed mid-sentence puts the link at the end of the block.
