import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { parseEntityPageName } from '../model/naming'
import { isGraphChangedError } from './graphChanged'
import type { GraphHydrationController } from './hydration'
import type { EntityMutations } from './mutations'
import type { PageIndex } from './pageIndex'
import type { TicketReconciler } from './reconcile'
import type { StatusHistoryStore } from './statusHistory'
import type { TaskManagerStore } from './store'
import type { TodoSyncManager } from './todoSync'

/** Stage names passed to `onStageError`, in pipeline order. */
export type DbChangeStage =
  | 'hydrate'
  | 'resolve-pages'
  | 'tasks-state'
  | 'status-history'
  | 'refresh-pages'
  | 'touch-edited'
  | 'todo-sync'
  | 'reconcile'
  | 'scan'

/**
 * Narrow, injectable dependencies of `DbChangeProcessor` (plain objects satisfy them, so
 * tests need no casts). `main.ts` passes the real store, mutations, managers and observer.
 */
export interface DbChangeProcessorDeps {
  store: Pick<
    TaskManagerStore,
    | 'hasHydratedGraph'
    | 'graphEpoch'
    | 'getEntityByPageName'
    | 'refreshGraphStateFromTasksPage'
    | 'refreshPages'
  > & { statusHistory: Pick<StatusHistoryStore, 'load'> }
  mutations: Pick<
    EntityMutations,
    'isEditedTouchSuppressed' | 'touchEditedTimeIfNeeded' | 'updateTaskFields'
  >
  todoSync: Pick<TodoSyncManager, 'handleDbChangedBlocks'>
  reconciler: Pick<TicketReconciler, 'handleChangedBlocks'>
  pageIndex: Pick<PageIndex, 'invalidate'>
  hydration: Pick<GraphHydrationController, 'ensureHydrated'>
  observer: { scheduleScan(delayMs?: number): void }
  /**
   * Resolves a page db id to its name (`originalName`, falling back to `name`), or `null` when
   * the page no longer exists. Needed because Logseq OG's `DB.onChanged` blocks are raw
   * `(d/pull db '[*] id)` results whose `page` is only `{ id }`.
   */
  resolvePageName: (pageId: number) => Promise<string | null>
  /** Host document passed through to `reconciler.handleChangedBlocks`. */
  getHostDoc: () => Document | null
  /**
   * Called with each stage's real failure. Never called for a `GraphChangedError` or once the
   * batch is stale (graph switch / destroy): those stop the batch silently.
   */
  onStageError: (stage: DbChangeStage, err: unknown) => void
  /** Debounce window coalescing `DB.onChanged` bursts into one batch. Default `180`. */
  debounceMs?: number
}

interface DbChangeBatch {
  /** Page db ids whose names were not in the payload; resolved at the start of the batch. */
  pageIdBatch: number[]
  pageBatch: string[]
  editedPageBatch: string[]
  blockBatch: BlockEntity[]
  shouldRefreshTasksState: boolean
}

/**
 * Debounced, strictly serialized handler for `logseq.DB.onChanged`.
 *
 * - `enqueue()` classifies changed blocks into pending sets and (re)arms the debounce timer.
 * - When it fires, `flush()` drains the pending sets into one batch and appends it to a single
 *   promise chain, so batches run one at a time in FIFO order and never overlap (a batch that
 *   is still awaiting IPC can't race the next one's `statusBefore` snapshot or writes).
 * - Each stage is isolated: a failure is reported via `onStageError` and later stages still
 *   run, so e.g. a broken `[[Tasks]]` read never skips `refreshPages` or the DOM rescan.
 * - `resetForGraphChange()` / `destroy()` drop pending work and make an in-flight batch stop
 *   before its next stage; a moved `store.graphEpoch` does the same.
 */
/** Page name carried by a pulled entity (`originalName`, falling back to `name`). */
function nameOf(entity: { originalName?: unknown; name?: unknown } | null | undefined): string | null {
  const name = entity?.originalName || entity?.name
  return typeof name === 'string' && name ? name : null
}

