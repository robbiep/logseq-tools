import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import type { EntityRecord } from '../model/types'
import {
  appendStatusTransition,
  extractPageStatusHistoryFromBlocks,
  mergeStatusHistoryEntries,
  normalizeTicketKey,
  serializePageStatusHistoryComment,
  statusHistoriesEqual,
  type BlockLike,
  type StatusTransition,
} from '../model/statusHistory'
import { isGraphChangedError } from './graphChanged'

function getEditorApi(): typeof logseq.Editor | null {
  try {
    const ls = (globalThis as { logseq?: { Editor?: typeof logseq.Editor } }).logseq
    return ls?.Editor ?? null
  } catch {
    return null
  }
}

interface CachedPageHistory {
  entries: StatusTransition[]
  /** History block UUIDs on the entity's own page (first is canonical). */
  blockUuids: string[]
  /** True once the entity's page was read (or written) this session. */
  loaded: boolean
}

interface PageWriteOpts {
  key: string
  pageUuid: string
  generation: number
  /** Already-fetched page tree; `null` forces a fresh `getPageBlocksTree` read. */
  existingBlocks: ReadonlyArray<BlockEntity> | null
  assertCurrent?: () => void
  /** Computes the entries to persist from the merged on-disk + cached entries. */
  next: (base: StatusTransition[]) => StatusTransition[]
}

