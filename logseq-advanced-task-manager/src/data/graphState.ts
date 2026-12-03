import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import {
  extractAllGraphStatesFromBlocks,
  mergeGraphStateForWrite,
  mergeGraphStates,
  removeGraphStateFromBlockContent,
  replaceGraphStateInBlockContent,
  sanitizeGraphState,
  serializeGraphStateComment,
} from '../model/graphState'
import type { GraphState, HubGroupBy } from '../model/types'
import { normalizeUuid } from './uuid'

export type ReadGraphStateStatus =
  | 'found'
  | 'empty-page'
  | 'no-page'
  | 'no-metadata'
  | 'unavailable'
  | 'error'

export interface ReadGraphStateResult {
  found: boolean
  status: ReadGraphStateStatus
  rawComment: string | null
  state: GraphState | null
  hasDuplicates: boolean
  duplicateCount: number
  source: 'blocks-tree' | 'datascript' | null
}

function getEditorApi(): typeof logseq.Editor | null {
  try {
    const ls = (globalThis as { logseq?: { Editor?: typeof logseq.Editor } }).logseq
    return ls?.Editor ?? null
  } catch {
    return null
  }
}

function getDbApi(): typeof logseq.DB | null {
  try {
    const ls = (globalThis as { logseq?: { DB?: typeof logseq.DB } }).logseq
    return ls?.DB ?? null
  } catch {
    return null
  }
}

export async function queryTasksBlocksViaDatascript(): Promise<Array<{ uuid: string; content: string }> | null> {
  const db = getDbApi()
  if (!db || typeof db.datascriptQuery !== 'function') return null
  try {
    const rows = (await db.datascriptQuery(`
      [:find ?uuid ?content
       :where
       [?p :block/name "tasks"]
       [?b :block/page ?p]
       [?b :block/uuid ?uuid]
       [?b :block/content ?content]]
    `)) as Array<[unknown, unknown]> | null
    if (!Array.isArray(rows)) return null
    const out: Array<{ uuid: string; content: string }> = []
    for (const row of rows) {
      if (!Array.isArray(row)) continue
      const uuid = normalizeUuid(row[0])
      const content = typeof row[1] === 'string' ? row[1] : ''
      if (uuid || content) {
        out.push({ uuid, content })
      }
    }
    return out
  } catch {
    return null
  }
}

function hasAnyNonEmptyContent(blocks: ReadonlyArray<BlockEntity>): boolean {
  for (const blk of blocks) {
    if (typeof blk.content === 'string' && blk.content.trim().length > 0) {
      return true
    }
    if (Array.isArray(blk.children) && blk.children.length > 0) {
      if (hasAnyNonEmptyContent(blk.children as BlockEntity[])) {
        return true
      }
    }
  }
  return false
}

export interface WriteGraphStateOptions {
  /** Passed to sanitization/merging; must match the store's `defaultHubGroupBy`. */
  defaultHubGroupBy?: HubGroupBy
  /**
   * Called (only while the write's graph is still current) when the state actually
   * written differs from the state passed in, i.e. the read-and-merge picked up
   * changes another machine synced into `[[Tasks]]`, so the caller can adopt them.
   */
  onMerged?: (merged: GraphState) => void
}

export class GraphStatePersistence {
  private lastWrittenComment: string | null = null
  private lastWriteAt = 0
  private writeQueue: Promise<void> = Promise.resolve()
  /**
   * Bumped on every `reset()` (graph switch). Each write captures the generation
   * it was queued in and aborts before any further `[[Tasks]]` mutation once the
   * generation moves on, so a write queued for graph A can never land on graph B.
   */
  private generation = 0
  /**
   * The `latm-state` last read from or written to `[[Tasks]]` in this generation:
   * the common ancestor ("base") for the 3-way merge in `writeToTasksPage`, so a
   * write keeps external edits made since then without resurrecting local deletions.
   * Null until state is found on disk or written (then merges fall back to a union).
   */
  private lastKnownDiskState: GraphState | null = null
  /** Sequence number of the latest `writeToTasksPage` call (monotonic, never reset). */
  private writeSeq = 0
  /**
   * The most recent write that landed in this generation, with the sanitized local
   * state it was asked to write. A write queued while that one was still pending
   * derives its own state from `local`, so `local` (not the older queue-time base) is
   * its merge base; see `writeToTasksPage`.
   */
  private lastSuccessfulWrite: { seq: number; local: GraphState } | null = null

  public reset(): void {
    this.generation++
    this.lastWrittenComment = null
    this.lastWriteAt = 0
    this.lastKnownDiskState = null
    this.lastSuccessfulWrite = null
  }

  public isSelfWrite(rawComment: string | null, currentState?: GraphState | null): boolean {
    if (!rawComment) return false
    const clean = rawComment.trim()
    if (
      this.lastWrittenComment &&
      clean === this.lastWrittenComment &&
      Date.now() - this.lastWriteAt < 10_000
    ) {
      return true
    }
    if (currentState) {
      return clean === serializeGraphStateComment(currentState)
    }
    return false
  }

