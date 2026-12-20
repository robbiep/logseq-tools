/**
 * RED-12: the detail page's Tasks (Project) / Subtasks (Task) section toggle persists per entity
 * page as `tasksExpanded` in Block 1's `latm` comment, like the Properties toggle (RED-2,
 * `propsExpanded.test.ts`): ONE Block 1 `updateBlock` that stamps neither `edited::` nor
 * `status-changed::`, collapsed (the default) stored by omitting the key, reverted by native undo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { parseBlock1Meta } from '../model/latmBlock1'
import { parseRawProperties } from '../model/properties'
import { answerEmptinessQueries, createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Launch'

describe('tasksExpanded persistence (RED-12)', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0))
    fake = createFakeLogseq({ pages: [{ name: 'Some note', blocks: ['hello'] }] })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    store.dateFormat = 'yyyy-MM-dd'
    mutations = new EntityMutations(store, new TodoSyncManager(store))
    await mutations.createProject({ title: 'Launch' })
    await mutations.createTask({ title: 'Alpha' })
    await mutations.updateTaskFields(TASK, { status: 'In Progress' })
    await mutations.updateTaskOrders([{ ticketId: 'T-1', order: 'a0V' }])
    // Let the creation's `[[Tasks]]` ID-counter write (S3.2) settle first.
    await new Promise((r) => setTimeout(r, 10))
    vi.setSystemTime(new Date(2026, 11, 5, 14, 30))
    for (const spy of [
      fake.Editor.updateBlock,
      fake.Editor.appendBlockInPage,
      fake.Editor.prependBlockInPage,
      fake.Editor.insertBlock,
      fake.Editor.removeBlock,
    ]) {
      spy.mockClear()
    }
  })

  afterEach(() => {
    restore()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const block1 = (page: string) => fake.inspect.contents(page)[0]

  it('defaults to collapsed on new entities (nothing written for it)', () => {
    expect(store.getTask(TASK)!.tasksExpanded).toBe(false)
    expect(store.getProject(PROJECT)!.tasksExpanded).toBe(false)
    expect(block1(TASK)).not.toContain('tasksExpanded')
    expect(block1(PROJECT)).not.toContain('tasksExpanded')
  })

  it.each([
    ['task', TASK],
    ['project', PROJECT],
  ])('%s: one Block 1 write, no edited::/status-changed::/history change, other metadata kept', async (_type, page) => {
    const before = store.getEntityByPageName(page)!
    const propsBefore = parseRawProperties(block1(page))
    const metaBefore = parseBlock1Meta(block1(page))

    await mutations.updateEntityTasksExpanded(before, true)

    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(fake.Editor.updateBlock.mock.calls[0][0]).toBe(fake.inspect.blocks(page)[0].uuid)
    for (const spy of [fake.Editor.appendBlockInPage, fake.Editor.prependBlockInPage, fake.Editor.insertBlock]) {
      expect(spy).not.toHaveBeenCalled()
    }
    const written = block1(page)
    expect(parseRawProperties(written)).toEqual(propsBefore)
    // Status history (and order) untouched.
    expect(parseBlock1Meta(written)).toEqual({ ...metaBefore, tasksExpanded: true })
    expect(written.split('\n').at(-1)).toMatch(/^<!-- latm: .*"tasksExpanded":true/)

    const after = store.getEntityByPageName(page)!
    expect(after.tasksExpanded).toBe(true)
    expect(after.propsExpanded).toBe(false)
    expect(after.editedAt).toBe(before.editedAt)
    expect(after.statusChangedAt).toBe(before.statusChangedAt)
    expect(after.statusHistory).toEqual(before.statusHistory)
    expect(after.rawBlock1Content).toBe(written)
    // The echoed DB change is our own write: DbChangeProcessor must not stamp edited::.
    expect(await mutations.touchEditedTimeIfNeeded(page)).toBe(false)
    expect(parseRawProperties(block1(page))).toEqual(propsBefore)

    // Collapsing drops the key again, leaving Block 1 as it was.
    fake.Editor.updateBlock.mockClear()
    await mutations.updateEntityTasksExpanded(after, false)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(block1(page)).toBe(before.rawBlock1Content)
    expect(store.getEntityByPageName(page)!.tasksExpanded).toBe(false)
  })

  it('is optimistic and writes nothing when the value is unchanged', async () => {
    const run = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)
    await run
    fake.Editor.updateBlock.mockClear()
    await mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('rapid toggles settle on the latest state, in the store and in Block 1', async () => {
    const runs = [true, false, true, false, true].map((v) =>
      mutations.updateEntityTasksExpanded(store.getTask(TASK)!, v)
    )
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)
    await Promise.all(runs)
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)
    expect(parseBlock1Meta(block1(TASK)).tasksExpanded).toBe(true)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(5)
  })

  it('interleaves with Properties toggles of the same page without losing either', async () => {
    const a = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    const b = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const c = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, false)
    expect(store.getTask(TASK)).toMatchObject({ tasksExpanded: false, propsExpanded: true })
    await a
    // The first write's read-back never clobbers the still-queued optimistic values.
    expect(store.getTask(TASK)).toMatchObject({ tasksExpanded: false, propsExpanded: true })
    await Promise.all([b, c])
    expect(store.getTask(TASK)).toMatchObject({ tasksExpanded: false, propsExpanded: true })
    const meta = parseBlock1Meta(block1(TASK))
    expect(meta.tasksExpanded).toBeUndefined()
    expect(meta.propsExpanded).toBe(true)
  })

  it('survives a refresh and a fresh hydration of the page', async () => {
    await mutations.updateEntityTasksExpanded(store.getProject(PROJECT)!, true)
    await store.refreshPages([PROJECT])
    expect(store.getProject(PROJECT)!.tasksExpanded).toBe(true)

    const content = block1(PROJECT)
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes('pre-block?') && query.includes('projects/(p-') ? [[PROJECT.toLowerCase(), content]] : []
    )
    const fresh = new TaskManagerStore()
    await fresh.hydrate()
    expect(fresh.getProject(PROJECT)!.tasksExpanded).toBe(true)
  })

  it('follows an external sync (Block 1 changed on another device)', async () => {
    const uuid = fake.inspect.blocks(TASK)[0].uuid
    await fake.Editor.updateBlock(uuid, block1(TASK).replace('"order":"a0V"', '"order":"a0V","tasksExpanded":true'))
    await store.refreshPages([TASK])
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)

    // A malformed comment falls back to collapsed.
    await fake.Editor.updateBlock(uuid, 'status:: In Progress\n<!-- latm: {"tasksExpanded":tru -->')
    await store.refreshPages([TASK])
    expect(store.getTask(TASK)!.tasksExpanded).toBe(false)
  })

  it('reverts cleanly on undo and reapplies on redo', async () => {
    const previous = block1(TASK)
    await mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    const expanded = block1(TASK)
    const uuid = fake.inspect.blocks(TASK)[0].uuid

    // Native Cmd+Z puts the previous Block 1 back and the page is refreshed from history.
    await fake.Editor.updateBlock(uuid, previous)
    store.dropUnconfirmedWrites([TASK])
    await store.refreshPages([TASK], { fromHistory: new Set([TASK]) })
    expect(store.getTask(TASK)!.tasksExpanded).toBe(false)
    expect(store.getTask(TASK)!.order).toBe('a0V')

    // Cmd+Shift+Z reapplies it.
    await fake.Editor.updateBlock(uuid, expanded)
    await store.refreshPages([TASK], { fromHistory: new Set([TASK]) })
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)
  })

  it('fails without writing on a Block 1 that is not a properties block, reverting the optimistic value', async () => {
    const page = fake.inspect.blocks(TASK)[0]
    await fake.Editor.updateBlock(page.uuid, 'Some prose the user typed')
    await store.refreshPages([TASK])
    fake.Editor.updateBlock.mockClear()
    const task = store.getTask(TASK)!
    expect(task.tasksExpanded).toBe(false)

    await expect(mutations.updateEntityTasksExpanded(task, true)).rejects.toThrow(/Tasks section toggle/)
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(store.getTask(TASK)!.tasksExpanded).toBe(false)
  })

  it('reverts the optimistic value when the write itself fails', async () => {
    fake.Editor.updateBlock.mockRejectedValueOnce(new Error('disk full'))
    const run = mutations.updateEntityTasksExpanded(store.getProject(PROJECT)!, true)
    expect(store.getProject(PROJECT)!.tasksExpanded).toBe(true)
    await expect(run).rejects.toThrow()
    expect(store.getProject(PROJECT)!.tasksExpanded).toBe(false)
    expect(block1(PROJECT)).not.toContain('tasksExpanded')
  })

  it('queued across an entity rename suppresses edited:: on the renamed page and writes tasksExpanded there', async () => {
    answerEmptinessQueries(fake)
    // Start 500ms before a minute boundary so advancing 1s crosses into a new minute while staying
    // inside the 2s own-write suppression window (proving suppression, not same-minute dedupe, skips edited::).
    vi.setSystemTime(new Date(2026, 11, 5, 14, 30, 59, 500))
    const renamed = 'Tasks/(T-1) Beta'
    const realRename = fake.Editor.renamePage.getMockImplementation()!
    let releaseRename!: () => void
    const renameGate = new Promise<void>((r) => (releaseRename = r))
    fake.Editor.renamePage.mockImplementationOnce(async (...args: Parameters<typeof realRename>) => {
      await renameGate
      return realRename(...args)
    })

    const renaming = mutations.renameEntity(TASK, 'Beta')
    await new Promise((r) => setTimeout(r, 10))
    const toggling = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)

    releaseRename()
    await Promise.all([renaming, toggling])

    const after = store.getTask(renamed)!
    expect(after).not.toBeNull()
    expect(after.tasksExpanded).toBe(true)
    expect(parseBlock1Meta(block1(renamed)).tasksExpanded).toBe(true)
    // Own-write suppression must target the renamed page, so an echoed change never stamps edited:: again.
    expect(mutations.isEditedTouchSuppressed(renamed)).toBe(true)
    const propsAfter = parseRawProperties(block1(renamed))
    vi.setSystemTime(new Date(2026, 11, 5, 14, 31, 0, 500))
    expect(await mutations.touchEditedTimeIfNeeded(renamed)).toBe(false)
    expect(parseRawProperties(block1(renamed))).toEqual(propsAfter)
  })

  it('skips cleanly when the entity is deleted while a toggle is queued', async () => {
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    let releaseFirst!: () => void
    const gate = new Promise<void>((r) => (releaseFirst = r))
    fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof realUpdate>) => {
      await gate
      return realUpdate(...args)
    })

    const first = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const second = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    await new Promise((r) => setTimeout(r, 10))
    store.removeLocalEntity(TASK)
    releaseFirst()

    await first
    await expect(second).resolves.toBeUndefined()
    // Only the first write ran; the queued toggle saw the entity was deleted and skipped cleanly.
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
  })

  it('skips cleanly across a graph switch without corrupting the new graph queue state', async () => {
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    let releaseFirst!: () => void
    const gate = new Promise<void>((r) => (releaseFirst = r))
    fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof realUpdate>) => {
      await gate
      return realUpdate(...args)
    })

    const oldUuid = store.getTask(TASK)!.uuid!
    const first = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const second = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    await new Promise((r) => setTimeout(r, 10))

    // Switch graphs while both old writes are pending; seed a new entity reusing the same uuid.
    store.resetForGraphChange()
    mutations.resetForGraphChange()
    const newTask = {
      ...store.getTask(TASK)!,
      entityType: 'task' as const,
      uuid: oldUuid,
      originalName: TASK,
      lowerName: TASK.toLowerCase(),
      ticketId: 'T-1',
      numericId: 1,
      title: 'Alpha',
      status: 'TODO',
      project: null,
      priority: null,
      scheduled: null,
      due: null,
      parentTask: null,
      labels: [],
      order: null,
      rawBlock1Content: 'status:: TODO',
      hasPropertiesBlock: true,
      statusHistory: [],
      propsExpanded: false,
      tasksExpanded: false,
      customProperties: {},
    }
    store.upsertLocalEntity(newTask, false)

    // Hold the new graph's toggle too, then let the old graph's writes fail with GraphChangedError.
    let releaseNew!: () => void
    const newGate = new Promise<void>((r) => (releaseNew = r))
    fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof realUpdate>) => {
      await newGate
      return realUpdate(...args)
    })
    const newToggle = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)

    releaseFirst()
    await expect(first).rejects.toThrow(GraphChangedError)
    await expect(second).rejects.toThrow(GraphChangedError)
    // Old epoch cleanup must not touch the new graph's state or revert its optimistic toggle.
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)

    releaseNew()
    await newToggle
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)
  })
})
