import type { BlockEntity, BlockUUIDTuple } from '@logseq/libs/dist/LSPlugin'
import {
  extractEntityLinksFromText,
  formatRenameNotification,
  logseqLinkTargets,
  parseEntityPageName,
  replaceWikiLinkTarget,
  sanitizeTitleForPageName,
} from '../model/naming'
import { findCommentsContainers, isCommentsContainerContent } from '../model/comments'
import { isPropertiesBlock } from '../model/properties'
import { parseBlock1Meta } from '../model/latmBlock1'
import { classifyEditedLinkCollision } from '../model/reconcile'
import type { EntityRecord, EntityType, ParsedEntityName } from '../model/types'
import { reportFailure } from '../reportFailure'
import { moveBlocksToPageEnd } from './blockMove'
import { isBlockActivelyEditing } from './editingState'
import { GraphChangedError, isGraphChangedError } from './graphChanged'
import { linkTargetClause } from './linkQuery'
import type { EntityMutations } from './mutations'
import { findReindexedPage, isPageConfirmedEmpty } from './pageEmptiness'
import type { TaskManagerStore } from './store'
import { normalizeUuid, pageTreeId, sameUuid } from './uuid'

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

/** Whether `block` is a comments container with at least one comment that is not blank. */
function holdsComments(block: BlockEntity): boolean {
  return (
    isCommentsContainerContent(block.content) &&
    (block.children ?? []).some((child) => !isBlankSubtree(child))
  )
}

/** Delay after a ticket's renames settle before a skipped block is re-checked (DB events land). */
const TICKET_IDLE_RECHECK_MS = 300
/** Polls while the ticket is still busy (reconciling has no promise): about 15 s in all. */
const TICKET_IDLE_MAX_CHECKS = 50
/** How long a block stays "changed by the user" (`userChangedBlocks`); covers the ticket-idle re-checks. */
const USER_CHANGED_BLOCK_TTL_MS = 60_000

interface ReconcileBlockOpts {
  /** A re-check of a block skipped while its ticket was busy. */
  recheck?: boolean
  /** The block was changed by a Logseq undo/redo (M-05). */
  fromHistory?: boolean
}

export class TicketReconciler {
  private store: TaskManagerStore
  private mutations: EntityMutations
  private callbacks: TicketReconcilerCallbacks

  private suppressedBlocks = new Map<string, number>()
  private reconcilingTickets = new Set<string>()
  private deferredBlockUuids = new Set<string>()
  private deferredTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * Blocks with a link skipped because its ticket was being renamed or reconciled (lower-cased
   * uuids), re-checked once that settles (`recheckWhenTicketIdle`), and their pending timers.
   */
  private blocksWaitingOnTicket = new Set<string>()
  private ticketIdleTimers = new Set<ReturnType<typeof setTimeout>>()
  /**
   * Blocks the user changed themselves (lower-cased uuid -> when, and until when it counts, ms):
   * typed into (seen while being edited) or changed by an undo/redo. A link in one of these,
   * changed after the rename, to a missing or uuid-less page at a recently renamed-away name is
   * the user's rename (back), not Logseq's leftover (DT-5, M-06).
   */
  private userChangedBlocks = new Map<string, { at: number; until: number }>()
  /**
   * Blocks whose inline link edit renamed an entity (lower-cased uuid -> ticket ID and the
   * entity's name before that rename). An undo/redo of such a block back to a link to that old
   * name renames the entity back ONCE: the entry is consumed, and the rename back, triggered by
   * history, records none, so repeated `Cmd+Z` cannot ping-pong. No other undo/redo block ever
   * renames, creates a conflict or rewrites links (M-05).
   */
  private inlineRenamedBlocks = new Map<string, { ticketId: string; fromLower: string }>()
  /** Blocks (lower-cased uuid) `reconcileCommittedBlock` is working on (M-10). */
  private inFlightBlocks = new Set<string>()
  /** Blocks that changed again while in flight: re-reconciled once the current pass ends. */
  private rerunBlocks = new Map<string, ReconcileBlockOpts>()
  /** Deferred blocks (lower-cased uuid) that came from an undo/redo. */
  private deferredHistoryUuids = new Set<string>()
  /** Host document of the latest batch, for the editing check of a re-checked block. */
  private hostDoc: Document | null = null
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
   * `historyUuids`: blocks changed by an undo/redo. Never the plugin's own echo, so their
   * post-write suppression is lifted: a quick `Cmd+Z` of an inline rename still renames back.
   */
  public async handleChangedBlocks(
    blocks: BlockEntity[],
    hostDoc: Document | null,
    opts: { historyUuids?: string[] } = {}
  ): Promise<void> {
    if (this.destroyed || !Array.isArray(blocks) || blocks.length === 0) return
    this.hostDoc = hostDoc
    const historyKeys = new Set<string>()
    for (const uuid of opts.historyUuids ?? []) {
      historyKeys.add(uuid.toLowerCase())
      this.suppressedBlocks.delete(uuid.toLowerCase())
      this.markUserChanged(uuid)
    }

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
      await this.processBlockUuid(uuid, hostDoc, historyKeys.has(uuid.toLowerCase()))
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
      // An overlapping flush (focus-out, timer, next batch) may have taken it meanwhile (M-10).
      if (!this.deferredBlockUuids.delete(uuid)) continue
      const fromHistory = this.deferredHistoryUuids.delete(uuid.toLowerCase())
      await this.reconcileCommittedBlock(uuid, { fromHistory })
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
    this.resetForGraphChange()
  }