  public async readFromTasksPage(
    defaultHubGroupBy: HubGroupBy = 'project'
  ): Promise<ReadGraphStateResult> {
    await this.writeQueue
    const readGen = this.generation
    const result = await this.readFromTasksPageUnqueued(defaultHubGroupBy)
    if (result.found && result.state && readGen === this.generation) {
      this.lastKnownDiskState = result.state
    }
    return result
  }

  private async readFromTasksPageUnqueued(
    defaultHubGroupBy: HubGroupBy
  ): Promise<ReadGraphStateResult> {
    const editor = getEditorApi()
    if (
      !editor ||
      typeof editor.getPage !== 'function' ||
      typeof editor.getPageBlocksTree !== 'function'
    ) {
      return {
        found: false,
        status: 'unavailable',
        rawComment: null,
        state: null,
        hasDuplicates: false,
        duplicateCount: 0,
        source: null,
      }
    }

    try {
      const page = await editor.getPage('Tasks')
      const blocks = page ? await editor.getPageBlocksTree(page.uuid) : null
      const treeList = Array.isArray(blocks) ? (blocks as BlockEntity[]) : []

      if (treeList.length > 0) {
        const extracted = extractAllGraphStatesFromBlocks(treeList)
        if (extracted.matches.length > 0) {
          const states = extracted.matches.map((m) =>
            sanitizeGraphState(m.parsed, defaultHubGroupBy)
          )
          const merged =
            states.length === 1 ? states[0] : mergeGraphStates(states, defaultHubGroupBy)
          return {
            found: true,
            status: 'found',
            rawComment: extracted.matches[0].rawComment,
            state: merged,
            hasDuplicates: extracted.totalCommentLines > 1,
            duplicateCount: extracted.totalCommentLines,
            source: 'blocks-tree',
          }
        }
      }

      const dsBlocks = await queryTasksBlocksViaDatascript()
      if (dsBlocks && dsBlocks.length > 0) {
        const dsExtracted = extractAllGraphStatesFromBlocks(dsBlocks)
        if (dsExtracted.matches.length > 0) {
          const states = dsExtracted.matches.map((m) =>
            sanitizeGraphState(m.parsed, defaultHubGroupBy)
          )
          const merged =
            states.length === 1 ? states[0] : mergeGraphStates(states, defaultHubGroupBy)
          return {
            found: true,
            status: 'found',
            rawComment: dsExtracted.matches[0].rawComment,
            state: merged,
            hasDuplicates: dsExtracted.totalCommentLines > 1,
            duplicateCount: dsExtracted.totalCommentLines,
            source: 'datascript',
          }
        }
        if (dsBlocks.some((b) => b.content.trim().length > 0)) {
          return {
            found: false,
            status: 'no-metadata',
            rawComment: null,
            state: null,
            hasDuplicates: false,
            duplicateCount: 0,
            source: 'datascript',
          }
        }
      }

      if (!page) {
        return {
          found: false,
          status: 'no-page',
          rawComment: null,
          state: null,
          hasDuplicates: false,
          duplicateCount: 0,
          source: null,
        }
      }

      if (treeList.length === 0 || !hasAnyNonEmptyContent(treeList)) {
        return {
          found: false,
          status: 'empty-page',
          rawComment: null,
          state: null,
          hasDuplicates: false,
          duplicateCount: 0,
          source: 'blocks-tree',
        }
      }

      return {
        found: false,
        status: 'no-metadata',
        rawComment: null,
        state: null,
        hasDuplicates: false,
        duplicateCount: 0,
        source: 'blocks-tree',
      }
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] failed reading [[Tasks]] metadata:', err)
      return {
        found: false,
        status: 'error',
        rawComment: null,
        state: null,
        hasDuplicates: false,
        duplicateCount: 0,
        source: null,
      }
    }
  }

  /**
   * Serializes `work` onto the single `[[Tasks]]` write queue, so every writer of
   * that page (`latm-state` here; later blocks such as `latm-hub-view`) runs one at a
   * time and never races on `createPage('Tasks')` / `getPageBlocksTree`. `work` is
   * skipped (resolving `undefined`) if a graph switch happened while it was queued,
   * and gets `isStale()` to re-check before each mutating editor call. A rejection
   * from `work` is returned to this caller only; the queue itself never stays rejected.
   */
  private enqueueTasksWrite<T>(work: (isStale: () => boolean) => Promise<T>): Promise<T | undefined> {
    const writeGen = this.generation
    const isStale = (): boolean => writeGen !== this.generation
    const run = this.writeQueue.then(() => (isStale() ? undefined : work(isStale)))
    this.writeQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  /**
   * Queues a read-and-merge write of `state` to `[[Tasks]]` and resolves with the
   * state actually written (null if the write was dropped by a graph switch, the
   * editor API is missing, or it failed). Right before writing, the `latm-state`
   * currently on the page is merged with `state` via `mergeGraphStateForWrite`, using
   * as base the state `state` was derived from:
   * - normally the last known disk state *at queue time*, so a write queued behind
   *   another one still sees that earlier write's merged-in external changes as
   *   changes rather than as local deletions;
   * - but if a write that was still pending at queue time has landed since, that
   *   write's sanitized *local* state. `state` builds on it, so anything it added and
   *   `state` removed (e.g. a `viewSorts` key pruned right after being added) is a
   *   local deletion, not an external addition to resurrect. Its merged-in external
   *   changes are on disk but not in its local state, so they still count as changes.
   */
  public async writeToTasksPage(
    state: GraphState,
    opts: WriteGraphStateOptions = {}
  ): Promise<GraphState | null> {
    const seq = ++this.writeSeq
    const queuedBase = this.lastKnownDiskState
    const landedSeqAtQueue = this.lastSuccessfulWrite?.seq ?? 0
    const written = await this.enqueueTasksWrite((isStale) => {
      // The queue is serial, so any write that landed since we were queued was
      // queued before us and pending at queue time.
      const landed = this.lastSuccessfulWrite
      const base = landed && landed.seq > landedSeqAtQueue ? landed.local : queuedBase
      return this.performWrite(seq, state, base, opts, isStale)
    })
    return written ?? null
  }

  /**
   * Reads `[[Tasks]]`, merges, and writes the result. Every `await` may span a graph
   * switch, so `isStale()` is re-checked before each mutating editor call; a stale
   * write returns without touching the page, the self-write suppression fields or
   * the merge base (which belong to the new graph after `reset()`).
   */
  private async performWrite(
    seq: number,
    state: GraphState,
    base: GraphState | null,
    opts: WriteGraphStateOptions,
    isStale: () => boolean
  ): Promise<GraphState | null> {
    const defaultHubGroupBy = opts.defaultHubGroupBy ?? 'project'
    if (isStale()) return null
    const editor = getEditorApi()
    if (!editor || typeof editor.getPage !== 'function') return null
    try {
      let page = await editor.getPage('Tasks')
      if (!page) {
        if (isStale()) return null
        page = await editor.createPage('Tasks', {}, { redirect: false, createFirstBlock: false })
      }
      if (!page || isStale()) return null

      const blocks = await editor.getPageBlocksTree(page.uuid)
      if (isStale()) return null
      const list = Array.isArray(blocks) ? (blocks as BlockEntity[]) : []
      const extracted = extractAllGraphStatesFromBlocks(list)

      const cleanLocal = sanitizeGraphState(state, defaultHubGroupBy)
      let finalState = cleanLocal
      if (extracted.matches.length > 0) {
        const diskState = mergeGraphStates(
          extracted.matches.map((m) => sanitizeGraphState(m.parsed, defaultHubGroupBy)),
          defaultHubGroupBy
        )
        finalState = mergeGraphStateForWrite(base, diskState, cleanLocal, defaultHubGroupBy)
      }
      const serialized = serializeGraphStateComment(finalState)

      // Armed before the first mutation: DB.onChanged may fire while it is in flight.
      this.lastWrittenComment = serialized
      this.lastWriteAt = Date.now()

      if (extracted.commentBlockUuids.length > 0) {
        const canonicalUuid = extracted.matches[0]?.blockUuid ?? extracted.commentBlockUuids[0]
        const canonicalBlock = this.findBlockByUuid(list, canonicalUuid)
        const existingContent = canonicalBlock?.content ?? ''
        const nextContent = replaceGraphStateInBlockContent(existingContent, serialized)
        if (nextContent !== existingContent) {
          await editor.updateBlock(canonicalUuid, nextContent)
        }

        for (const uuid of extracted.commentBlockUuids) {
          if (uuid === canonicalUuid) continue
          if (isStale()) return null
          const target = this.findBlockByUuid(list, uuid)
          const remaining = removeGraphStateFromBlockContent(target?.content ?? '')
          const hasChildren = Array.isArray(target?.children) && target.children.length > 0
          if (!remaining && !hasChildren && typeof editor.removeBlock === 'function') {
            await editor.removeBlock(uuid)
          } else {
            await editor.updateBlock(uuid, remaining)
          }
        }
      } else if (list.length > 0 && !list[0].content?.trim()) {
        await editor.updateBlock(list[0].uuid, serialized)
      } else {
        if (isStale()) return null
        await editor.appendBlockInPage(page.uuid, serialized)
      }

      if (isStale()) return null
      this.lastKnownDiskState = finalState
      this.lastSuccessfulWrite = { seq, local: cleanLocal }
      if (opts.onMerged && JSON.stringify(finalState) !== JSON.stringify(cleanLocal)) {
        opts.onMerged(finalState)
      }
      return finalState
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] failed writing [[Tasks]] metadata:', err)
      return null
    }
  }

  private findBlockByUuid(blocks: BlockEntity[], uuid: string): BlockEntity | null {
    for (const blk of blocks) {
      if (blk.uuid === uuid) return blk
      if (Array.isArray(blk.children) && blk.children.length > 0) {
        const found = this.findBlockByUuid(blk.children as BlockEntity[], uuid)
        if (found) return found
      }
    }
    return null
  }
}