function sameStrings(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

/**
 * Lazy per-entity cache + persistence of status transition history. Each Task/Project page
 * owns one hidden `<!-- latm-status-history: {"v":1,"entries":[...]} -->` block, so the history
 * is deleted atomically with the page and `[[Tasks]]` is never read or written here.
 *
 * - Nothing is loaded at startup: entries arrive via `hydrateFromBlocks` (from trees the store
 *   already fetched in `refreshPages`), `loadForEntity` (when an entity page is opened), or a
 *   write.
 * - Writes (`recordOnPage`, `mergeAndWriteOnPage`) are serialized per ticket ID, so different
 *   entities never wait on each other, and always merge the entries already on disk first, so
 *   recording a transition for a never-opened page (Tasks Hub, bulk edits) loses nothing.
 * - `reset()` (graph change) bumps `generation`; in-flight loads and writes then stop before
 *   their next Logseq call.
 */
export class StatusHistoryStore {
  private cache = new Map<string, CachedPageHistory>()
  private inflightLoads = new Map<string, Promise<boolean>>()
  /** Tail of each ticket's write chain; never rejects. Deleted once the chain drains. */
  private pageQueues = new Map<string, Promise<void>>()
  /** Bumped on graph change so loads/writes started for the previous graph are dropped. */
  private generation = 0
  private onChange: () => void

  constructor(onChange: () => void) {
    this.onChange = onChange
  }

  public get(ticketId: string): StatusTransition[] {
    return this.cache.get(normalizeTicketKey(ticketId))?.entries ?? []
  }

  /** True once the entity's page has been read or written this session. */
  public hasLoaded(ticketId: string): boolean {
    return this.cache.get(normalizeTicketKey(ticketId))?.loaded === true
  }

  /** Known history block UUIDs on the entity's own page. */
  public getBlockUuids(ticketId: string): string[] {
    return this.cache.get(normalizeTicketKey(ticketId))?.blockUuids.slice() ?? []
  }

  public reset(): void {
    this.cache.clear()
    this.inflightLoads.clear()
    this.pageQueues.clear()
    this.generation++
  }

  /** Forgets a deleted entity's history. In-memory only: `deletePage` removed the block. */
  public evict(ticketId: string): void {
    this.cache.delete(normalizeTicketKey(ticketId))
  }

  /**
   * Updates the cache from an already-fetched page tree (no IPC). A `null`/`undefined` tree is
   * unknown and ignored, as is any tree read while a write for that ticket is queued (the
   * write's own result wins). Returns whether the cache changed; calls `onChange` on change
   * unless `opts.notify === false`.
   */
  public hydrateFromBlocks(
    ticketId: string,
    blocks: ReadonlyArray<BlockLike> | null | undefined,
    opts: { notify?: boolean } = {}
  ): boolean {
    if (!Array.isArray(blocks)) return false
    const key = normalizeTicketKey(ticketId)
    if (this.pageQueues.has(key)) return false
    const extracted = extractPageStatusHistoryFromBlocks(blocks)
    const prev = this.cache.get(key)
    if (
      prev?.loaded &&
      statusHistoriesEqual(prev.entries, extracted.entries) &&
      sameStrings(prev.blockUuids, extracted.blockUuids)
    ) {
      return false
    }
    this.cache.set(key, {
      entries: extracted.entries,
      blockUuids: extracted.blockUuids,
      loaded: true,
    })
    if (opts.notify !== false) this.onChange()
    return true
  }

  /**
   * Lazily reads an entity's history from its own page (e.g. when the page is opened).
   * Concurrent calls for one ticket share a single read. Resolves whether the cache changed.
   */
  public loadForEntity(
    entity: Pick<EntityRecord, 'ticketId' | 'uuid' | 'originalName'>
  ): Promise<boolean> {
    const key = normalizeTicketKey(entity.ticketId)
    const existing = this.inflightLoads.get(key)
    if (existing) return existing
    const generation = this.generation
    const load = this.performLoad(entity, generation).finally(() => {
      if (this.inflightLoads.get(key) === load) this.inflightLoads.delete(key)
    })
    this.inflightLoads.set(key, load)
    return load
  }

  private async performLoad(
    entity: Pick<EntityRecord, 'ticketId' | 'uuid' | 'originalName'>,
    generation: number
  ): Promise<boolean> {
    const key = normalizeTicketKey(entity.ticketId)
    const stale = () => generation !== this.generation
    try {
      await this.pageQueues.get(key)
      const editor = getEditorApi()
      if (!editor || stale()) return false
      let pageUuid = entity.uuid ?? null
      if (!pageUuid) {
        const page = await editor.getPage(entity.originalName)
        if (stale()) return false
        pageUuid = page?.uuid ?? null
      }
      if (!pageUuid) return false
      const tree = await editor.getPageBlocksTree(pageUuid)
      if (stale()) return false
      return this.hydrateFromBlocks(entity.ticketId, tree)
    } catch (err) {
      console.warn(
        `[logseq-advanced-task-manager] failed loading status history for ${key}:`,
        err
      )
      return false
    }
  }

  /**
   * Appends `transition` to the history block on the entity's own page.
   *
   * Always merges the entries already on disk (even when this session never loaded the page),
   * read from `existingBlocks` when given and still current, else from a fresh
   * `getPageBlocksTree`. Duplicate history blocks are consolidated into the first one.
   * `assertCurrent` runs before every mutating call; a `GraphChangedError` it throws
   * propagates. Any other failure is logged and swallowed: the history is secondary to the
   * Block 1 write that already landed.
   */
  public recordOnPage(opts: {
    ticketId: string
    pageUuid: string
    transition: StatusTransition
    existingBlocks?: ReadonlyArray<BlockEntity> | null
    assertCurrent?: () => void
  }): Promise<void> {
    return this.enqueuePageWrite(opts.ticketId, (key, generation, queuedBehindWrite) =>
      this.performPageWrite({
        key,
        pageUuid: opts.pageUuid,
        generation,
        // A write that ran ahead of this one changed the page after `existingBlocks` was read.
        existingBlocks: queuedBehindWrite ? null : opts.existingBlocks ?? null,
        assertCurrent: opts.assertCurrent,
        next: (base) => appendStatusTransition(base, opts.transition),
      })
    )
  }

  /**
   * Merges `extraEntries` (e.g. a duplicate page's history) into the entity's own history
   * block, with the same per-ticket serialization, consolidation and graph guards.
   */
  public mergeAndWriteOnPage(opts: {
    ticketId: string
    pageUuid: string
    extraEntries: ReadonlyArray<StatusTransition>
    assertCurrent?: () => void
  }): Promise<void> {
    return this.enqueuePageWrite(opts.ticketId, (key, generation) =>
      this.performPageWrite({
        key,
        pageUuid: opts.pageUuid,
        generation,
        existingBlocks: null,
        assertCurrent: opts.assertCurrent,
        next: (base) => mergeStatusHistoryEntries([base, opts.extraEntries]),
      })
    )
  }

  private enqueuePageWrite(
    ticketId: string,
    write: (key: string, generation: number, queuedBehindWrite: boolean) => Promise<void>
  ): Promise<void> {
    const key = normalizeTicketKey(ticketId)
    const generation = this.generation
    const prior = this.pageQueues.get(key)
    const run = (async () => {
      if (prior) await prior
      await write(key, generation, Boolean(prior))
    })()
    const tail = run.catch(() => undefined)
    this.pageQueues.set(key, tail)
    void tail.finally(() => {
      if (this.pageQueues.get(key) === tail) this.pageQueues.delete(key)
    })
    return run
  }

  private async performPageWrite(opts: PageWriteOpts): Promise<void> {
    const { key, pageUuid, generation, assertCurrent } = opts
    const editor = getEditorApi()
    if (!editor) return
    const stale = () => generation !== this.generation
    /** Throws on a graph switch the caller wants reported; false when this store was reset. */
    const canWrite = (): boolean => {
      assertCurrent?.()
      return !stale()
    }

    try {
      if (!canWrite()) return
      const cached = this.cache.get(key)
      let blocks = opts.existingBlocks
      let onDisk = blocks ? extractPageStatusHistoryFromBlocks(blocks) : null
      // The caller's tree predates a history block this session already wrote: re-read.
      if (onDisk && cached?.loaded && cached.blockUuids.some((u) => !onDisk!.blockUuids.includes(u))) {
        blocks = null
        onDisk = null
      }
      if (!blocks || !onDisk) {
        const tree = await editor.getPageBlocksTree(pageUuid)
        if (!canWrite()) return
        blocks = Array.isArray(tree) ? tree : []
        onDisk = extractPageStatusHistoryFromBlocks(blocks)
      }

      const base = cached?.loaded
        ? mergeStatusHistoryEntries([onDisk.entries, cached.entries])
        : onDisk.entries
      const nextEntries = opts.next(base)
      const serialized = serializePageStatusHistoryComment(nextEntries)

      let canonical = onDisk.canonicalBlockUuid
      if (canonical) {
        const current = findBlockContent(blocks, canonical)
        if ((current ?? '').trim() !== serialized) {
          if (!canWrite()) return
          await editor.updateBlock(canonical, serialized)
        }
        for (const dup of onDisk.blockUuids.slice(1)) {
          if (!canWrite()) return
          await editor.removeBlock(dup)
        }
      } else {
        if (!canWrite()) return
        const created = await editor.appendBlockInPage(pageUuid, serialized)
        canonical = typeof created?.uuid === 'string' ? created.uuid : null
      }

      // The write landed in the old graph: never mirror it into the new graph's cache.
      if (stale()) return
      this.cache.set(key, {
        entries: nextEntries,
        blockUuids: canonical ? [canonical] : [],
        loaded: true,
      })
      this.onChange()
    } catch (err) {
      if (isGraphChangedError(err)) throw err
      console.warn(`[logseq-advanced-task-manager] failed writing status history for ${key}:`, err)
    }
  }
}

function findBlockContent(blocks: ReadonlyArray<BlockLike>, uuid: string): string | null {
  for (const blk of blocks) {
    if (blk.uuid === uuid) return typeof blk.content === 'string' ? blk.content : null
    if (Array.isArray(blk.children) && blk.children.length > 0) {
      const found = findBlockContent(blk.children as BlockLike[], uuid)
      if (found !== null) return found
    }
  }
  return null
}
