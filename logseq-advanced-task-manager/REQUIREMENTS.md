# `logseq-advanced-task-manager` — Detailed Requirements & Technical Specification

> **Document Purpose:** Self-contained product and technical specification for handoff to an implementing agent. All core architectural, UX, and data-model decisions have been finalized with the user.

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
- A dedicated **`[[Tasks]]` Hub page** (plus left-sidebar shortcut) provides a rich **Grouped List** workspace organizing all Tasks and Projects (including standalone tasks without a project and empty projects without tasks), alongside a clean bridge for promoting native Logseq `TODO` blocks.

### Target Platform & Monorepo Context
- **Repository:** `/Users/robbieperlstein/git/logseq-tools` (multi-project monorepo — follow `/Users/robbieperlstein/git/logseq-tools/AGENTS.md`).
- **Sub-project directory:** `/Users/robbieperlstein/git/logseq-tools/logseq-advanced-task-manager`
- **Target runtime:** **Logseq OG** (`@logseq/libs` `^0.0.17`, Markdown file graphs). Do **not** use Logseq DB-only APIs such as `logseq.Experiments.registerBlockRenderer`.
- **Reference sibling plugin:** Inspect `logseq-notion-table/` in this monorepo for proven Logseq OG build setup (`Vite 6`, `TypeScript 5.7`, `Vitest` + `jsdom`), host DOM enhancement conventions, and date formatting patterns.

### Explicit Non-Goals for v1
- Kanban Board view, Compact Table view, and Custom Saved Views tabs (v1 focuses on an exceptional **Grouped List** view).
- Per-project custom status workflow overrides (statuses are globally customizable, separated into Task statuses vs. Project statuses).
- Dependencies/blockers (`blocked-by::`), recurring tasks, waiting-on/assignee fields, and Project Areas/sub-projects.
- Syncing plugin workflow settings inside graph Markdown files (workflow settings live in `logseq.settings`).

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
  - Strip or replace filesystem- and wiki-link-unsafe characters: `/`, `\`, `:`, `?`, `*`, `"`, `<`, `>`, `|`, `[`, `]`, `#`, newlines/tabs.
  - Collapse consecutive whitespace to a single space and trim leading/trailing spaces and trailing dots.
  - Reject empty titles on creation/rename (show inline validation feedback).
  - If sanitization altered characters the user typed, show a non-blocking toast/hint noting the adjusted title.
- **Renaming a Task or Project:**
  - Triggered from the editable Title row in the custom Task/Project page header or inline in the `[[Tasks]]` Hub.
  - Format the new page name while preserving the existing ticket ID: e.g. `Tasks/(T-42) Call dad` → `Tasks/(T-42) Call mom`.
  - Call `logseq.Editor.renamePage(oldOriginalName, newOriginalName)`.
  - **Reference integrity check:** Verify whether Logseq OG automatically rewrites `[[...]]` links inside page properties (`project::` on child tasks when a Project is renamed, `parent-task::` on subtasks when a parent Task is renamed). If Logseq OG does **not** rewrite property values automatically on `renamePage`, the plugin MUST update matching `project::` / `parent-task::` properties across affected Task pages immediately after renaming.

---

## 3. Data Schema (Native Logseq Page Properties)

All structured workflow metadata is stored as standard Logseq page properties on **Block 1** of the Task or Project page, making everything natively queryable via Logseq Datalog and clean in plain Markdown.

### 3.1 Task Page Properties (`Tasks/(T-N) <Title>`)
```markdown
status:: Waiting
project:: [[Projects/(P-5) Q4 Launch]]
priority:: High
scheduled:: [[Nov 28th, 2026]]
due:: [[Dec 1st, 2026]]
parent-task:: [[Tasks/(T-12) Prepare release]]
labels:: backend, release
```

