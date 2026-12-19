# Agentic Handoff: Task & Project Detail Page Redesign (`logseq-advanced-task-manager`)

> **Scope:** `logseq-advanced-task-manager/` only.
>
> **How to use this doc:** Point an autonomous agent at a specific Story ID (e.g. `"Implement RED-3 from docs/handoff-detail-page-redesign.md"`). Execute stories in order (`RED-1` → `RED-7`); every story leaves `npm run check` green.
>
> **Primary Visual & Interactive Spec (Option 2):**
> `/Users/robbieperlstein/.gemini/antigravity/brain/80cb3601-798b-4673-a68b-239ec51c5401/task-project-layout-examples-final.html`
>
> **Required Reading Before Starting Any Story:**
> 1. Root [`AGENTS.md`](../../AGENTS.md) (especially Section 6 Git Guardrails and Section 8 `TASK_ID` naming conventions).
> 2. Sub-project [`AGENTS.md`](../AGENTS.md) (Logseq OG 0.0.17 constraints, single-write Block 1 undo/redo, cross-realm `asHostElement`, `popoverManager.ts`, `entityPropertyDialogs.ts`, `titleEditGuard.ts`, `npm run check`).

## Shared Context & Locked-In Decisions

All stories in this redesign follow these locked-in product and technical constraints:

- **Target platform & DOM safety:** Logseq OG (`@logseq/libs` 0.0.17, vanilla TS DOM UI). **Never** destroy or reparent React-owned Logseq DOM nodes (`.page-blocks-inner`, `.references`, etc.). Mount plugin UI only as `forbid-edit` sibling containers tagged with `data-latm-mount="..."`, and keep zero DOM churn on unchanged observer scans.
- **Responsive breakpoints:**
  - **Compact (`< 350px` container width, in the main view or the Right Sidebar alike; the sidebar is responsive like any other view and `.latm-entity-compact` never forces it):** Subtle header card, `(i)` Info popover in breadcrumb bar, `▸ Properties` collapsible arrow section (collapsing *all* built-in + custom properties) above Tasks/Subtasks, and strictly single-line Tasks/Subtasks toggle header.
  - **Default (`350px–859px`):** Subtle header card, `(i)` Info popover in breadcrumb bar, strictly single-line built-in pills (`Status → Priority → Project (Tasks only) → Dates → Labels`) + fixed top-right Notion-table icon toggle (`table` icon + populated custom-property count) that morphs *both* built-in and custom properties into a unified single-column Notion table.
  - **Wide (`>= 860px` in main view):** Auto-widened main entity container (like Tasks Hub, up to `min(1200px, 100%)`, and `100%` in Logseq Wide Mode). Borderless flat left header (`Breadcrumb (•••, no (i)) → Title → Tasks/Subtasks → Page Body (.page-blocks-inner) → Status Change History → Linked References`) paired with a sticky ~295px Right Rail holding the always-visible unified Properties table + Details (`Created`, `Edited`, `Last changed`, `Clones`).
- **Built-in property order (everywhere in detail headers & tables):** `Status → Priority → Project (Tasks only) → Dates → Labels`.
- **Per-page Properties toggle persistence:** Stored in each entity page's Block 1 `<!-- latm: {...} -->` comment (`propsExpanded: true`, omitted when collapsed/default) via a single Block 1 write that does **not** stamp `edited::` or `status-changed::` (matching `order`). The `+ N empty` / `Hide N empty` toggle inside the table is session-only per view.
- **Retired setting:** `customPropertiesLayout` (`Wrap | Vertical`) is retired and removed cleanly in `RED-3`.
- **Preserved contracts:** Shared single-entity dialogs (`ui/entityPropertyDialogs.ts`), F1.6 filter/open actions, custom property editors & unmapped properties (U-43), single-write Block 1 undo/redo, drag-to-reorder, inline title editing (`titleEditGuard.ts`), `popoverManager.ts` registry, and full `beforeunload` / graph-switch cleanup.

---

## Execution Order

