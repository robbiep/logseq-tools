import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphHydrationController } from '../data/hydration'
import { TaskManagerStore } from '../data/store'
import { PageViewsManager } from '../host/pageViews'
import { createEmptyGraphState, serializeGraphStateComment } from '../model/graphState'
import { createDefaultFilterState } from '../model/query'
import { createSavedViewFromState } from '../model/views'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { createMockUiContext } from './helpers/factories'

interface MockPage {
  uuid: string
  originalName: string
  name: string
  properties?: Record<string, unknown>
}

function setupMockLogseq(opts: {
  getCurrentGraph?: () => Promise<{ url?: string; path?: string; name?: string } | null>
  getAllPages: () => Promise<MockPage[] | null>
  datascriptQuery?: (query: string) => Promise<Array<string[]> | null>
  getCurrentPage?: () => Promise<{ originalName?: string; name?: string } | null>
}) {
  ;(globalThis as unknown as { logseq: unknown }).logseq = {
    App: {
      getUserConfigs: vi.fn(async () => ({
        preferredDateFormat: 'MMM do, yyyy',
        preferredStartOfWeek: 0,
      })),
      ...(opts.getCurrentGraph ? { getCurrentGraph: opts.getCurrentGraph } : {}),
    },
    Editor: {
      getAllPages: opts.getAllPages,
      getCurrentPage: opts.getCurrentPage ?? vi.fn(async () => null),
      exitEditingMode: vi.fn(),
    },
    DB: {
      datascriptQuery: opts.datascriptQuery ?? vi.fn(async () => []),
    },
  }
}