export class DbChangeProcessor {
  private readonly deps: DbChangeProcessorDeps
  private readonly debounceMs: number

  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly pendingPageIds = new Set<number>()
  private readonly pendingChangedPages = new Set<string>()
  private readonly pendingEditedPages = new Set<string>()
  /** Latest version of each changed block, keyed by uuid. */
  private readonly pendingChangedBlocks = new Map<string, BlockEntity>()
  private pendingTasksPageChanged = false

  /** Tail of the serialized batch chain; never rejects. */
  private queue: Promise<void> = Promise.resolve()
  /** Bumped by `resetForGraphChange()`; in-flight batches from an older generation stop. */
  private generation = 0
  private destroyed = false

  constructor(deps: DbChangeProcessorDeps) {
    this.deps = deps
    this.debounceMs = deps.debounceMs ?? 180
  }

  /** Classify one `DB.onChanged` payload into the pending batch and (re)arm the debounce. */
  public enqueue(blocks: BlockEntity[] | null | undefined): void {
    if (this.destroyed) return
    if (Array.isArray(blocks)) {
      for (const blk of blocks) {
        if (!blk) continue
        if (blk.uuid) this.pendingChangedBlocks.set(blk.uuid, blk)
        const page = blk.page as { id?: unknown; originalName?: unknown; name?: unknown } | undefined
        const pageName =
          nameOf(page) ?? (page ? null : nameOf(blk as { originalName?: unknown; name?: unknown }))
        if (pageName) {
          // A block of a named page, or a page entity itself (pages have no `page`).
          if (this.classifyPage(pageName, this.pendingChangedPages, this.pendingEditedPages)) {
            this.pendingTasksPageChanged = true
          }
          continue
        }
        if (typeof page?.id === 'number') this.pendingPageIds.add(page.id)
        if (
          typeof blk.content === 'string' &&
          (blk.content.includes('latm-state:') || blk.content.includes('latm-status-history:'))
        ) {
          this.pendingTasksPageChanged = true
        }
      }
    }

    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.flush()
    }, this.debounceMs)
  }

  /**
   * Drain the pending changes into a batch and run it after every earlier batch has finished.
   * Resolves once that batch is done; never rejects (stage errors go to `onStageError`).
   */
  public flush(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.destroyed) return this.queue

    const batch: DbChangeBatch = {
      pageIdBatch: Array.from(this.pendingPageIds),
      pageBatch: Array.from(this.pendingChangedPages),
      editedPageBatch: Array.from(this.pendingEditedPages),
      blockBatch: Array.from(this.pendingChangedBlocks.values()),
      shouldRefreshTasksState: this.pendingTasksPageChanged,
    }
    this.clearPending()

    const gen = this.generation
    this.queue = this.queue
      .then(() => this.processBatch(batch, gen))
      .catch(() => undefined)
    return this.queue
  }

  /** Drop pending changes and stop in-flight batches: they belong to the previous graph. */
  public resetForGraphChange(): void {
    this.generation += 1
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    this.clearPending()
  }

  /** Plugin unload: cancel pending work and stop an in-flight batch before its next stage. */
  public destroy(): void {
    this.destroyed = true
    this.resetForGraphChange()
  }

  private clearPending(): void {
    this.pendingPageIds.clear()
    this.pendingChangedPages.clear()
    this.pendingEditedPages.clear()
    this.pendingChangedBlocks.clear()
    this.pendingTasksPageChanged = false
  }

  /**
   * Adds an entity page to `changed` (and to `edited` unless the plugin's own write is
   * suppressed). Returns `true` for `[[Tasks]]`, whose state the caller must reload; other
   * pages are ignored.
   */
  private classifyPage(pageName: string, changed: Set<string>, edited: Set<string>): boolean {
    const { store, mutations } = this.deps
    if (pageName.trim().toLowerCase() === 'tasks') return true
    if (parseEntityPageName(pageName)) {
      changed.add(pageName)
      if (store.hasHydratedGraph && !mutations.isEditedTouchSuppressed(pageName)) {
        edited.add(pageName)
      }
    }
    return false
  }

  private async processBatch(batch: DbChangeBatch, gen: number): Promise<void> {
    const { store, mutations, todoSync, reconciler, pageIndex, hydration, observer } = this.deps
    const epoch = store.graphEpoch
    const isStale = () =>
      this.destroyed || this.generation !== gen || store.graphEpoch !== epoch

    /** Runs one stage; returns `false` when the batch must stop (stale graph / destroyed). */
    const runStage = async (
      stage: DbChangeStage,
      work: () => void | Promise<unknown>
    ): Promise<boolean> => {
      if (isStale()) return false
      try {
        await work()
      } catch (err) {
        if (isGraphChangedError(err) || isStale()) return false
        this.deps.onStageError(stage, err)
      }
      return !isStale()
    }

    const { pageIdBatch, blockBatch } = batch

    if (
      !(await runStage('hydrate', () => {
        pageIndex.invalidate()
        if (!store.hasHydratedGraph) hydration.ensureHydrated('db-changed')
      }))
    ) {
      return
    }

    // Logseq OG sends `page: { id }` only, so blocks are attributed to their page here. The
    // edited-touch suppression check therefore runs ~debounceMs after the change, well inside
    // the plugin's self-write suppression window.
    const changedPages = new Set(batch.pageBatch)
    const editedPages = new Set(batch.editedPageBatch)
    let shouldRefreshTasksState = batch.shouldRefreshTasksState
    for (const pageId of pageIdBatch) {
      const ok = await runStage('resolve-pages', async () => {
        const name = await this.deps.resolvePageName(pageId)
        if (name && this.classifyPage(name, changedPages, editedPages)) {
          shouldRefreshTasksState = true
        }
      })
      if (!ok) return
    }
    const pageBatch = Array.from(changedPages)
    const editedPageBatch = Array.from(editedPages)

    if (shouldRefreshTasksState) {
      // Separate stages so a failed `[[Tasks]]` state read still reloads status history.
      if (!(await runStage('tasks-state', () => store.refreshGraphStateFromTasksPage()))) return
      if (!(await runStage('status-history', () => store.statusHistory.load()))) return
    }

    // Snapshot statuses before `refreshPages` so hand-edited `status::` changes are detected.
    const statusBefore = new Map<string, string | undefined>()
    for (const pageName of editedPageBatch) {
      statusBefore.set(pageName, store.getEntityByPageName(pageName)?.status)
    }

    if (pageBatch.length > 0) {
      if (!(await runStage('refresh-pages', () => store.refreshPages(pageBatch)))) return
    }

    if (!(await this.processEditedPages(editedPageBatch, statusBefore, runStage))) return

    if (blockBatch.length > 0) {
      const synced = await runStage('todo-sync', () =>
        todoSync.handleDbChangedBlocks(blockBatch, async (taskName, nextStatus, opts) => {
          await mutations.updateTaskFields(taskName, { status: nextStatus }, opts)
        })
      )
      if (!synced) return
      const reconciled = await runStage('reconcile', () =>
        reconciler.handleChangedBlocks(blockBatch, this.deps.getHostDoc())
      )
      if (!reconciled) return
    }

    await runStage('scan', () => observer.scheduleScan(40))
  }

  /**
   * Stamp `edited::` (and `status-changed::` + status history when `status::` was hand-edited)
   * for each page edited in this batch. Each page is isolated so one failure never blocks the
   * rest. Kept separate so active-editing deferral can be added here without touching the queue.
   */
  private async processEditedPages(
    editedPageBatch: string[],
    statusBefore: Map<string, string | undefined>,
    runStage: (stage: DbChangeStage, work: () => Promise<unknown>) => Promise<boolean>
  ): Promise<boolean> {
    const { store, mutations } = this.deps
    for (const pageName of editedPageBatch) {
      const ok = await runStage('touch-edited', () => {
        const prevStatus = statusBefore.get(pageName)
        const nextStatus = store.getEntityByPageName(pageName)?.status
        return mutations.touchEditedTimeIfNeeded(pageName, {
          previousStatus:
            prevStatus !== undefined && nextStatus !== undefined && prevStatus !== nextStatus
              ? prevStatus
              : null,
        })
      })
      if (!ok) return false
    }
    return true
  }
}
