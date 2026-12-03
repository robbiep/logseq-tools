# `logseq-advanced-task-manager`

Standalone **Logseq OG** plugin providing a Linear/Notion-style **Tasks & Projects** workflow backed 100% by native Logseq Markdown pages and Block 1 page properties. Full product & UX specification lives in `REQUIREMENTS.md`.

## Tech Stack & Commands

- **Target platform:** Logseq OG (`@logseq/libs` `^0.0.17`, Markdown file graphs). **Never** use Logseq DB-only APIs (e.g., `logseq.Experiments.registerBlockRenderer`).
- **Known audit findings:** `npm audit` reports `@logseq/libs`, `dompurify`, and `lodash-es`. Don't upgrade `@logseq/libs` (OG needs `0.0.17`) or add `overrides`: its `dist/lsplugin.user.js` pre-bundles both libraries, so overrides change nothing that ships.
- **Toolchain:** TypeScript 5 (`strict: true`, `noUnusedLocals`, `noUnusedParameters`), Vite 6, Vitest 5 + `jsdom`, ESLint 10 + `typescript-eslint`, vanilla TypeScript DOM UI (no React/framework dependency). Dev tooling needs Node `^22.13.0`, `^24`, or `>=26`.

Run all commands inside `logseq-advanced-task-manager/`:

```bash
npm install
npm run check       # typecheck + lint + test + build (run before finishing)
npm run typecheck   # tsc --noEmit
npm run lint        # eslint src (type-aware, correctness rules only)
npm test            # vitest run (unit + jsdom tests)
npm run build       # emits dist/index.html + dist/assets/
npm run build:qa    # QA build: Tasks Hub shows a branch/commit badge; from a worktree, writes to the main checkout's dist/
npm run dev         # vite dev server
```

CI (`../.github/workflows/logseq-advanced-task-manager.yml`) runs `npm ci && npm run check` on Node 24 for pull requests and pushes to `main` that touch this sub-project or the workflow.

To smoke-test in Logseq OG: build with `npm run build`, enable **Settings → Advanced → Developer mode**, then **Plugins → Load unpacked plugin** targeting `logseq-advanced-task-manager/`.

## Linting

`eslint.config.mjs` enables bug-catching rules only; don't add stylistic or formatting rules.

- `no-floating-promises` accepts `void promise`, which silences the rule without handling rejections. Use `void` only when the callee handles its own errors; otherwise `await` it, wrap it in `reportFailure(...)`, or add `.catch(...)`.
- Don't pass an `async` function where the caller ignores the result (DOM listeners, command palette and `onRouteChanged` callbacks). Name the async handler and call it as `(e) => void handler(e)` if it catches everything itself, or with `.catch(...)` if it can reject.

## Core Data & Plugin Contracts

Preserve these contracts unless explicitly asked to change them:

- **Page-name identity (single source of truth):**
  - Tasks: `Tasks/(T-<N>) <Title>`
  - Projects: `Projects/(P-<N>) <Title>`
  - Parse type, ticket ID, and display title exclusively from `page.originalName` (fallback `page.name`). Never add `task-type::`, `task-id::`, or `title::` properties.
- **Block 1 native page properties:**
  - Task: `status`, `project`, `priority`, `scheduled`, `due`, `parent-task`, `labels`, `created`, `edited`, `status-changed`
  - Project: `status`, `priority`, `start-date`, `target-date`, `labels`, `created`, `edited`, `status-changed`
  - Dates use `[[<Journal Date>]]` formatted with the graph's `preferredDateFormat`; `created`, `edited`, and `status-changed` store plaintext `<preferredDateFormat> HH:mm` timestamps without `[[...]]` links (all stamped on creation; `edited` updated on real entity edits; `status-changed` updated only when `status` actually changes, via plugin UI, linked `TODO` sync, or a hand-edit of `status::`; neither touched by sort/reorder or housekeeping such as Settings status migrations). After every hydration, `EntityMutations.backfillStatusChangedTimestamps()` idempotently fills a missing `status-changed` from `edited` (falling back to `created`) without bumping `edited`. All three are read-only in the UI and sortable (`created`, `edited`, `statusChanged`).
  - Numeric dates are ambiguous without the graph's format: always pass `store.dateFormat` to the parsing, comparison and display helpers in `model/dates.ts` and to the `dateFormat` argument/option of the `model/query.ts` filter and sort functions. The parameter is optional (month-first when omitted), so the typechecker won't catch a missed call site.
  - Clearing a field removes its property line cleanly; updating preserves all unrelated user properties and never touches Block 2+.
