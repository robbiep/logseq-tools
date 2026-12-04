# Agentic Handoff: Bugs & Fixes (`logseq-advanced-task-manager`)

> **Scope:** `logseq-advanced-task-manager/` only.
> **Required Reading Before Starting Any Ticket:**
> 1. Root [`AGENTS.md`](../../AGENTS.md) (especially Section 6 Git Guardrails and Section 8 `TASK_ID` naming conventions).
> 2. Sub-project [`AGENTS.md`](../AGENTS.md) (Logseq OG contracts, cross-realm `isHostElement`/`asHostElement`, graph-switch safety via `store.graphEpoch`, pure `src/model/`, `npm run check`, `npm run build:qa`).
>
> **Standard Verification Gate (every ticket):**
> - Keep domain logic pure in `src/model/` (zero `@logseq/libs` or DOM imports).
> - Add or update Vitest unit/jsdom tests using `src/__tests__/helpers/factories.ts` and `src/__tests__/helpers/logseqFake.ts`.
> - Run `npm run check` (`typecheck`, `lint`, `test`, `build`) inside `logseq-advanced-task-manager/`.
> - Build `npm run build:qa` (or `npm run build`) when ready for manual Logseq OG smoke testing.
> - Do **not** commit or push unless explicitly instructed.

---

## Execution Order & Wave Plan