describe('TaskManagerStore.hydrate()', () => {
  afterEach(() => {
    delete (globalThis as unknown as { logseq?: unknown }).logseq
    vi.restoreAllMocks()
  })

  it('coalesces concurrent hydrate() calls and re-runs once with latest DB data', async () => {
    let callCount = 0
    let resolveFirst!: (pages: MockPage[]) => void
    let markFirstStarted!: () => void
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve
    })

    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_test' })),
      getAllPages: vi.fn(() => {
        callCount++
        if (callCount === 1) {
          markFirstStarted()
          return new Promise<MockPage[]>((resolve) => {
            resolveFirst = resolve
          })
        }
        return Promise.resolve([
          {
            uuid: 't-1',
            originalName: 'Tasks/(T-1) Coalesced task',
            name: 'tasks/(t-1) coalesced task',
          },
        ])
      }),
      datascriptQuery: vi.fn(async (q: string) =>
        q.includes('tasks/(t-')
          ? [['tasks/(t-1) coalesced task', 'status:: In Progress']]
          : []
      ),
    })

    const store = new TaskManagerStore()
    const p1 = store.hydrate()
    const p2 = store.hydrate()

    expect(p1).toBe(p2)
    await firstStarted
    resolveFirst([])
    const [res1, res2] = await Promise.all([p1, p2])

    expect(callCount).toBe(2)
    expect(res1.ok).toBe(true)
    expect(res1.taskCount).toBe(1)
    expect(res2).toEqual(res1)
    expect(store.getTask('Tasks/(T-1) Coalesced task')?.status).toBe('In Progress')
  })

  it('does not wipe existing tasks or notify when getAllPages returns null or throws', async () => {
    let pagesResp: MockPage[] | null = [
      {
        uuid: 't-1',
        originalName: 'Tasks/(T-1) Existing task',
        name: 'tasks/(t-1) existing task',
      },
    ]
    let shouldThrow = false

    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_test' })),
      getAllPages: vi.fn(async () => {
        if (shouldThrow) throw new Error('DB unavailable')
        return pagesResp
      }),
      datascriptQuery: vi.fn(async () => []),
    })

    const store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getAllTasks()).toHaveLength(1)

    const listener = vi.fn()
    store.subscribe(listener)
    const versionBefore = store.version

    pagesResp = null
    const nullRes = await store.hydrate()
    expect(nullRes.ok).toBe(false)
    expect(nullRes.changed).toBe(false)
    expect(store.getAllTasks()).toHaveLength(1)
    expect(listener).not.toHaveBeenCalled()
    expect(store.version).toBe(versionBefore)

    shouldThrow = true
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const errRes = await store.hydrate()
    expect(errRes.ok).toBe(false)
    expect(store.getAllTasks()).toHaveLength(1)
    expect(listener).not.toHaveBeenCalled()
    expect(store.version).toBe(versionBefore)
    errSpy.mockRestore()
  })

  it('does not bump version or notify on unchanged re-hydrate, and notifies when pre-blocks arrive', async () => {
    const pages: MockPage[] = [
      {
        uuid: 't-1',
        originalName: 'Tasks/(T-1) Stable task',
        name: 'tasks/(t-1) stable task',
      },
    ]
    let preBlockRows: Array<[string, string]> = []

    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_test' })),
      getAllPages: vi.fn(async () => pages),
      datascriptQuery: vi.fn(async (q: string) => (q.includes('tasks/(t-') ? preBlockRows : [])),
    })

    const store = new TaskManagerStore()
    const listener = vi.fn()
    store.subscribe(listener)

    const first = await store.hydrate()
    expect(first.changed).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    const v1 = store.version

    // Unchanged re-hydrate -> zero notify, version unchanged
    const second = await store.hydrate()
    expect(second.ok).toBe(true)
    expect(second.changed).toBe(false)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(store.version).toBe(v1)

    // Pre-block properties arrive -> notifies and updates status
    preBlockRows = [['tasks/(t-1) stable task', 'status:: Done\npriority:: High']]
    const third = await store.hydrate()
    expect(third.changed).toBe(true)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(store.version).toBe(v1 + 1)
    expect(store.getTask('Tasks/(T-1) Stable task')?.status).toBe('Done')
    expect(store.getTask('Tasks/(T-1) Stable task')?.priority).toBe('High')
  })

  it('resetForGraphChange clears entities and resets hasHydratedGraph', async () => {
    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_a' })),
      getAllPages: vi.fn(async () => [
        { uuid: 't-1', originalName: 'Tasks/(T-1) Alpha', name: 'tasks/(t-1) alpha' },
      ]),
    })

    const store = new TaskManagerStore()
    await store.hydrate()
    expect(store.hasHydratedGraph).toBe(true)
    expect(store.lastHydratedGraphUrl).toBe('logseq_local_a')
    expect(store.getAllTasks()).toHaveLength(1)

    const listener = vi.fn()
    store.subscribe(listener)

    store.resetForGraphChange()
    expect(store.hasHydratedGraph).toBe(false)
    expect(store.lastHydratedGraphUrl).toBeNull()
    expect(store.getAllTasks()).toHaveLength(0)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('ignores the empty page Logseq makes for a link it cut short, not a real one', async () => {
    const named = (uuid: string, originalName: string) => ({ uuid, originalName, name: originalName.toLowerCase() })
    let titled = 'Tasks/(T-1) Fix [v2]'
    let preBlocks: Array<[string, string]> = [['tasks/(t-1) fix [v2]', 'status:: Todo']]
    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_brackets' })),
      getAllPages: vi.fn(async () => [
        named('t-1', titled),
        named('t-1-cut', 'Tasks/(T-1) Fix [v2'),
      ]),
      datascriptQuery: vi.fn(async (q: string) => (q.includes('tasks/(t-') ? preBlocks : [])),
    })
    const store = new TaskManagerStore()
    await store.hydrate()
    expect(store.getAllTasks().map((t) => t.originalName)).toEqual(['Tasks/(T-1) Fix [v2]'])
    expect(store.getLiveEntity('Tasks/(T-1) Fix [v2')?.originalName).toBe('Tasks/(T-1) Fix [v2]')

    // Logseq keeps that page after the task is renamed: still no second T-1.
    titled = 'Tasks/(T-1) Fix v3'
    preBlocks = [['tasks/(t-1) fix v3', 'status:: Todo']]
    await store.hydrate()
    expect(store.getAllTasks().map((t) => t.originalName)).toEqual([titled])

    // With properties of its own it is a real duplicate and must stay visible.
    preBlocks = [...preBlocks, ['tasks/(t-1) fix [v2', 'status:: Todo']]
    await store.hydrate()
    expect(store.getAllTasks()).toHaveLength(2)
  })

  it('excludes uuid-less ghost pages, does not resurrect deleted pages, and keeps bare stubs unpopulated', async () => {
    let pages: Array<Omit<MockPage, 'uuid'> & { uuid?: string }> = [
      { uuid: 't-1', originalName: 'Tasks/(T-1) Real', name: 'tasks/(t-1) real' },
      { originalName: 'Tasks/(T-2) Ghost', name: 'tasks/(t-2) ghost' },
      { originalName: 'Projects/(P-1) Ghost Project', name: 'projects/(p-1) ghost project' },
      { uuid: 't-3', originalName: 'Tasks/(T-3) Bare Stub', name: 'tasks/(t-3) bare stub' },
    ]
    let preBlocks: Array<[string, string]> = [
      ['tasks/(t-1) real', 'status:: In Progress'],
      ['tasks/(t-2) ghost', 'status:: Todo'],
    ]

    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_ghost' })),
      getAllPages: vi.fn(async () => pages as MockPage[]),
      datascriptQuery: vi.fn(async (q: string) =>
        q.includes('tasks/(t-') ? preBlocks : []
      ),
    })

    const store = new TaskManagerStore()
    await store.hydrate()

    expect(store.getAllTasks().map((t) => t.ticketId)).toEqual(['T-1', 'T-3'])
    expect(store.getAllProjects()).toHaveLength(0)
    expect(store.getEntitiesByTicketId('T-2')).toEqual([])
    expect(store.getEntitiesByTicketId('P-1')).toEqual([])

    const stub = store.getTask('Tasks/(T-3) Bare Stub')!
    expect(stub.hasPropertiesBlock).toBe(false)
    expect(stub.propsExpanded).toBe(false)
    expect(stub.tasksExpanded).toBe(false)

    // Deleting T-1 from disk and re-hydrating never resurrects it from cache.
    pages = pages.filter((p) => p.uuid !== 't-1')
    preBlocks = []
    await store.hydrate()
    expect(store.getTask('Tasks/(T-1) Real')).toBeNull()
    expect(store.getEntitiesByTicketId('T-1')).toEqual([])
  })
})

