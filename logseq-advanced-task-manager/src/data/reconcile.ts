import type { BlockEntity, BlockUUIDTuple } from '@logseq/libs/dist/LSPlugin'
import {
  extractEntityLinksFromText,
  formatRenameNotification,
  replaceWikiLinkTarget,
  sanitizeTitleForPageName,
} from '../model/naming'
import { isPropertiesBlock } from '../model/properties'
import { parseBlock1Meta } from '../model/latmBlock1'
import { classifyEditedLinkCollision } from '../model/reconcile'
import type { EntityRecord, EntityType, ParsedEntityName } from '../model/types'
import { reportFailure } from '../reportFailure'
import { moveBlocksToPageEnd } from './blockMove'
import { isBlockActivelyEditing } from './editingState'
import { GraphChangedError, isGraphChangedError } from './graphChanged'
import type { EntityMutations } from './mutations'
import { isPageConfirmedEmpty } from './pageEmptiness'
import type { TaskManagerStore } from './store'
import { normalizeUuid } from './uuid'

export interface LiveTicketConflict {
  ticketId: string
  canonical: EntityRecord
  duplicate: ParsedEntityName
  reason: 'same-block-both' | 'non-empty-duplicate' | 'empty-title'
  triggeringBlockUuid?: string
}

export interface TicketReconcilerCallbacks {
  showToast: (msg: string, status?: 'success' | 'info' | 'warning' | 'error') => void
  onConflictDetected?: (conflict: LiveTicketConflict) => void
  onRenameCompleted?: (oldLowerName: string, newPageName: string) => void
}

/**
 * True when a block and all of its descendants have blank content. An unexpanded
 * `['uuid', ...]` child is unknown, so it counts as content (the block is kept and moved).
 */
function isBlankSubtree(block: BlockEntity | BlockUUIDTuple): boolean {
  if (Array.isArray(block)) return false
  if (typeof block.content === 'string' && block.content.trim()) return false
  return (block.children ?? []).every(isBlankSubtree)
}

export class TicketReconciler {
  private store: TaskManagerStore
  private mutations: EntityMutations
  private callbacks: TicketReconcilerCallbacks

  private suppressedBlocks = new Map<string, number>()
  private reconcilingTickets = new Set<string>()
  /** Ticket IDs (upper-case) muted by `withTicketSuppressed`, with their nesting count. */
  private suppressedTickets = new Map<string, number>()
  private deferredBlockUuids = new Set<string>()
  private deferredTimer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false

  constructor(
    store: TaskManagerStore,
    mutations: EntityMutations,
    callbacks: TicketReconcilerCallbacks
  ) {
    this.store = store
    this.mutations = mutations
    this.callbacks = callbacks
  }

  public suppressBlock(uuid: string, ttlMs = 3000): void {
    if (!uuid) return
    this.suppressedBlocks.set(uuid.toLowerCase(), Date.now() + ttlMs)
  }

  public isBlockSuppressed(uuid: string): boolean {
    const key = uuid.toLowerCase()
    const expiresAt = this.suppressedBlocks.get(key)
    if (!expiresAt) return false
    if (Date.now() > expiresAt) {
      this.suppressedBlocks.delete(key)
      return false
    }
    return true
  }

  /**
   * Runs `fn` while links to `ticketId` are ignored by live reconciliation. `renameEntity` wraps
   * itself in this (via `EntityMutations.setTicketSuppressor`): between `renamePage` and the store
   * catching up, blocks already link the new name while the store still holds the old one, which
   * would otherwise read as an external rename or a duplicate-ticket conflict. Nestable; unlike
   * `reconcilingTickets` it never short-circuits the `resolveBy*` actions.
   */
  public async withTicketSuppressed<T>(ticketId: string, fn: () => Promise<T>): Promise<T> {
    const key = ticketId.trim().toUpperCase()
    this.suppressedTickets.set(key, (this.suppressedTickets.get(key) ?? 0) + 1)
    try {
      return await fn()
    } finally {
      const count = (this.suppressedTickets.get(key) ?? 1) - 1
      if (count > 0) this.suppressedTickets.set(key, count)
      else this.suppressedTickets.delete(key)
    }
  }

  public isTicketSuppressed(ticketId: string): boolean {
    return this.suppressedTickets.has(ticketId.trim().toUpperCase())
  }

