import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import {
  appendStatusTransition,
  extractStatusHistoriesFromBlocks,
  normalizeTicketKey,
  serializeStatusHistoryComment,
  statusHistoriesEqual,
  type StatusTransition,
} from '../model/statusHistory'
import { queryTasksBlocksViaDatascript } from './graphState'

function getEditorApi(): typeof logseq.Editor | null {
  try {
    const ls = (globalThis as { logseq?: { Editor?: typeof logseq.Editor } }).logseq
    return ls?.Editor ?? null
  } catch {
    return null
  }
}

async function readTasksPageBlocks(): Promise<Array<{ uuid?: unknown; content?: unknown; children?: unknown }> | null> {
  const editor = getEditorApi()
  if (!editor || typeof editor.getPage !== 'function') return null
  const page = await editor.getPage('Tasks')
  if (page && typeof editor.getPageBlocksTree === 'function') {
    const tree = await editor.getPageBlocksTree(page.uuid)
    if (Array.isArray(tree) && tree.length > 0) return tree as BlockEntity[]
  }
  // The blocks tree can be empty before Logseq has loaded the page; fall back to Datalog.
  const ds = await queryTasksBlocksViaDatascript()
  if (ds) return ds
  return page ? [] : null
}

/**
 * In-memory cache + persistence of per-entity status transition history, stored as one
 * `<!-- latm-status-history: ... -->` block per entity on the [[Tasks]] page.
 */
export class StatusHistoryStore {
  private byTicket = new Map<string, StatusTransition[]>()
  private writeQueue: Promise<void> = Promise.resolve()
  /** Ticket IDs changed locally while a load was in flight (their cache value wins). */
  private dirtyDuringLoad: Set<string> | null = null
  private loadsInFlight = 0
  /** Bumped on graph change so writes queued for the previous graph are dropped. */
  private generation = 0
  private onChange: () => void

  constructor(onChange: () => void) {
    this.onChange = onChange
  }

  public get(ticketId: string): StatusTransition[] {
    return this.byTicket.get(normalizeTicketKey(ticketId)) ?? []
  }

  public reset(): void {
    this.byTicket.clear()
    this.generation++
  }

  /** Re-read all history blocks from [[Tasks]]. Returns true when the cache changed. */
  public async load(): Promise<boolean> {
    // Track local changes from the very start, including ones made while queued writes drain.
    const dirty = this.dirtyDuringLoad ?? new Set<string>()
    this.dirtyDuringLoad = dirty
    this.loadsInFlight++
    const generation = this.generation
    let blocks: Awaited<ReturnType<typeof readTasksPageBlocks>>
    try {
      await this.writeQueue.catch(() => undefined)
      blocks = await readTasksPageBlocks()
    } catch (err) {
      console.warn('[logseq-advanced-task-manager] failed reading status history:', err)
      blocks = null
    } finally {
      this.loadsInFlight--
      if (this.loadsInFlight === 0 && this.dirtyDuringLoad === dirty) this.dirtyDuringLoad = null
    }
    if (!blocks || generation !== this.generation) return false

    const next = extractStatusHistoriesFromBlocks(blocks).byTicket
    for (const id of dirty) {
      const local = this.byTicket.get(id)
      if (local) next.set(id, local)
      else next.delete(id)
    }

    let changed = next.size !== this.byTicket.size
    if (!changed) {
      for (const [id, entries] of next) {
        if (!statusHistoriesEqual(entries, this.byTicket.get(id))) {
          changed = true
          break
        }
      }
    }
    if (!changed) return false
    this.byTicket = next
    this.onChange()
    return true
  }

  /** Append a transition locally (immediately visible) and persist it. */
  public record(ticketId: string, transition: StatusTransition): Promise<void> {
    const id = normalizeTicketKey(ticketId)
    this.byTicket.set(id, appendStatusTransition(this.get(id), transition))
    this.dirtyDuringLoad?.add(id)
    return this.enqueueWrite(id)
  }

  /** Drop an entity's history (e.g. after the entity is deleted). */
  public remove(ticketId: string): Promise<void> {
    const id = normalizeTicketKey(ticketId)
    if (!this.byTicket.delete(id)) return Promise.resolve()
    this.dirtyDuringLoad?.add(id)
    return this.enqueueWrite(id)
  }

  private enqueueWrite(id: string): Promise<void> {
    const generation = this.generation
    this.writeQueue = this.writeQueue
      .catch(() => undefined)
      .then(() => this.performWrite(id, generation))
    return this.writeQueue
  }

  private async performWrite(id: string, generation: number): Promise<void> {
    const editor = getEditorApi()
    if (!editor || typeof editor.getPage !== 'function') return
    const stale = () => generation !== this.generation
    try {
      if (stale()) return
      let page = await editor.getPage('Tasks')
      if (stale()) return
      // The cache may have changed again since this write was queued: always write the latest.
      const entries = this.byTicket.get(id) ?? []
      if (!page) {
        if (entries.length === 0) return
        page = await editor.createPage('Tasks', {}, { redirect: false, createFirstBlock: false })
      }
      if (!page) return

      const tree = await editor.getPageBlocksTree(page.uuid)
      if (stale()) return
      const list = Array.isArray(tree) ? (tree as BlockEntity[]) : []
      const uuids = extractStatusHistoriesFromBlocks(list).blockUuidsByTicket.get(id) ?? []

      if (entries.length === 0) {
        for (const uuid of uuids) await editor.removeBlock(uuid)
        return
      }

      const serialized = serializeStatusHistoryComment({ ticketId: id, entries })
      const [canonical, ...duplicates] = uuids
      if (canonical) {
        const existing = findBlock(list, canonical)
        if ((existing?.content ?? '').trim() !== serialized) {
          await editor.updateBlock(canonical, serialized)
        }
        for (const uuid of duplicates) await editor.removeBlock(uuid)
        return
      }
      await editor.appendBlockInPage(page.uuid, serialized)
    } catch (err) {
      console.warn(`[logseq-advanced-task-manager] failed writing status history for ${id}:`, err)
    }
  }
}

function findBlock(blocks: BlockEntity[], uuid: string): BlockEntity | null {
  for (const blk of blocks) {
    if (blk.uuid === uuid) return blk
    if (Array.isArray(blk.children) && blk.children.length > 0) {
      const found = findBlock(blk.children as BlockEntity[], uuid)
      if (found) return found
    }
  }
  return null
}