| Story ID | Branch / Worktree | Summary | Depends On |
| --- | --- | --- | --- |
| `RED-1` | `RED-1-header-chrome-breadcrumb-info-popover` | Header card chrome, de-duplicated breadcrumbs, and consolidated `(i)` Info popover | — |
| `RED-2` | `RED-2-unified-properties-table-and-persistence` | Unified single-column Notion properties table & Block 1 `propsExpanded` persistence | — |
| `RED-3` | `RED-3-default-single-line-pills-and-table-toggle` | Default-width single-line built-in pills, convert-all table toggle & retire `customPropertiesLayout` | `RED-1`, `RED-2` |
| `RED-4` | `RED-4-right-sidebar-compact-properties-section` | `< 350px` compact layout (main view and Right Sidebar) with `▸ Properties` arrow toggle section | `RED-2`, `RED-3` |
| `RED-5` | `RED-5-tasks-subtasks-section-redesign` | Tasks & Subtasks toggle bar, progress bar, compact Search/Display toolbar, scroll cap & Sidebar 1-line rule | `RED-1` |
| `RED-6` | `RED-6-wide-two-column-sticky-right-rail` | Wide (`>= 860px`) auto-widened container & non-destructive Two-Column Sticky Right Rail | `RED-1`, `RED-2`, `RED-3`, `RED-4`, `RED-5` |
| `RED-7` | `RED-7-responsive-polish-cleanup-and-docs` | Cross-breakpoint polish, unload/graph-switch cleanup verification & docs sync | `RED-6` |

---

## RED-1

### Branch/Worktree name
`RED-1-header-chrome-breadcrumb-info-popover`

### Title
De-duplicate detail breadcrumbs and move timestamps & clones into a consolidated `(i)` Info popover

### Story
Task and Project detail headers currently repeat the full entity title in the breadcrumb bar and render an always-visible `.latm-timestamps-row` underneath properties, adding vertical clutter.

Update both `src/ui/taskHeader.ts` and `src/ui/projectHeader.ts` (and shared timestamp/info helpers in `src/ui/timestampsRow.ts` / `src/ui/popoverManager.ts` / `src/styles.ts`) so that:
- The breadcrumb bar de-duplicates the current entity's title:
  - Project pages show `Projects / P-3` (root crumb + non-interactive current ticket ID pill only).
  - Task pages show `Tasks / P-3 <Project> / T-1 <Parent> / T-6` (ancestor crumbs keep ticket ID + truncatable title; current crumb shows ticket ID pill only).
  - The H1 remains the sole full display of the current entity's title, with inline title editing (`titleEditGuard.ts`) unchanged.
- The inline `.latm-timestamps-row` is removed from both headers.
- A consolidated `(i)` Info icon button sits in the top-right of the breadcrumb bar directly to the left of `•••` (`createEntityMenuButton`).
- Clicking `(i)` toggles an anchored **Page Info** popover (registered in `POPOVER_KEYS`, closing on `Esc`, outside click, re-click, or when another popover opens) displaying:
  - `Created`, `Edited`, and `Last changed` (`status-changed`), formatted with `formatShortTimestampDisplay` and full raw timestamp tooltips (using `store.dateFormat`).
  - `Clones`: shows the clickable ticket-ID pill resolved through `store.getLiveEntity` (`ctx.openPage`, Shift+Click for sidebar), a non-clickable ticket-ID pill if the clone source no longer exists, or a muted `None` when the entity is not a clone.