| Wave | Ticket ID | Priority | Title | Primary Layer(s) |
| --- | --- | --- | --- | --- |
| **Wave 1** | `B1.1` | P0 Critical | Fix duplicate-ID collision resolution reference rewriting | `src/data/reconcile.ts`, `src/data/mutations.ts` |
| **Wave 1** | `B1.2` | P0 Critical | Validate & fix promoted-with-children Block 1 placement and property stacking | `src/data/promote.ts`, `src/data/blockMove.ts`, `src/data/mutations.ts` |
| **Wave 1** | `B1.3` | P0 Perf | Diagnose & fix progressive Tasks Hub slowdown on 5,000-task graph | `src/host/*`, `src/ui/tasksHub.ts`, `src/data/dbChangeProcessor.ts` |
| **Wave 2** | `B2.1` | P1 Core | Editing task/project page body content does not update `edited::` timestamp | `src/data/dbChangeProcessor.ts`, `src/data/mutations.ts` |
| **Wave 2** | `B2.2` | P1 Core | Fix `Cmd+Z` Undo for status and label changes | `src/data/mutations.ts`, `src/data/statusHistory.ts`, `src/data/graphState.ts` |
| **Wave 2** | `B2.3` | P1 Core | Fix inline pill field update failing after entity rename | `src/host/inlinePills.ts`, `src/ui/entityPill.ts`, `src/data/mutations.ts` |
| **Wave 2** | `B2.4` | P1 Core | Fix project page not reflecting first task status transition from 0-task state | `src/ui/projectHeader.ts`, `src/host/pageViews.ts`, `src/data/store.ts` |
| **Wave 2** | `B2.5` | P1 Core | Render Task/Project detail view in Right Sidebar | `src/host/pageViews.ts`, `src/styles.ts` |
| **Wave 2** | `B2.6` | P1 Core | Consolidate per-task metadata into Block 1 so native undo/redo works (supersedes B2.2's approach) | `src/model/properties.ts`, `src/data/mutations.ts`, `src/data/statusHistory.ts`, `src/model/orderBlock.ts`, `src/data/dbChangeProcessor.ts` |
| **Wave 3** | `B3.1` | P2 UI | Fix "All" view not showing closed subtasks | `src/model/query.ts`, `src/model/hierarchy.ts`, `src/ui/tasksHub.ts` |
| **Wave 3** | `B3.2` | P2 UI | Fix unclosed `[[` in inline task title dropping brackets on blur | `src/ui/inlineTitleCell.ts`, `src/model/naming.ts`, `src/ui/pageAutocomplete.ts` |
| **Wave 3** | `B3.3` | P2 UI | Fix Settings → Status Icon Picker search input layout/display | `src/ui/iconPicker.ts`, `src/styles.ts` |
| **Wave 3** | `B3.4` | P2 Audit | Audit collapsed Linked References data-entry behavior on non-task pages | `src/host/*`, `src/styles.ts` |

---

## Wave 1: Critical Data Integrity & Performance

### `B1.1` — Fix Duplicate-ID Collision Resolution Reference Rewriting

- **Branch / Session:** `B1-1-fix-collision-resolution-references` / `B1.1 - Fix duplicate-ID collision resolution reference rewriting`
- **Severity:** P0 — Critical Data Integrity
- **Reported Problem:**
  Resolving name collisions / duplicate ticket IDs with the reconciliation tool does not update all references across the graph. Remaining stale references bleed back into the tasks and recreate the collision.
- **Key Codebase Touchpoints:**
  - `src/data/reconcile.ts` (`resolveByReassigningNewId`, `resolveByKeepingCanonical`, `resolveByRenamingCanonical`, `rewriteAllReferences`)
  - `src/data/mutations.ts` (`renamePagePreservingRoute`, `repairReferencesAfterRename`)
  - `src/model/reconcile.ts`, `src/model/properties.ts`
  - `src/__tests__/reconcile.test.ts`
- **Root-Cause Leads to Verify:**
  1. In `resolveByReassigningNewId` (`src/data/reconcile.ts:247-248`), the plugin calls `renamePagePreservingRoute(actualDupName, alloc.pageName)` followed by `repairReferencesAfterRename(entityType, actualDupName, alloc.pageName)`. However, `repairReferencesAfterRename` only rewrites Block 1 `project::` / `parent-task::` properties—it does **not** call `rewriteAllReferences` to rewrite block-level wiki-links (`[[Tasks/(T-N) ...]]`), nor does it cover cases where Logseq OG's `renamePage` misses references (e.g., virtual/empty pages, case mismatches, or references in journals/other pages).
  2. Check all three resolution paths (`resolveByReassigningNewId`, `resolveByKeepingCanonical`, `resolveByRenamingCanonical`) to verify every reference—including journal blocks, regular pages, Block 1 `project::` / `parent-task::` properties, and inline `TODO [[...]]` links—is rewritten and suppressed against re-triggering the reconciler (`suppressBlock`).
  3. Check whether stale references in `DB.onChanged` or unrefreshed pages recreate the duplicate page after resolution.
- **Acceptance Criteria:**
  - Resolving a collision via **any** reconciliation action rewrites all block wiki-links and Block 1 property references pointing to the replaced/reassigned page name.
  - No stale references remain in journals, notes, or other entity pages to re-trigger or recreate the collision.
  - Graph-switch safety (`store.graphEpoch` / `GraphChangedError`) and `isPageConfirmedEmpty` delete safety are preserved.
  - Regression tests in `src/__tests__/reconcile.test.ts` cover references across journals, sibling tasks, and Block 1 properties for every resolution mode.

---

### `B1.2` — Validate & Fix Promoted-with-Children Block 1 Placement and Property Stacking

- **Branch / Session:** `B1-2-validate-promote-children-block1-props` / `B1.2 - Validate and fix promoted-with-children Block 1 properties`
- **Severity:** P0 — Data Integrity
- **Reported Problem:**
  A page promoted to a Task with child blocks ended up with the properties block inserted **below** the moved children, and subsequent edits stacked duplicate property blocks instead of updating Block 1:
  ```markdown
  PAGE1
  - Parent
    - Child
  - status:: In Progress
  - edited:: 11/11/11
  - edited:: 11/12/11
  ```
- **Key Codebase Touchpoints:**
  - `src/data/promote.ts` (`promoteBlockToTask`)
  - `src/data/blockMove.ts` (`moveBlocksToPageEnd`)
  - `src/data/mutations.ts` (`createTask`, `patchPageBlock1WithTree`)
  - `src/model/properties.ts` (`isPropertiesBlock`, `patchPropertiesBlock`)
  - `src/__tests__/promote.test.ts`, `src/__tests__/properties.test.ts`
- **Investigation & Fix Plan:**
  1. Audit the exact block tree produced by `createTask({ skipInitialBlankBlock: true })` followed by `moveBlocksToPageEnd(task.uuid, childUuids)`.
  2. Check what happens in `moveBlocksToPageEnd` if Block 1 is the properties block and Block 2 is the `latm-status-history` block: confirm whether `moveBlock(..., { before: false })` anchored on Block 1 can ever place children *before* Block 1 or leave Block 1 out of position on Logseq OG.
  3. Audit `patchPageBlock1WithTree`: when `firstBlock` is prose (not `isPropertiesBlock`), it calls `prependBlockInPage`. Check why `edited::` could stack into multiple blocks (e.g., if `firstBlock.content` was misclassified by `isPropertiesBlock`, or if `prependBlockInPage` was called repeatedly while Block 1 was non-properties, or if a race with `touchEditedTimeIfNeeded` prepended a second properties block).
  4. Reproduce with unit/integration tests and fix any confirmed race or ordering bug; if Logseq OG's `moveBlock` / `prependBlockInPage` has an edge case, add defensive verification and tests.
- **Acceptance Criteria:**
  - Promoting a block with nested children always produces `[Block 1: properties, ...moved children, trailing latm-status-history]`.
  - Subsequent property edits and `edited::` touches always update Block 1 in place and never stack duplicate `edited::` / `status::` blocks.
  - Covered by automated tests in `src/__tests__/promote.test.ts` and `src/__tests__/mutationsCreate.test.ts`.

---

### `B1.3` — Diagnose & Fix Progressive Tasks Hub Slowdown on 5,000-Task Graph

- **Branch / Session:** `B1-3-diagnose-fix-large-graph-slowdown` / `B1.3 - Diagnose and fix progressive Tasks Hub slowdown`
- **Severity:** P0 — Performance
- **Current Baseline Note:**
  Tickets `S4.1` (re-entrant `store.batch()` + receipt-time own-write suppression), `S4.2` (precomputed progress maps, Schwartzian sort-key caching, allocation-free saved-view counts), `XTRA-1` (dedicated `[[Tasks Hub]]` page), and `S5.1` (shared UI primitives) are **already merged on `main`**. Do not redo that work; diagnose from current `main`.
- **Reported Symptoms (Manual Testing on ~5,000 tasks, ~2,300 active):**
  1. Loading Tasks Hub on the 5,000-task graph is slow, and interaction is always somewhat laggy.
  2. Fresh Logseq start is noticeably more responsive; the more the user interacts, the slower it gets.
  3. Hard refresh, reloading the plugin, or switching graphs and back does **not** immediately restore responsiveness; waiting a while eventually does.
  4. Right after a 500-task bulk edit, clicking a row's "Open" button once entered inline title-rename mode instead (second click worked) — strongly suggesting a row DOM rebuild landed between `mousedown` and `click`.
- **Hypotheses to Investigate (Diagnose First, Fix Only Once Cause Is Clear):**
  1. **Host-side leaks / Logseq main-thread backlog:** Check `logseq.beforeunload` cleanup in `src/main.ts`, `src/host/observer.ts`, `src/host/inlinePills.ts`, `src/host/pageViews.ts`, `src/host/searchResults.ts` for leaked listeners, `MutationObserver`s, or `.latm-*` nodes/styles on `parent.document`. Evaluate whether Logseq OG's own file-write/re-parse/search-indexing backlog explains symptom (3).
  2. **Hub render & observer churn:** Measure full DOM rebuild cost of `src/ui/tasksHub.ts` and `src/ui/groupedList.ts` on every `store.notify()`, `MutationObserver` rescans triggered by the Hub's own DOM mutations, and `inlinePills.refreshAll()` / `searchResults.refreshAll()` firing per notify.
  3. **`DbChangeProcessor` IPC amplification:** Check `src/data/dbChangeProcessor.ts` after bulk writes: `resolvePageName` per page id, `refreshPages` (`getPage` + `getPageBlocksTree` per page), `todoSync`, and `reconciler` per changed block.
  4. **Mid-click DOM rebuild (symptom 4):** Trace why a `store.notify()` re-render rebuilt the row between `mousedown` and `click` on `.latm-row-open-btn`, causing the `click` event to land on the newly created `.latm-row-title-area`.
- **Approach:**
  1. Write a jsdom benchmark seeding ~5,000 tasks via `src/__tests__/helpers/factories.ts` to measure Hub render time, observer scan counts, and host listener counts across repeated mount/unmount and teardown/setup cycles.
  2. Produce a short written diagnosis naming dominant causes with quantitative evidence.
  3. Implement scoped, high-impact fixes for confirmed plugin-side causes (e.g., coalescing/deferring renders during active pointer interaction, avoiding unnecessary full-Hub rebuilds or observer feedback, trimming `DbChangeProcessor` redundant IPC).
  4. Provide a concrete Logseq DevTools profiling recipe (Performance recording + Heap snapshots before/after use) for confirming host-side hypotheses in the real app.
- **Acceptance Criteria:**
  - Written diagnosis with benchmark numbers.
  - Scoped fix(es) with regression tests covering any fixed bottleneck and the mid-click "Open" button race.
  - `npm run check` passing and `npm run build:qa` run.

---

## Wave 2: Core Editing, Sync & Navigation Bugs

### `B2.1` — Editing Task/Project Page Body Content Does Not Update `edited::` Timestamp

- **Branch / Session:** `B2-1-fix-body-edit-updates-edited-time` / `B2.1 - Update edited timestamp on entity body edits`
- **Severity:** P1 — Core Behavior
- **Reported Problem:**
  Editing the body content (Block 2+) of a Task or Project page does not update the entity's `edited::` timestamp.
- **Key Codebase Touchpoints:**
  - `src/data/dbChangeProcessor.ts` (classification of changed blocks, `isEditedTouchSuppressed`, `deferredEditedPages`, `scheduleFlushDeferred`, `touchEditedTimeIfNeeded`)
  - `src/data/editingState.ts` (`isAnyBlockActivelyEditing`)
  - `src/data/mutations.ts` (`touchEditedTimeIfNeeded`)
  - `src/main.ts` (`focusout` / route change flush wiring)
  - `src/__tests__/dbChangeProcessor.test.ts`, `src/__tests__/timestamps.test.ts`
- **Root-Cause Leads to Verify:**
  1. Verify whether `DbChangeProcessor` receives `DB.onChanged` events for Block 2+ edits on entity pages and resolves `block.page.id` properly.
  2. Check whether `deferredEditedPages` holds the page while editing, and then fails to flush (e.g., `isAnyBlockActivelyEditing` still returning true, `focusout` listener not firing on the right element/document, or `scheduleFlushDeferred` exhausting retries before the user finishes typing).
  3. Check whether `isEditedTouchSuppressed` or `touchEditedTimeIfNeeded` is skipping updates when the edited timestamp string has the same minute (`HH:mm`), or when `tx-meta` / block classification filters out body blocks.
- **Acceptance Criteria:**
  - Editing Block 2+ content on a Task or Project page updates `edited::` once editing ends (blur/route change/idle), without clobbering user input or firing mid-keystroke.
  - `status-changed::` is **not** modified by body edits.
  - Unit tests in `src/__tests__/dbChangeProcessor.test.ts` and `src/__tests__/timestamps.test.ts` verify body-edit `edited::` updates (including deferred flush after editing finishes).

---

### `B2.2` — `Cmd+Z` Undo Does Not Work on Status or Label Changes

- **Branch / Session:** `B2-2-fix-undo-status-and-label-changes` / `B2.2 - Fix Cmd+Z undo for status and label changes`
- **Severity:** P1 — Core UX
- **Reported Problem:**
  Pressing `Cmd+Z` (Undo) does not revert status changes made from Tasks Hub or on a Task/Project page. The same occurs for label changes. All other property updates (priority, dates, project, etc.) undo as expected.
- **Key Codebase Touchpoints:**
  - `src/data/mutations.ts` (`updateTaskFields`, `updateProjectFields`, `applyTaskFields`, `applyProjectFields`)
  - `src/data/statusHistory.ts` (`recordOnPage`)
  - `src/data/graphState.ts` (`labelColors` persistence on `[[Tasks]]`)
  - `src/main.ts` (keyboard / host event handling)
- **Root-Cause Leads to Verify:**
  1. Logseq OG's native `Cmd+Z` undoes the most recent block mutation in its transaction history.
  2. Unlike priority/date updates (which only mutate Block 1 of the entity page), a **status change** performs a follow-up block write (`statusHistory.recordOnPage` writing `<!-- latm-status-history: ... -->` on the entity page), and a **label change** can trigger a `[[Tasks]]` page write (e.g., persisting `labelColors` in `latm-state`). Thus `Cmd+Z` undoes the hidden metadata block write instead of Block 1!
  3. Also check whether the status/label popovers leave focus in a state that blocks or redirects Logseq's `Cmd+Z`, or whether `DB.onChanged` immediately re-applies/overwrites an undone Block 1.
- **Design & Fix Plan:**
  - Confirm the exact mechanism in Logseq OG (secondary metadata block write vs focus/undo-stack behavior).
  - Evaluate the cleanest, safest solution:
    - Option A: Avoid unnecessary `[[Tasks]]` writes when label colors already exist; inspect whether status history write ordering/batching or plugin-managed undo stack (`Cmd+Z` interception when focus is inside LATM UI) is needed so a single `Cmd+Z` reverts the user's status/label change cleanly (including rolling back or reconciling the status history entry).
    - Document any Logseq OG platform limitation clearly if native undo across two blocks cannot be coalesced without plugin undo handling.
- **Acceptance Criteria:**
  - Changing status or labels from Tasks Hub or a Task/Project page and pressing `Cmd+Z` reverts the status/label change cleanly.
  - Status history remains accurate and does not leave orphaned/misleading entries after undo.
  - Automated tests verify the undo flow and store/Block 1 consistency.

---

### `B2.3` — Inline Pill Field Update Fails After Entity Rename ("Page ... no longer exists")

- **Branch / Session:** `B2-3-fix-inline-pill-stale-rename-error` / `B2.3 - Fix inline pill update after entity rename`
- **Severity:** P1 — Reliability
- **Reported Problem:**
  Repro steps (intermittent / reported as hard to reproduce):
  1. Create a task and add a link to it in a journal page.
  2. Rename the task from the task view.
  3. Navigate back to the journal and change priority via the inline pill.
  4. Error surfaced:
     ```
     [logseq-advanced-task-manager] Update failed: Error: Page "Tasks/(T-21119) DEC 5 due afa aa" no longer exists.
         at patchPageBlock1
         at applyTaskFields
         at updateTaskFields
     ```
- **Key Codebase Touchpoints:**
  - `src/host/inlinePills.ts` (`mountPill`, `renderPill`, `refreshAll`, `mounted` map)
  - `src/ui/entityPill.ts` (`renderEntityPillContent` callbacks)
  - `src/data/mutations.ts` (`applyTaskFields`, `applyProjectFields`, `patchPageBlock1WithTree`, `resolveEntityPageUuid`)
  - `src/data/store.ts` (`entitiesByTicketId`, `getEntityByPageName`)
- **Root-Cause Leads to Verify:**
  1. Look at `src/host/inlinePills.ts`: `mounted` stores `pageLower` and `originalName` at mount time; if the journal block still holds an anchor with the old `data-ref` (or a stale closure inside `renderEntityPillContent` captured the pre-rename `originalName`), clicking priority passes the **old** page name to `updateTaskFields(oldOriginalName, ...)`.
  2. In `src/data/mutations.ts`, `applyTaskFields` looks up the entity by page name; if the store still has a stale entry or resolves via old name, `patchPageBlock1WithTree` throws `Page "<oldName>" no longer exists`.
  3. Fix both layers:
     - Resolve inline pill actions by **immutable `ticketId`** (looking up the live `entity` from `store.getEntityByTicketId(ticketId)` at click time, never trusting a stale closure `originalName`).
     - In `inlinePills.ts`, if `getEntityByPageName(pageLower)` misses, fall back to `getEntityByTicketId(parsed.ticketId)` so pills whose underlying markdown link hasn't updated yet still display and mutate the live renamed entity.
     - In `mutations.ts`, when `applyTaskFields`/`applyProjectFields` receives a page name whose `parseEntityPageName` yields a `ticketId` that exists in the store under a newer `originalName`, resolve to the current canonical entity (or fail cleanly only when the ticket truly does not exist).
- **Acceptance Criteria:**
  - Renaming a Task/Project and then editing any field (priority, status, dates, etc.) from a previously rendered inline pill succeeds against the renamed page.
  - Regression test in `src/__tests__/inlinePills.test.ts` simulates rename + priority click on an existing pill without throwing.

---

### `B2.4` — Project Page Fails to Reflect First Task's Status Transition When Initially Empty

- **Branch / Session:** `B2-4-fix-empty-project-first-task-status-render` / `B2.4 - Fix first task status render on empty project page`
- **Severity:** P1 — UI State Sync
- **Reported Problem:**
  On a Project page that initially has **0 tasks**, adding a task and then changing its status updates the task on disk correctly, but the Project page view refreshes and renders the task under its **previous** status. After a manual refresh it renders correctly, and any subsequent tasks/status changes render correctly.
- **Key Codebase Touchpoints:**
  - `src/ui/projectHeader.ts` (`renderProjectHeader`, inline task add, grouped list callbacks)
  - `src/host/pageViews.ts` (`sync()`, `mountedMain`, `renderedVersion`, `refreshProjectView`)
  - `src/data/store.ts` (`upsertLocalEntity`, `refreshPages`, `version`, `notify`)
  - `src/data/mutations.ts` (`createTask`, `updateTaskFields`)
  - `src/data/dbChangeProcessor.ts` (check whether a delayed `DB.onChanged` `refreshPages` overwrites optimistic local state with a stale `getPageBlocksTree` read right after `createTask`!)
- **Root-Cause Leads to Verify:**
  1. Trace the exact sequence on a 0-task project page: `createTask` → `store.upsertLocalEntity` → `renderProjectHeader` → user changes status → `updateTaskFields` → `DB.onChanged` fires for the newly created page.
  2. Check whether `projectHeader.ts` caches `project.lowerName` / task list / `groupedList` state or whether `viewSorts['project:P-N']` / empty-state branch skips re-rendering or holds a stale reference.
  3. Check whether `refreshPages` after `createTask` reads pre-status-change Block 1 from Logseq's DB cache and reverts the in-memory task status until the next full refresh.
- **Acceptance Criteria:**
  - On a Project page with 0 tasks, creating a task and immediately changing its status updates the rendered Project page list and progress bar accurately on the first try without manual refresh.
  - Regression test in `src/__tests__/pageViews.test.ts` (or `projectHeader` test) reproduces the 0-tasks → create → status-change flow.

---

### `B2.5` — Render Task/Project Detail View in Right Sidebar

- **Branch / Session:** `B2-5-render-entity-detail-in-right-sidebar` / `B2.5 - Render Task and Project detail views in Right Sidebar`
- **Severity:** P1 — Feature Parity / UX Bug
- **Reported Problem:**
  Opening `[[Tasks Hub]]` in the Right Sidebar renders the Tasks Hub UI, but opening a Task or Project page in the Right Sidebar does **not** render the Task/Project detail view (raw properties are hidden, leaving a bare page without the entity header or status history).
- **Key Codebase Touchpoints:**
  - `src/host/pageViews.ts` (`syncSidebar` lines 1063–1114 currently only calls `mountSidebarHub(itemEl)` for `isHub` and never mounts Task/Project headers or status history for `isEntity`!)
  - `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`, `src/ui/statusHistory.ts`
  - `src/styles.ts` (compact/narrow layout rules for `#right-sidebar .latm-entity-header`)
  - `src/__tests__/pageViews.test.ts`
- **Implementation Plan:**
  1. Track mounted sidebar entity views (`mountedSidebarEntities: Map<HTMLElement, MountedSidebarEntity>`) in `PageViewsManager`, mirroring `mountedSidebarHubs` (including `renderedVersion` diffing for zero DOM churn and cleanup on unmount / `beforeunload` / sidebar item removal).
  2. In `syncSidebar()`, when `isEntity && entity` is true, mount `renderTaskHeader` or `renderProjectHeader` above `.page-blocks-inner` and mount `renderStatusHistorySection` above `.references` (with fallback after blocks), hiding native title/props/history blocks consistently.
  3. Add responsive/compact CSS in `src/styles.ts` scoped to `#right-sidebar` so entity headers fit cleanly in narrow sidebar widths without horizontal overflow.
  4. Ensure `beforeunload` and sidebar item close clean up all autocomplete controllers, popovers, and mounted nodes.
- **Acceptance Criteria:**
  - Opening any Task or Project page in Logseq's Right Sidebar (e.g., via `Shift+Click` on an inline pill or Hub "Open" button) renders the full Task/Project detail header and Status Change History.
  - Edits in the sidebar update the main view and Hub live, and vice versa, with zero DOM churn when unchanged.
  - Tests in `src/__tests__/pageViews.test.ts` cover mounting, updating, switching, and unmounting Task/Project views in `#right-sidebar`.

---

### `B2.6` — Consolidate Per-Task Metadata into Block 1 for Native Undo/Redo

- **Branch / Session:** `B2-6-block1-latm-metadata-native-undo` / `B2.6 - Consolidate per-task metadata into Block 1 for native undo/redo`
- **Severity:** P1 — Core UX / Data model
- **Supersedes:** the implementation approach attempted for `B2.2` (undo-group coalescing). B2.2's acceptance criteria still apply and are satisfied by this story.
- **Reported Problem (B2.2, plus findings from attempting it):**
  `Cmd+Z` / `Cmd+Shift+Z` after a status or label change from Tasks Hub or a Task/Project page does not cleanly revert/reapply the change. Observed in Logseq OG during B2.2 testing:
  - Two status changes in a row needed three `Cmd+Z` presses to return to the original state.
  - After three changes, undo/redo left the visible status and the Status Change History count out of step (e.g. status 3 with 4 history entries, then status 3 with 3 entries, then status 2 with 4 entries).
  - Change → undo → redo → undo returned to the original state, but the next redo did nothing (redo stack lost).

#### What was learned (verified against Logseq OG's own source)

Logseq OG source was read from the installed app (`/Applications/Logseq-OG.app/Contents/Resources/app/js/main.js.map` embeds `sourcesContent`; extract `frontend/modules/editor/undo_redo.cljs`, `frontend/handler/history.cljs`, `frontend/modules/outliner/pipeline.cljs`, `logseq/api.cljs`, `frontend/handler/plugin.cljs`).

1. **One undo entry per transaction.** Every plugin `Editor` call (`updateBlock`, `appendBlockInPage`, `prependBlockInPage`, `removeBlock`, …) is its own transaction and its own undo entry. Nothing a plugin can pass merges them (`:replace? true` tx-meta merges into the previous entry, but it is internal-only and also skips plugin hooks/file sync).
2. **Any non-undo/redo transaction clears the redo stack.** `listen-db-changes!` calls `reset-redo` for every transaction without `:undo?`/`:redo?`. So **any plugin write made in reaction to an undo/redo** (stamping `edited::`, recording a status transition, linked-`TODO` sync, reconciler) kills redo and records the undone change as a new one. This was the cause of the lost redo and stray history entries.
3. **Undo/redo are flagged.** Undo/redo transactions carry `:undo? true` / `:redo? true` in tx-meta. Plugins receive tx-meta via `DB.onChanged` after `csk/->camelCase` on keyword names, so expect `txMeta['undo?']` / `txMeta['redo?']` (unverified in a running app; check both `undo?` and `undo`).
4. **Undo restores the editor cursor.** Undoing an entry made while editing a block re-opens that block in the editor (observed: undoing a hand edit of Block 1 focused the properties block, exposing raw text).
5. **`invokeExternalCommand('logseq.editor/undo' | 'logseq.editor/redo')` works in OG** (they are registered palette commands; missing from the 0.0.17 `ExternalCommandType` typings). Not needed by this story, but useful to know.
6. **Why B2.2's multi-write design failed:** a status change wrote the `latm-status-history` block (and linked `TODO` markers) plus Block 1; a new label wrote `latm-state` on `[[Tasks]]` plus Block 1. Writing Block 1 *last* made the first `Cmd+Z` revert the status, but each change still cost 2+ undo entries, and the "hide the undone history entry" heuristic compared minute-resolution timestamps (`at` vs `status-changed::`), which broke when changes happened within the same minute. Coalescing the entries with replayed `invokeExternalCommand` undos (`src/data/undoGroups.ts` on branch `claude/story-b2-2-e160db`, uncommitted) was built and unit-tested but is fragile (depends on event counting, overlapping writes, Logseq's "page-only" undo mode) and was not proven in the app.
7. **Timestamps in Block 1 are not the problem.** `created::`, `edited::`, `status-changed::` change in the same write as `status::`, so they undo atomically with it. Keep them as properties (they stay Datalog-queryable).