| Property | Type | Required | Notes |
| :--- | :--- | :--- | :--- |
| `status` | `string` | Optional (defaults to first `unstarted` Task status, e.g. `Todo`) | Must match a configured Task status name (unknown values still display gracefully with a neutral badge). |
| `project` | `[[Projects/(P-N) ...]]` | Optional | Omitted for standalone/unassigned tasks. Single project per task. |
| `priority` | `'Urgent' \| 'High' \| 'Medium' \| 'Low'` | Optional | Omitted when priority is None. |
| `scheduled` | `[[<Journal Date>]]` | Optional | Formatted using the graph's `preferredDateFormat` (via `logseq.App.getUserConfigs()`), so tasks surface in daily journal Linked References. |
| `due` | `[[<Journal Date>]]` | Optional | Formatted using the graph's `preferredDateFormat`. Highlighted as overdue when date < today and task status category is not `completed` or `canceled`. |
| `parent-task` | `[[Tasks/(T-N) ...]]` | Optional | Links a subtask to its parent Task page. |
| `labels` | Comma-separated strings | Optional | e.g. `backend, urgent`. Rendered as colored multi-select pills. |

### 3.2 Project Page Properties (`Projects/(P-N) <Title>`)
```markdown
status:: Active
priority:: High
start-date:: [[Nov 26th, 2026]]
target-date:: [[Dec 15th, 2026]]
labels:: engineering, q4
```

| Property | Type | Required | Notes |
| :--- | :--- | :--- | :--- |
| `status` | `string` | Optional (defaults to first `active` or `planned` Project status, e.g. `Active`) | Must match a configured Project status name. |
| `priority` | `'Urgent' \| 'High' \| 'Medium' \| 'Low'` | Optional | Omitted when priority is None. |
| `start-date` | `[[<Journal Date>]]` | Optional | Formatted using `preferredDateFormat`. |
| `target-date` | `[[<Journal Date>]]` | Optional | Formatted using `preferredDateFormat`. |
| `labels` | Comma-separated strings | Optional | Rendered as colored multi-select pills. |

