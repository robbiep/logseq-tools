import { afterEach, describe, expect, it, vi } from 'vitest'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  createFakeLogseq,
  installFakeLogseq,
  type FakeLogseq,
  type FakePageSeed,
} from './helpers/logseqFake'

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

  it('skips getAllPages() once the store has hydrated', async () => {
    const { fake, store, mutations } = await setup([
      NOTE_PAGE,
      { name: 'Tasks/(T-3) Existing', uuid: 'page-t-3', blocks: ['status:: Todo'] },
    ])
    expect(store.hasHydratedGraph).toBe(true)
    fake.Editor.getAllPages.mockClear()

    const { task } = await mutations.createTask({ title: 'New' })

    expect(fake.Editor.getAllPages).not.toHaveBeenCalled()
    expect(task.ticketId).toBe('T-4')
  })

  it('falls back to getAllPages() before hydration and respects unseen IDs', async () => {
    const { fake, store, mutations } = await setup(
      [NOTE_PAGE, { name: 'Tasks/(T-5) Unseen', uuid: 'page-t-5', blocks: ['status:: Todo'] }],
      { hydrate: false }
    )
    expect(store.hasHydratedGraph).toBe(false)

    const { task } = await mutations.createTask({ title: 'New' })

    expect(fake.Editor.getAllPages).toHaveBeenCalled()
    expect(task.ticketId).toBe('T-6')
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