#### Manual OG experiments (by the user, Logseq OG, Markdown graph)

- A Block 1 of `key:: value` lines **followed by an HTML comment line** stays the page's properties block: `{{query (page-property :status "In Progress")}}` and `(property …)` both return the page. (`page-property` only matches properties in the first block, which confirms Block 1 is still the pre-block.)
- **The comment must be the last line.** Any property line placed after the comment is ignored by Logseq.
- The comment is **not rendered** (hidden in the page view).
- A large comment string works. (Pasting ~10 KB into the editor crashed the app; that was the editor paste path, not storage. Plugin writes via `updateBlock` do not go through the editor, but anyone who opens Block 1 sees the raw comment, so keep it compact.)
- **Current plugin code is incompatible:** with the comment present, the plugin rewrote `status::` and `edited::` *below* the comment / as a new properties block (legacy behavior). Causes: `isPropertiesBlock` rejects Block 1 because of the comment line, so `patchPageBlock1WithTree` takes the "prose Block 1" path and prepends a new properties block (same stacking pattern as `B1.2`); and `patchPropertiesContent` appends new keys at the end of the block, after the comment, where Logseq ignores them.
- `Cmd+Z` after editing the comment by hand reverted that edit in one step (one block, one undo entry) but focused the properties block (finding 4).