### 3.3 Property Mutation Rules
- **Non-destructive updates:** Updating or removing any managed property MUST preserve all other user-authored properties in Block 1 and MUST never overwrite or reorder Block 2+ content.
- **Missing Block 1 handling:** If a manually created Task/Project page has no blocks or its first block is regular text (not a page-properties block), insert a proper page-properties block at the top of the page (or use `logseq.Editor.upsertBlockProperty` / clean Block 1 serialization, verified against Logseq OG's Markdown persistence behavior).
- **Removing empty properties:** Setting a field to `None` / clearing it removes that property line cleanly rather than leaving `due:: ` blank.

### 3.4 Relationship & Integrity Rules
- **Standalone Tasks & Empty Projects:**
  - Tasks with no `project::` are valid and appear in the **Unassigned** group.
  - Projects with 0 tasks are valid and appear as collapsible project headers in the `[[Tasks]]` Hub when grouped by Project.
- **Subtasks (`parent-task::`):**
  - Prevent cycles: a task cannot be set as its own parent or as a child of any of its descendants.
  - Project inheritance: when a parent task's `project::` is changed (or cleared), cascade the same `project::` update to all descendant subtasks so a subtask tree stays in the same project.
  - Creating a subtask from a parent task automatically sets `parent-task:: [[<Parent>]]` and inherits the parent's `project::`.
  - Progress rollups: parent tasks display a subtask progress counter (e.g. `2/4`), computed from direct + nested subtasks whose status category is `completed`. Completing all subtasks **does not** auto-complete the parent task.
- **Deleting Entities:**
  - **Delete Project:** Show a confirmation dialog reporting how many tasks are currently linked to the project. On confirm, clear `project::` on all linked tasks (moving them to Unassigned) and delete the Project page via `logseq.Editor.deletePage`.
  - **Delete Task:** Show a confirmation dialog. If the task has subtasks, re-parent direct subtasks to the deleted task's own `parent-task` (or clear `parent-task::` if top-level) before deleting the Task page.

---

## 4. Customizable Workflows & Plugin Settings (`logseq.settings`)

All workflow configuration is stored in **`logseq.settings`** (via `logseq.useSettingsSchema` and editable both in Logseq's Plugin Settings and via an in-app Settings drawer inside `[[Tasks]]`).

### 4.1 Separate Status Lists with Semantic Categories
Every status definition has:
```ts
interface StatusDefinition {
  name: string        // Display & property value, e.g. "Waiting"
  category: TaskStatusCategory | ProjectStatusCategory
  color: string       // Hex color or named palette token
}

type TaskStatusCategory =
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'blocked'
  | 'completed'
  | 'canceled'

type ProjectStatusCategory =
  | 'planned'
  | 'active'
  | 'paused'
  | 'completed'
  | 'canceled'
```

#### Default Task Statuses
1. `Backlog` (`backlog`, muted slate)
2. `Todo` (`unstarted`, neutral grey)
3. `In Progress` (`started`, blue)
4. `Waiting` (`blocked`, amber/orange)
5. `Done` (`completed`, green)
6. `Canceled` (`canceled`, muted grey/red)

#### Default Project Statuses
1. `Planned` (`planned`, slate)
2. `Active` (`active`, blue)
3. `On Hold` (`paused`, amber)
4. `Completed` (`completed`, green)
5. `Canceled` (`canceled`, muted grey)

#### How Semantic Categories Are Used
- **Project progress bars:** `completed` tasks ÷ non-`canceled` tasks (or `completed` ÷ total tasks — clearly exclude `canceled` from denominator, showing e.g. `4/7` where 7 are active+done).
- **"Show Completed" filter:** Hides tasks in `completed` and `canceled` categories when off.
- **Overdue calculation:** A task is overdue if `due < today` and its category is neither `completed` nor `canceled`.
- **Inline visual styling:** Completed/canceled tasks render with a subtle strikethrough on the title; each category gets a clear semantic icon shape (e.g., dotted circle for `backlog`, open circle for `unstarted`, half/progress circle for `started`, pause/clock indicator for `blocked`, checkmark circle for `completed`, slash/x circle for `canceled`).
- **Linked `TODO` 2-way marker sync:** Maps categories deterministically to Logseq markers (see Section 5.3).

### 4.2 Settings Schema
Expose in `logseq.useSettingsSchema` (with clean defaults and JSON/visual editing via the in-app Settings drawer):
- `taskStatuses`: JSON/array of `StatusDefinition` for Tasks.
- `projectStatuses`: JSON/array of `StatusDefinition` for Projects.
- `labelColors`: map of `labelName -> colorToken` (auto-assigns colors for newly typed labels).
- `hideRawPropertiesOnEntityPages`: `boolean` (default `true`) — visually hides Block 1 raw properties on Task/Project pages while keeping a `"Show raw properties"` toggle button in the custom header.
- `defaultHubGroupBy`: `'project' | 'status' | 'priority' | 'none'` (default `'project'`).
- `showCompletedByDefault`: `boolean` (default `false`).
- `enableLinkedTodoSync`: `boolean` (default `true`) — toggles 2-way marker sync on blocks like `TODO [[Tasks/(T-42) ...]]`.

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
  - **Status:** Mapped automatically from the source marker if present (`DOING`/`NOW` → first `started` status; `WAITING` → first `blocked` status; `DONE` → first `completed` status; `CANCELED` → first `canceled` status; `LATER` → first `backlog` or `unstarted` status; default → first `unstarted` status).
  - **Priority:** Mapped from `[#A]` → `High`, `[#B]` → `Medium`, `[#C]` → `Low` if present, else `None`.
  - **Project:** Searchable Project dropdown (optional, default `None`).
  - **Scheduled Date / Due Date:** Optional pickers (pre-populated if source block contains `SCHEDULED: <...>` or `DEADLINE: <...>` lines!).
  - **Labels:** Optional multi-select pill input.
  - **Move child blocks checkbox:** `"Move nested child blocks into the Task page"` — **checked by default**.
- **Execution on Confirm:**
  1. Allocate the next `T-<N>` ID and create page `Tasks/(T-N) <SanitizedTitle>` with Block 1 properties.
  2. If **"Move nested child blocks"** is checked and the source block has children, copy the full nested child tree into the new Task page (below Block 1) and remove those child blocks from the source block.
  3. Update the source block's content to `[[Tasks/(T-N) <SanitizedTitle>]]` (removing the old `TODO` marker, priority cookie, and `SCHEDULED:`/`DEADLINE:` lines that were migrated).
  4. Immediately refresh the in-memory store so the new inline pill renders on the source line without needing a page reload.

### 5.2 `Logseq TODOs` Pane (in `[[Tasks]]` Hub)
An embedded triage list of open native Logseq marker blocks that have not been promoted to Tasks. (Code identifiers for this feature still use the `legacy` name, e.g. `legacy.ts` and the `'legacy'` Hub pane ID.)
- **Entry point:** The third segment of the Hub's top-bar pane switcher (`Tasks` | `Projects` | `Logseq TODOs`), also present in the compact right-sidebar Hub. The segment shows a count badge of all unpromoted open blocks, unaffected by search or marker filter and hidden when the count is zero.
- **Listed blocks:** Blocks across the graph with a leading `TODO`, `DOING`, `LATER`, `NOW`, or `WAITING` marker, **excluding** blocks that already contain a `[[Tasks/(T-N) ...]]` link.
- **Marker tabs:** `All` plus one tab for each marker present (ordered `TODO`, `DOING`, `NOW`, `WAITING`, `LATER`), each with its count. If the selected marker no longer has any blocks, the selection returns to `All`.
- **Search:** A top-bar search icon expands into an input that live-filters (case-insensitive) on marker, block content, and source page name, combined with the selected marker tab. `Escape` or the clear button clears and collapses it.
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
- **Marker ↔ Category Mapping:**
  - `backlog` / `unstarted` ↔ `TODO`
  - `started` ↔ `DOING`
  - `blocked` ↔ `WAITING`
  - `completed` ↔ `DONE`
  - `canceled` ↔ `CANCELED`
- **Block → Task Page:** When `logseq.DB.onChanged` reports a block whose marker changed and whose content references a single `[[Tasks/(T-N) ...]]` page, update `status::` on that Task page to the primary (first configured) status in the mapped category (only if the task is not already in that category, avoiding clobbering a custom status like `In Review` within the same category!).
- **Task Page → Block:** When a Task page's `status::` changes (via UI or direct property edit), query blocks containing a native marker + link to that Task page and update their leading marker to match the new status category.
- **Loop prevention:** Maintain a short-lived in-memory suppression set (e.g., recently written block UUIDs / page names with ~1s TTL) so plugin-initiated writes never echo back into infinite sync loops.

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
  - Completed/canceled Tasks display muted styling with subtle strikethrough on the title.
- **Interactions:**
  - **Click `<status indicator>`:**
    - `event.preventDefault()` + `event.stopPropagation()` (does NOT open the page or enter block edit mode).
    - Opens an anchored **Status Picker Popover** listing all configured statuses for that entity type (Tasks or Projects), with the current status highlighted and full keyboard navigation (`ArrowUp`/`ArrowDown`, `Enter`, `Escape`).
    - Selecting a status writes `status::` to the target page, triggers linked `TODO` sync if applicable, updates the in-memory store, and immediately refreshes **all** rendered pills for that Task/Project across main view and right sidebar.
  - **Click `[T-42] Call dad` (or pill body):**
    - Navigates to the Task/Project page (`logseq.App.pushState('page', { name })`).
    - **`Shift+Click`:** Opens the Task/Project page in the **Right Sidebar** (`logseq.Editor.openInRightSidebar(page.uuid)`).
  - **Hover tooltip (optional lightweight delay):** Displays compact summary (Status, Project, Priority, Due date).

---

### 6.2 Custom Task Page View (`[[Tasks/(T-N) <Title>]]`)
When the user navigates to any Task page in the main viewport (and cleanly adapted if opened in the right sidebar):
- **Title bar replacement:** Visually hide Logseq's default page title element (which would otherwise show `Tasks/(T-42) Call dad`) and mount a dedicated **Task Page Header** directly above the page's blocks.
- **Raw properties visibility:** When `hideRawPropertiesOnEntityPages` is enabled (default `true`), visually collapse/hide Block 1's raw property block; include an explicit `"Show raw properties"` / `"Hide raw properties"` toggle in the header's overflow (`...`) menu so users can always inspect or hand-edit raw Markdown properties.
- **Header layout:**
  1. **Breadcrumb / Identity Row:**
     - `Tasks` clickable breadcrumb (navigates to `[[Tasks]]`).
     - Distinct **`T-42`** ticket chip (clicking copies `[[Tasks/(T-42) Call dad]]` to clipboard with toast feedback).
     - Linked **Project pill** (if assigned — clicking opens the Project page) and **Parent Task breadcrumb** (if this task is a subtask).
     - Overflow menu (`...`): `Copy Markdown Link`, `Show/Hide Raw Properties`, `Delete Task`.
  2. **Editable Title Row:**
     - Displays **only** the human title (`Call dad`) in large, clean page-title typography — no `Tasks/(T-42)` prefix.
     - Clicking edits inline (auto-sized input/content); `Enter` or `blur` sanitizes and calls `renamePage` to update `Tasks/(T-42) <NewTitle>`; `Escape` reverts.
  3. **Interactive Metadata Bar:**
     - **Status** picker pill (color + icon + name).
     - **Project** picker (searchable dropdown of all Projects + `"No Project"` + `"+ New Project..."`).
     - **Priority** picker (`Urgent`, `High`, `Medium`, `Low`, `None`).
     - **Scheduled** date picker (calendar popover + natural language text input like `today`, `tomorrow`, `+3d`, `Dec 1`, Clear button).
     - **Due** date picker (same UX, highlighted red if overdue).
     - **Labels** multi-select pill editor (pick existing labels or type to create new ones with auto-assigned colors).
  4. **Subtasks Section:**
     - Collapsible card showing progress (`2/4 done`) and listing direct (and nested) child tasks with clickable status indicator, `[T-N]` chip, clickable title, priority, and due date.
     - Inline **`+ Add subtask`** input (creates a new Task with `parent-task::` set to this task and `project::` inherited from this task).
- **Body below header:** Standard Logseq outliner blocks (user writes arbitrary notes, checklists, tables, images) followed by Logseq's native Linked References.

---

### 6.3 Custom Project Page View (`[[Projects/(P-N) <Title>]]`)
When the user navigates to any Project page:
- **Title bar replacement & raw properties toggle:** Same pattern as Task Page View.
- **Header layout:**
  1. **Breadcrumb / Identity Row:**
     - `Projects` breadcrumb (navigates to `[[Tasks]]` grouped by Project).
     - Distinct **`P-5`** ticket chip (click to copy `[[Projects/(P-5) Q4 Launch]]`).
     - Completion progress bar & count (e.g., `4 / 7 tasks completed`).
     - Overflow menu (`...`): `Copy Markdown Link`, `Show/Hide Raw Properties`, `Delete Project`.
  2. **Editable Title Row:**
     - Displays **only** `"Q4 Launch"`; editing renames `Projects/(P-5) <NewTitle>` and updates `project::` links on child tasks if needed.
  3. **Interactive Metadata Bar:**
     - **Project Status** picker, **Priority** picker, **Start Date** picker, **Target Date** picker, **Labels** multi-select editor.
  4. **Embedded Project Tasks View:**
     - Uses the same **Grouped List** component as `[[Tasks]]`, pre-filtered to tasks belonging to this Project.
     - Groupable by `Status` (default inside a Project), `Priority`, or `None`; includes search/filter, `"Show Completed"` toggle, drag-and-drop between groups, and inline **`+ Add Task`** pre-assigned to this Project.
- **Body below header:** Standard Logseq outliner blocks (project specs, meeting notes, links) followed by native Linked References.

---

### 6.4 `[[Tasks]]` Hub Page & Left Sidebar Shortcut
- **Navigation entry points:**
  - Inject a clean **"Tasks"** item into Logseq's left sidebar navigation (alongside Journals / Flashcards / All Pages), plus Command Palette command `Open Tasks Hub`.
  - Navigating to the `[[Tasks]]` page (creating it if it does not yet exist) mounts the full-width **Tasks Hub** UI inside the page.
  - Loading the `[[Projects]]` namespace page in the main view redirects (route replace) to `[[Tasks]]`.
- **Toolbar:**
  - **Search box:** Live instant filter matching Task/Project title, ticket ID (`T-42` / `P-5`), project name, and labels.
  - **Group By selector:** `Project` *(default)* | `Status` | `Priority` | `None`.
  - **Filter controls:** Filter by Status / Category, Priority, Label, Project, and Due state (`Overdue`, `Due Today`, `Upcoming`, `No Due Date`), shown as removable filter chips when active.
  - **`Show Completed` toggle:** Show/hide tasks in `completed` and `canceled` categories (and completed/canceled Projects when grouped by Project).
  - **Pane switcher:** Segmented `Tasks` | `Projects` | `Logseq TODOs` control; `Logseq TODOs` carries a count badge and opens the pane described in §5.2.
  - **`Settings` button (gear icon):** Opens the in-app Workflow & Status Settings Drawer (writes to `logseq.settings`).
  - **`+ New Project`** and **`+ New Task`** primary action buttons.
- **Grouped List View:**
  - **When grouped by `Project`:**
    - Displays **every active Project** (including projects with **0 tasks**!) as a collapsible group header containing: expand/collapse chevron, clickable Project `<status indicator>`, `[P-5]` badge, clickable Project title (opens Project page; `Shift+Click` opens right sidebar), progress bar (`done/total`), target date pill, and quick `+` button to add a task directly to that Project.
    - Displays an **"Unassigned"** group for standalone tasks with no `project::` (with its own inline `+ Add task` button).
  - **When grouped by `Status`, `Priority`, or `None`:**
    - Displays collapsible groups ordered by configured status order (or priority order `Urgent → High → Medium → Low → None`), hiding empty groups unless dragging or optionally togglable.
  - **Task Row Anatomy:**
    - Subtle drag handle (`⋮⋮`) for drag-and-drop between groups.
    - Clickable `<status indicator>` (opens inline status picker popover).
    - Ticket chip (`T-42`).
    - Clickable Task title (`Shift+Click` opens right sidebar).
    - Subtask expand chevron + progress pill (`2/4`) when the task has subtasks (expanding reveals indented subtask rows recursively!).
    - Right-aligned interactive metadata pills (all inline-editable on click):
      - Labels (compact colored pills)
      - Project pill (shown when not grouped by Project)
      - Priority icon/pill
      - Scheduled / Due date pill (red accent when overdue)
  - **Drag-and-Drop Between Groups:**
    - Dragging a Task row onto another group updates the active grouping attribute (`project::`, `status::`, or `priority::`) with live drop-target highlight.
    - Moving a parent task to another Project group cascades `project::` to its subtasks.
  - **Inline Quick-Add Row:**
    - Each group has a lightweight `+ Add task...` inline input at the bottom; typing a title and pressing `Enter` immediately creates `[[Tasks/(T-N) <Title>]]` with that group's Project/Status/Priority pre-populated.

---

### 6.5 Quick Capture & Commands
- **Slash Commands:**
  - `/New Task` — opens the Create Task modal; on confirm, creates the Task page and inserts `[[Tasks/(T-N) <Title>]]` into the active block at the cursor.
  - `/New Project` — opens the Create Project modal; on confirm, creates the Project page and inserts `[[Projects/(P-N) <Title>]]` at the cursor.
  - `/Promote to Task` — opens the Promote to Task dialog for the current block.
- **Command Palette Commands:**
  - `Advanced Task Manager: Open Tasks Hub`
  - `Advanced Task Manager: New Task` (inserts link if currently editing a block; otherwise creates and optionally opens)
  - `Advanced Task Manager: New Project`
  - `Advanced Task Manager: Promote Current Block to Task`

---

## 7. Technical Architecture & Repo Conventions

### 7.1 Sub-Project Scaffold & Toolchain
Follow `logseq-notion-table/` conventions inside `/Users/robbieperlstein/git/logseq-tools/logseq-advanced-task-manager/`:
- `package.json`:
  - `"name": "logseq-advanced-task-manager"`
  - `"main": "dist/index.html"`
  - `"type": "module"`
  - `"logseq": { "id": "logseq-advanced-task-manager", "title": "Advanced Task Manager" }`
  - Dependencies: `"@logseq/libs": "^0.0.17"`
  - DevDependencies: `typescript`, `vite`, `vitest`, `jsdom`, `@types/node`
  - Scripts: `dev`, `build`, `typecheck` (`tsc --noEmit`), `test` (`vitest run`)
- `vite.config.ts`: `base: './'`, `outDir: 'dist'`, Vitest configured with `environment: 'jsdom'`.
- `tsconfig.json`: `strict: true`, `target: "ES2020"`, `moduleResolution: "bundler"`, `noEmit: true`.
- `.gitignore`: ignore `node_modules/`, `dist/`, `.DS_Store`.
- `AGENTS.md`: concise sub-project guide per root `AGENTS.md` Section 3 (purpose, stack, commands, architecture, Logseq OG gotchas).
- `README.md`: setup, build/load-unpacked instructions, feature guide, and manual smoke-test checklist.

### 7.2 Recommended Module Layout
Keep pure domain logic decoupled from Logseq API calls and host DOM rendering so all core logic has fast, deterministic Vitest coverage:

```text
logseq-advanced-task-manager/
├── AGENTS.md
├── README.md
├── index.html
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── main.ts                    # Plugin entry, settings registration, commands, lifecycle & cleanup
    ├── styles.ts                  # Scoped theme-aware CSS injected via logseq.provideStyle
    ├── model/                     # 100% pure logic (zero @logseq/libs DOM coupling)
    │   ├── types.ts               # Task, Project, StatusDefinition, Priority, Settings, FilterState
    │   ├── naming.ts              # Parse/format Tasks/(T-N) & Projects/(P-N), sanitizeTitle, nextId
    │   ├── properties.ts          # Parse/serialize/patch Block 1 properties non-destructively
    │   ├── workflows.ts           # Default statuses, category lookups, marker <-> category mapping
    │   ├── dates.ts               # Natural-language date parsing, preferredDateFormat formatting, overdue checks
    │   ├── hierarchy.ts           # Subtask tree builder, cycle detection, descendant lookup, rollup counts
    │   ├── query.ts               # Filter, search, sort, and groupBy (project/status/priority/none) engine
    │   └── legacy.ts              # Strip TODO markers / priority cookies / SCHEDULED / DEADLINE for promotion
    ├── data/                      # Logseq OG SDK integration & reactive in-memory store
    │   ├── store.ts               # Reactive cache of Tasks & Projects indexed by pageName & ticketId (O(1) lookup)
    │   ├── mutations.ts           # createTask, createProject, updateProperties, renameEntity (+ ref repair), deleteEntity
    │   ├── promote.ts             # Promote block (+ recursive child block move) to Task page
    │   └── todoSync.ts            # Logseq TODO discovery + loop-guarded 2-way sync for linked TODO blocks
    ├── host/                      # Host DOM observers & safe mounting
    │   ├── observer.ts            # Debounced MutationObserver + onRouteChanged coordinator
    │   ├── inlinePills.ts         # Scans rendered a.page-ref links & enhances into interactive Task/Project pills
    │   ├── pageViews.ts           # Mounts Task Header, Project Header, or Tasks Hub based on active route
    │   └── sidebar.ts             # Injects "Tasks" shortcut into Logseq's left sidebar
    ├── ui/                        # Modular vanilla TypeScript DOM components
    │   ├── statusPopover.ts       # Anchored status picker popover (keyboard + mouse)
    │   ├── datePicker.ts          # Calendar + natural-language date popover
    │   ├── pickers.ts             # Project picker, Priority picker, Labels multi-select picker
    │   ├── groupedList.ts         # Reusable Grouped List View + Drag-and-Drop (used in Tasks Hub & Project pages)
    │   ├── taskHeader.ts          # Custom Task Page Header + editable title + subtasks section
    │   ├── projectHeader.ts       # Custom Project Page Header + editable title + progress bar + embedded tasks
    │   ├── tasksHub.ts            # Full [[Tasks]] Hub page (Tasks / Projects / Logseq TODOs panes, filters, Grouped List)
    │   ├── modals.ts              # Create Task, Create Project, Promote to Task, and Delete confirmation dialogs
    │   └── settingsDrawer.ts      # In-app Task/Project status & color editor writing to logseq.settings
    └── __tests__/                 # Vitest unit & jsdom tests
        ├── naming.test.ts
        ├── properties.test.ts
        ├── workflows.test.ts
        ├── dates.test.ts
        ├── hierarchy.test.ts
        ├── query.test.ts
        ├── legacy.test.ts
        └── inlinePills.test.ts    # jsdom DOM enhancement & popover interaction tests
```

### 7.3 Performance & Reactivity Requirements
- **O(1) Inline Pill Lookups:** Maintain an in-memory `Store` indexed by lowercase page name (`tasks/(t-42) call dad`) and ticket ID (`T-42`). Hydrate once on plugin ready via `logseq.Editor.getAllPages()` + batch Datalog query for Block 1 properties of `Tasks/%` and `Projects/%` pages. Never perform per-link async `logseq.Editor` calls during DOM observation.
- **Incremental Updates:** Subscribe to `logseq.DB.onChanged` (debounced ~150–250ms) to refresh only changed pages/blocks, plus optimistic local store updates on every plugin-initiated mutation so UI feels instantaneous.
- **Right Sidebar Awareness:** Inline pills MUST work in both the main viewport and the Right Sidebar (observe `#app-container` / `#main-content-container` + `#right-sidebar`).

---

## 8. Key Edge Cases to Handle Explicitly

1. **Renaming a Project or Parent Task:** Verify whether Logseq OG updates `[[...]]` inside `project::` / `parent-task::` properties on `renamePage`. Implement deterministic property-link rewriting if Logseq does not update them automatically, and test both cases.
2. **Duplicate Rename / Concurrent Edits:** If a user edits a Task title to something identical after sanitization, skip `renamePage` as a no-op.
3. **Manually Created Empty Entity Pages:** A page named `Tasks/(T-50) Draft` with zero blocks or a non-property Block 1 must render gracefully with default status (`Todo`), and setting any field must cleanly create/update Block 1 properties without losing user text.
4. **Unknown / Deleted Custom Statuses:** If a user removes a status from settings while existing tasks still have `status:: OldStatus`, display `OldStatus` with a neutral fallback badge and allow switching it to any valid configured status without crashing.
5. **2-Way Sync Loop Prevention:** Changing status on `Tasks/(T-42) Call dad` updates `TODO [[Tasks/(T-42) Call dad]]` → triggers `DB.onChanged` → must be ignored by the suppression guard so it doesn't bounce back.
6. **Subtask Cycles:** Reject or prevent setting `parent-task::` to self or any descendant; handle corrupted hand-edited cycles safely without infinite recursion when building the tree.
7. **Theme Switching:** Changing Logseq light/dark theme dynamically updates all pills, headers, popovers, and the Tasks Hub automatically via CSS variables.
8. **Unload / Hot Reload:** Reloading the unpacked plugin in Logseq Developer Mode leaves zero orphaned DOM containers, duplicate sidebar items, or stale event listeners.

---

## 9. Suggested Implementation Milestones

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
cd /Users/robbieperlstein/git/logseq-tools/logseq-advanced-task-manager
npm run typecheck
npm test
npm run build
```
- Pure domain tests cover: page-name parsing/formatting, sanitization edge cases, sequential ID allocation, non-destructive Block 1 property patching, date parsing & overdue checks, subtask rollups & cycle prevention, filter/group/sort permutations, Logseq `TODO` marker/priority/date stripping, and `jsdom` inline pill rendering + status popover click handling.
- Production build emits `dist/index.html` cleanly with zero warnings/errors.

### Manual Logseq OG Smoke-Test Checklist
- [ ] Load unpacked plugin in Logseq OG (`Settings → Advanced → Developer mode` → `Plugins → Load unpacked plugin`).
- [ ] Click **"Tasks"** in left sidebar → `[[Tasks]]` Hub renders cleanly in both light and dark themes.
- [ ] Create two identically named tasks (e.g. `"Write tests"`) in two different projects → receive distinct IDs (`T-1`, `T-2`), zero collision, both searchable via native `[[Write tests`.
- [ ] Create a Project with 0 tasks and a standalone Task with no Project → both appear properly in `[[Tasks]]` grouped by Project.
- [ ] Open a Task page (`[[Tasks/(T-1) ...]]`) → custom header hides raw title bar, separates `[T-1]` from editable `"Write tests"` title; editing the title renames the page and updates links across the graph.
- [ ] Open a Project page (`[[Projects/(P-1) ...]]`) → custom header, progress bar, and embedded project task list render above freeform project notes.
- [ ] Link `[[Tasks/(T-1) ...]]` and `[[Projects/(P-1) ...]]` inside a Daily Journal → render as shaded pills `<status indicator> [T-1] ...` and `<status indicator> [P-1] ...`; clicking `<status indicator>` opens status picker and updates status live across all visible instances; `Shift+Click` opens in right sidebar.
- [ ] Right-click a native `TODO` block with nested child bullets → `"Promote to Task"` dialog opens pre-filled → confirming creates the Task page, moves child bullets into the Task page, and replaces the journal line with the interactive Task pill.
- [ ] Write `TODO [[Tasks/(T-1) ...]]` → toggling the `TODO` checkbox updates the Task page's status, and changing the Task page's status updates the `TODO` marker without looping.
- [ ] Add custom statuses (e.g. `In Review`) in Settings → immediately available in all status pickers and grouping.
- [ ] Drag a Task between Project/Status/Priority groups in `[[Tasks]]` → updates properties cleanly (cascading `project::` to subtasks).
- [ ] Delete a Project that has tasks → confirmation dialog detaches tasks to Unassigned without deleting them.
- [ ] Reload plugin → zero duplicate DOM mounts or console errors.
