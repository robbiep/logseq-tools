import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { parseEntityPageName } from '../model/naming'
import { isAnyBlockActivelyEditing } from './editingState'
import { isGraphChangedError } from './graphChanged'
import type { GraphHydrationController } from './hydration'
import type { EntityMutations } from './mutations'
import type { PageIndex } from './pageIndex'
import type { TicketReconciler } from './reconcile'
import type { TaskManagerStore } from './store'
import type { TodoSyncManager } from './todoSync'
import { sameUuid } from './uuid'

/** Stage names passed to `onStageError`, in pipeline order. */
export type DbChangeStage =
  | 'hydrate'
  | 'resolve-pages'
  | 'tasks-state'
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
    | 'dropUnconfirmedWrites'
    | 'acceptContentSignature'
    | 'forgetContentBaselines'
    | 'hydrate'
    | 'batch'
  >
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

/** What the store knew about a page before the user's edit, to tell whether they changed its status. */
interface StatusBaseline {
  /** `undefined`: unknown, so no status change is recorded. */
  status: string | undefined
  /** The page's uuid at that time. A new one means its file changed outside Logseq (T-21294). */
  uuid: string | undefined
}

/**
 * An entity page whose `edited::` / `status-changed::` stamp (and status history entry) waits
 * because one of its changed blocks was being edited when its batch ran.
 */
interface DeferredEditedPage {
  pageName: string
  /** Status before the first deferred keystroke; never overwritten by partial statuses. */
  initial: StatusBaseline
  /** Changed blocks of the page seen while deferred; editing any of them keeps it deferred. */
  blockUuids: Set<string>
  /** Those whose latest change was not an undo/redo. None left: nothing to stamp any more. */
  editedUuids: Set<string>
}

/** Delay of the safety re-check scheduled when a page is first deferred (as `TicketReconciler`). */
const DEFER_FIRST_CHECK_MS = 450
/** Interval of the fast re-checks while a deferred page is still being edited. */
const DEFER_RECHECK_MS = 650
/**
 * Fast re-checks (at `DEFER_RECHECK_MS`) after the latest deferral; afterwards an idle focused
 * textarea is polled at the slower `DEFER_IDLE_RECHECK_MS`.
 */
const DEFER_MAX_RECHECKS = 20
/**
 * Slow re-check interval once the fast budget is spent. Never stops while a page is deferred:
 * Logseq OG leaves edit mode (Escape, clicking outside the editor) by unmounting the textarea,
 * which fires no `focusout`, and an unchanged block saves nothing, so no batch arrives either.
 * Without this a body edit followed by a pause longer than the fast budget was never stamped.
 * Each tick is a host DOM check (no IPC while the deferred block's textarea still has focus).
 */
const DEFER_IDLE_RECHECK_MS = 2000

type StageRunner = (stage: DbChangeStage, work: () => void | Promise<unknown>) => Promise<boolean>

