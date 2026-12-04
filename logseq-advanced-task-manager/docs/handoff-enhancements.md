# Agentic Handoff: Enhancements & Polish (`logseq-advanced-task-manager`)

> **Scope:** `logseq-advanced-task-manager/` only.
> **Required Reading Before Starting Any Ticket:**
> 1. Root [`AGENTS.md`](../../AGENTS.md) (especially Section 2 cross-platform graph state rules, Section 6 Git Guardrails, Section 8 `TASK_ID` naming conventions).
> 2. Sub-project [`AGENTS.md`](../AGENTS.md) (pure `src/model/`, cross-realm DOM helpers, `latm-hub-view` debounced writes, popover registration in `popoverManager.ts`, `npm run check`, `npm run build:qa`).
>
> **Standard Verification Gate (every ticket):**
> - Keep domain logic pure in `src/model/` (zero `@logseq/libs` or DOM imports).
> - Add or update Vitest unit/jsdom tests in `src/__tests__/`.
> - Run `npm run check` (`typecheck`, `lint`, `test`, `build`) inside `logseq-advanced-task-manager/`.
> - Build `npm run build:qa` (or `npm run build`) when ready for manual Logseq OG smoke testing.

---

## Execution Order & Wave Plan

| Wave | Ticket ID | Title | Primary Layer(s) |
| --- | --- | --- | --- |
| **Wave 1** | `E1.6` | Fix inline new-task input text contrast when interacting | `src/styles.ts`, `src/ui/groupedList.ts` |
| **Wave 1** | `E1.2` | Date picker year selector, unified Promote picker, and `DD MMM` format | `src/ui/datePicker.ts`, `src/ui/modals.ts`, `src/model/dates.ts` |
| **Wave 1** | `E1.1` | Persist subtask expanded/collapsed state on Tasks Hub across sessions | `src/model/hubViewState.ts`, `src/host/pageViews.ts`, `src/ui/groupedList.ts` |
| **Wave 2** | `E1.3` | Shared project progress bar component + striped active segment & breakdown | `src/model/hierarchy.ts`, `src/ui/progressBar.ts` (new), `src/ui/*` |
| **Wave 2** | `E1.4` | Faster empty-state load & inline task/project creation when none exist | `src/data/hydration.ts`, `src/ui/tasksHub.ts` |
| **Wave 2** | `E1.5` | Better-organized Project picker dialog (grouping, recency, show-closed toggle) | `src/ui/pickers.ts`, `src/model/query.ts` |

---

## Enhancement Specifications

### `E1.1` — Persist Subtask Expanded/Collapsed State Across Sessions

- **Branch / Session:** `E1-1-persist-subtask-expanded-state` / `E1.1 - Persist subtask expanded state across sessions`
- **Goal:**
  Maintain the expanded/collapsed state of subtask disclosure chevrons on Tasks Hub between sessions.
- **Current Behavior:**
  `hubState.expandedSubtasks` (`Set<string>`) in `src/host/pageViews.ts:138` is held in memory only (keyed by `task.lowerName`) and resets to empty on reload/graph switch.
- **Key Codebase Touchpoints:**
  - `src/model/types.ts`, `src/model/hubViewState.ts`, `src/model/views.ts` (`PersistedHubViewState` in `<!-- latm-hub-view: ... -->`)
  - `src/model/graphState.ts` (`buildDeleteCleanupGraphStatePatch` — prune deleted task ticket IDs from persisted expanded list)
  - `src/host/pageViews.ts` (hydrate/serialize `expandedSubtasks`, prune on `pruneDeletedEntityFromHubs`)
  - `src/ui/groupedList.ts` & `src/ui/tasksHub.ts` (trigger `onHubViewStateChanged` when toggling a subtask chevron)
- **Implementation Notes:**
  - Store **immutable task ticket IDs** (e.g., `expandedSubtasks: string[]` containing `'T-42'`) in `latm-hub-view`—never page names or `[[wiki-links]]`—so expanded state survives task renames and stays clean on delete.
  - Cap or deduplicate the persisted list cleanly on sanitize; keep writes routed through the existing 500ms debounced `scheduleHubViewWrite` (never rewriting `latm-state`).
  - Keep forced-expanded context rows (from `buildFilteredTaskTree`) independent of the persisted user toggle set.
- **Acceptance Criteria:**
  - Expanding or collapsing a parent task's subtasks on Tasks Hub persists across Logseq restarts and graph switches.
  - Renaming or deleting a task does not break or leak stale entries in `latm-hub-view`.
  - Unit tests in `src/__tests__/views.test.ts` and `src/__tests__/tasksHub.test.ts`; `npm run check` passes.

---

### `E1.2` — Date Picker Upgrades & Day-First Short Date Display

