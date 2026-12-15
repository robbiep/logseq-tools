import { afterEach, describe, expect, it, vi } from 'vitest'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { PageViewsManager } from '../host/pageViews'
import {
  createEmptyGraphState,
  parseGraphStateComment,
  serializeGraphStateComment,
  presetViewSortKey,
  projectViewSortKey,
  sanitizeGraphState,
  taskViewSortKey,
} from '../model/graphState'
import { parseBlock1Meta } from '../model/latmBlock1'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { parseHubViewStateComment } from '../model/hubViewState'
import { createSavedViewFromState, sanitizeHubViewState } from '../model/views'
import { DEFAULT_SETTINGS } from '../model/workflows'
import {
  createFakeLogseq,
  installFakeLogseq,
  type FakeLogseq,
  type FakePageSeed,
} from './helpers/logseqFake'
import { createMockUiContext } from './helpers/factories'

/** Lets fire-and-forget status-history / graph-state writes drain. */
const flush = () => new Promise((r) => setTimeout(r, 10))
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A non-entity page so hydration sees a non-empty graph and marks the store hydrated. */
const NOTE_PAGE = { name: 'Some note', uuid: 'page-note', blocks: ['hello'] }

/** Makes every `createPage` call wait `ms` before running, widening any allocation race. */
function slowCreatePage(fake: FakeLogseq, ms = 5): void {
  const real = fake.Editor.createPage.getMockImplementation()!
  fake.Editor.createPage.mockImplementation(async (...args) => {
    await delay(ms)
    return real(...args)
  })
}

function ticketIdsOf(fake: FakeLogseq, prefix: 'Tasks/' | 'Projects/'): string[] {
  return fake.inspect
    .pageNames()
    .filter((n) => n.startsWith(prefix))
    .map((n) => /\(([TP]-\d+)\)/.exec(n)?.[1] ?? '')
    .sort()
}

