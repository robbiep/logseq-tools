/**
 * RED-2 / RED-12: the detail page's Properties (`propsExpanded`) and Tasks / Subtasks section
 * (`tasksExpanded`) toggles persist per entity page in Block 1's `latm` comment, written with ONE
 * Block 1 `updateBlock` that stamps neither `edited::` nor `status-changed::` (like a manual-order
 * write), sharing `withBlock1WriteLock` so concurrent writes never clobber each other and native
 * undo reverts them cleanly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DbChangeProcessor } from '../data/dbChangeProcessor'
import { GraphChangedError } from '../data/graphChanged'
import { EntityMutations } from '../data/mutations'
import { TicketReconciler } from '../data/reconcile'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { parseBlock1Meta } from '../model/latmBlock1'
import { parseRawProperties } from '../model/properties'
import type { EntityRecord } from '../model/types'
import { answerEmptinessQueries, createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Launch'

type ToggleField = 'propsExpanded' | 'tasksExpanded'
interface ToggleSpec {
  field: ToggleField
  write: (m: EntityMutations, e: EntityRecord, expanded: boolean) => Promise<void>
  errRe: RegExp
}

const TOGGLES: readonly ToggleSpec[] = [
  { field: 'propsExpanded', write: (m, e, v) => m.updateEntityPropsExpanded(e, v), errRe: /Properties toggle/ },
  { field: 'tasksExpanded', write: (m, e, v) => m.updateEntityTasksExpanded(e, v), errRe: /Tasks section toggle/ },
]

function createProcessor(
  store: TaskManagerStore,
  mutations: EntityMutations,
  todoSync: TodoSyncManager,
  reconciler: TicketReconciler,
  fake: FakeLogseq
): DbChangeProcessor {
  return new DbChangeProcessor({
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
}

function clearWriteSpies(fake: FakeLogseq): void {
  for (const spy of [
    fake.Editor.updateBlock,
    fake.Editor.appendBlockInPage,
    fake.Editor.prependBlockInPage,
    fake.Editor.insertBlock,
    fake.Editor.removeBlock,
  ]) {
    spy.mockClear()
  }
}

describe('Block 1 disclosure toggles (RED-2, RED-12)', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let todoSync: TodoSyncManager
  let mutations: EntityMutations
  let reconciler: TicketReconciler

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0))
    fake = createFakeLogseq({ pages: [{ name: 'Some note', blocks: ['hello'] }] })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    store.dateFormat = 'yyyy-MM-dd'
    todoSync = new TodoSyncManager(store)
    mutations = new EntityMutations(store, todoSync)
    reconciler = new TicketReconciler(store, mutations, { showToast: vi.fn() })
    await mutations.createProject({ title: 'Launch' })
    await mutations.createTask({ title: 'Alpha' })
    await mutations.updateTaskFields(TASK, { status: 'In Progress' })
    await mutations.updateTaskOrders([{ ticketId: 'T-1', order: 'a0V' }])
    // Let the creation's `[[Tasks]]` ID-counter write (S3.2) settle first.
    await new Promise((r) => setTimeout(r, 10))
    vi.setSystemTime(new Date(2026, 11, 5, 14, 30))
    clearWriteSpies(fake)
  })

  afterEach(() => {
    restore()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const block1 = (page: string) => fake.inspect.contents(page)[0]
  const holdFirstUpdate = () => {
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof realUpdate>) => {
      await gate
      return realUpdate(...args)
    })
    return { realUpdate, release }
  }

  it('defaults both toggles to collapsed on new entities (nothing written for them)', () => {
    for (const page of [TASK, PROJECT]) {
      const entity = store.getEntityByPageName(page)!
      expect(entity.propsExpanded).toBe(false)
      expect(entity.tasksExpanded).toBe(false)
      expect(block1(page)).not.toContain('propsExpanded')
      expect(block1(page)).not.toContain('tasksExpanded')
    }
  })

  describe.each(TOGGLES)('$field', ({ field, write, errRe }) => {
    const otherField: ToggleField = field === 'propsExpanded' ? 'tasksExpanded' : 'propsExpanded'

    it.each([
      ['task', TASK],
      ['project', PROJECT],
    ])('%s: one Block 1 write, no edited::/status-changed::/history change, other metadata kept', async (_type, page) => {
      const before = store.getEntityByPageName(page)!
      const propsBefore = parseRawProperties(block1(page))
      const metaBefore = parseBlock1Meta(block1(page))

      await write(mutations, before, true)

      expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
      expect(fake.Editor.updateBlock.mock.calls[0][0]).toBe(fake.inspect.blocks(page)[0].uuid)
      for (const spy of [fake.Editor.appendBlockInPage, fake.Editor.prependBlockInPage, fake.Editor.insertBlock]) {
        expect(spy).not.toHaveBeenCalled()
      }
      const written = block1(page)
      expect(parseRawProperties(written)).toEqual(propsBefore)
      expect(parseBlock1Meta(written)).toEqual({ ...metaBefore, [field]: true })
      expect(written.split('\n').at(-1)).toMatch(new RegExp(`^<!-- latm: .*"${field}":true`))

      const after = store.getEntityByPageName(page)!
      expect(after[field]).toBe(true)
      expect(after[otherField]).toBe(false)
      expect(after.editedAt).toBe(before.editedAt)
      expect(after.statusChangedAt).toBe(before.statusChangedAt)
      expect(after.statusHistory).toEqual(before.statusHistory)
      expect(after.rawBlock1Content).toBe(written)
      // Own-write suppression: echoed DB change must not stamp edited::.
      expect(await mutations.touchEditedTimeIfNeeded(page)).toBe(false)
      expect(parseRawProperties(block1(page))).toEqual(propsBefore)

      // Collapsing drops the key again, leaving Block 1 as it was.
      fake.Editor.updateBlock.mockClear()
      await write(mutations, after, false)
      expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
      expect(block1(page)).toBe(before.rawBlock1Content)
      expect(store.getEntityByPageName(page)![field]).toBe(false)
    })

    it('is optimistic and writes nothing when the value is unchanged', async () => {
      const run = write(mutations, store.getTask(TASK)!, true)
      expect(store.getTask(TASK)![field]).toBe(true)
      await run
      fake.Editor.updateBlock.mockClear()
      await write(mutations, store.getTask(TASK)!, true)
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    })

    it('rapid toggles settle on the latest state in store and Block 1', async () => {
      const runs = [true, false, true, false, true].map((v) => write(mutations, store.getTask(TASK)!, v))
      expect(store.getTask(TASK)![field]).toBe(true)
      await Promise.all(runs)
      expect(store.getTask(TASK)![field]).toBe(true)
      expect(parseBlock1Meta(block1(TASK))[field]).toBe(true)
      expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(5)

      const expand = write(mutations, store.getTask(TASK)!, true)
      const collapse = write(mutations, store.getTask(TASK)!, false)
      expect(store.getTask(TASK)![field]).toBe(false)
      await expand
      expect(store.getTask(TASK)![field]).toBe(false)
      await collapse
      expect(store.getTask(TASK)![field]).toBe(false)
      expect(block1(TASK)).not.toContain(field)
    })

    it('survives a refresh and a fresh hydration of the page', async () => {
      const page = field === 'propsExpanded' ? TASK : PROJECT
      const needle = field === 'propsExpanded' ? 'tasks/(t-' : 'projects/(p-'
      await write(mutations, store.getEntityByPageName(page)!, true)
      await store.refreshPages([page])
      expect(store.getEntityByPageName(page)![field]).toBe(true)

      const content = block1(page)
      fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
        query.includes('pre-block?') && query.includes(needle) ? [[page.toLowerCase(), content]] : []
      )
      const fresh = new TaskManagerStore()
      await fresh.hydrate()
      expect(fresh.getEntityByPageName(page)![field]).toBe(true)
      if (field === 'propsExpanded') expect(fresh.getTask(TASK)!.order).toBe('a0V')
    })

    it('follows an external sync and falls back to collapsed on malformed JSON', async () => {
      const uuid = fake.inspect.blocks(TASK)[0].uuid
      await fake.Editor.updateBlock(uuid, block1(TASK).replace('"order":"a0V"', `"order":"a0V","${field}":true`))
      await store.refreshPages([TASK])
      expect(store.getTask(TASK)![field]).toBe(true)

      await fake.Editor.updateBlock(uuid, `status:: In Progress\n<!-- latm: {"${field}":tru -->`)
      await store.refreshPages([TASK])
      expect(store.getTask(TASK)![field]).toBe(false)
    })

    it('reverts cleanly on undo and reapplies on redo through DbChangeProcessor with zero write-backs', async () => {
      const processor = createProcessor(store, mutations, todoSync, reconciler, fake)
      const before = store.getTask(TASK)!
      const previous = block1(TASK)
      await write(mutations, before, true)
      const expanded = block1(TASK)
      expect(store.getTask(TASK)![field]).toBe(true)

      const uuid = fake.inspect.blocks(TASK)[0].uuid
      // Simulate Logseq native Cmd+Z restoring Block 1 and emitting a history DB change.
      await fake.Editor.updateBlock(uuid, previous)
      clearWriteSpies(fake)
      processor.enqueue([fake.inspect.blocks(TASK)[0]], { fromHistory: true })
      await processor.flush()

      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      const undone = store.getTask(TASK)!
      expect(undone[field]).toBe(false)
      expect(undone.rawBlock1Content).toBe(previous)
      expect(undone.order).toBe('a0V')
      expect(undone.editedAt).toBe(before.editedAt)
      expect(undone.statusHistory).toEqual(before.statusHistory)

      // Simulate Cmd+Shift+Z redoing Block 1 through DbChangeProcessor.
      await fake.Editor.updateBlock(uuid, expanded)
      clearWriteSpies(fake)
      processor.enqueue([fake.inspect.blocks(TASK)[0]], { fromHistory: true })
      await processor.flush()

      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(store.getTask(TASK)![field]).toBe(true)
    })

    it('fails without writing on a non-properties Block 1 and reverts the optimistic value', async () => {
      const b1 = fake.inspect.blocks(TASK)[0]
      await fake.Editor.updateBlock(b1.uuid, 'Some prose the user typed')
      await store.refreshPages([TASK])
      fake.Editor.updateBlock.mockClear()

      await expect(write(mutations, store.getTask(TASK)!, true)).rejects.toThrow(errRe)
      expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
      expect(fake.Editor.prependBlockInPage).not.toHaveBeenCalled()
      expect(store.getTask(TASK)![field]).toBe(false)
    })

    it('reverts the optimistic value when the write itself fails', async () => {
      fake.Editor.updateBlock.mockRejectedValueOnce(new Error('disk full'))
      const run = write(mutations, store.getProject(PROJECT)!, true)
      expect(store.getProject(PROJECT)![field]).toBe(true)
      await expect(run).rejects.toThrow(/disk full/)
      expect(store.getProject(PROJECT)![field]).toBe(false)
      expect(block1(PROJECT)).not.toContain(field)
    })
  })

  it('rapid double-toggle (false -> true -> false) failure rollbacks revert to the last confirmed state', async () => {
    fake.Editor.getPageBlocksTree
      .mockRejectedValueOnce(new Error('disk full 1'))
      .mockRejectedValueOnce(new Error('disk full 2'))
    const expandBothFail = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const collapseBothFail = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, false)
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)

    await expect(expandBothFail).rejects.toThrow(/disk full 1/)
    await expect(collapseBothFail).rejects.toThrow(/disk full 2/)
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
    expect(block1(TASK)).not.toContain('propsExpanded')
    await store.refreshPages([TASK])
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)

    // First succeeds, second fails -> reverts to confirmed true.
    const real = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock
      .mockImplementationOnce(real)
      .mockRejectedValueOnce(new Error('disk full 2'))
    const expandOk = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const collapseFail = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, false)
    await expandOk
    await expect(collapseFail).rejects.toThrow(/disk full 2/)
    expect(store.getTask(TASK)!.propsExpanded).toBe(true)
    expect(parseBlock1Meta(block1(TASK)).propsExpanded).toBe(true)
  })

  it('isolates toggles by page uuid / lowerName when two pages temporarily share a duplicate ticketId', async () => {
    const dup = 'Tasks/(T-1) Duplicate'
    fake.addPage({ name: dup, uuid: 'dup-t1', blocks: ['status:: Todo'] })
    await store.hydrate()
    const alpha = store.getTask(TASK)!
    const beta = store.getTask(dup)!
    expect(alpha.ticketId).toBe('T-1')
    expect(beta.ticketId).toBe('T-1')
    expect(alpha.uuid).not.toBe(beta.uuid)
    clearWriteSpies(fake)

    await mutations.updateEntityPropsExpanded(alpha, true)
    await mutations.updateEntityTasksExpanded(alpha, true)

    expect(store.getTask(TASK)).toMatchObject({ propsExpanded: true, tasksExpanded: true })
    expect(store.getTask(dup)).toMatchObject({ propsExpanded: false, tasksExpanded: false })
    expect(block1(dup)).toBe('status:: Todo')

    await mutations.updateEntityTasksExpanded(beta, true)
    expect(store.getTask(TASK)).toMatchObject({ propsExpanded: true, tasksExpanded: true })
    expect(store.getTask(dup)).toMatchObject({ propsExpanded: false, tasksExpanded: true })
  })

  it('interleaves propsExpanded and tasksExpanded on the same page without losing either', async () => {
    const a = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    const b = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const c = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, false)
    expect(store.getTask(TASK)).toMatchObject({ tasksExpanded: false, propsExpanded: true })
    await a
    expect(store.getTask(TASK)).toMatchObject({ tasksExpanded: false, propsExpanded: true })
    await Promise.all([b, c])
    expect(store.getTask(TASK)).toMatchObject({ tasksExpanded: false, propsExpanded: true })
    const meta = parseBlock1Meta(block1(TASK))
    expect(meta.tasksExpanded).toBeUndefined()
    expect(meta.propsExpanded).toBe(true)
  })

  it('serializes toggles with field edits and custom property writes in either order (and without cached uuid)', async () => {
    store.updateGraphState(
      { customProperties: [{ key: 'budget', label: 'Budget', type: 'number', appliesTo: 'both' }] },
      { persist: false }
    )
    // Toggle-then-edit on Task.
    const gate1 = holdFirstUpdate()
    const toggle = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const statusEdit = mutations.updateTaskFields(TASK, { status: 'Done' }, { syncTodos: false })
    const customEdit = mutations.updateCustomProperty(store.getTask(TASK)!, 'budget', '42')
    await new Promise((r) => setTimeout(r, 10))
    gate1.release()
    await Promise.all([toggle, statusEdit, customEdit])
    expect(store.getTask(TASK)).toMatchObject({ propsExpanded: true, status: 'Done' })
    expect(store.getTask(TASK)!.customProperties.budget).toBe('42')
    expect(parseBlock1Meta(block1(TASK)).propsExpanded).toBe(true)
    expect(parseRawProperties(block1(TASK))).toMatchObject({ status: 'Done', budget: '42' })

    // Edit-then-toggle on Project.
    const gate2 = holdFirstUpdate()
    const fieldEdit = mutations.updateProjectFields(PROJECT, { priority: 'High' })
    await new Promise((r) => setTimeout(r, 10))
    const pToggle = mutations.updateEntityPropsExpanded(store.getProject(PROJECT)!, true)
    expect(store.getProject(PROJECT)!.propsExpanded).toBe(true)
    gate2.release()
    await fieldEdit
    expect(store.getProject(PROJECT)).toMatchObject({ propsExpanded: true, priority: 'High' })
    await pToggle
    expect(parseBlock1Meta(block1(PROJECT)).propsExpanded).toBe(true)
    expect(parseRawProperties(block1(PROJECT)).priority).toBe('High')

    // Missing cached uuid still locks on resolved pageUuid.
    store.upsertLocalEntity({ ...store.getTask(TASK)!, uuid: undefined }, false)
    const gate3 = holdFirstUpdate()
    const uToggle = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    const uEdit = mutations.updateTaskFields(TASK, { priority: 'High' }, { syncTodos: false })
    await new Promise((r) => setTimeout(r, 10))
    gate3.release()
    await Promise.all([uToggle, uEdit])
    expect(store.getTask(TASK)).toMatchObject({ tasksExpanded: true, priority: 'High' })
    expect(parseBlock1Meta(block1(TASK)).tasksExpanded).toBe(true)
    expect(parseRawProperties(block1(TASK)).priority).toBe('High')
  })

  it('queued across an entity rename suppresses edited:: on the renamed page and writes the toggle there', async () => {
    answerEmptinessQueries(fake)
    // Cross a minute boundary inside the 2s own-write suppression window.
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
    expect(after.tasksExpanded).toBe(true)
    expect(parseBlock1Meta(block1(renamed)).tasksExpanded).toBe(true)
    expect(mutations.isEditedTouchSuppressed(renamed)).toBe(true)
    const propsAfter = parseRawProperties(block1(renamed))
    vi.setSystemTime(new Date(2026, 11, 5, 14, 31, 0, 500))
    expect(await mutations.touchEditedTimeIfNeeded(renamed)).toBe(false)
    expect(parseRawProperties(block1(renamed))).toEqual(propsAfter)
  })

  it('skips cleanly when the entity is deleted while a toggle is queued', async () => {
    const { release } = holdFirstUpdate()
    const first = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const second = mutations.updateEntityTasksExpanded(store.getTask(TASK)!, true)
    await new Promise((r) => setTimeout(r, 10))
    store.removeLocalEntity(TASK)
    release()

    await first
    await expect(second).resolves.toBeUndefined()
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
  })

  it('skips cleanly across a graph switch without corrupting the new graph queue state', async () => {
    const { realUpdate, release: releaseFirst } = holdFirstUpdate()
    const oldUuid = store.getTask(TASK)!.uuid!
    const oldTask = store.getTask(TASK)!
    const first = mutations.updateEntityPropsExpanded(oldTask, true)
    const second = mutations.updateEntityTasksExpanded(oldTask, true)
    await new Promise((r) => setTimeout(r, 10))

    store.resetForGraphChange()
    mutations.resetForGraphChange()
    store.upsertLocalEntity(
      {
        ...oldTask,
        uuid: oldUuid,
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
      },
      false
    )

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
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)

    releaseNew()
    await newToggle
    expect(store.getTask(TASK)!.tasksExpanded).toBe(true)
  })
})