interface DbChangeBatch {
  /** Page db ids whose names were not in the payload; resolved at the start of the batch. */
  pageIdBatch: number[]
  /** When each page id's latest change was received, for the own-write suppression check. */
  pageIdReceivedAt: Map<number, number>
  /** Page ids changed by at least one regular (non undo/redo) transaction. */
  editablePageIds: Set<number>
  /** Page ids changed by at least one undo/redo transaction. */
  historyPageIds: Set<number>
  pageBatch: string[]
  /** Page names (from the payload) changed by at least one undo/redo transaction. */
  historyPageBatch: string[]
  editedPageBatch: string[]
  /** Changed block uuids (lower-cased) per page name, where the payload carried the name. */
  pageBlocks: Map<string, string[]>
  /** Changed block uuids (lower-cased) per unresolved page db id. */
  pageIdBlocks: Map<number, string[]>
  blockBatch: BlockEntity[]
  /** Blocks changed by an undo/redo: reconciled only (DT-6). */
  historyBlocks: BlockEntity[]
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
 * - Mid-edit deferral: while a changed block of an entity page is being edited (see
 *   `editingState.ts`), its `touchEditedTimeIfNeeded` call is held in `deferredEditedPages`
 *   with the status from before the first keystroke. Once editing ends (`scheduleFlushDeferred`
 *   from `focusout` / route change, a periodic re-check, or the next batch) the page is stamped
 *   once, comparing that initial status with the settled one, so typing `status:: In Progress`
 *   records exactly one transition and an edit-and-revert records none.
 */
/** Page name carried by a pulled entity (`originalName`, falling back to `name`). */
/**
 * Whether a `DB.onChanged` payload's `txMeta` marks a Logseq undo or redo transaction.
 *
 * Logseq OG tags them `:undo? true` / `:redo? true` (`frontend.modules.editor.undo-redo`);
 * plugins receive tx-meta keys camel-cased, so the flags arrive as `'undo?'` / `'redo?'`
 * (`undo` / `redo` are accepted too, unverified in a running app). Every other transaction
 * clears Logseq's redo stack, so the plugin must never write in reaction to these.
 */
export function isHistoryTx(txMeta: unknown): boolean {
  if (!txMeta || typeof txMeta !== 'object') return false
  const meta = txMeta as Record<string, unknown>
  return meta['undo?'] === true || meta['redo?'] === true || meta.undo === true || meta.redo === true
}

/**
 * The db ids of the pages that blocks were moved away from in a transaction. Its `blocks` name only
 * the page a moved block is on now, so without this the page it left (e.g. one that lost its last
 * comment to a drag, or to the undo of one) would keep showing it.
 */
function pagesLeftIn(txData: unknown): number[] {
  if (!Array.isArray(txData)) return []
  const ids = new Set<number>()
  for (const datom of txData as unknown[]) {
    if (!Array.isArray(datom)) continue
    const [, attr, value, , added] = datom as unknown[]
    if (added !== false || typeof value !== 'number') continue
    // Logseq strips the namespace of `:block/page` for plugins.
    if (typeof attr === 'string' && /^(?::?block\/)?page$/.test(attr)) ids.add(value)
  }
  return Array.from(ids)
}

function nameOf(entity:{ originalName?: unknown; name?: unknown } | null | undefined): string | null {
  const name = entity?.originalName || entity?.name
  return typeof name === 'string' && name ? name : null
}

export class DbChangeProcessor {
  private readonly deps: DbChangeProcessorDeps
  private readonly debounceMs: number

  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly pendingPageIds = new Set<number>()
  /** `Date.now()` when each pending page id's latest change was received. */
  private readonly pendingPageIdReceivedAt = new Map<number, number>()
  /** Pending page ids changed by a regular transaction (see `enqueue`'s `fromHistory`). */
  private readonly pendingEditablePageIds = new Set<number>()
  /** Pending page ids / names changed by an undo/redo transaction (see `enqueue`). */
  private readonly pendingHistoryPageIds = new Set<number>()
  private readonly pendingHistoryPages = new Set<string>()
  private readonly pendingChangedPages = new Set<string>()
  private readonly pendingEditedPages = new Set<string>()
  /** Changed block uuids per page name, for the mid-edit check. */
  private readonly pendingPageBlocks = new Map<string, Set<string>>()
  /** Changed block uuids per page db id (resolved to a name at batch start). */
  private readonly pendingPageIdBlocks = new Map<number, Set<string>>()
  /** Latest version of each changed block, keyed by lower-cased uuid. */
  private readonly pendingChangedBlocks = new Map<string, BlockEntity>()
  private readonly pendingHistoryBlocks = new Map<string, BlockEntity>()
  private pendingTasksPageChanged = false

  /** Tail of the serialized batch chain; never rejects. */
  private queue: Promise<void> = Promise.resolve()
  /** Bumped by `resetForGraphChange()`; in-flight batches from an older generation stop. */
  private generation = 0
  private destroyed = false

