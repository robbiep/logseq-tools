# `logseq-advanced-task-manager`

Standalone **Logseq OG** plugin providing a Linear/Notion-style **Tasks & Projects** workflow backed 100% by native Logseq Markdown pages and Block 1 page properties. Full product & UX specification lives in `REQUIREMENTS.md`.

## Task and Session Naming

When a task includes a `TASK_ID`, that identifier MUST be preserved in all generated session and worktree names. Task ID can be called Story, or Ticket. Format is usually "<TextID>-<NumericID>", for example "PROJ-42" or "F-1.2.1".

Naming conventions:

- **Conversation title:** `<TASK_ID> - <short task description>`
- **Worktree / Git branch:** `<TASK_ID>-<short-kebab-case-description>`

Rules:
- Never omit, abbreviate, or reinterpret the TASK_ID.
- Always put the TASK_ID at the beginning of the name.
- Do not use a semantic summary as a replacement for the identifier.
- Preserve the exact identifier, including periods and other punctuation, in conversation titles.
- For branch/worktree names, preserve the identifier using Git-compatible characters. Replace periods with hyphens if necessary.
- If the TASK_ID is missing, use the existing naming convention.

Examples:

Input:
TASK_ID: S1.2
Change the date datatype to datetime

Expected:
- Conversation: `S1.2 - Change date datatype to datetime`
- Worktree/branch: `S1-2-change-date-datatype-to-datetime`

## Editing This File

Many branches edit this file in parallel, and Git conflicts whenever two of them change the same line. To avoid that:

- **One fact per line.** Start each sentence or `;` clause on its own line, indented under its bullet (Markdown still renders one paragraph). Never join lines or re-wrap text you aren't changing.
- **One bullet per module.** Keep the `src/ui/` and `src/model/` bullets in alphabetical order, and insert new ones in place, not at the end.
- **No inventories.** Don't list what `ls` or `grep` already shows, such as test files or modules whose name explains them.
- **Only cross-cutting facts.** Add a contract, gotcha or rule that someone working in *another* file needs. Details of a single module go in that file's header comment. Most changes need no edit here.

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
npm run build:qa    # QA build: unminified JS; Tasks Hub shows a branch/commit badge; from a worktree, writes to the main checkout's dist/
npm run dev         # vite dev server
npm run perf        # headless reorder benchmark (src/__tests__/perf, skipped by npm test; LATM_PERF_SIZES=5000,50000, LATM_PERF_OUT=<json>)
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
  - Dates use `[[<Journal Date>]]` formatted with the graph's `preferredDateFormat`;
    `scheduled`, `due`, `start-date` and `target-date` may add a 24h time after the link, never inside it (`[[<Journal Date>]] HH:mm`; T-21308);
    records hold them as `<date>` / `<date> HH:mm` when hydrated and in the Block 1 form right after a local write, so read them only with `parseEntityDateTime` / `unwrapEntityDate` (`model/dates.ts`), never `stripWikiLink` or `parsePlaintextDate` (date-only, for custom `date` properties);
    `created`, `edited`, and `status-changed` store plaintext `<preferredDateFormat> HH:mm` timestamps without `[[...]]` links (all stamped on creation;
    `edited` updated on real entity edits, never for blank-only hand edits (U-7, see `dbChangeProcessor.ts`);
    `status-changed` updated only when `status` actually changes, via plugin UI, linked `TODO` sync, or a hand-edit of `status::`;
    neither touched by sort/reorder or housekeeping such as Settings status migrations).
    All three are read-only in the UI and sortable (`created`, `edited`, `statusChanged`).
  - Numeric dates are ambiguous without the graph's format: always pass `store.dateFormat` to the parsing, comparison and display helpers in `model/dates.ts` and to the `dateFormat` argument/option of the `model/query.ts` filter and sort functions.
    The parameter is optional (month-first when omitted), so the typechecker won't catch a missed call site.
  - **Manual order (Block 1 `latm` comment `order` key, B2.6):** base-62 fractional-index key (`model/fractionalIndex.ts`, sanitized by `sanitizeOrderKey`;
    malformed → unranked), never in `latm-state`.
    Hydration reads it from the pre-block query (`parseBlock1Meta` in `buildEntityRecord`);
    `refreshPages` from the fetched Block 1.
    `sortTasks` `custom` is purely manual: key by code point (`sortDir` respected), unranked last, ties by `numericId` only (never status/priority/due).
    **Projects use the same mechanism (F1.4):** `ProjectRecord.order`;
    `ProjectSortBy` `default` (labelled Manual, the "no sort" state) is manual order via `sortByManualOrder`, shared with `sortTasks` `custom`;
    drops go `handleProjectListReorder` (`ui/sortUi.ts`) → `planCustomOrderMove` → `EntityMutations.updateProjectOrders`.
    Ranks are global per project page (shared by every tab and saved view;
    renames/deletes need no cleanup).
    `planCustomOrderMove` returns nothing for a drop that keeps the displayed order.
    Drops call `planCustomOrderMove` (`model/query.ts`), which ranks lazily (only moved tasks, plus the unranked rows above the drop point on a first drop;
    never all tasks), rebalances equal-key runs, tightens bounds against hidden tasks, and mirrors bounds for `desc`.
    `EntityMutations.updateTaskOrders` (and `updateProjectOrders`, both via the private `updateEntityOrders`) applies ranks optimistically (`store.upsertLocalEntities`, incremental ticket index) then writes each task's Block 1 sequentially (`writeTaskOrder`: one `updateBlock` per task, so each moved task is one undo entry;
    a Block 1 that is not a properties block fails the write) without stamping `edited::`/`status-changed::` (own-write suppressed, graph-epoch guarded, unwritten ranks reverted on failure).
    Never persist manual order in `latm-state`.
  - Clearing a field removes its property line cleanly; updating preserves all unrelated user properties and never touches Block 2+.
  - **Block 1 `latm` metadata comment (B2.6, `model/latmBlock1.ts`):** per-entity plugin metadata lives in ONE single-line `<!-- latm: {"v":1,"order":"a0V","history":[{"at","from","to"}],"propsExpanded":true,"tasksExpanded":true} -->` comment that is always the LAST line of Block 1 (Logseq ignores property lines below it;
    `page-property` queries still match because Block 1 stays the pre-block).
    Empty keys and an empty comment are omitted (`propsExpanded` is written only as `true`, RED-2: the detail page's Properties toggle, `TaskRecord`/`ProjectRecord.propsExpanded` via `block1RecordFields` / `buildEntityRecord`, written by `EntityMutations.updateEntityPropsExpanded` with one Block 1 `updateBlock` exactly like an `order` write: optimistic, serialized per page (a newer toggle keeps its value when an older write lands), no `edited::`/`status-changed::` stamp, own-write suppressed, graph-epoch guarded, reverted on failure;
    a page without a properties block gets one regenerated in that same write (T-21159, `patchOrRegenerateBlock1Meta`): `created::` / `edited::` from the page's file (`data/pageFile.ts`; `UNKNOWN` when they can't be determined, never the current time) and the default `status::`;
    property edits (`applyTaskFields` / `applyProjectFields`) likewise fill in a missing `created::` and default `status::` (no history entry or `status-changed::`) in their own single write (`fillMissingOf`; housekeeping writes such as option rewrites and status migrations don't), decided by the Block 1 read for that write, never by the record;
    `tasksExpanded`, RED-12, is the Tasks (Project) / Subtasks (Task) section toggle, written only as `true` too, by `EntityMutations.updateEntityTasksExpanded`;
    both go through the shared `updateEntityBlock1Toggle`, whose writes share the page's one Block 1 write queue, `withBlock1WriteLock`, with every other Block 1 write (field edits, custom properties, orders, renames), so no read-modify-write loses another;
    RED-CLEAN-1);
    serialized via `stringifyForHtmlComment`;
    contents are untrusted (malformed JSON → empty, replaced on next write).
    `isPropertiesBlock` accepts property lines plus `latm` comment line(s) (so a stray property below it or a duplicated comment is repaired, never answered with a second prepended properties block);
    `patchPropertiesContent(content, updates, meta?)` writes properties above the comment, always re-emits the comment last (deduplicated), and replaces it when `meta` is given.
    **Why:** Logseq OG keeps one undo entry per block write, and any non-undo/redo write clears its redo stack, so every single-entity change must be exactly one Block 1 `updateBlock` (status + `edited::` + `status-changed::` + history entry, or a reorder) for native `Cmd+Z` / `Cmd+Shift+Z` to revert/reapply it atomically.
    Never add a second write to a single-entity change (linked `TODO` markers on other pages are the one exception and are written *before* Block 1, so the first undo reverts the status).
    `patchPageBlock1(entity, updates, epoch, { meta })` computes the next metadata from what is on disk in the same write.
    While Block 1 is open in Logseq's editor, `updateBlock` replaces only the editor's text and Logseq doesn't save a properties block until editing ends, so `patchPageBlock1` then patches that text (`readEditorText`), not the block's stored content;
  - **Undo/redo:** `main.ts` passes `isHistoryTx(txMeta)` (`txMeta['undo?']` / `['redo?']`, `dbChangeProcessor.ts`) to `DbChangeProcessor.enqueue(blocks, { fromHistory })`: those pages are refreshed (so status, history and order follow Block 1;
    their unconfirmed local writes are dropped first so the B2.4 stale-read guard never holds back an undo), but nothing is stamped, recorded or TODO-synced;
    the plugin must never write in reaction to an undo/redo, with ONE exception (DT-6): undo/redo blocks still go to `TicketReconciler.handleChangedBlocks` (as `historyUuids`, which lifts their post-write suppression), so undoing an inline link rename (`[[Tasks/(T-1) Alpha]]` → `Beta` → `Cmd+Z`) renames the task back once the block leaves edit mode.
    Only the block whose own inline edit renamed the ticket may do that, and only once: `renameCanonicalOverStub` records it in `TicketReconciler.inlineRenamedBlocks` (block uuid → ticket ID + old name, never for a history-triggered rename) and the undo consumes the record, so a further undo/redo of that block, or an undo/redo of any other block, never renames (no rename ping-pong;
    M-05).
    Every other undo/redo block is only refreshed (`refreshPages(..., { fromHistory })`).
    That reverse rename is a new transaction and clears Logseq's redo stack (accepted trade-off).
    Within one `DbChangeProcessor` batch the last change of a block wins: a regular edit undone before the flush is treated as history only (not stamped or TODO-synced), and a regular edit after an undo of the same block is a regular change (M-09).
    `isPageConfirmedEmpty` treats a `null` block tree (a link-created virtual stub) as empty only when Datalog matches the page uuid and finds zero blocks.
    Open single-entity labels pickers pass `live: liveEntityLabels(store, type, name)` (`ui/pickers.ts`) so their checkmarks follow an undo/redo while open (label writes aren't optimistic, so the picker ignores store values that are its own still-landing commits).
    Label colors are never persisted on label change (derived from the name by `getLabelColor`): `labelColors` is written only by the labels picker's edit-menu Color section (`onLabelColorChange: labelColorSaver(ctx)`, `ui/labelColorPalette.ts`, writes immediately) and by a label rename/delete (U-29, moves/drops the override).
    Overrides match labels ignoring case (`findLabelColorKey`);
    always edit them with `setLabelColorOverride` (drops case variants, normalizes `#rrggbb`, returns a new map, since lookups cache by map identity).
  - **Stale property anchors after a rename:** Logseq OG renders link-valued properties (`project::`, `parent-task::`, Page link) from `:block/properties-text-values`, which its `renamePage` does not rewrite, so those blocks keep rendering an old-name anchor (page properties and linked references) until re-parsed, and a pill or click over it recreates the old page.
    `repairReferencesAfterRename` therefore ends with `reparseStalePropertyLinks`: a Datalog query for blocks that ref the new page and whose text values still link the old name (exact target match), each force-saved with unchanged content via `updateBlock(uuid, content, { 'force?': true })` (OG's `save-block-if-changed!` `force?`;
    confirmed in Logseq OG 1.0.1), `edited::` suppressed.
    The block being edited (`checkEditing()`) is skipped: OG's `update_block` only replaces its editor text, dropping unsaved typing.
    Each re-save may add an undo step, so the first `Cmd+Z` after a rename can undo an empty re-save before the rename itself (DT-6).
  - **Uuid-less pages:** Logseq OG can return a page entity with no `uuid` (pages it creates by `:block/name` alone), and `getPageBlocksTree(undefined)` throws `Expected string, got: nil` inside Logseq (`get-page` → `parse-uuid`).
    Read trees via `pageTreeId(page, name)` (`data/uuid.ts`), never `page.uuid` alone;
    `isPageConfirmedEmpty` accepts a missing uuid (checked by name: one page entity, still uuid-less, no content).
    A uuid-less page is never cached as an entity (`buildEntityRecord` returns `null`;
    caching one adds a false second record for the ticket that the reconciler and `edited::` stamper act on).
    Links typed into a page-properties block (pre-block) create their target pages uuid-less, so a uuid-less link target is still a rename request;
    only one at a name the entity was renamed away from within the last minute (`mutations.wasRecentlyRenamedFrom`, recorded by `repairReferencesAfterRename`) is ignored, as Logseq's leftover from stale property text (no rename-back, no delete), and not even that in a block the user changed after that rename (seen while being edited, `TicketReconciler.userChangedBlocks`, compared against `mutations.renamedFromAt`;
    M-06), or the undo/redo of the block whose inline edit made the rename (`inlineRenamedBlocks`, above), where it is a rename back.
    A uuid-less leftover at the canonical name while the canonical's uuid now answers to the linked name is a native rename (external-rename repair), never a conflict (M-07).
    **Graph switches (M-19):** Logseq OG's APIs act on whichever graph is open now, so every multi-step write captures `store.graphEpoch` and re-checks it after each await (`assertGraph` before a write, `assertGraphAfterWrite` after one that landed);
    `deletePageKeepingRoute(name, epoch)`, `allocateUniquePageName(type, title, epoch)` and the reconciler's resolutions take the epoch of the reconcile that started them, and `main.ts` calls `TicketReconciler.resetForGraphChange()` / `EntityMutations.resetForGraphChange()` (plus clears `staleNamesToClean` and bumps `routeSeq`) on graph change and unload.
    `refreshOnePage` treats a uuid-less page like a missing one (drops a record cached under that name).
    `store.refreshPages` reads each page on its own and rethrows the first failure after the rest, so one bad page never leaves the others stale.
    Every `deletePage` must keep the route (OG's delete redirects to Journals first): inside `EntityMutations` use `withRoutePreserved`, elsewhere `mutations.deletePageKeepingRoute(name)`.
    `verifyRenameLanded` treats the rename as landed once the new name resolves to the entity's own uuid (a uuid-less page there, or another uuid, is a failed rename;
    a case-only rename must also show the new casing), whatever Logseq leaves at the old name (failing there left the store on the old name while Markdown used the new one, and a stale pill click recreated the old page).
  - **Transient Block 1 reads:** while Logseq OG re-parses a page file (e.g. after an app reload, Cmd+R) its tree can briefly read with a blank or missing Block 1.
    `patchPageBlock1` therefore refuses (throws) to write a blank/missing Block 1 while `page.properties` is non-empty, and `touchEditedTimeIfNeeded` (background stamp) only ever patches a Block 1 that already is a properties block (`onlyExistingPropertiesBlock`), otherwise skipping;
    never relax either, or a stamp replaces every property with a lone `edited::`.
    Regenerating a missing Block 1 (T-21159) also refuses above a prose first block (Block 1 may be missing from the tree). One exception for all of these: OG keeps the old `page.properties` when they are removed from the file outside Logseq, so they don't count when the page's `:file/content` is known to start without properties (`findPagesWithoutFileProperties`, `data/pageFile.ts`); `refreshPages` and `hydrate` (one query for all such pages) drop them from the record by the same check, so never trust `page.properties` alone.