- `Clones` is not displayed anywhere else in the header.
- Preserve subtle header card chrome on Task and Project headers. (Leave Project's progress bar movement to `RED-5` so no progress indicator is temporarily lost.)

### Acceptance Criteria
- Project breadcrumbs render `Projects / <P-N>` and Task breadcrumbs render `Tasks / <Project>? / <Parent>? / <T-N>` without repeating the current entity's title.
- `.latm-timestamps-row` no longer renders in Task or Project headers; `Clones` appears nowhere outside the `(i)` popover.
- Clicking `(i)` beside `•••` opens the anchored **Page Info** popover showing `Created`, `Edited`, `Last changed`, and `Clones` (clickable live link, non-clickable missing pill, or `None`), and closes cleanly on `Esc`, outside click, re-click, or `closeAllPopovers()`.
- Updated Vitest suites (`clones.test.ts`, `timestamps.test.ts`, header tests) pass, and `npm run check` succeeds.

---

## RED-2

### Branch/Worktree name
`RED-2-unified-properties-table-and-persistence`

### Title
Add unified single-column Notion properties table and Block 1 `propsExpanded` persistence

### Story
The redesigned Default (expanded), Sidebar (expanded), and Wide (right rail) views all share one unified single-column Notion-style key–value properties table, and the per-page expanded/collapsed state must persist on the entity page itself.

1. **Per-page `propsExpanded` persistence (`src/model/latmBlock1.ts`, `src/model/types.ts`, `src/model/properties.ts`, `src/data/store.ts`, `src/data/mutations.ts`):**
   - Extend `Block1Meta` (`<!-- latm: {...} -->`) with optional `propsExpanded?: boolean` (default `false`; emit `"propsExpanded":true` only when `true`, omit when `false`).
   - Surface `propsExpanded: boolean` on `TaskRecord` and `ProjectRecord` via `block1RecordFields` / `buildEntityRecord` so hydration, refresh, and undo/redo stay in sync automatically.
   - Add a single-write Block 1 mutation (`EntityMutations.updateEntityPropsExpanded`) that updates `propsExpanded` in Block 1's `latm` comment **without** stamping `edited::` or `status-changed::` (matching `order` writes: own-write suppressed, graph-epoch guarded, optimistic store update).

2. **Shared unified single-column Properties table component (`src/ui/entityPropertiesTable.ts` + `src/styles.ts`):**
   - Build a reusable renderer that accepts an entity (`TaskRecord | ProjectRecord`), `UiContext`, table options (e.g., label column width, session `showEmpty` toggle state + callback), and renders:
     - **Built-in rows in exact order:** `Status`, `Priority`, `Project` (Tasks only), `Dates`, `Labels`.
     - **Subtle hairline divider** (when any custom property row or empty toggle is present).
     - **Custom property rows:** configured definitions applicable to the entity type (definition order), followed by unmapped Block 1 properties (U-43, rendered as Text with `[data-latm-cprop-unmapped]`).
   - **Empty custom property collapsing:** By default show only populated custom properties (an empty/unset value or unchecked checkbox counts as empty). When 1 or more custom properties are empty, render a `+ N empty` / `Hide N empty` toggle button at the bottom of the table (session-only state).
   - **Value overflow & interactions:**
     - Built-in rows open the shared `entityPropertyDialogs.ts` openers (preserving F1.6 actions, U-67 interactive Date range halves & overdue styling, colored Label chips).
     - Custom rows open `openCustomPropertyEditor` (`hubFilter: !unmapped`; checkboxes toggle directly on click).
     - `multi-select` caps visible chips (up to 3) with a `+N` overflow badge (full list in tooltip).
     - `text` / `number` / `link` truncate cleanly with single-line ellipsis (full value/URL in tooltip; safe `link` URLs remain clickable `<a>` elements while clicking elsewhere on the row opens the editor).
     - `page-link` keeps clickable page links (`ctx.openPage`, Shift+Click for sidebar) + `+N` overflow (`fitPageLinks`), while clicking the label, empty value, or `+N` opens the Page link editor.

### Acceptance Criteria
- `parseBlock1Meta` / `serializeBlock1MetaComment` round-trip `propsExpanded: true`, omit it when `false`, and preserve existing `order` and `history` keys.
- Toggling `propsExpanded` via `EntityMutations` performs one Block 1 write, does not modify `edited::` or `status-changed::`, survives refresh/hydration, and reverts cleanly on undo.
- The unified properties table renders built-in rows in exact order (`Status → Priority → Project (Tasks) → Dates → Labels`), hairline divider, populated custom properties (including U-43 unmapped), and `+ N empty` / `Hide N empty` toggle (treating unchecked checkboxes as empty).
- Every built-in and custom row triggers its existing editor/dialog and preserves clickable URL/page-link navigation, Date range halves, and overflow caps (`+N` / ellipsis).
- Unit & jsdom tests cover Block 1 persistence and table rendering/interactions; `npm run check` passes.

---

## RED-3

### Branch/Worktree name
`RED-3-default-single-line-pills-and-table-toggle`

### Title
Implement Default-width single-line built-in pills, convert-all table toggle, and retire `customPropertiesLayout`

### Story
At Default width (`350px–859px`, ~780px), built-in pills and custom property pills currently wrap across multiple rows and push page content down.

Update `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`, `src/ui/headerLabelsFit.ts`, `src/ui/customPropertyFields.ts`, and `src/styles.ts` to implement the Default-width properties region:
- Reorder Task header built-in pills to `Status → Priority → Project → Dates → Labels` (matching Project's `Status → Priority → Dates → Labels`).
- Replace the header custom property pill bar with a 2-column grid row (`grid-template-columns: minmax(0, 1fr) auto; align-items: start`):
  - **Right cell (fixed across collapsed and expanded states):** Compact Notion-table icon toggle button (`table` icon + populated custom-property count badge; active highlight when expanded). Clicking toggles the entity's persisted `propsExpanded` state (`RED-2`).
  - **Left cell when collapsed (`!entity.propsExpanded`):** Strictly single-line (`flex-nowrap`) built-in pills row. Pills and the toggle icon must **never wrap onto a second line** at Default width: cap/truncate long `Project` pills (`ellipsis`) and update `headerLabelsFit` so `Labels` always fits onto the same line (eliding excess chips into `+N` within the remaining space beside the preceding pills, never wrapping to a second row).
  - **Left cell when expanded (`entity.propsExpanded`):** Morphs **both** built-in and custom properties into the unified single-column Notion table (`RED-2`), while the table toggle icon remains locked in place in the top-right cell.
- **Retire `customPropertiesLayout` (`Wrap | Vertical`):**
  - Remove `customPropertiesLayout` from `SETTINGS_SCHEMA` (`src/main.ts`), `DEFAULT_SETTINGS` / `parseSettings` / `buildMergedSettings` (`src/model/workflows.ts`), `PluginSettings` / `CustomPropertiesLayout` (`src/model/types.ts`), `store.ts`, `settingsDrawer.ts`, header bar rendering in `customPropertyFields.ts`, and unused `.latm-cprop-bar-column` styles in `styles.ts`.
  - Keep all custom property editor popovers and shared helpers in `customPropertyFields.ts` intact (used by the unified table and Create modals).

### Acceptance Criteria
- At Default width (`350px–859px`), built-in pills render in exact order (`Status → Priority → Project (Tasks) → Dates → Labels`) on **one single line** beside the top-right table icon toggle, with no wrapping even with long project names and many labels.
- The table toggle icon displays the populated custom-property count and stays anchored in the top-right cell when toggling between single-line built-in pills and the unified single-column Notion table.
- Expanded/collapsed state persists across page revisits via Block 1 `latm` `propsExpanded` (default collapsed).
- `customPropertiesLayout` is completely removed from Settings UI, schema, store, and model; existing graphs/settings containing the old key load without error.
- All updated unit/jsdom tests (`headerLabelsFit`, `customPropertiesUi`, `workflows`, headers) pass and `npm run check` succeeds.

---

## RED-4

### Branch/Worktree name
`RED-4-right-sidebar-compact-properties-section`

### Title
Add compact `▸ Properties` arrow toggle section for narrow views (`< 350px`, Right Sidebar included)

### Story
In any narrow detail container (`< 350px`, in the main view or Logseq's Right Sidebar), a horizontal pill row + Notion table icon is too cramped. The Right Sidebar is responsive like any other view: it is not compact by itself (`.latm-entity-compact` does not trigger the compact form).

Update `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`, and `src/styles.ts` so that below `350px` container width (and only then):
- The Default-width built-in pills row and Notion-table icon toggle are hidden.
- A clean `▸ Properties` / `▾ Properties` full-width arrow toggle section renders directly above the Tasks/Subtasks section inside the subtle header card.
- When collapsed (default), **all** properties (both built-in and custom) are collapsed inside `▸ Properties`.
- When expanded, it reveals the unified single-column Notion table (`RED-2`) with compact spacing (narrower ~`96px` label column) and the `+ N empty` / `Hide N empty` toggle.
- Toggling `▸ Properties` updates the entity's persisted `propsExpanded` state (`RED-2`).
- The breadcrumb bar keeps the `(i)` Info popover button beside `•••`, with compact header padding and 18px title typography.

### Acceptance Criteria
- In containers `< 350px` wide (main view or Right Sidebar), no Notion-table icon or built-in pills row is shown; `▸ Properties` renders directly above Tasks/Subtasks.
- Expanding `▸ Properties` renders all built-in and custom properties in the unified single-column Notion table with compact spacing; collapsing hides all of them.
- Clicking `▸ Properties` persists `propsExpanded` and keeps all interactive property dialogs/editors and `(i)` Info popover working cleanly inside `#right-sidebar`.
- `npm run check` passes with jsdom coverage for compact/sidebar property toggling.

---

## RED-5

### Branch/Worktree name
`RED-5-tasks-subtasks-section-redesign`

### Title
Redesign Tasks and Subtasks sections with progress bar, compact Search/Display toolbar, scroll cap, and Sidebar single-line header

### Story
Project Tasks and Task Subtasks sections currently take too much vertical chrome (separate multi-control toolbar, per-group quick-add footer rows, unbounded list height pushing Logseq Notes off-screen) and wrap awkwardly in the Right Sidebar.

Redesign the Tasks section (`src/ui/projectHeader.ts`), Subtasks section (`src/ui/taskHeader.ts`), `src/ui/groupedList.ts`, and `src/styles.ts`:
- **Unified toggle header (Project `Tasks` & Task `Subtasks`):**
  - Remove `(<number>)` count and `Show`/`Hide` verb from the toggle label — display only `Tasks` (Project) or `Subtasks` (Task) with chevron.
  - Remove the progress bar from the Project top identity row and place the progress bar directly adjacent to the toggle label on **both** Project and Task headers, with only **`completed / total`** (e.g., `15 / 53`, `3 / 17`) to the right of the bar (no `"tasks completed"` or `"done"` text; on Task pages hide the bar+count when `prog.allCount === 0`).
  - Ensure no `"Hub"` link appears in the Tasks/Subtasks header.
- **Single-row compact right-side controls:**
  - Always show the Add control (collapsed or expanded): existing `+ Add Task | ▾` split button on Project pages (preserving U-25 `openTaskLinkPicker`), and a `+ Add Subtask` primary button on Task pages (opening Create Task modal pre-filled with `parentTask: task.originalName` and `project: task.project`).
  - When expanded, show beside Add:
    - Expandable **Search (`🔍`)** icon button that toggles an inline filter input row directly below the header (filtering Project tasks or Task subtasks live; closing/clearing resets search cleanly).
    - Consolidated **`Display`** button opening an anchored popover (registered in `POPOVER_KEYS`, replacing the separate Group/Sort/Show Completed toolbar row):
      - **Project pages:** `Group` (`Status`, `Status Group`, `Priority`, `None`), `Sort` (reusing `renderSortOptionsSection` and `viewSorts` persistence), and `Show Completed` checkbox/toggle.
      - **Task pages:** `Show Completed` checkbox/toggle (preserving nested subtask hierarchy and `custom` manual order).
- **Drop per-group quick-add footer rows on detail pages:**
  - Add an option on `GroupedListOptions` (e.g. `hideQuickAddRows?: boolean`, default `false` so Tasks Hub is unchanged) and enable it in `projectHeader.ts` and `taskHeader.ts` so embedded lists omit `+ Add task to <Group>...` and `Add subtask...` footer rows while keeping group-header `+` buttons on Project groups.
- **Bounded scroll height & scroll shadows:**
  - Cap the expanded Tasks/Subtasks list container (`max-height` ~ `270px`–`320px`, `overflow-y: auto`) so Logseq Notes stay immediately visible below across all widths.
  - Attach `bindScrollShadows` (`src/ui/scrollShadows.ts`), calling `update()` after list re-renders and registering `destroy()` in header controller teardown. Ensure drag-to-reorder still works smoothly inside the scrollable container.
- **Strict single-line rule in the compact layout (`< 350px`):**
  - The Tasks/Subtasks header row must **never wrap** onto a second line (whether collapsed or expanded): use a narrower progress track (~`44px`) and icon-only Search, Display, and `+` controls (keeping the split chevron on Project).

### Acceptance Criteria
- Project identity row no longer renders a progress bar; both Project `Tasks` and Task `Subtasks` toggle headers render `<chevron> Tasks|Subtasks` + progress bar + `completed / total` (without `(<number>)`, `"tasks completed"`, `"done"`, or any Hub link).
- Expanding either section reveals Search (`🔍`), consolidated `Display` popover (Project: Group/Sort/Show Completed; Task: Show Completed), and keeps `+ Add Task | ▾` / `+ Add Subtask` available in both collapsed and expanded states.
- Embedded Project and Task lists no longer render `.latm-quick-add-row` footers (Tasks Hub retains them), while Project group headers keep their `+` buttons.
- Expanded Tasks/Subtasks lists are height-capped with `bindScrollShadows` edge indicators (cleaned up on re-render/unmount) and working drag-to-reorder.
- At `< 350px`, the Tasks/Subtasks header stays strictly single-line in both collapsed and expanded states.
- Unit/jsdom tests cover the new controls, Display popovers, subtask filtering/show-completed, and scroll shadow cleanup; `npm run check` passes.

---

## RED-6

### Branch/Worktree name
`RED-6-wide-two-column-sticky-right-rail`

### Title
Implement Wide (`>= 860px`) auto-widened layout and non-destructive Two-Column Sticky Right Rail

### Story
On wide main-view panes (`>= 860px`), Task and Project detail pages should move properties and details into a sticky right inspector rail so the left column gives immediate focus to the title, Tasks/Subtasks, and Logseq Notes.

Update `src/host/pageViews.ts`, `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`, and `src/styles.ts`:
- **Auto-widen main entity container:**
  - When a Task or Project detail view mounts in the main view, apply scoped host classes (e.g., `latm-entity-main-container` on `#main-content-container` and `latm-entity-page` on `.page`, removed in `unmountMain()` and `destroy()`) that widen `.cp__sidebar-main-content` to `max-width: min(1200px, 100%)` (and `100%` in Logseq Wide Mode `.ls-wide-mode` / `.is-wide-mode` / `.wide`), mirroring `.latm-hub-main-container`.
  - Never apply wide-rail layout or widening to Right Sidebar items (`.latm-entity-compact`).
- **Non-destructive sibling Right Rail mount (`pageViews.ts`):**
  - Mount a sibling `<aside data-latm-mount="entity-rail" class="forbid-edit latm-entity-rail">` directly inside `.page` (main view only; removed in `unmountMain()` and `destroy()`). **Never** move, wrap, or reparent `.page-blocks-inner`, `.references`, or any React-owned Logseq DOM node.
  - Render into the rail on the same `store.version` cadence as the detail view (zero DOM churn on unchanged scans; clean up any resources on re-render/unmount; keep entity rename re-keying intact).
  - Rail contents:
    - **Properties** section: always-visible unified single-column Notion table (`RED-2`, built-in in exact order + custom properties + `+ N empty` / `Hide N empty` toggle).
    - **Details** section: `Created`, `Edited`, `Last changed` (`status-changed`), and `Clones` (clickable source ticket pill via `store.getLiveEntity` or non-clickable pill if missing; omitted when not a clone).
- **Responsive Two-Column Grid at `>= 860px` (`styles.ts`):**
  - At container width `>= 860px`:
    - `.latm-entity-page` uses a 2-column CSS Grid (`grid-template-columns: minmax(0, 1fr) 295px; column-gap: 28px; align-items: start;`).
    - All non-rail direct children of `.latm-entity-page` (`.relative` containing header + `.page-blocks-inner` + `.add-block`, `[data-latm-mount="status-history"]`, `.references`) flow in column 1 (`grid-column: 1; min-width: 0;`).
    - `[data-latm-mount="entity-rail"]` occupies column 2 (`grid-column: 2; grid-row: 1 / span 20; position: sticky; top: 16px;`) with a subtle left border and padding, remaining sticky while scrolling `#main-content-container`.
    - Left header switches to a borderless flat style (no card border/background, bottom divider only), hides the `(i)` Info icon and inline Properties section, and stacks `Breadcrumb (•••) → Title → Tasks/Subtasks` directly above `.page-blocks-inner` (Logseq Notes) → `Status Change History` → Linked References.
  - Below `860px` (e.g. narrow main window or split pane), the rail hides (`display: none`), `.latm-entity-page` reverts to single-column, and the header automatically displays the Default (`350px–859px`) or Compact (`< 350px`) layout.

### Acceptance Criteria
- Opening a Task or Project page in a wide main window (`>= 860px`) renders the Two-Column Rail layout automatically without requiring Logseq Wide Mode, and without reparenting `.page-blocks-inner` or `.references`.
- Left column stacks borderless header (`Breadcrumb (•••, no (i)) → Title → Tasks/Subtasks`) → Logseq Notes → `Status Change History` → Linked References; right rail stays sticky while scrolling and displays always-visible Properties table + Details (`Created`, `Edited`, `Last changed`, `Clones`).
- Resizing the main pane below `860px` cleanly transitions to the Default (`350px–859px`) or Compact (`< 350px`) header card layout with `(i)` Info popover and hides the right rail.
- Navigating away, switching graphs, renaming the entity, or unloading the plugin cleanly removes `[data-latm-mount="entity-rail"]` and all added host classes (`latm-entity-main-container`, `latm-entity-page`).
- Unit/jsdom tests in `pageViews.test.ts` cover rail mounting, non-destructive placement, rename survival, zero-churn sync, and cleanup; `npm run check` passes.

---

## RED-7

### Branch/Worktree name
`RED-7-responsive-polish-cleanup-and-docs`

### Title
Verify cross-breakpoint polish, unload/graph-switch hygiene, and sync documentation

### Story
Complete the Task & Project detail page redesign with an end-to-end polish, hygiene audit, and documentation update across `logseq-advanced-task-manager/`.

- **Cross-breakpoint & interaction polish:**
  - Verify `headerLabelsFit` cleanly re-fits single-line labels when transitioning between Wide (`>= 860px`), Default (`350px–859px`), and Compact (`< 350px`) widths, and that no ResizeObserver or ScrollShadows listener leaks across re-renders or unmounts.
  - Verify light and dark Logseq theme contrast (`--ls-*` variables with fallbacks) across subtle header card, borderless wide header, unified Notion table rows/dividers, `(i)` Info popover, Display popover, and sticky right rail.
  - Verify inline title editing (`titleEditGuard.ts`), single-write Block 1 undo/redo, F1.6 filter/open actions, U-43 unmapped properties, and keyboard navigation (`ListNavigation` / `Esc` popover precedence) have no regressions across all 3 layouts.
  - Verify `PageViewsManager.destroy()`, `resetForGraphChange()`, and `closeAllPopovers()` clean up every new mount, popover key, controller, and host CSS class.
- **Documentation sync:**
  - Update `logseq-advanced-task-manager/AGENTS.md` to reflect the redesigned detail page architecture (`entity-rail` mount, `latm-entity-main-container` / `latm-entity-page`, Block 1 `propsExpanded`, consolidated `(i)` Info popover, unified properties table, Display popover, and removal of `customPropertiesLayout` and `.latm-timestamps-row`).
  - Update `logseq-advanced-task-manager/README.md` (and `REQUIREMENTS.md` if applicable) so user-facing documentation accurately describes the responsive Wide / Default / Sidebar detail layouts, `(i)` Info popover, and Tasks/Subtasks toolbar.

### Acceptance Criteria
- Automated tests cover unload (`destroy()`), graph-switch (`resetForGraphChange()`), and cross-breakpoint controller cleanup with zero lingering mounts, host classes, or open popovers.
- `AGENTS.md`, `README.md`, and `REQUIREMENTS.md` accurately match the shipped implementation with no stale references to `customPropertiesLayout` or `.latm-timestamps-row`.
- Full `npm run check` (`typecheck`, `lint`, `test`, `build`) passes cleanly.
