# Agentic Handoff: Task Hub Performance (`logseq-advanced-task-manager`)

> **Scope:** `logseq-advanced-task-manager/` only.
> **Required Reading Before Starting Any Story:**
> 1. Root [`AGENTS.md`](../../AGENTS.md) (especially Section 2 cross-platform graph state rules, Section 6 Git Guardrails, Section 8 `TASK_ID` naming conventions).
> 2. Sub-project [`AGENTS.md`](../AGENTS.md) (pure `src/model/`, cross-realm DOM helpers, `store.batch()`, zero DOM churn, `npm run check`, `npm run build:qa`).
>
> **Standard Verification Gate (every story):**
> - Keep domain logic pure in `src/model/` (zero `@logseq/libs` or DOM imports).
> - Add or update Vitest unit/jsdom tests in `src/__tests__/` using `helpers/factories.ts` and `helpers/logseqFake.ts`.
> - Run `npm run check` (`typecheck`, `lint`, `test`, `build`) inside `logseq-advanced-task-manager/`.
> - Build `npm run build:qa` (or `npm run build`) when ready for manual Logseq OG smoke testing.

---

## Problem Summary

On a graph with 5,000 tasks (2,383 active on the Active tab), two core interactions degrade severely:

1. **Single-task status/priority change (~1s):** Every store notification tears down and rebuilds the entire Hub DOM (~2,383 rows / ~45,000 DOM nodes / ~30,000 listeners). Status changes trigger **two** full rebuilds back-to-back (`upsertLocalEntity` + `StatusHistoryStore.performPageWrite`). Every rebuild also runs an O(N) `getBoundingClientRect()` loop in `syncTicketColumnWidth()` and lacks CSS `content-visibility`.
2. **Drag-and-drop re-ordering (freeze/jank):** Every unthrottled `pointermove` runs `clearDropMarker()` across all 2,383 rows, forces synchronous layout via 2,383× `getBoundingClientRect()`, and writes inherited `--latm-drop-*` custom properties onto `.latm-grouped-list` (invalidating styles across ~45,000 descendants). Drag start/end also toggles `.latm-dragging-active *` on `<html>`/`<body>`, and multi-task drops run outside `store.batch()`.

**Target Architecture:**
- **Core (Waves 1–3, `S6.1`–`S6.5`):** Fix the drag-and-drop hot path, eliminate double re-renders on status changes, eliminate O(N) ticket-width layout reads, add CSS containment, and implement **list-level 50-row lazy loading (`IntersectionObserver`, no button)** with **Option A data-backed Select All** (selecting all logical tasks in a group even when rows below the fold are not yet mounted).
- **Optional Phase 2 (Wave 4, `S6.6`–`S6.7`):** Further reduce single-edit latency to <20ms and improve scalability on 10k–100k task graphs.

---

## Execution Order, Parallelism & Effort Matrix

| Wave | Story ID | Title | Depends On | Parallelizable With | LLM Effort | Primary Layer(s) |
| --- | --- | --- | --- | --- | --- | --- |
| **Wave 1** | `S6.1` | Decouple status-history notifications from Tasks Hub re-renders | None | `S6.2`, `S6.3` | **Medium** | `src/data/store.ts`, `src/host/pageViews.ts`, `src/main.ts` |
| **Wave 1** | `S6.2` | O(1) `syncTicketColumnWidth` & CSS `content-visibility` on task rows | None | `S6.1`, `S6.3` | **Low** | `src/ui/ticketColumn.ts`, `src/styles.ts` |
| **Wave 1** | `S6.3` | Decouple `SelectionController` logical keys from mounted DOM rows | None | `S6.1`, `S6.2` | **Low** | `src/ui/selectionController.ts` |
| **Wave 2** | `S6.4` | Fix drag-and-drop `pointermove` layout thrashing, ghost cap & drop batching | `S6.2` *(soft: `styles.ts`)* | `S6.1`, `S6.3` *(if not merged yet)* | **High** | `src/ui/groupedList.ts`, `src/styles.ts` |
| **Wave 3** | `S6.5` | List-level 50-row lazy loading (`IntersectionObserver`) + Option A Select All | `S6.3`, `S6.4` | None *(owns `groupedList.ts`)* | **High** | `src/ui/groupedList.ts`, `src/ui/tasksHub.ts` |
| **Wave 4** *(Optional)* | `S6.6` | Incremental store index updates & label rebuild skipping | `S6.1`, `S6.8` | `S6.4`, `S6.5` | **Medium** | `src/data/store.ts` |
| **Wave 4** *(Optional)* | `S6.7` | Targeted in-place row patching & delegated events for single-task edits | `S6.1`, `S6.5` | `S6.6` | **High** | `src/data/store.ts`, `src/host/pageViews.ts`, `src/ui/tasksHub.ts`, `src/ui/groupedList.ts` |