  /** Edited-page stamps held while the user is typing, keyed by lower-case page name. */
  private readonly deferredEditedPages = new Map<string, DeferredEditedPage>()
  private deferredTimer: ReturnType<typeof setTimeout> | null = null
  private deferredRechecksLeft = DEFER_MAX_RECHECKS

  constructor(deps: DbChangeProcessorDeps) {
    this.deps = deps
    this.debounceMs = deps.debounceMs ?? 180
  }

  /**
   * Classify one `DB.onChanged` payload into the pending batch and (re)arm the debounce.
   *
   * `fromHistory` marks a Logseq undo/redo transaction (`isHistoryTx(txMeta)`, B2.6): its
   * pages are still refreshed, but it never stamps `edited::` / `status-changed::`, records a
   * status transition or syncs linked `TODO`s. Any such write would push a new entry onto
   * Logseq's undo stack, clearing its redo stack and recording the undone change as a new one.
   * Its blocks still go to the reconciler (DT-6, see `processBatch`).
   *
   * `txData`: the transaction's datoms, for the pages blocks were moved away from (`pagesLeftIn`).
   * Those are only refreshed, never stamped.
   */
  public enqueue(
    blocks: BlockEntity[] | null | undefined,
    opts: { fromHistory?: boolean; txData?: unknown } = {}
  ): void {
    if (this.destroyed) return
    const fromHistory = opts.fromHistory === true
    for (const pageId of pagesLeftIn(opts.txData)) {
      this.pendingPageIds.add(pageId)
      if (fromHistory) this.pendingHistoryPageIds.add(pageId)
    }
    if (Array.isArray(blocks)) {
      for (const blk of blocks) {
        if (!blk) continue
        const uuid = blk.uuid?.toLowerCase()
        if (uuid) {
          // Last writer wins per block (M-09): an undo right after an edit must not leave the
          // pre-undo block queued as a regular change (its todo sync would revert the undo),
          // and a plugin write right after an undo must not keep the block marked as history.
          if (fromHistory) {
            this.pendingChangedBlocks.delete(uuid)
            this.pendingHistoryBlocks.set(uuid, blk)
          } else {
            this.pendingHistoryBlocks.delete(uuid)
            this.pendingChangedBlocks.set(uuid, blk)
          }
        }
        const page = blk.page as { id?: unknown; originalName?: unknown; name?: unknown } | undefined
        const pageName =
          nameOf(page) ?? (page ? null : nameOf(blk as { originalName?: unknown; name?: unknown }))
        if (pageName) {
          // A block of a named page, or a page entity itself (pages have no `page`).
          if (page && uuid) addToSetMap(this.pendingPageBlocks, pageName, uuid)
          if (fromHistory) this.pendingHistoryPages.add(pageName)
          if (
            this.classifyPage(
              pageName,
              this.pendingChangedPages,
              fromHistory ? new Set() : this.pendingEditedPages
            )
          ) {
            this.pendingTasksPageChanged = true
          }
          continue
        }
        if (typeof page?.id === 'number') {
          this.pendingPageIds.add(page.id)
          this.pendingPageIdReceivedAt.set(page.id, Date.now())
          if (fromHistory) this.pendingHistoryPageIds.add(page.id)
          else this.pendingEditablePageIds.add(page.id)
          if (uuid) addToSetMap(this.pendingPageIdBlocks, page.id, uuid)
        }
        // Either `[[Tasks]]` metadata block (durable `latm-state` or Hub `latm-hub-view`).
        if (
          typeof blk.content === 'string' &&
          (blk.content.includes('latm-state:') || blk.content.includes('latm-hub-view:'))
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
      pageIdReceivedAt: new Map(this.pendingPageIdReceivedAt),
      editablePageIds: new Set(this.pendingEditablePageIds),
      historyPageIds: new Set(this.pendingHistoryPageIds),
      pageBatch: Array.from(this.pendingChangedPages),
      historyPageBatch: Array.from(this.pendingHistoryPages),
      editedPageBatch: Array.from(this.pendingEditedPages),
      pageBlocks: toArrayMap(this.pendingPageBlocks),
      pageIdBlocks: toArrayMap(this.pendingPageIdBlocks),
      blockBatch: Array.from(this.pendingChangedBlocks.values()),
      historyBlocks: Array.from(this.pendingHistoryBlocks.values()),
      shouldRefreshTasksState: this.pendingTasksPageChanged,
    }
    this.clearPending()

    const gen = this.generation
    this.queue = this.queue
      // One store notification per batch, however many pages it refreshes or stamps.
      .then(() => this.deps.store.batch(() => this.processBatch(batch, gen)))
      .catch(() => undefined)
    return this.queue
  }

  /**
   * Reads `pageNames` again because their files changed outside Logseq (T-21294,
   * `ExternalSyncController`; such changes never reach `enqueue`), with `hydrate` as one read of the
   * whole graph. Resolves whether that worked.
   *
   * Never stamps `edited::` / `status-changed::`: a page Logseq re-indexed (new uuid) has its
   * content accepted as is (U-7), and a stamp still deferred for it records no status change made
   * elsewhere. Runs in the same chain as the batches, after the user's own edits received so far, so
   * those are still compared with the state before them.
   */
  public refreshExternalPages(
    pageNames: string[],
    opts: { hydrate?: boolean } = {}
  ): Promise<boolean> {
    if (this.destroyed) return Promise.resolve(false)
    if (this.debounceTimer) void this.flush()
    const gen = this.generation
    const run = this.queue.then(() =>
      this.deps.store.batch(() => this.readExternalPages(pageNames, gen, opts.hydrate === true))
    )
    this.queue = run.then(
      () => undefined,
      () => undefined
    )
    return run.catch((err: unknown) => {
      // In the background and tried again: no toast.
      if (!isGraphChangedError(err)) {
        console.warn('[logseq-advanced-task-manager] reading externally changed pages failed:', err)
      }
      return false
    })
  }

  private async readExternalPages(
    pageNames: string[],
    gen: number,
    hydrate: boolean
  ): Promise<boolean> {
    const { store } = this.deps
    const epoch = store.graphEpoch
    const isStale = () => this.destroyed || this.generation !== gen || store.graphEpoch !== epoch
    if (isStale()) return false
    const uuidsBefore = new Map(
      pageNames.map((name) => [name, store.getEntityByPageName(name)?.uuid])
    )
    if (hydrate) {
      if (!(await store.hydrate()).ok || isStale()) return false
      // Only properties were read, not the content the baselines are about.
      store.forgetContentBaselines(pageNames)
    } else {
      await store.refreshPages(pageNames)
      if (isStale()) return false
    }
    for (const name of pageNames) {
      const entity = store.getEntityByPageName(name)
      if (!entity || sameUuid(entity.uuid, uuidsBefore.get(name))) continue
      const deferred = this.deferredEditedPages.get(name.toLowerCase())
      if (deferred) deferred.initial = { status: entity.status, uuid: entity.uuid }
      // Not while an edit of the user's waits to be judged: the page was read with it.
      else if (!hydrate && !this.debounceTimer) store.acceptContentSignature(name)
    }
    return true
  }

  /**
   * Re-check the deferred edited pages after `delayMs` (called on editor `focusout` and route
   * changes) and stamp those no longer being edited. Pages still being edited keep being
   * re-checked (fast, then slow) in case Logseq leaves edit mode without a `focusout`.
   */
  public scheduleFlushDeferred(delayMs = 220): void {
    if (this.destroyed || this.deferredEditedPages.size === 0) return
    this.deferredRechecksLeft = DEFER_MAX_RECHECKS
    if (this.deferredTimer) clearTimeout(this.deferredTimer)
    this.deferredTimer = setTimeout(() => {
      this.deferredTimer = null
      void this.flushDeferred()
    }, delayMs)
  }

  /**
   * Stamp every deferred page that is no longer being edited, after all earlier batches have
   * finished (same serialized chain). Never rejects.
   */
  public flushDeferred(): Promise<void> {
    if (this.destroyed) return this.queue
    const gen = this.generation
    this.queue = this.queue
      .then(() =>
        this.deps.store.batch(async () => {
          const { runStage } = this.createStageRunner(gen)
          await this.settleDeferredPages(new Set(), runStage)
        })
      )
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
    if (this.deferredTimer) {
      clearTimeout(this.deferredTimer)
      this.deferredTimer = null
    }
    this.deferredEditedPages.clear()
    this.clearPending()
  }

  /** Plugin unload: cancel pending work and stop an in-flight batch before its next stage. */
  public destroy(): void {
    this.destroyed = true
    this.resetForGraphChange()
  }

  private clearPending(): void {
    this.pendingPageIds.clear()
    this.pendingPageIdReceivedAt.clear()
    this.pendingEditablePageIds.clear()
    this.pendingHistoryPageIds.clear()
    this.pendingHistoryPages.clear()
    this.pendingChangedPages.clear()
    this.pendingEditedPages.clear()
    this.pendingPageBlocks.clear()
    this.pendingPageIdBlocks.clear()
    this.pendingChangedBlocks.clear()
    this.pendingHistoryBlocks.clear()
    this.pendingTasksPageChanged = false
  }

  /**
   * Adds an entity page to `changed` (and to `edited` unless the plugin's own write is
   * suppressed). Returns `true` for `[[Tasks]]`, whose state the caller must reload; other
   * pages are ignored. `receivedAt` is when the change arrived: suppression is judged then,
   * not when a backlogged batch gets to it (a long bulk edit's own writes would otherwise be
   * re-stamped as user edits once their suppression window closed).
   */
  private classifyPage(
    pageName: string,
    changed: Set<string>,
    edited: Set<string>,
    receivedAt = Date.now()
  ): boolean {
    const { store, mutations } = this.deps
    if (pageName.trim().toLowerCase() === 'tasks') return true
    if (parseEntityPageName(pageName)) {
      changed.add(pageName)
      if (store.hasHydratedGraph && !mutations.isEditedTouchSuppressed(pageName, receivedAt)) {
        edited.add(pageName)
      }
    }
    return false
  }

  /**
   * Stage runner bound to generation `gen` and the current `store.graphEpoch`: each stage
   * reports its own failure via `onStageError` and resolves `false` once the work is stale
   * (graph switch / destroy), telling the caller to stop.
   */
  private createStageRunner(gen: number): { runStage: StageRunner } {
    const { store } = this.deps
    const epoch = store.graphEpoch
    const isStale = () =>
      this.destroyed || this.generation !== gen || store.graphEpoch !== epoch
    const runStage: StageRunner = async (stage, work) => {
      if (isStale()) return false
      try {
        await work()
      } catch (err) {
        if (isGraphChangedError(err) || isStale()) return false
        this.deps.onStageError(stage, err)
      }
      return !isStale()
    }
    return { runStage }
  }

  private async processBatch(batch: DbChangeBatch, gen: number): Promise<void> {
    const { store, mutations, todoSync, reconciler, pageIndex, hydration, observer } = this.deps
    const { runStage } = this.createStageRunner(gen)

    const { pageIdBatch, blockBatch, historyBlocks } = batch
    // By lower-cased page name: one transaction can name a page `Tasks/(T-1) Foo` and the next, its
    // undo, `tasks/(t-1) foo`. A miss would stamp the undone edit, clearing Logseq's redo stack.
    const pageBlocks = new Map<string, Set<string>>()
    const addPageBlocks = (name: string, uuids: Iterable<string>) => {
      for (const uuid of uuids) addToSetMap(pageBlocks, name.toLowerCase(), uuid)
    }
    for (const [name, uuids] of batch.pageBlocks) addPageBlocks(name, uuids)

    if (
      !(await runStage('hydrate', () => {
        pageIndex.invalidate()
        if (!store.hasHydratedGraph) hydration.ensureHydrated('db-changed')
      }))
    ) {
      return
    }

    // Logseq OG sends `page: { id }` only, so blocks are attributed to their page here, possibly
    // long after the change (a fast bulk edit keeps re-arming the debounce, then lands as one
    // big batch). The edited-touch suppression check therefore uses each page id's receipt time.
    const changedPages = new Set(batch.pageBatch)
    const editedPages = new Set(batch.editedPageBatch)
    const historyPages = new Set(batch.historyPageBatch)
    let shouldRefreshTasksState = batch.shouldRefreshTasksState
    for (const pageId of pageIdBatch) {
      const ok = await runStage('resolve-pages', async () => {
        const name = await this.deps.resolvePageName(pageId)
        if (!name) return
        addPageBlocks(name, batch.pageIdBlocks.get(pageId) ?? [])
        const receivedAt = batch.pageIdReceivedAt.get(pageId)
        const edited = batch.editablePageIds.has(pageId) ? editedPages : new Set<string>()
        if (batch.historyPageIds.has(pageId)) historyPages.add(name)
        if (this.classifyPage(name, changedPages, edited, receivedAt)) {
          shouldRefreshTasksState = true
        }
      })
      if (!ok) return
    }
    // An edit undone before this batch ran leaves nothing to stamp, and the stamp would clear
    // Logseq's redo stack: a page stays edited only while one of its blocks last changed otherwise.
    const editedUuids = new Set(blockBatch.map((b) => b.uuid.toLowerCase()))
    const historyLower = new Set(Array.from(historyPages, (name) => name.toLowerCase()))
    const pageBatch = uniqueByLowerCase(changedPages)
    const editedPageBatch = uniqueByLowerCase(editedPages).filter((name) => {
      const lower = name.toLowerCase()
      if (!historyLower.has(lower)) return true
      return Array.from(pageBlocks.get(lower) ?? []).some((uuid) => editedUuids.has(uuid))
    })
    const editedLower = new Set(editedPageBatch.map((name) => name.toLowerCase()))
    for (const [lower, entry] of this.deferredEditedPages) {
      for (const { uuid } of historyBlocks) entry.editedUuids.delete(uuid.toLowerCase())
      // All undone: nothing left to wait for. Kept for a page also edited in this batch, which
      // still needs the status from before the first deferred keystroke.
      if (entry.editedUuids.size === 0 && !editedLower.has(lower)) {
        this.deferredEditedPages.delete(lower)
      }
    }

    if (shouldRefreshTasksState) {
      if (!(await runStage('tasks-state', () => store.refreshGraphStateFromTasksPage()))) return
    }

    // Snapshot statuses before `refreshPages` so hand-edited `status::` changes are detected.
    const statusBefore = new Map<string, StatusBaseline>()
    for (const pageName of editedPageBatch) {
      const entity = store.getEntityByPageName(pageName)
      statusBefore.set(pageName, { status: entity?.status, uuid: entity?.uuid })
    }

    if (pageBatch.length > 0) {
      // An undo/redo read is Logseq's current truth, never a stale read: it must replace the
      // plugin's own unconfirmed write of that page (B2.4 guard) right away, or the UI would
      // keep showing the undone change until the guard window ends.
      if (historyPages.size > 0) store.dropUnconfirmedWrites(historyPages)
      const refresh = () =>
        historyPages.size > 0
          ? store.refreshPages(pageBatch, { fromHistory: historyPages })
          : store.refreshPages(pageBatch)
      if (!(await runStage('refresh-pages', refresh))) return
      // U-7: content changed by something other than a user edit (the plugin's own writes,
      // undo/redo) becomes the new baseline, so only later user edits are judged against it.
      for (const pageName of pageBatch) {
        const lower = pageName.toLowerCase()
        if (!editedLower.has(lower) && !this.deferredEditedPages.has(lower)) {
          store.acceptContentSignature(pageName)
        }
      }
    }

    if (
      !(await this.processEditedPages(
        editedPageBatch,
        statusBefore,
        pageBlocks,
        editedUuids,
        runStage
      ))
    ) {
      return
    }

    if (blockBatch.length > 0) {
      const synced = await runStage('todo-sync', () =>
        todoSync.handleDbChangedBlocks(blockBatch, async (taskName, nextStatus, opts) => {
          await mutations.updateTaskFields(taskName, { status: nextStatus }, opts)
        })
      )
      if (!synced) return
    }

    // DT-6: undo/redo blocks are reconciled too, so undoing an inline link rename (the block is
    // back to `[[Tasks/(T-1) Alpha]]`) renames the task back. That rename clears Logseq's redo
    // stack (accepted trade-off).
    if (blockBatch.length > 0 || historyBlocks.length > 0) {
      const reconciled = await runStage('reconcile', () =>
        reconciler.handleChangedBlocks(
          historyBlocks.length > 0 ? [...blockBatch, ...historyBlocks] : blockBatch,
          this.deps.getHostDoc(),
          { historyUuids: historyBlocks.map((b) => b.uuid) }
        )
      )
      if (!reconciled) return
    }

    await runStage('scan', () => observer.scheduleScan(40))
  }

  /**
   * Stamp `edited::` (and `status-changed::` + status history when `status::` was hand-edited)
   * for each page edited in this batch, unless one of its changed blocks is being edited right
   * now: then the stamp is deferred (keeping the status from before the first deferred batch)
   * until editing ends. Deferred pages outside this batch whose editing has ended are stamped
   * too. Each page is isolated so one failure never blocks the rest.
   */
  private async processEditedPages(
    editedPageBatch: string[],
    statusBefore: Map<string, StatusBaseline>,
    pageBlocks: Map<string, Set<string>>,
    batchEditedUuids: ReadonlySet<string>,
    runStage: StageRunner
  ): Promise<boolean> {
    const handled = new Set<string>()
    let deferredNow = false
    for (const pageName of editedPageBatch) {
      const lower = pageName.toLowerCase()
      handled.add(lower)
      const ok = await runStage('touch-edited', async () => {
        const deferred = this.deferredEditedPages.get(lower)
        const blockUuids = new Set(deferred?.blockUuids)
        const editedUuids = new Set(deferred?.editedUuids)
        for (const uuid of pageBlocks.get(lower) ?? []) {
          blockUuids.add(uuid)
          if (batchEditedUuids.has(uuid)) editedUuids.add(uuid)
        }
        // The baseline is the status from before editing started, never a partial one.
        const initial = this.currentBaseline(
          pageName,
          deferred?.initial ?? statusBefore.get(pageName)
        )
        if (await isAnyBlockActivelyEditing(Array.from(blockUuids), this.deps.getHostDoc())) {
          this.deferredEditedPages.set(lower, {
            pageName,
            initial,
            blockUuids,
            editedUuids,
          })
          deferredNow = true
          return
        }
        this.deferredEditedPages.delete(lower)
        await this.touchSettledPage(pageName, initial)
      })
      if (!ok) return false
    }

    if (!(await this.settleDeferredPages(handled, runStage))) return false
    if (deferredNow) this.armDeferredRecheck(DEFER_FIRST_CHECK_MS, true)
    return true
  }

  /**
   * Stamp each deferred page (except `skip`, lower-case names already handled by the caller)
   * that is no longer being edited, after re-reading it so the comparison uses the settled
   * status. Pages still being edited stay deferred and get another re-check. A page whose deferred
   * edits were all undone is dropped without a stamp, which would clear Logseq's redo stack.
   */
  private async settleDeferredPages(skip: Set<string>, runStage: StageRunner): Promise<boolean> {
    for (const [lower, entry] of Array.from(this.deferredEditedPages)) {
      if (skip.has(lower)) continue
      if (await isAnyBlockActivelyEditing(Array.from(entry.blockUuids), this.deps.getHostDoc())) {
        continue
      }
      // A graph switch clears the map; skip entries dropped while awaiting.
      if (this.deferredEditedPages.get(lower) !== entry) continue
      this.deferredEditedPages.delete(lower)
      if (entry.editedUuids.size === 0) continue
      if (!(await runStage('refresh-pages', () => this.deps.store.refreshPages([entry.pageName])))) {
        return false
      }
      const ok = await runStage('touch-edited', () =>
        this.touchSettledPage(entry.pageName, this.currentBaseline(entry.pageName, entry.initial))
      )
      if (!ok) return false
    }
    if (this.deferredEditedPages.size > 0) this.armDeferredRecheck(DEFER_RECHECK_MS, false)
    return true
  }

  /**
   * `baseline`, with its status unknown if the page was re-indexed since (T-21294): its file changed
   * outside Logseq too, so another status now is no proof that the user changed it.
   */
  private currentBaseline(pageName: string, baseline: StatusBaseline | undefined): StatusBaseline {
    const uuid = this.deps.store.getEntityByPageName(pageName)?.uuid
    if (baseline && (!uuid || !baseline.uuid || sameUuid(uuid, baseline.uuid))) return baseline
    return { status: undefined, uuid }
  }

  /** Stamp `pageName`, passing the baseline as `previousStatus` only if the status changed. */
  private touchSettledPage(
    pageName: string,
    { status: baselineStatus }: StatusBaseline
  ): Promise<unknown> {
    const nextStatus = this.deps.store.getEntityByPageName(pageName)?.status
    return this.deps.mutations.touchEditedTimeIfNeeded(pageName, {
      previousStatus:
        baselineStatus !== undefined && nextStatus !== undefined && baselineStatus !== nextStatus
          ? baselineStatus
          : null,
    })
  }

  /**
   * Arm a re-check of the deferred pages unless one is already armed. A fresh deferral resets
   * the fast budget; otherwise each re-check spends one, and once it is spent the pages are
   * re-checked at the slow `DEFER_IDLE_RECHECK_MS` until editing ends (or `focusout`, a route
   * change, or the next batch settles them sooner).
   */
  private armDeferredRecheck(delayMs: number, resetBudget: boolean): void {
    if (this.destroyed) return
    if (resetBudget) {
      // A new deferral restarts the re-check cycle, replacing any armed re-check.
      if (this.deferredTimer) clearTimeout(this.deferredTimer)
      this.deferredTimer = null
      this.deferredRechecksLeft = DEFER_MAX_RECHECKS
    } else if (this.deferredTimer) {
      return
    } else if (this.deferredRechecksLeft <= 0) {
      delayMs = DEFER_IDLE_RECHECK_MS
    } else {
      this.deferredRechecksLeft -= 1
    }
    this.deferredTimer = setTimeout(() => {
      this.deferredTimer = null
      void this.flushDeferred()
    }, delayMs)
  }
}

function addToSetMap<K>(map: Map<K, Set<string>>, key: K, value: string): void {
  let set = map.get(key)
  if (!set) {
    set = new Set()
    map.set(key, set)
  }
  set.add(value)
}

/** `names` without those that differ only in case from an earlier one. */
function uniqueByLowerCase(names: Iterable<string>): string[] {
  const byLower = new Map<string, string>()
  for (const name of names) {
    const lower = name.toLowerCase()
    if (!byLower.has(lower)) byLower.set(lower, name)
  }
  return Array.from(byLower.values())
}

function toArrayMap<K>(map: Map<K, Set<string>>): Map<K, string[]> {
  return new Map(Array.from(map, ([key, set]) => [key, Array.from(set)]))
}