- **Comments (T-21183, `model/comments.ts`):** native blocks on the entity's own page, never in `latm-state`, `latm-hub-view` or Block 1's `latm` JSON.
  - Schema: one top-level container `## Comments` + `latm-comments:: true` (no `collapsed::`: collapse is view state, see Page section), created with the first comment and removed with the last (one `removeBlock`).
    Each direct child is a comment: body plus `created::` / `edited::` in `<preferredDateFormat> HH:mm:ss` (`formatTimestampWithSeconds`;
    the entity's own stamps stay `HH:mm`).
    Only the marker property of a top-level block identifies a container, never the heading, and not inside a quote (up to its next blank line), where it is text.
    Don't make that check stricter: the outline hides any block whose rendered properties include the marker, so a refused one would show nowhere.
    Read and write contents only through `parseCommentContent` / `newCommentContent` / `editedCommentContent`.
  - Body rules, checked against Logseq's parser (mldoc 1.6.3): outside closed code fences a `- ` or `# ` line starts a new block and `key:: value` becomes a property.
    `- ` is saved as `• `;
    `# `, `key::` and a task marker at the start of the body (any case;
    it would trigger linked `TODO` sync) get a zero-width space that parsing removes.
    Property lines follow the body, but go first when it has a list, quote or footnote, which would swallow them (and lose `id::` on re-index), or starts with fenced code (Logseq inserts `id::` after the first line, so into the code) or an indented line (a block's first line loses its indent).
    Only the indent all lines share is dropped.
  - Hydration never loads bodies: `store.queryCommentSummaries` pulls the containers via `:block/refs` of the `latm-comments` page (a property scan instead when `:property-pages/enabled? false`, decided by the config on each hydration, never by an empty result) into `commentCount` / `commentsBlockUuid` on every record.
    Don't rewrite the pull as joins: DataScript would scan every block.
  - Bodies are lazy: `store.loadComments(pageName)` / sync `getCachedComments(entity)`, an LRU of 50 pages by page uuid.
    `refreshPages` keeps loaded pages current (hand edits, sync, undo/redo) and notifies even when only a body changed.
    A hydration reads no bodies, so it forgets every loaded page except unconfirmed local writes and notifies, and views load again;
    an entity leaving the store forgets its comments too.
    Page reads can finish out of order: take `beginCommentsRead()` before reading a tree and apply it through `applyReadComments` / `claimComments`, which drop a read older than what is in memory.
    A view that keeps comments itself, past the LRU, loads them with `store.loadCommentsRead`, which gives the revision they are from, and compares it with `store.commentsRevision(pageUuid)`: that moves when the page is read again or written, and on hydration.
  - Writes: `EntityMutations.addComment` / `editComment` / `deleteComment` (page name, comment block uuid), serialized per page;
    an identical `addComment` still in flight is returned instead of repeated.
    Each also stamps the entity's `edited::` as a second write (its own undo step).
    Call `suppressCommentEcho` right before every single write (the window is 2s and a write can wait longer for its turn).
    Insert with `focus: false`;
    `insertBatchBlock` always opens Logseq's editor on the new block.
  - Rendering: `renderCommentBody(ctx, body)` (`ui/commentBody.ts`) draws the tree from the pure `parseCommentMarkdown` (`model/commentMarkdown.ts`).
    Bodies are untrusted: never `innerHTML`, and links only from the parser's `href`s (explicit `http:` / `https:` / `mailto:`, or `www.` + a full host, opened as `https://`;
    any other target stays as source text).
    Both share `findCodeFences` with `model/comments.ts`, so storage and display agree on what is code.
    Task/Project links are pills resolved with `store.getLiveEntity`;
    the body doesn't watch the store, so whoever mounts it calls `refreshCommentBodyPills(ctx, root)` on store changes.
    A pill (`data-latm-comment-pill`) is the anchor mount of the popovers opened from it, so they still close with their comment after the pill was redrawn.
    `((uuid))` becomes a link only once `ctx.getBlockContent` finds the block;
    `ctx.openBlock` checks again, because Logseq opens an unknown uuid as a new page.
  - Thread UI: `createCommentThread(ctx, entity)` (`ui/commentThread.ts`) is the only list + composer;
    hosts mount its `el` inside their own `[data-latm-mount]`, keep it mounted across their re-renders, call `destroy()` on unmount, and route a document-level `Esc` through `handleEscape()` first.
    An open edit binds its own window-level `Esc` for when its field is not focused (`ui/commentEditEscape.ts`, T-21296), so page hosts need nothing.
    It subscribes to the store itself and patches rows by comment uuid (when its comments are the same array as before, it only refreshes pills and times).
    Call `closePopovers()` before hiding it.
    Text of a sent comment that failed after the thread closed is kept in memory for the open graph only (`clearFailedComments` on graph change).
    Never rebuild the composer or a row's open edit on an update: an edit survives its comment being deleted elsewhere (kept until cancelled) or re-indexed under a new uuid.
    Take the page to write to from its `pageName()` (`store.getSamePageEntity`), which throws once the page is gone: a stale name would resolve by ticket ID to another page.
    While a write runs, buttons get `aria-disabled`, not `disabled`, which would drop keyboard focus to Logseq.
    `Enter` submits (also in an inline edit), `Shift+Enter` is a new line.
  - Page section (T-21183.4): `createCommentsSection` (`ui/commentsSection.ts`), placed by `PageViewsManager.syncComments` directly above Status Change History and updated in place, never re-rendered (it holds the composer).
    Expanded by default;
    collapsed pages are remembered in the host's `localStorage` only (`data/commentsCollapse.ts`: key `latm-comments-collapsed`, graph URL + ticket ID, newest 500), never in `logseq.settings`, `latm-state` or Block 1.
    The thread is created on first expand, and not before the graph is loaded: until then a saved collapse is unknown.
  - Popover (T-21183.5, `ui/commentsPopover.ts`;
    see its header): `openCommentsPopover(ctx, entity, anchor)`, a `createBasePopover` on `doc.body` under `POPOVER_KEYS.comments`.
    Rows only hold its button, `createCommentsTrigger`: delegated `data-latm-row-action="comments"` on task rows, `data-latm-picker="comments"` on project rows/cards.
    The button is matched by entity (uuid), never kept by element: rows are often rendered again.
    The side and max height are planned from the free room when it opens and when the window is resized (`planCommentsPopover`), so a growing thread never flips it.
    Pass `fromPointer` (`isPointerClick`), so `Esc` returns focus to the button only for keyboard users.
  - In-place counts: `isCommentsOnlyChange` (`data/store.ts`) tells a comment write from other updates.
    Then `patchTasksHub` only redraws the Projects pane's buttons (not while sorted by Edited), and `PageViewsManager.patchSubtaskComments` patches the list of a Task/Project page (`patchEntityTasksSection`) instead of rendering its header again.
    A refresh for a view state change (raw properties, `+ N empty`) passes `allowPatch: false`, or that change would be missed.
    `main.ts` refreshes nothing but these views and Linked References then: no page index, pills or search results.
  - Native block (T-21183.4, `host/commentsBlock.ts`): hidden with `.latm-hidden-comments-block` in the page's own outliner only, by record uuid or by the rendered marker property, under the same condition as Block 1 (setting on, "Show raw properties" off).
    Logseq's arrow keys skip undisplayed blocks, but its forward `Delete` and `Tab` take the neighbor from the database: `guardHiddenCommentsBlock` stops both next to the hidden block, `Tab` also for a selected block (they would merge it into the note above, or turn the note below into a comment) and moves an editor that still opens in it (never into Block 1).
    Embeds and queries are left alone.
    The comments inside are rendered but hidden (no `collapsed::`), so code that runs on every mutation must not visit them: use `iterateTopLevelBlocks`, which never enters a block.
    The block never counts as body content for the U-94 placeholder, and `ensureDescriptionBlock` never returns it.
  - `latm-comments` is reserved (`RESERVED_PROPERTY_KEYS`) and left out of page autocomplete, property key listings and Markdown export. Clone doesn't copy comments; conversion keeps them.
  - Lifecycle (T-21183.6): the container stays below the notes, so insert or move blocks above it (`moveBlocksToPageEnd`, `ensureDescriptionBlock`), never with a bare append. "Rename canonical (merge notes)" merges through `EntityMutations.mergeComments` (canonical found by uuid, since the duplicate shares its ticket ID) → `moveCommentsToPage` (`blockMove.ts`): `moveBlock` only, ordered by `created::` (`planCommentMerge`), one container left, and the duplicate is deleted only once no comment is left on it.
  - Outside changes: a page read is held back for a differing comments summary only while a comment write itself is unconfirmed (`writtenAt`), not after any other write.
    `DbChangeProcessor` also refreshes the pages blocks were moved away from (`txData`, since `blocks` names only the new page), and never stamps `edited::` for edits that were undone while pending or deferred (the write would clear the redo stack).
    It matches page names and block uuids ignoring case.
- **Cross-platform graph state (`[[Tasks]]` metadata comment):**
  - Graph-scoped state is persisted on the `[[Tasks]]` page in two separate single-line HTML comment blocks: durable `<!-- latm-state: {"v":1,...} -->` and ephemeral `<!-- latm-hub-view: {"v":1,...} -->`.
  - Stored in `latm-state`: `taskStatuses`, `projectStatuses`, `labelColors`, `savedViews`, `projectSavedViews`, `viewSorts` (keyed by `preset:<tab>`, `{ sortBy, sortDir }` only;
    `project:<P-N>` / `task:<T-N>` keys of older versions are kept but no longer read or written, since those pages' lists are saved by `data/entityListViews.ts`), `customProperties` (custom property definitions, omitted when empty), and `nextTaskId` / `nextProjectId`.
  - Stored in `latm-hub-view` (`model/hubViewState.ts`): `hubViewState` (active Hub pane, status-group tab, layout `viewMode`, filters, grouping, sort, nested-subtask and `showClosedSubtasks` visibility across sessions;
    `showClosedSubtasks` is also stored per saved view, default `false`).
    `calendarMode` / `timelineZoom` (`ViewSubModes`, T-21310) go with every stored `viewMode` (Hub panes, saved views, `EntityListView`) and are omitted when default: always read them with `resolveViewSubModes` and store them through `normalizeViewSubModes`.
    Where Calendar / Timeline can't be drawn (the compact Hub), draw `toShownLayout(viewMode, hasDateLayouts)` and leave the state's `viewMode` alone.
    In memory `hubViewState` stays on `GraphState`/`settings`, but `serializeGraphStateComment` never emits it and `mergeGraphStateForWrite` returns durable fields only.
    `store.updateGraphState()` routes by patch key: any non-`hubViewState` key → `latm-state` read-and-merge write;
    a changed `hubViewState` → `GraphStatePersistence.scheduleHubViewWrite` (500ms debounce, coalesced, last-writer-wins, own block, never appended to or rewriting `latm-state`;
    duplicate `latm-hub-view` blocks are consolidated into the first).
    `store.flushPendingWrites()` (awaited first in `logseq.beforeunload`) writes a pending debounce immediately;
    `reset()` cancels it.
    Self-write suppression is per block (`isSelfWrite` / `isHubViewSelfWrite`);
    while a Hub view write is pending, refresh/hydration keep the in-memory `hubViewState`.
    A `hubViewState` inside `latm-state` is ignored (no backward compatibility).
    A page with only `latm-hub-view` reads as `found` with default durable state.
  - **Never-reused ticket IDs (`nextTaskId` / `nextProjectId`):** optional monotonic floors (sanitized by `sanitizeNextEntityId`: integer `>= 1`, else omitted).
    `allocateUniquePageName` starts at `max(computeNextNumericId(...), persisted floor)`, where the names come from the store, this epoch's earlier allocations and a live read of every entity page in Logseq's DB (DT-3: Datalog `clojure.string/starts-with?` on `:block/name` `"tasks/(t-"` / `"projects/(p-"`, falling back to `getAllPages()`;
    it throws instead of allocating when neither read works on an unhydrated graph).
    Before `[[Tasks]]` settles, `settings` lacks the on-disk floor, so the allocator reads it from `[[Tasks]]` (`store.readDiskNextEntityId`, throws when `[[Tasks]]` can't be read) and the higher of disk and memory wins.
    The live read runs even after hydration, because `hasHydratedGraph` turns true on the first partial page pass and `Cmd+K` / synced pages reach the store late, so never go back to the store alone;
    `createTask`/`createProject` and `TicketReconciler.resolveByReassigningNewId` then call `EntityMutations.advanceNextEntityIdCounter` (floor = `numericId + 1`).
    Hydration never writes them, so older graphs gain them on the next create/reassign/delete, with one exception (DT-3): when `[[Tasks]]` settles (hydration or `refreshGraphStateFromTasksPage`) with a lower counter than memory (e.g. bumped by a create before settling), memory's higher value is kept (`withPreservedIdCounters`) and written back;
    every other field still lets disk win.
    `mergeGraphStates` and `mergeGraphStateForWrite` always take the max of the defined values (ignoring `base`), so a counter never moves backward.
  - **Delete cleanup:** `applyDeleteTask`/`applyDeleteProject` apply `buildDeleteCleanupGraphStatePatch` (`model/graphState.ts`) after `deletePage`: floors the counter past the deleted ID, drops `viewSorts['task:T-N' | 'project:P-N']`, and strips a deleted project (by ticket ID, `removeProjectFromFilterList` in `model/views.ts`) from `savedViews[*].filter.projects` and `hubViewState.tasks.filter.projects` (the latter routed to the debounced `latm-hub-view` write).
    Mounted Hubs never re-read `hubViewState`, so the same cleanup runs on their live state: `EntityMutations.setEntityDeletedListener` (wired in `main.ts`) calls `PageViewsManager.pruneDeletedEntityFromHubs` (project filter only) before `removeLocalEntity`'s notify re-renders them;
    otherwise the Hub keeps filtering on the deleted project and its next view-state save writes it back.
  - **Comment escaping:** both comment formats serialize through `stringifyForHtmlComment` (`src/model/commentJson.ts`), which writes `[[`, `]]`, and `-->` as JSON `\uXXXX` escapes inside string literals only (never a whole-JSON replace, which would corrupt nested arrays).
  - **Project filters by ticket ID:** Task `filter.projects` (in `savedViews`, `hubViewState`, and live Hub state) stores immutable project ticket IDs (`'P-3'`) plus the `'__unassigned__'` sentinel, so filters survive project renames.
    Sanitizing (`normalizeProjectFilterEntry` / `sanitizeProjectFilterList` in `model/views.ts`) keeps only `P-N` IDs and `'__unassigned__'`, dropping anything else (no page-name compatibility);
    `filterTasks` matches a task's `project::` ref via `resolveProjectFilterKey` (`model/query.ts`), `filterProjects` by ticket ID only.
  - **Status rename/delete:** saving Settings rewrites status filters in `savedViews`, `projectSavedViews`, and `hubViewState`, plus the live filters of mounted Hubs (`ctx.rewriteLiveHubStatusFilters`), which are not re-read from `hubViewState` after hydration.
  - **Status history (Block 1 `latm` comment `history` key, B2.6):** each Task/Project's status transitions (`{at, from, to}`, `from: null` = initial status at creation, capped at the newest 50, no wiki-links) are appended in the SAME Block 1 write as `status::` / `status-changed::` / `edited::` by `updateTaskFields`/`updateProjectFields` (UI, bulk, linked `TODO` sync), entity creation (Block 1 is written with the initial entry;
    pages are `[Block 1, blank note block]` or `[Block 1, body]`, promotion with children passes `skipInitialBlankBlock`), and `touchEditedTimeIfNeeded({ previousStatus })` for hand-edited `status::`;
    never by Settings status migrations, never with timestamp heuristics.
    The history is part of the entity record (`TaskRecord`/`ProjectRecord.statusHistory`, parsed with `order` in `buildEntityRecord`), so after an undo/redo the page refresh alone keeps it in step with Block 1;
    there is no separate cache, write queue or lazy loading.
    Every write that updates a cached record's Block 1 spreads `block1RecordFields(content)` (`model/properties.ts`: `rawBlock1Content`, `hasPropertiesBlock`, `statusHistory`) so the three never disagree.
    Duplicate-ticket merges fold the duplicate's history into canonical's Block 1 (`EntityMutations.mergeStatusHistoryIntoBlock1`).
    **No backward compatibility:** the pre-B2.6 separate `<!-- latm-status-history: ... -->` / `<!-- latm-order: ... -->` blocks are neither read, migrated nor hidden (they show as ordinary blocks;
    delete them by hand).
    `[[Tasks]]` holds only `latm-state` and `latm-hub-view`.
    `status-changed::` stays as the cached latest-transition timestamp for sort/filter.
  - **Custom properties (F1.2, `model/customProperties.ts`):** definitions (`CustomPropertyDef {key,label,type,appliesTo,options?}`, types `text|number|select|multi-select|date|checkbox|page-link|link`;
    `link` (U-24, `model/linkValue.ts`) is a URL + optional title stored as a bare URL or `[title](url)`, read as `{ url, title }`, filtered/sorted by title else URL (its displayed text drops the URL's leading `https://www.`, `linkPillText`);
    only `http(s)`/`mailto` URLs (`getLinkHref`) are ever written by the editor or rendered as `<a>` (in the Properties table, `a.latm-props-link`);
    URLs in `text` values (configured or unmapped) are `a.latm-props-text-link`s in the table, found by `parseTextUrls` (`model/commentMarkdown.ts`: the comment parser in its `urls` mode, so both share one set of URL rules;
    all other syntax stays as typed), except with `plainLinks` (Create Task dialog);
    a non-empty Page link's value (U-62, `createPageLinksList`, rendered in the Properties table row since RED-3 retired the header pills): each page is an `a.latm-cprop-page-link` (`data-latm-cprop-page-link`, full display name, no `href`, `ctx.openPage` on click/Enter, never opens the editor), the row fitted like the table's other pill rows (RED-8, `ui/propsRowFit.ts`), the hidden pages in a `+N` `[data-latm-cprop-page-more]` `<span>` badge (no host button styling or animation, like the other `+N` badges) that bubbles to the table row and opens the editor);
    empty values show the row's muted `Empty`;
    `page-link` is labelled **Page** in the UI (and `link` **URL**) and its editor uses `PageAutocompleteController` with `mode: 'whole-value'` (no `[[` typed);
    the Page link editor, single or multiple, is `openOptionPicker` (T-21262) whose unselected list is replaced (`customList`) by results embedded via `PageAutocompleteController`'s `inlineContainer`;
    held pages are in Selected in stored order (`order: 'picked'`) and not re-suggested;
    an empty Page link input suggests the 5 most recently updated pages (`suggestWhenEmpty`, `PageSearchOptions.limit`;
    Logseq page `updatedAt`, never `edited::`), with nothing preselected so Enter still clears;
    `multiple: true` stores several pages (`key:: [[A]], [[B]]`, read with the link-aware `splitPageLinkValue`;
    a single Page link reads the first page);
    an optional `pageFilter` (`{kind: 'tag'|'property', property?, operator: 'is'|'one-of', values}`, sanitized by `sanitizeCustomPropertyPageFilter`, matched by `matchesPageFilter` against page `tags::` / the page property) is passed as `searchPages(query, { pageFilter })` → `PageIndex.search`, which keeps kebab-cased page properties on `PageCandidate` and lists keys via `listPropertyKeys` (`ctx.listPagePropertyKeys`);
    before a filtered Page link value is saved, `EntityMutations.prepareNodePage` refuses an existing page that doesn't match (`describePageFilterMismatch`) and creates a missing one with `pageFilterPagePropertyLine` as Block 1;
    for every Page link (filtered or not;
    the editor calls it for unfiltered values only when they parse as a Task/Project name) a missing `Tasks/(T-N)` / `Projects/(P-N)` name whose ticket ID an entity of that type already holds is refused, so no duplicate ticket page (or accidental inline rename) is created (DT-5);
    Task/Project renames re-point page links on all Tasks and Projects (`repairReferencesAfterRename` → `replacePageLinkListTarget`, only matching `[[...]]` targets in multi-link values, one Block 1 write per page together with `project::`/`parent-task::`)) live in `latm-state.customProperties` and merge per `key` in `mergeGraphStateForWrite`.
    Values are plain Block 1 `key:: value` lines, never in the `latm` comment.
    Records keep the RAW string of every non-reserved Block 1 property in `customProperties` (`parseCustomPropertyRawValues` via `block1RecordFields`/`buildEntityRecord`), independent of definitions, so adding/editing/deleting a definition needs no re-read and deleting one never rewrites Markdown.
    Keys are lowercase `[a-z][a-z0-9-]*` and may not be in `RESERVED_PROPERTY_KEYS` (plugin keys, `task-type`/`task-id`/`title`, Logseq built-ins);
    they are always derived from the name in Settings (never typed).
    A name change that changes the key is a rename: on save, `EntityMutations.renameCustomPropertyKeys` rewrites the line in place on Task/Project pages the definition applies to (one Block 1 write per page via `patchPropertiesContent`'s `renameKeys`, no `edited::` stamp, never overwrites an existing target key, never other pages), and `rewriteViewStateForCustomPropertyKeyRenames` (`model/views.ts`) plus `ctx.rewriteLiveHubCustomPropertyKeys` move `customFilters` / `prop:<key>` sorts.
    Writes go through `EntityMutations.updateCustomProperty(entity, key, value)` (or `customProperties` in `updateTaskFields`/`updateProjectFields`): one Block 1 `updateBlock`, stamps `edited::`, `null` removes the line, unknown/non-applicable keys throw, except an unmapped key the entity's Block 1 already holds (written as Text;
    clearing an absent one is a no-op).
    **Unmapped properties (U-43):** a record's non-reserved keys that no definition applicable to its type maps (`getUnmappedCustomPropertyKeys`) render in the Properties table after the configured rows as Text (`listEntityCustomPropertyRows`) (`unmappedTextPropertyDef`: label = key, never stored, `[data-latm-cprop-unmapped]`), edited via `openCustomPropertyEditor(..., { hubFilter: false })` (no F1.6 filter button);
    they never reach Settings, Hub filters/sorts, create/bulk dialogs or other entities, and an applicable definition for the key takes over.
    Hub support is filter + sort only (no row display): `FilterState.customFilters` / `ProjectFilterState.customFilters` (`Record<key, token[]>`, omitted when empty;
    tokens OR within a key, keys AND;
    special tokens `__empty__`, `__any__`, checkbox `true`/`false`, date `past`/`today`/`upcoming`;
    keys without a definition are ignored) and sort value `prop:<key>` (empty values last;
    an unknown key falls back to the default order).
  - Remaining in machine-local `logseq.settings`: `hideRawPropertiesOnEntityPages`, `defaultHubGroupBy`, `showCompletedByDefault`, `enableLinkedTodoSync`, `newTaskShortcut` (T-21306, canonicalized by `normalizeNewTaskShortcut` in `model/shortcut.ts`), and the U-30 notification toggles (`showNotifications`, `showErrorNotifications`, `showInfoNotifications`).
    `customPropertiesLayout` was retired in RED-3: an old key in a settings file is ignored by `parseSettings` / `buildMergedSettings` / `store.updateSettings`.
    A new machine-local key must be added to `SETTINGS_SCHEMA` (`main.ts`), `store.updateSettings`, `parseSettings` / `buildMergedSettings` / `DEFAULT_SETTINGS` (`model/workflows.ts`) and the Settings drawer (draft, control, Reset Defaults, save).
  - `DB.onChanged` watches `[[Tasks]]` (blocks containing `latm-state:` or `latm-hub-view:`) to hot-reload external sync changes while suppressing self-writes by comparing serialized payloads. Files changed on disk do not trigger it (Gotcha 7); that state is read again at the next hydration.
  - **Read-and-merge writes:** `GraphStatePersistence.writeToTasksPage(state, { defaultHubGroupBy, onMerged })` re-reads `[[Tasks]]` inside the write queue and writes `mergeGraphStateForWrite(base, disk, local)` (`model/graphState.ts`), never `state` blindly.
    `base` is the state `state` derives from: normally `lastKnownDiskState` (last state read with `found` or written in this generation;
    cleared by `reset()`) captured when the write is *queued*, so a write queued behind another still sees that write's merged-in external changes as changes;
    but if a write that was pending at queue time has landed since (`lastSuccessfulWrite: { seq, local }`, cleared by `reset()`), that write's sanitized *local* state, so what it added and this write removed (add-then-delete across back-to-back writes, e.g. S3.2 delete pruning) is a local deletion, not resurrected.
    Merge: `disk == base` → local as is;
    `base == null` → `mergeGraphStates([local, disk])` union;
    else 3-way per field (whole-value `taskStatuses`/`projectStatuses`: disk unless changed locally;
    `labelColors`/`viewSorts` per key;
    `savedViews`/`projectSavedViews` per `id`, so local deletions stick and external additions survive;
    in disk order, unless the list was reordered locally, then in local order with external additions last).
    When the written state differs from `state`, `onMerged` lets `TaskManagerStore` adopt it (rebasing any newer pending local edit with the same merge) and `notify()` without another write;
    it never fires after a graph switch.
    All `[[Tasks]]` page writers (`latm-state` and `latm-hub-view`) must go through the private `enqueueTasksWrite(work)` queue (generation-captured, never left rejected).
  - **Write safety:** `store.updateGraphState()` only persists once `[[Tasks]]` state has *settled* for the current graph (`store.hasSettledGraphState`: metadata `found`, or confirmed `no-page`/`empty-page`/`no-metadata` by a hydration that returned graph pages;
    never after `error`/`unavailable`).
    Earlier changes stay in memory and are flushed on a confirmed-absent settle or discarded when on-disk metadata is found (disk wins).
    `GraphStatePersistence.reset()` bumps a generation so queued/in-flight writes from the previous graph abort before any further `[[Tasks]]` mutation.
- **Saved view order (T-21299):** the array order of `savedViews` / `projectSavedViews`;
  there is no order field.
  `ui/savedViewsReorder.ts` (adapter on `bindDragReorder`: whole-item drag, no handle or keyboard grab) binds the tabs and the `N more...` picker rows (`createSavedViewsBar`;
  not while searching or renaming).
  `planSavedViewDrop` (`model/views.ts`) turns a drop into a move in the saved order: a promoted overflowed view in the last slot is not at its saved place, so a drop beside it goes next to its shown neighbor.
  The Hub popover leaves `Esc` to a drag in progress (`isReorderActive`).
- **Clone (F1.8, U-19):** the Tasks/Projects bulk bars' **Clone** action (`data-latm-bulk-action="clone"`) calls `EntityMutations.bulkCloneTasks` / `bulkCloneProjects`: `createTask`/`createProject` with title `cloneTitle(title)` (`Clone of <title>`), the source's Block 1 properties (`pickDuplicableProperties`) and notes (`readPageForCopy`, without the comments container), no `status` (so the clone and its first history entry get `getDefaultStatusName`, never the source's status), and `clones: <source page>` written as `clones:: [[<source page>]]`.
  `clones` is a built-in key (`BUILT_IN_ENTITY_PROPERTY_KEYS`: reserved, never a custom property, never copied, so a clone of a clone points at its direct source).
  Records carry it as `clones` (`parseBlock1PropertyFields`, which also yields `customProperties` from the same single parse;
  set via `block1RecordFields` / `buildEntityRecord`);
  `repairReferencesAfterRename` re-points it like a Page link link.
  Both headers show it only in the breadcrumb bar's `(i)` **Page Info** popover, and the side panel rail in its Details (shared rows, `createEntityDetailRows`) (RED-1, `ui/pageInfoPopover.ts`: `createPageInfoButton` directly left of `•••`, `POPOVER_KEYS.pageInfo`, registered `closeOnOtherOpen`;
  headers call `closePageInfoPopoverIn(container)` before re-rendering;
  add new info rows there, not per header), below `Created` / `Edited` / `Last changed`: a ticket-ID-only `.latm-ticket-pill` button resolved through `store.getLiveEntity` that calls `ctx.openPage`;
  a missing source renders a non-clickable pill;
  the row is left out when the page is not a clone (RED-11).
  Detail breadcrumbs never repeat the current entity's title (current crumb = ticket pill only;
  the H1 is its only full display). "Duplicate" elsewhere (saved views, duplicate ticket IDs, the `Duplicate` status) is unrelated and keeps its name.
- **Conversion (U-22):** `EntityMutations.convertEntity(pageName, 'project' | 'task' | 'page')`;
  pure mapping rules in `model/convertEntity.ts`.
  Order matters: rename → verify → drop the old store record + `cleanUpRemovedEntityGraphState` (the delete cleanup) → the entity's single Block 1 write → `store.upsertFromBlock1` (the new record, built from what was written;
  unlike `refreshPages` it is guarded against stale reads) → one write per dependent task (`cascadeProject: false`) → `repairReferencesAfterRename`.
  Nothing changes before the rename lands, and afterwards a failing page is collected in `failedPages` rather than thrown.
  Dependents are read *before* the rename, because Logseq rewrites their links during it, and must never be written before it, because linking the new name would create that page.
  `store.markEntityConverted` keeps old name → page for the session, so `staleEntityRedirect.ts` / `deleteEmptyStalePage` treat the old name like a pre-rename one.
  The reverse, `convertPageToEntity(pageName, type)` (a regular page, from Logseq's page menu), has no old record or dependents, and shares the steps after the rename (`finishConversion`).
  It refuses pages with namespace children, because OG's `renamePage` renames `Old/Child` to `Tasks/(T-N) Old/Child`, which parses as a second `T-N`;
  OG also adds `title:: <new name>` to a first block that mentions the old name, which it removes from notes.
  UI entry points and toasts: `ui/conversion.ts`.
- **Context menu (U-21, `ui/entityContextMenu.ts`;
  see its header):** the one per-entity action menu.
  Open it from a drag handle only through `bindDragReorder`'s `onHandleClick`, never a raw `click` listener (which also fires after a drag).
  Any renderer that discards a trigger must first call `closeEntityContextMenuIn(root)`.
  Lists pass `keepRoute: true` to `openConfirmDelete*`, so deleting a row doesn't navigate to the Hub.
- **Built-in date range (U-67, `ui/dateRange.ts`):** a Task's `scheduled`/`due` and a Project's `start-date`/`target-date` render as ONE control everywhere (headers, Hub rows/table cells/cards/project group headers, bulk bars' `dates` action, context menu's `dates` item) EXCEPT the Create Task/Project modals (separate fields) and custom `date` properties: `createDateRangeContent` → headers: `<calendar> Dates` or `<calendar> <first> → <second>` (unset side `—`);
  Tasks Hub (`emptyMarker: true`, rows/table cells/cards/group headers): the icon goes with each empty value instead (`<calendar> —`, `<first> → <calendar> —`, `<first> → <second>` without icon) ( the first side drops its year when both share a non-current year), each side a span tagged `data-latm-date-side="first|second"`.
  With at least one date set, an interactive control works in halves: `dateSideFromEvent` maps a click by its x position (left 50% → `first`;
  keyboard clicks and empty controls fall back to `dateSideFromTarget`: the side span hit, else `second`), and the hovered half gets `data-latm-hover-side` (per-side highlight, CSS) plus its `data-latm-date-label` (`Target Date`, …) as the tooltip, via `bindDateRangeHalves` (per-control) or `trackDateRangeHover` (delegated, Tasks list rows);
  `applyDateRangeTitle` leaves no whole-control tooltip then (summary in `aria-label`;
  `Set dates` when empty).
  `Tomorrow` shortens to `Tom…` next to a date that shows its year.
  Two times on the same day show the day once (`Dec 28, 09:00 → 10:30`): the second side's `textContent` is then only its time (day in `data-latm-date-day`), and the halves split at the arrow.
  Clicks go into `openEntityDatesDialog`, which opens `openDateRangePicker` (`ui/datePicker.ts`): the single picker headed by two side selectors bridged by `→` (icon + label while unset, the date shorthand alone once set);
  the bulk bars take labels/fields from `dateRangeFieldsFor` too;
  switching retargets input, →, time field, grid, quick actions and `×`;
  every edit is reported once through `onChange(patch, edits)` and may change both sides (T-21309, Google Calendar rules in `model/dateRangeEdit.ts`): for stored entities (single or bulk) apply `edits` to each latest record with `entityDatesPatch` and write the result in one call; drafts without a page write `patch`;
  picks close, `×` keeps the picker open (U-52).
  Storage is unchanged (still one Block 1 field per side).
  The table `date` column is the `Dates` range (200px).
- **Picker keyboard navigation (U-66):** every list picker uses `ListNavigation` (`ui/listNavigation.ts`, `latm-popover-item-active`) except the Page link picker's inline results, which `PageAutocompleteController` drives with the same rules.
  Open with no row highlighted;
  `ArrowDown`/`ArrowUp` wrap and are handled on the search input (focus stays there), or on the document via `createBasePopover`'s `attachGlobalListeners(onEscape, onKey)` / the status popover's own listener when there is no input;
  typing calls `highlightFirst()` (option pickers prefer the exact match ignoring case, and highlight nothing when the query exactly names a selected value: `isExact`), an empty query `clear()`;
  `Enter` on a highlighted row = its `click()`, else the picker's old `Enter` path runs.
  A real mouse move (`bindHover(list)` / `onRealMouseMove`: delegated `mousemove` whose position changed, so rows scrolled under a resting mouse are ignored) moves the same highlight;
  arrow keys set `data-latm-kbd-nav` on the hover containers, and CSS drops the plain `:hover` look until the mouse moves, so only one row ever looks active (`PageAutocompleteController` does the same).
  `Shift` arrows act as plain arrows;
  `Shift+Enter`, `Alt`/`Ctrl`/`Cmd` keys are left to the input, and the autocomplete ignores modifier keyups (no refresh, highlight kept).
  Multi-select option pickers clear the query (`queryHistory.reset`, never undone) before the click and clear the highlight after.
  New pickers must follow this.
- **Header property dialogs & temporary Hub views (F1.6):** Task/Project header pills (`createMetaPill`, `ui/metaPill.ts`) only open their dialog;
  the pills form one row that never wraps (RED-3, `.latm-meta-bar-single`, order `Status → Priority → Project (Tasks) → Dates → Labels`;
  the Project pill is CSS-capped with an ellipsis;
  when the row is short, `bindHeaderLabelsFit` / `planHeaderRow` (`ui/headerLabelsFit.ts`) take room in a fixed order (RED-9): Labels down to one (cut-short) chip + `+N` (`headerLabelsOneChipWidth`), then Dates, then Labels down to `<tag> +N` (`headerLabelsMinWidth`), then Project (Tasks): each pill's `[data-latm-fit-shrink]` part (first date, Project title;
  `markHeaderDatesFit` / `markHeaderProjectFit`, the pill's turn is its `HEADER_FIT_RANK`, `data-latm-fit-rank`) is cut with `…` to a few characters, then the pill switches to its compact form (`data-latm-fit-compact` hides its `[data-latm-fit-drop]` parts: the title, or `No Project` (`markHeaderNoProjectFit`, `aria-label="Project: None"`), leaving the project icon;
  the first date and arrow, or the arrow and an unset second date, after which a click anywhere opens the date still shown);
  then (RED-8, `markHeaderTextFit` on Status / Priority): Priority icon only, then Dates (`vanish`, set by `markHeaderDatesFit` on every Dates pill) cut with `…` (`data-latm-fit-vanishing`) until hidden (`data-latm-fit-hidden`, gap freed), and Status icon only always last;
  icon-only pills keep their name in `aria-label` and, while compact, the tooltip;
  once any step past Dates' compact form is taken the labels are held at `<tag> +N` (room a step frees beyond the shortfall is not handed back), and the row clips only past every step), in the left cell of the header properties region (`ui/headerPropertiesRegion.ts`: collapsed = pills, `entity.propsExpanded` = the RED-2 Properties table, and a fixed top-right table toggle with the populated custom-property count (`countPopulatedCustomProperties`) that calls `mutations.updateEntityPropsExpanded`;
  the table's `+ N empty` choice is per-view session state, `TaskViewState`/`ProjectViewState.propsShowEmpty`;
  no header custom property pills;
  RED-4 compact form: only when the Task/Project mount (the `latm-entity` inline-size container) is below 350px, main view and Right Sidebar alike (the sidebar is responsive;
  `.latm-entity-compact` never forces it), CSS alone (`ENTITY_COMPACT_HEADER_RULES` in `styles.ts`, emitted only inside `ENTITY_COMPACT_HEADER_QUERY`, `@container latm-entity (width < 350px)`) hides the pills row and table toggle and shows the region's first child, the full-width `▸ Properties (N)` toggle (`createPropsSectionToggle`, same `propsExpanded` write;
  `N` = every populated built-in and custom row, `countPopulatedEntityProperties`, RED-9) directly above Tasks/Subtasks;
  collapsed hides all properties, expanded shows the table with a 96px label column via `--latm-props-label-width`, so crossing the breakpoint never re-renders);
  labels are one pill holding the colored chips (`<tag> +` when empty), built by `createHeaderLabelsPill` (`ui/headerLabelsFit.ts`, U-69;
  see its header): no fixed chip/char caps, it is fitted by `planHeaderLabels` (`fitLabelPills`;
  gap, chip/badge chrome and font size read from the rendered DOM, `HEADER_*` constants only as fallbacks) to the room between the previous pill and the row's edge, never wrapping (below the smallest useful pill: `<tag> +N`), re-fit by a `ResizeObserver` on the row alone (never the pills the fit resizes;
  an unchanged or zero width touches no DOM) and on font load (`onLabelFontsLoaded`, `ui/labelFit.ts`: the one `document.fonts` listener per document, shared by every fit and removed on unload by `destroyLabelTextMeasurers`;
  never add another), chip / badge metrics cached from the first rendered ones so fits never oscillate, whose `destroy` is registered in the header's controllers (`clear*HeaderControllers`);
  chips are `createRowLabelPill(..., 'header')`;
  it ends with the shared `+N` badge (`createLabelsMoreBadge(doc, 'span', …)`: never a `<button>` inside the pill button).
  The shared dialogs (`openStatusPopover`, `openPriorityPicker`, `openProjectPicker`, `openDatePicker`, `openLabelsPicker`) take optional `PropertyDialogActions` (`ui/propertyActions.ts`;
  labels: per-row `labelActions`) that add a filter button (Hub temp view) and a right-arrow button (value's page): single-select dialogs (status, priority, project) put them on a current-value row under the title (`createPropertyActionBar(..., current)`), the labels and custom select / multi-select dialogs on their Selected section rows only (U-17 layout, generalized as `openOptionPicker` in `ui/pickers.ts` (U-18-1;
  `mode: 'single' | 'multi'`, optional `allowCreate`, color control, F1.6 `valueActions`, `live` sync);
  `openLabelsPicker` is its multi-mode, A–Z, create-enabled wrapper;
  T-21262: every multi-value picker is built on it, so extend its options rather than writing another picker: page links (`customList`) and `ui/taskLinkPicker.ts` (`renderItem` / `labelOf` / `search`, `companions` that move along, `canSelect`, `pinnedCreate` = a create row that is always offered, `chunkSize`);
  async writers use `applyChange` instead of `onChange` and return their promise, and the picker ignores the store while one runs, then compares;
  custom selects use `order: 'given'` and create through `createValue` / `onCreate` (U-18-2: a new value is sanitized and appended to the definition's options by `addCustomPropertyOption` (`model/customProperties.ts`, capped at `MAX_CUSTOM_PROPERTY_OPTIONS`;
  an existing option ignoring case is selected instead), saved to `latm-state` before the Block 1 write that selects it;
  the editor reads the definition live so new options get the color control at once);
  U-34 session undo/redo: every change made in an open picker (select from the list, `×`, `Clear`, create) is one step;
  `Cmd/Ctrl+Z` / `Cmd/Ctrl+Shift+Z` / `Cmd/Ctrl+Y`, caught on the window in the capture phase, revert/reapply it through `onChange`;
  the search input's typing is a second history (`WordUndoHistory`, `ui/textUndo.ts`, word-grouped, replacing the native per-character undo) on the same timeline (one `seq` counter stamps both: undo takes the newest step of either, redo the oldest undone one;
  any new change of either kind clears both redo stacks;
  an add that clears the input resets the text history);
  keys aimed at a field (e.g. the edit menu's rename input) or outside the picker and its edit menu are left alone;
  undoing a creation drops the value from the picker's list and calls `onUndoCreate` (custom selects: removed from the definition via `applyOptionChangeToDefs(..., { allowEmpty: true })`, color kept for redo, which calls `onCreate` again);
  a new change clears redo, an outside `live` change or an edit-menu rename/delete (`applyEdit`) clears both stacks): sticky search input, Selected section with `Clear`/`×`, then the unselected A–Z list;
  each label is listed in exactly one section, as the same `createChipPickerItem` chip (`latm-label-chip`, U-29;
  no color dot) in both, so toggling moves one identical row;
  typing filters both sections (header `N of M selected`;
  `Clear` still removes all);
  Selected shows at most 4 rows (`OPTION_PICKER_MAX_SELECTED_ROWS`) of the 8 both sections share (`allocateOptionPickerRows`) and every render (toggles and typing) sets each section's `max-height` from a measured row;
  re-renders keep `scrollTop` and never reposition the popover;
  both scroll areas use `bindScrollShadows` (`ui/scrollShadows.ts`: `data-latm-scroll-up`/`-down` flags + inset `box-shadow`, never in-flow pseudo-elements;
  call `update()` after re-rendering) for more-above/below edge shadows);
  without them they render without buttons (bulk bars, create modals).
  **Single-entity dialogs are shared (F1.6.1):** `ui/entityPropertyDialogs.ts` (`openEntityStatusDialog`, `openEntityPriorityDialog`, `openTaskProjectDialog`, `openEntityDatesDialog(ctx, entity, anchor, side?)`, `openEntityLabelsDialog`) opens each picker with its actions and Block 1 write;
  the Task/Project headers AND every Tasks Hub row control (task rows via `dispatchRowAction`, project group headers, Projects pane table/list/grid) call these, so a Hub row shows exactly the header's dialog.
  Never open a single-entity property picker directly in a new place;
  add or reuse an opener there.
  The openers build actions with `createHeaderPropertyActions(ctx, pane)` (its `custom(def, value)` covers F1.2 custom properties: filter for text/number/select/multi-select/Page link values, → for select/multi-select options and Page link pages;
  null for dates and checkboxes).
  `customPropertyFields.ts`'s editors reuse the same pieces: `openCustomPropertyEditor` builds them and passes them to the text/number title row, select / multi-select / Page link Selected rows (`openOptionPicker`'s `valueActions`, shared with labels) and custom date pickers (`onOpenDatePage`).
  The date dialog instead takes `onOpenDatePage`: a right arrow on its input row (input, then the arrow, then a `×` (U-78: the option picker's close-icon `latm-prop-action-btn latm-labels-remove-btn`, hooked by `[data-latm-date-clear]`;
  shown only while a date is stored, not for typed text) that clears the date without closing the picker;
  U-52;
  no footer Clear) opens the stored date's journal page in the graph format, shown only until the user types in the input;
  dates have no filter button (no exact-date Hub filter).
  The filter calls `ctx.openHubTempView` → `PageViewsManager.openHubTempView` (applied after hydration, at mount if the Hub is not mounted;
  `main.ts` calls `cancelPendingTempView(req)` if navigating to the Hub fails, so a stale request never shows on a later open), which opens `TasksHubState.tempView` (`applyHubTempView`: "All" tab + one status/priority/label/project filter, or one `customFilters` value token for `property: 'custom'`).
  `persistHubViewState` never writes while `tempView` is set;
  its ×, leaving the Hub route (`syncHubRoute`), or removing its pane's last filter (a chip's ×, the chip row's **Clear**, or any Filter popover change incl.
  **Clear all**, which also closes the popover;
  via `dismissHubTempViewIfUnfiltered`: no field filter and no search left;
  the sort chip doesn't count;
  while another filter remains the temp view stays) restores the pre-temp state (`dismissHubTempView`;
  live status/custom-key/deleted-project rewrites also reach that snapshot via `PageViewsManager.liveFilterHolders`), while choosing a status-group tab or saved view, or saving/duplicating one, in the temp view's OWN pane just drops it;
  the same actions in the other pane first restore the temp pane's own fields (`releaseHubTempViewForPane`;
  call it in every new pane action that persists), so temp filters are never persisted.
  Opening a temp view for the other pane also restores the old one's pane first.
