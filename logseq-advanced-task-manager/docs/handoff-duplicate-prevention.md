# Agentic Handoff: Duplicate Ticket ID Prevention (`logseq-advanced-task-manager`)

> **Scope:** `logseq-advanced-task-manager/` only.
> **Required Reading Before Starting Any Ticket:**
> 1. Root [`AGENTS.md`](../../AGENTS.md) (especially Section 6 Git Guardrails and Section 8 `TASK_ID` naming conventions).
> 2. Sub-project [`AGENTS.md`](../AGENTS.md) (Logseq OG contracts, cross-realm `isHostElement`/`asHostElement`, graph-switch safety via `store.graphEpoch`, pure `src/model/`, `npm run check`, `npm run build:qa`).
>
> **Goal:** Patch the highest-impact gateways that create duplicate Task/Project ticket IDs using the **least invasive** fixes possible. The duplication-resolution flow (`resolveBy*` / conflict modal / `B1.1`) is intentionally deferred and out of scope here.
>
> **Standard Verification Gate (every ticket):**
> - Keep domain logic pure in `src/model/` (zero `@logseq/libs` or DOM imports).
> - Add or update Vitest unit/jsdom tests using `src/__tests__/helpers/factories.ts` and `src/__tests__/helpers/logseqFake.ts`.
> - Run `npm run check` (`typecheck`, `lint`, `test`, `build`) inside `logseq-advanced-task-manager/`.
> - Build `npm run build:qa` (or `npm run build`) when ready for manual Logseq OG smoke testing.
> - Do **not** commit or push unless explicitly instructed.

---

## Execution Order, Parallelization & Model Recommendations

| Wave | Ticket ID | Title | Can Run In Parallel With | Depends On | Recommended Model & Effort |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Wave 1** | `DT-1` | Harden `renameEntity` lifecycle, verification & reconciler suppression | `DT-6` | None | **Pro / Opus — High** *(async rename lifecycle & race coordination)* |
| **Wave 1** | `DT-6` | Surface undo-revived duplicates read-only & fix virtual-stub emptiness | `DT-1` | None | **Sonnet / Pro — Medium** *(isolated `dbChangeProcessor` + `pageEmptiness`)* |
| **Wave 2** | `DT-2` | Deduplicate store entities by page UUID & prevent stale-name resurrection | `DT-4` | `DT-1` *(shared `mutations.ts`)* | **Pro / Opus — Medium–High** *(store invariants & write-time resolution)* |
| **Wave 2** | `DT-4` | Guard navigation, Back history, inline pills & mid-edit blur against stale names | `DT-2` | `DT-1` *(shared `main.ts`)* | **Sonnet / Flash — Medium** *(scoped UI/navigation guards)* |
| **Wave 3** | `DT-3` | Live prefix check in `allocateUniquePageName` & preserve pre-settle ID counters | `DT-5` *(disjoint functions in `mutations.ts`)* | `DT-2` *(shared `store.ts` + `mutations.ts`)* | **Sonnet / Pro — Medium** *(Datalog prefix query + counter settle)* |
| **Wave 3** | `DT-5` | Repair custom `Node` property links on rename & guard `prepareNodePage` | `DT-3` *(disjoint functions in `mutations.ts`)* | `DT-1` *(shared `mutations.ts`)* | **Sonnet / Flash — Low–Medium** *(pure property helper + two small guards)* |

---

## Wave 1

### `DT-1` — Harden `renameEntity` Lifecycle, Verification & Reconciler Suppression

- **Worktree / Branch:** `DT-1-harden-rename-entity-lifecycle`
- **AI Conversation:** `DT-1 - Harden renameEntity lifecycle, verification, and reconciler suppression`
- **Model / Effort:** Pro / Opus — High
- **Parallel / Dependencies:** Wave 1 (parallel with `DT-6`; no dependencies)
- **Problem:**
  `renameEntity` has no lock, does not suppress `TicketReconciler` during rename, does not check target collisions consistently across UI entry points, never verifies `renamePage` actually succeeded before rewriting child links, and waits until after `patchPageBlock1` to update `store`. A silent `renamePage` no-op or a transient Block 1 read error leaves both old and new names alive.