describe('GraphHydrationController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    delete (globalThis as unknown as { logseq?: unknown }).logseq
    vi.restoreAllMocks()
  })

  it('retries across null -> empty -> populated DB on hard refresh (Cmd+Shift+R)', async () => {
    let step = 0
    const pagesByStep: Array<MockPage[] | null> = [
      null,
      [],
      [
        { uuid: 'p-1', originalName: 'Projects/(P-1) Launch', name: 'projects/(p-1) launch' },
        { uuid: 't-1', originalName: 'Tasks/(T-1) Ship fix', name: 'tasks/(t-1) ship fix' },
      ],
    ]

    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => (step === 0 ? null : { url: 'logseq_local_main' })),
      getAllPages: vi.fn(async () => {
        const idx = Math.min(step, pagesByStep.length - 1)
        return pagesByStep[idx]
      }),
      datascriptQuery: vi.fn(async (q: string) => {
        if (step < 2) return []
        if (q.includes('tasks/(t-')) return [['tasks/(t-1) ship fix', 'status:: In Progress']]
        if (q.includes('projects/(p-')) return [['projects/(p-1) launch', 'status:: Active']]
        return []
      }),
    })

    const store = new TaskManagerStore()
    const onHydrated = vi.fn()
    const controller = new GraphHydrationController({
      store,
      getCurrentGraphUrl: async () => 'logseq_local_main',
      onHydrated,
      waitScheduleMs: [100, 100, 100],
      emptySettleScheduleMs: [100, 100],
      nonEmptySettleDelayMs: 100,
    })

    const startPromise = controller.trigger('startup')
    await startPromise
    expect(store.isInitialLoading).toBe(true)
    expect(store.getAllTasks()).toHaveLength(0)

    step = 1
    await vi.advanceTimersByTimeAsync(100)
    expect(store.isInitialLoading).toBe(true)
    expect(store.getAllTasks()).toHaveLength(0)

    step = 2
    await vi.advanceTimersByTimeAsync(100)
    expect(store.isInitialLoading).toBe(false)
    expect(store.hasHydratedGraph).toBe(true)
    expect(store.getAllTasks()).toHaveLength(1)
    expect(store.getAllProjects()).toHaveLength(1)
    expect(store.getTask('Tasks/(T-1) Ship fix')?.status).toBe('In Progress')

    const versionAfterLoad = store.version
    // Confirmation settle pass runs and sees no changes -> zero extra store.notify()
    await vi.advanceTimersByTimeAsync(150)
    expect(store.version).toBe(versionAfterLoad)
    expect(onHydrated).toHaveBeenCalled()

    controller.destroy()
  })

  it('recovers from staged DB load where Tasks page loads before entity pages', async () => {
    let step = 0
    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_main' })),
      getAllPages: vi.fn(async () => {
        if (step === 0) {
          return [{ uuid: 'hub', originalName: 'Tasks', name: 'tasks' }]
        }
        return [
          { uuid: 'hub', originalName: 'Tasks', name: 'tasks' },
          { uuid: 't-7', originalName: 'Tasks/(T-7) Delayed task', name: 'tasks/(t-7) delayed task' },
        ]
      }),
    })

    const store = new TaskManagerStore()
    const onHydrated = vi.fn()
    const controller = new GraphHydrationController({
      store,
      onHydrated,
      emptySettleScheduleMs: [100, 100],
      nonEmptySettleDelayMs: 100,
    })

    await controller.trigger('startup')
    expect(store.getAllTasks()).toHaveLength(0)

    step = 1
    await vi.advanceTimersByTimeAsync(100)
    expect(store.getAllTasks()).toHaveLength(1)
    expect(store.isInitialLoading).toBe(false)

    controller.destroy()
  })

  it('stops retrying on genuinely empty graph and clears isInitialLoading', async () => {
    const getAllPages = vi.fn(async () => [
      { uuid: 'daily', originalName: '2026-11-26', name: '2026-11-26' },
    ])

    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_empty' })),
      getAllPages,
    })

    const store = new TaskManagerStore()
    const controller = new GraphHydrationController({
      store,
      onHydrated: vi.fn(),
      emptySettleScheduleMs: [50, 50],
    })

    await controller.trigger('startup')
    expect(store.isInitialLoading).toBe(true)

    await vi.advanceTimersByTimeAsync(500)
    expect(store.isInitialLoading).toBe(false)
    // 1 initial + 2 emptySettle passes = 3 calls, then stops
    expect(getAllPages).toHaveBeenCalledTimes(3)

    controller.destroy()
  })

  it('reloads via trigger("graph-indexed") after an empty startup settled', async () => {
    let pages: MockPage[] = [{ uuid: 'home', originalName: 'Home', name: 'home' }]
    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_main' })),
      getAllPages: vi.fn(async () => pages),
    })

    const store = new TaskManagerStore()
    const onHydrated = vi.fn()
    const controller = new GraphHydrationController({
      store,
      onHydrated,
      emptySettleScheduleMs: [50],
      nonEmptySettleDelayMs: 50,
    })

    await controller.trigger('startup')
    await vi.advanceTimersByTimeAsync(200)
    expect(store.getAllTasks()).toHaveLength(0)
    expect(store.isInitialLoading).toBe(false)

    pages = [
      { uuid: 'home', originalName: 'Home', name: 'home' },
      { uuid: 't-9', originalName: 'Tasks/(T-9) Indexed later', name: 'tasks/(t-9) indexed later' },
    ]
    await controller.trigger('graph-indexed')
    expect(store.getAllTasks()).toHaveLength(1)
    expect(onHydrated).toHaveBeenCalledWith(expect.objectContaining({ taskCount: 1 }), 'graph-indexed')

    controller.destroy()
  })

  it('ensureHydrated deduplicates within cooldown and triggers past cooldown when empty', async () => {
    const getAllPages = vi.fn(async () => [
      { uuid: 'home', originalName: 'Home', name: 'home' },
    ])
    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_main' })),
      getAllPages,
    })

    const store = new TaskManagerStore()
    const controller = new GraphHydrationController({
      store,
      onHydrated: vi.fn(),
      emptySettleScheduleMs: [],
      ensureCooldownMs: 1000,
    })

    await controller.trigger('startup')
    expect(getAllPages).toHaveBeenCalledTimes(1)

    // Within cooldown -> ignored
    controller.ensureHydrated('hub-mount', { forceIfEmpty: true })
    expect(getAllPages).toHaveBeenCalledTimes(1)

    // Past cooldown -> re-hydrates
    await vi.advanceTimersByTimeAsync(1100)
    controller.ensureHydrated('hub-mount', { forceIfEmpty: true })
    await vi.advanceTimersByTimeAsync(10)
    expect(getAllPages).toHaveBeenCalledTimes(2)

    controller.destroy()
  })

  it('destroy cancels pending timers and resets isInitialLoading', async () => {
    const getAllPages = vi.fn(async () => null)
    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => null),
      getAllPages,
    })

    const store = new TaskManagerStore()
    const controller = new GraphHydrationController({
      store,
      onHydrated: vi.fn(),
      waitScheduleMs: [100, 100, 100],
    })

    await controller.trigger('startup')
    expect(store.isInitialLoading).toBe(true)

    controller.destroy()
    expect(store.isInitialLoading).toBe(false)

    await vi.advanceTimersByTimeAsync(500)
    expect(getAllPages).toHaveBeenCalledTimes(1)
  })

  it('waits for [[Tasks]] metadata blocks on hard refresh and ignores any legacy settings.json keys', async () => {
    const viewSdf = createSavedViewFromState(
      'sdfadsf',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [],
      'view-sdf'
    )
    const viewCow = createSavedViewFromState(
      'COW',
      { preset: 'backlog', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewSdf],
      'view-cow'
    )
    const viewLookHere = createSavedViewFromState(
      'LOOK HERE',
      { preset: 'active', filter: createDefaultFilterState(DEFAULT_SETTINGS), showSubtasks: true },
      [viewSdf, viewCow],
      'view-look'
    )

    const diskState = createEmptyGraphState()
    diskState.savedViews = [viewSdf, viewCow, viewLookHere]
    const diskComment = serializeGraphStateComment(diskState)

    let tasksBlocksLoaded = false
    const updateBlockSpy = vi.fn().mockResolvedValue(undefined)
    const appendBlockSpy = vi.fn().mockResolvedValue(undefined)

    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      App: {
        getUserConfigs: vi.fn(async () => ({
          preferredDateFormat: 'MMM do, yyyy',
          preferredStartOfWeek: 0,
        })),
        getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_main' })),
      },
      Editor: {
        getAllPages: vi.fn(async () => [
          { uuid: 'hub', originalName: 'Tasks', name: 'tasks' },
          { uuid: 't-1', originalName: 'Tasks/(T-1) Task one', name: 'tasks/(t-1) task one' },
        ]),
        getPage: vi.fn(async (name: string) =>
          name.toLowerCase() === 'tasks' ? { uuid: 'hub', name: 'tasks' } : null
        ),
        getPageBlocksTree: vi.fn(async (uuid: string) => {
          if (uuid === 'hub' && tasksBlocksLoaded) {
            return [{ uuid: 'blk-state', content: diskComment }]
          }
          return []
        }),
        createPage: vi.fn(async () => ({ uuid: 'hub', name: 'tasks' })),
        updateBlock: updateBlockSpy,
        appendBlockInPage: appendBlockSpy,
      },
      DB: {
        datascriptQuery: vi.fn(async (q: string) => {
          if (q.includes('tasks/(t-')) {
            return [['tasks/(t-1) task one', 'status:: TODO']]
          }
          return []
        }),
      },
    }

    const store = new TaskManagerStore()
    store.updateSettings({
      savedViews: [viewSdf, viewCow],
    })

    const onHydrated = vi.fn()
    const controller = new GraphHydrationController({
      store,
      getCurrentGraphUrl: async () => 'logseq_local_main',
      onHydrated,
      graphStateSettleScheduleMs: [100, 100, 100],
      nonEmptySettleDelayMs: 100,
    })

    await controller.trigger('startup')
    expect(store.getAllTasks()).toHaveLength(1)
    expect(store.hasLoadedGraphStateFromPage).toBe(false)
    expect(store.settings.savedViews).toEqual([])
    expect(appendBlockSpy).not.toHaveBeenCalled()
    expect(updateBlockSpy).not.toHaveBeenCalled()

    // Now [[Tasks]] blocks finish indexing
    tasksBlocksLoaded = true
    await vi.advanceTimersByTimeAsync(100)

    expect(store.hasLoadedGraphStateFromPage).toBe(true)
    expect(store.settings.savedViews.map((v) => v.name)).toEqual(['sdfadsf', 'COW', 'LOOK HERE'])
    expect(appendBlockSpy).not.toHaveBeenCalled()
    expect(updateBlockSpy).not.toHaveBeenCalled()

    controller.destroy()
  })

})

