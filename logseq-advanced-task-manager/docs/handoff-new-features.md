# Agentic Handoff: New Features (`logseq-advanced-task-manager`)

> **Scope:** `logseq-advanced-task-manager/` only.
> **Required Reading Before Starting Any Ticket:**
> 1. Root [`AGENTS.md`](../../AGENTS.md) (especially Section 2 cross-platform graph state rules, Section 6 Git Guardrails, Section 8 `TASK_ID` naming conventions).
> 2. Sub-project [`AGENTS.md`](../AGENTS.md) (Block 1 property contracts, `latm-state` vs `latm-hub-view` split, `stringifyForHtmlComment` escaping, 3-way `mergeGraphStateForWrite`, pure `src/model/`, `npm run check`, `npm run build:qa`).
>
> **Core Architectural Rules (apply to all features below):**
> - **Pure model layer:** All parsing, formatting, sorting, filtering, schema validation, and state merging belong in `src/model/` with zero `@logseq/libs` or DOM imports.
> - **Graph-scoped vs. machine-local state:** Anything that travels with a graph or affects Markdown serialization belongs in `[[Tasks]]` (`latm-state` for durable config/schemas/views/sorts; `latm-hub-view` for ephemeral Hub session state). Never store `[[wiki-links]]` inside JSON metadata comments.
> - **Preserve backward compatibility:** Existing graphs without new fields must load cleanly with sensible defaults and without destructive migrations.
> - **Verification Gate:** `npm run check` (`typecheck`, `lint`, `test`, `build`) passing + updated `README.md` / `AGENTS.md` when contracts or settings change.

---

## Execution Order & Dependencies

| Wave | Ticket ID | Title | Key Dependencies / Interactions |
| --- | --- | --- | --- |
| **Wave 1** | `F1.1` | Configurable ISO 8601 Timestamps & Journal-Linked Audit Dates | Foundational for accurate timestamp sorting (used by `E1.5` project recency sort) |
| **Wave 1** | `F1.3` | Label Color Customization (Menu & Settings) | Low risk; `labelColors` already exists in `latm-state` |
| **Wave 2** | `F1.4` | Custom (Manual) Sorting in Projects View | Reuses the Tasks Block 1 manual-order mechanism + `sortUi.ts` reorder handling |
| **Wave 2** | `F1.5` | Default View & Session View Persistence Setting | Coordinates with `E1.1` (both touch `latm-hub-view` and Hub initialization) |
| **Wave 3** | `F1.2` | Custom Properties Support for Tasks & Projects | Largest feature; requires brief upfront schema/UX alignment before coding |
| **Wave 3** | `F1.7` | Unified Drag-and-Drop Reorder Engine (Tasks & Projects) | After `F1.4`; behavior-neutral refactor of `groupedList.ts` drag + `projectReorder.ts` |

---

## Feature Specifications

### `F1.1` — Configurable ISO 8601 Timestamps & Journal-Linked Audit Dates

- **Branch / Session:** `F1-1-iso8601-timestamps-and-journal-audit-dates` / `F1.1 - Configurable ISO 8601 timestamps and journal-linked audit dates`
- **Goal:**
  Add support for storing audit and history timestamps in **ISO 8601 format with milliseconds and local timezone offset** (`YYYY-MM-DDTHH:mm:ss.SSS±HH:MM`) for accurate sorting, filtering, and format-independence, controlled by two new settings.
