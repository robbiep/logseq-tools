import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

/**
 * B2.4: `refreshPages` / `hydrate` read Logseq, then apply what they read. A read can be
 * older than a local write (in flight when it landed, or answered by Logseq with the
 * pre-write page), so for `localWriteConfirmMs` after a local write a disagreeing read is
 * held back and the page re-read once the window ends.
 */

const NOTE_PAGE = { name: 'Some note', uuid: 'page-note', blocks: ['hello'] }
const TASK_NAME = 'Tasks/(T-1) First'

/** Makes the next call of `method` compute its result now but return it only once released. */
function holdNextCall(
  fake: FakeLogseq,
  method: 'getAllPages' | 'getPageBlocksTree'
): { started: Promise<void>; release: () => void } {
  const mock = fake.Editor[method] as unknown as ReturnType<typeof vi.fn>
  const real = mock.getMockImplementation() as (...args: unknown[]) => Promise<unknown>
  let release!: () => void
  let markStarted!: () => void
  const held = new Promise<void>((r) => (release = r))
  const started = new Promise<void>((r) => (markStarted = r))
  mock.mockImplementationOnce(async (...args: unknown[]) => {
    const result = await real(...args)
    markStarted()
    await held
    return result
  })
  return { started, release }
}

describe('TaskManagerStore stale-read guard (B2.4)', () => {
  let restore: (() => void) | null = null

  afterEach(() => {
    restore?.()
    restore = null
    vi.restoreAllMocks()
  })

  async function setup(): Promise<{
    fake: FakeLogseq
    store: TaskManagerStore
    mutations: EntityMutations
  }> {
    const fake = createFakeLogseq({ pages: [NOTE_PAGE] })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    await mutations.createTask({ title: 'First' })
    return { fake, store, mutations }
  }

  it('refreshPages does not revert a status change made while it was reading the page', async () => {
    const { fake, store, mutations } = await setup()
    const held = holdNextCall(fake, 'getPageBlocksTree')

    const refreshing = store.refreshPages([TASK_NAME])
    await held.started // Block 1 read still has the initial status
    await mutations.updateTaskFields(TASK_NAME, { status: 'In Progress' })
    held.release()
    await refreshing
    expect(store.getTask(TASK_NAME)?.status).toBe('In Progress')
  })

  it('holds back a read issued after a local write that still shows the old page, then re-reads it', async () => {
    const { fake, store } = await setup()
    store.localWriteConfirmMs = 40
    const getTree = fake.Editor.getPageBlocksTree as unknown as ReturnType<typeof vi.fn>

    // In memory only: Logseq keeps serving the old status to every read.
    store.upsertLocalEntity({ ...store.getTask(TASK_NAME)!, status: 'In Progress' })
    await store.refreshPages([TASK_NAME])
    expect(store.getTask(TASK_NAME)?.status).toBe('In Progress')
    expect((await store.hydrate()).ok).toBe(true)
    expect(store.getTask(TASK_NAME)?.status).toBe('In Progress')

    // After the window the page is re-read by itself and what Logseq says wins.
    const callsBefore = getTree.mock.calls.length
    await vi.waitFor(() => expect(store.getTask(TASK_NAME)?.status).toBe('Backlog'), { timeout: 1000 })
    expect(getTree.mock.calls.length).toBeGreaterThan(callsBefore)
  })

  it('an agreeing read confirms the local write, so later external edits apply at once', async () => {
    const { fake, store, mutations } = await setup()
    await mutations.updateTaskFields(TASK_NAME, { status: 'In Progress' })
    await store.refreshPages([TASK_NAME]) // agrees: confirms
    const block1 = fake.inspect.blocks(TASK_NAME)[0]
    await fake.Editor.updateBlock(block1.uuid, block1.content.replace(/status:: .*/, 'status:: Done'))
    await store.refreshPages([TASK_NAME])
    expect(store.getTask(TASK_NAME)?.status).toBe('Done')
  })

  it('does not resurrect a locally removed entity that a read still finds', async () => {
    const { store } = await setup()
    store.removeLocalEntity(TASK_NAME) // the page still exists in Logseq
    await store.refreshPages([TASK_NAME])
    expect(store.getTask(TASK_NAME)).toBeNull()
  })

  it('hydrate keeps entities created or edited locally while the graph was being read', async () => {
    const { fake, store, mutations } = await setup()
    const held = holdNextCall(fake, 'getAllPages')

    const hydrating = store.hydrate()
    await held.started // T-1 read without the status change; T-2 not read at all
    await mutations.updateTaskFields(TASK_NAME, { status: 'In Progress' })
    const { task: second } = await mutations.createTask({ title: 'Second', status: 'Done' })
    held.release()

    expect((await hydrating).ok).toBe(true)
    expect(store.getTask(TASK_NAME)?.status).toBe('In Progress')
    expect(store.getTask(second.originalName)?.status).toBe('Done')
    expect(store.getEntitiesByTicketId('T-2')).toHaveLength(1)
  })

  it('hydrate drops a confirmed entity whose page was deleted externally', async () => {
    const { fake, store } = await setup()
    await store.refreshPages([TASK_NAME]) // confirms the creation
    await fake.Editor.deletePage(TASK_NAME)
    await store.hydrate()
    expect(store.getTask(TASK_NAME)).toBeNull()
  })

  it('resetForGraphChange forgets unconfirmed writes and pending re-reads', async () => {
    const { store } = await setup()
    store.upsertLocalEntity({ ...store.getTask(TASK_NAME)!, status: 'In Progress' })
    await store.refreshPages([TASK_NAME]) // held back: arms a re-read
    store.resetForGraphChange()
    const internals = store as unknown as {
      unconfirmedWrites: Map<string, unknown>
      recheckTimer: unknown
    }
    expect(internals.unconfirmedWrites.size).toBe(0)
    expect(internals.recheckTimer).toBeNull()
  })

  it('touchEditedTimeIfNeeded stamps edited:: onto the current record, not over a newer status', async () => {
    const { fake, store, mutations } = await setup()
    // Let the creation's own-write suppression window lapse.
    vi.spyOn(mutations, 'isEditedTouchSuppressed').mockReturnValue(false)
    // An older `edited::` so the stamp is not skipped as already current.
    store.upsertLocalEntity({ ...store.getTask(TASK_NAME)!, editedAt: 'Jan 1st, 2020 09:00' })

    const held = holdNextCall(fake, 'getPageBlocksTree')
    const touching = mutations.touchEditedTimeIfNeeded(TASK_NAME)
    await held.started
    // A UI status change lands while the stamp's Block 1 patch is in flight.
    store.upsertLocalEntity({ ...store.getTask(TASK_NAME)!, status: 'In Progress' })
    held.release()
    expect(await touching).toBe(true)
    expect(store.getTask(TASK_NAME)?.status).toBe('In Progress')
  })

  it('an undo/redo read applies at once after dropUnconfirmedWrites (B2.6 Cmd+Z within the window)', async () => {
    const { fake, store, mutations } = await setup()
    const before = fake.inspect.contents(TASK_NAME)[0]
    await mutations.updateTaskFields(TASK_NAME, { status: 'In Progress' }, { syncTodos: false })
    expect(store.getTask(TASK_NAME)?.status).toBe('In Progress')

    // Cmd+Z reverts Block 1 well inside the guard window.
    const tree = await logseq.Editor.getPageBlocksTree(TASK_NAME)
    await logseq.Editor.updateBlock(tree![0].uuid, before)
    store.dropUnconfirmedWrites([TASK_NAME])
    await store.refreshPages([TASK_NAME])
    const reverted = store.getTask(TASK_NAME)!
    expect(reverted.status).not.toBe('In Progress')
    expect(reverted.statusHistory).toHaveLength(1)
    store.cancelUnconfirmedRechecks()
  })
})
