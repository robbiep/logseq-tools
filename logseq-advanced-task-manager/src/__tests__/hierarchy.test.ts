import { describe, expect, it } from 'vitest'
import {
  buildSubtaskIndex,
  collectForbiddenDropTargets,
  filterEffectiveMovedTasks,
  getDescendantTasks,
  getProjectProgress,
  getSubtaskProgress,
  wouldCreateCycle,
} from '../model/hierarchy'
import type { TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'

function makeTask(
  id: number,
  overrides: Partial<TaskRecord> = {}
): TaskRecord {
  const originalName = `Tasks/(T-${id}) Task ${id}`
  return {
    entityType: 'task',
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `T-${id}`,
    numericId: id,
    title: `Task ${id}`,
    status: 'TODO',
    project: null,
    priority: null,
    scheduled: null,
    due: null,
    parentTask: null,
    labels: [],
    rawBlock1Content: null,
    hasPropertiesBlock: false,
    ...overrides,
  }
}

describe('hierarchy', () => {
  it('builds subtask index, computes progress excluding canceled, and prevents cycles', () => {
    const t1 = makeTask(1, { project: 'Projects/(P-1) Alpha' })
    const t2 = makeTask(2, {
      parentTask: t1.originalName,
      project: 'Projects/(P-1) Alpha',
      status: 'Complete',
    })
    const t3 = makeTask(3, {
      parentTask: t2.originalName,
      project: 'Projects/(P-1) Alpha',
      status: 'In Progress',
    })
    const t4 = makeTask(4, {
      parentTask: t1.originalName,
      project: 'Projects/(P-1) Alpha',
      status: 'Canceled',
    })

    const tasks = [t1, t2, t3, t4]
    const byLower = new Map(tasks.map((t) => [t.lowerName, t]))

    expect(wouldCreateCycle(t1.lowerName, t1.lowerName, byLower)).toBe(true)
    expect(wouldCreateCycle(t1.lowerName, t2.lowerName, byLower)).toBe(true)
    expect(wouldCreateCycle(t1.lowerName, t3.lowerName, byLower)).toBe(true)
    expect(wouldCreateCycle(t3.lowerName, t1.lowerName, byLower)).toBe(false)

    const descendants = getDescendantTasks(t1.lowerName, tasks)
    expect(descendants.map((d) => d.ticketId)).toEqual(['T-2', 'T-4', 'T-3'])

    expect(getSubtaskProgress(t1.lowerName, tasks, DEFAULT_SETTINGS)).toEqual({
      completed: 1,
      total: 2,
      allCount: 3,
      percent: 50,
    })

    expect(getProjectProgress('projects/(p-1) alpha', tasks, DEFAULT_SETTINGS)).toEqual({
      completed: 1,
      total: 3,
      allCount: 4,
      percent: 33,
    })
  })

  it('handles hand-edited cycles safely without infinite recursion', () => {
    const a = makeTask(1, { parentTask: 'Tasks/(T-2) Task 2' })
    const b = makeTask(2, { parentTask: 'Tasks/(T-1) Task 1' })
    const index = buildSubtaskIndex([a, b])
    expect(index.topLevelTasks.length).toBeGreaterThan(0)
    expect(getDescendantTasks(a.lowerName, [a, b]).length).toBeLessThanOrEqual(2)
  })

  it('preserves input order when preserveOrder is true, collects forbidden drop targets, and deduplicates effective moved tasks', () => {
    const p = makeTask(1)
    const c2 = makeTask(3, { parentTask: p.originalName })
    const c1 = makeTask(2, { parentTask: p.originalName })
    const gc = makeTask(4, { parentTask: c1.originalName })
    const other = makeTask(5)

    const tasks = [other, p, c2, c1, gc]
    const preserved = buildSubtaskIndex(tasks, { preserveOrder: true })
    expect(preserved.topLevelTasks.map((t) => t.ticketId)).toEqual(['T-5', 'T-1'])
    expect(preserved.childrenByParent.get(p.lowerName)?.map((t) => t.ticketId)).toEqual([
      'T-3',
      'T-2',
    ])

    const forbidden = collectForbiddenDropTargets([p.lowerName], tasks)
    expect(Array.from(forbidden).sort()).toEqual([
      p.lowerName,
      c1.lowerName,
      c2.lowerName,
      gc.lowerName,
    ])

    const byLower = new Map(tasks.map((t) => [t.lowerName, t]))
    expect(
      filterEffectiveMovedTasks(
        [p.originalName, c1.originalName, gc.originalName, other.originalName, p.originalName],
        byLower
      )
    ).toEqual([p.originalName, other.originalName])
  })
})