  public async handleChangedBlocks(
    blocks: BlockEntity[],
    hostDoc: Document | null
  ): Promise<void> {
    if (this.destroyed || !Array.isArray(blocks) || blocks.length === 0) return

    const candidateUuids = new Set<string>()
    for (const blk of blocks) {
      if (!blk?.uuid || typeof blk.content !== 'string') continue
      if (this.isBlockSuppressed(blk.uuid)) continue
      const links = extractEntityLinksFromText(blk.content)
      if (links.length > 0) {
        candidateUuids.add(blk.uuid)
      }
    }

    for (const uuid of candidateUuids) {
      await this.processBlockUuid(uuid, hostDoc)
    }

    if (this.deferredBlockUuids.size > 0) {
      await this.flushDeferred(hostDoc)
    }
  }

  public scheduleFlushDeferred(hostDoc: Document | null, delayMs = 240): void {
    if (this.destroyed || this.deferredBlockUuids.size === 0) return
    if (this.deferredTimer) clearTimeout(this.deferredTimer)
    this.deferredTimer = setTimeout(() => {
      this.deferredTimer = null
      reportFailure(this.callbacks, this.flushDeferred(hostDoc), 'Ticket link check failed')
    }, delayMs)
  }

  public async flushDeferred(hostDoc: Document | null): Promise<void> {
    if (this.destroyed || this.deferredBlockUuids.size === 0) return
    const uuids = Array.from(this.deferredBlockUuids)
    for (const uuid of uuids) {
      if (await isBlockActivelyEditing(uuid, hostDoc)) {
        continue
      }
      this.deferredBlockUuids.delete(uuid)
      await this.reconcileCommittedBlock(uuid)
    }
    // If any blocks are still being edited, schedule a gentle follow-up check
    // in case Logseq exits edit mode without firing a bubbling focusout event.
    if (!this.destroyed && this.deferredBlockUuids.size > 0 && !this.deferredTimer) {
      this.deferredTimer = setTimeout(() => {
        this.deferredTimer = null
        reportFailure(this.callbacks, this.flushDeferred(hostDoc), 'Ticket link check failed')
      }, 650)
    }
  }

