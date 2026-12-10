import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations, type BulkProgressEvent } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { HUB_VIEW_WRITE_DEBOUNCE_MS } from '../data/graphState'
import { parseBlock1Meta } from '../model/latmBlock1'
import { createEmptyGraphState, serializeGraphStateComment } from '../model/graphState'
import { parseHubViewStateComment } from '../model/hubViewState'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { HubViewState } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { reportFailure } from '../reportFailure'
import { BulkProgressDialog } from '../ui/bulkProgress'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

/** Lets queued `[[Tasks]]` / status-history writes and the fake's async calls drain. */
const flush = () => new Promise((r) => setTimeout(r, 10))

const GRAPH_A = { name: 'graph-a', url: 'logseq_local_/graphs/graph-a', path: '/graphs/graph-a' }
const GRAPH_B = { name: 'graph-b', url: 'logseq_local_/graphs/graph-b', path: '/graphs/graph-b' }

function taskSeed(n: number, extra = '') {
  return {
    name: `Tasks/(T-${n}) Task ${n}`,
    uuid: `a-page-t-${n}`,
    blocks: [`status:: Todo${extra}`],
  }
}

/** Graph A: four tasks; graph B: one unrelated task, both with no [[Tasks]] page. */
function createGraphs(): { fakeA: FakeLogseq; fakeB: FakeLogseq } {
  const fakeA = createFakeLogseq({
    graph: GRAPH_A,
    pages: [taskSeed(1), taskSeed(2), taskSeed(3), taskSeed(4)],
  })
  const fakeB = createFakeLogseq({
    graph: GRAPH_B,
    pages: [{ name: 'Tasks/(T-1) Other graph task', uuid: 'b-page-t-1', blocks: ['status:: Todo'] }],
  })
  return { fakeA, fakeB }
}

function hubViewStateFixture(activePane: HubViewState['activePane']): HubViewState {
  return {
    activePane,
    tasks: {
      preset: 'active',
      activeViewId: null,
      viewMode: 'list',
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: createDefaultFilterState(DEFAULT_SETTINGS),
    },
    projects: {
      preset: 'backlog',
      activeViewId: null,
      viewMode: 'grid',
      filter: createDefaultProjectFilterState(),
    },
  }
}

function expectGraphUntouched(fake: FakeLogseq, pageNamesBefore: string[]): void {
  expect(fake.inspect.pageNames()).toEqual(pageNamesBefore)
  for (const spy of [
    fake.Editor.createPage,
    fake.Editor.updateBlock,
    fake.Editor.prependBlockInPage,
    fake.Editor.appendBlockInPage,
    fake.Editor.insertBlock,
    fake.Editor.removeBlock,
    fake.Editor.deletePage,
    fake.Editor.renamePage,
  ]) {
    expect(spy).not.toHaveBeenCalled()
  }
}

