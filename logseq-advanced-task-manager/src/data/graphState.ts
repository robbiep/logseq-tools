import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import {
  extractAllGraphStatesFromBlocks,
  mergeGraphStates,
  removeGraphStateFromBlockContent,
  replaceGraphStateInBlockContent,
  sanitizeGraphState,
  serializeGraphStateComment,
} from '../model/graphState'
import type { GraphState, HubGroupBy } from '../model/types'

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

function normalizeUuid(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>
    if (typeof obj.$uuid$ === 'string') return obj.$uuid$
    if (typeof obj.uuid === 'string') return obj.uuid
  }
  return raw != null ? String(raw) : ''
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

  public reset(): void {
    this.generation++
    this.lastWrittenComment = null
    this.lastWriteAt = 0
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
    await this.writeQueue.catch(() => undefined)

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

  public writeToTasksPage(state: GraphState): Promise<void> {
    const serialized = serializeGraphStateComment(state)
    const writeGen = this.generation
    this.lastWrittenComment = serialized
    this.lastWriteAt = Date.now()

    this.writeQueue = this.writeQueue
      .catch(() => undefined)
      .then(() => this.performWrite(serialized, writeGen))
    return this.writeQueue
  }

  /**
   * Writes `serialized` to `[[Tasks]]`. Every `await` may span a graph switch, so
   * the generation is re-checked before each mutating editor call; a stale write
   * returns without touching the page or the self-write suppression fields
   * (which belong to the new graph after `reset()`).
   */
  private async performWrite(serialized: string, writeGen: number): Promise<void> {
    const isStale = (): boolean => writeGen !== this.generation
    if (isStale()) return
    const editor = getEditorApi()
    if (!editor || typeof editor.getPage !== 'function') return
    try {
      let page = await editor.getPage('Tasks')
      if (!page) {
        if (isStale()) return
        page = await editor.createPage('Tasks', {}, { redirect: false, createFirstBlock: false })
      }
      if (!page || isStale()) return

      const blocks = await editor.getPageBlocksTree(page.uuid)
      if (isStale()) return
      const list = Array.isArray(blocks) ? (blocks as BlockEntity[]) : []
      const extracted = extractAllGraphStatesFromBlocks(list)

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
          if (isStale()) return
          const target = this.findBlockByUuid(list, uuid)
          const remaining = removeGraphStateFromBlockContent(target?.content ?? '')
          const hasChildren = Array.isArray(target?.children) && target.children.length > 0
          if (!remaining && !hasChildren && typeof editor.removeBlock === 'function') {
            await editor.removeBlock(uuid)
          } else {
            await editor.updateBlock(uuid, remaining)
          }
        }
        return
      }

      if (list.length > 0 && !list[0].content?.trim()) {
        await editor.updateBlock(list[0].uuid, serialized)
        return
      }

      if (isStale()) return

      await editor.appendBlockInPage(page.uuid, serialized)
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] failed writing [[Tasks]] metadata:', err)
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