describe('PageViewsManager + TasksHub loading & hydration integration', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
    vi.restoreAllMocks()
  })

  it('shows "Loading tasks…" while hydrating and populates tasks when store hydrates', async () => {
    let pages: MockPage[] | null = null
    setupMockLogseq({
      getCurrentGraph: vi.fn(async () => ({ url: 'logseq_local_main' })),
      getAllPages: vi.fn(async () => pages),
      getCurrentPage: vi.fn(async () => ({ originalName: 'Tasks Hub', name: 'tasks hub' })),
      datascriptQuery: vi.fn(async (q: string) =>
        pages && q.includes('tasks/(t-')
          ? [['tasks/(t-3) refresh fix', 'status:: Todo']]
          : []
      ),
    })

    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="cp__sidebar-main-content">
          <div class="page relative">
            <div class="ls-page-title"><span class="title">Tasks Hub</span></div>
            <div class="page-blocks-inner"></div>
          </div>
        </div>
      </div>
    `

    const store = new TaskManagerStore()
    store.setInitialLoading(true)
    const ensureHydratedSpy = vi.fn()

    let manager!: PageViewsManager
    const ctx = createMockUiContext({ store, ensureHydrated: ensureHydratedSpy })

    manager = new PageViewsManager(ctx)
    store.subscribe(() => {
      manager.refreshMounted()
    })

    await manager.sync()

    expect(ensureHydratedSpy).toHaveBeenCalledWith('hub-mount', { forceIfEmpty: true })
    expect(document.querySelector('.latm-empty-state')?.textContent).toBe('Loading tasks…')

    // Now DB finishes loading
    pages = [
      { uuid: 'hub', originalName: 'Tasks', name: 'tasks' },
      { uuid: 't-3', originalName: 'Tasks/(T-3) Refresh fix', name: 'tasks/(t-3) refresh fix' },
    ]
    await store.hydrate()
    store.setInitialLoading(false)

    expect(document.querySelector('.latm-empty-state')).toBeNull()
    expect(document.body.textContent).toContain('T-3')
    expect(document.body.textContent).toContain('Refresh fix')

    manager.destroy()
  })
})