### Dependency Graph

```mermaid
flowchart LR
  S61["S6.1 Status-history notify split (Medium)"]
  S62["S6.2 Ticket width + content-visibility (Low)"]
  S63["S6.3 SelectionController logical keys (Low)"]
  S64["S6.4 Drag-and-drop hot path + batching (High)"]
  S65["S6.5 50-row lazy load + Option A Select All (High)"]
  S66["S6.6 Optional: Incremental store index + label rebuild skipping (Medium)"]
  S67["S6.7 Optional: In-place row patching + event delegation (High)"]

  S62 -.->|soft: styles.ts| S64
  S63 --> S65
  S64 --> S65
  S61 --> S66
  S68["S6.8 Fractional-index custom order"] --> S66
  S61 --> S67
  S65 --> S67
```

> **Parallel Execution Guidance:**
> - **Wave 1 (`S6.1`, `S6.2`, `S6.3`)** touch completely disjoint production files and can be dispatched to **3 agents in parallel** right away.
> - **Wave 2 (`S6.4`)** can start as soon as `S6.2` lands (or in parallel with `S6.1` + `S6.3` if `styles.ts` edits stay in separate sections).
> - **Wave 3 (`S6.5`)** must wait for both `S6.3` and `S6.4` because it builds on `SelectionController`'s logical-key API and modifies `groupedList.ts` heavily.
> - **Wave 4 (`S6.6`)** can actually run in parallel with `S6.4`/`S6.5` once `S6.1` and `S6.8` land (it reuses S6.8's `upsertLocalEntities` / `replaceInTicketIndex`); `S6.7` must wait for `S6.1` and `S6.5`.

---

## Story Specifications

### `S6.1` — Decouple Status-History Notifications from Tasks Hub Re-renders

- **Branch / Session:** `S6-1-decouple-status-history-hub-rerender` / `S6.1 - Decouple status-history notifications from Tasks Hub re-renders`
- **Depends On:** None
- **Parallelizable With:** `S6.2`, `S6.3`
- **Recommended LLM Effort:** **Medium** — Small surface area, but requires careful preservation of `store.batch()`, entity-page status history updates, and `renderedVersion` invariants.
- **Goal:**
  Prevent `StatusHistoryStore` writes/loads from triggering a full `renderTasksHub()` re-render when the Tasks Hub is mounted, eliminating the back-to-back double Hub rebuild on every task status change.
- **Current Behavior / Root Cause:**
  - `store.ts:122` wires `new StatusHistoryStore(() => this.notify())`.
  - In `mutations.ts:832-861`, a non-cascading `updateTaskFields` calls `store.upsertLocalEntity(updated)` (triggering Hub re-render #1) and then awaits `recordStatusTransition()`, which ends with `statusHistory.onChange()` → `store.notify()` (triggering Hub re-render #2).
  - The Tasks Hub does not display status history; only Task/Project entity pages render the Status Change History section (`pageViews.ts:567`).
- **Key Codebase Touchpoints:**
  - `src/data/store.ts` (`StatusHistoryStore` callback, `subscribe` / typed change topic or separate `subscribeStatusHistory`, `statusHistoryVersion` or change-reason flags in `batch()`)
  - `src/host/pageViews.ts` (`refreshMounted`, `syncStatusHistory`, `historyRenderedVersion`)
  - `src/main.ts` (`store.subscribe(...)`)
  - `src/__tests__/statusHistory.test.ts`, `src/__tests__/pageViews.test.ts`
- **Implementation Notes:**
  - Introduce a lightweight notification topic or separate history listener (e.g., `statusHistory.onChange` bumps `store.statusHistoryVersion` and notifies status-history listeners—or passes `{ entities: boolean; graphState: boolean; statusHistory: boolean }` to `store.subscribe`, coalesced inside `store.batch()`).
  - On `statusHistory`-only notifications:
    - Do **not** call `renderTasksHub()`, `inlinePills.refreshAll()`, `searchResults.refreshAll()`, or `pageIndex.invalidate()`.
    - **Do** call `pageViews.refreshStatusHistory()` (or update `syncStatusHistory` on mounted Task/Project main & sidebar views) so entity pages still transition out of their `…` loading state and show new transitions immediately.
  - Ensure `resetForGraphChange()` still notifies all subscribers as before.
- **Acceptance Criteria:**
  - Changing a task's status from the Tasks Hub triggers `renderTasksHub()` **once**, not twice.
  - Opening a Task/Project page and lazily loading its status history still updates the Status Change History section without re-rendering any mounted Sidebar Hub.
  - Changing a task's status on its entity page still updates both the header and the Status Change History section.
  - Unit/jsdom tests verify call counts; `npm run check` passes.

---

### `S6.2` — O(1) `syncTicketColumnWidth` & CSS `content-visibility` on Task Rows

- **Branch / Session:** `S6-2-ticket-column-width-and-content-visibility` / `S6.2 - O(1) ticket column width and CSS content-visibility`
- **Depends On:** None
- **Parallelizable With:** `S6.1`, `S6.3`
- **Recommended LLM Effort:** **Low** — Small, self-contained DOM measurement fix and scoped CSS rule.
- **Goal:**
  Eliminate the 2,383× `getBoundingClientRect()` forced-layout loop in `syncTicketColumnWidth()` and enable browser-native off-screen layout/paint skipping via CSS `content-visibility: auto`.
- **Current Behavior / Root Cause:**
  - `src/ui/ticketColumn.ts:19-34` loops over every `.latm-task-row-ticket` pill in the container and calls `pill.getBoundingClientRect().width` on every single one, then sets `--latm-ticket-col-width` on the container (forcing a second layout of all rows).
  - `src/styles.ts` has no `content-visibility` or `contain-intrinsic-size` on `.latm-task-row`.
- **Key Codebase Touchpoints:**
  - `src/ui/ticketColumn.ts` (`measureMaxTicketWidth`, `syncTicketColumnWidth`)
  - `src/styles.ts` (`.latm-task-row` / `.latm-task-row-table`)
  - `src/__tests__/uiPrimitives.test.ts` (or dedicated ticket column test)
- **Implementation Notes:**
  - In `measureMaxTicketWidth(container)`:
    - First loop over `.latm-task-row-ticket` reading **only** `(pill.textContent ?? '').length` (zero layout reads) to find the single element `longestPill` with maximum character length.
    - Call `getBoundingClientRect().width` (fallback `offsetWidth`) on **only `longestPill`** (1 layout read instead of 2,383).
    - Keep the existing `max(34px, calc(${maxChars}ch + 12px))` detached/jsdom fallback and `requestAnimationFrame` re-measure (which now also measures only 1 pill).
    - Skip `style.setProperty('--latm-ticket-col-width', ...)` if the computed value is unchanged from the current inline property value.
  - In `src/styles.ts`:
    - Add `content-visibility: auto; contain-intrinsic-size: auto 34px;` (match actual row height in list and table modes) on `.latm-task-row`.
    - Verify no clipped popovers, focus outlines, or drag-ghost visual regressions (popovers mount on `doc.body`, so `content-visibility` on rows is safe).
- **Acceptance Criteria:**
  - `syncTicketColumnWidth` calls `getBoundingClientRect()` at most **once** per invocation regardless of row count.
  - Ticket column alignment remains visually identical across varying ID lengths (`T-1` through `T-99999`).
  - `.latm-task-row` has `content-visibility: auto` with an accurate `contain-intrinsic-size`.
  - Unit test asserts at most 1 `getBoundingClientRect()` call across a multi-row container; `npm run check` passes.

---

### `S6.3` — Decouple `SelectionController` Logical Keys from Mounted DOM Rows

- **Branch / Session:** `S6-3-selection-controller-logical-keys` / `S6.3 - Decouple SelectionController logical keys from mounted rows`
- **Depends On:** None
- **Parallelizable With:** `S6.1`, `S6.2`
- **Recommended LLM Effort:** **Low** — Clean, backward-compatible API extension in a self-contained 414-line class.
- **Goal:**
  Allow `SelectionController` to manage selections that include **unmounted** (lazy-loaded / below-the-fold) items so Option A ("Select All" selects the entire group immediately) works seamlessly without rendering hidden DOM rows.
- **Current Behavior / Root Cause:**
  - `SelectionController.endRender()` (`src/ui/selectionController.ts:127-135`) prunes `opts.selected` against `this.items` (only mounted DOM rows), which would drop any selected tasks below the fold on re-render.
  - `SelectionController.getSelectedKeys()` (`:138-140`) only returns keys present in `this.items`.
  - `SelectionController` has no incremental `registerItem()` + `syncItem()` path for newly appended lazy-loaded rows without re-running `endRender()`.
- **Key Codebase Touchpoints:**
  - `src/ui/selectionController.ts` (`endRender`, `getSelectedKeys`, `registerItem`, `sync`, `toggleGroup`)
  - `src/__tests__/uiPrimitives.test.ts` (or new `src/__tests__/selectionController.test.ts`)
- **Implementation Notes:**
  - Extend `endRender(validKeys?: ReadonlySet<string>)`:
    - When `validKeys` is provided, prune `selected` and `anchor` against `validKeys` instead of `this.items`. When omitted, preserve existing behavior (prune against `this.items`) so all existing callers (e.g., `projectSelection.ts`) keep working unchanged.
  - Add an optional `logicalOrder?: readonly string[]` (or `setLogicalKeys(keys: readonly string[])`) so `getSelectedKeys()` can return all selected keys in logical order even when some are unmounted.
  - When `registerItem(key, itemEl, checkboxEl)` is called *after* `endRender()` (i.e., when lazy-loading appends a new batch of 50 rows), immediately sync that row's `checkboxEl.checked` and `selectedClass` against `this.opts.selected` so newly appended rows reflect an active group Select All automatically.
  - Keep `sync()` O(mounted) for DOM updates and O(logical group size) for group checkbox checked/indeterminate state (pure `Set.has`, no DOM reads).
- **Acceptance Criteria:**
  - Selecting a group whose `grp.keys` includes unmounted keys adds all of them to `selected`, marks the group checkbox `checked`, and does **not** prune them on `endRender(validKeys)`.
  - Appending/registering a previously unmounted row while it is in `selected` immediately renders its checkbox checked and applies `selectedClass`.
  - Unchecking one mounted row turns the group checkbox `indeterminate`; re-checking turns it `checked`.
  - Existing `SelectionController` behavior (`Shift+Click` range, drag-sweep, `Escape`, outside-click dismissal, `projectSelection.ts`) is 100% preserved.
  - Unit tests cover logical-vs-mounted selection, pruning, and late-registered items; `npm run check` passes.

---

### `S6.4` — Fix Drag-and-Drop `pointermove` Layout Thrashing, Ghost Cap & Drop Batching

- **Branch / Session:** `S6-4-drag-drop-hot-path-and-batching` / `S6.4 - Fix drag-and-drop hot path, ghost cap, and drop batching`
- **Depends On:** `S6.2` *(soft dependency on `src/styles.ts`)*
- **Parallelizable With:** `S6.1`, `S6.3`
- **Recommended LLM Effort:** **High** — Intricate pointer-drag hit-testing, subtask nesting/outdenting drop zones, auto-scroll, cross-realm `elementFromPoint`, and jsdom test fidelity.
- **Goal:**
  Eliminate main-thread freezes during drag-and-drop on large task lists by removing per-`pointermove` O(N) layout reads, ancestor CSS custom-property invalidation, universal-selector document recalc, uncapped ghost cloning, and unbatched multi-task drop writes.
- **Current Behavior / Root Cause:**
  - `groupedList.ts:415-426` (`clearDropMarker`) mutates `.latm-grouped-list` attributes/vars and loops over all `renderedEntries` on every `pointermove`.
  - `groupedList.ts:514, 567-590` calls `getBoundingClientRect()` on every group, every row in the group, and every `addSubtaskRowEl` synchronously on every unthrottled `pointermove` and every `stepAutoScroll` frame (`:948`).
  - `groupedList.ts:906-909` + `styles.ts:2046-2072` writes inherited `--latm-drop-x/y/w` on `.latm-grouped-list`, invalidating styles across all ~45,000 descendant nodes on every mouse move.
  - `groupedList.ts:1101-1102` + `styles.ts:2164-2169` toggles `.latm-dragging-active *` on `<html>`/`<body>`.
  - `groupedList.ts:1069-1097` clones every selected row into the drag overlay (potentially hundreds of rows).
  - `groupedList.ts:171-261` (`applyTaskDropMutations`) updates tasks sequentially without `store.batch()`.
- **Key Codebase Touchpoints:**
  - `src/ui/groupedList.ts` (`clearDropMarker`, `updateDropTarget`, `startPointerDrag`, `stepAutoScroll`, `applyTaskDropMutations`)
  - `src/styles.ts` (`.latm-grouped-list[data-drop='true']`, new `.latm-drop-indicator`, `.latm-dragging-active`, `.latm-drag-ghost-more`)
  - `src/__tests__/tasksHub.test.ts` (drag-and-drop reorder, nesting, cross-group, and multi-select drop tests)
- **Implementation Notes:**
  1. **Dedicated drop-indicator element:** Mount a single `<div class="latm-drop-indicator forbid-edit" data-latm-mount="drag-drop-indicator">` on `doc.body` (only while dragging, removed on cleanup) and position it with `transform: translate3d(x, y, 0)` + `width` (compositor-friendly, zero inherited variables on `.latm-grouped-list`). Keep `data-drop` attribute only if tests assert it, or update tests cleanly if replaced.
  2. **Track active highlighted elements:** Store `activeDropInsideEl: HTMLElement | null` and `activeDropGroupEl: HTMLElement | null` instead of looping over `renderedEntries` / `renderedGroups` in `clearDropMarker()`.
  3. **`rAF`-coalesced `pointermove` + O(1) hit-testing:**
     - Coalesce `pointermove` calls into a single `requestAnimationFrame` callback (update `dragOverlayEl.style.translate` and compute drop target at most once per frame; flush latest pointer position on `pointerup` before committing drop so fast flick-drops never drop at a stale target).
     - Hit-test in O(1) via `doc.elementFromPoint(clientX, clientY)` (the drag overlay has `pointer-events: none`) → `asHostElement(hit)?.closest('.latm-task-row, .latm-subtask-quick-add-row, .latm-group')` + a `WeakMap<HTMLElement, RenderedTaskEntry>` / `WeakMap<HTMLElement, RenderedGroupEntry>` lookup, calling `getBoundingClientRect()` **only on the matched row/group** (and edge fallback for above-first / below-last row).
     - **jsdom compatibility:** `doc.elementFromPoint` may be undefined or return `null` in jsdom; fall back cleanly to a cached/binary-search or boundary check only when `elementFromPoint` is unavailable or returns no match.
     - Optimize the no-op sibling check (`groupedList.ts:877-901`) so it doesn't allocate 4 full-group arrays on every frame when dragging within a large group.
  4. **Remove `.latm-dragging-active *`:** Replace the universal selector on `<html>`/`<body>` with a scoped rule (e.g., `user-select: none` on `.latm-hub` / `.latm-subtasks-list-shell` + `cursor: grabbing` on `body.latm-dragging-active` without `*`, or a lightweight full-viewport cursor layer).
  5. **Cap drag ghost clones:** When dragging >5 selected tasks, clone at most the first 5 visible rows into `dragOverlayEl` and append a compact `"+N more"` pill badge (`.latm-drag-ghost-more`).
  6. **Batch drop mutations:** Wrap the mutation loops in `applyTaskDropMutations()` (and `applyGroupPropertyDrop()`) inside `await ctx.store.batch(async () => { ... })`.
- **Acceptance Criteria:**
  - Dragging a row in a 2,383-row list runs smoothly without calling `getBoundingClientRect()` on every row per `pointermove`.
  - No CSS custom properties are mutated on `.latm-grouped-list` during drag; no `.latm-dragging-active *` universal selector exists.
  - Multi-task cross-group / re-parent drops emit a single batched store notification.
  - Dragging 50 selected tasks renders at most 5 ghost row clones + a `"+45 more"` badge while still moving all 50 tasks on drop.
  - All existing drag-and-drop behaviors (before/after/inside nesting, add-subtask outdent, cross-group move, keyboard grab-move-drop, snapback on cancel) continue to pass; `npm run check` passes.

---

### `S6.5` — List-Level 50-Row Lazy Loading (`IntersectionObserver`) + Option A Select All

- **Branch / Session:** `S6-5-lazy-loading-and-select-all` / `S6.5 - List-level 50-row lazy loading and Option A Select All`
- **Depends On:** `S6.3`, `S6.4`
- **Parallelizable With:** `S6.6` *(optional Wave 4)*
- **Recommended LLM Effort:** **High** — Stateful incremental rendering across group boundaries & nested subtasks, cross-realm `IntersectionObserver`, scroll/window preservation across re-renders, and full Option A selection/drag integration.
- **Goal:**
  Render only the first **50** task rows initially across the Tasks Hub list and automatically append the next **50** rows via `IntersectionObserver` as the user scrolls near the bottom (no "Load more" button), while keeping **Option A Select All** (selecting all logical tasks in a group immediately, including unmounted rows) and all drag/keyboard/bulk features intact.
- **Current Behavior / Root Cause:**
  - `renderGroupedList()` synchronously builds and appends all 2,383 task rows into the DOM upfront, even though only ~27 rows fit in one viewport.
  - `groupRootLowers`, `getSelectedOriginalNames()`, and `draggingTaskNames` all read from `renderedEntries` instead of the full logical group task list.
- **Key Codebase Touchpoints:**
  - `src/ui/groupedList.ts` (`renderGroupedList`, incremental group/row batch renderer, `IntersectionObserver` sentinel, `clearGroupedListResources`, `getSelectedOriginalNames`, `draggingTaskNames`)
  - `src/ui/tasksHub.ts` (pass a view-shape signature or reset signal when tab/preset/filter/sort/groupBy/viewMode changes so loaded count resets to 50 on view change, while preserving loaded count on data-refresh re-renders)
  - `src/__tests__/tasksHub.test.ts` (lazy-load initial 50-row cap, sentinel intersection appending +50, view-change reset vs. edit preservation, Option A select-all across unmounted rows)
- **Implementation Notes:**
  1. **Batching model (list-level, 50 rows per batch):**
     - Define `LAZY_BATCH_SIZE = 50`.
     - Walk `groups` in visual order, flattening or cursor-tracking the remaining `(group, task, depth, parentOriginalName)` items (respecting `collapsedGroups` and `expandedSubtasks` / `forcedExpandedLowerNames`).
     - On initial render, mount up to `targetVisibleCount` rows (default `50`, or preserved count on data-refresh re-render).
     - Place a lightweight invisible `<div class="latm-lazy-sentinel" data-latm-lazy-sentinel="true" aria-hidden="true">` at the bottom of `listHost` whenever unrendered items remain.
     - Only create a group's DOM container (`.latm-group`) once rendering reaches that group (or append remaining rows into the current partially-rendered group's `.latm-group-body`, inserting before the group's quick-add row / appending the quick-add row once the group finishes).
     - When `appendNextBatch(50)` runs:
       - Render the next 50 rows into their respective `.latm-group-body` (and create subsequent group containers as needed), registering each with `selection.registerItem(...)` and the drag/entry maps.
       - Call `syncTicketColumnWidth(container)` only if a newly appended row's ticket ID has more characters than the previously measured `maxChars`.
       - Disconnect and remove the sentinel once all rows are mounted.
  2. **Cross-realm `IntersectionObserver`:**
     - Instantiate via `const WinIO = doc.defaultView?.IntersectionObserver || globalThis.IntersectionObserver` (matching `src/host/observer.ts:110`).
     - Use `root: scrollEl === doc.scrollingElement ? null : scrollEl` and `rootMargin: '250px 0px'` so the next 50 rows append smoothly *before* the user hits the bottom (including during drag-and-drop `stepAutoScroll` and inside the Right Sidebar's scroll container).
     - Always disconnect the observer in `clearGroupedListResources(container)`.
     - If `IntersectionObserver` is unavailable in an environment (e.g., older jsdom without a polyfill), keep a safe fallback (either render all or expose a test hook / mock `IntersectionObserver` in tests).
  3. **Preserving loaded window across edits vs. resetting on view change:**
     - Store `{ viewSignature: string; loadedCount: number }` in a `WeakMap<HTMLElement, ...>` keyed by `container`.
     - Compute `viewSignature` from `groupBy`, `viewMode`, `search`, `activeSortBy`, `showCompleted`, `showSubtasks`, and a Hub-supplied scope key (preset/activeViewId/filter hash).
     - When `viewSignature` matches (e.g., user edited a task's status/priority at row 180), keep `loadedCount` (rounded to at least 50) so the user's scroll position and visible rows stay stable. When `viewSignature` changes (switched tab, changed filter/sort/grouping), reset `loadedCount` to `50`.
  4. **Option A: Data-backed Select All & Bulk/Drag actions:**
     - Before mounting rows, compute each group's full logical selectable keys (`allGroupKeys`, excluding `contextLowerNames`) and the full `validSelectableKeys` set across all non-collapsed groups.
     - Pass `allGroupKeys` to `selection.registerGroup(allGroupKeys, groupChk)` and `validSelectableKeys` to `selection.endRender(validSelectableKeys)`.
     - Update `getSelectedOriginalNames()` and `draggingTaskNames` (when dragging a selected row) to resolve selected tasks in logical order via `store.getTask(lower)` instead of filtering `renderedEntries`.
     - Newly lazy-loaded rows automatically render checked via `S6.3`.
  5. **Keyboard grab-move-drop edge case:**
     - If a grabbed task is at the bottom of the currently loaded 50 rows and the user presses `ArrowDown`, trigger `appendNextBatch()` if more rows exist so keyboard reordering isn't blocked at row 50.
- **Acceptance Criteria:**
  - Opening the Active tab with 2,383 tasks initially mounts **50** task rows (not 2,383) and renders no "Load more" button.
  - Scrolling near the bottom (sentinel intersection) seamlessly appends the next 50 rows until all rows are loaded, then removes the sentinel and disconnects the observer.
  - Editing a task while scrolled to row 180 preserves the loaded window instead of snapping back to 50 rows; switching tabs or changing filters resets back to 50.
  - Clicking a group's Select All checkbox selects **all** logical tasks in that group (e.g., `250 selected` in the bulk bar even when only 50 rows are mounted), bulk actions apply to all 250, and scrolling down shows the newly mounted rows already checked.
  - Works in both main view and Right Sidebar; `clearGroupedListResources` leaks zero observers.
  - Vitest tests cover initial 50-row cap, sentinel batch append, view-reset vs. edit-preserve, and Option A select-all + bulk edit across unmounted rows; `npm run check` passes.

---

### `S6.6` *(Optional / Wave 4)* — Incremental Store Indexing & Label Rebuild Skipping

- **Branch / Session:** `S6-6-incremental-store-index-and-label-skip` / `S6.6 - Incremental store indexing and label rebuild skipping`
- **Depends On:** `S6.1`, `S6.8` *(reuses its `upsertLocalEntities` / `replaceInTicketIndex`)*
- **Parallelizable With:** `S6.4`, `S6.5`
- **Recommended LLM Effort:** **Medium** — Store-only optimization; the incremental index must stay identical to a full rebuild.
- **Revised after `S6.8`:** `S6.8` moved manual order out of `latm-state` into a hidden `<!-- latm-order: ... -->` block per Task page (`viewSorts` keeps only `{ sortBy, sortDir }`), so drags no longer rewrite `[[Tasks]]`. The original "debounced `manualOrder` persistence" half (and its `src/data/graphState.ts` touchpoint) is obsolete and dropped; remaining `viewSorts` writes are rare sort-mode clicks.
- **Goal:**
  Eliminate O(N) full ticket-index rebuilds and O(N) label scans on single-entity edits and custom-order drops.
- **Key Codebase Touchpoints:**
  - `src/data/store.ts` (`upsertLocalEntity`, `upsertLocalEntities`, `removeLocalEntity`, `replaceInTicketIndex`, `rebuildTicketIndex`, `rebuildLabels`, `allLabels`, `batch`, `refreshPages`)
  - New: `src/__tests__/storeIndex.test.ts`
- **Implementation Notes:**
  - `upsertLocalEntity` / `upsertLocalEntities` / `removeLocalEntity` update only the affected ticket ID's bucket in `entitiesByTicketIdAll` / `entitiesByTicketId` (replace in slot, append a new record, remove a deleted one, re-pick the canonical entity), keeping the order a full rebuild would produce. A task ↔ project switch under one page name, or an index that no longer holds the previous record, falls back to `rebuildTicketIndex()`.
  - Labels rebuild only when some entity's `labels` changed (or a removed entity had labels): `allLabels` becomes a lazily rebuilt getter over a dirty flag, replacing the per-notify `rebuildLabels()` and the batch's `batchLabelsDirty`. Covers single edits, order-only drops (`upsertLocalEntities`), `batch()` flushes and `refreshPages`.
  - Preserve full `rebuildTicketIndex()` / `rebuildLabels()` on hydration, `renameLocalEntity`, `resetForGraphChange`, and settings/graph-state changes (`labelColors`).
- **Acceptance Criteria:**
  - Single-task status/priority edits and custom-order drops update the ticket index per ticket ID (no `rebuildTicketIndex()`) and skip `rebuildLabels()` when labels are unchanged.
  - Store tests prove the incremental index equals a full rebuild across edit, add, remove, duplicate-ID, task ↔ project and rename cases, and that `allLabels` stays correct after label add/remove, entity delete and `labelColors` changes.
  - `npm run check` passes; optionally compare `npm run perf` before/after.

---

### `S6.7` *(Optional / Wave 4)* — Targeted In-Place Row Patching & Delegated Events

- **Branch / Session:** `S6-7-inplace-row-patching-and-event-delegation` / `S6.7 - Targeted in-place row patching and event delegation`
- **Depends On:** `S6.1`, `S6.5`
- **Parallelizable With:** `S6.6`
- **Recommended LLM Effort:** **High** — Fine-grained DOM reconciliation and delegated event routing across both list and table view modes.
- **Goal:**
  Reduce single-task edit latency to <20ms even when the user has scrolled deep (hundreds of loaded rows) by patching only the affected row(s) and count badges in place, and replacing ~10–15 per-row event listeners with container-level event delegation.
- **Key Codebase Touchpoints:**
  - `src/data/store.ts` (emit fine-grained entity-change metadata alongside `notify()`)
  - `src/host/pageViews.ts`, `src/ui/tasksHub.ts` (attempt targeted patch before falling back to full `renderTasksHub()`)
  - `src/ui/groupedList.ts` (delegated `click` / `mousedown` / `pointerdown` / `keydown` handlers on `.latm-grouped-list`; single-row replace/remove/move helper)
  - `src/__tests__/tasksHub.test.ts`
- **Acceptance Criteria:**
  - Changing a single task's priority, due date, labels, or status (within the same group) updates only that row's DOM and tab/group count badges without tearing down the Hub shell or sibling rows.
  - Container-level event delegation handles row actions identically in both list and table views.
  - Full re-render fallback still triggers cleanly for bulk edits, structural/settings changes, and graph switches.
  - `npm run check` passes.

---

## Manual Smoke-Test Plan (5,000-Task Graph in Logseq OG)

After Waves 1–3 (`S6.1`–`S6.5`) are built via `npm run build:qa`:

1. Open the 5,000-task graph (`logseq-5000-tasks`) and navigate to `[[Tasks Hub]]` (Active tab, ~2,383 tasks).
2. **Initial load:** Confirm the Hub opens rapidly and initially mounts ~50 task rows (inspect `.latm-task-row` count in DevTools).
3. **Lazy scroll:** Scroll down past row 27 → row 50 → row 150. Confirm rows load seamlessly with no button and no visible stutter.
4. **Single-task edit:** Change a task's **priority** and **status** (both near the top and while scrolled down around row 120). Confirm near-instant update, no double flash, and scroll position stays anchored.
5. **Drag-and-drop:** Drag a task within the same group, across groups, and into a subtask; also drag downward past the bottom edge to trigger auto-scroll + lazy loading. Confirm smooth 60fps pointer tracking with no freeze.
6. **Option A Select All:** Click a large group's Select All checkbox while only 50 rows are mounted. Confirm the bulk bar shows the full group count, run a bulk priority/label change, and scroll down to verify newly loaded rows are checked and updated.
7. **Right Sidebar:** Shift+Click `[[Tasks Hub]]` into the Right Sidebar and verify lazy scrolling, edits, and drag-and-drop work inside the sidebar's scroll container.
