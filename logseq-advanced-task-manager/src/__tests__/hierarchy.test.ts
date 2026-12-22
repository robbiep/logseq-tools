import { describe, expect, it } from 'vitest'
import {
  buildFilteredTaskTree,
  buildProjectProgressMap,
  buildSubtaskIndex,
  buildSubtaskProgressMap,
  collectForbiddenDropTargets,
  filterEffectiveMovedTasks,
  getDescendantTasks,
  getProgressFromMap,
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
    order: null,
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
    statusHistory: [],
    propsExpanded: false,
    tasksExpanded: false,
    customProperties: {},
    commentCount: 0,
    commentsBlockUuid: null,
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

  it('keeps filtered-out ancestors as context rows so matching subtasks stay nested', () => {
    const grand = makeTask(1, { status: 'Complete' })
    const parent = makeTask(2, { status: 'Complete', parentTask: grand.originalName })
    const child = makeTask(3, { status: 'In Progress', parentTask: parent.originalName })
    const sibling = makeTask(4, { status: 'In Progress', parentTask: parent.originalName })
    const loner = makeTask(5, { status: 'In Progress' })
    const all = [grand, parent, child, sibling, loner]
    const byLower = new Map(all.map((t) => [t.lowerName, t]))

    const tree = buildFilteredTaskTree([loner, sibling, child], byLower, { includeContext: true })
    expect(tree.tasks.map((t) => t.ticketId)).toEqual(['T-5', 'T-1', 'T-2', 'T-4', 'T-3'])
    expect([...tree.contextLowerNames]).toEqual([grand.lowerName, parent.lowerName])
    expect(tree.rootTasks.map((t) => t.ticketId)).toEqual(['T-5', 'T-1'])
    expect(tree.subtaskIndex.childrenByParent.get(grand.lowerName)?.map((t) => t.ticketId)).toEqual(['T-2'])
    expect(tree.subtaskIndex.childrenByParent.get(parent.lowerName)?.map((t) => t.ticketId)).toEqual([
      'T-4',
      'T-3',
    ])
    expect(tree.anchorByRoot.get(grand.lowerName)?.ticketId).toBe('T-4')
    expect(tree.matchCountByRoot.get(grand.lowerName)).toBe(2)
    expect(tree.matchCountByRoot.get(loner.lowerName)).toBe(1)
    expect([...tree.forcedExpandedLowerNames].sort()).toEqual([grand.lowerName, parent.lowerName].sort())

    // Flat mode (subtasks hidden): no context, every match is a root
    const flat = buildFilteredTaskTree([loner, child], byLower, { includeContext: false })
    expect(flat.contextLowerNames.size).toBe(0)
    expect(flat.rootTasks.map((t) => t.ticketId)).toEqual(['T-5', 'T-3'])
  })

  it('stops context ancestor walks at the root parent, matching ancestors, and cycles', () => {
    const root = makeTask(1)
    const mid = makeTask(2, { parentTask: root.originalName })
    const leaf = makeTask(3, { parentTask: mid.originalName })
    const byLower = new Map([root, mid, leaf].map((t) => [t.lowerName, t]))

    const scoped = buildFilteredTaskTree([leaf], byLower, {
      includeContext: true,
      rootParentLowerName: root.lowerName,
    })
    expect([...scoped.contextLowerNames]).toEqual([mid.lowerName])
    expect(scoped.rootTasks.map((t) => t.ticketId)).toEqual(['T-2'])

    const withMatchingRoot = buildFilteredTaskTree([root, leaf], byLower, { includeContext: true })
    expect([...withMatchingRoot.contextLowerNames]).toEqual([mid.lowerName])
    expect(withMatchingRoot.rootTasks.map((t) => t.ticketId)).toEqual(['T-1'])
    expect([...withMatchingRoot.matchCountByRoot]).toEqual([[root.lowerName, 1]])

    const a = makeTask(10, { parentTask: 'Tasks/(T-11) Task 11' })
    const b = makeTask(11, { parentTask: a.originalName })
    const c = makeTask(12, { parentTask: a.originalName })
    const cyc = new Map([a, b, c].map((t) => [t.lowerName, t]))
    const cyclic = buildFilteredTaskTree([c], cyc, { includeContext: true })
    expect(cyclic.tasks.map((t) => t.ticketId).sort()).toEqual(['T-10', 'T-11', 'T-12'])
    // Cycle-broken nodes surface as roots so nothing vanishes from the view
    expect(cyclic.rootTasks.length).toBeGreaterThan(0)
  })

  it('treats visible non-primary rows as hierarchy-only: grouped by their matches and force-expanded', () => {
    const parent = makeTask(1, { status: 'Backlog' })
    const child = makeTask(2, { status: 'In Progress', parentTask: parent.originalName })
    const grandchild = makeTask(3, { status: 'Backlog', parentTask: child.originalName })
    const byLower = new Map([parent, child, grandchild].map((t) => [t.lowerName, t]))

    const tree = buildFilteredTaskTree([parent, child, grandchild], byLower, {
      includeContext: true,
      primaryLowerNames: new Set([child.lowerName]),
    })
    expect(tree.contextLowerNames.size).toBe(0)
    expect(tree.rootTasks.map((t) => t.ticketId)).toEqual(['T-1'])
    expect(tree.anchorByRoot.get(parent.lowerName)?.ticketId).toBe('T-2')
    expect(tree.matchCountByRoot.get(parent.lowerName)).toBe(1)
    // Only the ancestor of the match is forced open; the match's own children follow user toggles
    expect([...tree.forcedExpandedLowerNames]).toEqual([parent.lowerName])
  })
})