- **Option edit menu (U-29):** option picker values with a Color section (`onColorChange` + `canEditColor`) or Rename/Delete (`edit: OptionEditHandlers`) get a pencil `[data-latm-option-edit]` (right of the chip;
  Selected rows: before the filter/open actions and the `×`;
  list rows: `.latm-option-row`, revealed on hover/focus by CSS).
  It opens `openOptionEditMenu` (`ui/optionEditMenu.ts`): a `createBasePopover` on `doc.body` (never inside the picker's scroll sections) registered as `POPOVER_KEYS.optionEdit` with `parent: POPOVER_KEYS.picker`: a base popover ignores `Esc` / outside mousedowns while a child is open (`hasOpenChildPopover`), so they close only the menu, and a modal's `Esc` closes only child popovers first (`closeTopPopovers`, with `stopImmediatePropagation`).
  The picker applies a rename/delete to its own lists at once (`applyEdit`, no `onChange`;
  `onSelectionEdited` for callers holding their own selection: create modal, bulk bars) and hands the graph-wide work to `ui/optionEditActions.ts` (`labelEditHandlers`, `customOptionEditHandlers`): one graph-state patch (labels: `labelColors` override moved/dropped;
  options: renamed/removed in the definition keeping position + color, the last configured option can't be deleted;
  saved views, `projectSavedViews` and `hubViewState` label / `customFilters` tokens via `rewriteViewStateForOptionChange`, `model/optionEdits.ts`, on the shared `mapViewStateFilters` traversal of `model/views.ts`), `ctx.rewriteLiveHubFilters` for mounted Hubs, then `EntityMutations.rewriteLabelOnEntities` / `rewriteCustomOptionOnEntities` (one Block 1 write per affected Task/Project computed from the live record, other values kept, no `edited::` stamp, `runBulk` progress + graph-epoch abort, per-page failures collected).
  Hand-typed select values (not options) are renamed/removed on pages and filters only.
- **Picker `Clear` confirmation (T-21280):** with two or more values selected, `openOptionPicker`'s `Clear` opens `openPickerClearConfirm` (`ui/pickerClearConfirm.ts`), a child popover like the option edit menu (`POPOVER_KEYS.pickerClearConfirm`, parent `picker`;
  never `createModalShell`, which closes every popover).
  Only confirming writes, as one U-34 step, then focus returns to the search input;
  the row `×`, and `Clear` with a single value, never ask.
  `Esc`, Cancel and any outside press only dismiss it (a press on the picker's own controls is swallowed), undo/redo keys do nothing while it is open.
  Anything else that changes the selection (an outside `live` change, a page check or task creation finishing late: `pushStep`), a search change, opening an edit menu (both reachable with `Shift+Tab`) and the picker closing dismiss it, so it never clears values it did not count.
  It counts every selected value, also those the search hides (and says how many);
  `clearMessage` replaces the wording where clearing isn't just removing values (`taskLinkPicker.ts`: unlinks, the tasks are kept).
- **Plugin metadata & commands (`package.json` & `src/main.ts`):**
  - `logseq.id`: `logseq-advanced-task-manager`
  - Settings keys (`logseq.useSettingsSchema`): `hideRawPropertiesOnEntityPages`, `defaultHubGroupBy`, `showCompletedByDefault`, `enableLinkedTodoSync`, `showNotifications`, `showErrorNotifications`, `showInfoNotifications` (plus the `notificationsHeading` heading)
  - Slash commands: `/New Task`, `/New Project`, `/Promote to Task`
  - Block context menu: `Promote to Task`
  - Logseq page menu (`registerPageMenuItem`, shown on every page): `Convert to Task`, `Convert to Project`
  - Command Palette: `Open Tasks Hub`, `New Task`, `New Project`, `Promote Current Block to Task`

## Module Layout & Key Entry Points

- `src/main.ts`: Plugin bootstrap, settings schema, style injection (`logseq.provideStyle`), commands, `onRouteChanged` / `DB.onChanged` / `onCurrentGraphChanged` / `onSettingsChanged` hooks, and `beforeunload` teardown.
- `src/styles.ts`: All scoped `.latm-*` CSS using Logseq theme variables (`--ls-*`) with light/dark fallbacks.
- `src/buildInfo.ts`: `__LATM_QA_BUILD__` stamp (branch, commit, dirty, worktree, builtAt) defined by `vite.config.ts` only in `--mode qa` (`null` otherwise and in Vitest), plus the Tasks Hub QA badge.
- `src/hubPage.ts`: `TASKS_HUB_PAGE_NAME` / `TASKS_HUB_PAGE_LOWER` (`'Tasks Hub'`).
  `NAMESPACE_PAGE_PANES` / `isReservedPageName` list the page names the plugin owns or redirects.
  Logseq's own page names (built-in pages and view/sidebar names) live in one list, `LOGSEQ_RESERVED_PAGE_NAMES` / `isLogseqReservedPageName` in `src/model/logseqPageNames.ts`: `isReservedPageName` includes it, so conversions refuse them and the page menu offers none on them;
  page-search recents leave them out too, plus `isReservedPageName` pages passed in by `PageIndex.search`.
  Add new Logseq-reserved names there, never as a local list.
  **Hub UI page vs. state page:** the Hub mounts only on `[[Tasks Hub]]`, a leaf page with no namespace children or linked references (Logseq OG renders all of `[[Tasks]]`'s hierarchy and references before a plugin can hide them).
  `[[Tasks]]` keeps holding `latm-state` / `latm-hub-view` and is never a Hub mount target;
  use these constants for every Hub navigation, mount check, and the Right Sidebar pre-hide CSS selector (`data-ref="tasks hub" i`).
  **No-flash main-view mount:** `PageViewsManager` reads the host URL hash (`#/page/<name>`, synchronous, unlike the `getCurrentPage()` IPC, parsed by `pageNameFromRouteHash` in `src/routeHash.ts`);
  `syncHubRoute()` toggles `TASKS_HUB_ROUTE_CLASS` on the host `<html>` (CSS hides the native page from the first frame) and mounts the Hub as soon as the main page container shows `[[Tasks Hub]]` (a container whose native title still names another page is treated as stale and skipped).
  `HostDomObserver` (every MutationObserver callback, a pre-paint microtask) and `handleRouteChanged` call `syncMainRoute()` (Hub + entity fast paths);
  `sync()` calls `syncHubRoute(true)` before (and after) its IPC.
- **Stale pre-rename names (DT-4):** opening a Task/Project name Logseq no longer has makes Logseq recreate that page, so (a) `openPage` (`main.ts`) and the route-change handler (`redirectStaleRoute`, via `replaceState`) ask `resolveStaleEntityTarget` (`host/staleEntityRedirect.ts`) for the live name.
  It redirects only when the store is hydrated and `store.getLiveEntity` resolves the name to a different page (exactly one other same-type entity with its ticket ID), no rename of that ticket is in flight (`isRenaming`), the stale page doesn't exist in Logseq or is confirmed empty, and the live page exists, so a store lagging a native rename never bounces the user back.
  The route handler numbers route changes (`routeSeq`) and never replaces a route that changed during the lookups.
  Redirected-from names go to `staleNamesToClean`;
  the next route change off that name calls `EntityMutations.deleteEmptyStalePage` (confirmed-empty only, route-preserving), because hydration turns every `Tasks/(T-N) …`-named page, even an empty one, into a record.
  `getLiveEntity` also sees through such a record (`isBareStubRecord`: no properties block, blank Block 1) when one real entity holds its ticket ID.
  (b) Inline pills resolve their page through `InlinePillsManager.resolveTarget` (exact non-stub page → the pill's own page uuid → `store.getLiveEntity`;
  see `inlinePills.ts` below), so a stale pill edits/opens the live entity (B2.3) while a property-less page sharing the ticket ID in a conflict keeps its own pill.
  `openPage` and `resolveStaleEntityTarget` drop their result after a graph switch (`store.graphEpoch`) or unload, and an overtaken route handler (`seq !== routeSeq`) returns before touching the sidebar (M-19).
  `deleteEmptyStalePage` re-checks hydration, the ticket's rename lock, the live holder and the page uuid right before deleting (M-20).
  (c) Inline title editors (`inlineTitleCell.ts`, `entityHeaderShell.ts`) register with `ui/titleEditGuard.ts` while open and end the registration only once a commit's rename settles;
  `refreshHub` and `renderEntityView` skip their render while one is open in their view and re-run `refreshMounted` when it ends, and a `blur` on a detached input is discarded, never committed.
  Header renames never navigate themselves: Logseq's own `renamePage` moves the route.
- `src/routeHash.ts`: `pageNameFromRouteHash` (shared hash parser;
  `syncMainRoute()` reads it once per call) and both pre-hide route classes (`TASKS_HUB_ROUTE_CLASS`, `ENTITY_ROUTE_PENDING_CLASS`).
  **No-flash Task/Project detail views (DT-7):** the same mechanism as the Hub.
  `PageViewsManager.syncEntityRoute()` (via `syncMainRoute()`) keeps `latm-entity-route-pending` on the host `<html>` while the hash names a `Tasks/(T-N) ...` / `Projects/(P-N) ...` page whose detail view isn't mounted, and mounts it synchronously (`tryMountEntityRoute`;
  an already-mounted view is answered without DOM queries) once the main container shows that page (stale-title check shared with the Hub, `isContainerStaleFor`) and the store holds its record;
  otherwise `sync()` refreshes the page and mounts.
  If `sync()` finds no record (or throws) for that page it records `entityRouteFallbackLower` and the native page is shown, so a page is never left blank.
  The pre-hide selector list (`NATIVE_MAIN_PAGE_SECTIONS` in `styles.ts`) is shared by both route classes.
- `src/reportFailure.ts`: `reportFailure(ctx, promise, label?)`, the shared terminal handler that logs a rejection and shows an error toast (a `GraphChangedError` is shown as a warning with its own message;
  `showFailureToast` does the same for caught errors, and `showErrorMessageToast` shows a caught error's own message without a label prefix).
  Wrap every fire-and-forget edit that doesn't catch its own errors (e.g. `reportFailure(ctx, mutations.updateTaskFields(...))`);
  never bare `void mutations.*`.
- **Toasts (U-30):** every toast goes through `UiContext.showToast`, built in `main.ts` by `createNotifier` (`model/notifications.ts`), the only `logseq.UI.showMsg` call;
  never call `showMsg` elsewhere.
  The status is the notification group: `error` (failed operations) and `warning` (validation/precondition notices, partial failures/conflicts, `GraphChangedError`) → Errors;
  `success` / `info` → Info.
  Pick the status by that rule;
  a caught failure is `error` (use `showFailureToast` / `showErrorMessageToast`, which also log it and turn a `GraphChangedError` into a warning).
  The notifier reads `store.settings` on each call, so setting changes apply at once;
  it filters toasts only, never logging, inline errors, modals or the bulk-progress dialog.
- `src/model/` (**100% pure — zero `@logseq/libs` or DOM imports**):
  - `breadcrumb.ts`: RED-10 Task detail breadcrumb: `resolveTaskAncestors` (cycle-safe `project::` + `parent-task::` chain, unresolved refs kept by raw name) `listBreadcrumbFits` (every layout richest → poorest, independent of ancestor count: task crumbs cut/pill leftmost first, then the Project (`BreadcrumbCrumbMeasure.project`);
    then, for 2+, task pills fold into `…` leftmost first (first fold takes two when 2+ task ancestors), the Project pill last;
    `…` opens the deepest ancestor it holds;
    a single ancestor ends at its pill) and `firstFittingBreadcrumbIndex` (richest whose estimated width fits)
  - `calendarLayout.ts`: T-21310 Calendar positions: `layoutWeekRow` (Month weeks and the All-day strip, `+N more` counts), `layoutDayColumn` (overlapping blocks side by side)
  - `calendarRange.ts`: T-21311 Calendar ranges: navigation, titles, time labels, first scroll position;
    `dayRangeTitle` also names the Timeline's
  - `commentJson.ts`: HTML-comment-safe JSON serialization
  - `commentMarkdown.ts`: comment body Markdown → syntax tree, URL allowlist
  - `comments.ts`: Task/Project comment blocks: parse, serialize, containers, summaries
  - `contentSignature.ts`: U-7 meaningful-content page signature for blank-edit detection
  - `convertEntity.ts`: U-22 status/property mapping
  - `customProperties.ts`: custom property definitions: key validation, sanitize, value read/serialize/display, filter tokens and sort keys
  - `dateRangeEdit.ts`: date range edits (duration kept, never inverted), time slots and duration hints
  - `dates.ts`: date formatting, natural-language & Org timestamp parsing, overdue logic
  - `entityListView.ts`: T-21283 list view of a Project / Task page: defaults, sanitizing, creation defaults; its filtering is `filterTasksForEntityList` in `query.ts`
  - `fractionalIndex.ts`: base-62 `generateKeyBetween` / `generateNKeysBetween` / `sanitizeOrderKey` for manual-order keys
  - `graphState.ts`: `<!-- latm-state: ... -->` serialization/parsing/migration helpers, shared comment-block extractor `extractAllCommentsFromBlocks`, duplicate-block union `mergeGraphStates`, write-time 3-way `mergeGraphStateForWrite`
  - `hierarchy.ts`: cycle-safe subtask trees, `buildFilteredTaskTree` keeping filtered-out ancestors as read-only context rows, cycle prevention, progress rollups excluding `canceled`;
    render loops use the single-pass `buildProjectProgressMap` / `buildSubtaskProgressMap` + `getProgressFromMap` instead of per-row `getProjectProgress` / `getSubtaskProgress`
  - `hubViewState.ts`: `<!-- latm-hub-view: ... -->` serialize/parse/extract/replace/remove helpers
  - `intervalPacking.ts`: first-fit tracks for overlapping intervals, shared by the Calendar and Timeline layouts
  - `latmBlock1.ts`: Block 1 `<!-- latm: ... -->` metadata parse/serialize
  - `legacy.ts`: legacy `TODO` promotion & linked-block parsing
  - `linkValue.ts`: `link` property parse/format and safe-URL check
  - `naming.ts`: parse/format/sanitize/nextId
  - `notifications.ts`: U-30 toast groups, notification setting parse/defaults, `createNotifier` filter
  - `optionEdits.ts`: U-29 label/option rename & delete: validation, list/color/filter/definition rewrites
  - `pageIndex.ts`: `[[Page]]` trigger detection, title link segment parsing, page candidate ranking
  - `properties.ts`: Block 1 parsing, non-destructive patching, rename link rewriting
  - `query.ts`: filter/sort/group engine;
    `sortTasks`/`sortProjects` precompute each item's sort key once (Schwartzian transform), and saved view badges use `countTasksForStatusGroupTab` / `countProjectsForStatusGroupTab`, which share their filter predicates with `filterTasks` / `filterAndSortProjectsByStatusGroupTab` but skip allocation and sorting;
    hierarchy-preserving status-tab filtering via `filterTasksForHierarchicalTab`, `planCustomOrderMove` for lazy custom-order ranking on drop, keeping 0-task projects + `Unassigned`
  - `reconcile.ts`: duplicate ticket-ID detection, canonical entity choice, edited-link collision classification
  - `schedulePlan.ts`: T-21310 dates after a move or resize on the Calendar / Timeline; write the returned patch as one `updateTaskFields` / `updateProjectFields` call (`null`: nothing to write)
  - `scheduleSpan.ts`: T-21310 `classifySchedule`: how a Task / Project's two dates are shown (timed block under 24 hours, all-day span, milestone, unscheduled). A block over midnight has `endMinutes` > `MINUTES_PER_DAY`, counted from its start day.
    Calendar and Timeline code counts in day numbers (`toDayNumber`) and clock minutes, never timestamps, so daylight saving can't shift it.
  - `statusHistory.ts`: transition sanitize/append/merge/cap helpers
  - `timelineLayout.ts`: T-21310 Timeline positions: date ↔ offset per zoom, header ticks and weekends, sub-rows of a swimlane
  - `timelineRange.ts`: T-21312 `timelineWindow`: the days on the Timeline's canvas, which moves along before the user gets to one of its ends
  - `types.ts`
  - `views.ts`: pure saved custom view snapshot/apply/dirty-check/sanitization helpers
  - `workflows.ts`: status definitions, semantic categories, unknown-status fallback, marker ↔ category mapping
- `src/data/`:
  - `graphState.ts`: Reads both `[[Tasks]]` blocks in one pass and writes `<!-- latm-state: ... -->` (3-way read-and-merge) and the debounced `<!-- latm-hub-view: ... -->` on one serialized, generation-guarded write queue (`enqueueTasksWrite`), with per-block self-write suppression.
  - `store.ts`: O(1) cache (`tasksByLower`, `projectsByLower`, `entitiesByTicketId`, monotonic `version`) hydrated via `getAllPages()` + batch Datalog `:block/pre-block?` query + `[[Tasks]]` graph state;
    incremental `refreshPages()` skips `notify()` on unchanged entities.
    **Stale-read guard (B2.4):** `upsertLocalEntity` / `upsertLocalEntities` / `removeLocalEntity` / `renameLocalEntity` record each write as unconfirmed (`unconfirmedWrites`).
    For `localWriteConfirmMs` (5 s) after it, `refreshPages` and `hydrate` keep the in-memory record instead of a read that disagrees with it (`sameEntityState`, ignoring raw Block 1 text and uuids): such a read may have been in flight when the write landed, or Logseq may serve the pre-write page even to a read issued after it.
    A held-back page is re-read once the window ends (a genuine external edit then applies;
    `cancelUnconfirmedRechecks()` on graph switch and unload);
    an agreeing read confirms the write.
    Undo/redo reads are current by definition: `DbChangeProcessor` calls `store.dropUnconfirmedWrites(pages)` for pages changed by an undo/redo transaction before refreshing them, so a `Cmd+Z` inside the window shows at once (B2.6).
    Store-internal read results go through the private unstamped `applyLocalUpsert` / `applyLocalRemove` (still noting changes for delivery).
    **One record per page uuid (DT-2):** `getEntityByUuid` follows an entity across renames.
    When a `refreshPages` read shows a cached uuid under a new name (native/external rename) and Logseq no longer has it under the old one, the old record is evicted, tombstoned like a local removal, and reported to `setPageMovedListener` (`main.ts` → `mutations.repairReferencesAfterPageMove`, skipped while the plugin's own rename runs (`isRenaming`, or any page `renamePagePreservingRoute` moved in the last 10 s, since every plugin rename repairs its own links), and for pages passed as `fromHistory`, i.e. undo/redo, matched ignoring case).
    Only reads evict: never add eviction to `applyLocalUpsert`, or a stale write would remove the renamed record.
    `upsertLocalEntity` / `upsertLocalEntities` / `removeLocalEntity` update only the affected ticket ID's bucket of the ticket index (same order as a full rebuild;
    a task ↔ project switch under one page name falls back to `rebuildTicketIndex()`, as do hydration and `renameLocalEntity`), and `allLabels` is a lazy getter rebuilt only after an entity's `labels` changed (or a labeled entity was removed), so status/priority/order edits never scan all entities.
    `batch(fn)` (re-entrant) defers every `notify()` made during `fn` into one at the outermost batch's end (also on rejection);
    `resetForGraphChange()` clears an active batch before its own notify, so an aborted batch never flushes into the new graph.
    Wrap any loop that writes several entities in it (`EntityMutations` does for bulk ops, `project::` cascades and deletes), keeping per-item `BulkProgressEvent`s firing.
    **Change metadata (S6.7):** every delivered notification sets `store.lastChange` (`StoreChange`, tagged with the `version` it produced): `task-updated` (`lowerName`, `prev` as of the previous notification, `next`) when exactly one existing Task was replaced since the last delivery (`upsertLocalEntity`, a one-record `upsertLocalEntities`, a one-page `refreshPages`, a batch touching one task;
    repeated updates of the same task merge), otherwise `full` (a plain `notify()`, creates, removals, renames, multi-entity upserts/batches, graph state, settings, hydration, graph switch).
    New notify paths are `full` by default;
    only note `task-updated` through `noteEntityReplaced`.
    Status history arrives with the entity record (Block 1), so it has no notification topic of its own;
    history sections key their render on `store.version`.
  - `mutations.ts`: Conflict-checked CRUD (ticket-ID allocation and the page create/rename that claims it run inside `withCreationLock()`, shared with `TicketReconciler.resolveByReassigningNewId`;
    allocation reads live entity page names via a Datalog prefix query, see never-reused ticket IDs above), bulk Task/Project field, label & delete helpers (progress via `setBulkProgressListener`), `project::` cascading to descendant subtasks, `renameEntity()` with property-link repair, and safe delete (detaching tasks / re-parenting subtasks).
    Logseq OG's `deletePage` API always redirects to the journals home (`page-handler/delete!` calls `redirect-to-home!` unconditionally), so every delete path runs inside the re-entrant `withRoutePreserved` guard, which restores the prior route once (bulk deletes included) unless the user was on a deleted page.
    - **Stale-name safety (DT-2, keep for every new write path):** a record captured before an `await` may have been renamed, edited or deleted since.
      Upsert only the fields the write changed, onto `liveRecord(captured)` (found by uuid), and skip the upsert when it returns `null`;
      never spread the captured snapshot back into the store.
      Page names passed in for `project::` / `parent-task::` may predate a rename (open modals and pickers): pass them through `resolveEntityRef` before writing, or Logseq recreates the old page.
      The same holds for navigation: Logseq creates any page it is routed to, so `main.ts`'s `openPage` (every UI navigation) resolves stale Task/Project names through `store.getLiveEntity` + `resolveStaleEntityTarget` (DT-4, `host/staleEntityRedirect.ts`), and `renamePagePreservingRoute`'s route restore through `store.resolveEntityPageName` (single same-type ticket-ID match), and the restore never goes back to any uncached name with the renamed entity's ticket ID (the URL can lag behind an earlier rename);
      a cached page with that ticket ID is a different page (the canonical one while `resolveByReassigningNewId` renames its duplicate) and is restored.
    - **Graph-switch safety (keep for every new write path):** Logseq's API always targets the graph open *now*.
      Each operation captures `store.graphEpoch` (bumped by `resetForGraphChange()`) and calls `assertGraph(epoch)` after every `await` and before every write, throwing `GraphChangedError` (`graphChanged.ts`);
      bulk helpers turn that into "interrupted: N of M … in <graph>".
      Address existing entity pages only by their cached page uuid (`resolveEntityPageUuid`), never by name: `prependBlockInPage`/`appendBlockInPage` with a missing page name *create* that page.
      Background housekeeping (`touchEditedTimeIfNeeded`) stops silently instead.
  - `dbChangeProcessor.ts`: `DbChangeProcessor` behind `logseq.DB.onChanged`: classifies changed blocks (resolving `page: { id }` to names at batch start), debounces (180ms) into batches run strictly one at a time on a single promise chain (each inside one `store.batch()`, so a batch notifies at most once), isolates each stage (`[[Tasks]]` state, `refreshPages`, per-page `touchEditedTimeIfNeeded`, `todoSync`, `reconciler`, rescan) reporting failures via `onStageError`, and judges own-write suppression (`isEditedTouchSuppressed(page, receivedAt)`) at each change's *receipt* time, since a fast bulk edit keeps re-arming the debounce and lands as one backlog batch processed after the 2s window closed, and drops pending/in-flight work on `resetForGraphChange()` (called from `onCurrentGraphChanged`), `destroy()`, or a moved `store.graphEpoch`.
    While a changed block of an entity page is being edited, its `touchEditedTimeIfNeeded` stamp is deferred (keeping the pre-edit status as the transition baseline, so partial `status::` keystrokes never reach status history) until `scheduleFlushDeferred()` (editor `focusout` / route change), a re-check (~450ms, then ≤20×650ms, then every 2s until editing ends, because Logseq OG exits edit mode by unmounting the textarea without a `focusout`), or the next batch finds editing ended;
    deferred pages are dropped on graph change/destroy.
    **Blank edits (U-7):** `touchEditedTimeIfNeeded` skips the stamp (unless `status::` changed) when `store.hasMeaningfulContentChange(page)` is false: the page's `meaningfulContentSignature` (`model/contentSignature.ts`: non-blank block text + depth, ignoring `id::`/`collapsed::` lines and Block 1's `edited::`/`status-changed::`/`latm` comment), recorded by `refreshPages`, equals the in-memory baseline.
    The baseline is seeded by `store.primeContentBaseline` when an entity page is opened (main view or sidebar;
    never overwritten), and moved by `acceptContentSignature` after each stamp and, in `processBatch`, for refreshed pages that were not user-edited (own writes, undo/redo).
    A page with no baseline is stamped as before.
  - `editingState.ts`: `isBlockActivelyEditing` / `isAnyBlockActivelyEditing(uuids, hostDoc)`, shared by `TicketReconciler` and `DbChangeProcessor`: a focused `<textarea>` in `.editor-wrapper` (its `[blockid]`, or conservatively "editing" when absent;
    cross-realm-safe duck typing), else `logseq.Editor.checkEditing()` (errors = not editing).
    - **`renameEntity` contract:** serialized per ticket ID (`withRenameLock`;
      a queued rename re-resolves the entity by ticket ID and applies on top, last wins);
      while one is queued or running (`isRenaming`) `TicketReconciler` skips links to that ticket, so the rename's own `DB.onChanged` never raises a false conflict/external rename;
      owns the target-collision check (confirmed-empty stub deleted, anything else throws — UI callers must not pre-check);
      verifies `renamePage` landed (new name resolves to the same page uuid, old name gone or confirmed empty) before any link repair or store change;
      then moves the store record (`renameLocalEntity`) before link repair and the Block 1 `edited::` write, so a later failure never strands the old name.
      After the link repair, `deleteLeftoverPage(old, new, epoch)` deletes the page Logseq kept or re-created at the old name (T-21303): only when confirmed empty and linked by no block (a link there may be the user's rename back), best effort, and a user still on it is moved to the new name.
  - `externalSync.ts` (T-21294): `ExternalSyncController` finds Task/Project pages changed outside Logseq (Gotcha 7): one name + uuid query, compared with the store's uuids, on `request()` (route change, window focus;
    1s cooldown) and by polling (2.5s, slower when the query is slow) while a Hub or detail view is mounted and the window is visible;
    `pageOpened` reads one page when its view mounts (`ctx.onEntityPageOpened`).
    Differing pages go through `DbChangeProcessor.refreshExternalPages` (more than 100: one hydration), in the same chain as the change batches and without any stamp.
    A page counts as deleted only when two checks miss it, or at once when another page has its ticket ID (a renamed file).
    Tests: `externalSync.test.ts`.
    - **Re-indexed pages (keep for every new write path):** a cached page uuid may be outdated.
      `store.getEntityByUuid` follows replaced uuids, so compare with the uuid of the record it returns;
      key per-page queues with `store.pageLockKey(uuid)`;
      get the uuid to write to from `resolveEntityPageUuid`, which recovers through `findReindexedPage` (`pageEmptiness.ts`): only when Logseq no longer knows the old uuid and the page at the name has content, so a deleted page or an empty link stub is still refused.
      For the same reason a refresh or hydration never replaces a cached entity with an empty page under a new uuid before `readEmptyPageCause` tells why: a page without a file is a link stub, so the entity is dropped.
      `loadComments` recovers through `setReindexedPageReader`.
      A uuid-only change never notifies, but makes the next delivery `full`, because rendered rows hold the old uuid.
  - `hydration.ts`: `GraphHydrationController` startup/graph-change hydration with retry and settle schedules while Logseq is still indexing.
  - `pageIndex.ts`: `PageIndex` cached page search backing `[[Page]]` autocomplete.
  - `reconcile.ts`: `TicketReconciler` handling of changed blocks that introduce conflicting ticket-ID links (deferred while editing) and conflict resolution actions.
    Links to a ticket that `EntityMutations.isRenaming` (or that is being reconciled) are skipped for now, never dropped (DT-2): the block is re-checked once `mutations.whenRenameSettled(ticketId)` resolves and the ticket is idle (`recheckWhenTicketIdle`, timers cleared on `destroy`), so a link typed during a rename still renames onto its auto-created page instead of leaving it as a duplicate.
    A re-check only acts on a link whose page exists (one the user typed), never on a stale link read mid-rename.
    Resolving a conflict must leave no link to, or empty page at, the abandoned name (T-21303).
    `resolveByReassigningNewId` goes through `EntityMutations.reassignTicketId`: rename lock of the old ticket, then creation lock (same order as `convertEntity`), verified rename, property and block link repair, leftover cleanup;
    it rejects only when the rename did not land (later failures are logged and shown as a warning toast, as a retry would act on the leftover page), and a duplicate that was only a link target gets its Block 1.
  - `promote.ts`: Block-to-Task promotion; with "move children" the source block's direct children (and their subtrees) move to the Task page via `blockMove.ts`, and the source block is replaced with the Task link only after every move is confirmed.
  - `commentsCollapse.ts`: which pages have their Comments section collapsed (`localStorage`, T-21183.4).
  - `tasksUnfurl.ts`: which pages have their Tasks / Subtasks list unfurled to full height (`localStorage` key `latm-tasks-unfurled`, T-21242); never in Block 1, unlike `tasksExpanded`. Both flags use `localEntityFlag.ts` (graph URL + ticket ID, newest 500).
  - `entityListViews.ts` (deliberate exception to the root rule that sorts and views live in the graph: #222 asks for no Markdown writes): the filters and display options of each Project / Task page's task list (`localStorage` key `latm-entity-list-views`, T-21283), same keys and limit;
    sanitized on read, default views not stored.
    A graph-wide status / label / option / property-key rename or delete must rewrite them too (`rewriteEntityListViewFilters`, called from `PageViewsManager.rewriteHub*`, which also rewrites the copies mounted pages hold).
    Values gone after a change on another computer are dropped when a page's view is read (`dropUnknownFilterValues` in `ui/entityTaskList.ts`).
  - `blockMove.ts`: `moveBlocksToPageEnd(targetPage, uuids)`, the shared UUID-preserving `Editor.moveBlock(src, anchor, { before: false, children: false })` move (verified on Logseq OG to carry nested subtrees across pages), anchored after the page's last top-level block (above its `## Comments` block, if any), with a temporary anchor for block-less pages and a read-back check that every block landed on the target page.
    Used by promotion and by `TicketReconciler`'s "rename canonical (merge notes)", which only deletes the duplicate after its notes are confirmed moved;
    it also folds the duplicate's Block 1 history into canonical's (`EntityMutations.mergeStatusHistoryIntoBlock1`).
    Never copy blocks with `insertBatchBlock` + `removeBlock` to move them: that mints new UUIDs and breaks `((block-refs))`.
  - `linkQuery.ts`: `linkTargetClause(pageName)`, required in every `:block/refs` query for a page's links.
    Logseq OG cuts a link short at the first closing `]]`, so `[[Tasks/(T-1) Fix [v2]]]` is indexed under `Tasks/(T-1) Fix [v2` (`logseqLinkTargets` in `naming.ts`);
    check the link itself in the block's content with `findTopLevelWikiLinks`, which reads it whole.
    `store.ts` never caches the empty page Logseq creates there (`isCutShortLinkStub`), and `rewriteBracketedLinks` re-points those links after a rename, which Logseq's `renamePage` misses.
  - `pageFile.ts`: which pages' files have no properties (by `:file/content`), and a file's created / edited times through the host's `apis.doAction` IPC (`stat` has no creation time; `getFiles` does but reads the whole folder, so only to fill in missing timestamps; the listing is reused for a minute, for bulk edits).
  - `pageEmptiness.ts`: `isPageConfirmedEmpty(pageUuid, pageLowerName)`, the fail-safe check required before any `deletePage` of a presumed empty stub.
    `getPageBlocksTree` returning `null`/`undefined` or throwing is never "empty";
    an empty/blank tree is cross-checked with Datalog (page name embedded as an escaped literal), and any doubt keeps the page.
    `model/reconcile.ts`'s `isPageBlocksEmpty` alone must never gate a delete.
    **Orphan pages (T-21303):** `findOrphanEntityPages(lowerNames)` (hydration, batch) and `isOrphanPage(name)` (`refreshPages`) report Task/Project pages Logseq only remembers by name: no `:block/file` and no block at all, linked or not.
    With no page properties either, the store never caches them, or renamed and deleted entities would return after `Cmd+R` and raise a false ticket conflict.
    Pages with a file or even one blank block stay.
    They only hide, never delete, and any doubt (failed query, name unknown to Datalog) keeps the page.
    Exception: `refreshPages(names, { opened: true })` (page views, main and Right Sidebar) caches a contentless page the user opens when no other entity has its ticket ID;
    it stays cached while on screen (`setOpenPagesSource`, `isOpenDraft`).
    Tests: `orphanPages.test.ts`.
  - `todoSync.ts`: Unpromoted legacy `TODO` discovery + TTL-suppressed (`1500ms`) 2-way sync on `TODO [[Tasks/(T-N) ...]]` blocks.
  - `uuid.ts`: `normalizeUuid()`; coerce every `:block/uuid` from `datascriptQuery` rows through it (Logseq may return a string, `{ $uuid$ }`, or `{ uuid }`).
- `src/host/`:
  - `observer.ts`: `MutationObserver` on `parent.document.body`: what must not flash runs in its callback (before paint, on every keystroke, so keep it cheap or gate it with `mutationTouches`), the rest in the debounced `runScan`, where `inlinePills.scan()` comes after everything that hides native blocks.
  - `inlinePills.ts`: Graph-wide inline Task/Project pills in `#main-content-container` and `#right-sidebar`.
    A pill shows and opens its entity as cached now, never its anchor's name (DT-2): after a rename Logseq may keep the old anchor (linked references), so `resolveTarget` (unified pill resolution, M-22) takes the anchor's exact page when it has Block 1 properties, else the page the pill showed before (its uuid, even a bare stub, so a property-less notes page in a ticket conflict keeps its own pill), else `getLiveEntity` (wired to `store.getLiveEntity`;
    `getEntity` is the exact `store.getEntityByPageName`), else the single cached entity of that type with the anchor's ticket ID (a conflict keeps the anchor name).
    `scan()` re-resolves an already-mounted anchor before the skip check (its hidden class is the pill's own), so an in-place `data-ref` change updates the pill and an anchor that no longer names an entity or moved into the editor unmounts it.
    Links in native blocks the plugin hides (`## Comments`, Block 1, comments in Linked References) get no pill, so whatever shows such a block again must be followed by `scan()`, not just `refreshAll()`.
    Clicks, the status/rename popovers and the hover tooltip re-resolve at action time (`livePageName`, `liveEntity`).
    Opening a stale name would make Logseq recreate the old page.
    Sizing (U-88): the pill is `inline-flex` with `max-width: 100%`;
    only `.latm-pill-title` shrinks (ellipsis), the ticket/status/project-icon/rename controls are `flex-shrink: 0`, and `.references :has(.latm-pill)` sets `min-width: 0` on reference containers so Logseq's flex rows can't grow to the full title and overflow narrow panes.
  - `referenceProps.ts` (U-19): marks a Task/Project page's Block 1 (`.pre-block` / `.page-properties`) shown in Linked/Unlinked References with `latm-ref-props-hidden` (CSS `display: none`);
    the group's page is the nearest preceding `a.page-ref[data-ref]` outside any `.ls-block`.
    Regular pages are untouched;
    unconditional (not tied to `hideRawPropertiesOnEntityPages`).
    Runs synchronously in the observer callback (pre-paint) and in `runScan`.
  - `cloneIndicators.ts` (U-116): puts the read-only `<source .latm-ticket-pill> cloned as` (`data-latm-mount="clone-indicator"`) right before the group header link (so before its inline pill, on one line) of each clone of the Task/Project page being viewed, in its Linked References (main view or Right Sidebar;
    never Unlinked References).
    Run through `PageViewsManager.syncCloneIndicators()`, which knows the viewed page: in the observer callback, at the end of `sync()`, and on store changes.
  - `linkedReferences.ts` (T-21261): leaves child Tasks (`project::` on a Project page, `parent-task::` on a Task page) out of the viewed page's Linked References and shows the corrected count in a `data-latm-mount="reference-count"` `h2` beside Logseq's, which a class hides.
    `model/linkedReferences.ts` decides from the store's Block 1 text, reading links by Logseq's own parser rules: a Block 1 may only be subtracted if Logseq counts it.
    The count is Logseq's number minus those, never counted from the DOM, since Logseq renders nothing while the section is folded and fills each group and block (`.lazy-visibility`) only once scrolled into view;
    hence a group's blocks are counted by their placeholders too.
    Run through `PageViewsManager.syncLinkedReferences()` like the clone indicators, plus in `runScan`, always after `syncReferenceEntityProps` (its class identifies Block 1) and before `inlinePills.scan()` (no pills in hidden groups).
    While the section is folded only the count's text node changes, so `isPluginOnlyMutation` lets that `characterData` mutation through.
    Known limits: aliases are read from the viewed page's own `alias::` only, and a filter on a page that no longer exists, which Logseq ignores, is applied.
  - `recentPills.ts`: Display-only Task/Project pills in the left sidebar's Recents.
    They sit inside Logseq's own row link and handle no events: opening the page from the plugin instead would move it to the top of Recents.
  - `referenceComments.ts` (T-21253): `ReferenceCommentsManager` shows Task/Project comments in Linked References (`.references-blocks`, never `.page-unlinked`, queries or embeds) as single lines: `createCommentRow` (`ui/commentThread.ts`) with `singleLine`, mounted in the block's `.block-main-container` beside Logseq's content, which only a class hides (React owns it).
    The element around a page's comments becomes the titled "Comments" container (`latm-ref-comments-box`) when every block in it is a comment.
    A block is a comment when its uuid is among the store's comments of the group's page, not by its looks.
    Pages are read only for blocks below another block (tasks listed on a project's page by their Block 1 cost nothing).
    The manager keeps the comments of every listed page, since the store caches only 50 pages', and reads one again only when its `store.commentsRevision` moved (after a failed read: once per store `version`).
    A row is redrawn only when its comment or the store `version` changed.
    An open edit moves to the new element when Logseq re-renders its block (matched by uuid, or after a re-index by equal text on the same page), is dropped by a timer when the block doesn't come back, and closes Logseq's own editor if that opens in the same block.
    `sync` runs in the observer callback (pre-paint, only when a mutation touches `.references-blocks`), in `runScan` and on store changes.
  - `pageViews.ts`: Mounts the Tasks Hub (on `[[Tasks Hub]]`, main view and Right Sidebar), Task Header, or Project Header above `.page-blocks-inner` (Task/Project detail views go through the shared `createEntityView` / `renderEntityView` / `syncStatusHistory` / `syncComments` for both the main view and every Right Sidebar entity item (`mountedSidebarEntities`, compact `latm-entity-compact` layout, per-item UI state via `EntityViewUiState`, unmounted when the item is folded, since Logseq then removes its content but not the item;
    `isViewMountedIn` is the single "already mounted here" check for Hub and detail views, and `mountMainEntityView` primes the U-7 content baseline);
    never add a second rendering path for either) (mounted Hubs are brought up to date by `refreshHub`: a `task-updated` `store.lastChange` exactly one version past the Hub's `renderedVersion` is applied with `patchTasksHub`, anything else, or a declined patch, re-renders), hides Block 1 on entity pages, plus the `data-latm-mount="comments"` and `data-latm-mount="status-history"` sections, in that order, directly above the first top-level `.references` (Linked References), falling back to after the page blocks until Logseq lazy-renders references.
    Renames never remount a detail view: `renameEntity` moves the store record before Logseq's route/DOM catch up, so every lookup of a mounted view's entity goes through `resolveMountedEntity`, which follows the record with the same entity type, ticket ID and page uuid, whichever of the store or the DOM/route moved first and however many syncs run in between (M-21), and re-keys the view (and the main view's page-name-keyed UI state) instead of unmounting and flashing the raw page (a conversion to the other type keeps the uuid too, but is remounted: the kinds differ);
    `tryMountEntityRoute` keeps the same ticket's view shown when Logseq's redirect lands before the store moves.
    The Task/Project headers therefore never navigate after a rename (Logseq's `renamePage` already redirects the main view).
    **Side panel (RED-6, RED-CLEAN-3, main view only):** a mounted main Task/Project view adds `latm-entity-main-container` to `#main-content-container` (never `container-type: inline-size` on `#main-content-container`, which would create layout containment and a stacking context breaking `position: fixed` overlays and z-index layering;
    instead `PageViewsManager` attaches one `ResizeObserver` to toggle `latm-entity-wide` at >= 860px) and `latm-entity-page` to its `.page`, and keeps a sibling `<aside data-latm-mount="entity-rail" class="forbid-edit latm-entity-rail">` as the last child of `.page` (`syncEntityRail`;
    never wraps or moves `.page-blocks-inner` / `.references`;
    survives renames like the header).
    `sidePanelOpen` (off by default, session-only, shared by every entity page, kept across navigation and graph switches) adds `latm-entity-side-panel` to both;
    only then, with `.latm-entity-wide` (`>= 860px`), do `ENTITY_WIDE_RULES` widen the page to `min(1000px, 100%)` (`min(1280px, 100%)` in Wide Mode), lay `.page` out as a `minmax(0, 1fr) 295px` grid with `grid-template-rows: repeat(16, max-content) 1fr` and the sticky rail spanning `grid-row: 1 / -1` in column 2 (so excess rail height is absorbed solely by the trailing `1fr` track instead of opening gaps between column 1 rows;
    no top offset and sticky at `top: 0`, RED-17;
    its body has a 17px top margin, the header card's border + top padding, so its first row, the Properties heading with the `...` and close buttons on the right, is level with the header's 24px identity row, RED-18), and trim the header (it keeps the single-column card styling, RED-18, but drops `(i)`, `...` and the properties region;
    no Tasks/Subtasks divider).
    The rail renders (`ui/entityRail.ts`) only while it shows (`isRailShown`: panel open and `.latm-entity-wide`), on the header's `store.version` cadence, and is emptied otherwise (nothing rendered or observed).
    Panel toggles and 860px crossings both go through `syncEntityRail`, which closes every popover opened from the side being hidden (`closePopoversAnchoredIn`: the header mount when the rail shows, the rail when it hides;
    RED-CLEAN-4) and keeps the shared per-view `propsShowEmpty` in step: a shown rail always renders fresh, the header re-renders only when its table's empty toggle is out of date.
    **Teardown:** `unmountMain()` closes the popovers opened from the main mount or rail (`closePopoversAnchoredIn`), disconnects the wide `ResizeObserver` and removes the header, comments, history and rail mounts, the hidden-comments caret guard, `.latm-hidden-comments-block` and the `latm-entity-*` classes (also on navigation to the Hub or a regular page);
    `resetForGraphChange()` and `destroy()` additionally call `closeAllPopovers()` (popovers render on `<body>`, outside the mounts, and would act on the old graph's entity) and `clearHostClasses()` (every host class the manager adds, Right Sidebar items included);
    `pageViews.test.ts` (`lifecycle hygiene (RED-7)`) checks that no mount, host class, popover or `ResizeObserver` is left.
  - `commentsBlock.ts` (T-21183.4; see its header and **Comments** above): hides the native `## Comments` block on its own page and keeps editing out of it.
  - `descriptionPlaceholder.ts` (U-94;
    see its header): the `Add description...` placeholder of Task/Project detail views, synced from `renderEntityView` and, pre-paint, from every `HostDomObserver` callback (`syncPageBlocks`, so Enter in the blank bullet never flashes it;
    reads the rendered blocks lazily via `iterateTopLevelBlocks`, stopping at the first one that rules it out, zero churn;
    both it and the click path look the entity up with `resolveMountedEntity`): a single blank, childless top-level body block gets `latm-description-empty` (CSS `::before` on its `.block-content` at 35% opacity and its `.bullet-container` hidden, both only while no block of the page has an `.editor-wrapper`: no editor placeholder);
    a page with only Block 1 gets a `[data-latm-mount="description-placeholder"]` row built from Logseq OG's global block layout classes (`block-main-container` > `block-control-wrap` > `block-control` + `bullet-link-wrap` > `bullet-container`, bullet hidden;
    never `.ls-block` / `.block-content*`) plus CSS mirroring `.page-blocks-inner`'s inline `margin-left: -20px` in the main view (0 in the sidebar and with `main.ls-fold-button-on-right`), so its text lines up with the blank-bullet text;
    it activates on click/Enter/Space only, never on focus, and hides its text from the press on (`:active`, then `latm-description-placeholder-activating`).
    While an activation adds and opens the block, `MountedView.descriptionPending` holds the blank-bullet placeholder off that block until its `.editor-wrapper` shows (2 s cap), so it never flashes between the row and the editor after `.page-blocks-inner` (hides Logseq's `+` add button), which calls `EntityMutations.ensureDescriptionBlock` (first note block, or one appended blank block;
    own-write suppressed) then `Editor.editBlock`.
    Never write the placeholder text;
    never key it off Markdown.
  - `pageMenuFilter.ts` (U-38; see its header): shows in Logseq's own page `...` menu only the conversion items that apply to that page, in the DOM, since `registerPageMenuItem` has no per-page visibility.
  - `hubScrollHistory.ts` (T-21239;
    see its header): main Hub scroll position per history entry, driven by `PageViewsManager.syncHubRoute`.
    Entries are identified by a key stamped into the host's `history.state` (Logseq OG always writes `null` there), so a keyed entry means Back / Forward (restore) and an unkeyed one a new navigation (top).
    The position is held for `HUB_SCROLL_HOLD_MS` after mount because OG scrolls `#main-content-container` to its own per-hash position 100ms after every route change.
    Plugin code that puts the user back on a route with `replaceState` (`restoreRoute`, `renamePagePreservingRoute`) must call `routeRestoringListener` first, or the Hub jumps to the top.
    A position is used only while the Hub shows the list it was left on (pane + temporary view);
    code that changes the mounted Hub's list just before navigating to it must call `hubScroll.freeze()` first.
    Open the Hub through `openPage` in `main.ts`, never a direct `pushState`: it calls `PageViewsManager.reopenMountedHub` first, so repeated clicks at the top (`HUB_NEAR_TOP_PX`) add no duplicate history entries, while a click from further down pushes one that Back can return through.
  - `projectsRedirect.ts`: `redirectNamespacePagesToTasksHub` replaces the main-view `[[Tasks]]` / `[[Projects]]` route with `[[Tasks Hub]]` via `replaceState` (on route change and plugin load), first selecting the matching Hub pane through `PageViewsManager.setHubPane` (`NAMESPACE_PAGE_PANES` in `src/hubPage.ts` maps page name → pane).
    A `setHubPane` before the Hub view state hydrates is kept as `pendingHubPane` and wins over the persisted `activePane`.
  - `searchResults.ts`: `SearchResultsManager` Task/Project rendering inside Logseq search (Cmd+K) and autocomplete results.
  - `sidebar.ts`: Injects the `"Task Manager"` item and its toggle list (Inbox placeholder, Tasks, Projects) into Logseq's left sidebar.
  - `topbar.ts`: Injects the Tasks Hub icon button into Logseq's top navbar (`.cp__header > .r`), restored by `HostDomObserver.runScan`.
- `src/ui/`: Vanilla TS components:
  - `bulkBar.ts`: `renderBulkBar` / `clearBulkBar` (T-21324): the one bulk action bar of tasks (`groupedList.ts`) and projects (`projectSelection.ts`); callers pass only their properties, Clone and Delete.
    Always one line: it shows the first `BULK_BAR_STEP` whose measured width fits the host's width, so a host must be as wide as the room it has (never shrink to the bar).
    The last step's `...` menu (`BULK_MENU_MOUNT`) lists the same properties; while it is open `SelectionController` leaves `Esc` and outside presses to it
  - `bulkProgress.ts`: `BulkProgressDialog`: delayed warning dialog with summed progress across overlapping bulk operations, auto-closes, `Dismiss` button
  - `calendarView.ts`: T-21311 Calendar layout of the Hub panes and the Tasks / Subtasks section.
    Hosts own its session state (`CalendarViewState`), call `renderCalendarView` again for every change, and `clearScheduleView` / `clearScheduleViewsIn` (`scheduleFrame.ts`) before discarding it (they stop its clock)
  - `chips.ts`: removable chips and the type-then-Enter input of the Custom Properties tab
  - `commentBody.ts`: safe DOM rendering of a comment
  - `commentsPopover.ts`: comments button of rows/cards and its popover
  - `commentsSection.ts`: collapsible Comments section
  - `commentThread.ts`: comment list + composer, single comment rows
  - `context.ts`
  - `createTaskDialog.ts`: T-21260 `openCreateTaskModal`, the one dialog of every New Task / Add Task / Add Subtask control and command: large title, `taskDraftProperties.ts`, `descriptionEditor.ts`;
    a separate module because `sortUi.ts` imports `modals.ts`, which must not import the Properties table back
  - `customPropertiesSettings.ts`: the settings drawer's **Custom Properties** tab: draft editor & validation
  - `customPropertyFields.ts`: per-type value editors with F1.6 filter/open buttons, opened from the Properties table rows, the context menu and the create modals, plus shared value pieces (`createCheckboxBox`, `createPageLinksList`, `CUSTOM_PROPERTY_TYPE_ICONS`);
    the editors read/write a `CustomPropertyValueTarget`: `entityValueTarget` writes via `mutations.updateCustomProperty`, the create modals pass their own
  - `datePicker.ts`: single date-only picker (custom `date` properties) and the dual picker with times (built-in dates)
  - `descriptionEditor.ts`: Logseq-like bullet outliner, one `<textarea>` with `[[` autocomplete per bullet, own undo history; the outline edits and the conversion to `bodyBlocks` are pure, `model/descriptionOutline.ts`
  - `dom.ts`: cross-realm `isHostElement` / `asHostElement`; use these instead of local `nodeType` checks, in `src/host/` too
  - `dragReorder.ts`: F1.7 unified drag-to-reorder engine for every reorderable list: `bindDragReorder(container, adapter, opts)` owns pointer sessions (`DRAG_THRESHOLD_PX`, pointer capture, `pointercancel`/`lostpointercapture`, Escape, rAF coalescing), hit-testing (`DragContext`: lazy `elementFromPoint`, per-drag item lookup, scroll-invalidated rect cache), the `.latm-drag-ghost` overlay (5 clones + `+N more`) and snap-back, the body-mounted drop line (horizontal or vertical) plus `.latm-drop-inside` / `.latm-group-drop-active`, edge auto-scroll, keyboard grab-move-drop with aria-live announcements and per-document, per-`scope` grab state that refocuses the moved handle after the commit's re-render (`flushPendingKeyboardGrabFocus(root)` after attaching a detached render), and delegated handle `mousedown`/`click`/`focusin`/`focusout`;
    lists only supply a `DragAdapter` (`itemFor`, `item`, `items`, `movedKeys`, `resolveDrop`, `indicatorFor`, `keyboardStep`, `commit`, `describe`).
    Generic classes: `latm-drag-source`, `latm-drag-source-secondary`, `latm-drag-ghost`, `latm-drag-kbd-grabbed`.
    Change shared drag behavior only here;
    never add pointer-session, ghost, indicator, auto-scroll or keyboard-grab code to a list
  - `entityContextMenu.ts`: U-21 per-entity action menu, on `popoverMenu.ts`
  - `entityHeaderShell.ts`: shared by `taskHeader.ts` / `projectHeader.ts`: controller registry (`clearEntityHeaderControllers`, the one teardown hosts call), card + identity row, inline title editor (the `<h1>` is a focusable `role="button"`, Enter/Space edits;
    the editor is a `<textarea>` sized by CSS alone: `.latm-entity-title-editor::after` repeats its text from `data-latm-title-text`, so code that sets its value must call `sync`), built-in pills (`renderEntityPills`);
    it also keeps keyboard focus on a custom checkbox row across re-renders (`capturePropsTableFocus`, also used by `entityRail.ts`)
  - `entityPill.ts`: inline pill content & tooltip rows
  - `entityPropertiesTable.ts`: RED-2 unified single-column Properties table shared by the redesigned detail layouts: built-in rows `Status → Priority → Project (Tasks) → Dates → Labels`, hairline divider, built-in rows without a header pill (`NO_PILL_PROPERTY_ROWS`: `Parent`, Tasks; add new pill-less built-ins there), custom rows from `listEntityCustomPropertyRows` (`model/customProperties.ts`;
    U-43 unmapped last), session-only `+ N empty` / `Hide N empty` toggle owned by the caller (`showEmpty` + `onToggleShowEmpty`;
    empty = `isCustomPropertyValueEmpty`, unchecked checkboxes included;
    a definition's `hideWhenEmpty: false` keeps its empty row out of the toggle and its count);
    rows open the `entityPropertyDialogs.ts` openers / `openCustomPropertyEditor` for `latestEntity`;
    Page link values reuse `createPageLinksList` from `customPropertyFields.ts`;
    the Labels / select / multi-select / Page link rows are single fitted lines (RED-8, `propsRowFit.ts`: `fitLabelPills` with a 10-character `minChars`, room read from the live value cell, no per-chip width / chip count / character caps;
    one `ResizeObserver` per table via `bindPropsTableFit`, dropped by `destroyPropsTableFitsIn` in `release*Header`, `renderEntityRail` and the main unmount, and self-disconnecting once the table is detached)
  - `entityPropertyDialogs.ts`: F1.6.1 single-entity property dialogs shared by headers and Hub rows
  - `entityRail.ts`: RED-6 side panel rail: its only child is a `[data-latm-rail-body]` carrying the rail's left divider;
    the body's first row (`.latm-rail-props-head`) has the Properties heading on the left and, on the right, `[data-latm-rail-actions]` with the entity's `...` menu button (`createEntityMenuButton`, same menu as the header's) and the close button (RED-15, RED-18);
    then the Properties table (96px label column), then Details from `createEntityDetailRows`, shared with the `(i)` popover;
    holds no timers of its own, only the table's fit observer, the U-71 selection guard and an open `...` menu, all released by `releaseEntityRail` on each render, on panel close and by the main unmount
  - `entityTaskList.ts`: T-21283: the list of the Tasks / Subtasks section (`entityTasksSection.ts`).
    `getLiveEntityListView` reads the page's saved view once per mounted header and keeps it across re-renders, per view while the page is open twice;
    `buildEntityListOptions` turns it into `renderGroupedList` options.
    View changes save to `localStorage` and re-render only the list, never the graph or the store
  - `entityTasksSection.ts`: RED-5 Tasks/Subtasks section shared by both headers: one never-wrapping header row (toggle + progress `completed / total`, Search, `Filter` and `Display` popovers under `POPOVER_KEYS.tasksFilter` / `tasksDisplay`, the header's Add control), the inline search row and the height-capped list (`.latm-tasks-scroll`, `TASKS_SECTION_MAX_HEIGHT_PX`) with `bindScrollShadows(box, { content })`;
    its `destroy` is registered in the header's controllers;
    an open Filter / Display popover survives header re-renders (re-anchored per header container, repositioned only once the new button is attached: a detached button measures 0×0), and closes on collapse, `closeTasksSectionPopoverIn` (called by `clear*HeaderControllers`, not by re-renders) and when another popover opens (`closeOnOtherOpen`);
    there is no global close, so main-view navigation never closes a Right Sidebar item's popover;
    the headers pass only their session state (`ui`) and `scope()` (tasks, project, parent);
    below 560px `TASKS_SECTION_NARROW_RULES` drop the Filter / Display / Add labels, the compact header (`ENTITY_COMPACT_HEADER_RULES`, below 350px) starts the progress track at 44px, and at any width the track shrinks away before the `completed / total` count is cut
  - `entityTooltip.ts`: delayed hover card of inline pills and Calendar / Timeline items
  - `externalLink.ts`: `createExternalLink`, the only way to render an external URL:
    it opens the URL safely and adds the **Copy link** right-click menu (T-21321, `linkContextMenu.ts`), so never build an `<a href>` for a URL yourself
  - `fitDom.ts`: DOM helpers shared by the fits: `px`, `chromeOf`, `measurerForStyle`, `observeElementResize`, `observeRowOf`, `describeMoreBadge`
  - `foldableSection.ts`: header with fold arrow, title and count, drawn like Logseq's Linked References
  - `groupedList.ts`: task rows carry no listeners: controls are tagged `data-latm-row-action` (`status`, `priority`, `date`, `labels`, `project-pick` (the whole project pill, like the Task header: no hover edit icon, no click-to-navigate;
    the dialog's → opens the project), `parent-pick` (a flat list's parent pill, or the Table's empty Parent cell), `subtask-toggle`) and handled by delegated `mousedown`/`click`/capture-`click` listeners on the list container, which look the task up in the store when the event fires (keep new row controls on this scheme);
    the `.latm-drag-handle` and row-body drags go through `bindDragReorder` with the task adapter, bound once per render after the rows exist (in-place patches call `refreshItems` / `preservingGrab`, and decline while a pointer drag is active).
    `patchGroupedList` (S6.7) applies a `task-updated` change in place only when `computeListSignature` (group keys + per-row task/depth/context/expanded/child count, in render order) and every non-data option are unchanged and the parent is unchanged: it swaps the edited row and its rendered ancestors (`rowOnly` render, `SelectionController.replaceItem`, `copyRowIntrinsicSize`, focus restored) and updates group header counts/progress (a comments-only change just updates the row's comments button, unless sorted by Edited or on a context row);
    any other case returns `false` for a full render, including a title change in a flat list, whose other rows can show that task as their parent.
    `tasksHub.ts`'s `patchTasksHub` adds the status-tab and saved-view (`SavedViewsBarHandle.updateCounts`) counts;
    keep anything a task edit can change in a full render reachable from these patchers
  - `groupHeader.ts`: parts of a group's header (toggle, icon, project heading, progress, `+`) shared by the grouped lists and the Timeline's swimlanes
  - `groupScrollSync.ts`: U-51: `bindGroupScrollSync(root, { isEnabled, initialScrollLeft, onScroll })` keeps every `.latm-group .latm-table-scroll-wrap` under `root` at one `scrollLeft` via a capture-phase `scroll` listener plus a `MutationObserver` for wraps added later;
    `tasksHub.ts` binds one per Tasks/Projects pane body, enabled only for grouped Table views, and keeps the last position per pane across full Hub re-renders;
    `entityTasksSection.ts` binds one per section, for ungrouped tables too
  - `headerPropertiesRegion.ts`: RED-3 Default-width header properties region: single-line pills or the Properties table beside the anchored table toggle, RED-4 `▸ Properties` toggle, RED-6 side panel button `createSidePanelToggle`; see its module comment
  - `hubBulkBar.ts`: `createHubBulkBarDock` (T-21297): zero-height sticky dock right after the views row (`.latm-hub-subbar`) holding the `.latm-bulk-bar-host` of the Tasks and Projects panes;
    the bar stands on it, and a `ResizeObserver` publishes its height as `--latm-hub-bulk-bar-height` for the sticky offset. Detail pages use their own static host (`entityTasksSection.ts`)
  - `hubSearchEscape.ts`: T-21236, T-21284: the only `Esc` handling of the Hub topbar search and the detail pages' Tasks / Subtasks card search, whose inputs carry `HUB_SEARCH_INPUT_ATTR`;
    focused or not, as the lowest layer;
    its window-capture listener must see every other open layer, so a new `Esc`-handled UI must register in `popoverManager`, match `OVERLAY_CONTEXT_SELECTOR`, or be added to `isEscapeClaimed`;
    released by `clearTasksHubResources` / the section's `destroy`
  - `hubSearchShortcut.ts`: T-21237: `Cmd+F` / `Ctrl+F` opens the topbar search;
    the focused element, else the last click/focus kept per Hub mount across re-renders, decides whether the press belongs to the main Hub, a sidebar Hub or Logseq;
    yields to `hasOpenPluginOverlay` / `hasOpenLogseqDialog`;
    released with the `Esc` listener
  - `iconPicker.ts`
  - `icons.ts`
  - `inlineTitleCell.ts`: inline title rename
  - `labelColorPalette.ts`: color editor `createColorPalette` shown in the option edit menu's Color section, for labels (`saveLabelColor` / `labelColorSaver` → `labelColors`) and custom select / multi-select options (`setCustomPropertyOptionColor` → the option's `color` in `customProperties`;
    configured options only)
  - `labelFit.ts`: `fitLabelPills`, the pill-fitting rule shared by the tables' Labels column, the header Labels pill and the Properties table rows
  - `logseqSearchShortcut.ts`: T-21274: `Cmd+K`, `Ctrl+K` off macOS, installed once by `main.ts`;
    when plugin UI is open, focused or has selected rows, a window-capture listener closes popovers, dialogs, the drawer and the bulk progress dialog and calls `logseq.go/search` itself, since plugin UI keeps its keys from Logseq;
    first it drops the focused field's unsaved input (`inputDiscard.ts`): a field that saves on `blur` or keeps a draft must handle `onDiscardInput`;
    so a new popover, dialog or drawer must be closed by one of its `closeSteps` and match `PLUGIN_UI_SELECTOR` (`dom.ts`);
    all other presses stay native
  - `metaPill.ts`: header meta pill
  - `modalPickerFields.ts`: U-49 Status/Priority/date/Labels trigger fields of the New Project modal;
    each field owns its value (`get()`).
    U-44: `createModalCustomPropertyFields(ctx, entityType)` builds one `[data-latm-cprop-field="<key>"]` field per applicable definition (definition order;
    `modals.ts` renders no section when empty): text/number/link are inline inputs checked by the header editors' rules (`customValueInputError` / `linkInputError`) when focus leaves the field and on submit (`validate()` blocks Create), date is `createModalDateField`, and select/multi-select/checkbox/Page link open the header editors through `openCustomPropertyTargetEditor` on a `CustomPropertyValueTarget` without `liveOptionValues` holding the field's raw value (no F1.6 actions;
    such a target also receives the option picker's graph-wide rename/delete;
    definitions are re-read at open so new options show);
    Labels and select/multi-select share `createChipField`;
    `get()` returns raw Block 1 lines (empty values and unchecked checkboxes omitted) passed as `createProject` `extraProperties`, written in the initial Block 1 write
  - `modals.ts`: `createModalShell` and every dialog but Create Task
  - `newTaskShortcut.ts`: T-21306: the configurable New Task shortcut, installed once by `main.ts` as a window-capture listener, not a Logseq key binding: those can't change after registration and never see presses in plugin UI;
    it opens the dialog with `{ stack: true }` over other dialogs, for the view `PageViewsManager.getNewTaskDefaults` finds;
    a view's create button and the shortcut share `newTaskDefaults.ts`;
    popover fields whose text must survive it use `onKeepInput`
  - `optionEditMenu.ts` / `optionEditActions.ts`: U-29 option edit menu and its graph-wide rename/delete
  - `pageAutocomplete.ts`: `PageAutocompleteController`;
    U-36: results annotated by `annotateEntitySearchResults` (wired into `searchPages` in `main.ts`) carry `PageSearchResult.entity` and render as display-only status icon + ticket pill + title without the namespace, while `name` stays the canonical page name that selection inserts
  - `pageInfoPopover.ts`: RED-1 header `(i)` Page Info popover: timestamps + the U-19 `Clones` pill
  - `pickerClearConfirm.ts`: T-21280 confirmation of the option picker's `Clear`
  - `pickers.ts`
  - `pickerToggle.ts`: T-21158: open every property picker through `togglePicker(anchor, id, open)`, so a second click on its trigger dismisses it;
    a trigger is matched by property id + surface (row, card, table, bulk bar, ...), so it survives re-renders: add new surfaces to `SURFACE_SELECTORS`, tag new trigger controls with `data-latm-picker="<property>"` (or another `CONTROL_ATTRS` hook), and have a new picker's outside-`mousedown` handler return without closing when `isTriggerPress(key, e)`, since the trigger's click closes it
  - `popoverFollow.ts`: T-21302: place every anchored popover with `anchorPopover` and call its `destroy` on close, so it follows its trigger and stays in the window while that is resized or the popover's own size changes (a `ResizeObserver`;
    an edit moves it only when it would leave the window);
    base popovers already do, but still call `reposition()` once filled.
    Pass `toAnchorRect(trigger)`, whose `el` is what it follows;
    a re-rendered trigger is found through `findTrigger` or, for `togglePicker` triggers, `findCurrentTrigger` (`pickerToggle.ts`;
    add an anchor that isn't its tagged control to `ANCHOR_PARTS`);
    without a visible trigger the popover stays put, moved only to remain on screen.
    `commentsPopover.ts` opts out with `selfPlaced: true` and re-plans itself
  - `popoverManager.ts`: keyed registry of open popovers: each popover module registers its `close` under a `POPOVER_KEYS` key while open (a new one under the same key closes the old);
    a popover may register with a `parent` key (a child such as the option edit menu, see U-29;
    a popover whose `anchor` is inside a base popover, e.g. on a Task pill in a comment, gets that one as its parent), or with `closeOnOtherOpen` (passive popovers such as Page Info, closed when any non-child popover registers), and records the `anchor` element it was opened from (base popovers, status and date pickers take it from `toAnchorRect`'s `el`) so `closePopoversAnchoredIn(root)` can close those of one mount only, even after a re-render replaced the anchor;
    picker inputs use `stopTypingEvents` (`popoverPosition.ts`), which lets `Cmd`/`Ctrl` + `[` / `]` through to Logseq unless a dialog is open;
    `hasAnyActivePopover` / `closeTopPopovers` / `closeAllPopovers` back modal `Esc` (any popover closes before the modal, child popovers before their parents), selection `Esc`, and `beforeunload`;
    register new popovers here, keeping `closeActive*` exports as delegates
  - `popoverMenu.ts`: `openPopoverMenu`: the action menu popover, submenus and keyboard navigation shared by `entityContextMenu.ts` and the bulk bars' `...` menu (`bulkBar.ts`)
  - `popoverPosition.ts`
  - `projectHeader.ts`
  - `projectReorder.ts`: F1.4 Projects pane adapter: `bindProjectReorder` per layout container (pane body or one group body, so drops never cross groups), keys are ticket IDs, before/after by vertical (rows) or horizontal (grid) midpoint, every arrow moves one slot;
    its cleanup is registered in `projectTableCleanups`
  - `projectSelection.ts`: Projects pane selection and its bulk bar's actions, on top of `SelectionController`
  - `propertyActions.ts`: F1.6 dialog filter/open buttons and header action builders
  - `renamePopover.ts`
  - `richTitle.ts`: titles with clickable `[[Page]]` links
  - `rowLayout.ts`: task rows use `content-visibility: auto`;
    full re-renders give new off-screen rows a placeholder height, so `renderTasksHub` and `renderGroupedList` call `captureRowLayout` before clearing their container, then `applyRowHeights` (old fractional content-box heights as inline `contain-intrinsic-size`) and `restoreScrollAnchor` (puts the top visible row back at its offset now and again in a `ResizeObserver` pass after the browser's own layout, before paint;
    returns a cancel function to call before any deliberate `scrollIntoView` after the re-render) once the new rows are built;
    a group collapse toggle instead pins the clicked `.latm-group-header` (U-76: `captureElementAnchor` before the re-render, `restoreElementAnchor` on the rebuilt header;
    `renderGroupedList` takes it from `pendingGroupToggleAnchors`, the Projects pane's chevron handler does it around `renderProjectsBody`), since the top-visible-row anchor kept a later group's row still and pushed the clicked header out of view;
    `renderGroupedList` skips both when the List/Table `viewMode` changed since its last render (U-58: the layouts' row and header heights differ, so a List anchor scrolled the new Table below its top;
    a layout switch keeps `scrollTop` as is, like the Projects pane);
    any new full-list renderer must do the same, and row descendants must stay inside the row box since paint containment clips them
  - `savedViewsBar.ts`: saved view tabs & overflow menu
  - `scheduleFrame.ts`: T-21312 what the Calendar and Timeline have around their grids: toolbar, Unscheduled drawer, clock, focus and scroll kept across renders, cleanup.
    Their controls carry `data-latm-cal-action`, which is also how a control gets its focus back after a render
  - `scheduleItem.ts`: T-21312 the items of the Calendar and Timeline: `createItem`, their hover card, and `bindItemEvents`, one set of delegated listeners per view (keep new item actions there).
    The card is the same in every layout;
    `addHoverCard` shows it on other elements too
  - `selectionController.ts`: `SelectionController`: shared checkbox multi-select engine for Tasks and Projects (toggle, `Shift+Click` range, drag-sweep, group select-all, `selectAll()` over the registered (= rendered, selectable) items for the bulk bars' **Select all** (`bulkSelectAll.ts`, `[data-latm-bulk-select-all]`), row-click-to-select, `Esc` / outside-click dismissal, `destroy()`, owner-keyed `bindSelectionController` / `destroySelectionController`);
    callers own the selection `Set`/anchor and their bulk bars;
    controllers are rebuilt per render, and a destroyed controller's `clear()` forwards to the live controller of the same `Set`, so async bulk actions (e.g. Clone, whose new pages re-render the list mid-operation) can clear through the controller they captured
  - `settingsDrawer.ts`: third **Custom Properties** tab
  - `sortUi.ts`: shared sort options & reorder handling (`handleTaskListReorder`, `handleProjectListReorder`); `withCustomPropertySortOptions` appends `prop:<key>` options
  - `statusHistory.ts`: collapsible Status Change History section
  - `statusPopover.ts`
  - `table.ts`: U-46/U-53 shared Table view for Tasks and Projects;
    see its module comment: one width per column kind (`TABLE_COLUMN_WIDTHS`), column sets (`TABLE_LAYOUTS`) emitted by `tableLayoutCss()` into `styles.ts` as `.latm-table-layout-<id>` classes carried by the region, header and every row (so drag-ghost clones keep their columns), spacing constants interpolated into `styles.ts`;
    build tables with `createTableScrollWrap` / `createTableHeaderRow` / `createTable*Cell`, whose controls Tasks tag with `data-latm-row-action` and Projects bind to the entity dialogs;
    never add a per-table grid template or cell renderer, add a column kind/layout instead;
    one scroll region + header row per expanded group (one when ungrouped), group headers stay outside it;
    the select-all goes first in each header row's first column, never in `.latm-group-header`, followed by spacers mirroring the row's leading controls so the label lines up with the ticket pills
  - `taskBreadcrumb.ts`: RED-10 Task header ancestor crumbs: `.latm-breadcrumb-segment` per ancestor (no subtask icon;
    only the Project crumb has an icon) plus a `…` segment attached only while shown, placed right after the hidden crumbs it stands for and retargeted on every fit to the deepest of them;
    a `ResizeObserver` on the identity row resets, measures (the row's other children: `Tasks`, current pill with its copy button, `(i)`, `•••`), applies the estimated layout via `data-latm-crumb-fit` / `data-latm-crumb-hidden`, then steps down `listBreadcrumbFits` while the row, wrapper or a segment still overflows (`scrollWidth`);
    segments never shrink past their content (only the parent's, which clips), since a squeezed segment painted its `/` over the previous crumb;
    its `destroy` is registered in the header's controllers;
    Project breadcrumbs are unchanged
  - `taskDraftProperties.ts`: the Properties table over an in-memory draft `TaskRecord`, through the table's `editors` (`PropertyRowEditors`) and `plainLinks` options: shared pickers without F1.6 actions, re-rendered on each edit and store change; `get()` is `createTask` input without the title
  - `taskDragAdapter.ts`: `createTaskDragAdapter`: Tasks list drop semantics, keys are task lower names; before/after/inside, parent change, cross-group, cycle prevention via `collectForbiddenDropTargets`, no-op detection; Left/Right nest/promote
  - `taskHeader.ts`
  - `taskLinkPicker.ts`: U-25 chevron of the Project page's **Add Task** and Task page's **Add Subtask**, `createAddTaskSplitButton`: `openTaskLinkPicker` links, unlinks and creates tasks of its `target` (Project or parent Task) on `openOptionPicker`;
    rows come from `getTaskLinkChoices` / `matchLinkableTasks` in `model/query.ts`, a parent Task's eligibility from `createSubtaskLinkCheck` in `model/hierarchy.ts`, re-checked on selection;
    each step is a `planTaskLinks` plan (`model/taskLinks.ts`) written by `EntityMutations.updateTaskLinks`, whose `revert` half is its undo;
    rows render in chunks on scroll
  - `tasksHub.ts`
  - `taskViewControls.ts`: Filter / Display popovers and button indicators shared by the Hub's Tasks pane and `entityTasksSection.ts`, plus the Hub's filter chips; the section deliberately has no chip row
  - `textSelectionGuard.ts`: U-65: `.latm-hub` is `user-select: none` in `styles.ts` with text fields opted back in;
    `bindHubTextSelectionGuard(hub)`, bound in `renderTasksHub`, cancels capture-phase `Shift+mousedown` outside text fields so it can't extend an existing document selection across rows, blurring a focused Hub text field so commit-on-blur still runs;
    never re-enable `user-select` on non-input Hub content;
    U-71: the same CSS and `bindTextSelectionGuard(root)` cover Task/Project pages: `.latm-entity-header` (bound in `createEntityHeaderShell`), the `entity-rail` mount (`renderEntityRail` / `releaseEntityRail`) and the Page Info popover;
    there a guarded click blurs a focused text field anywhere in the document, so a rail click commits a header title edit
  - `ticketColumn.ts`: aligned ticket-ID column; `syncTicketColumnWidth` measures only the longest pill (monospace), one layout read per call, and skips unchanged writes
  - `timelineMetrics.ts`: T-21312 sizes that both the Timeline's layout and `styles.ts` (as custom properties) use
  - `timelineView.ts`: T-21312 Timeline layout of the same hosts as `calendarView.ts`, with the same life cycle (`TimelineViewState`, `renderTimelineView`, `clearScheduleView`).
    Elements only get their position as custom properties (`setBar`, `--latm-tl-track`), never `left` / `width` / `top`: `styles.ts` draws them;
    a bar without a start or an end is `max-content` wide, and `openContentWidth` measures the same width for the stacking: change its padding, icons or fonts in both;
    a collapsed group has one `.latm-tl-composite` bar, which is no item (`itemAt` finds nothing);
    One element scrolls both ways, with sticky names and dates, so nothing has to be kept in sync;
    `centerDay` in its state is the scroll position: set it and call `show()` instead of writing `scrollLeft`;
    `null` is Today, with now at 20% of the width (`TODAY_POSITION`) instead of in the middle;
    only a sideways scroll of the user, `<` or `>` may replace `null`, so that an untouched Timeline follows today
- **List row property fit (RED-14):** a Tasks or Projects List row's right cluster is position-based slots (`ui/rowProps.ts`: `appendRowPropertySlots`, each slot a full form plus optional lazily built `shrinkTo` (narrowest cut, measured only) and `compact` forms).
  `ui/rowPropsFit.ts` (`bindRowPropsFit`, bound per List render on the list element: the container in `renderGroupedList`, the Projects pane body (`.latm-proj-list-body`) in `tasksHub.ts`;
  destroyed with that render's cleanups) keeps the title at least `min(natural width, 200px)`, then compresses slots rightmost first (cut to their `shrinkTo` width, then compact) and hides them rightmost first by position only, never by property type.
  Change which properties a row shows, or their order, only through the slot arrays `groupedList.ts` (tasks) and `renderProjectsList` in `tasksHub.ts` (projects) build;
  the labels, dates and timestamp slots themselves are shared (`ui/rowSlots.ts`).
  Both rows use the `.latm-task-row-left` / `-right` / `-title` classes the fit and narrow CSS rely on.
  Below 460px (`TASK_LIST_NARROW_QUERY`, `TASK_LIST_NARROW_WIDTH_PX` in `styles.ts`, shared with the drag ghosts) CSS hides the whole cluster and the fitter skips the list;
  `beginDrag` copies `ROW_PROPS_FIT_CLASS` onto the drag overlay.
- `src/__tests__/`: Vitest unit & jsdom tests, plus the `perf/reorder` benchmark (`npm run perf`).
- `src/__tests__/helpers/` (shared test harness, self-tested in `testHarness.test.ts`):
  - `logseqFake.ts`: `createFakeLogseq()` in-memory pages/nested-blocks fake of the `logseq` API (`Editor`, `DB`, `App`, `UI.showMsg`, `settings`/`updateSettings`), every method a `vi.fn` spy;
    `installFakeLogseq(fake)` sets `globalThis.logseq` and returns a restore function;
    `fake.inspect.*` reads state without recording spy calls.
    `DB.datascriptQuery` returns `[]` unless overridden, except for the live page-name, comment container and orphan page queries.
  - `commentHarness.ts`: comment/container block seeds, `createCommentsEnv` (real store and mutations on the fake) with its `cleanUpComments`, `createDbChanges` (`DbChangeProcessor`), and `findButton` / `type` / `press` for comment UI.
  - `factories.ts`: `createTaskRecord`/`createProjectRecord`, and `createMockStore`/`createMockMutations`/`createMockTodoSync`/`createMockUiContext`, which wrap REAL `TaskManagerStore`/`EntityMutations`/`TodoSyncManager` instances with spied methods (no Logseq I/O by default;
    `createMockStore({ io: 'logseq' })` calls through).
    Use these instead of hand-rolled partial stubs cast with `as unknown as`.

## Critical Logseq OG Host-DOM & Runtime Gotchas

1. **Cross-realm `instanceof` trap (iframe vs host document):**
   - Plugins execute inside a sandboxed `<iframe>` while manipulating `(window.top || window.parent).document`.
   - `hostNode instanceof Element` is **always `false`** across realms.
     Use `isHostElement` / `asHostElement` from `src/ui/dom.ts` (`nodeType === 1` + duck-typed `closest` / `matches`, falling back to `parentElement` for text nodes) for every host node or event target.
     Using `instanceof Element` in `isPluginOnlyMutation` causes an infinite observer feedback loop.
2. **Zero DOM churn on unchanged scans:**
   - Never unconditionally clear `textContent = ''` inside `MutationObserver` scans or `pageViews.sync()`.
   - `inlinePills.ts` diffs a `renderKey` per pill before touching DOM; `pageViews.ts` checks `mountedMain.renderedVersion !== store.version` and updates the `Logseq TODOs` badge in place. Rebuilding unchanged DOM breaks `:hover`, drops clicks between `mousedown` and `click`, and steals input focus.
3. **Never destroy React-owned DOM nodes:**
   - Hide Logseq's native elements via scoped CSS classes (`.latm-native-ref-hidden`, `.latm-hidden-native-title`, `.latm-hide-raw-props`) and insert plugin UI as sibling containers tagged with `data-latm-mount="..."` and class `forbid-edit`.
4. **Prevent Logseq outliner interference & popover self-dismissal:**
   - Stop `mousedown`, `mouseup`, and `click` propagation on mounted containers and interactive buttons (avoid `preventDefault()` on `<input>` / `<select>`).
   - Attach popover outside-click `doc.addEventListener('mousedown', onOutside, true)` inside `setTimeout(..., 0)` so the opening click cannot immediately close the popover.
   - Logseq's Right Sidebar `...` is a Radix trigger that cancels `pointerdown`, so no `mousedown` follows (T-21254). `registerActivePopover` closes every popover on it; pass it `doc` (or `anchor`) when registering a new popover.
5. **Non-destructive Block 1 handling:**
   - Always check `isPropertiesBlock(firstBlock.content)` before applying `.latm-hide-raw-props` or patching Block 1 in place. On manually created Task/Project pages whose Block 1 is prose, prepend a new properties block above it so user notes move safely to Block 2.
6. **2-way `TODO` sync loop prevention & status preservation:**
   - Suppress both `block:<uuid>` and `page:<lowerName>` in `TodoSyncManager` around plugin-initiated writes.
   - Only update Task `status::` from a linked `TODO` marker change when the semantic category differs (avoids clobbering custom statuses in the same category).
7. **`DB.onChanged` / `datascriptQuery` payload quirks (verified against OG 0.10.15 source):**
   - `DB.onChanged` blocks are raw `(d/pull db '[*] id)` results: `block.page` is only `{ id }`, never a name. `DbChangeProcessor` resolves page ids via `resolvePageName` (`Editor.getPage(id)`); never classify by `block.page.originalName` alone.
   - `datascriptQuery` runs string `:in` inputs through `cljs.reader/read-string`, so a page name like `tasks/(t-1) x` throws "Invalid symbol". Embed names as `JSON.stringify(name)` EDN string literals in the query text instead.
   - `DB.onChanged` never fires for a file changed on disk by another app: `invoke-hooks` (`pipeline.cljs`) skips `:from-disk?` transactions.
     Such a re-parse gives a new `:block/uuid` to the file's page AND to every page it links to (`extract.cljc`);
     the old one no longer resolves (`getPage` / `getPageBlocksTree` return `null`).
8. **`@logseq/libs` typing quirk:**
   - `logseq.Editor.getCurrentPage()` returns `PageEntity | BlockEntity | null`, so narrow `originalName` / `name` with `typeof ... === 'string'` before string operations.
9. **Hot-reload & unload hygiene:**
   - Every observer, timer, store/Logseq hook, popover, modal, drawer, sidebar item, injected mount, and `.latm-*` host class must be cleaned up in `logseq.beforeunload`.

## Testing Expectations

- Follow the root [UI Testing](../AGENTS.md#ui-testing) rules: test behavior, not CSS or placement.
- Keep all new domain logic pure in `src/model/` with corresponding Vitest tests in `src/__tests__/`.
- Build `UiContext`s, stores, and mutations in tests with `src/__tests__/helpers/factories.ts` and the `logseq` host with `helpers/logseqFake.ts`. Never add `typeof store.x === 'function'`-style guards (or fallbacks) to production code to tolerate incomplete test stubs; fix the test double instead.
- Keep host-DOM stability regressions (cross-realm observer filtering, zero DOM churn on repeated scans, popover interactions, cleanup) covered in `src/__tests__/inlinePills.test.ts`.
- Always run `npm run check` inside `logseq-advanced-task-manager/` before finishing.