- **Requirements:**
  1. **Keep Journal-Integrated Dates Unchanged:**
     - Task `scheduled::`, `due::` and Project `start-date::`, `target-date::` **must continue** using Logseq's `[[<Journal Date>]]` format (`preferredDateFormat`) for native journal integration.
  2. **ISO 8601 Storage for All Other Timestamps:**
     - Applies to Block 1 properties (`created::`, `edited::`, `status-changed::`) and `latm-status-history` (`entries[].at`).
     - When ISO 8601 mode is enabled, write timestamps as **ISO 8601 with milliseconds and local offset**, e.g.: `2026-12-02T15:26:54.123-05:00`.
     - **Sorting & filtering:** Parse ISO 8601 values to exact epoch milliseconds (`Date.parse`) for comparison/sorting. Maintain backward-compatible parsing for existing graphs containing legacy `<preferredDateFormat> HH:mm` (and journal-linked `[[...]] HH:mm`) timestamps.
  3. **Display Rule for ISO 8601 Timestamps:**
     - When rendering an ISO 8601 timestamp in the UI, display the **original recorded date and wall-clock time** from the stored string (preserving its original offset/time of entry), **not** converted to the user's current local timezone.
     - Format the rendered date/time cleanly for humans (using the graph's `preferredDateFormat` + `HH:mm`).
  4. **Two New Settings (Graph-Scoped in `latm-state`):**
     - *Persistence choice:* Store both in `latm-state` (`GraphState`) because they govern what gets written into Markdown files across machines. Update `mergeGraphStateForWrite` and `sanitizeGraphState` accordingly.
     - **`useIsoTimestamps`** (boolean):
       - Description: *"Use ISO 8601 timestamps for better sorting and filtering. If disabled, uses Logseq's default date format."*
       - Controls whether newly written `created`, `edited`, `status-changed`, and `latm-status-history` timestamps use ISO 8601 (`YYYY-MM-DDTHH:mm:ss.SSS±HH:MM`) or Logseq's `<preferredDateFormat> HH:mm`.
     - **`linkAuditDatesToJournal`** (boolean — default date format only):
       - Applies **only** when `useIsoTimestamps` is disabled.
       - When enabled, format `created::` and `edited::` with the date wrapped as a journal wiki-link (e.g., `[[Dec 2nd, 2026]] 15:26`).
       - Must have no effect (and be clearly disabled/annotated in Settings UI) when ISO 8601 mode is enabled.
       - **Critical rule:** Never write `[[...]]` wiki-links into `<!-- latm-status-history: ... -->` JSON comments (per workspace/plugin rules to avoid phantom backlinks).
- **Key Codebase Touchpoints:**
  - `src/model/dates.ts` (ISO formatting with local offset, ISO parsing to epoch ms, original-wall-clock extraction & display formatting, mixed ISO + legacy + journal-linked parsing/comparison)
  - `src/model/graphState.ts`, `src/model/types.ts` (two new fields + defaults + 3-way merge)
  - `src/data/mutations.ts`, `src/data/statusHistory.ts` (use configured timestamp formatter for `created`, `edited`, `status-changed`, and status history `at`)
  - `src/ui/settingsDrawer.ts` (UI controls for both settings; disable/annotate journal-link toggle when ISO mode is enabled)
  - `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`, `src/ui/statusHistory.ts`, `src/ui/groupedList.ts` (render timestamps via original-wall-clock display helper)
- **Acceptance Criteria:**
  - Existing legacy timestamps continue to parse, sort, and render without migration.
  - Vitest unit tests cover ISO formatting, original-offset rendering independent of local timezone, mixed ISO + legacy + journal-linked sorting, and both settings (including ensuring `latm-status-history` never contains `[[...]]`).
  - `npm run check` passes.

---

### `F1.2` — Custom Properties Support for Tasks & Projects

- **Branch / Session:** `F1-2-custom-properties-support` / `F1.2 - Add custom properties support for Tasks and Projects`
- **Goal:**
  Allow users to define and manage custom properties on Tasks and Projects, stored natively in Block 1 Markdown properties (`<prop-key>:: <value>`) so data stays 100% portable in Logseq OG.
- **Pre-Implementation Alignment Note:**
  Because this is a significant architectural addition, pause briefly at the start of the ticket to confirm with the user (if not already decided):
  - Supported property types for v1 (recommended: `text`, `number`, `select`, `multi-select`, `date`, `checkbox`, `page-link`).
  - Whether custom properties appear in Tasks Hub columns/filters/sorting in v1 or start in Detail Headers + Settings (and Hub display/filter in v1 or v1.1).
  - Reserved property keys that cannot be overridden (`status`, `project`, `priority`, `scheduled`, `due`, `parent-task`, `labels`, `start-date`, `target-date`, `created`, `edited`, `status-changed`).
- **Architecture & Key Codebase Touchpoints:**
  - **Schema in `latm-state`** (`src/model/types.ts`, `src/model/graphState.ts`):
    - Add `customProperties: CustomPropertyDef[]` (each with `id`/normalized `key`, `label`, `type`, `appliesTo: 'task' | 'project' | 'both'`, optional `options` for select/multi-select with colors, `showInHub?: boolean`).
    - 3-way merge by `id`/`key` in `mergeGraphStateForWrite`.
  - **Block 1 Parsing & Patching** (`src/model/properties.ts`, `src/data/store.ts`, `src/data/mutations.ts`):
    - Preserve existing behavior: unknown/custom Block 1 properties are already preserved on write; parse defined custom property values into `entity.customProperties: Record<string, CustomPropertyValue>` during store hydration/refresh.
    - Add `updateCustomProperty` support in `EntityMutations` (updating `edited::`, respecting `store.graphEpoch`).
  - **UI Surfaces:**
    - `src/ui/settingsDrawer.ts`: Manage Custom Properties section (add/edit/reorder/delete definitions, key validation against reserved keys).
    - `src/ui/taskHeader.ts` & `src/ui/projectHeader.ts`: Render custom property rows with type-appropriate editors (reusing `openDatePicker`, `PageAutocompleteController`, popover pickers).
    - `src/ui/tasksHub.ts` / `src/ui/groupedList.ts` / `src/model/query.ts`: Optional display pills/columns, filtering, and sorting by custom properties.
- **Acceptance Criteria:**
  - Custom properties round-trip cleanly through native Block 1 Markdown (`key:: value`) without disturbing built-in or unmanaged user properties.
  - Deleting a custom property definition removes it from the UI schema without destructively wiping existing Markdown lines across the graph (or offers an explicit opt-in cleanup).
  - Pure model tests for schema sanitization, 3-way merge, Block 1 parsing/patching, and filtering/sorting; `npm run check` passes.

---

### `F1.3` — Label Color Customization (Menu & Settings)

- **Branch / Session:** `F1-3-label-color-customization` / `F1.3 - Add label color customization in menu and settings`
- **Goal:**
  Allow users to customize colors for labels via both an inline menu (e.g., label picker popover / label pill context menu) and the Settings drawer.
- **Existing Foundation:**
  - `labelColors: Record<string, string>` is **already** persisted in `latm-state` (`src/model/graphState.ts`) with 3-way per-key merge, and `getLabelColor(label, settings)` already exists in `src/model/workflows.ts`!
- **Key Codebase Touchpoints:**
  - `src/ui/pickers.ts` (`openLabelPicker`: add a color swatch button / menu action on each label row to open a compact color picker popover without closing the label workflow).
  - `src/ui/settingsDrawer.ts` (add a **Labels** management section listing all known labels from `store.getAllLabels()` + configured `labelColors`, allowing users to pick a palette swatch or custom hex color, or reset to auto-generated default color).
  - `src/ui/iconPicker.ts` / `src/model/workflows.ts` (reuse `STATUS_COLOR_PALETTE` and color swatch UI patterns; register any new color popover in `src/ui/popoverManager.ts`).
  - `src/data/store.ts` (`updateGraphState({ labelColors: ... })`).
- **Acceptance Criteria:**
  - Users can change any label's color from both the label picker menu and Settings.
  - Changes persist in `[[Tasks]]` `latm-state` (`labelColors`) and immediately re-render label pills across Tasks Hub, Task/Project headers, and inline views.
  - Resetting a label color removes the override and falls back to the deterministic default color.
  - Unit + jsdom tests cover updating, resetting, and persisting label colors; `npm run check` passes.

---

### `F1.4` — Custom (Manual) Sorting in Projects View

- **Branch / Session:** `F1-4-custom-sorting-projects-view` / `F1.4 - Add custom manual sorting to Projects view`
- **Goal:**
  Bring the same manual/custom sort ordering supported on Tasks views to the Projects view in Tasks Hub (and Project saved views).
- **Design Note (revised during implementation):** The original plan stored per-view `manualOrder` arrays of `P-N` IDs in `latm-state`. That conflicts with the B2.6 contract in `AGENTS.md` (manual order lives in each entity's Block 1 `<!-- latm: {"order":...} -->` comment and is never persisted in `latm-state`), so Projects reuse the Tasks mechanism instead: one global fractional-index rank per project page, shared by every Projects tab and saved view.
- **Key Codebase Touchpoints:**
  - `src/model/types.ts`: `ProjectRecord.order`; `ProjectSortBy` `'default'` (the "no sort" state, labelled **Manual**) now means manual order. The persisted value is unchanged, so no migration.
  - `src/model/query.ts`: `sortProjects` `'default'` uses `sortByManualOrder` (shared with `sortTasks` `custom`: rank by code point, unranked last by ticket number); `planCustomOrderMove` plans project drops too and returns no writes for a drop that keeps the displayed order.
  - `src/data/store.ts`, `src/data/mutations.ts`: hydration reads project `order` from Block 1; `EntityMutations.updateProjectOrders` shares `updateEntityOrders` with `updateTaskOrders` (optimistic, one Block 1 `updateBlock` per moved project, no `edited::` stamp, reverted on failure).
  - `src/ui/dragReorder.ts`: drag primitives shared with the Tasks list (`createDragHandle`, `mountDropIndicator`, `setDraggingActive`).
  - `src/ui/projectReorder.ts`: pointer drag for the Projects pane table, list and card grid, bound per layout container (pane body or one group body, so drops stay within their group).
  - `src/ui/sortUi.ts`: `handleProjectListReorder` (shares the remove-sort prompt with `handleTaskListReorder`).
  - `src/ui/tasksHub.ts`: grip handles on project rows/cards and drop wiring.
- **Acceptance Criteria:**
  - Users can use **Manual** order (no sort) on the Projects pane (preset tabs and Project saved views) and drag-reorder projects in list, table and card grid; dragging a selected project moves every selected project in its group.
  - Reordering a field-sorted pane prompts to remove the sort, then switches to Manual.
  - Order persists in each project's Block 1 `latm` comment (never `latm-state`, never page names or wiki-links), surviving project renames and graph reloads; each moved project is one `Cmd+Z`.
  - Deleting a project needs no cleanup (its rank is deleted with its page); `[[Tasks]]` is never written by a reorder.
  - Tests in `src/__tests__/query.test.ts`, `timestamps.test.ts` and `projectManualOrder.test.ts`; `npm run check` passes.
- **Follow-up:** `F1.7` unifies the Tasks and Projects drag engines.

---

### `F1.5` — Default View & Session View Persistence Setting

- **Branch / Session:** `F1-5-default-view-and-session-persistence` / `F1.5 - Add default view and session view persistence setting`
- **Goal:**
  Allow users to designate a **Default view** and choose via a setting whether Tasks Hub **maintains the last view setup between sessions** or **always reloads on the Default view**.
- **Requirements:**
  1. **Set Default View:**
     - Users can mark a view (a built-in preset tab or a saved view, for Tasks and/or Projects) as the **Default view** (e.g., via the Saved Views overflow menu / tab context menu and/or Settings drawer).
     - Show a clear visual indicator (e.g., subtle star/pin/default badge) on the default view.
     - If a saved view marked as default is deleted, gracefully fall back to the built-in default preset (`active`).
  2. **Session Persistence Setting:**
     - New setting (e.g., `hubStartupMode: 'restore-last' | 'default-view'` or boolean `maintainLastHubView`, default `'restore-last'` to preserve current behavior).
     - Decide & document whether this lives in `logseq.settings` (machine/user preference) while `defaultViewId` / `defaultProjectViewId` lives in `latm-state` (graph-scoped).
     - When set to **Always reload on Default view**, opening Tasks Hub in a new session (or after graph switch/plugin load) initializes `hubState` from the designated Default view instead of `latm-hub-view`.
     - When set to **Maintain last view setup**, continue restoring from `latm-hub-view` as today.
- **Key Codebase Touchpoints:**
  - `src/model/types.ts`, `src/model/graphState.ts`, `src/model/views.ts` (store & sanitize default view IDs; handle fallback on saved-view deletion).
  - `src/main.ts` (`useSettingsSchema` if adding machine-local startup preference) & `src/ui/settingsDrawer.ts`.
  - `src/ui/savedViewsBar.ts` ("Set as default" / "Default" badge in view menu).
  - `src/host/pageViews.ts` (`hydrateHubStateFromGraph` startup selection logic).
- **Acceptance Criteria:**
  - Users can set and change the Default view from the UI.
  - Toggling the startup behavior setting reliably switches between restoring the last session's view and loading the Default view on fresh load / graph switch.
  - Deleting the saved view marked as default cleanly resets to the built-in default without errors.
  - Unit tests in `src/__tests__/views.test.ts` and `src/__tests__/pageViews.test.ts`; `npm run check` passes.

---

### `F1.7` — Unified Drag-and-Drop Reorder Engine (Tasks & Projects)

- **Branch / Session:** `F1-7-unified-drag-reorder-engine` / `F1.7 - Unify drag-and-drop reorder engine for Tasks and Projects`
- **Goal:**
  One reusable drag-to-reorder engine for every reorderable list, so drag behavior (threshold, ghost, drop line, auto-scroll, Escape/cancel, keyboard grab-move-drop, announcements, refocus) is implemented and changed in one place. Today the Tasks list engine lives as closures inside `renderGroupedList` (`src/ui/groupedList.ts`, ~900 lines) and F1.4 added a separate, smaller pointer engine for the Projects pane (`src/ui/projectReorder.ts`), sharing only `src/ui/dragReorder.ts` primitives (`createDragHandle`, `mountDropIndicator`, `setDraggingActive`).
- **Design: engine + per-list adapter:**
  - `src/ui/dragReorder.ts` exports `bindDragReorder(container, adapter, opts)` returning a cleanup. The engine owns pointer sessions (threshold, pointer capture, `pointercancel` / `lostpointercapture`, Escape, single active drag, rAF-coalesced moves), O(1) hit-testing (`elementFromPoint` with cached per-drag item lookup and rect fallback), ghost overlay (incl. `+N more`), the drop indicator (horizontal line, vertical line for grids, "inside" highlight), edge auto-scroll, keyboard grab-move-drop with aria-live announcements and post-render refocus (generalize `keyboardGrabStateByDoc` / `flushPendingKeyboardGrabFocus`), delegated handle `mousedown`/`click`/`pointerdown` handling, and document-level cleanup.
  - Lists supply a `DragAdapter<TDrop>`:
    - `items(): Array<{ key; el }>`: draggable items in display order (read once per drag; `refreshItems()` for in-place row patches).
    - `movedKeys(key)`: multi-select expansion (selected keys in display order).
    - `resolveDrop(x, y, hit)`: drop semantics or `null` (Tasks: before/after/inside, parent change, cross-group, cycle prevention via `collectForbiddenDropTargets`; Projects: before/after by vertical or, in grids, horizontal midpoint, same container only).
    - `indicatorFor(drop)`: line or inside-highlight geometry.
    - `keyboardStep(current, dir)`: next drop for an arrow key (Tasks: Left/Right nest/promote; Projects: Up/Down/Left/Right move one slot).
    - `commit(drop, movedKeys)`: Tasks → `handleTaskListReorder`; Projects → `handleProjectListReorder`.
    - `describe(key)` (optional): announcement label.
  - Generic CSS classes replace task-only drag classes: `latm-drag-source`, `latm-drag-source-secondary`, `latm-drag-ghost`, `latm-drag-kbd-grabbed` (keep visuals identical).
- **Key Codebase Touchpoints:**
  - `src/ui/dragReorder.ts`: new engine (~450–550 lines).
  - `src/ui/groupedList.ts`: replace the inline drag engine (`startPointerDrag`, drop markers, hit maps, keyboard grab, delegated drag listeners) with a task adapter (~250 lines); keep `patchGroupedList` working mid-drag (call `refreshItems()` or end the drag).
  - `src/ui/projectReorder.ts`: delete; replace with a ~60-line project adapter (e.g. in `tasksHub.ts` or `projectReorder.ts` kept as the adapter only). Projects gain ghost, auto-scroll and keyboard reordering.
  - `src/ui/sortUi.ts`: optionally fold the shared drop tail of `handleTaskListReorder` / `handleProjectListReorder` (remove-sort prompt already shared via `promptRemoveSortForReorder`; `planCustomOrderMove` → `updateTaskOrders` / `updateProjectOrders`) into one `reorderByManualRank` helper.
  - `src/styles.ts`: generic drag classes; drop the `latm-proj-item-dragging` / `latm-proj-drag-handle` special cases where the generic ones cover them.
  - `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`: verify subtask and project-task lists (which render via `renderGroupedList`) still reorder.
- **Constraints:**
  - Behavior-neutral for Tasks: no change to drop semantics, ranks written, undo granularity (one Block 1 write per moved entity), cross-group/parent mutations, or the remove-sort prompt.
  - Preserve the S6.4 hot-path guarantees: one fixed drop line on `doc.body` moved by `transform`, rAF coalescing, per-drag cached lookups, no per-move `querySelectorAll`.
  - Host-DOM rules from `AGENTS.md`: cross-realm `isHostElement` / `asHostElement`, stop `mousedown`/`click` propagation on handles, full cleanup on re-render and `logseq.beforeunload`.
  - No new dependencies.
- **Acceptance Criteria:**
  - Tasks list, Project Header task list, Task Header subtasks and Projects pane (list, table, card grid) all reorder through `bindDragReorder`; `groupedList.ts` and the Projects pane contain no pointer-session, indicator, ghost, auto-scroll or keyboard-grab code of their own.
  - Projects pane gains ghost, edge auto-scroll and keyboard grab-move-drop (Space/Enter, arrows, Escape) matching Tasks.
  - Changing a shared behavior (e.g. `DRAG_THRESHOLD_PX`, auto-scroll speed, Escape handling) requires editing only `dragReorder.ts`.
  - All existing drag tests in `src/__tests__/tasksHub.test.ts`, `rowPatching.test.ts` and `projectManualOrder.test.ts` pass unchanged (only selector/class renames allowed); new unit tests cover the engine against a fake adapter (threshold, cancel, Escape, keyboard step, refocus, cleanup on re-render).
  - `npm run perf` reorder benchmark (5k / 50k tasks) shows no regression versus `main`.
  - `npm run check` passes; `AGENTS.md` module layout updated (`dragReorder.ts` engine + adapters).
- **Suggested Sequencing:**
  1. Introduce the engine and port the Projects pane to it (small, proves the adapter API).
  2. Port the Tasks list behind the task adapter, running the existing drag tests and `npm run perf` at each step.
  3. Delete the dead inline engine code and task-only drag CSS; update `AGENTS.md`.