- **Branch / Session:** `E1-2-date-picker-year-promote-day-first` / `E1.2 - Date picker year selector, Promote picker, and DD MMM format`
- **Goal:**
  Three related date picker and date display improvements bundled cleanly:
  1. **Year picker in Date Picker (`src/ui/datePicker.ts`):**
     - Add an intuitive year selector in `.latm-dp-cal-header` (e.g., clickable month/year header or compact `<select>` / prev-next year buttons / year grid toggle) so users can jump years without clicking "next month" 12+ times.
     - Ensure all interactions stop propagation (`stopEvents`), stay keyboard-accessible (`Escape` closes), and don't trigger Logseq outliner interference.
  2. **Unified Date Picker in "Promote to Task" modal (`src/ui/modals.ts`):**
     - Update the Scheduled / Due date fields in the "Promote to Task" modal to use the exact same `openDatePicker` component used in `taskHeader.ts`, `projectHeader.ts`, and `tasksHub.ts` (respecting `popoverManager.ts` so `Escape` closes the date picker before the modal!).
  3. **Locale-aware `DD MMM` short date display (`src/model/dates.ts`):**
     - In `formatShortDateDisplay(rawDate, today, dateFormat)` (`src/model/dates.ts:483-503`), check `isDayFirstDateFormat(dateFormat)`:
       - When day-first is `true`: format same-year dates as `DD MMM` (e.g., `5 Dec` or `05 Dec` — match clean short style: `5 Dec` / `5 Dec 2026`).
       - When day-first is `false`: keep `Dec 5` / `Dec 5, 2026`.
     - Audit all call sites of `formatShortDateDisplay` to confirm `store.dateFormat` is passed everywhere.
- **Key Codebase Touchpoints:**
  - `src/ui/datePicker.ts`, `src/styles.ts`
  - `src/ui/modals.ts` (Promote to Task modal)
  - `src/model/dates.ts` (`formatShortDateDisplay`, `isDayFirstDateFormat`)
  - `src/__tests__/dates.test.ts`, `src/__tests__/dateFormats.test.ts`, `src/__tests__/modals.test.ts`
- **Acceptance Criteria:**
  - Users can directly pick/change the year in `openDatePicker`.
  - "Promote to Task" modal uses `openDatePicker` for Scheduled and Due dates, and `Escape` closes the date picker before closing the modal.
  - Day-first `preferredDateFormat` graphs display `DD MMM` (and `DD MMM YYYY` for other years) everywhere short dates are rendered.
  - Unit & jsdom tests cover all three parts; `npm run check` passes.

---

### `E1.3` — Shared Project Progress Bar Component + Striped Active Segment & Breakdown

- **Branch / Session:** `E1-3-shared-project-progress-bar-active-stripe` / `E1.3 - Shared project progress bar with active stripe and breakdown`
- **Goal:**
  1. **Refactor / Cleanup:** Extract a single shared progress bar UI component (e.g., `src/ui/progressBar.ts`) to replace the duplicated `.latm-progress-track` / `.latm-progress-fill` markup currently reimplemented across `src/ui/groupedList.ts`, `src/ui/tasksHub.ts`, and `src/ui/projectHeader.ts`.
  2. **Striped Active Segment:** Enhance the progress bar to visually distinguish:
     - **Completed (closed, excluding canceled):** solid fill segment.
     - **Active (in-progress):** diagonal-striped fill segment immediately following the completed segment.
     - **Backlog / remaining:** unfilled track.
  3. **Project Status Breakdown Label:**
     - Extend `ProjectProgress` in `src/model/hierarchy.ts` (`buildProjectProgressMap`, `getProjectProgress`) to expose `backlog`, `active`, `completed`, and `total` (excluding `canceled`), plus `completedPercent` and `activePercent`.
     - On the Projects page / project header (and as tooltip/compact text in Hub rows), display the breakdown clearly (e.g., `N backlog · M active · L closed` — confirm exact copy/compactness for narrow views vs project detail header).
- **Key Codebase Touchpoints:**
  - `src/model/hierarchy.ts` (`buildProjectProgressMap`, `getProjectProgress`)
  - `src/ui/progressBar.ts` (new shared component)
  - `src/ui/groupedList.ts`, `src/ui/tasksHub.ts`, `src/ui/projectHeader.ts` (replace duplicated bar DOM with `createProjectProgressBar`)
  - `src/styles.ts` (`.latm-progress-track`, `.latm-progress-fill`, `.latm-progress-fill-active` diagonal stripe CSS using theme-aware variables)
  - `src/__tests__/hierarchy.test.ts`
- **Acceptance Criteria:**
  - Only one shared progress bar component renders project progress bars across the entire plugin.
  - Completed tasks render solid fill, active tasks render a striped segment, and canceled tasks remain excluded from totals/percentages.
  - Project page/header shows the `backlog / active / closed` breakdown cleanly in light and dark themes.
  - Unit tests in `src/__tests__/hierarchy.test.ts` verify `backlog`, `active`, `completed`, and percentage math; `npm run check` passes.