describe('graph switch during writes', () => {
  let restore: (() => void) | null = null
  let fakeA: FakeLogseq
  let fakeB: FakeLogseq
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(async () => {
    ;({ fakeA, fakeB } = createGraphs())
    restore = installFakeLogseq(fakeA)
    store = new TaskManagerStore()
    await store.hydrate()
    mutations = new EntityMutations(store, new TodoSyncManager(store))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  /** What Logseq + main.ts do on a graph switch: swap the API's graph, then reset the store. */
  function switchToGraphB(opts: { deliverEvent?: boolean } = {}): void {
    ;(globalThis as { logseq?: unknown }).logseq = fakeB
    if (opts.deliverEvent !== false) store.resetForGraphChange()
  }

  /** Switches graphs right after the `n`th Block 1 write in graph A lands. */
  function switchAfterNthWrite(n: number, opts: { deliverEvent?: boolean } = {}): void {
    const real = fakeA.Editor.updateBlock.getMockImplementation()!
    let calls = 0
    fakeA.Editor.updateBlock.mockImplementation(async (...args) => {
      const result = await real(...args)
      calls++
      if (calls === n) switchToGraphB(opts)
      return result
    })
  }

  it('stops a bulk project change at the graph switch, leaving graph B untouched', async () => {
    const bNamesBefore = fakeB.inspect.pageNames()
    switchAfterNthWrite(2)

    const run = mutations.bulkUpdateTaskFields(
      ['Tasks/(T-1) Task 1', 'Tasks/(T-2) Task 2', 'Tasks/(T-3) Task 3', 'Tasks/(T-4) Task 4'],
      { project: 'Projects/(P-1) Launch' }
    )
    await expect(run).rejects.toThrow(GraphChangedError)
    await expect(run).rejects.toThrow(
      'Bulk update interrupted by graph switch: 2 of 4 tasks updated in "graph-a".'
    )
    await flush()

    // Graph A: the first two tasks were updated, the rest were left as they were.
    expect(fakeA.inspect.contents('Tasks/(T-1) Task 1')[0]).toContain(
      'project:: [[Projects/(P-1) Launch]]'
    )
    expect(fakeA.inspect.contents('Tasks/(T-2) Task 2')[0]).toContain('project::')
    expect(fakeA.inspect.contents('Tasks/(T-3) Task 3')).toEqual(['status:: Todo'])
    expect(fakeA.inspect.contents('Tasks/(T-4) Task 4')).toEqual(['status:: Todo'])

    // Graph B: no recreated tasks, no writes at all, and the store holds none of A's tasks.
    expectGraphUntouched(fakeB, bNamesBefore)
    expect(store.getAllTasks()).toEqual([])
  })

  it('never creates pages in graph B when Logseq switched before the plugin got the event', async () => {
    const bNamesBefore = fakeB.inspect.pageNames()
    // The API now targets graph B, but `onCurrentGraphChanged` has not fired yet.
    switchAfterNthWrite(1, { deliverEvent: false })

    await expect(
      mutations.bulkUpdateTaskFields(
        ['Tasks/(T-1) Task 1', 'Tasks/(T-2) Task 2', 'Tasks/(T-3) Task 3'],
        { project: 'Projects/(P-1) Launch' }
      )
    ).rejects.toThrow('Page "Tasks/(T-2) Task 2" no longer exists.')

    expectGraphUntouched(fakeB, bNamesBefore)
  })

  it('keeps label colors and status history from the old graph out of the new one', async () => {
    switchAfterNthWrite(1)

    await expect(
      mutations.bulkUpdateTaskFields(['Tasks/(T-1) Task 1', 'Tasks/(T-2) Task 2'], {
        status: 'Done',
        labels: ['graph-a-label'],
      })
    ).rejects.toThrow(GraphChangedError)
    await flush()

    // Graph B hydrates (no [[Tasks]] page => settles as confirmed-absent): nothing is flushed.
    await store.hydrate()
    await flush()
    expect(store.hasSettledGraphState).toBe(true)
    expect(fakeB.inspect.page('Tasks')).toBeNull()
    expect(store.settings.labelColors).not.toHaveProperty('graph-a-label')
  })

  it('never adopts a [[Tasks]] read-and-merge result into the next graph', async () => {
    const bNamesBefore = fakeB.inspect.pageNames()
    const initial = createEmptyGraphState()
    fakeA.addPage({
      name: 'Tasks',
      blocks: [{ uuid: 'tasks-state', content: serializeGraphStateComment(initial) }],
    })
    await store.refreshGraphStateFromTasksPage()
    // Another machine syncs a label color into graph A's [[Tasks]].
    await fakeA.Editor.updateBlock(
      'tasks-state',
      serializeGraphStateComment({ ...initial, labelColors: { remote: '#111111' } })
    )
    // The merged write lands in graph A, but Logseq switches graphs while it is in flight.
    const real = fakeA.Editor.updateBlock.getMockImplementation()!
    fakeA.Editor.updateBlock.mockImplementation(async (...args) => {
      const result = await real(...args)
      if (args[0] === 'tasks-state') switchToGraphB()
      return result
    })
    const listener = vi.fn()
    store.subscribe(listener)

    store.updateGraphState({ labelColors: { mine: '#222222' } })
    listener.mockClear()
    await flush()

    expect(fakeA.inspect.contents('Tasks')[0]).toContain('"remote":"#111111"')
    expect(fakeA.inspect.contents('Tasks')[0]).toContain('"mine":"#222222"')
    // onMerged was dropped: graph B's store state has neither graph A color, and no
    // notify() beyond the graph reset itself.
    expect(store.settings.labelColors).toEqual({})
    expect(listener).toHaveBeenCalledTimes(1)
    expectGraphUntouched(fakeB, bNamesBefore)
  })

  it('M-03: a hydration spanning a graph switch never writes graph A\'s ID counter to graph B', async () => {
    fakeA.addPage({
      name: 'Tasks',
      uuid: 'a-tasks',
      blocks: [serializeGraphStateComment({ ...createEmptyGraphState(), nextTaskId: 500 })],
    })
    fakeB.addPage({
      name: 'Tasks',
      uuid: 'b-tasks',
      blocks: [serializeGraphStateComment({ ...createEmptyGraphState(), nextTaskId: 5 })],
    })
    const fresh = new TaskManagerStore()
    // Logseq switches graphs right after graph A's [[Tasks]] read resolves.
    const realTree = fakeA.Editor.getPageBlocksTree.getMockImplementation()!
    fakeA.Editor.getPageBlocksTree.mockImplementation(async (...args) => {
      const blocks = await realTree(...args)
      if (args[0] === 'a-tasks') {
        ;(globalThis as { logseq?: unknown }).logseq = fakeB
        fresh.resetForGraphChange()
        void fresh.hydrate()
      }
      return blocks
    })

    await fresh.hydrate()
    await flush()

    expect(fresh.settings.nextTaskId).toBe(5)
    expect(fresh.getEntityByPageName('Tasks/(T-2) Task 2')).toBeNull()
    expect(fakeB.inspect.contents('Tasks')[0]).toContain('"nextTaskId":5')
    expect(fakeB.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('M-03: a [[Tasks]] refresh spanning a graph switch adopts nothing', async () => {
    fakeA.addPage({
      name: 'Tasks',
      blocks: [serializeGraphStateComment({ ...createEmptyGraphState(), labelColors: { a: '#111111' } })],
    })
    const realGetPage = fakeA.Editor.getPage.getMockImplementation()!
    fakeA.Editor.getPage.mockImplementation(async (...args) => {
      const page = await realGetPage(...args)
      if (args[0] === 'Tasks') switchToGraphB()
      return page
    })

    await expect(store.refreshGraphStateFromTasksPage()).resolves.toBe(false)

    expect(store.settings.labelColors).toEqual({})
  })

  it('M-19: refreshPages spanning a graph switch never caches graph A\'s entity', async () => {
    const real = fakeA.Editor.getPageBlocksTree.getMockImplementation()!
    fakeA.Editor.getPageBlocksTree.mockImplementation(async (...args) => {
      const blocks = await real(...args)
      switchToGraphB()
      return blocks
    })

    await store.refreshPages(['Tasks/(T-1) Task 1', 'Tasks/(T-2) Task 2'])

    expect(store.getEntityByPageName('Tasks/(T-1) Task 1')).toBeNull()
    expect(store.getEntityByPageName('Tasks/(T-2) Task 2')).toBeNull()
  })

  it('cancels a pending debounced Hub view write on graph switch so it never lands on graph B', async () => {
    vi.useFakeTimers()
    try {
      const bNamesBefore = fakeB.inspect.pageNames()
      const hub = hubViewStateFixture('projects')
      store.updateGraphState({ hubViewState: hub }, { notify: false })

      switchToGraphB()
      await vi.advanceTimersByTimeAsync(HUB_VIEW_WRITE_DEBOUNCE_MS * 2)
      await store.flushPendingWrites()

      expect(fakeA.inspect.page('Tasks')).toBeNull()
      expectGraphUntouched(fakeB, bNamesBefore)
    } finally {
      vi.useRealTimers()
    }
  })

  it('flushPendingWrites() writes a pending debounced Hub view immediately', async () => {
    vi.useFakeTimers()
    try {
      store.updateGraphState({ hubViewState: hubViewStateFixture('projects') }, { notify: false })
      expect(fakeA.inspect.page('Tasks')).toBeNull() // still debounced

      await store.flushPendingWrites()

      const contents = fakeA.inspect.contents('Tasks')
      expect(contents).toHaveLength(1)
      expect(parseHubViewStateComment(contents[0]).parsed).toMatchObject({ v: 1, activePane: 'projects' })
      expect(contents[0]).not.toContain('latm-state:')

      // The cancelled timer does not write a second time.
      fakeA.Editor.updateBlock.mockClear()
      fakeA.Editor.appendBlockInPage.mockClear()
      await vi.advanceTimersByTimeAsync(HUB_VIEW_WRITE_DEBOUNCE_MS * 2)
      expect(fakeA.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fakeA.Editor.appendBlockInPage).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('lands status and its history entry in ONE Block 1 write before a graph switch (B2.6)', async () => {
    const bNamesBefore = fakeB.inspect.pageNames()
    switchAfterNthWrite(1)

    const run = mutations.updateTaskFields(
      'Tasks/(T-1) Task 1',
      { status: 'Done' },
      { syncTodos: false }
    )
    await expect(run).rejects.toThrow(GraphChangedError)
    await expect(run).rejects.toMatchObject({ landed: true })
    await flush()

    // Graph A: the single Block 1 write carries the status and its transition; no other block.
    const contents = fakeA.inspect.contents('Tasks/(T-1) Task 1')
    expect(contents).toHaveLength(1)
    expect(contents[0]).toContain('status:: Done')
    expect(parseBlock1Meta(contents[0]).history.at(-1)).toMatchObject({ to: 'Done' })
    expect(fakeA.Editor.appendBlockInPage).not.toHaveBeenCalled()
    // Graph B: untouched, and the new graph's store holds nothing from graph A.
    expectGraphUntouched(fakeB, bNamesBefore)
    expect(store.getAllTasks()).toEqual([])
  })

  it('reports bulk progress per item and a final done event, also when interrupted', async () => {
    const events: BulkProgressEvent[] = []
    mutations.setBulkProgressListener((e) => events.push(e))
    switchAfterNthWrite(2)

    await expect(
      mutations.bulkUpdateTaskFields(
        ['Tasks/(T-1) Task 1', 'Tasks/(T-1) Task 1', ' ', 'Tasks/(T-2) Task 2', 'Tasks/(T-3) Task 3'],
        { priority: 'High' }
      )
    ).rejects.toThrow('2 of 3 tasks updated')
    // Duplicates and blanks are dropped; item 2's write landed before the switch was seen.
    expect(events.map(({ completed, total, done }) => [completed, total, done])).toEqual([
      [0, 3, false],
      [1, 3, false],
      [2, 3, false],
      [2, 3, true],
    ])
    expect(new Set(events.map((e) => e.id)).size).toBe(1)
  })

  it('does not count a bulk delete whose subtask re-parenting was cut short', async () => {
    await mutations.updateTaskFields('Tasks/(T-2) Task 2', { parentTask: 'Tasks/(T-1) Task 1' })
    switchAfterNthWrite(1) // the re-parenting write of T-2

    await expect(mutations.bulkDeleteTasks(['Tasks/(T-1) Task 1'])).rejects.toThrow(
      '0 of 1 task deleted in "graph-a".'
    )
    expect(fakeA.inspect.page('Tasks/(T-1) Task 1')).not.toBeNull()
    expect(fakeB.Editor.deletePage).not.toHaveBeenCalled()
  })

  it('tells the user a single edit was saved when only its follow-ups were skipped', async () => {
    await mutations.updateTaskFields('Tasks/(T-2) Task 2', { parentTask: 'Tasks/(T-1) Task 1' })
    const bNamesBefore = fakeB.inspect.pageNames()
    switchAfterNthWrite(1) // T-1's own write; the project cascade to T-2 must not run

    const run = mutations.updateTaskFields('Tasks/(T-1) Task 1', { project: 'Projects/(P-1) Launch' })
    await expect(run).rejects.toBeInstanceOf(GraphChangedError)
    await expect(run).rejects.toThrow('it was saved, but follow-up updates')
    expect(fakeA.inspect.contents('Tasks/(T-1) Task 1')[0]).toContain('project::')
    expect(fakeA.inspect.contents('Tasks/(T-2) Task 2')[0]).not.toContain('project::')
    expectGraphUntouched(fakeB, bNamesBefore)
  })

  it('stops a multi-task order write at the graph switch, leaving graph B untouched', async () => {
    const bNamesBefore = fakeB.inspect.pageNames()
    // Each rank is one Block 1 write: switch right after the first.
    switchAfterNthWrite(1)

    const run = mutations.updateTaskOrders([
      { ticketId: 'T-3', order: 'a0' },
      { ticketId: 'T-1', order: 'a1' },
    ])
    await expect(run).rejects.toThrow(GraphChangedError)
    await flush()

    // Graph A: only the first page got its rank (in Block 1's latm comment).
    expect(fakeA.inspect.contents('Tasks/(T-3) Task 3')).toEqual([
      'status:: Todo\n<!-- latm: {"v":1,"order":"a0"} -->',
    ])
    expect(fakeA.inspect.contents('Tasks/(T-1) Task 1')).toEqual(['status:: Todo'])
    // Graph B: nothing written or created, and no rank from graph A leaks into its store.
    expectGraphUntouched(fakeB, bNamesBefore)
    expect(store.getAllTasks()).toEqual([])
  })

  it('reverts optimistic ranks that were not written when an order write fails', async () => {
    await fakeA.Editor.deletePage('Tasks/(T-2) Task 2')
    fakeA.Editor.appendBlockInPage.mockClear()
    fakeA.Editor.createPage.mockClear()
    const ranked: Array<string | null | undefined> = []
    const unsubscribe = store.subscribe(() => ranked.push(store.getTask('Tasks/(T-2) Task 2')?.order))

    await expect(
      mutations.updateTaskOrders([
        { ticketId: 'T-1', order: 'a0' },
        { ticketId: 'T-2', order: 'a1' },
      ])
    ).rejects.toThrow('Page "Tasks/(T-2) Task 2" no longer exists.')
    unsubscribe()

    // Applied optimistically (one notify), then reverted (one notify); T-1's landed rank stays.
    expect(ranked).toEqual(['a1', null])
    expect(store.getTask('Tasks/(T-1) Task 1')?.order).toBe('a0')
    expect(fakeA.inspect.contents('Tasks/(T-1) Task 1')).toEqual([
      'status:: Todo\n<!-- latm: {"v":1,"order":"a0"} -->',
    ])
    // Addressed by uuid: the deleted page is never recreated by name.
    expect(fakeA.inspect.page('Tasks/(T-2) Task 2')).toBeNull()
    expect(fakeA.Editor.appendBlockInPage).not.toHaveBeenCalled()
    expect(fakeA.Editor.createPage).not.toHaveBeenCalled()
  })

  it('refuses to recreate a deleted entity page instead of writing by name', async () => {
    await fakeA.Editor.deletePage('Tasks/(T-3) Task 3')
    fakeA.Editor.prependBlockInPage.mockClear()
    fakeA.Editor.createPage.mockClear()

    await expect(
      mutations.updateTaskFields('Tasks/(T-3) Task 3', { priority: 'High' })
    ).rejects.toThrow('Page "Tasks/(T-3) Task 3" no longer exists.')
    expect(fakeA.inspect.page('Tasks/(T-3) Task 3')).toBeNull()
    expect(fakeA.Editor.prependBlockInPage).not.toHaveBeenCalled()
    expect(fakeA.Editor.createPage).not.toHaveBeenCalled()
  })
})

describe('reportFailure with GraphChangedError', () => {
  it('shows the message as a warning toast without the failure label', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const showToast = vi.fn()
    reportFailure({ showToast }, Promise.reject(new GraphChangedError('Interrupted: 2 of 4.')))
    await flush()
    expect(showToast).toHaveBeenCalledWith('Interrupted: 2 of 4.', 'warning')
  })
})

describe('BulkProgressDialog', () => {
  let dialog: BulkProgressDialog

  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    dialog = new BulkProgressDialog(document, { showDelayMs: 200 })
  })

  afterEach(() => {
    dialog.destroy()
    vi.useRealTimers()
  })

  const el = () => document.querySelector('[data-latm-mount="bulk-progress"]')
  const countText = () => document.querySelector('.latm-bulk-progress-count')?.textContent
  const fillWidth = () =>
    (document.querySelector('.latm-bulk-progress-fill') as HTMLElement | null)?.style.width

  it('shows the warning with progress after the delay and closes itself when done', () => {
    dialog.handle({ id: 1, total: 4, completed: 0, done: false })
    expect(el()).toBeNull()
    vi.advanceTimersByTime(200)

    expect(el()).not.toBeNull()
    expect(el()?.querySelector('[role="alertdialog"]')).not.toBeNull()
    expect(el()?.textContent).toContain('WARNING')
    expect(el()?.textContent).toContain(
      'Bulk update in progress. Navigating away can cause errors.'
    )
    expect(countText()).toBe('0 of 4 complete.')

    dialog.handle({ id: 1, total: 4, completed: 3, done: false })
    expect(countText()).toBe('3 of 4 complete.')
    expect(fillWidth()).toBe('75%')
    const bar = document.querySelector('[role="progressbar"]')
    expect(bar?.getAttribute('aria-valuenow')).toBe('3')
    expect(bar?.getAttribute('aria-valuemax')).toBe('4')

    // Clicking the backdrop does not dismiss it.
    ;(el() as HTMLElement).click()
    expect(el()).not.toBeNull()

    dialog.handle({ id: 1, total: 4, completed: 4, done: true })
    expect(el()).toBeNull()
  })

  it('never appears for operations that finish within the delay', () => {
    dialog.handle({ id: 1, total: 2, completed: 0, done: false })
    dialog.handle({ id: 1, total: 2, completed: 2, done: true })
    vi.advanceTimersByTime(500)
    expect(el()).toBeNull()
  })

  it('sums overlapping operations without the count going backwards', () => {
    dialog.handle({ id: 1, total: 3, completed: 0, done: false })
    dialog.handle({ id: 2, total: 3, completed: 0, done: false })
    vi.advanceTimersByTime(200)
    expect(countText()).toBe('0 of 6 complete.')

    dialog.handle({ id: 1, total: 3, completed: 3, done: true })
    expect(countText()).toBe('3 of 6 complete.')
    dialog.handle({ id: 2, total: 3, completed: 1, done: false })
    expect(countText()).toBe('4 of 6 complete.')
    dialog.handle({ id: 2, total: 3, completed: 3, done: true })
    expect(el()).toBeNull()
  })

  it('Dismiss hides it for the rest of the batch; a later batch shows it again', () => {
    dialog.handle({ id: 1, total: 5, completed: 1, done: false })
    vi.advanceTimersByTime(200)
    ;(document.querySelector('[data-latm-bulk-progress-dismiss]') as HTMLButtonElement).click()
    expect(el()).toBeNull()

    dialog.handle({ id: 1, total: 5, completed: 2, done: false })
    dialog.handle({ id: 2, total: 2, completed: 0, done: false })
    vi.advanceTimersByTime(500)
    expect(el()).toBeNull()

    dialog.handle({ id: 1, total: 5, completed: 5, done: true })
    dialog.handle({ id: 2, total: 2, completed: 2, done: true })
    dialog.handle({ id: 3, total: 2, completed: 0, done: false })
    vi.advanceTimersByTime(200)
    expect(countText()).toBe('0 of 2 complete.')
  })
})