#### Design

Make every user action on a single Task/Project **exactly one block write (Block 1)**, so Logseq's native undo/redo reverts and reapplies status, timestamps, history and order atomically. No plugin-managed undo.

- **Block 1 format:**
  ```markdown
  status:: In Progress
  priority:: High
  created:: Dec 4th, 2026 16:35
  edited:: Dec 4th, 2026 16:45
  status-changed:: Dec 4th, 2026 16:44
  <!-- latm: {"v":1,"order":"a0V","history":[{"at":"…","from":"Todo","to":"In Progress"}]} -->
  ```
  - One single-line `<!-- latm: {...} -->` comment, **always the last line** of Block 1, holding the per-entity metadata currently in separate blocks: manual order key (today `<!-- latm-order: … -->`, `model/orderBlock.ts`) and status history (today `<!-- latm-status-history: … -->`, `data/statusHistory.ts`). Versioned (`"v":1`), serialized via `stringifyForHtmlComment` (`model/commentJson.ts`: escape `[[`, `]]`, `-->`; no wiki-links). Omit keys that are empty; omit the whole comment when nothing to store.
  - Cap history (suggest 50 newest instead of 200) and keep entries compact (`at`, `from`, `to`).
  - `[[Tasks]]` keeps its graph-scoped `latm-state` / `latm-hub-view` blocks (they are not per-entity).