- **Key Codebase Touchpoints:**
  - `src/data/mutations.ts` (`renameEntity`, `renamePagePreservingRoute`)
  - `src/data/reconcile.ts` (`TicketReconciler` — expose `withTicketSuppressed(ticketId, fn)` or `suppressTicket`)
  - `src/main.ts` (`renameEntityFromUi` — wire reconciler suppression and drop duplicated target pre-check)
  - `src/__tests__/reconcile.test.ts` (or a dedicated rename lifecycle test file)
- **Scope (Least-Invasive Fix):**
  1. Serialize `renameEntity` per ticket ID (or via a lightweight rename lock) in `src/data/mutations.ts`.
  2. Unify target-collision pre-check inside `renameEntity` (if `newPageName` exists and `isPageConfirmedEmpty`, delete the empty stub; if non-empty, throw) and remove the duplicated pre-check in `src/main.ts` (`renameEntityFromUi`).
  3. Suppress `TicketReconciler` for `existing.ticketId` across `renameEntity` so `DB.onChanged` from our own `renamePage` and `repairReferencesAfterRename` never fires a mid-rename false conflict.
  4. Immediately after `renamePagePreservingRoute`, verify `getPage(newPageName)` exists (and for non-case-only renames, `getPage(oldName)` is gone or empty); if `renamePage` silently no-oped, throw before `repairReferencesAfterRename` or `patchPageBlock1`.
  5. Call `store.renameLocalEntity(existing.originalName, newPageName)` **immediately after** verifying the rename (before `repairReferencesAfterRename` and `patchPageBlock1`), so a later transient Block 1 error never leaves the old name stranded in `store`.
- **Acceptance Criteria:**
  - Silent `renamePage` no-op throws without rewriting child links or mutating `store`.
  - Transient `patchPageBlock1` failure after `renamePage` still leaves `store` on the new name (zero ghost duplicate).
  - Overlapping renames of the same entity serialize cleanly; mid-rename `DB.onChanged` does not trigger a false conflict.
  - Graph-switch safety (`store.graphEpoch` / `GraphChangedError`) and `isPageConfirmedEmpty` delete safety are preserved.
  - Covered by Vitest tests; `npm run check` passes.

---

### `DT-6` — Surface Undo-Revived Duplicates Read-Only & Fix Virtual-Stub Emptiness Check

- **Worktree / Branch:** `DT-6-undo-duplicate-visibility-and-virtual-stub-emptiness`
- **AI Conversation:** `DT-6 - Surface undo-revived duplicates and fix virtual stub emptiness`
- **Model / Effort:** Sonnet / Pro — Medium
- **Parallel / Dependencies:** Wave 1 (parallel with `DT-1`; no dependencies)
- **Problem:**
  1. Pressing `Cmd+Z` on a block after a rename reverts it to `[[Tasks/(T-N) Old]]`, causing Logseq OG to recreate `Old`. Because `fromHistory === true` skips `pendingChangedBlocks`, `store` never learns about `Old` until a full reload.
  2. When a user edits a link in Markdown to rename a task, Logseq creates a virtual stub with no `.md` file yet; if `getPageBlocksTree` returns `null`, `isPageConfirmedEmpty` returns `false`, turning a clean auto-rename into a persistent duplicate conflict.
- **Key Codebase Touchpoints:**
  - `src/data/dbChangeProcessor.ts` (`enqueue`, `processBatch`)
  - `src/data/pageEmptiness.ts` (`isPageConfirmedEmpty`)
  - `src/__tests__/dbChangeProcessor.test.ts`, `src/__tests__/pageEmptiness.test.ts`