describe('progress rollup maps (S4.2)', () => {
  const P1 = 'Projects/(P-1) Alpha'
  const P2 = 'Projects/(P-2) Beta'
  const t = (id: number, overrides: Partial<TaskRecord> = {}) => makeTask(id, overrides)
  const name = (id: number) => `Tasks/(T-${id}) Task ${id}`

  // Nested subtasks (3 levels), canceled/duplicate/complete/unknown statuses, cycles
  // (2-cycle, a task hanging off a cycle, self-parent), dangling parents, and
  // project refs in mixed case.
  const tasks: TaskRecord[] = [
    t(1, { project: P1 }),
    t(2, { parentTask: name(1), status: 'Complete', project: P1.toUpperCase() }),
    t(3, { parentTask: name(1), status: 'Canceled', project: P1 }),
    t(4, { parentTask: name(2), status: 'In Progress', project: P1 }),
    t(5, { parentTask: name(4), status: 'Complete' }),
    t(6, { parentTask: name(4), status: 'Duplicate', project: P2 }),
    t(7, { parentTask: name(5), status: 'Mystery Status' }),
    t(8, { project: P2, status: 'Complete' }),
    t(9, { parentTask: name(10) }),
    t(10, { parentTask: name(9), status: 'Complete' }),
    t(11, { parentTask: name(9), status: 'Complete' }),
    t(12, { parentTask: name(12) }),
    t(13, { parentTask: 'Tasks/(T-999) Missing' }),
    t(14, { parentTask: name(13).toUpperCase(), project: 'projects/(p-3) gamma', status: 'Canceled' }),
    t(15, { status: 'Backlog', project: P2 }),
  ]

  it('buildSubtaskProgressMap matches getSubtaskProgress for every task and unknown keys', () => {
    const map = buildSubtaskProgressMap(tasks, DEFAULT_SETTINGS)
    const keys = [...tasks.map((x) => x.lowerName), 'tasks/(t-999) missing', 'nope', '']
    for (const key of keys) {
      expect(getProgressFromMap(map, key), key).toEqual(getSubtaskProgress(key, tasks, DEFAULT_SETTINGS))
    }
    // Sanity: a 3-level rollup excludes canceled descendants from total but not allCount.
    expect(getProgressFromMap(map, name(1))).toEqual({ completed: 2, total: 4, allCount: 6, percent: 50 })
    // Lookup is case-insensitive like getSubtaskProgress.
    expect(getProgressFromMap(map, name(4).toUpperCase())).toEqual(
      getSubtaskProgress(name(4), tasks, DEFAULT_SETTINGS)
    )
  })

  it('buildProjectProgressMap matches getProjectProgress for every project ref and empty projects', () => {
    const map = buildProjectProgressMap(tasks, DEFAULT_SETTINGS)
    const keys = [P1, P1.toLowerCase(), P2, 'Projects/(P-3) Gamma', 'Projects/(P-4) Empty', '']
    for (const key of keys) {
      expect(getProgressFromMap(map, key), key).toEqual(getProjectProgress(key, tasks, DEFAULT_SETTINGS))
    }
    expect(getProgressFromMap(map, 'Projects/(P-4) Empty')).toEqual({
      completed: 0,
      total: 0,
      allCount: 0,
      percent: 0,
    })
  })

  it('handles an empty task list and deep chains without recursion limits', () => {
    expect(buildSubtaskProgressMap([], DEFAULT_SETTINGS).size).toBe(0)
    expect(buildProjectProgressMap([], DEFAULT_SETTINGS).size).toBe(0)

    const chain: TaskRecord[] = []
    for (let i = 1; i <= 1500; i++) {
      chain.push(t(i, i > 1 ? { parentTask: name(i - 1), status: i % 2 ? 'Complete' : 'TODO' } : {}))
    }
    const map = buildSubtaskProgressMap(chain, DEFAULT_SETTINGS)
    expect(getProgressFromMap(map, name(1))).toEqual(getSubtaskProgress(name(1), chain, DEFAULT_SETTINGS))
    expect(getProgressFromMap(map, name(1498))).toEqual(
      getSubtaskProgress(name(1498), chain, DEFAULT_SETTINGS)
    )
  })
})