- **Parser / patcher (`src/model/properties.ts`):**
  - `isPropertiesBlock` accepts property lines plus at most one trailing `latm` comment line.
  - `patchPropertiesContent` inserts/updates/removes property lines **above** the comment and always re-emits the comment last (a new `latm` payload may be passed in the same patch). Never append after the comment; never prepend a second properties block when Block 1 is a properties block with a comment.
  - Repair: property lines found *below* the comment (hand edit) are moved above it on the next write; malformed `latm` JSON is ignored (treated as empty) and replaced on the next write, never crashing hydration.
  - Parse the `latm` comment when reading Block 1 (`store.refreshPages`, hydration). Startup order hydration (`store.queryOrderBlocks`) can read Block 1 content instead of separate order blocks.
- **Mutations (`src/data/mutations.ts`):**
  - `updateTaskFields` / `updateProjectFields`: status transition appended to the in-Block-1 history in the **same** `updateBlock` as `status::` / `status-changed::` / `edited::`. Remove the separate `recordOnPage` write and the `beforeWrite` hook.
  - `updateTaskOrders` / `writeOrderBlock`: write the order key into Block 1's comment (still no `edited::` stamp, still own-write suppressed). Decide and document whether reorders should be individually undoable (they now are: one Block 1 write per moved task; a multi-task drop is several entries).
  - Entity creation writes `[Block 1 (with latm comment), blank note block]` — no history block.
  - Linked `TODO` sync stays a separate write on other pages (it is the user's own content; a second undo reverting the marker is acceptable). Write it *before* Block 1 so the first `Cmd+Z` reverts the status.
  - Labels: make a label change a single Block 1 write. Do not persist an auto-assigned color to `latm-state` when a label is added (derive it deterministically from the label name, `getLabelColor`); persist to `latm-state` only when the user explicitly picks a color in Settings. Remove `ensureLabelColors`' write from the label-change path.
- **Never write in reaction to undo/redo (keep from B2.2 work):** `main.ts` passes `txMeta` from `DB.onChanged`; `DbChangeProcessor.enqueue(blocks, { fromHistory })` refreshes pages but skips `edited::`/`status-changed::` stamping, transition recording, linked-`TODO` sync and the reconciler for undo/redo transactions. (Implemented and tested on the B2.2 branch: `src/data/dbChangeProcessor.ts` + tests "undo/redo transactions (B2.2)"; port it.)
- **Hand edits of Block 1:** the comment is visible raw in the editor. Treat its contents as untrusted. A hand-edited `status::` still records a transition via `touchEditedTimeIfNeeded` — now in the same Block 1 write as the stamp.
- **Optional:** if undoing a Hub change re-opens Block 1 in the editor (finding 4; unverified for `updateBlock` writes, which have no editor cursor), call `logseq.Editor.exitEditingMode()` when an undo/redo touches Block 1 of an entity page the user was not editing.
- **Migration:** ~~one-time per-entity migration of `latm-status-history` / `latm-order` blocks into Block 1~~ — **dropped (decision):** no backward compatibility. Legacy blocks are neither read, migrated nor hidden; `model/orderBlock.ts` and the uuid-based hiding (`.latm-hidden-status-history-block`, `.latm-hidden-order-block`) are removed.
- **Remove:** `src/data/undoGroups.ts` approach (do not port), the separate history/order block write paths, `StatusHistoryStore`'s per-page write queue (history now comes from the entity record).
- **Future (out of scope):** user custom properties will live in a separate, visible Block 2 of `key:: value` lines (block properties, each edit its own single-block write). Note `(page-property …)` only sees Block 1, so custom properties needing page-level queries would have to live in Block 1 instead — decide when that story is written.

#### Key Codebase Touchpoints

- `src/model/properties.ts` (`isPropertiesBlock`, `patchPropertiesContent`), new `src/model/latmBlock1.ts` (parse/serialize the Block 1 comment)
- `src/data/mutations.ts` (`applyTaskFields`, `applyProjectFields`, `patchPageBlock1WithTree`, `touchEditedTimeIfNeeded`, `ensureLabelColors`, `updateTaskOrders`, `createTask`, `createProject`)
- `src/data/statusHistory.ts`, `src/model/statusHistory.ts`, `src/ui/statusHistory.ts`
- `src/model/orderBlock.ts`, `src/data/store.ts` (`queryOrderBlocks`, `refreshPages`, hydration)
- `src/data/dbChangeProcessor.ts`, `src/main.ts` (`DB.onChanged` → `txMeta`)
- `src/host/pageViews.ts` (block hiding), `src/data/blockMove.ts` / promote (`isPluginMetadataBlockContent`)
- `AGENTS.md` (sub-project): update the Block 1, manual-order and status-history contracts.

#### Acceptance Criteria

- Changing status, priority, dates, labels or project (non-cascading) from Tasks Hub or a Task/Project page produces **one** Block 1 write (plus linked-`TODO` writes for status, written first).
- One `Cmd+Z` reverts the change (status, `edited::`, `status-changed::`, history entry together); one `Cmd+Shift+Z` reapplies it; repeated undo/redo/undo/redo keeps working (redo never lost); N changes need N undos.
- Status Change History always matches Block 1 after any sequence of undo/redo (no orphaned/missing entries), with no timestamp heuristics.
- The plugin makes no writes in response to undo/redo transactions.
- Block 1 stays a valid page-properties block: `(page-property …)` queries keep matching; the comment is always the last line; properties are never written below it or into a second properties block.
- ~~Existing graphs migrate~~ — dropped: no backward compatibility for pre-B2.6 history/order blocks (see Migration above).
- Tests: properties patcher with trailing comment (insert/update/remove, repair stray properties below it, malformed JSON); single-write assertions for each mutation; `fromHistory` processor behavior; order hydration from Block 1.
- Manual OG smoke test: the three B2.2 repro sequences above, plus a page-property query, plus a reorder + undo.

---

## Wave 3: UI/UX & Diagnostic Bugs

### `B3.1` — Fix "All" View Not Showing Closed Subtasks

- **Branch / Session:** `B3-1-fix-all-view-closed-subtasks` / `B3.1 - Show closed subtasks in All view`
- **Severity:** P2 — Filter / Display Bug
- **Reported Problem:**
  In the "All" view, closed subtasks are not shown.
- **Key Codebase Touchpoints:**
  - `src/model/query.ts` (`filterTasksForHierarchicalTab` around line 922)
  - `src/model/hierarchy.ts` (`buildFilteredTaskTree`, `getSubtasks`)
  - `src/ui/tasksHub.ts` (how `showClosedSubtasks` and `tabId` are passed for the "All" tab vs saved views)
  - `src/ui/groupedList.ts` (subtask rendering under parent rows)
  - `src/__tests__/query.test.ts`, `src/__tests__/tasksHub.test.ts`
- **Root-Cause Leads to Verify:**
  1. `filterTasksForHierarchicalTab` already has `tabId !== ALL_STATUS_GROUP_TAB && !opts.showClosedSubtasks && !tabGroup?.isClosed`. Check whether the "All" view is passing a different `tabId` (e.g., a saved view or `preset: 'all'` vs `ALL_STATUS_GROUP_TAB`), or whether a second filter layer in `tasksHub.ts` / `groupedList.ts` / `filterTasks` is stripping closed subtasks when `showClosedSubtasks === false`.
  2. Check both the preset "All" tab and custom saved views whose status-group tab is "All".
- **Acceptance Criteria:**
  - In the "All" view (when nested subtasks are enabled), closed subtasks appear under their parent tasks regardless of the `showClosedSubtasks` toggle (which applies to non-closed tabs like Active/Backlog).
  - Unit and UI tests in `src/__tests__/query.test.ts` and `src/__tests__/tasksHub.test.ts` verify closed subtasks render in the "All" view.

---

### `B3.2` — Fix Unclosed `[[` in Inline Task Title Dropping Brackets on Blur

- **Branch / Session:** `B3-2-fix-unclosed-wikilink-inline-title` / `B3.2 - Handle unclosed wiki-link brackets in inline title rename`
- **Severity:** P2 — Editing UX Bug
- **Reported Problem:**
  When typing `[[some words` into an inline task title and then navigating away (blur), the `[[` is silently dropped while `some words` remains, renaming the task to `<Original title> some words`.
- **Key Codebase Touchpoints:**
  - `src/ui/inlineTitleCell.ts` (`commit` called on `input` `blur`, line 109–159)
  - `src/ui/pageAutocomplete.ts` (`PageAutocompleteController`)
  - `src/model/naming.ts` (`sanitizeTitleForPageName`)
  - `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts` (check inline title edit in entity headers too)
- **Root-Cause & Fix Plan:**
  1. On `blur`, `inlineTitleCell.ts` immediately commits `input.value` through `sanitizeTitleForPageName`, which strips unbalanced `[[` characters and silently proceeds with `renameEntity`.
  2. Check what should happen when the user blurs an inline title containing an unclosed `[[...`:
     - If the user clicked a `PageAutocompleteController` suggestion, `mousedown` must prevent blur-commit before the suggestion is inserted (verify no race with `blur`).
     - If the user genuinely navigated away with an unclosed `[[` (unbalanced brackets): do **not** silently strip `[[` and rename the page; either cancel the edit and restore `currentTitle` with a clear warning toast (e.g., *"Rename cancelled: unclosed `[[` page link."*), or keep the edit open/warn consistently across `inlineTitleCell.ts`, `taskHeader.ts`, and `projectHeader.ts`.
- **Acceptance Criteria:**
  - Clicking a page-autocomplete suggestion still inserts `[[Page]]` cleanly without premature blur-commit.
  - Blurring an inline title with an unclosed `[[some words` never silently strips `[[` and renames the entity to `<Original title> some words`.
  - Unit/jsdom tests cover both autocomplete selection and blur with unclosed `[[`.

---

### `B3.3` — Fix Settings → Status Icon Picker Search Input Display

- **Branch / Session:** `B3-3-fix-icon-picker-search-display` / `B3.3 - Fix Status Icon Picker text search display`
- **Severity:** P2 — Visual / CSS Bug
- **Reported Problem:**
  In Settings → Status Icon Picker, the text search area displays incorrectly (broken layout/styling when searching icons).
- **Key Codebase Touchpoints:**
  - `src/ui/iconPicker.ts` (lines 34–44: `.latm-icon-picker-search-wrap` + `createUiIcon(doc, 'search', 12)` + `input.latm-popover-search`)
  - `src/styles.ts` (lines 394–415 `.latm-popover-search` and lines 3622–3636 `.latm-icon-picker-search-wrap`)
- **Root-Cause Leads to Verify:**
  1. Inspect `.latm-popover-search` vs `.latm-icon-picker-search-wrap .latm-popover-search` in `src/styles.ts` (check `width: 100%`, `flex: 1`, `min-width: 0`, `box-shadow`, `outline`, Logseq global `input[type="text"]` styles overriding background/border/height/margin, and search icon `flex-shrink: 0`).
  2. Compare with other working popover search inputs (e.g., `statusPopover.ts` / `pickers.ts`) to match the exact working CSS pattern.
  3. Verify both light and dark Logseq themes and when typing a query (filtered grid + empty state).
- **Acceptance Criteria:**
  - The search icon and text input in the Status Icon Picker align cleanly on one row with proper padding, contrast, focus ring, and no clipping or Logseq native input border artifacts in light and dark themes.
  - Smoke-tested inside Settings Drawer → Edit Status → Icon Picker with typing, clearing, and no-match states.

---

### `B3.4` — Audit Collapsed Linked References Data-Entry Issue on Non-Task Pages

- **Branch / Session:** `B3-4-audit-collapsed-linked-refs-input` / `B3.4 - Audit collapsed Linked References data entry`
- **Severity:** P2 — Diagnostic Audit
- **Reported Problem:**
  On non-task pages, entering information via Linked References when linked references are collapsed causes pressing `Enter` to insert into the collapsed block (input not visible). User notes: *"It does appear to occur regardless of notion tables or advanced manager."*
- **Key Codebase Touchpoints:**
  - `src/host/observer.ts`
  - `src/host/pageViews.ts` (`sync()`, `markHierarchySections`, `syncStatusHistoryBlocks`, `syncPagePropertiesBlocks`)
  - `src/host/inlinePills.ts` (`.latm-native-ref-hidden` and inline pill injection inside `.references`)
  - `src/styles.ts` (any selector touching `.references`, `.references-blocks`, `.ls-block`, `.block-children`)
- **Audit Plan:**
  1. Search `src/host/` and `src/styles.ts` for any DOM mutation, CSS rule, or `keydown`/`focus` listener active on non-entity pages inside `.references`.
  2. Verify whether `inlinePills.ts` mutates DOM inside `.references` while a block is being edited (`shouldSkipAnchor` checks `.editor-wrapper, textarea, [contenteditable="true"]`).
  3. Produce a brief diagnostic report:
     - If a plugin interaction is found, fix it with a regression test.
     - If confirmed to be native Logseq OG behavior with zero plugin involvement, document the verification evidence so the ticket can be cleanly closed as external/upstream.
- **Acceptance Criteria:**
  - Written audit confirming whether `logseq-advanced-task-manager` touches collapsed Linked References on non-entity pages, plus a fix + test if any plugin interference is found.