describe('EntityMutations creation lock', () => {
  let restore: (() => void) | null = null

  afterEach(async () => {
    await flush()
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  async function setup(
    pages: FakePageSeed[],
    opts: { hydrate?: boolean } = {}
  ): Promise<{ fake: FakeLogseq; store: TaskManagerStore; mutations: EntityMutations }> {
    const fake = createFakeLogseq({ pages })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    if (opts.hydrate !== false) await store.hydrate()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    return { fake, store, mutations }
  }

  it('gives concurrent createTask calls distinct sequential IDs', async () => {
    const { fake, store, mutations } = await setup([NOTE_PAGE])
    slowCreatePage(fake)

    const results = await Promise.all([
      mutations.createTask({ title: 'A' }),
      mutations.createTask({ title: 'B' }),
      mutations.createTask({ title: 'C' }),
    ])

    expect(results.map((r) => r.task.ticketId)).toEqual(['T-1', 'T-2', 'T-3'])
    expect(fake.inspect.page('Tasks/(T-1) A')).not.toBeNull()
    expect(fake.inspect.page('Tasks/(T-2) B')).not.toBeNull()
    expect(fake.inspect.page('Tasks/(T-3) C')).not.toBeNull()
    expect(ticketIdsOf(fake, 'Tasks/')).toEqual(['T-1', 'T-2', 'T-3'])
    expect(store.getTask('Tasks/(T-1) A')?.ticketId).toBe('T-1')
    expect(store.getTask('Tasks/(T-2) B')?.ticketId).toBe('T-2')
    expect(store.getTask('Tasks/(T-3) C')?.ticketId).toBe('T-3')
  })

  it('U-38: puts Block 1 above a non-blank first block Logseq created with the page', async () => {
    const { fake, mutations } = await setup([NOTE_PAGE])
    const create = fake.Editor.createPage.getMockImplementation()!
    fake.Editor.createPage.mockImplementationOnce(async (...args: Parameters<typeof create>) => {
      const page = await create(...args)
      await fake.Editor.updateBlock(fake.inspect.blocks(args[0])[0].uuid, 'stray text')
      return page
    })
    const { task } = await mutations.createTask({ title: 'A' })
    const contents = fake.inspect.contents(task.originalName)
    expect(contents[0]).toMatch(/^status:: /)
    expect(contents[1]).toBe('stray text')
  })

  it('gives concurrent createProject calls distinct sequential IDs', async () => {
    const { fake, store, mutations } = await setup([NOTE_PAGE])
    slowCreatePage(fake)

    const results = await Promise.all([
      mutations.createProject({ title: 'Launch' }),
      mutations.createProject({ title: 'Docs' }),
    ])

    expect(results.map((r) => r.project.ticketId)).toEqual(['P-1', 'P-2'])
    expect(ticketIdsOf(fake, 'Projects/')).toEqual(['P-1', 'P-2'])
    expect(store.getAllProjects().map((p) => p.ticketId)).toEqual(['P-1', 'P-2'])
  })

  it('keeps serving queued creates after an earlier create fails', async () => {
    const { fake, mutations } = await setup([NOTE_PAGE])
    fake.Editor.createPage.mockRejectedValueOnce(new Error('disk full'))

    const first = mutations.createTask({ title: 'A' })
    const second = mutations.createTask({ title: 'B' })

    await expect(first).rejects.toThrow('disk full')
    const { task } = await second
    // The failed create's ID stays reserved (its write may have landed), so B skips it.
    expect(task.ticketId).toBe('T-2')
    expect(fake.inspect.page('Tasks/(T-2) B')).not.toBeNull()
  })

  it('aborts a queued create on graph switch and stays usable in the new graph', async () => {
    const { fake: fakeA, store, mutations } = await setup([NOTE_PAGE])
    const fakeB = createFakeLogseq({
      graph: { name: 'graph-b', url: 'logseq_local_/graphs/graph-b', path: '/graphs/graph-b' },
      pages: [{ name: 'Tasks/(T-1) Other', uuid: 'b-t-1', blocks: ['status:: Todo'] }],
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const realA = fakeA.Editor.createPage.getMockImplementation()!
    fakeA.Editor.createPage.mockImplementationOnce(async (...args) => {
      await gate
      return realA(...args)
    })

    const first = mutations.createTask({ title: 'A' })
    const queued = mutations.createTask({ title: 'B' })
    const firstSettled = first.catch((e: unknown) => e)
    const queuedSettled = queued.catch((e: unknown) => e)
    await delay(5)

    // Graph switch while B waits behind A.
    ;(globalThis as { logseq?: unknown }).logseq = fakeB
    store.resetForGraphChange()
    release()

    expect(await firstSettled).toBeInstanceOf(GraphChangedError)
    expect(await queuedSettled).toBeInstanceOf(GraphChangedError)
    expect(fakeB.Editor.createPage).not.toHaveBeenCalled()
    expect(fakeB.inspect.pageNames()).toEqual(['Tasks/(T-1) Other'])

    // A fresh create in graph B runs (cold-start fallback reads B's pages).
    const { task } = await mutations.createTask({ title: 'Fresh' })
    expect(task.ticketId).toBe('T-2')
    expect(fakeB.inspect.page('Tasks/(T-2) Fresh')).not.toBeNull()
  })

  it('reads live entity names via Datalog (no getAllPages()) once the store has hydrated', async () => {
    const { fake, store, mutations } = await setup([
      NOTE_PAGE,
      { name: 'Tasks/(T-3) Existing', uuid: 'page-t-3', blocks: ['status:: Todo'] },
    ])
    expect(store.hasHydratedGraph).toBe(true)
    fake.Editor.getAllPages.mockClear()
    fake.DB.datascriptQuery.mockClear()

    const { task } = await mutations.createTask({ title: 'New' })

    expect(fake.Editor.getAllPages).not.toHaveBeenCalled()
    expect(fake.DB.datascriptQuery).toHaveBeenCalledWith(expect.stringContaining('"tasks/(t-"'))
    expect(task.ticketId).toBe('T-4')
  })

  it('DT-3: never reuses the ID of a Cmd+K / synced page the hydrated store has not seen', async () => {
    const { fake, store, mutations } = await setup([
      NOTE_PAGE,
      { name: 'Tasks/(T-3) Existing', uuid: 'page-t-3', blocks: ['status:: Todo'] },
    ])
    expect(store.hasHydratedGraph).toBe(true)
    // Created outside the plugin (empty page, no DB.onChanged wiring here): not in the store.
    await fake.Editor.createPage('Tasks/(T-4) ', {}, { redirect: false, createFirstBlock: false })
    expect(store.entitiesByTicketId.has('T-4')).toBe(false)

    const { task } = await mutations.createTask({ title: 'New' })

    expect(task.ticketId).toBe('T-5')
    expect(fake.inspect.page('Tasks/(T-5) New')).not.toBeNull()
  })

  it('DT-3: never reuses a project ID the hydrated store has not seen', async () => {
    const { fake, mutations } = await setup([NOTE_PAGE])
    await fake.Editor.createPage('Projects/(P-2) Synced', {}, { redirect: false, createFirstBlock: false })

    const { project } = await mutations.createProject({ title: 'Launch' })

    expect(project.ticketId).toBe('P-3')
  })

  it('reads live entity names before hydration and respects unseen IDs', async () => {
    const { fake, store, mutations } = await setup(
      [NOTE_PAGE, { name: 'Tasks/(T-5) Unseen', uuid: 'page-t-5', blocks: ['status:: Todo'] }],
      { hydrate: false }
    )
    expect(store.hasHydratedGraph).toBe(false)

    const { task } = await mutations.createTask({ title: 'New' })

    expect(fake.Editor.getAllPages).not.toHaveBeenCalled()
    expect(task.ticketId).toBe('T-6')
  })

  it('falls back to getAllPages() when Datalog is unavailable', async () => {
    const { fake, store, mutations } = await setup(
      [NOTE_PAGE, { name: 'Tasks/(T-5) Unseen', uuid: 'page-t-5', blocks: ['status:: Todo'] }],
      { hydrate: false }
    )
    expect(store.hasHydratedGraph).toBe(false)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.DB.datascriptQuery.mockRejectedValue(new Error('datalog unavailable'))

    const { task } = await mutations.createTask({ title: 'New' })

    expect(fake.Editor.getAllPages).toHaveBeenCalled()
    expect(task.ticketId).toBe('T-6')
  })

  it('DT-3: refuses to allocate on an unhydrated graph when no live read succeeds', async () => {
    const { fake, store, mutations } = await setup(
      [NOTE_PAGE, { name: 'Tasks/(T-5) Unseen', uuid: 'page-t-5', blocks: ['status:: Todo'] }],
      { hydrate: false }
    )
    expect(store.hasHydratedGraph).toBe(false)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.DB.datascriptQuery.mockRejectedValue(new Error('datalog unavailable'))
    fake.Editor.getAllPages.mockRejectedValue(new Error('not ready'))

    await expect(mutations.createTask({ title: 'New' })).rejects.toThrow(/pick a free ID/)
    expect(fake.Editor.createPage).not.toHaveBeenCalled()
  })

  it('DT-3: a create before [[Tasks]] settles never reuses a deleted ID below the disk floor', async () => {
    const disk = { ...createEmptyGraphState(), nextTaskId: 20, nextProjectId: 9 }
    const { store, mutations } = await setup(
      [
        NOTE_PAGE,
        { name: 'Tasks/(T-6) Last', uuid: 'page-t-6', blocks: ['status:: Todo'] },
        { name: 'Tasks', uuid: 'page-tasks', blocks: [serializeGraphStateComment(disk)] },
      ],
      { hydrate: false }
    )
    expect(store.hasSettledGraphState).toBe(false)

    const { task } = await mutations.createTask({ title: 'Early' })
    const { project } = await mutations.createProject({ title: 'Early' })

    expect(task.ticketId).toBe('T-20')
    expect(project.ticketId).toBe('P-9')
  })

  it('M-02: a pre-settle create followed by a transient empty [[Tasks]] read keeps disk metadata', async () => {
    const disk = { ...createEmptyGraphState(), nextTaskId: 20, labelColors: { urgent: '#ef4444' } }
    const { fake, store, mutations } = await setup(
      [
        NOTE_PAGE,
        { name: 'Tasks', uuid: 'page-tasks', blocks: [serializeGraphStateComment(disk)] },
      ],
      { hydrate: false }
    )
    const { task } = await mutations.createTask({ title: 'Early' })
    expect(task.ticketId).toBe('T-20')

    // Hydration reads [[Tasks]] while Logseq is re-parsing it: the tree is briefly empty.
    const realTree = fake.Editor.getPageBlocksTree.getMockImplementation()!
    let transient = true
    fake.Editor.getPageBlocksTree.mockImplementation(async (ref) => {
      if (transient && ref === 'page-tasks') {
        transient = false
        return []
      }
      return realTree(ref)
    })
    await store.hydrate()
    await flush()

    const line = fake.inspect.contents('Tasks').find((c) => c.includes('latm-state:'))!
    const parsed = parseGraphStateComment(line).parsed!
    expect(parsed.labelColors).toEqual({ urgent: '#ef4444' })
    expect(parsed.nextTaskId).toBe(21)
  })

  it('DT-3: refuses to allocate before settling when [[Tasks]] cannot be read', async () => {
    const { fake, store, mutations } = await setup([NOTE_PAGE], { hydrate: false })
    expect(store.hasSettledGraphState).toBe(false)
    const realGetPage = fake.Editor.getPage.getMockImplementation()!
    fake.Editor.getPage.mockImplementation(async (ref, ...rest) => {
      if (typeof ref === 'string' && ref.toLowerCase() === 'tasks') throw new Error('db not ready')
      return realGetPage(ref, ...rest)
    })

    await expect(mutations.createTask({ title: 'New' })).rejects.toThrow(/pick a free ID/)
    expect(fake.Editor.createPage).not.toHaveBeenCalled()
  })

  it('still allocates from the store when no live read succeeds after hydration', async () => {
    const { fake, mutations } = await setup([
      NOTE_PAGE,
      { name: 'Tasks/(T-3) Existing', uuid: 'page-t-3', blocks: ['status:: Todo'] },
    ])
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    fake.DB.datascriptQuery.mockResolvedValue(null)
    fake.Editor.getAllPages.mockResolvedValue(null as never)

    const { task } = await mutations.createTask({ title: 'New' })

    expect(task.ticketId).toBe('T-4')
  })

  it('serializes duplicate-ID reassignment with concurrent creates', async () => {
    const { fake, store, mutations } = await setup([
      NOTE_PAGE,
      { name: 'Tasks/(T-1) Alpha', uuid: 'page-alpha', blocks: ['status:: Todo'] },
      { name: 'Tasks/(T-1) Beta', uuid: 'page-beta', blocks: ['status:: Todo'] },
    ])
    slowCreatePage(fake)
    const realRename = fake.Editor.renamePage.getMockImplementation()!
    fake.Editor.renamePage.mockImplementation(async (...args) => {
      await delay(5)
      return realRename(...args)
    })
    const reconciler = new TicketReconciler(store, mutations, { showToast: vi.fn() })

    const [reassigned, created] = await Promise.all([
      reconciler.resolveByReassigningNewId('Tasks/(T-1) Beta', 'task', 'Beta'),
      mutations.createTask({ title: 'Gamma' }),
    ])

    expect(reassigned.ticketId).not.toBe(created.task.ticketId)
    expect(new Set([reassigned.ticketId, created.task.ticketId])).toEqual(new Set(['T-2', 'T-3']))
    expect(ticketIdsOf(fake, 'Tasks/')).toEqual(['T-1', 'T-2', 'T-3'])
  })
})

describe('EntityMutations per-page status history', () => {
  const TASKS_STATE = '<!-- latm-state: {"v":1} -->'
  const TASKS_PAGE = { name: 'Tasks', uuid: 'page-tasks-hub', blocks: [TASKS_STATE] }
  let restore: (() => void) | null = null

  afterEach(async () => {
    await flush()
    restore?.()
    restore = null
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** History in a page's Block 1 `latm` comment. */
  function pageHistory(fake: FakeLogseq, pageName: string) {
    const contents = fake.inspect.contents(pageName)
    return parseBlock1Meta(contents[0]).history
  }

  it('records create, update, bulk, hand-edit and delete in each entity\'s Block 1, one write each, never on [[Tasks]]', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 27, 9, 0))
    const fake = createFakeLogseq({ pages: [NOTE_PAGE, TASKS_PAGE] })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    store.dateFormat = 'yyyy-MM-dd'
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const history = (name: string) => store.getEntityByPageName(name)!.statusHistory

    // Creation: Block 1 (initial transition in its latm comment) and a blank editable note.
    const { project } = await mutations.createProject({ title: 'Launch' })
    const tasks = []
    for (let i = 1; i <= 5; i++) tasks.push((await mutations.createTask({ title: `Task ${i}` })).task)
    expect(fake.inspect.contents(project.originalName)).toHaveLength(2)
    expect(fake.inspect.contents(project.originalName)[1]).toBe('')
    expect(pageHistory(fake, project.originalName)).toEqual([
      { at: '2026-11-27 09:00', from: null, to: project.status },
    ])
    for (const t of tasks) {
      expect(fake.inspect.contents(t.originalName)).toHaveLength(2)
      expect(history(t.originalName)).toEqual([{ at: '2026-11-27 09:00', from: null, to: t.status }])
    }

    // Bulk status change: one tree read and ONE block write per task.
    vi.setSystemTime(new Date(2026, 10, 27, 10, 0))
    fake.Editor.getPageBlocksTree.mockClear()
    fake.Editor.updateBlock.mockClear()
    fake.Editor.appendBlockInPage.mockClear()
    await mutations.bulkUpdateTaskFields(
      tasks.map((t) => t.originalName),
      { status: 'Done' }
    )
    expect(fake.Editor.getPageBlocksTree).toHaveBeenCalledTimes(5)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(5)
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
    for (const t of tasks) {
      expect(pageHistory(fake, t.originalName)).toEqual([
        { at: '2026-11-27 09:00', from: null, to: t.status },
        { at: '2026-11-27 10:00', from: t.status, to: 'Done' },
      ])
      expect(history(t.originalName)).toEqual(pageHistory(fake, t.originalName))
      expect(mutations.isEditedTouchSuppressed(t.originalName)).toBe(true)
    }

    await mutations.updateProjectFields(project.originalName, { status: 'Completed' })
    expect(pageHistory(fake, project.originalName)?.at(-1)).toEqual({
      at: '2026-11-27 10:00',
      from: project.status,
      to: 'Completed',
    })

    // Hand-edited status:: (detected by DbChangeProcessor): same write as the edited:: stamp.
    vi.setSystemTime(new Date(2026, 10, 27, 11, 0))
    fake.Editor.updateBlock.mockClear()
    expect(
      await mutations.touchEditedTimeIfNeeded(tasks[1].originalName, { previousStatus: 'Blocked' })
    ).toBe(true)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(pageHistory(fake, tasks[1].originalName)).toEqual([
      { at: '2026-11-27 09:00', from: null, to: tasks[1].status },
      { at: '2026-11-27 10:00', from: tasks[1].status, to: 'Done' },
      { at: '2026-11-27 11:00', from: 'Blocked', to: 'Done' },
    ])

    // Delete: the page (and its history in Block 1) goes away with no extra block writes.
    const writesBefore = fake.Editor.removeBlock.mock.calls.length
    await mutations.deleteTask(tasks[0].originalName)
    expect(fake.inspect.page(tasks[0].originalName)).toBeNull()
    expect(fake.Editor.removeBlock.mock.calls.length).toBe(writesBefore)
    expect(store.getTask(tasks[0].originalName)).toBeFalsy()
    await mutations.deleteProject(project.originalName)
    expect(store.getProject(project.originalName)).toBeFalsy()

    await flush()
    // No status history ever lands on [[Tasks]]: it holds only the latm-state block, whose
    // only writes are the S3.2 ID counters (advanced on create, floored on delete).
    const tasksBlocks = fake.inspect.contents('Tasks')
    expect(tasksBlocks).toHaveLength(1)
    expect(tasksBlocks.some((c) => c.includes('status-history'))).toBe(false)
    expect(tasksBlocks[0]).toContain('"nextTaskId":6')
    expect(tasksBlocks[0]).toContain('"nextProjectId":2')
    for (const spy of [fake.Editor.prependBlockInPage, fake.Editor.removeBlock]) {
      for (const call of spy.mock.calls) {
        expect(String(call[0]).toLowerCase()).not.toMatch(/^(tasks|page-tasks-hub)$/)
      }
    }
  })
})

describe('S3.2 never-reused ticket IDs and delete pruning', () => {
  let restore: (() => void) | null = null

  afterEach(async () => {
    await flush()
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  /** Hydrates a fresh store from the installed fake, like a plugin reload. */
  async function boot(): Promise<{ store: TaskManagerStore; mutations: EntityMutations }> {
    const store = new TaskManagerStore()
    await store.hydrate()
    return { store, mutations: new EntityMutations(store, new TodoSyncManager(store)) }
  }

  async function setup(pages: FakePageSeed[]) {
    const fake = createFakeLogseq({ pages })
    restore = installFakeLogseq(fake)
    return { fake, ...(await boot()) }
  }

  function tasksState(fake: FakeLogseq): Record<string, unknown> {
    const line = fake.inspect.contents('Tasks').find((c) => c.includes('latm-state:'))
    expect(line).toBeDefined()
    return parseGraphStateComment(line!).parsed ?? {}
  }

  it('never reuses a deleted task ID, even after a reload from [[Tasks]]', async () => {
    const { fake, mutations } = await setup([NOTE_PAGE])
    await mutations.createTask({ title: 'One' })
    const { task: two } = await mutations.createTask({ title: 'Two' })
    await mutations.deleteTask(two.originalName)
    expect((await mutations.createTask({ title: 'Three' })).task.ticketId).toBe('T-3')

    await mutations.deleteTask('Tasks/(T-3) Three')
    await flush()
    expect(tasksState(fake).nextTaskId).toBe(4)

    // Full reload: a fresh store hydrates the counter from [[Tasks]].
    const reloaded = await boot()
    expect(reloaded.store.settings.nextTaskId).toBe(4)
    expect((await reloaded.mutations.createTask({ title: 'Four' })).task.ticketId).toBe('T-4')
  })

  it('never reuses a deleted project ID, even after a reload from [[Tasks]]', async () => {
    const { fake, mutations } = await setup([NOTE_PAGE])
    await mutations.createProject({ title: 'One' })
    const { project: two } = await mutations.createProject({ title: 'Two' })
    await mutations.deleteProject(two.originalName)
    await flush()
    expect(tasksState(fake).nextProjectId).toBe(3)

    const reloaded = await boot()
    expect((await reloaded.mutations.createProject({ title: 'Three' })).project.ticketId).toBe('P-3')
    await flush()
    expect(tasksState(fake).nextProjectId).toBe(4)
  })

  it('floors the counter when deleting the highest ID of a graph without counters', async () => {
    const { fake, store, mutations } = await setup([
      NOTE_PAGE,
      { name: 'Tasks', uuid: 'page-tasks-hub', blocks: ['<!-- latm-state: {"v":1} -->'] },
      { name: 'Tasks/(T-3) Low', uuid: 'page-t3', blocks: ['status:: Todo'] },
      { name: 'Tasks/(T-10) High', uuid: 'page-t10', blocks: ['status:: Todo'] },
    ])
    // Hydration alone persists nothing.
    expect(store.settings.nextTaskId).toBeUndefined()
    expect(fake.inspect.contents('Tasks')).toEqual(['<!-- latm-state: {"v":1} -->'])

    await mutations.deleteTask('Tasks/(T-10) High')
    await flush()
    expect(tasksState(fake).nextTaskId).toBe(11)
    expect((await mutations.createTask({ title: 'Next' })).task.ticketId).toBe('T-11')
    await flush()
    expect(tasksState(fake).nextTaskId).toBe(12)
  })

  it('resolveByReassigningNewId respects and advances the persisted counter', async () => {
    const { fake, store, mutations } = await setup([
      NOTE_PAGE,
      { name: 'Tasks', uuid: 'page-tasks-hub', blocks: ['<!-- latm-state: {"v":1,"nextTaskId":8} -->'] },
      { name: 'Tasks/(T-1) Alpha', uuid: 'page-alpha', blocks: ['status:: Todo'] },
      { name: 'Tasks/(T-1) Beta', uuid: 'page-beta', blocks: ['status:: Todo'] },
    ])
    expect(store.settings.nextTaskId).toBe(8)
    const reconciler = new TicketReconciler(store, mutations, { showToast: vi.fn() })
    const res = await reconciler.resolveByReassigningNewId('Tasks/(T-1) Beta', 'task', 'Beta')
    expect(res.ticketId).toBe('T-8')
    await flush()
    expect(tasksState(fake).nextTaskId).toBe(9)
  })

  it('drops a deleted task\'s own viewSorts key on [[Tasks]]', async () => {
    const { fake, store, mutations } = await setup([NOTE_PAGE])
    for (const t of ['A', 'B', 'C', 'D', 'E']) await mutations.createTask({ title: t })
    const view = createSavedViewFromState(
      'Mine',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      []
    )
    store.updateGraphState({
      savedViews: [view],
      viewSorts: {
        [presetViewSortKey('active')]: { sortBy: 'priority', sortDir: 'asc' },
        [taskViewSortKey('T-5')]: { sortBy: 'name', sortDir: 'asc' },
      },
    })
    // No flush: the delete's write queues behind the still-pending write above and must
    // not resurrect the key that write added.
    await mutations.deleteTask('Tasks/(T-5) E')
    await flush()
    const disk = sanitizeGraphState(tasksState(fake))
    expect(disk.viewSorts).toEqual({
      [presetViewSortKey('active')]: { sortBy: 'priority', sortDir: 'asc' },
    })
    expect(disk.savedViews.map((v) => v.id)).toEqual([view.id])
    expect(disk.nextTaskId).toBe(6)
  })

  it('prunes a deleted project from its viewSorts key and saved view project filters', async () => {
    const { fake, store, mutations } = await setup([NOTE_PAGE])
    await mutations.createProject({ title: 'Alpha' })
    await mutations.createProject({ title: 'Beta' })
    const view = createSavedViewFromState(
      'By project',
      {
        preset: 'active',
        filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), projects: ['P-1', 'P-2'] },
        showSubtasks: true,
      },
      []
    )
    store.updateGraphState({
      savedViews: [view],
      viewSorts: {
        [projectViewSortKey('P-2')]: { sortBy: 'name', sortDir: 'asc' },
      },
    })

    await mutations.deleteProject('Projects/(P-2) Beta')
    await flush()
    const disk = sanitizeGraphState(tasksState(fake))
    expect(disk.viewSorts).toEqual({})
    expect(disk.savedViews[0].filter.projects).toEqual(['P-1'])
    expect(disk.nextProjectId).toBe(3)
  })

  it('prunes a deleted project from a mounted Hub live filter before it re-renders', async () => {
    const { fake, store, mutations } = await setup([NOTE_PAGE])
    await mutations.createProject({ title: 'Alpha' })
    await mutations.createProject({ title: 'Beta' })
    const taskFilter = { ...createDefaultFilterState(DEFAULT_SETTINGS), projects: ['P-1', 'P-2'] }
    store.updateGraphState({
      hubViewState: {
        activePane: 'tasks',
        tasks: {
          preset: 'active',
          activeViewId: null,
          viewMode: 'list',
          showSubtasks: true,
          showClosedSubtasks: false,
          filter: taskFilter,
        },
        projects: {
          preset: 'active',
          activeViewId: null,
          viewMode: 'list',
          filter: createDefaultProjectFilterState(),
        },
      },
    })
    // The Hub copies hubViewState into its own live state once and never re-reads it.
    const pageViews = new PageViewsManager(createMockUiContext({ store, mutations }))
    const order: string[] = []
    mutations.setEntityDeletedListener((deleted) => {
      order.push(`prune ${deleted.ticketId}`)
      pageViews.pruneDeletedEntityFromHubs(deleted)
    })
    store.subscribe(() => order.push('notify'))

    await mutations.deleteProject('Projects/(P-1) Alpha')
    // Pruned before the store notification that re-renders mounted Hubs.
    expect(order[0]).toBe('prune P-1')
    expect(order).toContain('notify')
    expect(store.settings.hubViewState?.tasks.filter.projects).toEqual(['P-2'])

    // The next Hub view-state save comes from the live state and must not restore P-1.
    pageViews.setHubPane('projects')
    await flush()
    expect(store.settings.hubViewState?.activePane).toBe('projects')
    expect(store.settings.hubViewState?.tasks.filter.projects).toEqual(['P-2'])
    // Hub view state is persisted (debounced) in its own `latm-hub-view` block.
    await store.flushPendingWrites()
    const hubLine = fake.inspect.contents('Tasks').find((c) => c.includes('latm-hub-view:'))
    expect(hubLine).toBeDefined()
    const savedHub = sanitizeHubViewState(parseHubViewStateComment(hubLine!).parsed, 'project')
    expect(savedHub?.tasks.filter.projects).toEqual(['P-2'])
    pageViews.destroy()
  })
})
