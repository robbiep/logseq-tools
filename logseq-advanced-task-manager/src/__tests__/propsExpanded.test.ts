/**
 * RED-2: the detail page's Properties toggle persists per entity page as `propsExpanded` in
 * Block 1's `latm` comment, written with ONE Block 1 `updateBlock` that stamps neither
 * `edited::` nor `status-changed::` (like a manual-order write), so native undo reverts it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { parseBlock1Meta } from '../model/latmBlock1'
import { parseRawProperties } from '../model/properties'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Launch'

describe('propsExpanded persistence (RED-2)', () => {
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
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
    expect(store.getProject(PROJECT)!.propsExpanded).toBe(false)
    expect(block1(TASK)).not.toContain('propsExpanded')
  })

  it.each([
    ['task', TASK],
    ['project', PROJECT],
  ])('%s: one Block 1 write, no edited::/status-changed:: stamp, other metadata kept', async (_type, page) => {
    const before = store.getEntityByPageName(page)!
    const propsBefore = parseRawProperties(block1(page))
    const metaBefore = parseBlock1Meta(block1(page))

    await mutations.updateEntityPropsExpanded(before, true)

    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(fake.Editor.updateBlock.mock.calls[0][0]).toBe(fake.inspect.blocks(page)[0].uuid)
    for (const spy of [fake.Editor.appendBlockInPage, fake.Editor.prependBlockInPage, fake.Editor.insertBlock]) {
      expect(spy).not.toHaveBeenCalled()
    }
    const written = block1(page)
    // Every property line (edited::, status-changed:: included) is untouched.
    expect(parseRawProperties(written)).toEqual(propsBefore)
    expect(parseBlock1Meta(written)).toEqual({ ...metaBefore, propsExpanded: true })
    expect(written.split('\n').at(-1)).toMatch(/^<!-- latm: .*"propsExpanded":true/)

    const after = store.getEntityByPageName(page)!
    expect(after.propsExpanded).toBe(true)
    expect(after.editedAt).toBe(before.editedAt)
    expect(after.statusChangedAt).toBe(before.statusChangedAt)
    expect(after.rawBlock1Content).toBe(written)
    // The echoed DB change is our own write: DbChangeProcessor must not stamp edited::.
    expect(await mutations.touchEditedTimeIfNeeded(page)).toBe(false)
    expect(parseRawProperties(block1(page))).toEqual(propsBefore)

    // Collapsing drops the key again, leaving Block 1 as it was.
    fake.Editor.updateBlock.mockClear()
    await mutations.updateEntityPropsExpanded(after, false)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(block1(page)).toBe(before.rawBlock1Content)
    expect(store.getEntityByPageName(page)!.propsExpanded).toBe(false)
  })

  it('is optimistic and writes nothing when the value is unchanged', async () => {
    const task = store.getTask(TASK)!
    const run = mutations.updateEntityPropsExpanded(task, true)
    // Shown before the write lands.
    expect(store.getTask(TASK)!.propsExpanded).toBe(true)
    await run
    fake.Editor.updateBlock.mockClear()
    await mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('a write landing after a newer toggle keeps the newer value in the store', async () => {
    const task = store.getTask(TASK)!
    const expand = mutations.updateEntityPropsExpanded(task, true)
    const collapse = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, false)
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
    await expand
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
    await collapse
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
    expect(block1(TASK)).not.toContain('propsExpanded')
  })

  it('survives a refresh and a fresh hydration of the page', async () => {
    await mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    await store.refreshPages([TASK])
    expect(store.getTask(TASK)!.propsExpanded).toBe(true)

    const content = block1(TASK)
    fake.DB.datascriptQuery.mockImplementation(async (query: string) =>
      query.includes('pre-block?') && query.includes('tasks/(t-') ? [[TASK.toLowerCase(), content]] : []
    )
    const fresh = new TaskManagerStore()
    await fresh.hydrate()
    expect(fresh.getTask(TASK)!.propsExpanded).toBe(true)
    expect(fresh.getTask(TASK)!.order).toBe('a0V')
  })

  it('reverts cleanly on undo (Block 1 restored, page refreshed from history)', async () => {
    const previous = block1(TASK)
    await mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    expect(store.getTask(TASK)!.propsExpanded).toBe(true)

    // Logseq's native Cmd+Z puts the previous Block 1 back; DbChangeProcessor drops our
    // unconfirmed write and refreshes the page as a history transaction.
    await fake.Editor.updateBlock(fake.inspect.blocks(TASK)[0].uuid, previous)
    store.dropUnconfirmedWrites([TASK])
    await store.refreshPages([TASK], { fromHistory: new Set([TASK]) })
    const undone = store.getTask(TASK)!
    expect(undone.propsExpanded).toBe(false)
    expect(undone.rawBlock1Content).toBe(previous)
    expect(undone.order).toBe('a0V')
  })

  it('fails without writing on a Block 1 that is not a properties block, reverting the optimistic value', async () => {
    const page = fake.inspect.blocks(TASK)[0]
    await fake.Editor.updateBlock(page.uuid, 'Some prose the user typed')
    await store.refreshPages([TASK])
    fake.Editor.updateBlock.mockClear()
    const task = store.getTask(TASK)!
    expect(task.propsExpanded).toBe(false)

    await expect(mutations.updateEntityPropsExpanded(task, true)).rejects.toThrow(/Properties toggle/)
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    expect(fake.Editor.prependBlockInPage).not.toHaveBeenCalled()
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
  })

  it('rapid double-toggle (false -> true -> false) where both writes fail reverts to confirmed false with no bogus true unconfirmedWrites guard', async () => {
    fake.Editor.getPageBlocksTree
      .mockRejectedValueOnce(new Error('disk full 1'))
      .mockRejectedValueOnce(new Error('disk full 2'))
    const expand = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const collapse = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, false)
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)

    await expect(expand).rejects.toThrow(/disk full 1/)
    await expect(collapse).rejects.toThrow(/disk full 2/)

    // Must stay at the true confirmed value (`false`), never revert to the first failed optimistic `true`.
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
    expect(block1(TASK)).not.toContain('propsExpanded')
    // A subsequent read of Block 1 agrees with `false` and is not blocked by a bogus `true` guard.
    await store.refreshPages([TASK])
    expect(store.getTask(TASK)!.propsExpanded).toBe(false)
  })

  it('rapid double-toggle (false -> true -> false) where the first succeeds and the second fails reverts to confirmed true', async () => {
    const real = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock
      .mockImplementationOnce(real)
      .mockRejectedValueOnce(new Error('disk full 2'))

    const expand = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const collapse = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, false)

    await expand
    await expect(collapse).rejects.toThrow(/disk full 2/)

    expect(store.getTask(TASK)!.propsExpanded).toBe(true)
    expect(parseBlock1Meta(block1(TASK)).propsExpanded).toBe(true)
  })

  it('expanding Properties and immediately editing status/custom property preserves both on disk and in the store', async () => {
    store.updateGraphState(
      { customProperties: [{ key: 'budget', label: 'Budget', type: 'number', appliesTo: 'both' }] },
      { persist: false }
    )
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => (releaseFirst = r))
    fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof realUpdate>) => {
      await firstGate
      return realUpdate(...args)
    })

    const toggle = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const statusEdit = mutations.updateTaskFields(TASK, { status: 'In Progress' }, { syncTodos: false })
    const customEdit = mutations.updateCustomProperty(store.getTask(TASK)!, 'budget', '42')

    // Let the queued writes settle behind the first held write before releasing.
    await new Promise((r) => setTimeout(r, 10))
    releaseFirst()
    await Promise.all([toggle, statusEdit, customEdit])

    const saved = store.getTask(TASK)!
    expect(saved.propsExpanded).toBe(true)
    expect(saved.status).toBe('In Progress')
    expect(saved.customProperties.budget).toBe('42')
    expect(parseBlock1Meta(block1(TASK)).propsExpanded).toBe(true)
    expect(parseRawProperties(block1(TASK))).toMatchObject({ status: 'In Progress', budget: '42' })
  })

  it('toggling Properties while a field edit is in flight keeps both on disk and in the store', async () => {
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => (releaseFirst = r))
    fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof realUpdate>) => {
      await firstGate
      return realUpdate(...args)
    })

    const fieldEdit = mutations.updateProjectFields(PROJECT, { priority: 'High' })
    await new Promise((r) => setTimeout(r, 10))
    const toggle = mutations.updateEntityPropsExpanded(store.getProject(PROJECT)!, true)
    expect(store.getProject(PROJECT)!.propsExpanded).toBe(true)

    releaseFirst()
    await fieldEdit
    // Finishing the earlier field edit must never clobber the pending optimistic toggle.
    expect(store.getProject(PROJECT)!.propsExpanded).toBe(true)
    expect(store.getProject(PROJECT)!.priority).toBe('High')

    await toggle
    expect(store.getProject(PROJECT)!.propsExpanded).toBe(true)
    expect(store.getProject(PROJECT)!.priority).toBe('High')
    expect(parseBlock1Meta(block1(PROJECT)).propsExpanded).toBe(true)
    expect(parseRawProperties(block1(PROJECT)).priority).toBe('High')
  })

  it('serializes a toggle with applyTaskFields even when the cached record has no uuid', async () => {
    // Strip uuid from the cached record to exercise the resolved-pageUuid lock key path.
    const withoutUuid = { ...store.getTask(TASK)!, uuid: undefined }
    store.upsertLocalEntity(withoutUuid, false)

    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((r) => (releaseFirst = r))
    fake.Editor.updateBlock.mockImplementationOnce(async (...args: Parameters<typeof realUpdate>) => {
      await firstGate
      return realUpdate(...args)
    })

    const toggle = mutations.updateEntityPropsExpanded(store.getTask(TASK)!, true)
    const fieldEdit = mutations.updateTaskFields(TASK, { priority: 'High' }, { syncTodos: false })

    await new Promise((r) => setTimeout(r, 10))
    releaseFirst()
    await Promise.all([toggle, fieldEdit])

    expect(store.getTask(TASK)!.propsExpanded).toBe(true)
    expect(store.getTask(TASK)!.priority).toBe('High')
    expect(parseBlock1Meta(block1(TASK)).propsExpanded).toBe(true)
    expect(parseRawProperties(block1(TASK)).priority).toBe('High')
  })
})