- **Cross-platform graph state (`[[Tasks]]` metadata comment):**
  - Graph-scoped state is persisted on the `[[Tasks]]` page inside a single-line HTML comment block: `<!-- latm-state: {"v":1,...} -->`.
  - Stored in `[[Tasks]]`: `taskStatuses`, `projectStatuses`, `labelColors`, `savedViews`, `projectSavedViews`, `viewSorts` (keyed by `preset:<tab>`, `project:<P-N>`, and `task:<T-N>`, storing immutable `ticketId`s in `manualOrder` with no `[[...]]` wiki-links), `nextTaskId` / `nextProjectId`, and `hubViewState` (persisting active Hub pane, status-group tab, layout `viewMode`, filters, grouping, sort, nested-subtask and `showClosedSubtasks` visibility across sessions; `showClosedSubtasks` is also stored per saved view, default `false`).
  - **Never-reused ticket IDs (`nextTaskId` / `nextProjectId`):** optional monotonic floors (sanitized by `sanitizeNextEntityId`: integer `>= 1`, else omitted). `allocateUniquePageName` starts at `max(computeNextNumericId(...), persisted floor)`; `createTask`/`createProject` and `TicketReconciler.resolveByReassigningNewId` then call `EntityMutations.advanceNextEntityIdCounter` (floor = `numericId + 1`). Hydration never writes them, so older graphs gain them on the next create/reassign/delete. `mergeGraphStates` and `mergeGraphStateForWrite` always take the max of the defined values (ignoring `base`), so a counter never moves backward.
  - **Delete cleanup:** `applyDeleteTask`/`applyDeleteProject` apply `buildDeleteCleanupGraphStatePatch` (`model/graphState.ts`) after `deletePage`: floors the counter past the deleted ID, drops `viewSorts['task:T-N' | 'project:P-N']`, strips a deleted task from every `manualOrder` (`viewSorts` + `savedViews`), and strips a deleted project (ticket ID or legacy lowercased page name) from `savedViews[*].filter.projects` and `hubViewState.tasks.filter.projects`.
  - **Comment escaping:** both comment formats serialize through `stringifyForHtmlComment` (`src/model/commentJson.ts`), which writes `[[`, `]]`, and `-->` as JSON `\uXXXX` escapes inside string literals only (never a whole-JSON replace, which would corrupt nested arrays).
  - **Project filters by ticket ID:** Task `filter.projects` (in `savedViews`, `hubViewState`, and live Hub state) stores immutable project ticket IDs (`'P-3'`) plus the `'__unassigned__'` sentinel, so filters survive project renames. Legacy lowercased page-name entries are migrated on sanitize/clone (`normalizeProjectFilterEntry` / `sanitizeProjectFilterList` in `model/views.ts`) and still match in `filterTasks`/`filterProjects` (`resolveProjectFilterKey` in `model/query.ts`).
  - **Status rename/delete:** saving Settings rewrites status filters in `savedViews`, `projectSavedViews`, and `hubViewState`, plus the live filters of mounted Hubs (`ctx.rewriteLiveHubStatusFilters`), which are not re-read from `hubViewState` after hydration.
  - **Status history (per entity page, not `[[Tasks]]`):** each Task/Project's status transitions live in one single-line `<!-- latm-status-history: {"v":1,"entries":[{"at","from","to"}]} -->` block on that entity's own page (no ticket ID stored; a legacy `"id"` field is ignored; `from: null` = initial status at creation, capped at 200 newest, no wiki-links), so it is deleted atomically with the page. On entity pages (main view and Right Sidebar) `pageViews.ts` hides that block by its `blockid` UUID (`store.statusHistory.getBlockUuids`; Logseq renders the comment as an empty bullet, so it can't be matched by text) with `.latm-hidden-status-history-block`, and starts `loadForEntity` on first sight of a not-yet-loaded entity (the history section shows a `…` loading state meanwhile). Entity creation writes `[Block 1, blank note block, history]` (or `[Block 1, body, history]`; promotion with children passes `skipInitialBlankBlock`) so a new page always shows an editable bullet. `[[Tasks]]` holds only `latm-state`; old `[[Tasks]]` history blocks are neither read nor migrated. Managed by `StatusHistoryStore` (`store.statusHistory`), a lazy cache keyed by ticket ID: never loaded at startup; filled from trees `store.refreshPages` already fetched (`hydrateFromBlocks`), by `loadForEntity`, or by writes. Writes (`recordOnPage`, `mergeAndWriteOnPage`) are serialized per ticket, always merge the entries already on disk first (so edits from the Hub/bulk to never-opened pages lose nothing), consolidate duplicate history blocks into the first, and abort on graph change; `recordOnPage` reuses the tree `patchPageBlock1` read. Deleted entities are only `evict`ed from the cache. Transitions are recorded by `updateTaskFields`/`updateProjectFields` (UI, bulk, linked `TODO` sync), entity creation, and `touchEditedTimeIfNeeded({ previousStatus })` for hand-edited `status::`; never by Settings status migrations. `status-changed::` stays as the cached latest-transition timestamp for sort/filter.
  - Remaining in machine-local `logseq.settings`: `hideRawPropertiesOnEntityPages`, `defaultHubGroupBy`, `showCompletedByDefault`, `enableLinkedTodoSync`.
  - `DB.onChanged` watches `[[Tasks]]` to hot-reload external sync changes while suppressing self-writes by comparing serialized payloads.
  - **Read-and-merge writes:** `GraphStatePersistence.writeToTasksPage(state, { defaultHubGroupBy, onMerged })` re-reads `[[Tasks]]` inside the write queue and writes `mergeGraphStateForWrite(base, disk, local)` (`model/graphState.ts`), never `state` blindly. `base` is the state `state` derives from: normally `lastKnownDiskState` (last state read with `found` or written in this generation; cleared by `reset()`) captured when the write is *queued*, so a write queued behind another still sees that write's merged-in external changes as changes; but if a write that was pending at queue time has landed since (`lastSuccessfulWrite: { seq, local }`, cleared by `reset()`), that write's sanitized *local* state, so what it added and this write removed (add-then-delete across back-to-back writes, e.g. S3.2 delete pruning) is a local deletion, not resurrected. Merge: `disk == base` → local as is; `base == null` → `mergeGraphStates([local, disk])` union; else 3-way per field (whole-value `taskStatuses`/`projectStatuses`/`hubViewState`: disk unless changed locally; `labelColors`/`viewSorts` per key; `savedViews`/`projectSavedViews` per `id`, so local deletions stick and external additions survive). When the written state differs from `state`, `onMerged` lets `TaskManagerStore` adopt it (rebasing any newer pending local edit with the same merge) and `notify()` without another write; it never fires after a graph switch. All `[[Tasks]]` page writers must go through the private `enqueueTasksWrite(work)` queue (generation-captured, never left rejected).
  - **Write safety:** `store.updateGraphState()` only persists once `[[Tasks]]` state has *settled* for the current graph (`store.hasSettledGraphState`: metadata `found`, or confirmed `no-page`/`empty-page`/`no-metadata` by a hydration that returned graph pages; never after `error`/`unavailable`). Earlier changes stay in memory and are flushed on a confirmed-absent settle or discarded when on-disk metadata is found (disk wins). `GraphStatePersistence.reset()` bumps a generation so queued/in-flight writes from the previous graph abort before any further `[[Tasks]]` mutation.
- **Plugin metadata & commands (`package.json` & `src/main.ts`):**
  - `logseq.id`: `logseq-advanced-task-manager`
  - Settings keys (`logseq.useSettingsSchema`): `hideRawPropertiesOnEntityPages`, `defaultHubGroupBy`, `showCompletedByDefault`, `enableLinkedTodoSync`
  - Slash commands: `/New Task`, `/New Project`, `/Promote to Task`
  - Block context menu: `Promote to Task`
  - Command Palette: `Open Tasks Hub`, `New Task`, `New Project`, `Promote Current Block to Task`

## Module Layout & Key Entry Points

- `src/main.ts`: Plugin bootstrap, settings schema, style injection (`logseq.provideStyle`), commands, `onRouteChanged` / `DB.onChanged` / `onCurrentGraphChanged` / `onSettingsChanged` hooks, and `beforeunload` teardown.
- `src/styles.ts`: All scoped `.latm-*` CSS using Logseq theme variables (`--ls-*`) with light/dark fallbacks.
- `src/buildInfo.ts`: `__LATM_QA_BUILD__` stamp (branch, commit, dirty, worktree, builtAt) defined by `vite.config.ts` only in `--mode qa` (`null` otherwise and in Vitest), plus the Tasks Hub QA badge.
- `src/reportFailure.ts`: `reportFailure(ctx, promise, label?)`, the shared terminal handler that logs a rejection and shows an error toast (a `GraphChangedError` is shown as a warning with its own message; `showFailureToast` does the same for caught errors). Wrap every fire-and-forget edit that doesn't catch its own errors (e.g. `reportFailure(ctx, mutations.updateTaskFields(...))`); never bare `void mutations.*`.
- `src/model/` (**100% pure — zero `@logseq/libs` or DOM imports**):
  - `types.ts`, `commentJson.ts` (HTML-comment-safe JSON serialization), `graphState.ts` (`<!-- latm-state: ... -->` serialization/parsing/migration helpers, duplicate-block union `mergeGraphStates`, write-time 3-way `mergeGraphStateForWrite`), `naming.ts` (parse/format/sanitize/nextId), `properties.ts` (Block 1 parsing, non-destructive patching, rename link rewriting), `workflows.ts` (status definitions, semantic categories, unknown-status fallback, marker ↔ category mapping), `dates.ts` (date formatting, natural-language & Org timestamp parsing, overdue logic), `hierarchy.ts` (cycle-safe subtask trees, `buildFilteredTaskTree` keeping filtered-out ancestors as read-only context rows, cycle prevention, progress rollups excluding `canceled`), `query.ts` (filter/sort/group engine, hierarchy-preserving status-tab filtering via `filterTasksForHierarchicalTab` + manual-order materialization & reordering, keeping 0-task projects + `Unassigned`), `views.ts` (pure saved custom view snapshot/apply/dirty-check/sanitization helpers), `statusHistory.ts` (`latm-status-history` comment serialize/parse/merge/cap helpers), `legacy.ts` (legacy `TODO` promotion & linked-block parsing), `pageIndex.ts` (`[[Page]]` trigger detection, title link segment parsing, page candidate ranking), `reconcile.ts` (duplicate ticket-ID detection, canonical entity choice, edited-link collision classification).
- `src/data/`:
  - `graphState.ts`: Reads/writes `<!-- latm-state: ... -->` on `[[Tasks]]` with serialized, generation-guarded write queueing (`enqueueTasksWrite`), 3-way read-and-merge before every write, and self-write suppression.
  - `store.ts`: O(1) cache (`tasksByLower`, `projectsByLower`, `entitiesByTicketId`, monotonic `version`) hydrated via `getAllPages()` + batch Datalog `:block/pre-block?` query + `[[Tasks]]` graph state; incremental `refreshPages()` skips `notify()` on unchanged entities.
  - `mutations.ts`: Conflict-checked CRUD (ticket-ID allocation and the page create/rename that claims it run inside `withCreationLock()`, shared with `TicketReconciler.resolveByReassigningNewId`; once hydrated, allocation uses the store instead of `getAllPages()`), bulk Task/Project field, label & delete helpers (progress via `setBulkProgressListener`), `project::` cascading to descendant subtasks, `renameEntity()` with property-link repair, and safe delete (detaching tasks / re-parenting subtasks).
    - **Graph-switch safety (keep for every new write path):** Logseq's API always targets the graph open *now*. Each operation captures `store.graphEpoch` (bumped by `resetForGraphChange()`) and calls `assertGraph(epoch)` after every `await` and before every write, throwing `GraphChangedError` (`graphChanged.ts`); bulk helpers turn that into "interrupted: N of M … in <graph>". Address existing entity pages only by their cached page uuid (`resolveEntityPageUuid`), never by name: `prependBlockInPage`/`appendBlockInPage` with a missing page name *create* that page. Background housekeeping (`touchEditedTimeIfNeeded`, status-changed backfill) stops silently instead.
  - `dbChangeProcessor.ts`: `DbChangeProcessor` behind `logseq.DB.onChanged`: classifies changed blocks (resolving `page: { id }` to names at batch start), debounces (180ms) into batches run strictly one at a time on a single promise chain, isolates each stage (`[[Tasks]]` state, `refreshPages`, per-page `touchEditedTimeIfNeeded`, `todoSync`, `reconciler`, rescan) reporting failures via `onStageError`, and drops pending/in-flight work on `resetForGraphChange()` (called from `onCurrentGraphChanged`), `destroy()`, or a moved `store.graphEpoch`. While a changed block of an entity page is being edited, its `touchEditedTimeIfNeeded` stamp is deferred (keeping the pre-edit status as the transition baseline, so partial `status::` keystrokes never reach status history) until `scheduleFlushDeferred()` (editor `focusout` / route change), a bounded re-check (~450ms then ≤20×650ms), or the next batch finds editing ended; deferred pages are dropped on graph change/destroy.
  - `editingState.ts`: `isBlockActivelyEditing` / `isAnyBlockActivelyEditing(uuids, hostDoc)`, shared by `TicketReconciler` and `DbChangeProcessor`: a focused `<textarea>` in `.editor-wrapper` (its `[blockid]`, or conservatively "editing" when absent; cross-realm-safe duck typing), else `logseq.Editor.checkEditing()` (errors = not editing).
  - `hydration.ts`: `GraphHydrationController` startup/graph-change hydration with retry and settle schedules while Logseq is still indexing.
  - `pageIndex.ts`: `PageIndex` cached page search backing `[[Page]]` autocomplete.
  - `reconcile.ts`: `TicketReconciler` handling of changed blocks that introduce conflicting ticket-ID links (deferred while editing) and conflict resolution actions.
  - `promote.ts`: Block-to-Task promotion; with "move children" the source block's direct children (and their subtrees) move to the Task page via `blockMove.ts`, and the source block is replaced with the Task link only after every move is confirmed.
  - `blockMove.ts`: `moveBlocksToPageEnd(targetPage, uuids)`, the shared UUID-preserving `Editor.moveBlock(src, anchor, { before: false, children: false })` move (verified on Logseq OG to carry nested subtrees across pages), anchored after the last top-level block that is not a `latm-status-history` block (so moved notes stay above the trailing history block; a history-only page gets them before its first history block), with a temporary anchor for block-less pages and a read-back check that every block landed on the target page. Used by promotion and by `TicketReconciler`'s "rename canonical (merge notes)", which only deletes the duplicate after its notes are confirmed moved; that merge never moves the duplicate's history block but merges its entries into canonical's via `statusHistory.mergeAndWriteOnPage`. Never copy blocks with `insertBatchBlock` + `removeBlock` to move them: that mints new UUIDs and breaks `((block-refs))`.
  - `pageEmptiness.ts`: `isPageConfirmedEmpty(pageUuid, pageLowerName)`, the fail-safe check required before any `deletePage` of a presumed empty stub. `getPageBlocksTree` returning `null`/`undefined` or throwing is never "empty"; an empty/blank tree is cross-checked with Datalog (page name embedded as an escaped literal), and any doubt keeps the page. `model/reconcile.ts`'s `isPageBlocksEmpty` alone must never gate a delete.
  - `statusHistory.ts`: `StatusHistoryStore`, the lazy per-ticket cache + per-entity-page persistence of status history.
  - `todoSync.ts`: Unpromoted legacy `TODO` discovery + TTL-suppressed (`1500ms`) 2-way sync on `TODO [[Tasks/(T-N) ...]]` blocks.
  - `uuid.ts`: `normalizeUuid()`; coerce every `:block/uuid` from `datascriptQuery` rows through it (Logseq may return a string, `{ $uuid$ }`, or `{ uuid }`).
- `src/host/`:
  - `observer.ts`: Debounced `MutationObserver` on `parent.document.body`.
  - `inlinePills.ts`: Graph-wide inline Task/Project pills in `#main-content-container` and `#right-sidebar`.
  - `pageViews.ts`: Mounts `[[Tasks]]` Hub, Task Header, or Project Header above `.page-blocks-inner`, hides Block 1 / history blocks on entity pages (lazily loading history), plus the `data-latm-mount="status-history"` section directly above the first top-level `.references` (Linked References), falling back to after the page blocks until Logseq lazy-renders references.
  - `projectsRedirect.ts`: Replaces the main-view `[[Projects]]` route with `[[Tasks]]` (on route change and plugin load).
  - `searchResults.ts`: `SearchResultsManager` Task/Project rendering inside Logseq search (Cmd+K) and autocomplete results.
  - `sidebar.ts`: Injects `"Tasks"` shortcut into Logseq's left sidebar.
- `src/ui/`: Vanilla TS components (`icons.ts`, `popoverPosition.ts`, `statusPopover.ts`, `datePicker.ts`, `pickers.ts`, `iconPicker.ts`, `renamePopover.ts`, `pageAutocomplete.ts`, `entityPill.ts` (inline pill content & tooltip rows), `richTitle.ts` (titles with clickable `[[Page]]` links), `inlineTitleCell.ts` (inline title rename), `ticketColumn.ts` (aligned ticket-ID column), `groupedList.ts`, `sortUi.ts` (shared sort options & reorder handling), `savedViewsBar.ts` (saved view tabs & overflow menu), `taskHeader.ts`, `projectHeader.ts`, `tasksHub.ts`, `projectSelection.ts` (Projects pane multi-select + bulk bar), `bulkProgress.ts` (`BulkProgressDialog`: delayed warning dialog with summed progress across overlapping bulk operations, auto-closes, `Dismiss` button), `statusHistory.ts` (collapsible Status Change History section), `modals.ts`, `settingsDrawer.ts`, `context.ts`).
- `src/__tests__/`: Vitest unit & jsdom tests (`dateFormats`, `dates`, `dbChangeProcessor`, `editingState`, `graphState`, `graphSwitchWrites`, `hierarchy`, `hydration`, `inlinePills`, `legacy`, `modals`, `mutationsCreate`, `naming`, `pageAutocomplete`, `pageEmptiness`, `pageViews`, `promote`, `projectsRedirect`, `properties`, `query`, `reconcile`, `reportFailure`, `resourceCleanup`, `searchResults`, `statusHistory`, `statusManagement`, `tasksHub`, `testHarness`, `timestamps`, `todoSync`, `views`, `workflows`).
- `src/__tests__/helpers/` (shared test harness, self-tested in `testHarness.test.ts`):
  - `logseqFake.ts`: `createFakeLogseq()` in-memory pages/nested-blocks fake of the `logseq` API (`Editor`, `DB`, `App`, `UI.showMsg`, `settings`/`updateSettings`), every method a `vi.fn` spy; `installFakeLogseq(fake)` sets `globalThis.logseq` and returns a restore function; `fake.inspect.*` reads state without recording spy calls. `DB.datascriptQuery` returns `[]` unless overridden.
  - `factories.ts`: `createTaskRecord`/`createProjectRecord`, and `createMockStore`/`createMockMutations`/`createMockTodoSync`/`createMockUiContext`, which wrap REAL `TaskManagerStore`/`EntityMutations`/`TodoSyncManager` instances with spied methods (no Logseq I/O by default; `createMockStore({ io: 'logseq' })` calls through). Use these instead of hand-rolled partial stubs cast with `as unknown as`.

## Critical Logseq OG Host-DOM & Runtime Gotchas

1. **Cross-realm `instanceof` trap (iframe vs host document):**
   - Plugins execute inside a sandboxed `<iframe>` while manipulating `(window.top || window.parent).document`.
   - `hostNode instanceof Element` is **always `false`** across realms. In `observer.ts` (and any host DOM utility), always check `node.nodeType === 1` and duck-type `typeof el.matches === 'function'` / `typeof el.closest === 'function'`. Using `instanceof Element` in `isPluginOnlyMutation` causes an infinite observer feedback loop.
2. **Zero DOM churn on unchanged scans:**
   - Never unconditionally clear `textContent = ''` inside `MutationObserver` scans or `pageViews.sync()`.
   - `inlinePills.ts` diffs a `renderKey` per pill before touching DOM; `pageViews.ts` checks `mountedMain.renderedVersion !== store.version` and updates the `Logseq TODOs` badge in place. Rebuilding unchanged DOM breaks `:hover`, drops clicks between `mousedown` and `click`, and steals input focus.
3. **Never destroy React-owned DOM nodes:**
   - Hide Logseq's native elements via scoped CSS classes (`.latm-native-ref-hidden`, `.latm-hidden-native-title`, `.latm-hide-raw-props`, `.latm-hidden-status-history-block`) and insert plugin UI as sibling containers tagged with `data-latm-mount="..."` and class `forbid-edit`.
4. **Prevent Logseq outliner interference & popover self-dismissal:**
   - Stop `mousedown`, `mouseup`, and `click` propagation on mounted containers and interactive buttons (avoid `preventDefault()` on `<input>` / `<select>`).
   - Attach popover outside-click `doc.addEventListener('mousedown', onOutside, true)` inside `setTimeout(..., 0)` so the opening click cannot immediately close the popover.
5. **Non-destructive Block 1 handling:**
   - Always check `isPropertiesBlock(firstBlock.content)` before applying `.latm-hide-raw-props` or patching Block 1 in place. On manually created Task/Project pages whose Block 1 is prose, prepend a new properties block above it so user notes move safely to Block 2.
6. **2-way `TODO` sync loop prevention & status preservation:**
   - Suppress both `block:<uuid>` and `page:<lowerName>` in `TodoSyncManager` around plugin-initiated writes.
   - Only update Task `status::` from a linked `TODO` marker change when the semantic category differs (avoids clobbering custom statuses in the same category).
7. **`DB.onChanged` / `datascriptQuery` payload quirks (verified against OG 0.10.15 source):**
   - `DB.onChanged` blocks are raw `(d/pull db '[*] id)` results: `block.page` is only `{ id }`, never a name. `DbChangeProcessor` resolves page ids via `resolvePageName` (`Editor.getPage(id)`); never classify by `block.page.originalName` alone.
   - `datascriptQuery` runs string `:in` inputs through `cljs.reader/read-string`, so a page name like `tasks/(t-1) x` throws "Invalid symbol". Embed names as `JSON.stringify(name)` EDN string literals in the query text instead.
8. **`@logseq/libs` typing quirk:**
   - `logseq.Editor.getCurrentPage()` returns `PageEntity | BlockEntity | null`, so narrow `originalName` / `name` with `typeof ... === 'string'` before string operations.
9. **Hot-reload & unload hygiene:**
   - Every observer, timer, store/Logseq hook, popover, modal, drawer, sidebar item, injected mount, and `.latm-*` host class must be cleaned up in `logseq.beforeunload`.

## Testing Expectations

- Keep all new domain logic pure in `src/model/` with corresponding Vitest tests in `src/__tests__/`.
- Build `UiContext`s, stores, and mutations in tests with `src/__tests__/helpers/factories.ts` and the `logseq` host with `helpers/logseqFake.ts`. Never add `typeof store.x === 'function'`-style guards (or fallbacks) to production code to tolerate incomplete test stubs; fix the test double instead.
- Keep host-DOM stability regressions (cross-realm observer filtering, zero DOM churn on repeated scans, popover interactions, cleanup) covered in `src/__tests__/inlinePills.test.ts`.
- Always run `npm run check` inside `logseq-advanced-task-manager/` before finishing.
