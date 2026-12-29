/**
 * B2.6: every single-entity change is exactly ONE Block 1 `updateBlock` (one Logseq undo entry),
 * so native `Cmd+Z` / `Cmd+Shift+Z` revert and reapply it atomically.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isHistoryTx } from '../data/dbChangeProcessor'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { parseBlock1Meta } from '../model/latmBlock1'
import { isPropertiesBlock } from '../model/properties'
import { planSlotRange, toProjectSchedulePatch, toTaskSchedulePatch } from '../model/schedulePlan'
import { toDayNumber } from '../model/scheduleSpan'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Launch'

describe('one Block 1 write per change (B2.6)', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let todoSync: TodoSyncManager
  let mutations: EntityMutations
  let tasksPageBefore: string[]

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
    await mutations.createProject({ title: 'Launch' })
    await mutations.createTask({ title: 'Alpha' })
    // Let the creation's `[[Tasks]]` ID-counter write (S3.2) settle first.
    await new Promise((r) => setTimeout(r, 10))
    tasksPageBefore = fake.inspect.contents('Tasks')
    for (const spy of [
      fake.Editor.updateBlock,
      fake.Editor.appendBlockInPage,
      fake.Editor.prependBlockInPage,
      fake.Editor.removeBlock,
      fake.Editor.insertBlock,
    ]) {
      spy.mockClear()
    }
  })

  afterEach(() => {
    restore()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const expectOneBlock1Write = (pageName: string) => {
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(fake.Editor.updateBlock.mock.calls[0][0]).toBe(fake.inspect.blocks(pageName)[0].uuid)
    for (const spy of [
      fake.Editor.appendBlockInPage,
      fake.Editor.prependBlockInPage,
      fake.Editor.removeBlock,
      fake.Editor.insertBlock,
    ]) {
      expect(spy).not.toHaveBeenCalled()
    }
    const block1 = fake.inspect.contents(pageName)[0]
    expect(isPropertiesBlock(block1)).toBe(true)
    // The metadata comment stays the last line; no property ever lands below it.
    expect(block1.split('\n').at(-1)).toMatch(/^<!-- latm: /)
    fake.Editor.updateBlock.mockClear()
  }

  it('a drop on the Calendar or Timeline: dates, and those with the swimlane (T-21313)', async () => {
    const none = { first: null, second: null }
    const at = (day: number) => ({ grid: 'days', day }) as const
    const today = toDayNumber(new Date())
    const dates = planSlotRange(at(today), at(today + 2))
    await mutations.updateTaskFields(TASK, { ...toTaskSchedulePatch(dates, none, store.dateFormat), project: PROJECT })
    expect(store.getTask(TASK)).toMatchObject({ project: PROJECT })
    expect(fake.inspect.contents(TASK)[0]).toContain('scheduled:: [[2026-12-04]]\ndue:: [[2026-12-06]]')
    expectOneBlock1Write(TASK)
    await mutations.updateProjectFields(PROJECT, toProjectSchedulePatch(dates, none, store.dateFormat))
    expect(fake.inspect.contents(PROJECT)[0]).toContain('target-date:: [[2026-12-06]]')
    expectOneBlock1Write(PROJECT)
  })

  it.each([
    ['status', { status: 'Done' }],
    ['priority', { priority: 'High' as const }],
    ['scheduled', { scheduled: '2026-12-10' }],
    ['due', { due: '2026-12-11' }],
    ['labels (new label: no [[Tasks]] write)', { labels: ['brand-new'] }],
    ['project (no subtasks to cascade)', { project: PROJECT }],
  ])('task %s change', async (_name, patch) => {
    await mutations.updateTaskFields(TASK, patch, { syncTodos: false })
    expectOneBlock1Write(TASK)
    await new Promise((r) => setTimeout(r, 10))
    expect(fake.inspect.contents('Tasks')).toEqual(tasksPageBefore)
  })

  it.each([
    ['status', { status: 'Completed' }],
    ['priority', { priority: 'Low' as const }],
    ['start date', { startDate: '2026-12-10' }],
    ['labels', { labels: ['brand-new'] }],
  ])('project %s change', async (_name, patch) => {
    await mutations.updateProjectFields(PROJECT, patch)
    expectOneBlock1Write(PROJECT)
  })

  it('appends the transition in the same write and keeps history in step with Block 1', async () => {
    vi.setSystemTime(new Date(2026, 11, 4, 10, 0))
    await mutations.updateTaskFields(TASK, { status: 'In Progress' }, { syncTodos: false })
    vi.setSystemTime(new Date(2026, 11, 4, 10, 0, 30))
    await mutations.updateTaskFields(TASK, { status: 'Done' }, { syncTodos: false })
    const block1 = fake.inspect.contents(TASK)[0]
    const history = parseBlock1Meta(block1).history
    // Same-minute changes are distinct entries: no timestamp heuristics anywhere.
    expect(history.map((t) => t.to).slice(-2)).toEqual(['In Progress', 'Done'])
    expect(history.slice(-2).map((t) => t.at)).toEqual(['2026-12-04 10:00', '2026-12-04 10:00'])
    expect(store.getTask(TASK)!.statusHistory).toEqual(history)
    expect(block1).toContain('status:: Done')
    expect(block1).toContain('status-changed:: 2026-12-04 10:00')
  })

  it('syncs linked TODO markers BEFORE the Block 1 write, so the first Cmd+Z reverts the status', async () => {
    const order: string[] = []
    vi.spyOn(todoSync, 'syncLinkedTodosForTask').mockImplementation(async () => {
      order.push('todo-sync')
    })
    const realUpdate = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock.mockImplementation(async (...args) => {
      order.push('block1')
      return realUpdate(...args)
    })
    await mutations.updateTaskFields(TASK, { status: 'Done' })
    expect(order).toEqual(['todo-sync', 'block1'])

    // No TODO sync for a non-status change.
    order.length = 0
    await mutations.updateTaskFields(TASK, { priority: 'High' })
    expect(order).toEqual(['block1'])
  })
})

describe('isHistoryTx', () => {
  it('detects Logseq undo/redo tx-meta (camel-cased keyword names) and nothing else', () => {
    expect(isHistoryTx({ 'undo?': true })).toBe(true)
    expect(isHistoryTx({ 'redo?': true, outlinerOp: 'save-block' })).toBe(true)
    expect(isHistoryTx({ undo: true })).toBe(true)
    expect(isHistoryTx({ redo: true })).toBe(true)
    expect(isHistoryTx({ outlinerOp: 'save-block' })).toBe(false)
    expect(isHistoryTx({ 'undo?': false })).toBe(false)
    expect(isHistoryTx(null)).toBe(false)
    expect(isHistoryTx(undefined)).toBe(false)
    expect(isHistoryTx('undo')).toBe(false)
  })
})
