# PR #64 Pre-Merge Action Plan (`DT-fix-duplication-code-paths` → `main`)

> [!NOTE]
> **Verification baseline:** Every finding and proposed fix from Reviewer A (**Gemini**) and Reviewer B (**Claude**) across Slices 1–4 was audited directly against `origin/DT-fix-duplication-code-paths` (`8d7a938`) vs. `main` (`df12192`). All relative links and line ranges below refer to commit `8d7a938` on `DT-fix-duplication-code-paths`.

---

## 1. Deduplicated & Source-Verified Findings Catalog

The 70 raw slice items across both reviewers deduplicate into **28 confirmed canonical findings** (plus **7 rejected claims / faulty fix proposals** documented in §3.4).

### Data Loss & Graph-State Integrity (P0)

- **`M-01` — `isPageConfirmedEmpty` can false-positive on an unindexed or re-parsing file-backed page**
  - **Agreement:** **Consensus (Both)** — Gemini S1-#1 (P0) + Claude S1-P2#6 (P2; differed on severity/triage).
  - **Code Proof:** **Confirmed** at [pageEmptiness.ts](../src/data/pageEmptiness.ts#L78-L101). Relaxing `blocks == null` (`treeMissing = blocks == null` at L83) trusts `pageContentQuery` returning `[]` (L97–L100). However, as documented in [AGENTS.md](../AGENTS.md#L82) and guarded in `patchPageBlock1` ([mutations.ts](../src/data/mutations.ts#L2443-L2458)), a real `.md` page during `Cmd+R` reload, file sync, or initial indexing can exist in DataScript with `:block/file` and/or `:block/properties` while its block entities are transiently unparsed (`getPageBlocksTree` → `null`/`[]` and `pageContentQuery` → `[]`). Authorizing `deletePage` on it either deletes the `.md` file on disk (when `:block/file` is linked) or deletes the DB entity so a later file parse collides onto the renamed entity.

- **`M-02` — Pre-settle `readDiskNextEntityId` poisons `lastKnownDiskState`, causing a transient empty hydration to wipe `[[Tasks]]` `latm-state`**
  - **Agreement:** **Gemini-only** — Gemini S3-#1 (P0).
  - **Code Proof:** **Confirmed** at [store.ts](../src/data/store.ts#L325-L332), [graphState.ts](../src/data/graphState.ts#L331-L341), and [model/graphState.ts](../src/model/graphState.ts#L534-L552). `readDiskNextEntityId` calls `readFromTasksPage`, which unconditionally sets `this.lastKnownDiskState = withoutHubViewState(result.state)` (L338) while leaving `store.graphState === null` and `graphStateSettled === false`. The subsequent `advanceNextEntityIdCounter` builds `store.graphState` from **empty defaults** (`savedViews: []`, default statuses, empty `customProperties`/`labelColors`/`viewSorts`) with `pendingGraphStatePersist = true`. If an overlapping `performHydrateOnce` finishes with a transient `'empty-page'`/`'no-metadata'` read on `[[Tasks]]` ([store.ts](../src/data/store.ts#L925-L933)), `settleGraphState(false)` writes `cleanLocal`; because `base` (`lastKnownDiskState`) equals `cleanDisk` (`sameJson(cleanDisk, cleanBase)` at [model/graphState.ts](../src/model/graphState.ts#L550)), `mergeGraphStateForWrite` overwrites `[[Tasks]]` with empty defaults.

- **`M-03` — Missing `this.epoch` guards in `performHydrateOnce` and `refreshGraphStateFromTasksPage` bleed old-graph ID counters and state onto the new graph's `[[Tasks]]` page**
  - **Agreement:** **Consensus (Both)** — Gemini S3-#2 (P0) + Claude S3-F1 (P1, reproduced).
  - **Code Proof:** **Confirmed** at [store.ts](../src/data/store.ts#L565-L610) and [store.ts](../src/data/store.ts#L822-L987) (plus `refreshUserConfigs` at L732–L744). Neither captures `this.epoch` before awaiting Logseq IPC. After `resetForGraphChange()` bumps `this.epoch` and sets `rehydrateRequested = true`, Graph A's in-flight pass resolves and writes Graph A's `nextTaskId` (e.g., `500`) into `this.graphState`; Graph B's immediate re-hydration pass runs `withPreservedIdCounters` (L899), sees `max(5, 500) = 500` (`raised: true`), and calls `this.persistGraphState(this.graphState)` (L922), permanently writing `500` into Graph B's `[[Tasks]]`.

---

### Rename, Reconciler & Undo Loops / Corruption (P1)

- **`M-04` — `reparseStalePropertyLinks` force-saves stale `[[OldName]]` blocks (recreating old pages & triggering bounces), clobbers concurrent edits, misses `block:<uuid>` `todoSync` suppression, and drops pages lacking `:block/original-name`**
  - **Agreement:** **Gemini-only** in S1-#2 / S2-#1 (P1); **corroborated by Claude** in S2-F1 (P1, noting `reparseStalePropertyLinks` force-saves stale property text without reconciler suppression).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L1849-L1907) and [todoSync.ts](../src/data/todoSync.ts#L133-L137):
    1. `[?b :block/refs ?p]` matches by entity `:db/id` (preserved across `renamePage`), so blocks whose `:block/content` Logseq did *not* rewrite still match while `content` still contains `[[OldPageName]]`; L1894 checks `propertyTextValuesLink(textValues, oldLower)` without checking `content`, so `updateBlock(uuid, content, { 'force?': true })` re-parses `[[OldPageName]]` and recreates the old page.
    2. `rows` (`?content`) and `editingUuid` (`checkEditing()`) are snapshotted once before the sequential `for` loop (L1860, L1882), overwriting concurrent edits made during earlier iterations.
    3. L1898 suppresses `page:<hostPageLower>` instead of `block:<uuid>`, whereas `TodoSyncManager.handleDbChangedBlocks` checks `block:<uuid>` and `page:<linked.taskLowerName>`.
    4. L1870 joins `[?pg :block/original-name ?page-name]`, skipping pages that only carry `:block/name`.

- **`M-05` — Unscoped DT-6 `historyBlocks` reconciliation triggers graph-wide renames on unrelated `Cmd+Z`, causes `Alpha ↔ Beta` `Cmd+Z` ping-pong, and omits `fromHistory` on `refreshPages`**
  - **Agreement:** **Consensus (Both)** — Gemini S2-#2 (P1) + Claude S2-F2 (P1) + Claude S2-F7 (P3).
  - **Code Proof:** **Confirmed** at [dbChangeProcessor.ts](../src/data/dbChangeProcessor.ts#L500-L508) and [reconcile.ts](../src/data/reconcile.ts#L114-L117) / [reconcile.ts](../src/data/reconcile.ts#L380-L488). Every undone/redone block is passed in `historyUuids`, lifting `suppressedBlocks` and calling `markUserChanged(uuid)`. `reconcileCommittedBlock` does not know the block came from undo/redo: any `Cmd+Z` that restores an older block snapshot containing a pre-rename link (e.g. undoing prose edits in a journal after a Hub rename, or undoing a child's `repairBlock1Links` write) triggers `auto-rename-stub` across the graph, pushes new undo entries, and ping-pongs on repeated `Cmd+Z`. Lines 382 and 480 also call `store.refreshPages` without `{ fromHistory }`.

- **`M-06` — `userChangedBlocks` (60 s TTL) lacks causal timestamp comparison against `recentRenameSources`, and `!targetPage` stale echoes bypass the DT-5 guard**
  - **Agreement:** **Consensus (Both)** — Gemini S2-#5 (P1) + Claude S2-F1 (P1) + Claude S2-F3 alt.
  - **Code Proof:** **Confirmed** at [reconcile.ts](../src/data/reconcile.ts#L182-L193), [reconcile.ts](../src/data/reconcile.ts#L346), [reconcile.ts](../src/data/reconcile.ts#L410-L427), and [mutations.ts](../src/data/mutations.ts#L325-L332). Editing *anything* in block `B` within 60 s *before* renaming `T-1` sets `isUserChanged(B) === true` without comparing `changedAt` to `renamedAt`, defeating the DT-5 guard at L413 and bouncing `T-1` back to its old title. In addition, L411 checks `targetPage && !targetPage.uuid`, so if `targetPage` is `null` (not yet created or already cleaned up) on a non-recheck stale echo, L411 is `false`, L427 sets `targetPageIsEmpty = true`, and the entity still bounces back.

- **`M-07` — Uuid-less leftover page at `canonical.originalName` makes `canonicalStillExists` true, causing false conflicts or deleting the natively renamed page**
  - **Agreement:** **Gemini-only** — Gemini S2-#3 (P1).
  - **Code Proof:** **Confirmed** at [reconcile.ts](../src/data/reconcile.ts#L399-L435) and [model/reconcile.ts](../src/model/reconcile.ts#L121-L163). After a native rename `Alpha (u-1) → Beta (u-1)` where Logseq leaves a uuid-less stub at `Alpha`, `Boolean(canonicalPage)` at L433 is `true` even though `canonicalPage.uuid` is `undefined` and `targetPage.uuid` is already `u-1`. Instead of `external-rename`, `classifyEditedLinkCollision` returns `conflict` (if `Beta` has content) or `auto-rename-stub` (if `Beta` is empty, causing `renameCanonicalOverStub` to delete `Beta`!).

- **`M-08` — `repairReferencesAfterPageMove` runs without `withRenameLock` and `pageMovedListener` fires before `applyLocalUpsert`, allowing same-batch reconcile to undo native renames**
  - **Agreement:** **Consensus (Both)** — Claude S2-F3 (P2, Pre-merge) + Gemini S2-#9 / S3-#9.1 (P2, Pre-merge).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L1913-L1917), [main.ts](../src/main.ts#L294-L296), and [store.ts](../src/data/store.ts#L1080-L1091). `pageMovedListener` fires synchronously at L1083 *before* `applyLocalUpsert(record)` at L1089 (so the moved entity is missing from `store` during `repairReferencesAfterRename`'s initial scan), and `main.ts` invokes `repairReferencesAfterPageMove` fire-and-forget without holding `withRenameLock(move.ticketId)`. When `DbChangeProcessor` enters Stage `'reconcile'` in the *same* batch, `isRenaming(move.ticketId)` is `false`, so an unrepaired child Block 1 link in the batch can rename the entity back.

- **`M-09` — `DbChangeProcessor.enqueue` retains both normal and `fromHistory` entries for the same block UUID in one 180 ms batch**
  - **Agreement:** **Consensus (Both)** — Gemini S2-#4 (P1) + Claude S2-F5 (P2, Pre-merge). *(See §3.4 R-03: only per-UUID eviction is valid; Gemini's page-level eviction breaks an existing test.)*
  - **Code Proof:** **Confirmed** at [dbChangeProcessor.ts](../src/data/dbChangeProcessor.ts#L216-L218) and [dbChangeProcessor.ts](../src/data/dbChangeProcessor.ts#L488-L508). Toggling `TODO → DONE` and pressing `Cmd+Z` within 180 ms leaves the pre-undo `DONE` block in `pendingChangedBlocks`, so `todoSync` writes `Done` to the Task page and reverts the undo. Conversely, a plugin write within 180 ms after an undo leaves `blk.uuid` in `pendingHistoryBlocks`, lifting `suppressedBlocks` on the plugin's write.

- **`M-10` — `TicketReconciler` TOCTOU races across `flushDeferred` and `reconcileCommittedBlock`**
  - **Agreement:** **Gemini-only** — Gemini S2-#7 (P1).
  - **Code Proof:** **Confirmed** at [reconcile.ts](../src/data/reconcile.ts#L147-L156) and [reconcile.ts](../src/data/reconcile.ts#L375-L459). `flushDeferred` awaits `isBlockActivelyEditing` before deleting `uuid` from `deferredBlockUuids`, allowing overlapping `handleChangedBlocks` and `onEditorFocusOut`/timer flushes to run `reconcileCommittedBlock(uuid)` twice concurrently. Inside `reconcileCommittedBlock`, `reconcilingTickets` and `isRenaming` are checked at L375, followed by 3 async IPC calls (L399, L423) without re-checking before `reconcilingTickets.add(link.ticketId)` at L440/L458.

---

### Custom Properties, Rename Verification & Store Contracts (P1)

- **`M-11` — `prepareNodePage` + `customPropertyFields.ts` bypass the DT-5 duplicate-ticket guard in 3 concrete paths**
  - **Agreement:** **Consensus (Both)** on existing stale/uuid-less page bypass (Gemini S1-#3.1 / S3-#10.1 + Claude S1-P1#1) and unhydrated/live ticket lookup (Gemini S1-#3.2 + Claude S1-P2#4); **Gemini-only** on `#` / multi-link input parsing, post-close write, and `pageTreeId` in `createPage` (Gemini S1-#3.3).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L2140-L2159) and [customPropertyFields.ts](../src/ui/customPropertyFields.ts#L333-L338) / [customPropertyFields.ts](../src/ui/customPropertyFields.ts#L436-L468):
    1. `if (existing)` (L2142) runs *before* the `holder` ticket-ID check (L2147), so any leftover uuid-less page or cached bare stub at `Tasks/(T-1) Old` returns `null` on unfiltered Nodes (and a misleading filter error on filtered Nodes), saving `[[Tasks/(T-1) Old]]`.
    2. `holder` (L2148) only queries `this.store.getEntitiesByTicketId`, missing unhydrated or `Cmd+K`-created pages that `readLiveEntityPageNames` sees. *(Note: per [customProperties.test.ts](../src/__tests__/customProperties.test.ts#L728-L739), genuinely free ticket IDs must still be accepted — see §3.4 R-06.)*
    3. `stripWikiLink(input.value.trim())` (L438) does not strip bare leading `#` (`#Tasks/(T-1) Typo`) or split comma lists (`[[Tasks/(T-1) Typo]], [[Alice]]`), so `parseEntityPageName(value)` returns `null` and skips `prepareNodePage`, while `serializeCustomPropertyValue` ([customProperties.ts](../src/model/customProperties.ts#L541)) calls `splitPageLinkValue` (which *does* strip `#` and split `,`) and writes `[[Tasks/(T-1) Typo]]`. Dismissing the popover mid-IPC also still executes `accept(value)` in `.then()`, and L2156–L2158 lacks `assertGraph(epoch)` and `pageTreeId(page, name)`.

- **`M-12` — `repairReferencesAfterRename` leaves `store` custom Node properties stale when Logseq OG already rewrote Block 1, and aborts remaining repairs if one child fails**
  - **Agreement:** **Gemini-only** on stale `customProperties` when `patched === null` (Gemini S1-#4, P1) + **Claude-only** on per-target `try/catch` isolation (Claude S1-P2#3, Pre-merge).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L1810-L1832) and [mutations.ts](../src/data/mutations.ts#L2608-L2618). When Logseq OG's `renamePage` rewrites `:block/content` on referencing pages (the normal OG path), `repairBlock1Links` sees `content === first.content` (L2613) and returns `null`. Lines 1822–1828 update `live.project` / `live.parentTask` when `patched === null`, **but never update `live.customProperties` or `live.rawBlock1Content`**. And unlike `reparseStalePropertyLinks` (L1895), the loop at L1810 has no per-target `try/catch`, so one unreadable child aborts remaining link repairs, skips `reparseStalePropertyLinks` and `edited::`, and reports a landed rename as failed.

- **`M-13` — `renameEntity` can rename a cached bare stub instead of the live entity, and queued renames fail under duplicate-ticket conflicts**
  - **Agreement:** **Consensus (Both)** — Claude S1-P2#2 (Pre-merge) + Gemini S1-#9.1 (P2, Pre-merge).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L1402) and [mutations.ts](../src/data/mutations.ts#L1414-L1418). Both `initial` (L1402) and `existing` (L1416) use `store.getEntityByPageName(oldPageName)`, which matches a bare stub cached at `oldPageName` (`isBareStubRecord`) and renames the stub into a duplicate ticket page while leaving the real entity untouched. Inside `withRenameLock`, L1417 falls back to `sameTicket.length === 1 ? sameTicket[0] : null` without checking `store.getEntityByUuid(initial.uuid)` or filtering bare stubs, throwing `"Entity ... not found"` on a queued rename whenever a stub or duplicate exists.

- **`M-14` — `verifyRenameLanded` accepts uuid-less target pages and silent case-only `renamePage` no-ops**
  - **Agreement:** **Consensus (Both)** — Gemini S1-#5 (P1) + Claude S1-P2#5 & S1-P3#1.
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L1565-L1581). At L1570, `existing.uuid && renamed.uuid && !sameUuid(...)` is skipped when `renamed.uuid` is `undefined`. On `caseOnly` (`old === null`), `getPage(newPageName)` matches the unrenamed page case-insensitively (`sameUuid` is `true` at L1578) without checking `renamed.originalName === newPageName`.

- **`M-15` — Nested `[[wiki-links]]` in Task/Project titles break `replacePageLinkListTarget`, `splitPageLinkValue`, and `propertyTextValuesLink`**
  - **Agreement:** **Gemini-only** — Gemini S1-#6 (P1; Claude S1 "Other checks" missed nested links — see §3.4 R-01).
  - **Code Proof:** **Confirmed** at [properties.ts](../src/model/properties.ts#L368), [customProperties.ts](../src/model/customProperties.ts#L424), and [mutations.ts](../src/data/mutations.ts#L259-L263). [REQUIREMENTS.md](../REQUIREMENTS.md#L64) explicitly permits nested `[[Page]]` links in entity titles and [naming.ts](../src/model/naming.ts#L22) provides `findTopLevelWikiLinks`, whereas all three DT-5 helpers use `/\[\[([^\]]+)\]\]/g` and truncate at the inner `]]`.

- **`M-16` — Dual stale-name resolvers (`1aadb94` merge seam) + reassigned-ticket hijack (`resolveByReassigningNewId` → `getLiveEntity`)**
  - **Agreement:** **Consensus (Both)** on `resolveEntityPageName` / `namesRenamedEntity` not seeing through `isBareStubRecord` (Gemini S3-#4 [P1] + Claude S3-F2 [P2, Pre-merge]); **Claude-only** on `getLiveEntity` hijacking reassigned duplicate ticket names to the surviving sibling (Claude S4-P1#1 [P1]).
  - **Code Proof:** **Confirmed** at [store.ts](../src/data/store.ts#L649-L688), [mutations.ts](../src/data/mutations.ts#L1640-L1653), and [reconcile.ts](../src/data/reconcile.ts#L290-L293):
    1. `resolveEntityPageName` (L681) returns a cached bare stub's stale name unchanged and counts bare stubs in `matches.length === 1`, diverging from `getLiveEntity` (L650); `namesRenamedEntity` ([mutations.ts](../src/data/mutations.ts#L1645)) similarly treats a cached bare stub as a real page.
    2. Conversely, after `resolveByReassigningNewId` renames duplicate `Tasks/(T-1) Foo` → `Tasks/(T-9) Foo` and removes `Tasks/(T-1) Foo`, `Tasks/(T-1) Bar` is the sole `T-1` left in `store`, so `getLiveEntity('Tasks/(T-1) Foo')` returns **`Bar`** — redirecting Back-navigation and routing pill clicks/edits for `Foo` onto `Bar`!

- **`M-17` — `lowerNameByUuid` loses live UUID entries on duplicate-UUID removal, and `evictRenamedEntity` permanently orphans old records after a transient stale `getPage`**
  - **Agreement:** **Gemini-only** — Gemini S3-#7 (P1; Claude S3 claimed `lowerNameByUuid` had no issues — disproved in §3.4 R-02).
  - **Code Proof:** **Confirmed** at [store.ts](../src/data/store.ts#L956-L975), [store.ts](../src/data/store.ts#L1080-L1115), [store.ts](../src/data/store.ts#L1272-L1273), and [staleNames.test.ts](../src/__tests__/staleNames.test.ts#L148-L163). When `evictRenamedEntity` bails out because `getPage(oldName)` transiently still returns `u1`, `refreshOnePage` still runs `applyLocalUpsert(newRecord)`, setting `lowerNameByUuid['u1'] = newRecord.lowerName` while `oldRecord` stays in `tasksByLower`/`projectsByLower`. On every later `refreshPages([newName])`, `getEntityByUuid('u1')` returns `newRecord` (`prior.lowerName === read.lowerName` → `null`), leaving `oldRecord` orphaned in false conflict forever. And if two records transiently share `u1` (`unconfirmedWrites` + hydration), `applyLocalRemove` (L1273) deletes `u1` from `lowerNameByUuid` while the surviving sibling remains cached.

- **`M-18` — `GraphStatePersistence` passes `page.uuid` to `appendBlockInPage`, failing silently when `[[Tasks]]` is uuid-less**
  - **Agreement:** **Gemini-only** — Gemini S3-#5 (P1).
  - **Code Proof:** **Confirmed** at [graphState.ts](../src/data/graphState.ts#L512) and [graphState.ts](../src/data/graphState.ts#L553) (used at L605). Reads at L357, L465, and L548 were updated to `pageTreeId(page, 'Tasks')`, but both `appendBlockInPage` paths still pass `page.uuid` (`undefined` on a uuid-less namespace `[[Tasks]]` page with non-blank Block 1), throwing inside Logseq and silently swallowing the write error at L522/L558.

---

### Cross-Graph Switch Isolation & Stale-Page Delete Safety (P1)

- **`M-19` — Cross-graph leaks across `refreshPages`, `TicketReconciler`, `deletePageKeepingRoute`, `allocateUniquePageName`, `renamePagePreservingRoute`, `staleNamesToClean`, `openPage`, and `resolveStaleEntityTarget`**
  - **Agreement:** **Consensus (Both)** across slices:
    - `staleNamesToClean` + `openPage` + `routeSeq` (`main.ts` / `staleEntityRedirect.ts`): Gemini S3-#6.1 & S4-#2 (P1) + Claude S4-P2#3 & S4-P3#1 (Pre-merge).
    - `TicketReconciler.resetForGraphChange()` + `epoch` guards on `deletePageKeepingRoute` / `renameCanonicalOverStub` / `resolveBy*` + `allocateUniquePageName`: Gemini S2-#6 & S3-#11 (P1/P2) + Claude S2-F4 (P2, Pre-merge) & S2-F8 (P3). *(See §3.4 R-04 on gating stub emptiness re-check to `auto-rename-stub`.)*
    - `renamePagePreservingRoute.restoreRouteOnce`, `repairBlock1Links`, and `assertGraphAfterWrite` inversions (`mutations.ts:1441, 1467, 1506, 1675, 2616`): Gemini S1-#7 (P1) + Claude S1-P3#2 (on L1441).
    - `store.refreshPages` / `refreshOnePage` missing `this.epoch` guard (`store.ts:1023-1093`): Gemini S3-#3 (P1).
    - `recentRenameSources` & `ownPageMoves` not cleared/epoch-scoped (`mutations.ts:290-292`) + `recheckWhenTicketIdle` post-destroy timer (`reconcile.ts:502`): Gemini S1-#9.3 & S2-#10.1 + Claude S2-F8.
  - **Code Proof:** **Confirmed** at every cited location:
    - [main.ts](../src/main.ts#L116), [main.ts](../src/main.ts#L136-L146), [main.ts](../src/main.ts#L370-L374), [main.ts](../src/main.ts#L557-L590), [staleEntityRedirect.ts](../src/host/staleEntityRedirect.ts#L45-L66): `staleNamesToClean` survives graph switches and deletes same-named empty pages in Graph B; in-flight `openPage`, `resolveStaleEntityTarget`, and `restoreRouteOnce` ([mutations.ts](../src/data/mutations.ts#L1675-L1696)) call `pushState`/`replaceState` into Graph B (creating Graph A's page in Graph B); overtaken `handleRouteChanged` (`seq !== routeSeq` at L565) still calls `sidebar.setActive`.
    - [reconcile.ts](../src/data/reconcile.ts#L280-L341) & [reconcile.ts](../src/data/reconcile.ts#L559-L565) + [mutations.ts](../src/data/mutations.ts#L1515-L1520): `deletePageKeepingRoute` and `renameCanonicalOverStub` lack `epoch` checks, and `resolveByReassigningNewId` omits `epoch` after `allocateUniquePageName` when calling `renamePagePreservingRoute`.
    - [store.ts](../src/data/store.ts#L1055-L1093): `refreshOnePage` upserts Graph A's entity into Graph B even after `evictRenamedEntity` aborts on `epoch !== this.epoch`.

- **`M-20` — `deleteEmptyStalePage` lacks `isRenaming`, live-entity divergence, and post-await UUID/store re-checks before `deletePage(name)`**
  - **Agreement:** **Consensus (Both)** — Gemini S3-#6.2 (P1) + Claude S3-F3 (P2, Pre-merge).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L1529-L1547). `held` is checked once at L1531 before awaiting `getPage` and `isPageConfirmedEmpty`. If the entity is renamed back onto `pageName` (or newly created there) during those awaits, L1541 calls `logseq.Editor.deletePage(name)` by name with no `isRenaming(parsed.ticketId)` check and no re-read confirming `getPage(name)` still has the confirmed-empty UUID.

---

### Host UI, Detail Views & Inline Pills (P1 / P2)

- **`M-21` — `PageViewsManager.resolveMountedEntity` breaks on both the 2nd store sync (store-first) and DOM-first Right Sidebar updates**
  - **Agreement:** **Consensus (Both — Complementary Halves of L943)** — Gemini S4-#1 (P1: store updates first → `mounted.pageLower` becomes `beta` on sync #1, then sync #2 for `edited::` / `endEdit()` sees `mounted.pageLower === lower` as `'beta' === 'alpha'` → `false`, unmounting sidebar & flashing main view; plus stale `rawName`/`lower` at L1316/L1320) + Claude S4-P2#2 (P2, Pre-merge: DOM updates `.sidebar-item-header` to `beta` first while store still holds `alpha` → `'alpha' === 'beta'` → `false`, tearing down Right Sidebar view and wiping `EntityViewUiState`).
  - **Code Proof:** **Confirmed** at [pageViews.ts](../src/host/pageViews.ts#L937-L966) and [pageViews.ts](../src/host/pageViews.ts#L1314-L1358). Both failure directions are caused by `mounted?.pageLower === lower` at L943 and are fixed identically by matching `entityType` + `ticketId` + `sameUuid(mounted.pageUuid, e.uuid)`.

- **`M-22` — `InlinePillsManager` DT-2/DT-4 merge regressions: `getLiveEntity` defeats `byUuid` during conflicts, `scan()` `if (existing)` is unreachable dead code, and open popovers close over stale `entity`**
  - **Agreement:** **Gemini-only** — Gemini S4-#3 (P1), S4-#4 (P2, Pre-merge), S4-#5 (P2, Pre-merge).
  - **Code Proof:** **Confirmed** at [main.ts](../src/main.ts#L336) and [inlinePills.ts](../src/host/inlinePills.ts#L82-L90), [inlinePills.ts](../src/host/inlinePills.ts#L109-L126), [inlinePills.ts](../src/host/inlinePills.ts#L180-L205), [inlinePills.ts](../src/host/inlinePills.ts#L241-L274):
    1. `main.ts:336` passes `store.getLiveEntity` as `getEntity` (whereas [inlinePills.test.ts](../src/__tests__/inlinePills.test.ts#L353) wires `getEntity` to exact name lookup). In a conflict between `Tasks/(T-1) Real` (with Block 1 properties) and `Tasks/(T-1) Notes` (Block 2 notes only, so `isBareStubRecord` is `true`), `byName` at L114 returns `Real` *before* `byUuid` at L116 runs, hijacking `Notes`'s pill to display, open, and mutate `Real`. `scheduleTooltip` (L270) also bypasses `resolveTarget`.
    2. `mountPill` adds `.latm-native-ref-hidden` to `anchorEl.closest('.page-reference') ?? anchorEl` (L204), and `shouldSkipAnchor` (L82, L183) skips `.latm-native-ref-hidden` *before* `this.mounted.get(anchorEl)` (L84) — making L87–L90 (`if (existing) this.updatePill(...)`) 100% unreachable on in-place DOM anchor mutations.
    3. `onUpdateStatus` (L241) and `onRename` (L243) pass render-time `t` instead of re-resolving like `livePageName` (L249), failing or refreshing a stale stub if the entity was renamed while the popover was open.

- **`M-23` — `logseqFake.ts` `answerEmptinessQueries` hijacks `reparseStalePropertyLinks` / reference queries, and `liveEntityNameRows` accepts unqualified `starts-with?`**
  - **Agreement:** **Consensus (Both)** — Gemini S1-#10 & S3-#11.2 (P2) + Claude S1-P3#3 & S3-F6 (P3).
  - **Code Proof:** **Confirmed** at [logseqFake.ts](../src/__tests__/helpers/logseqFake.ts#L585-L616). `if (query.includes('?content'))` (L612) matches any query with `:block/name "..."` and `?content`, returning 1-column `[[blockContent]]` rows for `reparseStalePropertyLinks` and `rewriteAllReferences` instead of `[]`.

---

### Trivial Defensive Hardening & Deferred Edge Cases (P2 / P3)

- **`T-01` — `liveRecord` UUID check on name fallback + `liveRecord` usage in `updateEntityOrders` and `mergeStatusHistoryIntoBlock1`**
  - **Agreement:** **Consensus (Both)** on `liveRecord` (Gemini S3-#8.1 + Claude S3-F5); **Gemini-only** on `updateEntityOrders` / `mergeStatusHistoryIntoBlock1` (Gemini S3-#8.2).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L719-L723), [mutations.ts](../src/data/mutations.ts#L1023-L1024), and [mutations.ts](../src/data/mutations.ts#L2585).

- **`T-02` — `pathMatchesRenamedTarget` substring false-match (`decoded.includes(newLower)`)**
  - **Agreement:** **Gemini-only** — Gemini S1-#9.2 (P2).
  - **Code Proof:** **Confirmed** at [mutations.ts](../src/data/mutations.ts#L1698-L1706) and [routeHash.ts](../src/routeHash.ts#L15-L26). Navigating to `Projects/(P-1) Core V2` within 800 ms of renaming to `Projects/(P-1) Core` matches `decoded.includes(newLower)`. *(Note: `onRouteChanged` passes `/page/...` without `#`, so normalize `path.startsWith('#') ? path : '#' + path` before `pageNameFromRouteHash`.)*

- **`T-03` — Header title `<input>` fallback on `{ renamed: false }`, `projectHeader` collapse toggle stale closure/input detach, and `pageViews` post-`destroy()` guard**
  - **Agreement:** **Consensus (Both)** on `{ renamed: false }` (Gemini S4-#6.1 + Claude S4-P3#2); **Gemini-only** on `projectHeader` collapse toggle (S4-#6.2); **Claude-only** on `pageViews.destroyed` (S4-P3#3).
  - **Code Proof:** **Confirmed** at [taskHeader.ts](../src/ui/taskHeader.ts#L272-L285), [projectHeader.ts](../src/ui/projectHeader.ts#L257-L275), [projectHeader.ts](../src/ui/projectHeader.ts#L436-L445), and [pageViews.ts](../src/host/pageViews.ts#L755-L791).

- **`T-04` — Documentation sync across `AGENTS.md`, `README.md`, and `REQUIREMENTS.md`**
  - **Agreement:** **Consensus (Both)** — Gemini S4-#7 (P3) + Claude S1-P2#7 & S4 doc notes.
  - **Code Proof:** **Confirmed** at [AGENTS.md](../AGENTS.md#L80), [AGENTS.md](../AGENTS.md#L112), [AGENTS.md](../AGENTS.md#L136), [README.md](../README.md#L153) ("changing priority" → "changing status"), and [REQUIREMENTS.md](../REQUIREMENTS.md#L74).

- **`D-01`..`D-06` — Confirmed Non-Blocking / Deferred Edge Cases:**
  - **`D-01` (Consensus — Gemini S1-#8 + Claude S1-P2#7):** Large-graph `O(K)` sequential `reparseStalePropertyLinks` writes + `K` undo entries on project renames *(mitigate trivially pre-merge by skipping block UUIDs already written by `repairBlock1Links` and refreshing `suppressEditedTouch` post-write; defer batching/open-page scoping redesign)*.
  - **`D-02` (Consensus — Gemini S2-#8 + Claude S2-F6):** `withRoutePreserved` non-LIFO overlapping callers (`mutations.ts:476-511`) and back-to-back delete → rename `replaceState` IPC timing.
  - **`D-03` (Claude-only — Claude S4-P2#4):** Clicking an already-updated Linked Reference pill during the ~180 ms `DbChangeProcessor` debounce window after a native Logseq rename opens the old name synchronously (`inlinePills.ts:260-264`, `main.ts:137-139`).
  - **`D-04` (Gemini-only — Gemini S3-#9.2 & S3-#10.2):** 5 s `evictRenamedEntity` tombstone hiding a manual native rename-back (`Alpha → Beta → Alpha` within 5 s, self-heals at 5 s recheck), and prose-only manual `Tasks/(T-N)` pages classified as `isBareStubRecord` during duplicate-ticket pill display (delete safety unaffected).
  - **`D-05` (Consensus — Gemini S2-#10.2 + Claude S2-F8.3):** Rapid `Cmd+Z` mid-flight during Step 3/4 of `renameCanonicalOverStub`, and `blocksWaitingOnTicket` retention if `whenRenameSettled` hangs indefinitely.
  - **`D-06` (Claude-only — Claude S4-P3#4):** `cleanUpStalePages` (`main.ts:528`) removes `name` from `staleNamesToClean` before confirming whether Logseq creates the empty page asynchronously after `replaceState`.

---

## 2. Cross-Slice Compounding Interactions

```mermaid
flowchart LR
  S1["Slice 1: reparseStalePropertyLinks\n(force-saves stale [[Old]] without check)"] -->|"DB.onChanged echo"| S2A["Slice 2: userChangedBlocks (no timestamp)\n& historyBlocks (unscoped Cmd+Z)"]
  S2A -->|"auto-rename-stub"| LOOP["Entity bounces back to OldName\nor Cmd+Z ping-pongs Alpha <-> Beta"]
  S3A["Slice 3: refreshOnePage\n(pageMovedListener before upsert)"] -->|"no withRenameLock"| S1B["Slice 1: repairReferencesAfterPageMove\n(isRenaming === false)"]
  S1B -->|"same batch Stage 'reconcile'"| LOOP
  S2B["Slice 2: resolveByReassigningNewId\n(T-1 Foo -> T-9 Foo)"] -->|"leaves T-1 Bar alone"| S3B["Slice 3: getLiveEntity / resolveEntityPageName\n(guesses by sole T-1 holder)"]
  S3B -->|"wrong entity target"| S4A["Slice 4: staleEntityRedirect & inlinePills\n(redirects/mutates T-1 Bar instead of T-9 Foo!)"]
```

1. **Slice 1 `reparseStalePropertyLinks` × Slice 2 `userChangedBlocks` (`M-04` × `M-06`):** Force-saving a property block whose `:block/content` still holds `[[OldName]]` recreates `OldName` and fires an unsuppressed `DB.onChanged`. If the user edited *any* field in that block within 60 s *before* the rename, `isUserChanged(uuid)` bypasses `wasRecentlyRenamedFrom` and immediately renames the entity back to `OldName`.
2. **Slice 1 `repairBlock1Links` / `reparseStalePropertyLinks` × Slice 2 DT-6 `historyBlocks` (`M-04` × `M-05`):** Every post-rename link repair / force-save pushes Logseq undo entries. Because `historyBlocks` treats *every* undone block with an old link as an inline rename request, pressing `Cmd+Z` undoes a child's Block 1 repair or an unrelated edit, triggers a graph-wide reverse rename (which pushes new repair writes), and traps `Cmd+Z` in an `Alpha ↔ Beta` ping-pong loop.
3. **Slice 3 `refreshOnePage` × Slice 1 `repairReferencesAfterPageMove` × Slice 2 `DbChangeProcessor` (`M-08` × `M-06`):** On a native Logseq rename, `refreshOnePage` fires `pageMovedListener` before upserting the moved record and without `withRenameLock(move.ticketId)`. Stage `'reconcile'` runs in the *same* `DbChangeProcessor` batch while `isRenaming` is `false` and `targetPage` is `null` (bypassing `targetPage && !targetPage.uuid`), reverting the native rename.
4. **Slice 2 `resolveByReassigningNewId` × Slice 3 `getLiveEntity` × Slice 4 Redirect & Pills (`M-16`):** Reassigning duplicate `Tasks/(T-1) Foo` → `Tasks/(T-9) Foo` leaves `Tasks/(T-1) Bar` as the sole `T-1`. Both `resolveStaleEntityTarget` (`Cmd+[` Back) and `InlinePillsManager` ask `getLiveEntity('Tasks/(T-1) Foo')`, which returns **`Bar`**, silently redirecting users to `Bar` and applying pill status/rename edits meant for `Foo` onto `Bar`.
5. **Slice 3 `!page.uuid` / `isBareStubRecord` × Slice 1 `prepareNodePage` & `renameEntity` × Slice 4 `inlinePills` (`M-11` × `M-13` × `M-22`):** Dropping `!page.uuid` pages from `store` blinds `prepareNodePage` when `getPage` finds a uuid-less leftover stub; caching uuid-bearing bare stubs tricks `renameEntity` and `resolveEntityPageName` (which use exact `getEntityByPageName`), while wiring `inlinePills` directly to `getLiveEntity` ahead of `byUuid` hijacks property-less notes pages during ticket conflicts.
6. **Slices 1–4 Graph-Switch Chain (`M-03` × `M-19`):** Because Logseq OG APIs act on whichever graph is open *now*, missing `epoch`/reset guards across `store.ts` (`performHydrateOnce`, `refreshGraphStateFromTasksPage`, `refreshOnePage`), `mutations.ts` (`restoreRouteOnce`, `deletePageKeepingRoute`, `allocateUniquePageName`), `reconcile.ts` (no `resetForGraphChange()`), and `main.ts` (`staleNamesToClean`, `openPage`, `resolveStaleEntityTarget`) can overwrite Graph B's `[[Tasks]]` ID floor, delete empty `T-1` pages in Graph B, or `pushState`/`replaceState` Graph A pages into Graph B.

---

## 3. Prioritized Triage Table

### 3.1 Must Fix Before Merge (P0 / P1)

| ID | Sev | Agreement | Files | Minimal, Lowest-Risk Fix |
| :--- | :---: | :--- | :--- | :--- |
| **`M-01`** | **P0** | Consensus | `pageEmptiness.ts` | Reject if `getPage(pageUuid \|\| name)` has `hasPageProperties(page.properties)`. When `treeMissing` is `true`, also require Datalog `[:find ?f :where [?p :block/name ...] [?p :block/file ?f]]` to return `[]` (confirming a virtual non-file stub) and zero `[?b :block/page ?p]` block entities. |
| **`M-02`** | **P0** | Gemini-only | `data/graphState.ts`, `store.ts` | Add `opts?: { updateBase?: boolean }` to `readFromTasksPage` (only setting `lastKnownDiskState` when `opts?.updateBase !== false`); pass `{ updateBase: false }` in `store.readDiskNextEntityId`. |
| **`M-03`** | **P0** | Consensus | `store.ts` | Capture `const epoch = this.epoch` at entry to `performHydrateOnce`, `refreshGraphStateFromTasksPage`, and `refreshUserConfigs`; abort immediately without mutating state or persisting if `this.epoch !== epoch` after any `await`. |
| **`M-04`** | **P1** | Gemini (+ Claude S2) | `mutations.ts` | In `reparseStalePropertyLinks`: join `[?pg :block/name ?page-name]`; skip UUIDs already written by `repairBlock1Links`; per candidate inside the loop, re-read `getBlock(uuid)` + `checkEditing()`, skip if live `content` still links `oldLower` or doesn't link `newLower`, suppress `todoSync.suppress('block:' + uuid)`, and refresh `suppressEditedTouch(pageName)` post-`updateBlock`. |
| **`M-05`** | **P1** | Consensus | `reconcile.ts` | Record `inlineRenamedBlocks: Map<uuid, { ticketId; fromLower }>` in `renameCanonicalOverStub` (only for non-history triggers); pass `fromHistory` into `reconcileCommittedBlock` so history blocks refresh with `{ fromHistory }`, never run `external-rename`/`conflict`, and trigger `auto-rename-stub` **once** (consuming the map entry, preventing ping-pong) only for recorded inline-rename blocks reverting to `fromLower`. |
| **`M-06`** | **P1** | Consensus | `reconcile.ts`, `mutations.ts` | Store `{ at, epoch }` in `recentRenameSources` (exposing `mutations.renamedFromAt(pageName)`) and `changedAt` timestamps in `userChangedBlocks`; change `reconcile.ts:411` from `targetPage && !targetPage.uuid` to `!targetPage?.uuid` and bypass only when `changedAt >= renamedAt`. |
| **`M-07`** | **P1** | Gemini-only | `reconcile.ts` | Compute `canonicalStillExists` as `Boolean(canonicalPage?.uuid) && (!canonical.uuid \|\| sameUuid(canonicalPage.uuid, canonical.uuid)) && !sameUuid(targetPage?.uuid, canonical.uuid)`. |
| **`M-08`** | **P1** | Consensus | `store.ts`, `mutations.ts` | In `store.refreshOnePage`, fire `pageMovedListener` *after* `applyLocalUpsert(record)`. In `mutations.repairReferencesAfterPageMove`, wrap the repair in `this.withRenameLock(move.ticketId, ...)` with `epoch` check before `store.notify()`. |
| **`M-09`** | **P1** | Consensus | `dbChangeProcessor.ts` | Per-UUID last-writer-wins in `enqueue` (L217): `if (fromHistory) this.pendingChangedBlocks.delete(blk.uuid); else this.pendingHistoryBlocks.delete(blk.uuid)`. |
| **`M-10`** | **P1** | Gemini-only | `reconcile.ts` | Guard `reconcileCommittedBlock` with `inFlightBlocks = new Set<string>()` so overlapping `flushDeferred` calls cannot double-enter, and re-check `reconcilingTickets` / `mutations.isRenaming` after the L399/L423 `await`s right before `reconcilingTickets.add(link.ticketId)`. |
| **`M-11`** | **P1** | Consensus | `mutations.ts`, `customPropertyFields.ts` | In `prepareNodePage`: check `parsed` ticket conflict *before* `if (existing)` whenever `existing` is missing, uuid-less, or a bare stub not matching `holder` (`store` non-stub holder, falling back to `readLiveEntityPageNames` when `!holder`); guard `createPage` with `assertGraph(epoch)` and `pageTreeId(page, name)`. In `customPropertyFields.ts`: extract candidate page(s) with `splitPageLinkValue` (clamped to 1 for `!multi`) and abort in `.then()` if popover closed. |
| **`M-12`** | **P1** | Gemini + Claude | `mutations.ts` | Have `repairBlock1Links` return `{ content: string; written: boolean } \| null` so `repairReferencesAfterRename` updates `block1RecordFields(res.content)` even when Logseq already rewrote Block 1 (`written: false`), and wrap each target in `try/catch` (rethrowing only `GraphChangedError`). |
| **`M-13`** | **P1** | Consensus | `mutations.ts` | In `renameEntity`: resolve `initial = this.store.getLiveEntity(oldPageName)` at L1402, and inside `withRenameLock` resolve `existing` via `(this.store.getEntityByUuid(initial.uuid) matching initial.entityType) ?? this.store.getLiveEntity(oldPageName)`. |
| **`M-14`** | **P1** | Consensus | `mutations.ts` | In `verifyRenameLanded`: tighten L1570 to `if (!renamed \|\| (existing.uuid && !sameUuid(renamed.uuid, existing.uuid))) throw failed()`, and require `!caseOnly \|\| (renamed.originalName ?? renamed.name) === newPageName`. |
| **`M-15`** | **P1** | Gemini-only | `properties.ts`, `customProperties.ts`, `mutations.ts` | Replace `/\[\[([^\]]+)\]\]/g` with balanced scanning via `findTopLevelWikiLinks` in `replacePageLinkListTarget`, `splitPageLinkValue` (allowing optional `#` before `[[`), and `propertyTextValuesLink`. |
| **`M-16`** | **P1** | Consensus | `store.ts`, `reconcile.ts`, `mutations.ts` | Add `reassignedNames = new Set<string>()` to `TaskManagerStore` (`markTicketReassigned(oldName)` called in `resolveByReassigningNewId` and `evictRenamedEntity` when `prior.ticketId !== read.ticketId`; cleared on `resetForGraphChange` and on real upsert at `oldName`) so `getLiveEntity` returns `exact` (`null`) instead of guessing another ticket holder. Implement `resolveEntityPageName` on top of `getLiveEntity`, and ignore bare stubs in `namesRenamedEntity`. |
| **`M-17`** | **P1** | Gemini-only | `store.ts` | In `applyLocalRemove`, re-point `lowerNameByUuid[uuidKey]` to any remaining cached record sharing `existing.uuid` before deleting; in `applyLocalUpsert`, clean up replaced `prev.uuid`; in `evictRenamedEntity`, check `getEntitiesByTicketId(read.ticketId)` for another cached record with `sameUuid(e.uuid, read.uuid)`. |
| **`M-18`** | **P1** | Gemini-only | `data/graphState.ts` | Pass `pageTreeId(page, 'Tasks')` instead of `page.uuid` to `appendBlockInPage` at L512 and `writeHubViewBlock` at L553. |
| **`M-19`** | **P1** | Consensus | `store.ts`, `mutations.ts`, `reconcile.ts`, `staleEntityRedirect.ts`, `main.ts` | Add `epoch` guards to `store.refreshPages`/`refreshOnePage`, `restoreRouteOnce`, `repairBlock1Links`, `allocateUniquePageName`, `deletePageKeepingRoute(name, epoch)`, `resolveStaleEntityTarget`, `openPage`, and `TicketReconciler` (`reconcileCommittedBlock`, `renameCanonicalOverStub` with `requireEmptyStub` re-check on `auto-rename-stub`, `resolveByKeepingCanonical`, `resolveByReassigningNewId`); fix `assertGraph` vs `assertGraphAfterWrite` at `mutations.ts:1441, 1467, 1506`; add `TicketReconciler.resetForGraphChange()` + `EntityMutations.resetForGraphChange()`; clear `staleNamesToClean`, bump `routeSeq++`, and add `if (seq !== routeSeq) return` in `main.ts`; guard `recheckWhenTicketIdle` `.then()` against `destroyed`/`epoch`. |
| **`M-20`** | **P1** | Consensus | `mutations.ts` | In `deleteEmptyStalePage`: require `store.hasHydratedGraph`, `parsed = parseEntityPageName(pageName)`, `!this.isRenaming(parsed.ticketId)`, and `live = store.getLiveEntity(pageName)` pointing to a *different* entity (`!sameUuid(page.uuid, live.uuid)`); inside `withRoutePreserved` right before `deletePage(name)`, re-check `assertGraph(epoch)`, `!isRenaming`, `held` (`!held \|\| isBareStubRecord(held)`), and `getPage(name)` matching `page.uuid`. |
| **`M-21`** | **P1** | Consensus | `pageViews.ts` | In `resolveMountedEntity` (L943), match by `mounted?.pageUuid` whenever `lower` and `mounted.pageLower` share `entityType` + `ticketId` (dropping `mounted.pageLower === lower`). In `syncRightSidebarPages` (L1316, L1320), pass `entity.originalName` to `primeContentBaseline` and `entity?.lowerName ?? lower` to `isRawPropsShownForPage`. |
| **`M-22`** | **P1** | Gemini-only | `inlinePills.ts`, `main.ts` | Wire `getEntity` to `store.getEntityByPageName` and optional `getLiveEntity` to `store.getLiveEntity`: resolve exact non-stub → `byUuid` (non-stub) → `getLiveEntity`; check `this.mounted.get(anchorEl)` *before* `shouldSkipAnchor` in `scan()` (unmounting if `!target` or moved into editor); re-resolve live entity via `liveEntity(pillEl, t)` in `onUpdateStatus`, `onRename`, and `scheduleTooltip`. |
| **`M-23`** | **P2** | Consensus | `logseqFake.ts` | Restrict `answerEmptinessQueries` so `:block/refs` / `:block/properties-text-values` queries return `[]`, add optional `file` property on fake pages for `M-01` tests, and require `:block/name` + `clojure.string/starts-with?` in `liveEntityNameRows`. |

### 3.2 Fix Only If Trivial & Zero-Risk (1–5 Line Defensive Guards)

| ID | Agreement | Files | 1–5 Line Fix |
| :--- | :--- | :--- | :--- |
| **`T-01`** | Consensus | `mutations.ts` | In `liveRecord` (L721), reject `byName` fallback when `entity.uuid && byName.uuid && !sameUuid(byName.uuid, entity.uuid)`; use `this.liveRecord(...)` in `updateEntityOrders` (L1023) and `mergeStatusHistoryIntoBlock1` (L2585). |
| **`T-02`** | Gemini-only | `mutations.ts` | In `pathMatchesRenamedTarget` (L1698), compare `pageNameFromRouteHash(path.startsWith('#') ? path : '#' + path)?.toLowerCase() === newLower` instead of `decoded.includes(newLower)`. |
| **`T-03`** | Consensus | `taskHeader.ts`, `projectHeader.ts`, `pageViews.ts` | In `taskHeader.ts:284` & `projectHeader.ts:274` `finally`, add `if (input.isConnected) renderTitleDisplay()`; in `projectHeader.ts:444`, blur any open title edit and pass latest store record; add `private destroyed = false` guard in `PageViewsManager`. |
| **`T-04`** | Consensus | `AGENTS.md`, `README.md`, `REQUIREMENTS.md` | Align `AGENTS.md:80, 112, 136` with unified pill resolution and N-block undo behavior, change `"priority"` → `"status"` in `README.md:153`, and align `REQUIREMENTS.md:74` with `verifyRenameLanded`. |

### 3.3 Defer to Follow-Up Ticket

| ID | Agreement | Topic | 1-Line Rationale |
| :--- | :--- | :--- | :--- |
| **`D-01`** | Consensus | Batching / open-page-only scoping of `reparseStalePropertyLinks` | Architectural trade-off between linked-reference anchor freshness and undo-stack depth on 200+ child project renames; `M-04` already skips redundant Block 1 writes. |
| **`D-02`** | Consensus | `withRoutePreserved` concurrent ref-counted capture & delete→rename IPC handoff | Requires refactoring `routeGuard` state across overlapping async deletes; verify whether back-to-back delete→rename flashes in live OG first. |
| **`D-03`** | Claude-only | Native rename ~180 ms lag window when clicking an already-updated Linked Reference pill | Turning synchronous `openPage` async for all cached entity clicks adds latency/complexity for a sub-200 ms debounce window. |
| **`D-04`** | Gemini-only | 5 s `evictRenamedEntity` tombstone on manual native rename-back & prose-only manual pages in `isBareStubRecord` | Self-heals automatically at the 5 s unconfirmed-write recheck, and `isPageConfirmedEmpty` already protects prose-only pages from deletion. |
| **`D-05`** | Consensus | Mid-rename `Cmd+Z` during `renameCanonicalOverStub` Step 3/4 & hung-IPC timeout on `whenRenameSettled` | Sub-second mid-IPC race and hung-host failure mode; `M-05` already makes post-settle inline-rename undo deterministic. |
| **`D-06`** | Claude-only | Retaining `staleNamesToClean` entries when `deleteEmptyStalePage` finds no page yet | Needs live Logseq OG verification of auto-create timing vs. `replaceState` to avoid re-querying intentional empty pages on every route change. |

### 3.4 Rejected / False Positives & Faulty Fix Proposals

| ID | Source | Claim / Proposed Fix | 1-Line Code / Test Proof |
| :--- | :--- | :--- | :--- |
| **`R-01`** | Claude S1 ("Other checks") | "`replacePageLinkListTarget` and `propertyTextValuesLink` ... special characters are safe" | Both use `/\[\[([^\]]+)\]\]/g` ([properties.ts:368](../src/model/properties.ts#L368), [mutations.ts:259](../src/data/mutations.ts#L259)), breaking on nested `[[Page]]` links in titles allowed by [REQUIREMENTS.md:64](../REQUIREMENTS.md#L64). |
| **`R-02`** | Claude S3 ("No problems") | "`lowerNameByUuid`: stale entries can only build up when a name gets a new uuid" | `applyLocalUpsert` ([store.ts:1089, 1305](../src/data/store.ts#L1089)) overwrites `lowerNameByUuid[u1]` after a skipped `evictRenamedEntity` ([staleNames.test.ts:148-163](../src/__tests__/staleNames.test.ts#L148-L163)), permanently orphaning the old record; `applyLocalRemove` (L1273) also drops `u1` on duplicate-UUID removal. |
| **`R-03`** | Gemini S2-#4 (page-set half) | Delete `page.id` from `pendingEditablePageIds` on `fromHistory: true` ("existing test sends history first and regular second") | False for `TASK_B`: [dbChangeProcessor.test.ts:289-295](../src/__tests__/dbChangeProcessor.test.ts#L289-L295) enqueues regular `ogBlock('b1', 12)` *first* and history `ogBlock('b2', 12)` *second* and asserts `TASK_B` *is* stamped; eviction must be per `blk.uuid` only. |
| **`R-04`** | Claude S2-F4 (unconditional check) | Run `isPageConfirmedEmpty` unconditionally inside `renameCanonicalOverStub` before deleting | `resolveByRenamingCanonical` ([reconcile.ts:234, 267](../src/data/reconcile.ts#L234)) leaves `dupPage`'s non-empty Block 1 properties behind before calling `renameCanonicalOverStub`, so an unconditional emptiness check would abort every "Merge notes & rename" resolution; gate it to `auto-rename-stub` (`requireEmptyStub: true`). |
| **`R-05`** | Claude S3-F4 (proposed one-liner) | Throw in `readDiskNextEntityId` on any status other than `found` when `!store.hasHydratedGraph` | Breaks brand-new graphs lacking `[[Tasks]]` (`status === 'no-page'`) and fails 3 existing DT-3 tests ([mutationsCreate.test.ts:157, 210, 225](../src/__tests__/mutationsCreate.test.ts#L157)); the cold-start empty-DB window is explicitly documented at [mutations.ts:642-644](../src/data/mutations.ts#L642-L644). |
| **`R-06`** | Claude S1-P2#4 (option 1) | "Refuse any missing Task/Project-shaped name outright" in `prepareNodePage` | Violates explicit DT-5 contract tests ([customProperties.test.ts:728-729, 739](../src/__tests__/customProperties.test.ts#L728-L739)) allowing free ticket IDs; use Claude's option 2 / Gemini's fix (`readLiveEntityPageNames` fallback) instead. |
| **`R-07`** | Claude S4 (Assumption #4) | Removing a focused `<input>` without `blur` is always harmless | In `projectHeader.ts:444`, bypassing `endEdit()` drops `endListeners` callbacks registered by `deferRenderWhileTitleEditing` ([titleEditGuard.ts:27-40](../src/ui/titleEditGuard.ts#L27-L40)) and re-renders a stale `project` closure (`T-03`). |

---

## 4. Ordered Implementation Checklist (6 Small Logical Commits)

Run all commands inside `logseq-advanced-task-manager/` on branch `DT-fix-duplication-code-paths`, running `npx vitest run` after each commit and `npm run check` (`typecheck` + `lint` + `test` + `build`) after Commit 6.

### Commit 1 — Harden `isPageConfirmedEmpty`, `[[Tasks]]` pre-settle base state, uuid-less `appendBlockInPage`, and `logseqFake` (`M-01`, `M-02`, `M-18`, `M-23`)
- [ ] **`src/__tests__/helpers/logseqFake.ts`**: Tighten `answerEmptinessQueries` so queries with `:block/refs` or `:block/properties-text-values` return `[]`, add optional `file?: boolean | string` support on fake pages (answering `:block/file` Datalog checks and `[:find ?b :where [?p :block/name ...] [?b :block/page ?p]]`), and require `:block/name` + `clojure.string/starts-with?` in `liveEntityNameRows`.
- [ ] **`src/data/pageEmptiness.ts`**: Check `logseq.Editor.getPage(pageUuid || name)` and return `false` if `hasPageProperties(page?.properties)` is true; when `treeMissing` (`blocks == null`) is true, require Datalog `[:find ?f :where [?p :block/name ...] [?p :block/file ?f]]` to return `[]` and `[:find ?b-str :where [?p :block/name ...] [?b :block/page ?p] [(str ?b) ?b-str]]` to return `[]`.
- [ ] **`src/data/graphState.ts` & `src/data/store.ts`**: Add `opts?: { updateBase?: boolean }` to `GraphStatePersistence.readFromTasksPage` and pass `{ updateBase: false }` in `store.readDiskNextEntityId`; replace `page.uuid` with `pageTreeId(page, 'Tasks')` in `performWrite` (L512) and `performHubViewWrite` (L553).
- [ ] **Tests**: `pageEmptiness.test.ts` (`null` tree with `:block/file` or `page.properties` returns `false`; virtual stub without `:block/file` returns `true`), `graphState.test.ts` / `mutationsCreate.test.ts` (pre-settle `createTask` followed by transient `'empty-page'` hydration preserves custom statuses/saved views on `[[Tasks]]`; uuid-less `[[Tasks]]` with prose Block 1 appends `latm-state` and `latm-hub-view`).

### Commit 2 — Unify store resolvers, UUID index recovery, reassigned-ticket tracking, and store `epoch` guards (`M-03`, `M-16` store half, `M-17`)
- [ ] **`src/data/store.ts`**:
  - Add `const epoch = this.epoch` guards across `performHydrateOnce`, `refreshGraphStateFromTasksPage`, `refreshUserConfigs`, and `refreshPages`/`refreshOnePage`.
  - Move `this.pageMovedListener?.(moved)` in `refreshOnePage` to *after* `this.applyLocalUpsert(record)` (`M-08` store half).
  - Fix `lowerNameByUuid` in `applyLocalRemove` (re-point to surviving same-UUID sibling if present), `applyLocalUpsert` (delete replaced `prev.uuid`), and `evictRenamedEntity` (scan `getEntitiesByTicketId(read.ticketId)` for same-UUID record under old name).
  - Add `reassignedNames = new Set<string>()` + `markTicketReassigned(oldName)` (called in `evictRenamedEntity` when `prior.ticketId !== read.ticketId`; cleared in `resetForGraphChange()` and deleted when a real non-stub entity is upserted/renamed onto `lowerName`), returning `exact` in `getLiveEntity` when `reassignedNames.has(parsed.lowerName)`.
  - Implement `resolveEntityPageName(name, type)` directly via `getLiveEntity(name)`.
- [ ] **Tests**: `graphSwitchWrites.test.ts` / `hydration.test.ts` (mid-flight graph switch never bleeds Graph A's `nextTaskId` or refreshed entity into Graph B), `staleNames.test.ts` (follow-up `refreshPages([newName])` evicts old record after transient `getPage` lag; duplicate-UUID removal keeps surviving `getEntityByUuid`; `resolveEntityPageName` sees through bare stubs), `staleEntityNames.test.ts` (`markTicketReassigned` prevents `getLiveEntity` from resolving to surviving `T-1`).

### Commit 3 — Fix nested wiki-link scanning, Node ticket-ID guard, `renameEntity` / `verifyRenameLanded`, and link repair (`M-04`, `M-11`, `M-12`, `M-13`, `M-14`, `M-15`, `T-01`, `T-02`)
- [ ] **`src/model/properties.ts`, `src/model/customProperties.ts`, `src/data/mutations.ts`**: Switch `replacePageLinkListTarget`, `splitPageLinkValue`, and `propertyTextValuesLink` to balanced `findTopLevelWikiLinks` scanning.
- [ ] **`src/data/mutations.ts` & `src/ui/customPropertyFields.ts`**:
  - Fix `prepareNodePage` (ticket-ID check ahead of `if (existing)` for missing/uuid-less/bare-stub pages not matching `holder`, `readLiveEntityPageNames` fallback when `!holder`, `assertGraph(epoch)` + `pageTreeId(page, name)` after `createPage`).
  - Fix `customPropertyFields.ts` Node `submit` (validate candidates via `splitPageLinkValue`, abort on popover `closed`).
  - Fix `renameEntity` (`getLiveEntity` + `getEntityByUuid(initial.uuid)`), `verifyRenameLanded` (reject missing `renamed.uuid` when `existing.uuid` is set; verify `originalName === newPageName` on `caseOnly`), and `namesRenamedEntity` (ignore bare stubs).
  - Fix `repairBlock1Links` (`{ content, written } | null`) + `repairReferencesAfterRename` (update `block1RecordFields` when `written === false`, per-target `try/catch`, pass `writtenUuids` to `reparseStalePropertyLinks`, wrap `repairReferencesAfterPageMove` in `withRenameLock`).
  - Fix `reparseStalePropertyLinks` (`:block/name` join, live `getBlock` + `checkEditing()` inside loop, verify live `content` links `newLower` and not `oldLower`, `todoSync.suppress('block:' + uuid)`, post-write `suppressEditedTouch`).
  - Apply `T-01` (`liveRecord` UUID check + `updateEntityOrders` / `mergeStatusHistoryIntoBlock1`) and `T-02` (`pathMatchesRenamedTarget` exact route match).
- [ ] **Tests**: `properties.test.ts` & `customProperties.test.ts` (nested `[[Page]]` title links; `prepareNodePage` against existing uuid-less/bare-stub old names and unhydrated live pages; `#Tasks/(T-1)` and post-close abort in `customPropertiesUi.test.ts`), `renameEntity.test.ts` (Logseq-pre-rewritten Block 1 updates `store` custom Node properties; per-target error isolation; stale `[[Old]]` skipped in `reparseStalePropertyLinks`; `block:<uuid>` todoSync suppression; `verifyRenameLanded` case-only no-op & uuid-less target; `renameEntity` with bare stub / conflict).

### Commit 4 — Harden `DbChangeProcessor`, `TicketReconciler`, `deleteEmptyStalePage`, and cross-graph resets (`M-05`, `M-06`, `M-07`, `M-09`, `M-10`, `M-19` data half, `M-20`)
- [ ] **`src/data/dbChangeProcessor.ts`**: Make `pendingChangedBlocks` and `pendingHistoryBlocks` mutually exclusive per `blk.uuid` in `enqueue`.
- [ ] **`src/data/mutations.ts`**: Store `{ at, epoch }` in `recentRenameSources` + `ownPageMoves`, expose `renamedFromAt(pageName)` and `resetForGraphChange()`, add `epoch` parameter + `assertGraph(epoch)` to `deletePageKeepingRoute` and `allocateUniquePageName`, fix `assertGraph` vs `assertGraphAfterWrite` (`1441`, `1467`, `1506`), check `graphEpoch` in `restoreRouteOnce`, and add `hasHydratedGraph` / `!isRenaming` / live-divergence / pre-delete UUID re-check in `deleteEmptyStalePage`.
- [ ] **`src/data/reconcile.ts`**:
  - Fix `canonicalStillExists` (`M-07`), causal `userChangedBlocks` timestamps + `!targetPage?.uuid` (`M-06`), one-shot `inlineRenamedBlocks` + `{ fromHistory }` scoping (`M-05`), `inFlightBlocks` + post-await lock re-checks (`M-10`), `markTicketReassigned` call in `resolveByReassigningNewId` (`M-16`), `epoch` checks across all reconcile/resolve methods + `requireEmptyStub` re-check before `deletePageKeepingRoute`, `resetForGraphChange()`, and post-destroy timer guard in `recheckWhenTicketIdle`.
- [ ] **Tests**: `dbChangeProcessor.test.ts` (edit + fast `<180ms` `Cmd+Z` does not trigger `todoSync`; preserves existing two-block `TASK_B` stamp test), `reconcile.test.ts` (inline rename → `Cmd+Z` renames back once; second `Cmd+Z` does not ping-pong; unrelated journal `Cmd+Z` after Hub rename does not rename; pre-rename `userChangedBlocks` edit does not bounce rename; uuid-less leftover at canonical triggers `external-rename` instead of conflict/delete; native rename in same batch is not reverted; mid-reconcile graph switch aborts before `deletePage`), `staleEntityNames.test.ts` (`deleteEmptyStalePage` aborts if renamed back mid-check).

### Commit 5 — Fix `PageViewsManager`, `InlinePillsManager`, `main.ts` / `staleEntityRedirect.ts` isolation, and header inputs (`M-19` host half, `M-21`, `M-22`, `T-03`)
- [ ] **`src/host/pageViews.ts`**: Relax `resolveMountedEntity` (L943) to match `entityType` + `ticketId` + `pageUuid` regardless of whether `mounted.pageLower` or `lower` moved first; fix `syncRightSidebarPages` (L1316, L1320) to use `entity.originalName` / `entity.lowerName`; add `destroyed` guard (`T-03`).
- [ ] **`src/host/inlinePills.ts` & `src/main.ts`**: Wire `getEntity` to `store.getEntityByPageName` and `getLiveEntity` to `store.getLiveEntity`; resolve exact non-stub → `byUuid` → `getLiveEntity`; check `this.mounted.get(anchorEl)` before `shouldSkipAnchor` in `scan()`; re-resolve via `liveEntity(pillEl, t)` in `onUpdateStatus`, `onRename`, and `scheduleTooltip`.
- [ ] **`src/host/staleEntityRedirect.ts` & `src/main.ts`**: Guard `resolveStaleEntityTarget` and `openPage` (plus `openResolvedPage` `shiftKey` branch) with `store.graphEpoch` and `unloaded`; in `onCurrentGraphChanged`, `onGraphUrlChanged`, and `beforeunload`, call `staleNamesToClean.clear()`, `routeSeq++`, `reconciler.resetForGraphChange()`, and `mutations.resetForGraphChange()`; add `if (seq !== routeSeq) return` in `handleRouteChanged` before L562.
- [ ] **`src/ui/taskHeader.ts` & `src/ui/projectHeader.ts`**: Add `if (input.isConnected) renderTitleDisplay()` after `endEdit()` in `finally`; blur open title edit and re-read latest `project` record in `projectHeader` collapse toggle (`T-03`).
- [ ] **Tests**: `pageViews.test.ts` (Right Sidebar rename stays mounted across both store-first 2nd sync and DOM-first sync without losing `EntityViewUiState`), `inlinePills.test.ts` (property-less notes page in duplicate conflict keeps its own pill/UUID; in-place `data-ref` mutation updates/unmounts via `scan()`; open status/rename popover targets renamed entity), `staleEntityNames.test.ts` (`resolveStaleEntityTarget` aborts on `graphEpoch` bump; reassigned duplicate old name does not redirect to surviving `T-1`), header tests (`{ renamed: false }` restores title display).

### Commit 6 — Sync documentation (`T-04`) and run full verification + QA build
- [ ] Update `AGENTS.md` (L80, L112, L136), `README.md` (L153 `"changing priority"` → `"changing status"`), and `REQUIREMENTS.md` (L74 `verifyRenameLanded` contract).
- [ ] Run `npm run check` (`typecheck`, `lint`, `test`, `build`) and `npm run build:qa` inside `logseq-advanced-task-manager/`.

---

## 5. Targeted Logseq OG Live Smoke Tests & Unverified-Assumption Probes

Build with `npm run build:qa` (unminified bundle + Tasks Hub branch/commit badge), load unpacked `logseq-advanced-task-manager/` in **Logseq OG** (Developer Mode on), and run the checks below on `logseq-testgrounds` (plus check #2c on `logseq-5000-tasks`).

### A. Probing the 3 Live DataScript Query Shapes & Unverified OG Assumptions (DevTools Console)

Open Logseq's Developer Tools (**View → Toggle Developer Tools**) and run these probes against the plugin/host `logseq.DB.datascriptQuery`:

1. **Probe 1 — Virtual stub vs. file-backed page (`isPageConfirmedEmpty` queries: `:block/uuid`, `(str ?p)`, `:block/file`, `:block/content`):**
   - Create a link `[[Tasks/(T-999) Virtual Stub]]` in a journal block *without* opening that page, and also create a real empty `.md` file `pages/Tasks___(T-998) Empty File.md` on disk (`Cmd+R` to index).
   - Run in console:
     ```js
     for (const n of ['tasks/(t-999) virtual stub', 'tasks/(t-998) empty file']) {
       console.log(n, {
         tree: await logseq.Editor.getPageBlocksTree(n),
         uuid: await logseq.DB.datascriptQuery(`[:find ?u :where [?p :block/name ${JSON.stringify(n)}] [?p :block/uuid ?uuid] [(str ?uuid) ?u]]`),
         id:   await logseq.DB.datascriptQuery(`[:find ?i :where [?p :block/name ${JSON.stringify(n)}] [(str ?p) ?i]]`),
         file: await logseq.DB.datascriptQuery(`[:find ?f :where [?p :block/name ${JSON.stringify(n)}] [?p :block/file ?f]]`),
         blks: await logseq.DB.datascriptQuery(`[:find ?b :where [?p :block/name ${JSON.stringify(n)}] [?b :block/page ?p]]`),
       })
     }
     ```
   - **Verify:** Virtual stub returns `tree: null` (or `[]`), `file: []`, `blks: []`, and `id: [["<number>"]]`; file-backed page has non-empty `file` (`[[<fileEntityId>]]`), confirming `M-01`'s `:block/file` guard distinguishes virtual stubs from unparsed `.md` files. Also test `await logseq.Editor.deletePage('tasks/(t-999) virtual stub')` when created from a page-properties link (uuid-less) to confirm `deletePage` deletes uuid-less stubs cleanly.

2. **Probe 2 — Live prefix allocation query (`readLiveEntityPageNames`: `clojure.string/starts-with?` on `:block/name`):**
   - Run on `logseq-5000-tasks` (and right after `Cmd+R` reload):
     ```js
     const t0 = performance.now()
     const rows = await logseq.DB.datascriptQuery(`
       [:find ?name
        :where
        [?p :block/name ?name]
        [(clojure.string/starts-with? ?name "tasks/(t-")]]
     `)
     console.log({ count: rows?.length, ms: Math.round(performance.now() - t0), sample: rows?.slice(0, 3) })
     ```
   - **Verify:** Built-in `clojure.string/starts-with?` resolves without error on your target OG version(s), returns `[["tasks/(t-...)"]]` including uuid-less pages, completes quickly (<50 ms on 5k tasks), and observe what `datascriptQuery` returns immediately after `Cmd+R` while indexing.

3. **Probe 3 — Stale property anchor query & `{ 'force?': true }` re-parse (`reparseStalePropertyLinks`: `:block/properties-text-values` `(str ?tv)`):**
   - Give `Tasks/(T-2) ...` a custom Node `owner:: [[Projects/(P-1) Alpha]]` (and `related:: [[Ann]], [[Projects/(P-1) Alpha]]`), plus add `related:: [[Projects/(P-1) Alpha]]` in a regular `Meeting Notes` page's Block 1 properties.
   - Rename `P-1` from `Alpha` to `Beta` via `logseq.Editor.renamePage('Projects/(P-1) Alpha', 'Projects/(P-1) Beta')` directly in console *before* repair, and inspect:
     ```js
     await logseq.DB.datascriptQuery(`
       [:find ?uuid ?content ?tv-str ?page-name
        :where
        [?p :block/name "projects/(p-1) beta"]
        [?b :block/refs ?p]
        [?b :block/properties-text-values ?tv]
        [(str ?tv) ?tv-str]
        [?b :block/uuid ?uuid]
        [?b :block/content ?content]
        [?b :block/page ?pg]
        [?pg :block/name ?page-name]]
     `)
     ```
   - **Verify:** `(str ?tv)` prints EDN map strings (`{:owner "[[Projects/(P-1) Alpha]]", ...}`), check whether `Meeting Notes` had its `:block/content` rewritten by OG's `renamePage` or kept `Alpha` (`M-04`), and verify that `updateBlock(uuid, content, { 'force?': true })` refreshes `:block/properties-text-values` and Linked References anchors to `Beta`.

### B. End-to-End Functional Smoke Tests (Verifying Fixes `M-01`–`M-22`)

1. **Right Sidebar & Main View Rename Continuity (`M-21`, `M-12`, `M-15`):**
   - Open `Projects/(P-1) Core` in **both** the Main View and the **Right Sidebar** (collapse/filter its task list in the Right Sidebar so `EntityViewUiState` is non-default), and link `owner:: [[Projects/(P-1) Core]]` on `T-1`.
   - Rename `P-1` from the Right Sidebar header to `Core [[V2]]` → neither view unmounts or flashes raw Markdown, the Right Sidebar keeps its collapsed/filter state, `T-1`'s `owner` pill immediately shows `Core [[V2]]`, and `Cmd+R` creates no `Projects/(P-1) Core` page.
2. **DT-5 Stale Property Bounce & Unrelated `Cmd+Z` Safety (`M-04`, `M-05`, `M-06`, `T-03`):**
   - On a `Meeting Notes` page with Block 1 `related:: [[Tasks/(T-1) Alpha]]\nstatus:: draft`, edit `status:: draft` → `status:: review`. Within 15 seconds, rename `T-1` to `Beta` from the Task Header → `T-1` stays `Beta` (never bounces back to `Alpha`).
   - In a journal block containing `Review [[Tasks/(T-1) Beta]] - foo`, edit `- foo` → `- bar`, rename `T-1` to `Gamma` in the Tasks Hub, then focus the journal block and press `Cmd+Z` → `- bar` reverts to `- foo` (and check whether `txMeta['undo?']` fires), while **`T-1` remains `Gamma`** (no unintended graph-wide rename).
   - Now edit `[[Tasks/(T-1) Gamma]]` inline in the journal block to `[[Tasks/(T-1) Delta]]` and leave the block → `T-1` renames to `Delta`. Focus the block, press `Cmd+Z` until it reads `Gamma`, and leave the block → `T-1` renames back to `Gamma`; press `Cmd+Z` again → **no `Gamma ↔ Delta` ping-pong**.
3. **Node Picker Duplicate-Ticket Guard (`M-11`):**
   - Rename `Tasks/(T-1) Gamma` → `Tasks/(T-1) Live`. Open both an unfiltered and a tag-filtered Node custom property picker and try submitting `Tasks/(T-1) Gamma`, `#Tasks/(T-1) Gamma`, and `[[Tasks/(T-1) Gamma]], [[Ada]]` → every attempt is rejected with `T-1 already exists as [[Tasks/(T-1) Live]]...` and nothing is written or created.
4. **Native Logseq Rename & Uuid-less Leftover (`M-07`, `M-08`):**
   - Using Logseq's native page-title rename (temporarily toggle "Show raw properties" / native title or `logseq.Editor.renamePage`), rename a Project that has child tasks → zero duplicate-ticket conflict modal, child tasks keep listing under the renamed project with updated `project::` links, and the rename is never reverted by the same batch.
5. **Duplicate Ticket ID Reassignment & Conflict Pill Isolation (`M-16`, `M-22`):**
   - Create a duplicate `Tasks/(T-1) Dup` alongside `Tasks/(T-1) Live` (with Block 2 notes and no Block 1 properties on `Dup`). Verify an inline pill `[[Tasks/(T-1) Dup]]` displays/opens `Dup` (never hijacked to `Live`).
   - Resolve the conflict via **Reassign new ID** (`Dup` → `T-N Dup`). Press `Cmd+[` (Back) to the `Tasks/(T-1) Dup` history entry → verify you do **not** silently redirect onto `Tasks/(T-1) Live`, and no pill for `Dup` mutates `Live`.
6. **Pre-Settle Creation & Cross-Graph Switch Isolation (`M-02`, `M-03`, `M-19`, `M-20`):**
   - Configure a custom status and saved view in Graph A (`nextTaskId` > 20), press `Cmd+R`, and immediately create a new task as soon as the UI opens → verify `[[Tasks]]` `latm-state` retains all custom statuses and saved views alongside the incremented `nextTaskId`.
   - In Graph A, Shift+Click a stale `Tasks/(T-1) Old` link (or trigger a stale redirect), then immediately switch to Graph B (which has an empty `Tasks/(T-1) Old` page and `nextTaskId: 2`) and navigate between pages → Graph B's `Tasks/(T-1) Old` is **not** deleted, no Graph A page is created in Graph B, and Graph B's `[[Tasks]]` `nextTaskId` remains `2`.