  /**
   * Drops every per-graph state (deferred and waiting blocks, timers, suppressions, user-change
   * and inline-rename records): block uuids and ticket IDs of the previous graph mean nothing in
   * the next one. Passes already running stop at their next graph check.
   */
  public resetForGraphChange(): void {
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer)
      this.deferredTimer = null
    }
    this.deferredBlockUuids.clear()
    this.deferredHistoryUuids.clear()
    this.suppressedBlocks.clear()
    this.reconcilingTickets.clear()
    for (const timer of this.ticketIdleTimers) clearTimeout(timer)
    this.ticketIdleTimers.clear()
    this.blocksWaitingOnTicket.clear()
    this.userChangedBlocks.clear()
    this.inlineRenamedBlocks.clear()
    this.rerunBlocks.clear()
  }

  private markUserChanged(uuid: string): void {
    const now = Date.now()
    for (const [key, entry] of this.userChangedBlocks) {
      if (entry.until <= now) this.userChangedBlocks.delete(key)
    }
    this.userChangedBlocks.set(uuid.toLowerCase(), { at: now, until: now + USER_CHANGED_BLOCK_TTL_MS })
  }

  /** When the user last changed `uuid` (see `userChangedBlocks`), or `null`. */
  private userChangedAt(uuid: string): number | null {
    const entry = this.userChangedBlocks.get(uuid.toLowerCase())
    return entry !== undefined && entry.until > Date.now() ? entry.at : null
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
        const dupBlocks = await logseq.Editor.getPageBlocksTree(pageTreeId(dupPage, actualDupName))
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
        // Its comments join canonical's own `## Comments` block instead of adding a second one.
        const contentBlockUuids = dupBlocks
          .filter((b, idx) => !(idx === 0 && isPropertiesBlock(b.content)))
          .filter((b) => !isBlankSubtree(b) && !isCommentsContainerContent(b.content))
          .map((b) => b.uuid)
        const dupComments = findCommentsContainers(dupBlocks.filter(holdsComments))
        const dupHistory = isPropertiesBlock(dupBlocks[0]?.content)
          ? parseBlock1Meta(dupBlocks[0]?.content).history
          : []
        const moveOrAbort = async (what: 'notes' | 'comments', move: () => Promise<void>) => {
          try {
            await move()
          } catch (err) {
            if (isGraphChangedError(err)) throw err
            throw new Error(
              `Could not move the ${what} from "${actualDupName}" to "${canonical.originalName}" ` +
                `(${err instanceof Error ? err.message : String(err)}); nothing was renamed or ` +
                'deleted.'
            )
          }
        }
        if (contentBlockUuids.length > 0 || dupHistory.length > 0) {
          const canonPage = await logseq.Editor.getPage(canonical.originalName)
          assertGraph()
          if (contentBlockUuids.length > 0) {
            const targetId = canonPage?.uuid ?? canonical.originalName
            await moveOrAbort('notes', () =>
              moveBlocksToPageEnd(targetId, contentBlockUuids, { assertCurrent: assertGraph })
            )
          }
          // Into canonical's Block 1 `latm` comment, addressed by uuid only.
          if (dupHistory.length > 0 && canonPage?.uuid) {
            assertGraph()
            await this.mutations.mergeStatusHistoryIntoBlock1(canonical, dupHistory, epoch)
            assertGraph()
          }
        }
        if (dupComments.length > 0) {
          await moveOrAbort('comments', async () => {
            await this.mutations.mergeComments(canonical, dupComments, epoch)
            // One added to the duplicate meanwhile would be deleted with it.
            const left = await logseq.Editor.getPageBlocksTree(pageTreeId(dupPage, actualDupName))
            assertGraph()
            if (!Array.isArray(left) || left.some(holdsComments)) {
              throw new Error('not every comment could be moved')
            }
          })
          assertGraph()
        }
      }

      // Only reached once every note and comment is confirmed on canonical: this deletes the
      // duplicate.
      // Its Block 1 properties stay behind on purpose, so no emptiness re-check here.
      assertGraph()
      await this.renameCanonicalOverStub(canonical, actualDupName, nextRawTitle, triggeringBlockUuid, {
        epoch,
      })
    } finally {
      this.reconcilingTickets.delete(ticketId)
    }
  }

  /**
   * Gives the duplicate the next unused ticket ID (`EntityMutations.reassignTicketId`: verified
   * rename, link repair, leftover cleanup). Rejects when the rename did not land or the ticket is
   * already being resolved, so the dialog stays open with the error.
   */
  public async resolveByReassigningNewId(
    duplicatePageName: string,
    entityType: EntityType,
    rawTitle: string,
    triggeringBlockUuid?: string
  ): Promise<{ newPageName: string; ticketId: string }> {
    const oldTicketId = parseEntityPageName(duplicatePageName)?.ticketId ?? ''
    if (this.reconcilingTickets.has(oldTicketId)) {
      throw new Error(`${oldTicketId} is still being updated. Try again in a moment.`)
    }
    const epoch = this.store.graphEpoch
    const assertGraph = () => {
      if (this.store.graphEpoch !== epoch) throw new GraphChangedError()
    }
    this.reconcilingTickets.add(oldTicketId)
    try {
      let failedLinks = 0
      const { pageName, ticketId, sanitizedTitle, incomplete } = await this.mutations.reassignTicketId(
        duplicatePageName,
        entityType,
        rawTitle,
        // Logseq's rename moves its index entry along, so a link it left as is can be indexed
        // under either name.
        (from, to) =>
          this.rewriteAllReferences(from, to, triggeringBlockUuid, assertGraph, {
            indexedAs: [from, to],
            onBlockFailed: () => failedLinks++,
          }),
        epoch
      )
      const done = `Reassigned duplicate to ${ticketId} "${sanitizedTitle}"`
      if (incomplete || failedLinks > 0) {
        this.callbacks.showToast(
          `${done}, but not everything could be updated. Check the links to "${duplicatePageName}".`,
          'warning'
        )
      } else {
        this.callbacks.showToast(done, 'success')
      }
      return { newPageName: pageName, ticketId }
    } finally {
      this.reconcilingTickets.delete(oldTicketId)
    }
  }

  public async resolveByKeepingCanonical(
    canonical: EntityRecord,
    duplicatePageName: string,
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

      await this.rewriteAllReferences(actualDupName, canonical.originalName, triggeringBlockUuid, assertGraph)
      assertGraph()
      // Cached links (subtasks, project tasks, Page properties) follow at once, and Logseq's stale
      // property text can't bring the duplicate back.
      const repaired = await this.mutations.repairReferencesAfterRename(
        canonical.entityType,
        actualDupName,
        canonical.originalName,
        epoch
      )
      assertGraph()
      if (repaired) this.store.notify()

      // Only delete the duplicate when it is confirmed empty; an unreadable or stale tree keeps it.
      if (!dupPage || (await isPageConfirmedEmpty(dupPage.uuid, dupPage.name || actualDupName))) {
        if (dupPage) await this.mutations.deletePageKeepingRoute(actualDupName, epoch)
        assertGraph()
        this.store.removeLocalEntity(actualDupName)
        this.callbacks.showToast(
          `Restored links to ${canonical.ticketId} "${canonical.title}"`,
          'info'
        )
        return
      }

      assertGraph()
      await this.store.refreshPages([actualDupName, canonical.originalName])
      this.callbacks.showToast(
        `Updated links to ${canonical.ticketId} "${canonical.title}" (kept non-empty duplicate page)`,
        'info'
      )
    } finally {
      this.reconcilingTickets.delete(ticketId)
    }
  }

  private async processBlockUuid(
    uuid: string,
    hostDoc: Document | null,
    fromHistory = false
  ): Promise<void> {
    if (this.isBlockSuppressed(uuid)) return
    if (await isBlockActivelyEditing(uuid, hostDoc)) {
      this.markUserChanged(uuid)
      this.deferredBlockUuids.add(uuid)
      if (fromHistory) this.deferredHistoryUuids.add(uuid.toLowerCase())
      this.scheduleFlushDeferred(hostDoc, 450)
      return
    }
    await this.reconcileCommittedBlock(uuid, { fromHistory })
  }

  /**
   * `recheck`: a re-check of a block skipped while its ticket was busy. Its links may have been
   * read mid-rename, so a link to a page that doesn't exist is not taken as a rename request
   * (only a link the user typed, which made Logseq create the page, is).
   *
   * `fromHistory`: the block was changed by an undo/redo. Its pages are refreshed (as history
   * reads), but it never triggers an external-rename repair or a conflict, and it renames an
   * entity only to undo that block's own recorded inline rename, once (`inlineRenamedBlocks`).
   *
   * One pass per block at a time (M-10): a call for a block already in flight is queued and
   * runs once that pass ends.
   */
  private async reconcileCommittedBlock(
    blockUuid: string,
    opts: ReconcileBlockOpts = {}
  ): Promise<void> {
    const key = blockUuid.toLowerCase()
    if (this.inFlightBlocks.has(key)) {
      const queued = this.rerunBlocks.get(key)
      // A queued history pass stays one (its rename-back record must not be ignored).
      this.rerunBlocks.set(key, { ...opts, fromHistory: Boolean(opts.fromHistory || queued?.fromHistory) })
      return
    }
    this.inFlightBlocks.add(key)
    try {
      await this.reconcileCommittedBlockOnce(blockUuid, opts)
    } finally {
      this.inFlightBlocks.delete(key)
    }
    const rerun = this.rerunBlocks.get(key)
    if (rerun && !this.destroyed) {
      this.rerunBlocks.delete(key)
      await this.reconcileCommittedBlock(blockUuid, rerun)
    }
  }

  private async reconcileCommittedBlockOnce(blockUuid: string, opts: ReconcileBlockOpts): Promise<void> {
    if (this.destroyed || this.isBlockSuppressed(blockUuid)) return
    // Every await below may span a graph switch: stop before acting on the new graph (M-19).
    const epoch = this.store.graphEpoch
    const stale = () => this.destroyed || this.store.graphEpoch !== epoch
    const fromHistory = opts.fromHistory === true
    const refresh = (name: string) =>
      fromHistory
        ? this.store.refreshPages([name], { fromHistory: new Set([name]) })
        : this.store.refreshPages([name])
    const busy = (ticketId: string) =>
      this.reconcilingTickets.has(ticketId) || this.mutations.isRenaming(ticketId)

    const latestBlock = await logseq.Editor.getBlock(blockUuid)
    if (stale()) return
    if (!latestBlock || typeof latestBlock.content !== 'string') return

    const allLinksInBlock = extractEntityLinksFromText(latestBlock.content)
    if (allLinksInBlock.length === 0) return

    for (const link of allLinksInBlock) {
      // `isRenaming`: a rename's own mid-flight events would read as a conflict. The block is
      // re-checked once the ticket is idle: dropping it would strand a link the user typed
      // meanwhile, leaving its auto-created page as a duplicate (DT-2).
      if (busy(link.ticketId)) {
        this.recheckWhenTicketIdle(link.ticketId, blockUuid, 0, fromHistory)
        continue
      }

      const existingForTicket = this.store.getEntitiesByTicketId(link.ticketId)
      if (existingForTicket.length === 0) {
        await refresh(link.originalName)
        if (stale()) return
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
      if (stale()) return

      // A stray `]` typed after a link reads as part of its name (`[[Tasks/(T-1) Alpha]]]`), but
      // Logseq links the canonical page and makes no other: not a rename request.
      if (!targetPage && logseqLinkTargets(link.lowerName).includes(canonical.lowerName)) continue

      // A missing or uuid-less page at a name the entity was just renamed away from is what
      // Logseq leaves there (stale property text, a late echo of the pre-rename block): not a
      // rename request, and acting on it would rename the entity back (DT-5). Unless the user
      // changed this block after that rename (typed the old title back, or undid the rename):
      // that is a rename back (M-06). An edit from before the rename proves nothing. Any other
      // uuid-less page is one the user's typing created: Logseq creates the pages a
      // page-properties block links without a uuid.
      const renamedAt = this.mutations.renamedFromAt(link.originalName)
      if (!targetPage?.uuid && renamedAt !== null) {
        const changedAt = this.userChangedAt(blockUuid)
        if (changedAt === null || changedAt < renamedAt) continue
      }

      // A missing target page has nothing to lose. An existing one counts as empty only when
      // confirmed; otherwise it is classified as non-empty and surfaces as a conflict instead of
      // an auto-rename that would delete it.
      const targetPageIsEmpty = targetPage
        ? await isPageConfirmedEmpty(
            targetPage.uuid,
            targetPage.name || targetPage.originalName || link.lowerName
          )
        : true
      if (stale()) return

      // Canonical still exists only as the same page: a uuid-less leftover Logseq keeps at its
      // old name after a native rename (or the renamed page itself answering to the link) means
      // it moved, i.e. an external rename, never a conflict or a stub to delete (M-07).
      // Re-indexed under a new uuid (T-21294), it did not move.
      const canonicalReindexed =
        canonical.uuid && canonicalPage?.uuid && !sameUuid(canonicalPage.uuid, canonical.uuid)
          ? await findReindexedPage(canonical.uuid, canonical.originalName)
          : null
      if (stale()) return
      const canonicalStillExists =
        Boolean(canonicalPage?.uuid) &&
        (!canonical.uuid ||
          sameUuid(canonicalPage?.uuid, canonical.uuid) ||
          canonicalReindexed !== null) &&
        !sameUuid(targetPage?.uuid, canonical.uuid)

      const decision = classifyEditedLinkCollision({
        parsedLink: link,
        allLinksInBlock,
        existingForTicket,
        canonicalStillExists,
        targetPageIsEmpty,
      })

      if (decision.action === 'none') continue

      if (fromHistory) {
        // Undo/redo (M-05): only a recorded inline rename of this very block, undone back to the
        // entity's old name, renames back, once. Anything else is just re-read.
        const recorded = this.inlineRenamedBlocks.get(blockUuid.toLowerCase())
        const undoesInlineRename =
          decision.action === 'auto-rename-stub' &&
          recorded !== undefined &&
          recorded.ticketId === link.ticketId &&
          recorded.fromLower === link.lowerName
        if (!undoesInlineRename) {
          await refresh(link.originalName)
          if (stale()) return
          continue
        }
        this.inlineRenamedBlocks.delete(blockUuid.toLowerCase())
      }

      // The awaits above may have overlapped a rename or reconcile of this ticket (M-10).
      if (busy(link.ticketId)) {
        this.recheckWhenTicketIdle(link.ticketId, blockUuid, 0, fromHistory)
        continue
      }

      if (decision.action === 'external-rename') {
        this.reconcilingTickets.add(link.ticketId)
        try {
          await this.mutations.repairReferencesAfterRename(
            decision.from.entityType,
            decision.from.originalName,
            decision.to.originalName,
            epoch
          )
          if (stale()) return
          this.store.renameLocalEntity(decision.from.originalName, decision.to.originalName)
          await this.store.refreshPages([decision.to.originalName])
          if (stale()) return
          this.callbacks.onRenameCompleted?.(decision.from.lowerName, decision.to.originalName)
        } finally {
          this.reconcilingTickets.delete(link.ticketId)
        }
        continue
      }

      if (decision.action === 'auto-rename-stub') {
        if (opts.recheck && !targetPage) continue
        this.reconcilingTickets.add(link.ticketId)
        try {
          const actualStubName = targetPage?.originalName || targetPage?.name || decision.to.originalName
          await this.renameCanonicalOverStub(
            decision.from,
            actualStubName,
            decision.to.title,
            blockUuid,
            { epoch, requireEmptyStub: true, fromHistory }
          )
        } catch (err) {
          if (isGraphChangedError(err)) return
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
        if (stale()) return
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

  /**
   * Re-checks `blockUuid` once `ticketId` has no rename queued or running and is not being
   * reconciled (polled, as reconciling has no promise), through the usual editing deferral.
   * Gives up after `TICKET_IDLE_MAX_CHECKS` polls; a later edit of the block is checked anyway.
   */
  private recheckWhenTicketIdle(
    ticketId: string,
    blockUuid: string,
    attempt = 0,
    fromHistory = false
  ): void {
    const key = blockUuid.toLowerCase()
    if (this.destroyed || (attempt === 0 && this.blocksWaitingOnTicket.has(key))) return
    this.blocksWaitingOnTicket.add(key)
    const epoch = this.store.graphEpoch
    void this.mutations.whenRenameSettled(ticketId).then(() => {
      // Destroyed or switched graphs while the rename settled: never arm a timer (M-19).
      if (this.destroyed || this.store.graphEpoch !== epoch) {
        this.blocksWaitingOnTicket.delete(key)
        return
      }
      const timer = setTimeout(() => {
        this.ticketIdleTimers.delete(timer)
        if (this.destroyed || this.store.graphEpoch !== epoch) {
          this.blocksWaitingOnTicket.delete(key)
          return
        }
        if (this.reconcilingTickets.has(ticketId) || this.mutations.isRenaming(ticketId)) {
          if (attempt + 1 < TICKET_IDLE_MAX_CHECKS) {
            this.recheckWhenTicketIdle(ticketId, blockUuid, attempt + 1, fromHistory)
          } else {
            this.blocksWaitingOnTicket.delete(key)
          }
          return
        }
        this.blocksWaitingOnTicket.delete(key)
        void this.recheckBlock(blockUuid, fromHistory)
      }, TICKET_IDLE_RECHECK_MS)
      this.ticketIdleTimers.add(timer)
    })
  }

  private async recheckBlock(blockUuid: string, fromHistory = false): Promise<void> {
    try {
      if (await isBlockActivelyEditing(blockUuid, this.hostDoc)) {
        // Still being typed into: the regular deferral re-checks it once editing ends.
        this.markUserChanged(blockUuid)
        this.deferredBlockUuids.add(blockUuid)
        if (fromHistory) this.deferredHistoryUuids.add(blockUuid.toLowerCase())
        this.scheduleFlushDeferred(this.hostDoc, 450)
        return
      }
      await this.reconcileCommittedBlock(blockUuid, { recheck: true, fromHistory })
    } catch (err) {
      if (isGraphChangedError(err)) return
      console.error('[logseq-advanced-task-manager] deferred reconcile failed:', err)
      this.callbacks.showToast(
        err instanceof Error ? err.message : 'Failed to reconcile a renamed link',
        'error'
      )
    }
  }

  /**
   * Renames `canonical` onto the name of `stubPageName` (an inline link edit or a chosen
   * resolution). `epoch`: the graph epoch the decision was made in; nothing runs once it moved
   * on. `requireEmptyStub` (auto-rename only): the stub is re-confirmed empty right before it is
   * deleted. `fromHistory`: triggered by an undo/redo, so nothing is recorded in
   * `inlineRenamedBlocks`; otherwise a successful rename records `triggeringBlockUuid` there.
   */
  private async renameCanonicalOverStub(
    canonical: EntityRecord,
    stubPageName: string,
    nextRawTitle: string,
    triggeringBlockUuid?: string,
    opts: { epoch?: number; requireEmptyStub?: boolean; fromHistory?: boolean } = {}
  ): Promise<void> {
    const epoch = opts.epoch ?? this.store.graphEpoch
    const assertGraph = () => {
      if (this.store.graphEpoch !== epoch) throw new GraphChangedError()
    }
    assertGraph()
    // Step 1: Temporarily point all blocks referencing the stub back to canonical
    // so Logseq has zero dangling references to the stub page before deletion.
    const touchedUuids = await this.rewriteAllReferences(
      stubPageName,
      canonical.originalName,
      triggeringBlockUuid,
      assertGraph
    )

    // Step 2: Delete the empty stub page so Logseq's renamePage cannot collide with it.
    if (stubPageName.trim().toLowerCase() !== canonical.lowerName) {
      const stubPage = await logseq.Editor.getPage(stubPageName)
      assertGraph()
      if (stubPage) {
        const stubName = stubPage.originalName || stubPage.name || stubPageName
        // Content may have landed on the stub since it was classified empty (R-04: only for
        // auto-renames; a chosen merge leaves the duplicate's Block 1 behind on purpose).
        if (
          opts.requireEmptyStub &&
          !(await isPageConfirmedEmpty(stubPage.uuid, stubPage.name || stubName))
        ) {
          throw new Error(
            `"${stubName}" is no longer empty; ${canonical.ticketId} was not renamed. ` +
              'Resolve the duplicate ticket ID instead.'
          )
        }
        await this.mutations.deletePageKeepingRoute(stubName, epoch)
      }
      this.store.removeLocalEntity(stubPageName, false)
    }

    // Step 3: Rename canonical cleanly across the entire graph.
    assertGraph()
    const { sanitized } = sanitizeTitleForPageName(nextRawTitle)
    const res = await this.mutations.renameEntity(canonical.originalName, nextRawTitle)
    if (res.renamed && triggeringBlockUuid && !opts.fromHistory) {
      this.inlineRenamedBlocks.set(triggeringBlockUuid.toLowerCase(), {
        ticketId: canonical.ticketId,
        fromLower: canonical.lowerName,
      })
    }

    // Step 4: Safety verification — ensure every touched block reflects the new page name.
    for (const uuid of touchedUuids) {
      assertGraph()
      this.suppressBlock(uuid, 3000)
      const blk = await logseq.Editor.getBlock(uuid)
      assertGraph()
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

    // Those last links could have kept (or brought back) an empty page at either old name.
    for (const oldName of [canonical.originalName, stubPageName]) {
      await this.mutations.deleteLeftoverPage(oldName, res.newPageName, epoch)
    }

    if (res.renamed) {
      this.callbacks.showToast(
        formatRenameNotification(canonical.ticketId, canonical.title, sanitized),
        'success'
      )
      this.callbacks.onRenameCompleted?.(canonical.lowerName, res.newPageName)
    }
  }

  /**
   * Re-points every `[[fromPageName]]` link to `toPageName` in the blocks Logseq indexes under
   * `indexedAs` (default: `fromPageName`; plus `extraBlockUuid`), and returns the blocks written.
   * A failed write throws, so callers that delete `fromPageName`'s page next keep it; with
   * `onBlockFailed` it is logged and reported there instead, and the other blocks still follow.
   */
  private async rewriteAllReferences(
    fromPageName: string,
    toPageName: string,
    extraBlockUuid?: string,
    assertGraph: () => void = () => {},
    opts: { indexedAs?: readonly string[]; onBlockFailed?: () => void } = {}
  ): Promise<string[]> {
    const candidateBlocks = new Map<string, string>()

    for (const target of opts.indexedAs ?? [fromPageName]) {
      try {
        const rows = (await logseq.DB.datascriptQuery(
          `
          [:find ?uuid ?content
           :where
           ${linkTargetClause(target)}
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
      assertGraph()
      this.suppressBlock(uuid, 3000)
      try {
        await logseq.Editor.updateBlock(uuid, replaced.content)
      } catch (err) {
        if (!opts.onBlockFailed) throw err
        console.warn(`[logseq-advanced-task-manager] could not re-point the link in ${uuid}:`, err)
        opts.onBlockFailed()
        continue
      }
      touchedUuids.push(uuid)
    }

    return touchedUuids
  }
}
