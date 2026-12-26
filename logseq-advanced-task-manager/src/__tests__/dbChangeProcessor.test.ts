import type { BlockEntity } from '@logseq/libs/dist/LSPlugin'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DbChangeProcessor,
  type DbChangeProcessorDeps,
  type DbChangeStage,
} from '../data/dbChangeProcessor'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { TicketReconciler } from '../data/reconcile'
import { TaskManagerStore, type HydrateResult } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import type { EntityRecord } from '../model/types'
import { createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const TASK_A = 'Tasks/(T-1) Alpha'
const TASK_B = 'Tasks/(T-2) Beta'

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function block(uuid: string, pageName: string | null, content = 'text'): BlockEntity {
  return {
    uuid,
    content,
    page: pageName ? { originalName: pageName, name: pageName.toLowerCase() } : undefined,
  } as unknown as BlockEntity
}

/**
 * The payload shape Logseq OG actually sends: blocks are `(d/pull db '[*] id)` results whose
 * `page` is only `{ id }` (see `PAGE_IDS` for the ids `resolvePageName` knows).
 */
function ogBlock(uuid: string, pageId: number, content = 'text'): BlockEntity {
  return { uuid, content, page: { id: pageId } } as unknown as BlockEntity
}

const PAGE_IDS = new Map<number, string>([
  [10, 'Tasks'],
  [11, TASK_A],
  [12, TASK_B],
  [13, 'Journal page'],
])

/** `store.batch` stand-in: runs `fn` directly (notifications are not modelled here). */
function passThroughBatch<T>(fn: () => Promise<T>): Promise<T> {
  return fn()
}

/** Plain-object deps that record every stage call (in order) into `log`. */
function createHarness(opts: { debounceMs?: number } = {}) {
  const log: string[] = []
  const entities = new Map<string, EntityRecord>([
    [TASK_A.toLowerCase(), createTaskRecord({ numericId: 1, title: 'Alpha', status: 'Todo' })],
    [TASK_B.toLowerCase(), createTaskRecord({ numericId: 2, title: 'Beta', status: 'Todo' })],
  ])
  const stageErrors: Array<{ stage: DbChangeStage; err: unknown }> = []

  const store = {
    hasHydratedGraph: true,
    graphEpoch: 0,
    getEntityByPageName: vi.fn((name: string | null | undefined) =>
      name ? (entities.get(name.toLowerCase()) ?? null) : null
    ),
    refreshGraphStateFromTasksPage: vi.fn(async () => {
      log.push('tasks-state')
      return true
    }),
    refreshPages: vi.fn(async (names: string[]) => {
      log.push(`refresh:${names.join(',')}`)
    }),
    dropUnconfirmedWrites: vi.fn((names: Iterable<string>) => {
      log.push(`drop-unconfirmed:${Array.from(names).join(',')}`)
    }),
    acceptContentSignature: vi.fn((_name: string) => {}),
    forgetContentBaselines: vi.fn((_names: Iterable<string>) => {}),
    hydrate: vi.fn(async (): Promise<HydrateResult> => {
      throw new Error('not expected')
    }),
    batch: passThroughBatch,
  }
  const mutations = {
    isEditedTouchSuppressed: vi.fn((_name: string, _at?: number) => false),
    touchEditedTimeIfNeeded: vi.fn(
      async (name: string, _opts?: { previousStatus?: string | null }) => {
        log.push(`touch:${name}`)
        return true
      }
    ),
    updateTaskFields: vi.fn(async () => {}),
  }
  const todoSync = {
    handleDbChangedBlocks: vi.fn(async (blocks: BlockEntity[]) => {
      log.push(`todo-sync:${blocks.map((b) => b.uuid).join(',')}`)
    }),
  }
  const reconciler = {
    handleChangedBlocks: vi.fn(
      async (blocks: BlockEntity[], _doc?: Document | null, _opts?: { historyUuids?: string[] }) => {
        log.push(`reconcile:${blocks.map((b) => b.uuid).join(',')}`)
      }
    ),
  }
  const pageIndex = { invalidate: vi.fn(() => log.push('invalidate')) }
  const hydration = { ensureHydrated: vi.fn() }
  const observer = { scheduleScan: vi.fn(() => log.push('scan')) }
  const resolvePageName = vi.fn(async (pageId: number) => PAGE_IDS.get(pageId) ?? null)

  const deps: DbChangeProcessorDeps = {
    store,
    mutations,
    todoSync,
    reconciler,
    pageIndex,
    hydration,
    observer,
    resolvePageName,
    getHostDoc: () => document,
    onStageError: (stage, err) => stageErrors.push({ stage, err }),
    debounceMs: opts.debounceMs ?? 180,
  }
  const processor = new DbChangeProcessor(deps)
  return {
    processor,
    log,
    entities,
    stageErrors,
    store,
    mutations,
    todoSync,
    reconciler,
    hydration,
    observer,
    resolvePageName,
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('DbChangeProcessor', () => {
  it('runs batches strictly one at a time in FIFO order', async () => {
    const h = createHarness()
    const gate = deferred()
    h.store.refreshPages.mockImplementationOnce(async (names: string[]) => {
      h.log.push(`refresh-start:${names.join(',')}`)
      await gate.promise
      h.log.push(`refresh-end:${names.join(',')}`)
    })

    h.processor.enqueue([block('a1', TASK_A)])
    const first = h.processor.flush()
    await Promise.resolve()
    h.processor.enqueue([block('b1', TASK_B)])
    const second = h.processor.flush()

    await new Promise((r) => setTimeout(r, 0))
    expect(h.log).toContain(`refresh-start:${TASK_A}`)
    expect(h.log).not.toContain(`refresh:${TASK_B}`)
    expect(h.store.refreshPages).toHaveBeenCalledTimes(1)

    gate.resolve()
    await first
    await second

    const firstScan = h.log.indexOf('scan')
    expect(h.log.indexOf(`refresh-end:${TASK_A}`)).toBeLessThan(firstScan)
    expect(firstScan).toBeLessThan(h.log.indexOf(`refresh:${TASK_B}`))
    expect(h.observer.scheduleScan).toHaveBeenCalledTimes(2)
  })

  it('coalesces rapid enqueues into one batch, deduping pages and keeping the latest block', async () => {
    vi.useFakeTimers()
    const h = createHarness({ debounceMs: 180 })

    h.processor.enqueue([block('a1', TASK_A, 'old')])
    vi.advanceTimersByTime(100)
    h.processor.enqueue([block('a1', TASK_A, 'new'), block('b1', TASK_B)])
    vi.advanceTimersByTime(100)
    expect(h.store.refreshPages).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(80)

    expect(h.store.refreshPages).toHaveBeenCalledTimes(1)
    expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A, TASK_B])
    expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledTimes(2)
    const blocks = h.todoSync.handleDbChangedBlocks.mock.calls[0]?.[0] ?? []
    expect(blocks.map((b) => [b.uuid, b.content])).toEqual([
      ['a1', 'new'],
      ['b1', 'text'],
    ])
    expect(h.reconciler.handleChangedBlocks).toHaveBeenCalledWith(blocks, document, {
      historyUuids: [],
    })
  })

  it('classifies [[Tasks]], metadata comments, and suppressed edits', async () => {
    const h = createHarness()
    h.mutations.isEditedTouchSuppressed.mockImplementation((name: string) => name === TASK_B)

    h.processor.enqueue([
      block('t1', 'Tasks'),
      block('a1', TASK_A),
      block('b1', TASK_B),
      block('x1', 'Some other page'),
    ])
    await h.processor.flush()

    expect(h.store.refreshGraphStateFromTasksPage).toHaveBeenCalledTimes(1)
    expect(h.log.filter((l) => l === 'tasks-state')).toEqual(['tasks-state'])
    expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A, TASK_B])
    expect(h.mutations.touchEditedTimeIfNeeded.mock.calls.map((c) => c[0])).toEqual([TASK_A])

    const h2 = createHarness()
    h2.processor.enqueue([block('m1', null, '<!-- latm-state: {} -->')])
    await h2.processor.flush()
    expect(h2.store.refreshGraphStateFromTasksPage).toHaveBeenCalledTimes(1)
    expect(h2.store.refreshPages).not.toHaveBeenCalled()

    // The separate, debounced Hub view block (S3.3) hot-reloads [[Tasks]] state too.
    const hHub = createHarness()
    hHub.processor.enqueue([block('hv1', null, '<!-- latm-hub-view: {"v":1} -->')])
    await hHub.processor.flush()
    expect(hHub.store.refreshGraphStateFromTasksPage).toHaveBeenCalledTimes(1)
    expect(hHub.store.refreshPages).not.toHaveBeenCalled()

    // Per-entity metadata lives in each entity's Block 1: a page-less `latm` comment never marks
    // [[Tasks]] as changed.
    const h3 = createHarness()
    h3.processor.enqueue([block('m2', null, '<!-- latm: {"v":1,"history":[]} -->')])
    await h3.processor.flush()
    expect(h3.store.refreshGraphStateFromTasksPage).not.toHaveBeenCalled()
  })

  describe('undo/redo transactions (B2.2)', () => {
    it('refreshes pages but never stamps, syncs TODOs or reconciles for an undo', async () => {
      const h = createHarness()
      h.processor.enqueue([block('a1', TASK_A), ogBlock('b1', 12), block('t1', 'Tasks')], {
        fromHistory: true,
      })
      await h.processor.flush()
      expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A, TASK_B], expect.anything())
      expect(h.store.refreshGraphStateFromTasksPage).toHaveBeenCalledTimes(1)
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      expect(h.todoSync.handleDbChangedBlocks).not.toHaveBeenCalled()
      // U-7: undone content becomes the content baseline.
      expect(h.store.acceptContentSignature.mock.calls.map((c) => c[0])).toEqual([TASK_A, TASK_B])
    })

    it('lets an undo/redo read replace the plugin\'s unconfirmed write (B2.4 guard) before refreshing', async () => {
      const h = createHarness()
      h.processor.enqueue([block('a1', TASK_A), ogBlock('b1', 12)], { fromHistory: true })
      h.processor.enqueue([ogBlock('c1', 13)])
      await h.processor.flush()
      // Named and id-only undo pages alike; the regular page keeps its guard.
      expect(h.store.dropUnconfirmedWrites).toHaveBeenCalledTimes(1)
      expect(Array.from(h.store.dropUnconfirmedWrites.mock.calls[0][0]).sort()).toEqual([TASK_A, TASK_B].sort())
      expect(h.log.indexOf(`drop-unconfirmed:${TASK_A},${TASK_B}`)).toBeLessThan(
        h.log.findIndex((l) => l.startsWith('refresh:'))
      )

      // A regular batch never drops the guard.
      const h2 = createHarness()
      h2.processor.enqueue([block('a1', TASK_A)])
      await h2.processor.flush()
      expect(h2.store.dropUnconfirmedWrites).not.toHaveBeenCalled()
    })

    it('reconciles undo/redo blocks (DT-6) without any other write', async () => {
      const h = createHarness()
      // `Cmd+Z` after an inline rename restores a journal block's link to the old page name.
      h.processor.enqueue([ogBlock('j1', 13, `Work on [[${TASK_A}]]`)], { fromHistory: true })
      h.processor.enqueue([ogBlock('j2', 13)])
      await h.processor.flush()
      expect(h.reconciler.handleChangedBlocks).toHaveBeenCalledTimes(1)
      const [blocks, , opts] = h.reconciler.handleChangedBlocks.mock.calls[0]
      expect(blocks.map((b) => b.uuid)).toEqual(['j2', 'j1'])
      expect(opts).toEqual({ historyUuids: ['j1'] })
      // TODO sync only sees the regular change.
      expect(h.todoSync.handleDbChangedBlocks.mock.calls[0]?.[0].map((b) => b.uuid)).toEqual(['j2'])
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
    })

    it('M-09: an edit undone within the debounce never reaches todo sync', async () => {
      const h = createHarness()
      h.processor.enqueue([ogBlock('t1', 11, 'DONE Ship it')])
      h.processor.enqueue([ogBlock('t1', 11, 'TODO Ship it')], { fromHistory: true })
      await h.processor.flush()
      expect(h.todoSync.handleDbChangedBlocks).not.toHaveBeenCalled()
      const [blocks, , opts] = h.reconciler.handleChangedBlocks.mock.calls[0] ?? []
      expect(blocks?.map((b) => b.content)).toEqual(['TODO Ship it'])
      expect(opts).toEqual({ historyUuids: ['t1'] })
    })

    it('M-09: a regular change after an undo of the same block is no longer history', async () => {
      const h = createHarness()
      h.processor.enqueue([ogBlock('t1', 11, `Work on [[${TASK_A}]]`)], { fromHistory: true })
      h.processor.enqueue([ogBlock('t1', 11, `Work on [[${TASK_A}]] now`)])
      await h.processor.flush()
      const [blocks, , opts] = h.reconciler.handleChangedBlocks.mock.calls[0] ?? []
      expect(blocks?.map((b) => b.uuid)).toEqual(['t1'])
      expect(opts).toEqual({ historyUuids: [] })
      expect(h.todoSync.handleDbChangedBlocks.mock.calls[0]?.[0].map((b) => b.uuid)).toEqual(['t1'])
    })

    it.each([
      ['under another casing', block('a1', TASK_A), block('A1', TASK_A.toLowerCase())],
      [
        'reported for the page only',
        { originalName: TASK_A } as unknown as BlockEntity,
        { originalName: TASK_A } as unknown as BlockEntity,
      ],
    ])('never stamps an edit whose undo is %s', async (_name, edit, undone) => {
      const h = createHarness()
      h.processor.enqueue([edit])
      h.processor.enqueue([undone], { fromHistory: true })
      await h.processor.flush()
      expect(h.store.refreshPages).toHaveBeenCalledTimes(1)
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      expect(h.store.acceptContentSignature).toHaveBeenCalledTimes(1)
    })

    it('still stamps a page that also had a regular change in the same batch', async () => {
      const h = createHarness()
      h.processor.enqueue([ogBlock('a1', 11)], { fromHistory: true })
      h.processor.enqueue([ogBlock('a2', 11), ogBlock('b1', 12)])
      h.processor.enqueue([ogBlock('b2', 12)], { fromHistory: true })
      await h.processor.flush()
      expect(h.mutations.touchEditedTimeIfNeeded.mock.calls.map((c) => c[0])).toEqual([
        TASK_A,
        TASK_B,
      ])
      const blocks = h.todoSync.handleDbChangedBlocks.mock.calls[0]?.[0] ?? []
      expect(blocks.map((b) => b.uuid)).toEqual(['a2', 'b1'])
    })
  })

  describe('Logseq OG payloads (page as { id } only)', () => {
    it('resolves page ids so a hand-edited status:: refreshes the task and stamps edited', async () => {
      const h = createHarness()
      h.store.refreshPages.mockImplementationOnce(async () => {
        h.entities.set(
          TASK_A.toLowerCase(),
          createTaskRecord({ numericId: 1, title: 'Alpha', status: 'Done' })
        )
      })

      h.processor.enqueue([
        ogBlock('a1', 11, 'status:: Done'),
        ogBlock('a2', 11),
        ogBlock('j1', 13),
      ])
      await h.processor.flush()

      // One lookup per distinct page id, not per block.
      expect(h.resolvePageName.mock.calls.map((c) => c[0])).toEqual([11, 13])
      expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A])
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: 'Todo',
      })
      expect(h.store.refreshGraphStateFromTasksPage).not.toHaveBeenCalled()
    })

    it('reloads [[Tasks]] state when a block resolves to the Tasks page', async () => {
      const h = createHarness()
      h.processor.enqueue([ogBlock('t1', 10)])
      await h.processor.flush()
      expect(h.store.refreshGraphStateFromTasksPage).toHaveBeenCalledTimes(1)
      expect(h.store.refreshPages).not.toHaveBeenCalled()
    })

    it('skips the edited stamp for pages whose self-write is suppressed', async () => {
      const h = createHarness()
      h.mutations.isEditedTouchSuppressed.mockImplementation((name: string) => name === TASK_A)
      h.processor.enqueue([ogBlock('a1', 11), ogBlock('b1', 12)])
      await h.processor.flush()
      expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A, TASK_B])
      expect(h.mutations.touchEditedTimeIfNeeded.mock.calls.map((c) => c[0])).toEqual([TASK_B])
      // U-7: the own write becomes the content baseline; the user-edited page is judged instead.
      expect(h.store.acceptContentSignature.mock.calls.map((c) => c[0])).toEqual([TASK_A])
    })

    it('judges own-write suppression at receipt time, not when a backlog is processed', async () => {
      vi.useFakeTimers()
      const h = createHarness()
      // The plugin's own write to Task A: suppressed for changes received until `windowEnd`.
      const windowEnd = Date.now() + 2000
      h.mutations.isEditedTouchSuppressed.mockImplementation(
        (name: string, at = Date.now()) => name === TASK_A && at <= windowEnd
      )
      h.processor.enqueue([ogBlock('a1', 11)])
      // A long bulk edit keeps the processor busy past the window before it gets to the batch.
      vi.advanceTimersByTime(5000)
      await h.processor.flush()

      expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A])
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      const [, at] = h.mutations.isEditedTouchSuppressed.mock.calls[0] ?? []
      expect(at).toBeLessThanOrEqual(windowEnd)
    })

    it('classifies a page entity in the payload by its own name', async () => {
      const h = createHarness()
      const pageEntity = { uuid: 'page-a', name: TASK_A.toLowerCase(), originalName: TASK_A }
      h.processor.enqueue([pageEntity as unknown as BlockEntity])
      await h.processor.flush()
      expect(h.resolvePageName).not.toHaveBeenCalled()
      expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A])
    })

    it('reports a failed page lookup and still processes the other pages', async () => {
      const h = createHarness()
      const boom = new Error('getPage failed')
      h.resolvePageName.mockRejectedValueOnce(boom)
      h.processor.enqueue([ogBlock('a1', 11), ogBlock('b1', 12)])
      await h.processor.flush()
      expect(h.stageErrors).toEqual([{ stage: 'resolve-pages', err: boom }])
      expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_B])
      expect(h.observer.scheduleScan).toHaveBeenCalled()
    })
  })

  it('requests hydration when the graph is not hydrated yet, without queueing edited pages', async () => {
    const h = createHarness()
    h.store.hasHydratedGraph = false
    h.processor.enqueue([block('a1', TASK_A)])
    await h.processor.flush()
    expect(h.hydration.ensureHydrated).toHaveBeenCalledWith('db-changed')
    expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A])
    expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
  })

  describe('per-stage error isolation', () => {
    it('keeps running after the [[Tasks]] state refresh rejects', async () => {
      const h = createHarness()
      const boom = new Error('tasks read failed')
      h.store.refreshGraphStateFromTasksPage.mockRejectedValueOnce(boom)

      h.processor.enqueue([block('t1', 'Tasks'), block('a1', TASK_A)])
      await h.processor.flush()

      expect(h.stageErrors).toEqual([{ stage: 'tasks-state', err: boom }])
      expect(h.store.refreshPages).toHaveBeenCalled()
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalled()
      expect(h.todoSync.handleDbChangedBlocks).toHaveBeenCalled()
      expect(h.reconciler.handleChangedBlocks).toHaveBeenCalled()
      expect(h.observer.scheduleScan).toHaveBeenCalledWith(40)
    })

    it('touches later pages when one touchEditedTimeIfNeeded fails', async () => {
      const h = createHarness()
      const boom = new Error('touch failed')
      h.mutations.touchEditedTimeIfNeeded.mockRejectedValueOnce(boom)

      h.processor.enqueue([block('a1', TASK_A), block('b1', TASK_B)])
      await h.processor.flush()

      expect(h.stageErrors).toEqual([{ stage: 'touch-edited', err: boom }])
      expect(h.mutations.touchEditedTimeIfNeeded.mock.calls.map((c) => c[0])).toEqual([
        TASK_A,
        TASK_B,
      ])
      expect(h.todoSync.handleDbChangedBlocks).toHaveBeenCalled()
      expect(h.reconciler.handleChangedBlocks).toHaveBeenCalled()
      expect(h.observer.scheduleScan).toHaveBeenCalled()
    })

    it('still reconciles and rescans when todoSync throws', async () => {
      const h = createHarness()
      const boom = new Error('sync failed')
      h.todoSync.handleDbChangedBlocks.mockRejectedValueOnce(boom)

      h.processor.enqueue([block('a1', TASK_A)])
      await h.processor.flush()

      expect(h.stageErrors).toEqual([{ stage: 'todo-sync', err: boom }])
      expect(h.reconciler.handleChangedBlocks).toHaveBeenCalled()
      expect(h.observer.scheduleScan).toHaveBeenCalled()
    })

    it('does not poison the queue after a failing batch', async () => {
      const h = createHarness()
      h.store.refreshPages.mockRejectedValueOnce(new Error('refresh failed'))
      h.processor.enqueue([block('a1', TASK_A)])
      await h.processor.flush()
      h.processor.enqueue([block('b1', TASK_B)])
      await h.processor.flush()
      expect(h.store.refreshPages).toHaveBeenLastCalledWith([TASK_B])
      expect(h.observer.scheduleScan).toHaveBeenCalledTimes(2)
    })
  })

  it('passes previousStatus only when refreshPages changed the status', async () => {
    const h = createHarness()
    h.store.refreshPages.mockImplementationOnce(async () => {
      h.entities.set(
        TASK_A.toLowerCase(),
        createTaskRecord({ numericId: 1, title: 'Alpha', status: 'Done' })
      )
    })

    h.processor.enqueue([block('a1', TASK_A), block('b1', TASK_B)])
    await h.processor.flush()

    expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
      previousStatus: 'Todo',
    })
    expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_B, {
      previousStatus: null,
    })
  })

  describe('graph switch & destroy', () => {
    it('cancels a pending debounced batch on resetForGraphChange()', async () => {
      vi.useFakeTimers()
      const h = createHarness()
      h.processor.enqueue([block('a1', TASK_A)])
      h.processor.resetForGraphChange()
      await vi.advanceTimersByTimeAsync(500)
      expect(h.store.refreshPages).not.toHaveBeenCalled()
      expect(h.observer.scheduleScan).not.toHaveBeenCalled()

      // A flush after the reset has nothing left from the old graph.
      await h.processor.flush()
      expect(h.store.refreshPages).not.toHaveBeenCalled()
    })

    it.each([
      ['graphEpoch change', (h: ReturnType<typeof createHarness>) => (h.store.graphEpoch += 1)],
      ['resetForGraphChange()', (h: ReturnType<typeof createHarness>) =>
        h.processor.resetForGraphChange()],
      ['destroy()', (h: ReturnType<typeof createHarness>) => h.processor.destroy()],
    ])('aborts remaining stages after a mid-batch %s', async (_label, interrupt) => {
      const h = createHarness()
      const gate = deferred()
      h.store.refreshPages.mockImplementationOnce(async () => {
        await gate.promise
      })

      h.processor.enqueue([block('a1', TASK_A)])
      const run = h.processor.flush()
      await new Promise((r) => setTimeout(r, 0))
      expect(h.store.refreshPages).toHaveBeenCalled()

      interrupt(h)
      gate.resolve()
      await run

      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      expect(h.todoSync.handleDbChangedBlocks).not.toHaveBeenCalled()
      expect(h.reconciler.handleChangedBlocks).not.toHaveBeenCalled()
      expect(h.observer.scheduleScan).not.toHaveBeenCalled()
      expect(h.stageErrors).toEqual([])
    })

    it('stops silently on GraphChangedError without reporting it', async () => {
      const h = createHarness()
      h.store.refreshPages.mockRejectedValueOnce(new GraphChangedError())
      h.processor.enqueue([block('a1', TASK_A)])
      await h.processor.flush()
      expect(h.stageErrors).toEqual([])
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      expect(h.observer.scheduleScan).not.toHaveBeenCalled()
    })

    it('ignores enqueue() after destroy()', async () => {
      vi.useFakeTimers()
      const h = createHarness()
      h.processor.destroy()
      h.processor.enqueue([block('a1', TASK_A)])
      await vi.advanceTimersByTimeAsync(500)
      await h.processor.flush()
      expect(h.store.refreshPages).not.toHaveBeenCalled()
    })
  })

  describe('mid-edit Block 1 deferral', () => {
    let fake: FakeLogseq
    let restore: () => void

    function setup() {
      vi.useFakeTimers()
      fake = createFakeLogseq()
      restore = installFakeLogseq(fake)
      return createHarness()
    }

    afterEach(() => restore?.())

    /** One `DB.onChanged` batch for Task A's Block 1 whose refresh leaves `status`. */
    const typeStatus = (h: ReturnType<typeof createHarness>, status: string) =>
      typeStatusOf('a1', h, status)
    /** The same for another changed block of the page. */
    async function typeStatusOf(uuid: string, h: ReturnType<typeof createHarness>, status: string) {
      h.store.refreshPages.mockImplementationOnce(async () => {
        h.entities.set(
          TASK_A.toLowerCase(),
          createTaskRecord({ numericId: 1, title: 'Alpha', status })
        )
      })
      h.processor.enqueue([ogBlock(uuid, 11, `status:: ${status}`)])
      await h.processor.flush()
    }

    it('does not stamp edited:: or record history while Block 1 is being edited', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'

      await typeStatus(h, 'In')

      expect(h.store.refreshPages).toHaveBeenCalledWith([TASK_A])
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      // Later stages still run.
      expect(h.reconciler.handleChangedBlocks).toHaveBeenCalled()
      expect(h.observer.scheduleScan).toHaveBeenCalled()
    })

    it('defers while a host editor textarea for the block has focus', async () => {
      const h = setup()
      const blockEl = document.createElement('div')
      blockEl.setAttribute('blockid', 'a1')
      blockEl.innerHTML = '<div class="editor-wrapper"><textarea></textarea></div>'
      document.body.appendChild(blockEl)
      blockEl.querySelector('textarea')!.focus()
      try {
        await typeStatus(h, 'In')
        expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      } finally {
        blockEl.remove()
      }
      h.processor.scheduleFlushDeferred(220)
      await vi.advanceTimersByTimeAsync(220)
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledTimes(1)
    })

    it('records one transition from the pre-edit status after a multi-keystroke edit', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'

      await typeStatus(h, 'In')
      await typeStatus(h, 'In Prog')
      await typeStatus(h, 'In Progress')
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()

      fake.state.editingBlockUuid = null
      h.processor.scheduleFlushDeferred(220)
      await vi.advanceTimersByTimeAsync(220)

      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledTimes(1)
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: 'Todo',
      })
      expect(h.entities.get(TASK_A.toLowerCase())?.status).toBe('In Progress')
      // The settled page is re-read before comparing.
      expect(h.store.refreshPages).toHaveBeenCalledTimes(4)
    })

    it('records no transition when the edit is reverted before leaving the block', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'

      await typeStatus(h, 'In')
      await typeStatus(h, 'Todo')

      fake.state.editingBlockUuid = null
      h.processor.scheduleFlushDeferred(220)
      await vi.advanceTimersByTimeAsync(220)

      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledTimes(1)
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: null,
      })
    })

    it('forgets a deferred edit once it is undone, although the block is still being edited', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'
      await typeStatus(h, 'In')
      h.processor.enqueue([ogBlock('A1', 11)], { fromHistory: true })
      await h.processor.flush()
      // The undone content is the baseline for later edits (U-7), and nothing is left to wait for.
      expect(h.store.acceptContentSignature.mock.calls).toEqual([[TASK_A]])
      await vi.advanceTimersByTimeAsync(1000)
      expect(vi.getTimerCount()).toBe(0)
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
    })

    it('records no transition for an undone status when another block is edited in that batch', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'
      await typeStatus(h, 'In')
      fake.state.editingBlockUuid = null
      h.processor.enqueue([ogBlock('a1', 11, 'status:: Todo')], { fromHistory: true })
      await typeStatusOf('a2', h, 'Todo')
      expect(h.mutations.touchEditedTimeIfNeeded.mock.calls).toEqual([[TASK_A, { previousStatus: null }]])
    })

    it('settles a deferred page on the next batch once editing has ended', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'
      await typeStatus(h, 'Done')

      fake.state.editingBlockUuid = null
      h.processor.enqueue([ogBlock('b1', 12)])
      await h.processor.flush()

      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: 'Todo',
      })
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_B, {
        previousStatus: null,
      })
    })

    it('does not defer pages whose changed blocks are not being edited', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'b1'
      await typeStatus(h, 'Done')
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: 'Todo',
      })
    })

    it('re-checks fast, then slowly, while the block stays focused', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'
      await typeStatus(h, 'Done')
      const callsAfterBatch = fake.Editor.checkEditing.mock.calls.length

      // Fast budget: at most 20 re-checks at 650ms (plus the first one at 450ms).
      await vi.advanceTimersByTimeAsync(450 + 20 * 650)
      const fast = fake.Editor.checkEditing.mock.calls.length - callsAfterBatch
      expect(fast).toBeGreaterThan(0)
      expect(fast).toBeLessThanOrEqual(21)
      // Then one slow re-check every 2s, never stopping while the page is deferred.
      await vi.advanceTimersByTimeAsync(20_000)
      const slow = fake.Editor.checkEditing.mock.calls.length - callsAfterBatch - fast
      expect(slow).toBeGreaterThanOrEqual(9)
      expect(slow).toBeLessThanOrEqual(11)
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()

      // A later focusout still settles it.
      fake.state.editingBlockUuid = null
      h.processor.scheduleFlushDeferred(220)
      await vi.advanceTimersByTimeAsync(220)
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: 'Todo',
      })
    })

    it('stamps a Block 2+ body edit once editing ends after a long pause, with no focusout or batch', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a2'
      h.processor.enqueue([ogBlock('a2', 11, 'Some body notes')])
      await h.processor.flush()
      h.processor.enqueue([ogBlock('a2', 11, 'Some body notes, more')])
      await h.processor.flush()
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()

      // The user pauses well past the fast re-check budget, then presses Escape: Logseq
      // unmounts the textarea (no focusout) and saves nothing (no batch).
      await vi.advanceTimersByTimeAsync(60_000)
      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
      fake.state.editingBlockUuid = null
      await vi.advanceTimersByTimeAsync(2_000)

      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledTimes(1)
      // Body edits never stamp status-changed:: (no previous status passed).
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: null,
      })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledTimes(1)
    })

    it('settles via the safety re-check when editing ends without a focusout', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'
      await typeStatus(h, 'Done')

      fake.state.editingBlockUuid = null
      await vi.advanceTimersByTimeAsync(450)
      expect(h.mutations.touchEditedTimeIfNeeded).toHaveBeenCalledWith(TASK_A, {
        previousStatus: 'Todo',
      })
    })

    it('drops deferred pages on resetForGraphChange()', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'
      await typeStatus(h, 'Done')

      h.processor.resetForGraphChange()
      fake.state.editingBlockUuid = null
      h.processor.scheduleFlushDeferred(220)
      await vi.advanceTimersByTimeAsync(5_000)
      await h.processor.flushDeferred()

      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
    })

    it('drops deferred pages on destroy()', async () => {
      const h = setup()
      fake.state.editingBlockUuid = 'a1'
      await typeStatus(h, 'Done')

      h.processor.destroy()
      fake.state.editingBlockUuid = null
      await vi.advanceTimersByTimeAsync(5_000)

      expect(h.mutations.touchEditedTimeIfNeeded).not.toHaveBeenCalled()
    })
  })

  describe('real Block 1 property and note undo/redo', () => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it('reverts and reapplies a real Block 1 status edit and ignores Block 2 note undo with zero write-backs', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 11, 4, 9, 0))
      const fake = createFakeLogseq({ pages: [{ name: 'Some note', blocks: ['hello'] }] })
      const restore = installFakeLogseq(fake)
      try {
        const store = new TaskManagerStore()
        await store.hydrate()
        store.dateFormat = 'yyyy-MM-dd'
        const todoSync = new TodoSyncManager(store)
        const mutations = new EntityMutations(store, todoSync)
        const reconciler = new TicketReconciler(store, mutations, { showToast: vi.fn() })
        const processor = new DbChangeProcessor({
          store,
          mutations,
          todoSync,
          reconciler,
          pageIndex: { invalidate: vi.fn() },
          hydration: { ensureHydrated: vi.fn() },
          observer: { scheduleScan: vi.fn() },
          resolvePageName: async (id) => {
            const p = await fake.Editor.getPage(id)
            return p?.originalName || p?.name || null
          },
          getHostDoc: () => null,
          onStageError: (stage, err) => {
            throw new Error(`Unexpected DbChangeProcessor error in ${stage}: ${String(err)}`)
          },
          debounceMs: 0,
        })

        await mutations.createTask({ title: 'Alpha' })
        const initial = store.getTask(TASK_A)!
        const initialBlock1 = fake.inspect.contents(TASK_A)[0]
        const block1Uuid = fake.inspect.blocks(TASK_A)[0].uuid
        const block2Uuid = fake.inspect.blocks(TASK_A)[1].uuid

        vi.setSystemTime(new Date(2026, 11, 5, 14, 30))
        await mutations.updateTaskFields(TASK_A, { status: 'In Progress' }, { syncTodos: false })
        const edited = store.getTask(TASK_A)!
        const editedBlock1 = fake.inspect.contents(TASK_A)[0]
        expect(edited.status).toBe('In Progress')
        expect(edited.editedAt).not.toBe(initial.editedAt)
        expect(edited.statusChangedAt).not.toBe(initial.statusChangedAt)
        expect(edited.statusHistory).toHaveLength(2)

        // Undo Block 1 through DbChangeProcessor ({ fromHistory: true }).
        await fake.Editor.updateBlock(block1Uuid, initialBlock1)
        fake.Editor.updateBlock.mockClear()
        processor.enqueue([fake.inspect.blocks(TASK_A)[0]], { fromHistory: true })
        await processor.flush()

        expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
        const undone = store.getTask(TASK_A)!
        expect(undone.status).toBe(initial.status)
        expect(undone.editedAt).toBe(initial.editedAt)
        expect(undone.statusChangedAt).toBe(initial.statusChangedAt)
        expect(undone.statusHistory).toEqual(initial.statusHistory)

        // Redo Block 1 through DbChangeProcessor ({ fromHistory: true }).
        await fake.Editor.updateBlock(block1Uuid, editedBlock1)
        fake.Editor.updateBlock.mockClear()
        processor.enqueue([fake.inspect.blocks(TASK_A)[0]], { fromHistory: true })
        await processor.flush()

        expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
        const redone = store.getTask(TASK_A)!
        expect(redone.status).toBe('In Progress')
        expect(redone.editedAt).toBe(edited.editedAt)
        expect(redone.statusChangedAt).toBe(edited.statusChangedAt)
        expect(redone.statusHistory).toEqual(edited.statusHistory)

        // Undo / redo of a Block 2 note edit must not write back Block 1 or bump edited::.
        vi.setSystemTime(new Date(2026, 11, 6, 10, 0))
        await fake.Editor.updateBlock(block2Uuid, 'Edited body note')
        await fake.Editor.updateBlock(block2Uuid, '')
        fake.Editor.updateBlock.mockClear()
        processor.enqueue([fake.inspect.blocks(TASK_A)[1]], { fromHistory: true })
        await processor.flush()

        expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
        expect(store.getTask(TASK_A)!.editedAt).toBe(edited.editedAt)
      } finally {
        restore()
      }
    })
  })
})