- **Scope (Least-Invasive Fix):**
  1. In `src/data/dbChangeProcessor.ts`: keep the strict B2.6 rule (**zero writes** on undo/redo so Logseq's redo stack stays intact), but when `fromHistory === true`, still scan `blk.content` with `extractEntityLinksFromText` and add any referenced entity page not currently in `store` to `changedPages` so `store.refreshPages` immediately detects the revived duplicate page (surfacing it in the Hub conflict banner right away rather than silently drifting).
  2. In `src/data/pageEmptiness.ts`: when `getPageBlocksTree` returns `null`/`undefined` (without throwing), still run the Datalog `:block/name` + `:block/uuid` identity check and `:block/page` block query — confirm empty **only** if Datalog matches the exact page UUID and confirms zero blocks (`contents.length === 0`). Keep returning `false` on any throw, UUID mismatch, or non-empty block.
- **Acceptance Criteria:**
  - `Cmd+Z` reviving an old entity link never triggers any plugin write (redo stack intact), yet immediately surfaces the revived page in `store.getDuplicateTicketConflicts()`.
  - A freshly created virtual stub whose `getPageBlocksTree` returns `null` but whose Datalog UUID matches with zero blocks resolves `isPageConfirmedEmpty === true`; an unreadable/unindexed/mismatched page still resolves `false`.
  - Covered by Vitest tests; `npm run check` passes.

---

## Wave 2

### `DT-2` — Deduplicate Store Entities by Page UUID & Prevent Stale-Name Resurrection

- **Worktree / Branch:** `DT-2-uuid-store-dedupe-and-stale-ref-guards`
- **AI Conversation:** `DT-2 - Deduplicate store entities by page UUID and guard stale references`
- **Model / Effort:** Pro / Opus — Medium–High
- **Parallel / Dependencies:** Wave 2 (parallel with `DT-4`; depends on `DT-1`)
- **Problem:**
  Three ways stale page names turn into duplicates:
  1. Native/external Logseq renames leave the old name in `store` alongside the new name with the **same `uuid`**.
  2. Concurrent edits (`applyTaskFields`, `applyProjectFields`, `touchEditedTimeIfNeeded`, bulk migrations) finish after a rename and `upsertLocalEntity` the pre-rename `existing` record back into `store`.
  3. Modals/pickers holding a pre-rename `project` or `parentTask` string write `[[Old Name]]` into Block 1, causing Logseq OG to recreate the old page.
- **Key Codebase Touchpoints:**
  - `src/data/store.ts` (`applyLocalUpsert`, new `getEntityByUuid`)
  - `src/data/mutations.ts` (`createTask`, `applyTaskFields`, `applyProjectFields`, `touchEditedTimeIfNeeded`, `applyStatusMigrations`, `renameCustomPropertyKeys`)
  - `src/__tests__/storeIndex.test.ts`, `src/__tests__/reconcile.test.ts` (or dedicated mutation/store concurrency tests)
- **Scope (Least-Invasive Fix):**
  1. In `TaskManagerStore.applyLocalUpsert`: if `record.uuid` matches an existing entry under a different `lowerName`, evict that stale entry before upserting `record`. Expose `getEntityByUuid(uuid)`.
  2. In `EntityMutations` (`applyTaskFields`, `applyProjectFields`, `touchEditedTimeIfNeeded`, `applyStatusMigrations`, `renameCustomPropertyKeys`): after `await patchPageBlock1(...)`, re-resolve the live record by `lowerName` or `uuid` before calling `store.upsertLocalEntity`; if the entity was deleted, skip the upsert (remove the `?? existing` fallback in `touchEditedTimeIfNeeded`).
  3. In `createTask` and `applyTaskFields`: before writing `project::` or `parent-task::`, if the passed string parses as a `P-N`/`T-N` that is missing from `store` by page name, resolve its live `originalName` via `store.entitiesByTicketId.get(ticketId)` so stale modal/picker refs write the current renamed target.
- **Acceptance Criteria:**
  - Native Logseq rename of a zero-backlink page refreshes cleanly with zero duplicate conflict.
  - Concurrent `updateTaskFields` / `touchEditedTimeIfNeeded` + `renameEntity` never resurrects the old page name.
  - Submitting a stale pre-rename project/parent name writes the current renamed page link instead of recreating the old page.
  - Covered by Vitest tests; `npm run check` passes.

---

### `DT-4` — Guard Navigation, Back History, Inline Pills & Mid-Edit Blur Against Stale Names

- **Worktree / Branch:** `DT-4-guard-navigation-pills-and-blur-renames`
- **AI Conversation:** `DT-4 - Guard navigation, Back history, inline pills, and mid-edit blur`
- **Model / Effort:** Sonnet / Flash — Medium
- **Parallel / Dependencies:** Wave 2 (parallel with `DT-2`; depends on `DT-1`)
- **Problem:**
  Navigating to a stale pre-rename page name makes Logseq OG create that page on the fly. This happens via: (1) `Cmd+[` (Back) after a detail-page rename because `taskHeader`/`projectHeader` calls `pushState` after `renamePage`, (2) clicking a stale inline pill, breadcrumb, or rich-title link, and (3) a background re-render detaching an active inline title `<input>`, firing `blur` and committing a half-typed rename.
- **Key Codebase Touchpoints:**
  - `src/main.ts` (`openPage`)
  - `src/ui/context.ts` (optional `replace` option if needed on `openPage`)
  - `src/ui/taskHeader.ts`, `src/ui/projectHeader.ts`, `src/ui/inlineTitleCell.ts`
  - `src/host/inlinePills.ts`
  - `src/__tests__/inlinePills.test.ts`, `src/__tests__/uiPrimitives.test.ts` (or header/inline-title tests)
- **Scope (Least-Invasive Fix):**
  1. In `src/main.ts` (`openPage`): if `pageName` parses as an entity (`T-N`/`P-N`) not found in `store` by `lowerName`, redirect to `store.entitiesByTicketId.get(ticketId)?.originalName` (when present) before calling `pushState`/`openInRightSidebar`. Support a `replace` option (`logseq.App.replaceState`) and use it in `taskHeader.ts` and `projectHeader.ts` post-rename.
  2. In `src/host/inlinePills.ts`: when `getEntity(pageLower)` misses on a mounted pill, fall back to `getEntityByTicketId(parsed.ticketId)` so stale inline pills still render and mutate/open the live renamed entity (also addresses `B2.3`).
  3. In `inlineTitleCell.ts`, `taskHeader.ts`, and `projectHeader.ts`: ignore `blur` commits when `!input.isConnected` (DOM teardown from a background re-render).
- **Acceptance Criteria:**
  - Clicking a stale inline pill, breadcrumb, or rich-title link opens the live renamed page without recreating the old page.
  - Renaming on a detail page uses `replaceState` (no stale old-name entry pushed right behind it).
  - Re-rendering the Hub or header while an inline title input is focused cancels cleanly instead of committing a partial title.
  - Covered by Vitest/jsdom tests; `npm run check` passes.

---

## Wave 3

### `DT-3` — Live Prefix Check in `allocateUniquePageName` & Preserve Pre-Settle ID Counters

- **Worktree / Branch:** `DT-3-live-id-allocation-and-counter-settle`
- **AI Conversation:** `DT-3 - Live prefix check in ID allocation and preserve pre-settle counters`
- **Model / Effort:** Sonnet / Pro — Medium
- **Parallel / Dependencies:** Wave 3 (parallel with `DT-5`; depends on `DT-2`)
- **Problem:**
  `store.hasHydratedGraph` flips `true` on the first partial `getAllPages()` pass (even before `Tasks/*` or `[[Tasks]]` are indexed). Once `true`, `allocateUniquePageName` skips `getAllPages()` and only checks exact-title `getPage(candidate)`, reusing existing IDs if a task wasn't hydrated yet or was created via `Cmd+K` / file sync. Also, an early pre-settle counter bump is overwritten when `[[Tasks]]` settles from disk.
- **Key Codebase Touchpoints:**
  - `src/data/mutations.ts` (`allocateUniquePageName`)
  - `src/data/store.ts` (`performHydrateOnce`, `settleGraphState`)
  - `src/__tests__/mutationsCreate.test.ts`, `src/__tests__/hydration.test.ts`
- **Scope (Least-Invasive Fix):**
  1. In `EntityMutations.allocateUniquePageName`: query Logseq via a fast Datalog prefix query (`[(clojure.string/starts-with? ?name "tasks/(t-")]` / `"projects/(p-"`) to collect all live entity page names in the DB (fall back to `getAllPages()` if Datalog is unavailable; throw rather than silently allocating `T-1` if neither can read on an unhydrated graph). Feed those names into `existingNames` and check ticket-ID uniqueness against them.
  2. In `TaskManagerStore.performHydrateOnce` / `settleGraphState`: when `tasksGraphState.found` is true, preserve `max(disk.nextTaskId, local.nextTaskId)` and `max(disk.nextProjectId, local.nextProjectId)` (and persist if memory was higher) instead of letting disk overwrite a higher pre-settle counter.
- **Acceptance Criteria:**
  - Creating a task right after partial hydration or after an external `Cmd+K` empty `Tasks/(T-N) ...` page never reuses `T-N`.
  - Pre-settle `nextTaskId` / `nextProjectId` bumps survive hydration settling against a lower disk counter.
  - Covered by Vitest tests; `npm run check` passes.

---

### `DT-5` — Repair Custom `Node` Property Links on Rename & Guard `prepareNodePage`

- **Worktree / Branch:** `DT-5-repair-custom-node-links-and-guard-create`
- **AI Conversation:** `DT-5 - Repair custom Node property links on rename and guard page creation`
- **Model / Effort:** Sonnet / Flash — Low–Medium
- **Parallel / Dependencies:** Wave 3 (parallel with `DT-3`; depends on `DT-1`)
- **Problem:**
  `repairReferencesAfterRename` only fixes `project::` and `parent-task::`, leaving custom `Node` (`page-link`) properties pointing to renamed entities (recreating old pages on re-parse). Additionally, `prepareNodePage` calls `createPage` on arbitrary input, allowing a filtered Node picker to create a non-empty duplicate `Tasks/(T-N) ...` page.
- **Key Codebase Touchpoints:**
  - `src/model/properties.ts` (`replacePropertyLinkTarget` / multi-link replacement helper)
  - `src/data/mutations.ts` (`repairReferencesAfterRename`, `prepareNodePage`)
  - `src/__tests__/properties.test.ts`, `src/__tests__/customProperties.test.ts`
- **Scope (Least-Invasive Fix):**
  1. Add a pure helper in `src/model/properties.ts` to rewrite matching `[[oldPageName]]` targets inside single or comma-separated multi-link property values (handling `[[A]], [[B]]` safely without touching unrelated links).
  2. Extend `repairReferencesAfterRename` in `src/data/mutations.ts` to also check `page-link` custom properties on all Tasks and Projects whose raw value references `oldPageName`.
  3. In `EntityMutations.prepareNodePage`: if the missing target `name` parses as a `T-N`/`P-N` whose `ticketId` already exists in `store`, return a clear validation error string instead of calling `createPage`.
- **Acceptance Criteria:**
  - Renaming a Task/Project updates single and multi-value custom `Node` properties referencing it across both Tasks and Projects.
  - Typing a colliding `Tasks/(T-N) ...` / `Projects/(P-N) ...` name into a filtered custom `Node` field returns an error without creating a duplicate page.
  - Pure model + mutation tests pass; `npm run check` passes.

---

## Deliberately Out of Scope (Extreme Edge Cases / Deferred)

- **Offline multi-device ID collisions** (two offline machines allocating `T-N` before syncing): inherent to sequential IDs in file-synced Markdown; best handled in the upcoming resolution-flow redesign.
- **Auto-renaming outer tasks when a nested `[[Page]]` inside their title is renamed** (e.g., renaming `[[Alice]]` when `T-2` is titled `Call [[Alice]]`): invasive cross-graph rename side effects; click-time safety is covered by `DT-4`.
- **Conflict resolution modal & `resolveBy*` flows (`B1.1`):** deferred until duplicate prevention lands and the resolution UX is redesigned separately.