  public destroy(): void {
    this.destroyed = true
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer)
      this.deferredTimer = null
    }
    this.deferredBlockUuids.clear()
    this.suppressedBlocks.clear()
    this.reconcilingTickets.clear()
    this.suppressedTickets.clear()
  }

  public async resolveByRenamingCanonical(
    canonical: EntityRecord,
    duplicatePageName: string,
    nextRawTitle: string,
    triggeringBlockUuid?: string
  ): Promise<void> {
    const ticketId = canonical.ticketId
    if (this.reconcilingTickets.has(ticketId)) return
    this.reconcilingTickets.add(ticketId)
    const epoch = this.store.graphEpoch
    const assertGraph = () => {
      if (this.store.graphEpoch !== epoch) throw new GraphChangedError()
    }
    try {
      const dupPage = await logseq.Editor.getPage(duplicatePageName)
      assertGraph()
      const actualDupName = dupPage?.originalName || dupPage?.name || duplicatePageName

      // If duplicate has non-empty content blocks (other than pure properties), preserve them on canonical
      if (dupPage) {
        // The duplicate is deleted after this move, so an unreadable (`null`) or unconfirmed
        // empty tree must abort before anything is written instead of merging nothing.
        const dupBlocks = await logseq.Editor.getPageBlocksTree(dupPage.uuid)
        if (
          !Array.isArray(dupBlocks) ||
          (dupBlocks.length === 0 &&
            !(await isPageConfirmedEmpty(dupPage.uuid, dupPage.name || actualDupName)))
        ) {
          throw new Error(
            `Could not read the notes on "${actualDupName}"; nothing was renamed or deleted. ` +
              'Try again in a moment.'
          )
        }
        // Block 1 properties stay behind (canonical keeps its own), and so do top-level blocks
        // whose whole subtree is blank (Logseq's placeholder bullets), so no stray empty
        // bullets land on canonical. Everything else moves with its subtree and UUIDs intact.
        // The duplicate's status history (in its Block 1 `latm` comment) is merged into
        // canonical's Block 1 history below; its rank stays behind (canonical keeps its own).
        const contentBlockUuids = dupBlocks
          .filter((b, idx) => !(idx === 0 && isPropertiesBlock(b.content)))
          .filter((b) => !isBlankSubtree(b))
          .map((b) => b.uuid)
        const dupHistory = isPropertiesBlock(dupBlocks[0]?.content)
          ? parseBlock1Meta(dupBlocks[0]?.content).history
          : []
        if (contentBlockUuids.length > 0 || dupHistory.length > 0) {
          const canonPage = await logseq.Editor.getPage(canonical.originalName)
          assertGraph()
          if (contentBlockUuids.length > 0) {
            const targetId = canonPage?.uuid ?? canonical.originalName
            try {
              await moveBlocksToPageEnd(targetId, contentBlockUuids, { assertCurrent: assertGraph })
            } catch (err) {
              if (isGraphChangedError(err)) throw err
              throw new Error(
                `Could not move the notes from "${actualDupName}" to "${canonical.originalName}" ` +
                  `(${err instanceof Error ? err.message : String(err)}); nothing was renamed or ` +
                  'deleted.'
              )
            }
          }
          // Into canonical's Block 1 `latm` comment, addressed by uuid only.
          if (dupHistory.length > 0 && canonPage?.uuid) {
            assertGraph()
            await this.mutations.mergeStatusHistoryIntoBlock1(canonical, dupHistory)
            assertGraph()
          }
        }
      }

      // Only reached once every note is confirmed on canonical: this deletes the duplicate.
      assertGraph()
      await this.renameCanonicalOverStub(canonical, actualDupName, nextRawTitle, triggeringBlockUuid)
    } finally {
      this.reconcilingTickets.delete(ticketId)
    }
  }

  public async resolveByReassigningNewId(
    duplicatePageName: string,
    entityType: EntityType,
    rawTitle: string
  ): Promise<{ newPageName: string; ticketId: string }> {
    // Allocating the new ID and renaming the page onto it share the creation lock with
    // `createTask`/`createProject`, so a concurrent create can't claim the same ID.
    const epoch = this.store.graphEpoch
    const alloc = await this.mutations.withCreationLock(async () => {
      if (this.store.graphEpoch !== epoch) throw new GraphChangedError()
      const alloc = await this.mutations.allocateUniquePageName(
        entityType,
        rawTitle || 'Untitled'
      )
      const dupPage = await logseq.Editor.getPage(duplicatePageName)
      const actualDupName = dupPage?.originalName || dupPage?.name || duplicatePageName

      await this.mutations.renamePagePreservingRoute(actualDupName, alloc.pageName)
      await this.mutations.repairReferencesAfterRename(entityType, actualDupName, alloc.pageName)
      this.store.removeLocalEntity(actualDupName, false)
      await this.store.refreshPages([alloc.pageName])
      // The rename landed; only advance the counter if it still belongs to this graph.
      if (this.store.graphEpoch === epoch) {
        this.mutations.advanceNextEntityIdCounter(entityType, alloc.numericId)
      }
      return alloc
    })

    this.callbacks.showToast(
      `Reassigned duplicate to ${alloc.ticketId} "${alloc.sanitizedTitle}"`,
      'success'
    )
    return { newPageName: alloc.pageName, ticketId: alloc.ticketId }
  }

  public async resolveByKeepingCanonical(
    canonical: EntityRecord,
    duplicatePageName: string,
    triggeringBlockUuid?: string
  ): Promise<void> {
    const ticketId = canonical.ticketId
    if (this.reconcilingTickets.has(ticketId)) return
    this.reconcilingTickets.add(ticketId)
    try {
      const dupPage = await logseq.Editor.getPage(duplicatePageName)
      const actualDupName = dupPage?.originalName || dupPage?.name || duplicatePageName

      await this.rewriteAllReferences(actualDupName, canonical.originalName, triggeringBlockUuid)

      // Only delete the duplicate when it is confirmed empty; an unreadable or stale tree keeps it.
      if (dupPage && (await isPageConfirmedEmpty(dupPage.uuid, dupPage.name || actualDupName))) {
        await logseq.Editor.deletePage(actualDupName)
        this.store.removeLocalEntity(actualDupName)
        this.callbacks.showToast(
          `Restored links to ${canonical.ticketId} "${canonical.title}"`,
          'info'
        )
        return
      }

      await this.store.refreshPages([actualDupName, canonical.originalName])
      this.callbacks.showToast(
        `Updated links to ${canonical.ticketId} "${canonical.title}" (kept non-empty duplicate page)`,
        'info'
      )
    } finally {
      this.reconcilingTickets.delete(ticketId)
    }
  }

  private async processBlockUuid(uuid: string, hostDoc: Document | null): Promise<void> {
    if (this.isBlockSuppressed(uuid)) return
    if (await isBlockActivelyEditing(uuid, hostDoc)) {
      this.deferredBlockUuids.add(uuid)
      this.scheduleFlushDeferred(hostDoc, 450)
      return
    }
    await this.reconcileCommittedBlock(uuid)
  }

  private async reconcileCommittedBlock(blockUuid: string): Promise<void> {
    if (this.destroyed || this.isBlockSuppressed(blockUuid)) return

    const latestBlock = await logseq.Editor.getBlock(blockUuid)
    if (!latestBlock || typeof latestBlock.content !== 'string') return

    const allLinksInBlock = extractEntityLinksFromText(latestBlock.content)
    if (allLinksInBlock.length === 0) return

    for (const link of allLinksInBlock) {
      if (this.reconcilingTickets.has(link.ticketId) || this.isTicketSuppressed(link.ticketId)) {
        continue
      }

      const existingForTicket = this.store.getEntitiesByTicketId(link.ticketId)
      if (existingForTicket.length === 0) {
        await this.store.refreshPages([link.originalName])
        continue
      }

      if (
        existingForTicket.length === 1 &&
        existingForTicket[0].lowerName === link.lowerName
      ) {
        continue
      }

      const otherCandidates = existingForTicket.filter((e) => e.lowerName !== link.lowerName)
      if (otherCandidates.length === 0) continue

      const canonical =
        otherCandidates.find((c) => c.hasPropertiesBlock) ?? otherCandidates[0]

      const [canonicalPage, targetPage] = await Promise.all([
        logseq.Editor.getPage(canonical.originalName),
        logseq.Editor.getPage(link.originalName),
      ])

      // A missing target page has nothing to lose. An existing one counts as empty only when
      // confirmed; otherwise it is classified as non-empty and surfaces as a conflict instead of
      // an auto-rename that would delete it.
      const targetPageIsEmpty = targetPage
        ? await isPageConfirmedEmpty(
            targetPage.uuid,
            targetPage.name || targetPage.originalName || link.lowerName
          )
        : true

      const decision = classifyEditedLinkCollision({
        parsedLink: link,
        allLinksInBlock,
        existingForTicket,
        canonicalStillExists: Boolean(canonicalPage),
        targetPageIsEmpty,
      })

      if (decision.action === 'none') continue

      if (decision.action === 'external-rename') {
        this.reconcilingTickets.add(link.ticketId)
        try {
          await this.mutations.repairReferencesAfterRename(
            decision.from.entityType,
            decision.from.originalName,
            decision.to.originalName
          )
          this.store.renameLocalEntity(decision.from.originalName, decision.to.originalName)
          await this.store.refreshPages([decision.to.originalName])
          this.callbacks.onRenameCompleted?.(decision.from.lowerName, decision.to.originalName)
        } finally {
          this.reconcilingTickets.delete(link.ticketId)
        }
        continue
      }

      if (decision.action === 'auto-rename-stub') {
        this.reconcilingTickets.add(link.ticketId)
        try {
          const actualStubName = targetPage?.originalName || targetPage?.name || decision.to.originalName
          await this.renameCanonicalOverStub(
            decision.from,
            actualStubName,
            decision.to.title,
            blockUuid
          )
        } catch (err) {
          console.error('[logseq-advanced-task-manager] auto-reconcile failed:', err)
          this.callbacks.showToast(
            err instanceof Error ? err.message : `Failed to rename ${link.ticketId}`,
            'error'
          )
        } finally {
          this.reconcilingTickets.delete(link.ticketId)
        }
        continue
      }

      if (decision.action === 'conflict') {
        await this.store.refreshPages([link.originalName])
        this.callbacks.onConflictDetected?.({
          ticketId: decision.canonical.ticketId,
          canonical: decision.canonical,
          duplicate: decision.duplicate,
          reason: decision.reason,
          triggeringBlockUuid: blockUuid,
        })
      }
    }
  }

  private async renameCanonicalOverStub(
    canonical: EntityRecord,
    stubPageName: string,
    nextRawTitle: string,
    triggeringBlockUuid?: string
  ): Promise<void> {
    // Step 1: Temporarily point all blocks referencing the stub back to canonical
    // so Logseq has zero dangling references to the stub page before deletion.
    const touchedUuids = await this.rewriteAllReferences(
      stubPageName,
      canonical.originalName,
      triggeringBlockUuid
    )

    // Step 2: Delete the empty stub page so Logseq's renamePage cannot collide with it.
    if (stubPageName.trim().toLowerCase() !== canonical.lowerName) {
      const stubPage = await logseq.Editor.getPage(stubPageName)
      if (stubPage) {
        await logseq.Editor.deletePage(stubPage.originalName || stubPage.name || stubPageName)
      }
      this.store.removeLocalEntity(stubPageName, false)
    }

    // Step 3: Rename canonical cleanly across the entire graph.
    const { sanitized } = sanitizeTitleForPageName(nextRawTitle)
    const res = await this.mutations.renameEntity(canonical.originalName, nextRawTitle)

    // Step 4: Safety verification — ensure every touched block reflects the new page name.
    for (const uuid of touchedUuids) {
      this.suppressBlock(uuid, 3000)
      const blk = await logseq.Editor.getBlock(uuid)
      if (!blk || typeof blk.content !== 'string') continue
      let nextContent = blk.content
      let changed = false
      for (const oldName of [canonical.originalName, stubPageName]) {
        if (!oldName || oldName.toLowerCase() === res.newPageName.toLowerCase()) continue
        const r = replaceWikiLinkTarget(nextContent, oldName, res.newPageName)
        if (r.changed) {
          nextContent = r.content
          changed = true
        }
      }
      if (changed) {
        await logseq.Editor.updateBlock(uuid, nextContent)
      }
    }

    if (res.renamed) {
      this.callbacks.showToast(
        formatRenameNotification(canonical.ticketId, canonical.title, sanitized),
        'success'
      )
      this.callbacks.onRenameCompleted?.(canonical.lowerName, res.newPageName)
    }
  }

  private async rewriteAllReferences(
    fromPageName: string,
    toPageName: string,
    extraBlockUuid?: string
  ): Promise<string[]> {
    const targetLower = fromPageName.trim().toLowerCase()
    const candidateBlocks = new Map<string, string>()

    try {
      // Embed the page name as an EDN string literal (JSON escapes are valid EDN): Logseq OG
      // runs string `:in` inputs through `cljs.reader/read-string`, so `tasks/(t-1) ...` is
      // read as a symbol and the query throws "Invalid symbol: tasks/.".
      const rows = (await logseq.DB.datascriptQuery(
        `
        [:find ?uuid ?content
         :where
         [?p :block/name ${JSON.stringify(targetLower)}]
         [?b :block/refs ?p]
         [?b :block/uuid ?uuid]
         [?b :block/content ?content]]
      `
      )) as Array<[unknown, string]> | null

      for (const row of rows ?? []) {
        const uuid = normalizeUuid(row[0])
        const content = row[1]
        if (uuid && typeof content === 'string') {
          candidateBlocks.set(uuid, content)
        }
      }
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] reference query fallback:', err)
    }

    if (extraBlockUuid && !candidateBlocks.has(extraBlockUuid)) {
      const blk = await logseq.Editor.getBlock(extraBlockUuid)
      if (blk?.uuid && typeof blk.content === 'string') {
        candidateBlocks.set(blk.uuid, blk.content)
      }
    }

    const touchedUuids: string[] = []
    for (const [uuid, content] of candidateBlocks.entries()) {
      const replaced = replaceWikiLinkTarget(content, fromPageName, toPageName)
      if (!replaced.changed) continue
      this.suppressBlock(uuid, 3000)
      await logseq.Editor.updateBlock(uuid, replaced.content)
      touchedUuids.push(uuid)
    }

    return touchedUuids
  }
}