---

### `E1.4` — Faster Empty-State Load & Inline Creation When No Tasks/Projects Exist

- **Branch / Session:** `E1-4-faster-empty-state-and-inline-create` / `E1.4 - Faster empty-state load and inline creation`
- **Goal:**
  1. Eliminate the multi-second "Loading" delay when opening Tasks Hub in a graph that has 0 tasks and/or 0 projects.
  2. Replace the dead empty-state interface with an interactive inline creation row/input so users can immediately type and create their first Task or Project right inside the empty view.
- **Key Codebase Touchpoints:**
  - `src/data/hydration.ts` (`GraphHydrationController` — inspect why empty graphs linger in a loading/retry state after `getAllPages()` already succeeded with 0 entity pages)
  - `src/data/store.ts` (`isHydrated`, `hasSettledGraphState`)
  - `src/ui/tasksHub.ts` (empty-state rendering for both Tasks pane and Projects pane; reuse inline quick-add component/styling)
  - `src/__tests__/hydration.test.ts`, `src/__tests__/tasksHub.test.ts`
- **Implementation Notes:**
  - Distinguish between "Logseq hasn't returned pages yet / graph still indexing" vs "Logseq returned valid pages and 0 of them are Tasks/Projects" — settle immediately in the latter case so the loading spinner disappears right away.
  - In the empty state (0 tasks or 0 projects), render an inline quick-add input (press `Enter` to create) alongside a friendly prompt, rather than a dead static message.
- **Acceptance Criteria:**
  - Opening Tasks Hub on a graph with 0 tasks/projects transitions out of "Loading" immediately once initial `getAllPages()` resolves.
  - Users can create their first Task or Project directly inline from the empty state.
  - Tests in `src/__tests__/hydration.test.ts` and `src/__tests__/tasksHub.test.ts` cover empty-graph fast settle and inline creation; `npm run check` passes.

---

### `E1.5` — Better-Organized Project Picker Dialog

- **Branch / Session:** `E1-5-organized-project-picker-dialog` / `E1.5 - Improve Project picker dialog organization`
- **Goal:**
  Make the Project picker dialog (`openProjectPicker`) clean, scannable, and free of closed-project noise as the number of projects grows.
- **Key Codebase Touchpoints:**
  - `src/ui/pickers.ts` (`openProjectPicker`)
  - `src/model/query.ts` (pure helper to organize/filter/sort picker projects by status group & recency)
  - `src/styles.ts` (popover section headers + "Show closed" footer toggle)
  - `src/__tests__/query.test.ts`, `src/__tests__/uiPrimitives.test.ts`
- **Requirements:**
  1. **Smart Grouping & Sorting:**
     - Group projects by status group (e.g., **Active / In Progress** first, then **Backlog / Planned**, and **Closed** last when shown) and sort within each group by **recency** (`edited` timestamp descending, falling back to `created` / title — note: benefits from `F1.1` ISO timestamps if completed first, and must pass `store.dateFormat` for legacy timestamps).
     - Keep the currently assigned project clearly highlighted/accessible even if closed.
  2. **Closed Projects Toggle:**
     - Hide closed/completed/canceled projects by default to prevent noise.
     - Provide a compact **"Show closed (N)"** toggle in the picker footer/header.
     - When the user types a search query, consider either matching closed projects under a subtle "Closed" section or clearly indicating closed matches so users can always find any project.
  3. Preserve inline "+ Create project" and "No Project" clear actions.
- **Acceptance Criteria:**
  - Picker shows active/open projects first, ordered cleanly by status group and recency.
  - Closed projects are hidden by default and revealable via a toggle.
  - Pure ordering/filtering helper tested in `src/__tests__/query.test.ts`; `npm run check` passes.

---

### `E1.6` — Inline New-Task Input Text Contrast

- **Branch / Session:** `E1-6-inline-new-task-text-contrast` / `E1.6 - Improve inline new-task input text contrast`
- **Goal:**
  Ensure the inline "New task" / quick-add text renders at full primary contrast (black in light theme / `--ls-primary-text-color`) while the user is interacting with or typing in it, keeping low opacity only for the idle/placeholder state before interaction.
- **Key Codebase Touchpoints:**
  - `src/styles.ts` (`.latm-quick-add-*`, `.latm-inline-add-*`, `.latm-quick-add-input::placeholder`)
  - `src/ui/groupedList.ts` & `src/ui/tasksHub.ts` (verify any wrapper opacity applied to the idle quick-add row is removed on `:focus-within` / `:focus` / non-empty input)
- **Acceptance Criteria:**
  - Before interaction, the inline "New task" affordance stays subtle/low-opacity.
  - On focus / while typing, the input text uses full opacity and `--ls-primary-text-color` (crisp black in light theme, crisp light text in dark theme).
  - Verified in both light and dark themes; `npm run check` passes.
