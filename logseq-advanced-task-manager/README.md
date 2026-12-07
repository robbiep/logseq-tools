# Logseq Advanced Task Manager

A standalone **Logseq OG** plugin delivering a Linear/Notion-caliber **Tasks & Projects** system backed 100% by native Logseq Markdown pages and Block 1 page properties.

## Features

- **Page-Name-Driven Identity (No ID Collisions):**
  - Tasks live on `Tasks/(T-<N>) <Title>` pages.
  - Projects live on `Projects/(P-<N>) <Title>` pages.
  - Identically named tasks receive unique sequential IDs (`T-1`, `T-2`, ...) and work cleanly with native `[[` search and backlinks.
  - Task and Project names support `[[Page]]` links—typing `[[` in New Task, New Project, Promote, quick-add, or rename inputs opens an interactive page picker dialog, and linked pages render as clickable links in headers, lists, and inline pills. A rename with an unclosed `[[` is never saved with the brackets stripped: pressing `Enter`/**Save** warns and keeps the edit open, and clicking away from an inline title cancels the rename with a warning.
- **Interactive Inline Pills Graph-Wide:**
  - Any `[[Tasks/(T-N) ...]]` or `[[Projects/(P-N) ...]]` link renders inline (main view, journals, Linked References, and Right Sidebar) as `<status indicator> [T-42] Title`.
  - Click the status indicator to change status in place; click the title to open (`Shift+Click` opens in the Right Sidebar).
- **Custom Workflow & Status Management:**
  - Configure Task and Project statuses across fixed `Backlog`, `Active`, and `Closed` groups with custom icons, colors, and a **Default** status flag for new items.
  - Renaming a status automatically bulk-updates `status::` on matching Task or Project pages (without modifying unrelated graph pages or blocks) and updates Saved Views.
  - Deleting an in-use status prompts with the affected count and lets you reassign those tasks/projects to the default status or another status before deleting.
- **Graph Date Format:**
  - Dates are written and read using the graph's `preferredDateFormat`: numeric day-first or month-first formats with `-`, `/`, `.` or `_` separators (e.g. `dd.MM.yyyy`, `MM_dd_yyyy`), year-first formats (e.g. `yyyy-MM-dd`, `yyyy_MM_dd`), and English month-name formats (e.g. `MMM do, yyyy`, `do MMMM yyyy`), each optionally prefixed by a weekday.
  - An ambiguous numeric date such as `05-03-2026` means 5 March in a day-first graph and 3 May otherwise. A part above 12 is always read as the day.
  - Not parsed: `yyyyMMdd`, formats with a trailing weekday (`yyyy-MM-dd EEEE`), and CJK formats. Such dates are shown as raw text and are not sorted or marked overdue.
  - Existing numeric dates are read in the current format, so changing `preferredDateFormat` between day-first and month-first changes how older values are interpreted.
- **Custom Task & Project Page Headers:**
  - Clean header separating the `[T-N]`/`[P-N]` ticket badge from an inline-editable human title, interactive metadata pills (Status, Project, Priority, Scheduled/Due or Start/Target dates, Labels), read-only `Created` / `Edited` / `Status changed` timestamps (all stamped on creation; `Edited` updated on entity edits, `Status changed` updated only when the status actually changes; isolated from sort changes and Settings status renames; stored as `created::`, `edited::`, `status-changed::`), subtasks section, embedded Project task list, and a read-only **Status Change History** section (styled like Linked References with Logseq's rotating fold arrow, collapsed by default, mounted directly above Linked References) listing every status transition newest-first with `from → to` and its timestamp—hiding Logseq's redundant namespace **Hierarchy** section while keeping your freeform Markdown notes and Linked References intact below.
- **`[[Tasks Hub]]` Workspace & Left Sidebar Shortcut:**
  - Dedicated read-only management workspace on its own `[[Tasks Hub]]` page (created on first open; native Page References and outliner block editing are hidden/disabled there). The Hub deliberately does not live on `[[Tasks]]`: that page is the namespace parent of every task and the target of `[[Tasks]]` links, so Logseq would render thousands of hierarchy children and linked references before the Hub could appear. `[[Tasks]]` only stores the plugin's graph state. Logseq's native page is hidden from the first frame of the route and the Hub mounts before the page is painted, so it never flashes.
  - A top-bar segmented switcher separates **Tasks**, **Projects**, and **Logseq TODOs** (with a count badge of unpromoted items, hidden at zero).
  - **Right Sidebar Compact Hub:** Opening `[[Tasks Hub]]` in Logseq's Right Sidebar (or `Shift+Clicking` the left-sidebar **Tasks** shortcut / Task & Project breadcrumbs) renders a compact, independent read-only Hub view tailored to narrow sidebar widths without mutating your main Hub's layout.
  - **Property dialogs with filter and open buttons:** On a Task or Project page, clicking any property opens its dialog. Labels are one button: `🏷 +` when there are none, otherwise the tag icon followed by the colored label chips. When the property has a value, the dialog adds two buttons. In the Status, Priority and Project dialogs they sit on a row under the title showing the current value (the option list below still marks it with a check): the **filter** icon opens the Tasks Hub (Projects pane for a Project) on a temporary, unsaved tab such as **Status: In Progress**, **Label: QA** or **Project: P-3 Alpha**, listing every match across all status groups; the **→** arrow opens the value's page (`Shift+Click` → Right Sidebar). Date dialogs show the date as a `[[journal link]]` under the input, with a **→** at the right of that row that opens that journal page in your graph's date format (it follows what you type; dates have no filter button). In the labels dialog each selected label has its own pair (unselected labels have none). Keep a temporary tab with **+ Save View**, or close it with its **×** (leaving the Hub or picking another tab also closes it, and it never changes your saved Hub view).
  - **Right Sidebar Task & Project pages:** Opening a Task or Project page in the Right Sidebar (`Shift+Click` on an inline pill, breadcrumb, or Hub row) shows the same editable detail header and Status Change History as the main view, in a compact layout. Edits there update the main view and Hub live (and vice versa); collapsed sections, filters and selection in the sidebar are kept separate from the main view.
  - **Tasks** pane: Fixed status-group tabs (`Active` | `Backlog` | `Closed` | `All`), **List / Table** view toggle (no Grid view), Notion-style **Saved Views** (save, switch, update, left-click active tab or right-click to rename/duplicate/delete, `"N more..."` searchable overflow picker with context menus, automatic promotion of active overflowed views to the last visible tab slot, and smart truncation that always keeps at least 1 view visible), live search, `+ Filter` (including Status Group filter) and `Display` popovers (List / Table layout, grouping by `Status`, `Status Group`, `Project`, `Priority`, or `None`, default manual ordering with no sort selected plus optional sorting by `ID`, `Status`, `Priority`, `Due`, `Scheduled`, `Created Time`, `Edited Time`, `Status Changed Time`, or `Name` in `Asc`/`Desc`, plus `Show nested subtasks` and `Show Closed sub-tasks` toggles (the latter off by default, saved with the Hub state and with custom views); with nested subtasks on, every status tab preserves hierarchy—a matching task pulls in its parents and subtasks even when they're in another status group (grouped with the matching task), Closed sub-tasks stay hidden unless toggled on (always shown on the `Closed` and `All` tabs), rows in the Closed status group are de-emphasized, and a parent that fails explicit filters such as search or labels is kept as a dimmed, read-only context row), hairline rows with drag-and-drop reordering (manual order is purely manual, never secretly sorted by priority or status, and is saved per task in the hidden `<!-- latm: ... -->` comment at the end of the moved task's Block 1, so reordering never changes its properties, never rewrites `[[Tasks]]`, never bumps `edited::`, and each moved task is undone with one `Cmd+Z`) & cross-group moves (dragging more than 5 selected tasks lifts 5 rows plus a `+N more` pill; all of them move on drop), Notion-style `"Would you like to remove sorting?"` confirmation when reordering a sorted list, row checkboxes with `Shift+Click`/drag multi-select + floating bulk-edit bar (`Status`, `Priority`, `Project`, `Due`, `Scheduled`, `Labels`, `Delete`) that exits on outside click or `Esc`, and inline quick-add.
  - **Projects** pane: Matching status-group tabs (`Active` | `Backlog` | `Closed` | `All`), **Saved Views** (matching Notion-style overflow, search, rename/duplicate/delete, and layout/filter/grouping/sort presets), `+ Filter` (Status, Status Group, Priority, Target Date, Labels) and `Display` popovers (List / Table / Card Grid layout, collapsible grouping by `Status`, `Status Group`, `Priority`, or `None` (default) that works in every layout and is saved with the Hub state and custom views, + project sorting including `Created Time`, `Edited Time` & `Status Changed Time`), **List / Table / Card Grid** toggle, inline status/priority/target date/labels pickers, row/card checkboxes with `Shift+Click`/drag multi-select and per-group select-all + floating bulk-edit bar (`Status`, `Priority`, `Start`, `Target`, `Labels`, `Delete`, where deleting detaches linked tasks to Unassigned) in every layout that exits on outside click or `Esc`, and progress rollups.
  - **Persistent Hub View Settings:** Active pane, status-group tab, layout (`List` / `Table` / `Card Grid`), filters, grouping, sorting, and subtask visibility (nested subtasks and Closed sub-tasks) persist per graph in `[[Tasks]]` so reopening Logseq restores your previous Hub view.
  - **Logseq TODOs** pane: Embedded triage list of unpromoted open native `TODO`/`DOING`/`LATER`/`NOW`/`WAITING` blocks with marker tabs, search, clickable source pages, jump-to-block, and one-click `Promote...`. The list and count re-query when the main Hub is opened, after graph hydration, after promoting from the pane, and via **Refresh**; ordinary block edits don't update them live.
  - **`[[Tasks]]` / `[[Projects]]` Redirect:** Loading the `[[Tasks]]` or `[[Projects]]` namespace page in the main view redirects to `[[Tasks Hub]]` (Back returns to where you came from). `Tasks/(T-N) ...` and `Projects/(P-N) ...` pages open as usual; no `alias::` property is added to your graph.
- **Visible Failures:** If an edit can't be saved (Logseq rejects a write, a parent-task change would create a cycle, linked-`TODO` sync fails), an error toast shows the reason and the details are logged to the developer console. A bulk edit stops at the first failure, so earlier items stay changed.
- **Bulk Edit Progress & Graph Switches:** While a bulk edit runs, a warning dialog shows `N of M complete.` with a progress bar (it appears after a brief moment, closes itself when the edit finishes, and can be closed early with `Dismiss`). The Tasks Hub, headers and inline pills re-render once when the bulk edit finishes (or stops), not once per item; the same applies to deleting a task or project and to a `Project` change cascading to subtasks. Deleting tasks or projects from the Tasks Hub keeps you on the Hub (Logseq itself jumps to the journals after every page delete; the plugin returns you to where you were, once per delete or bulk delete). Logseq always applies plugin edits to the graph that is currently open, so if you switch graphs mid-way the edit stops: items already changed stay changed in the original graph, nothing is written to the new graph, and a warning toast says how many were done (e.g. `Bulk update interrupted by graph switch: 4 of 9 tasks updated in "Work".`).
- **Fast Single-Task Edits:** Changing one task's priority, labels, dates, project, or status (when it stays in the same group, tab, and sort position) updates just that task's row (and its parent rows' subtask progress), the group and tab counts in the open Tasks Hub, without rebuilding the rest of the list, even on large graphs. Edits that move a task (to another group, parent, tab, or sort position), bulk edits, and view changes still redraw the whole list.
- **Native Logseq `TODO` Interoperability:**
  - Right-click **Promote to Task** (or `/Promote to Task`) converts existing `TODO`/`DOING`/`WAITING` blocks—stripping markers, `[#A]`/`[#B]`/`[#C]` priority cookies, and `SCHEDULED:`/`DEADLINE:` lines, and optionally moving nested child blocks (with their full sub-trees) into the new Task page. Child blocks are moved (not copied), so they keep their block UUIDs and any `((block references))` to them keep working. The source block is replaced with the Task link only after every move is confirmed; if a move fails, the source block stays in place with any unmoved children under it and the dialog shows the error.
  - Loop-guarded **2-way marker sync** keeps `TODO [[Tasks/(T-N) ...]]` blocks synchronized with the Task page's `status::`.

## Installation & Development

Development requires Node `^22.13.0`, `^24`, or `>=26`.

```bash
cd logseq-advanced-task-manager
npm install
npm run check
```

`npm run check` runs these in order and stops at the first failure:

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Type-checks `src/` with `tsc --noEmit` |
| `npm run lint` | Runs ESLint with type-aware, bug-catching rules (no style or formatting rules) |
| `npm test` | Runs the Vitest unit and jsdom tests |
| `npm run build` | Builds the plugin into `dist/` |

`npm run perf` (not part of `check`) runs the headless drag-reorder benchmark at 5k and 50k tasks.

GitHub Actions runs the same check on pull requests and pushes to `main` that touch this plugin.

### Load Unpacked in Logseq OG

1. Run `npm run build` to emit `dist/index.html`.
2. In Logseq OG, enable **Settings → Advanced → Developer mode**.
3. Open **Plugins → Load unpacked plugin** and select the `logseq-advanced-task-manager/` directory.

### QA Builds from Worktrees

`npm run build:qa` is a build for manual testing that shows which code is loaded:

- The JS in `dist/` is not minified, so it can be read and debugged in Logseq's devtools.
- The Tasks Hub top bar shows a `QA · <branch> @ <commit>` badge. A trailing `*` means the sub-project had uncommitted changes at build time. Hover over the badge to see the worktree name and build time.
- Run from a linked git worktree, it writes to the **main checkout's** `logseq-advanced-task-manager/dist/`, which is the folder loaded into Logseq. Run from the main checkout, it writes to the local `dist/`.

Plain `npm run build` never shows the badge. After a QA build, reload the plugin in Logseq to pick up the new code.

## Graph-Synced State vs. Local Plugin Settings

Cross-platform / graph-scoped state is stored inside the graph itself on `[[Tasks]]` (`pages/Tasks.md`) so it travels with Git / Logseq Sync and stays isolated per graph, in two separate single-line comment blocks: durable settings (`taskStatuses`, `projectStatuses`, `labelColors`, `savedViews`, `projectSavedViews`, and per-view sort configurations) in `<!-- latm-state: {"v":1,...} -->`, and the Tasks Hub's last pane, tab, layout, filters, grouping and sort in `<!-- latm-hub-view: {"v":1,...} -->`. Hub clicks only rewrite the `latm-hub-view` block, at most once per ~500ms burst (and right away when the plugin unloads), so browsing the Hub never rewrites your durable settings or causes sync conflicts on them. `[[`, `]]` and `-->` inside stored strings are written as JSON `\uXXXX` escapes, so the metadata creates no backlinks (comments written by earlier versions are re-escaped the next time that data is saved). Before each save the plugin re-reads `[[Tasks]]` and merges in anything synced from another machine since it last read or wrote the page (a saved view, label color or sort added elsewhere is kept and appears right away), while your own deletions stay deleted. Ticket numbers are never reused: `latm-state` also keeps `nextTaskId` / `nextProjectId` counters (written on the first create, duplicate-ID reassignment or delete; the highest value from any device wins), so deleting `T-15` means the next task is still `T-16`. Deleting a Task or Project also removes its own sort entry, and (for projects) saved view and Hub project filters, including the filter of any Tasks Hub that is currently open. Project filters in saved views and the Hub reference projects by ticket ID (`P-3`), so they keep working (and show the new title) after a project is renamed; filters saved by earlier versions are migrated automatically. Renaming or deleting a status in **Settings** also updates the status filters of saved views and the current Hub view. Each Task/Project's own plugin metadata (its status transition history and, for Tasks, its manual drag-and-drop order) lives in one hidden single-line comment that is always the last line of the page's Block 1, below the properties:

```markdown
status:: In Progress
edited:: Dec 4th, 2026 16:45
status-changed:: Dec 4th, 2026 16:44
<!-- latm: {"v":1,"order":"a0V","history":[{"at":"Dec 4th, 2026 16:44","from":"Todo","to":"In Progress"}]} -->
```

Logseq does not render the comment and still treats Block 1 as the page's properties (`{{query (page-property :status "In Progress")}}` keeps working). Keep the comment as the last line if you edit Block 1 by hand: Logseq ignores properties written below it (the plugin moves such lines back above it on its next write). Because a status change (with its timestamps and history entry), a field edit or a reorder is a single edit of Block 1, Logseq's own **`Cmd+Z` / `Cmd+Shift+Z`** undoes and redoes it in one step, and the Status Change History always matches the undone/redone status; the plugin never writes anything in reaction to an undo or redo. (Changing a Task's status also updates its linked `TODO` markers on other pages first; undoing those takes extra `Cmd+Z` presses after the status itself.) History keeps the newest 50 transitions per entity and is deleted together with the page. `[[Tasks]]` only holds `latm-state` and `latm-hub-view`. `status-changed::` in Block 1 is kept as the latest transition's timestamp for sorting and native queries.

Machine-local behavior preferences remain in Logseq's Plugin Settings (and the **Settings** drawer inside `[[Tasks Hub]]`):

- `hideRawPropertiesOnEntityPages`: Hide raw Block 1 properties on Task/Project pages by default (`true`).
- `defaultHubGroupBy`: Default Tasks Hub grouping (`project` | `status` | `statusGroup` | `priority` | `none`).
- `showCompletedByDefault`: Show completed/canceled items by default (`false`).
- `enableLinkedTodoSync`: Enable 2-way sync on `TODO [[Tasks/(T-N) ...]]` blocks (`true`).

## Manual Logseq OG Smoke-Test Checklist

- [ ] Load unpacked plugin in Logseq OG (`Settings → Advanced → Developer mode` → `Plugins → Load unpacked plugin`).
- [ ] Click **"Tasks"** in left sidebar → `[[Tasks Hub]]` renders cleanly in both light and dark themes, with no hierarchy/linked-references stall on a large graph and no flash of the native page (title / empty block) before the Hub appears.
- [ ] Open a Task page and click its `Tasks` breadcrumb → lands on `[[Tasks Hub]]`; Back returns to the Task.
- [ ] Open `[[Tasks]]` and `[[Projects]]` (Cmd+K, a link, or reload the plugin while on them) → each lands on `[[Tasks Hub]]`; Back does not bounce through them, and `Tasks/(T-1) ...` / `Projects/(P-1) ...` pages still open normally.
- [ ] Change Hub filters/saved views, reload Logseq → they're restored; the `latm-state` / `latm-hub-view` comments are still on `[[Tasks]]` and `[[Tasks Hub]]` stays empty.
- [ ] Create two identically named tasks (e.g. `"Write tests"`) in two different projects → receive distinct IDs (`T-1`, `T-2`), zero collision, both searchable via native `[[Write tests`.
- [ ] Create a Project with 0 tasks and a standalone Task with no Project → both appear properly in `[[Tasks Hub]]` grouped by Project.
- [ ] Open a Task page (`[[Tasks/(T-1) ...]]`) → custom header hides raw title bar, separates `[T-1]` from editable `"Write tests"` title; editing the title renames the page and updates links across the graph.
- [ ] Open a Project page (`[[Projects/(P-1) ...]]`) → custom header, progress bar, and embedded project task list render above freeform project notes.
- [ ] On a Task page with a project, due date and label `QA`: click each pill → its dialog opens (nothing navigates); in the Status dialog click the filter icon → the Hub opens on a **Status: …** tab listing only that status; close it with × → the previous Hub tab and filters come back; the Status/Priority/Project dialogs show the current value with filter and → under the title and the checked option in the list; the labels button reads `🏷 (QA)` (`🏷 +` with no labels); in the labels dialog only `QA` (selected) has filter and → : filter opens **Label: QA**, → opens the `QA` page; the project dialog's filter shows only that project's tasks and → opens the project; the due-date dialog shows `[[<date>]]` under the input with → at the right, which opens the journal page in the graph's date format (e.g. stored `[[2025-12-04]]`), and follows a newly typed date; on a Project page, Priority's filter opens the Projects pane on **Priority: …** with projects from every status group; navigate away and back → the temporary tab is gone.
- [ ] `Shift+Click` a Task pill and a Project pill → each opens in the Right Sidebar with its compact detail header (no horizontal overflow at narrow widths) and Status Change History above Linked References; change the status there → the main view and Hub update at once; close the sidebar item → nothing is left behind.
- [ ] Link `[[Tasks/(T-1) ...]]` and `[[Projects/(P-1) ...]]` inside a Daily Journal → render as shaded pills `<status indicator> [T-1] ...` and `<status indicator> [P-1] ...`; clicking `<status indicator>` opens status picker and updates status live across all visible instances; `Shift+Click` opens in right sidebar.
- [ ] Right-click a native `TODO` block with nested child bullets → `"Promote to Task"` dialog opens pre-filled → confirming creates the Task page, moves child bullets into the Task page, and replaces the journal line with the interactive Task pill.
- [ ] Write `TODO [[Tasks/(T-1) ...]]` → toggling the `TODO` checkbox updates the Task page's status, and changing the Task page's status updates the `TODO` marker without looping.
- [ ] Add custom statuses (e.g. `In Review`) in Settings → immediately available in all status pickers and grouping.
- [ ] On the `Active` tab, a `Complete` parent with an `In Progress` subtask shows de-emphasized with the subtask nested beneath it; its `Complete` sub-tasks appear only after enabling `Display → Show Closed sub-tasks`, which survives a reload and is saved into custom views.
- [ ] Drag a Task between Project/Status/Priority groups in `[[Tasks Hub]]` → updates properties cleanly (cascading `project::` to subtasks).
- [ ] On a large graph, scroll deep into `[[Tasks Hub]]` and change one row's priority, labels and due date → the row updates instantly in place (no scroll jump, other rows and an open Filter popover untouched); change a status within the same group → the group/tab counts and its parent's subtask progress update; change a status that moves the row to another group → the list redraws with the row in its new group.
- [ ] Delete a Project that has tasks → confirmation dialog detaches tasks to Unassigned without deleting them.
- [ ] On the Projects pane (List, Table and Card Grid), check two projects (`Shift+Click` for a range) → the bulk bar appears; changing `Status`/`Priority`/`Labels` from it updates every selected project, and `Esc` or clicking empty space clears the selection.
- [ ] Change a Task's status from its header, a Hub row, a linked `TODO`, and by hand-editing `status::` (stamped once you leave the block, so typing `In Progress` letter by letter records a single `Todo → In Progress`) → each appears in the page's **Status Change History** (collapsed by default, above Linked References) and updates `status-changed::`; renaming a status in Settings does not add an entry.
- [ ] Undo/redo: change a status twice from the Hub, press `Cmd+Z` twice → back to the original status, with the Status Change History count back too; `Cmd+Shift+Z` twice → both changes return. Change → undo → redo → undo → redo keeps working (redo is never lost). Same with a priority or label change (one `Cmd+Z` each; with the labels dialog still open, its checkmark follows the undo/redo), and a single-task drag reorder (one `Cmd+Z` restores the old position).
- [ ] Block 1 stays the page's properties: `{{query (page-property :status "In Progress")}}` still lists a task after its status/history changed; open Block 1 in the editor and confirm `<!-- latm: ... -->` is its last line and no property was written below it or into a second properties block.
- [ ] Select ~10 tasks, bulk-change their `Project` and switch graphs while the warning dialog shows → a warning toast reports `N of 10 tasks updated` in the first graph; the second graph has no new task pages and its `[[Tasks]]` page is unchanged; back in the first graph exactly N tasks have the new project.
- [ ] Set the graph's date format to `dd-MM-yyyy`, reload, and pick 5 March as a Due date from a header, a Hub row, the bulk bar, and the New Task dialog → each page shows `due:: [[05-03-2026]]` and the UI shows `Mar 5`; sorting by `Due` is chronological. Repeat with `dd.MM.yyyy` and `yyyy_MM_dd`.
- [ ] Promote a block whose children have grandchildren (3+ levels) with **Move child blocks** on → every nested level appears on the Task page and the journal line becomes the Task pill with no children left under it.
- [ ] Reference a child block of a promoted block elsewhere (`((block-ref))`), then promote with **Move child blocks** on → the reference still resolves to the block, now on the Task page. Likewise, resolving a ticket conflict with **Rename … (merge notes)** keeps `((block-refs))` to the duplicate's notes working.
- [ ] Inline-edit a Task title (Hub row or Task header), type `[[some words`, then click away → the rename is cancelled with an "unclosed `[[`" warning and the original title remains; pressing `Enter` instead warns and keeps the input open.
- [ ] Rename a Task to the title of an existing page that has content (or type a link to `Tasks/(T-N) <Other title>` where that page has notes) → the existing page is never deleted; a rename collision error or a ticket-conflict dialog appears instead.
- [ ] Submit several quick-add tasks back-to-back in `[[Tasks Hub]]` → each gets its own sequential `T-N` with no duplicate-ID conflict banner.
- [ ] Reload plugin → zero duplicate DOM mounts or console errors.
