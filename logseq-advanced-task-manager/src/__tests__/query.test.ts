import { describe, expect, it } from 'vitest'
import { buildFilteredTaskTree } from '../model/hierarchy'
import {
  computeStatusGroupTabCounts,
  countMatchingGroupTasks,
  countProjectsForStatusGroupTab,
  countTasksForStatusGroupTab,
  createDefaultFilterState,
  createDefaultProjectFilterState,
  filterAndSortProjectsByStatusGroupTab,
  filterProjects,
  filterProjectsByStatusGroupTab,
  filterTasks,
  filterTasksByStatusGroupTab,
  filterTasksForHierarchicalTab,
  groupFilteredTaskTree,
  groupProjects,
  groupTasks,
  materializeManualOrder,
  reorderManualOrder,
  resolveProjectFilterKey,
  sortProjects,
  sortTasks,
} from '../model/query'
import {
  compareTimestampsWithNullsLast,
  formatJournalDateLink,
  formatLogseqDate,
  formatTimestamp,
  parsePlaintextDate,
  startOfLocalDay,
} from '../model/dates'
import {
  ALL_STATUS_GROUP_TAB,
  type FilterState,
  type ProjectFilterState,
  type ProjectRecord,
  type ProjectSortBy,
  type StatusGroupTab,
  type TaskRecord,
  type TaskSortBy,
} from '../model/types'
import {
  DEFAULT_SETTINGS,
  isStatusClosed,
  orderStatusesByGroup,
  parseSettings,
  resolveStatusDefinition,
} from '../model/workflows'

function makeProject(id: number, title: string, status = 'Active'): ProjectRecord {
  const originalName = `Projects/(P-${id}) ${title}`
  return {
    entityType: 'project',
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `P-${id}`,
    numericId: id,
    title,
    status,
    priority: null,
    startDate: null,
    targetDate: null,
    labels: [],
    rawBlock1Content: null,
    hasPropertiesBlock: false,
  }
}

function makeTask(id: number, title: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  const originalName = `Tasks/(T-${id}) ${title}`
  return {
    entityType: 'task',
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `T-${id}`,
    numericId: id,
    title,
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

describe('query & grouping', () => {
  const p1 = makeProject(1, 'Alpha', 'Active')
  const p2 = makeProject(2, 'Empty Project', 'Planned')
  const p3 = makeProject(3, 'Done Project', 'Complete')
  const p4 = makeProject(4, 'Future Idea', 'Backlog')

  const t1 = makeTask(1, 'Write tests', {
    project: p1.originalName,
    priority: 'High',
    labels: ['backend'],
    due: 'Nov 25th, 2026',
  })
  const t2 = makeTask(2, 'Standalone task', {
    status: 'In Review',
    priority: 'Urgent',
  })
  const t3 = makeTask(3, 'Finished task', {
    project: p1.originalName,
    status: 'Complete',
  })

  const projects = [p1, p2, p3, p4]
  const tasks = [t1, t2, t3]
  const projectsByLower = new Map(projects.map((p) => [p.lowerName, p]))
  const today = new Date(2026, 10, 26)

  it('filters completed items, search queries, statusGroups, and due states', () => {
    const def = createDefaultFilterState(DEFAULT_SETTINGS)
    const activeTasks = filterTasks(tasks, def, DEFAULT_SETTINGS, projectsByLower, today)
    expect(activeTasks.map((t) => t.ticketId)).toEqual(['T-2', 'T-1'])

    const overdueOnly = filterTasks(
      tasks,
      { ...def, dueStates: ['overdue'] },
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    expect(overdueOnly.map((t) => t.ticketId)).toEqual(['T-1'])

    const searchByTicket = filterTasks(
      tasks,
      { ...def, search: 't-1' },
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    expect(searchByTicket.map((t) => t.ticketId)).toEqual(['T-1'])

    const byStatusGroup = filterTasks(
      tasks,
      { ...def, showCompleted: true, statusGroups: ['closed'] },
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    expect(byStatusGroup.map((t) => t.ticketId)).toEqual(['T-3'])
  })

  it('includes 0-task projects and Unassigned when grouped by project', () => {
    const def = createDefaultFilterState(DEFAULT_SETTINGS)
    const visTasks = filterTasks(tasks, def, DEFAULT_SETTINGS, projectsByLower, today)
    const visProjects = filterProjects([p1, p2, p3], def, DEFAULT_SETTINGS)
    const groups = groupTasks({
      groupBy: 'project',
      tasks: visTasks,
      projects: visProjects,
      settings: DEFAULT_SETTINGS,
    })

    expect(groups.map((g) => g.label)).toEqual(['Alpha', 'Empty Project', 'Unassigned'])
    expect(groups[0].tasks.map((t) => t.ticketId)).toEqual(['T-1'])
    expect(groups[1].tasks).toEqual([])
    expect(groups[2].tasks.map((t) => t.ticketId)).toEqual(['T-2'])
  })

  it('groups by status, statusGroup, and priority in configured order', () => {
    const def = createDefaultFilterState(DEFAULT_SETTINGS)
    const visTasks = filterTasks(tasks, def, DEFAULT_SETTINGS, projectsByLower, today)

    const byStatus = groupTasks({
      groupBy: 'status',
      tasks: visTasks,
      projects: [],
      settings: DEFAULT_SETTINGS,
    })
    expect(byStatus.map((g) => g.label)).toEqual(['In Review', 'TODO'])

    const tBacklog = makeTask(4, 'Backlog idea', { status: 'Backlog' })
    const tCanceled = makeTask(5, 'Dropped item', { status: 'Canceled' })
    const allVis = filterTasks(
      [...tasks, tBacklog, tCanceled],
      { ...def, showCompleted: true },
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    const allByStatus = groupTasks({
      groupBy: 'status',
      tasks: allVis,
      projects: [],
      settings: DEFAULT_SETTINGS,
    })
    expect(allByStatus.map((g) => g.label)).toEqual([
      'In Review',
      'TODO',
      'Backlog',
      'Complete',
      'Canceled',
    ])

    const byStatusGroup = groupTasks({
      groupBy: 'statusGroup',
      tasks: allVis,
      projects: [],
      settings: DEFAULT_SETTINGS,
    })
    expect(byStatusGroup.map((g) => g.label)).toEqual(['Active', 'Backlog', 'Closed'])
    expect(byStatusGroup[0].tasks.map((t) => t.ticketId)).toEqual(['T-2', 'T-1'])
    expect(byStatusGroup[1].tasks.map((t) => t.ticketId)).toEqual(['T-4'])
    expect(byStatusGroup[2].tasks.map((t) => t.ticketId)).toEqual(['T-3', 'T-5'])

    const byPriority = groupTasks({
      groupBy: 'priority',
      tasks: visTasks,
      projects: [],
      settings: DEFAULT_SETTINGS,
    })
    expect(byPriority.map((g) => g.label)).toEqual(['Urgent', 'High'])
  })

  it('computes status-group tab counts and filters tasks by Active, Backlog, Closed, and All', () => {
    const tBacklog = makeTask(4, 'Backlog idea', { status: 'Backlog' })
    const tCanceled = makeTask(5, 'Dropped item', { status: 'Canceled' })
    const pool = [...tasks, tBacklog, tCanceled]
    const def = createDefaultFilterState(DEFAULT_SETTINGS)

    expect(computeStatusGroupTabCounts('task', pool, DEFAULT_SETTINGS)).toEqual({
      active: 2,
      backlog: 1,
      closed: 2,
      all: 5,
    })

    const active = filterTasksByStatusGroupTab(
      pool,
      'active',
      def,
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    expect(active.map((t) => t.ticketId)).toEqual(['T-2', 'T-1'])

    const backlog = filterTasksByStatusGroupTab(
      pool,
      'backlog',
      def,
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    expect(backlog.map((t) => t.ticketId)).toEqual(['T-4'])

    const closed = filterTasksByStatusGroupTab(
      pool,
      'closed',
      def,
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    expect(closed.map((t) => t.ticketId)).toEqual(['T-3', 'T-5'])

    const all = filterTasksByStatusGroupTab(
      pool,
      'all',
      def,
      DEFAULT_SETTINGS,
      projectsByLower,
      today
    )
    expect(all).toHaveLength(5)
  })

  it('computes status-group tab counts and filters projects by Active, Backlog, Closed, and All', () => {
    expect(computeStatusGroupTabCounts('project', projects, DEFAULT_SETTINGS)).toEqual({
      active: 2,
      backlog: 1,
      closed: 1,
      all: 4,
    })

    expect(
      filterProjectsByStatusGroupTab(projects, 'active', '', DEFAULT_SETTINGS).map((p) => p.ticketId)
    ).toEqual(['P-1', 'P-2'])

    expect(
      filterProjectsByStatusGroupTab(projects, 'backlog', '', DEFAULT_SETTINGS).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-4'])

    expect(
      filterProjectsByStatusGroupTab(projects, 'closed', '', DEFAULT_SETTINGS).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-3'])

    expect(
      filterProjectsByStatusGroupTab(projects, 'all', '', DEFAULT_SETTINGS).map((p) => p.ticketId)
    ).toEqual(['P-1', 'P-2', 'P-3', 'P-4'])

    expect(
      filterProjectsByStatusGroupTab(projects, 'active', 'empty', DEFAULT_SETTINGS).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-2'])
  })

  it('respects reassigned statuses across fixed Backlog, Active, and Closed groups', () => {
    const customSettings = parseSettings({
      taskStatuses: [
        { name: 'In Progress', category: 'started', group: 'active', icon: 'flame', color: '#3b82f6' },
        { name: 'Todo', category: 'backlog', group: 'backlog', icon: 'circle', color: '#94a3b8' },
        { name: 'Shipped', category: 'completed', group: 'closed', icon: 'rocket', color: '#22c55e' },
      ],
    })
    const def = createDefaultFilterState(customSettings)
    const pool = [
      makeTask(1, 'Working', { status: 'In Progress' }),
      makeTask(2, 'Queued', { status: 'Todo' }),
      makeTask(3, 'Finished', { status: 'Shipped' }),
    ]

    expect(computeStatusGroupTabCounts('task', pool, customSettings)).toEqual({
      active: 1,
      backlog: 1,
      closed: 1,
      all: 3,
    })
    expect(
      filterTasksByStatusGroupTab(pool, 'backlog', def, customSettings).map((t) => t.ticketId)
    ).toEqual(['T-2'])
  })

  it('sorts by custom, id, status, priority, due, scheduled, and name in asc and desc', () => {
    const s1 = makeTask(1, 'Beta task', {
      status: 'TODO',
      priority: 'Low',
      due: 'Nov 30th, 2026',
      scheduled: 'Nov 28th, 2026',
    })
    const s2 = makeTask(2, 'Alpha task', {
      status: 'In Progress',
      priority: 'Urgent',
      due: 'Nov 27th, 2026',
      scheduled: null,
    })
    const s3 = makeTask(3, 'Gamma task', {
      status: 'Complete',
      priority: null,
      due: null,
      scheduled: 'Nov 25th, 2026',
    })
    const pool = [s1, s2, s3]

    // Custom manual order places ranked IDs first, unranked fall back to default order
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, {
        sortBy: 'custom',
        manualOrder: ['T-1', 'T-3'],
        today,
      }).map((t) => t.ticketId)
    ).toEqual(['T-1', 'T-3', 'T-2'])

    // ID asc / desc
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'id', sortDir: 'asc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-1', 'T-2', 'T-3'])
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'id', sortDir: 'desc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-3', 'T-2', 'T-1'])

    // Status asc / desc (workflow order: TODO -> In Progress -> Complete)
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'status', sortDir: 'asc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-1', 'T-2', 'T-3'])
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'status', sortDir: 'desc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-3', 'T-2', 'T-1'])

    // Priority asc / desc (None always last)
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'priority', sortDir: 'asc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-2', 'T-1', 'T-3'])
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'priority', sortDir: 'desc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-1', 'T-2', 'T-3'])

    // Due asc / desc (nulls always last)
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'due', sortDir: 'asc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-2', 'T-1', 'T-3'])
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'due', sortDir: 'desc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-1', 'T-2', 'T-3'])

    // Scheduled asc / desc (nulls always last)
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'scheduled', sortDir: 'asc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-3', 'T-1', 'T-2'])
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'scheduled', sortDir: 'desc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-1', 'T-3', 'T-2'])

    // Name asc / desc
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'name', sortDir: 'asc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-2', 'T-1', 'T-3'])
    expect(
      sortTasks(pool, DEFAULT_SETTINGS, { sortBy: 'name', sortDir: 'desc', today }).map(
        (t) => t.ticketId
      )
    ).toEqual(['T-3', 'T-1', 'T-2'])
  })

  it('materializes and reorders manualOrder preserving hidden items and multi-select relative order', () => {
    const valid = new Set(['T-1', 'T-2', 'T-3', 'T-4', 'T-HIDDEN'])
    const materialized = materializeManualOrder(
      ['T-3', 'T-1', 'T-2'],
      ['T-HIDDEN', 'T-2', 'T-DELETED'],
      valid
    )
    expect(materialized).toEqual(['T-3', 'T-1', 'T-2', 'T-HIDDEN'])

    // Multi-row drag of T-1 and T-4 before T-2 preserves hidden T-HIDDEN and relative order T-1, T-4
    const reordered = reorderManualOrder({
      visibleTicketIds: ['T-1', 'T-2', 'T-3', 'T-4'],
      existingOrder: ['T-1', 'T-HIDDEN', 'T-2', 'T-3', 'T-4'],
      movedTicketIds: ['T-4', 'T-1'],
      targetTicketId: 'T-2',
      position: 'before',
      validTicketIds: valid,
    })
    expect(reordered).toEqual(['T-HIDDEN', 'T-1', 'T-4', 'T-2', 'T-3'])
  })

  it('filters and sorts projects by status, statusGroups, priority, labels, targetDueStates, and sortBy', () => {
    const pr1: ProjectRecord = {
      ...makeProject(1, 'Zeta Platform', 'Active'),
      priority: 'Low',
      startDate: 'Nov 10th, 2026',
      targetDate: 'Dec 15th, 2026',
      labels: ['infra'],
    }
    const pr2: ProjectRecord = {
      ...makeProject(2, 'Alpha Mobile', 'Planned'),
      priority: 'Urgent',
      startDate: 'Nov 1st, 2026',
      targetDate: 'Nov 20th, 2026', // overdue relative to Nov 26, 2026
      labels: ['mobile', 'ux'],
    }
    const pr3: ProjectRecord = {
      ...makeProject(3, 'Beta Archived', 'Complete'),
      priority: 'High',
      startDate: null,
      targetDate: 'Nov 18th, 2026',
      labels: ['mobile'],
    }
    const pool = [pr1, pr2, pr3]

    const base = createDefaultProjectFilterState()
    expect(
      filterAndSortProjectsByStatusGroupTab(
        pool,
        'all',
        { ...base, labels: ['mobile'], targetDueStates: ['overdue'] },
        DEFAULT_SETTINGS,
        today
      ).map((p) => p.ticketId)
    ).toEqual(['P-2'])

    expect(
      filterAndSortProjectsByStatusGroupTab(
        pool,
        'all',
        { ...base, statusGroups: ['closed'] },
        DEFAULT_SETTINGS,
        today
      ).map((p) => p.ticketId)
    ).toEqual(['P-3'])

    expect(
      sortProjects(pool, DEFAULT_SETTINGS, { sortBy: 'priority', sortDir: 'asc', today }).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-2', 'P-3', 'P-1'])

    expect(
      sortProjects(pool, DEFAULT_SETTINGS, { sortBy: 'name', sortDir: 'asc', today }).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-2', 'P-3', 'P-1'])

    expect(
      sortProjects(pool, DEFAULT_SETTINGS, { sortBy: 'targetDate', sortDir: 'desc', today }).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-1', 'P-2', 'P-3'])

    expect(
      sortProjects(pool, DEFAULT_SETTINGS, { sortBy: 'startDate', sortDir: 'asc', today }).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-2', 'P-1', 'P-3'])

    expect(
      sortProjects(pool, DEFAULT_SETTINGS, { sortBy: 'status', sortDir: 'asc', today }).map(
        (p) => p.ticketId
      )
    ).toEqual(['P-2', 'P-1', 'P-3'])
  })
})

describe('groupFilteredTaskTree', () => {
  it('places context parents in the group of their matching descendant and counts only matches', () => {
    const parent = makeTask(1, 'Done parent', { status: 'Complete', priority: 'Low' })
    const child = makeTask(2, 'Active child', {
      status: 'In Progress',
      priority: 'High',
      parentTask: parent.originalName,
    })
    const other = makeTask(3, 'Other', { status: 'In Progress', priority: 'High' })
    const byLower = new Map([parent, child, other].map((t) => [t.lowerName, t]))
    const tree = buildFilteredTaskTree([child, other], byLower, { includeContext: true })

    const byStatus = groupFilteredTaskTree(tree, {
      groupBy: 'status',
      projects: [],
      settings: DEFAULT_SETTINGS,
    })
    expect(byStatus.map((g) => g.label)).toEqual(['In Progress'])
    expect(byStatus[0].tasks.map((t) => t.ticketId)).toEqual(['T-1', 'T-3'])
    // Group rows carry the real record (original status), not the grouping proxy
    expect(byStatus[0].tasks[0].status).toBe('Complete')
    expect(countMatchingGroupTasks(byStatus[0], tree)).toBe(2)

    const byPriority = groupFilteredTaskTree(tree, {
      groupBy: 'priority',
      projects: [],
      settings: DEFAULT_SETTINGS,
    })
    expect(byPriority.map((g) => g.label)).toEqual(['High'])
  })
})

describe('filterTasksForHierarchicalTab', () => {
  const parent = makeTask(1, 'Parent', { status: 'Complete' })
  const active = makeTask(2, 'Active child', { status: 'In Progress', parentTask: parent.originalName })
  const closedSib = makeTask(3, 'Closed sibling', { status: 'Complete', parentTask: parent.originalName })
  const backlogKid = makeTask(4, 'Backlog kid', { status: 'Backlog', parentTask: active.originalName })
  const closedKid = makeTask(5, 'Closed kid', { status: 'Complete', parentTask: active.originalName })
  const closedRoot = makeTask(6, 'Closed root', { status: 'Complete' })
  const all = [parent, active, closedSib, backlogKid, closedKid, closedRoot]
  const filters = { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'none' as const }
  const ids = (res: { tasks: TaskRecord[] }) => res.tasks.map((t) => t.ticketId).sort()

  it('pulls in mismatched ancestors and descendants, hiding Closed sub-tasks by default', () => {
    const res = filterTasksForHierarchicalTab(all, 'active', filters, DEFAULT_SETTINGS, {
      showSubtasks: true,
      showClosedSubtasks: false,
    })
    expect(ids(res)).toEqual(['T-1', 'T-2', 'T-4'])
    expect([...res.primaryLowerNames]).toEqual([active.lowerName])

    const withClosed = filterTasksForHierarchicalTab(all, 'active', filters, DEFAULT_SETTINGS, {
      showSubtasks: true,
      showClosedSubtasks: true,
    })
    // Closed descendants of the match appear; siblings of the match do not
    expect(ids(withClosed)).toEqual(['T-1', 'T-2', 'T-4', 'T-5'])
  })

  it('works the same from the Backlog tab and always shows Closed sub-tasks on Closed tabs', () => {
    const backlog = filterTasksForHierarchicalTab(all, 'backlog', filters, DEFAULT_SETTINGS, {
      showSubtasks: true,
      showClosedSubtasks: false,
    })
    expect(ids(backlog)).toEqual(['T-1', 'T-2', 'T-4'])

    const closed = filterTasksForHierarchicalTab(all, 'closed', filters, DEFAULT_SETTINGS, {
      showSubtasks: true,
      showClosedSubtasks: false,
    })
    expect(ids(closed)).toEqual(['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6'])
  })

  it('always shows every task (closed and canceled sub-tasks included) on the All tab, and stays flat without nested subtasks', () => {
    const canceledKid = makeTask(7, 'Canceled kid', { status: 'Canceled', parentTask: active.originalName })
    const withCanceled = [...all, canceledKid]
    for (const showClosedSubtasks of [false, true]) {
      const allTab = filterTasksForHierarchicalTab(withCanceled, 'all', filters, DEFAULT_SETTINGS, {
        showSubtasks: true,
        showClosedSubtasks,
      })
      expect(ids(allTab)).toEqual(['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6', 'T-7'])
      // The All saved view badge count matches what the All tab renders.
      expect(allTab.tasks).toHaveLength(
        countTasksForStatusGroupTab(withCanceled, 'all', filters, DEFAULT_SETTINGS)
      )
    }

    const flat = filterTasksForHierarchicalTab(all, 'active', filters, DEFAULT_SETTINGS, {
      showSubtasks: false,
      showClosedSubtasks: false,
    })
    expect(ids(flat)).toEqual(['T-2'])
  })

  it('keeps explicit filters strict for pulled-in relatives', () => {
    const res = filterTasksForHierarchicalTab(
      all,
      'active',
      { ...filters, search: 'active child' },
      DEFAULT_SETTINGS,
      { showSubtasks: true, showClosedSubtasks: true }
    )
    // Parent and kids fail the search, so only the match remains (the parent renders as a context row)
    expect(ids(res)).toEqual(['T-2'])
  })
})


describe('groupProjects', () => {
  const pool: ProjectRecord[] = [
    { ...makeProject(1, 'One', 'Active'), priority: 'Low' },
    { ...makeProject(2, 'Two', 'Complete'), priority: 'Urgent' },
    { ...makeProject(3, 'Three', 'Active'), priority: null },
    { ...makeProject(4, 'Four', 'Backlog'), priority: 'Low' },
  ]

  it('returns a single bucket for none', () => {
    const groups = groupProjects(pool, 'none', DEFAULT_SETTINGS)
    expect(groups).toHaveLength(1)
    expect(groups[0].kind).toBe('all')
    expect(groups[0].projects.map((p) => p.ticketId)).toEqual(['P-1', 'P-2', 'P-3', 'P-4'])
  })

  it('groups by status preserving incoming order and omitting empty statuses', () => {
    const groups = groupProjects(pool, 'status', DEFAULT_SETTINGS)
    const byLabel = Object.fromEntries(groups.map((g) => [g.label, g.projects.map((p) => p.ticketId)]))
    expect(byLabel).toEqual({ Active: ['P-1', 'P-3'], Complete: ['P-2'], Backlog: ['P-4'] })
    expect(groups.every((g) => g.projects.length > 0 && g.statusDef)).toBe(true)
  })

  it('groups by status group in fixed group order', () => {
    const groups = groupProjects(pool, 'statusGroup', DEFAULT_SETTINGS)
    expect(groups.map((g) => g.statusGroupDef?.id)).toEqual(['active', 'backlog', 'closed'])
    expect(groups.find((g) => g.statusGroupDef?.id === 'active')!.projects.map((p) => p.ticketId)).toEqual([
      'P-1',
      'P-3',
    ])
  })

  it('groups by priority with No Priority last', () => {
    const groups = groupProjects(pool, 'priority', DEFAULT_SETTINGS)
    expect(groups.map((g) => g.label)).toEqual(['Urgent', 'Low', 'No Priority'])
    expect(groups[1].projects.map((p) => p.ticketId)).toEqual(['P-1', 'P-4'])
    expect(groups[2].priority).toBeNull()
  })
})

describe('project filters by immutable ticket ID', () => {
  const settings = DEFAULT_SETTINGS
  const withProjects = (projects: string[]) => ({ ...createDefaultFilterState(settings), projects })

  it('resolveProjectFilterKey maps project refs to ticket IDs', () => {
    const p3 = makeProject(3, 'New')
    const byLower = new Map([[p3.lowerName, p3]])
    expect(resolveProjectFilterKey(null, byLower)).toBe('__unassigned__')
    expect(resolveProjectFilterKey('Projects/(P-3) New', byLower)).toBe('P-3')
    expect(resolveProjectFilterKey('Projects/(P-3) Old', byLower)).toBe('P-3')
    expect(resolveProjectFilterKey('Random Page')).toBe('random page')
  })

  it('filterTasks matches by P-N across a project rename, unassigned, and legacy names', () => {
    // Project P-3 was renamed Old -> New; one task still references the old page name.
    const p3 = makeProject(3, 'New')
    const p4 = makeProject(4, 'Other')
    const byLower = new Map([
      [p3.lowerName, p3],
      [p4.lowerName, p4],
    ])
    const tasks = [
      makeTask(1, 'In new', { project: 'Projects/(P-3) New' }),
      makeTask(2, 'Stale ref', { project: 'Projects/(P-3) Old' }),
      makeTask(3, 'Other', { project: 'Projects/(P-4) Other' }),
      makeTask(4, 'Standalone'),
    ]
    const ids = (projects: string[]) =>
      filterTasks(tasks, withProjects(projects), settings, byLower).map((t) => t.ticketId)

    expect(ids(['P-3'])).toEqual(['T-1', 'T-2'])
    expect(ids(['p-3'])).toEqual(['T-1', 'T-2'])
    expect(ids(['projects/(p-3) old'])).toEqual(['T-1', 'T-2'])
    expect(ids(['__unassigned__'])).toEqual(['T-4'])
    expect(ids(['P-4', '__unassigned__'])).toEqual(['T-3', 'T-4'])
  })

  it('filterProjects matches by P-N after a rename and by legacy page names', () => {
    const projects = [makeProject(3, 'New'), makeProject(4, 'Other')]
    const ids = (filter: string[]) =>
      filterProjects(projects, withProjects(filter), settings).map((p) => p.ticketId)
    expect(ids(['P-3'])).toEqual(['P-3'])
    expect(ids(['projects/(p-3) old'])).toEqual(['P-3'])
    expect(ids(['projects/(p-4) other'])).toEqual(['P-4'])
  })
})

// ---------------------------------------------------------------------------
// S4.2: precomputed sort keys & sort-free saved view counts
// ---------------------------------------------------------------------------

/** Verbatim pre-S4.2 comparators (parse on both sides of every comparison), used as the ordering oracle. */
function legacyCompareParsedDates(
  aRaw: string | null | undefined,
  bRaw: string | null | undefined,
  dir: number,
  today: Date,
  dateFormat: string | undefined
): number {
  const a = parsePlaintextDate(aRaw, today, dateFormat)
  const b = parsePlaintextDate(bRaw, today, dateFormat)
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return dir * (startOfLocalDay(a).getTime() - startOfLocalDay(b).getTime())
}

function legacyStatusCompare<T extends { status: string | null; numericId: number }>(
  entityType: 'task' | 'project',
  a: T,
  b: T,
  dir: number,
  statusOrderMap: Map<string, number>
): number {
  const aDef = resolveStatusDefinition(entityType, a.status, DEFAULT_SETTINGS)
  const bDef = resolveStatusDefinition(entityType, b.status, DEFAULT_SETTINGS)
  const aIdx = statusOrderMap.get(aDef.name.toLowerCase())
  const bIdx = statusOrderMap.get(bDef.name.toLowerCase())
  if (aIdx !== undefined && bIdx !== undefined) {
    if (aIdx !== bIdx) return dir * (aIdx - bIdx)
  } else if (aIdx !== undefined) {
    return -1
  } else if (bIdx !== undefined) {
    return 1
  } else {
    const nameCmp = dir * aDef.name.localeCompare(bDef.name, undefined, { sensitivity: 'base' })
    if (nameCmp !== 0) return nameCmp
  }
  return a.numericId - b.numericId
}

function legacyPriorityCompare(
  a: { priority: string | null; numericId: number },
  b: { priority: string | null; numericId: number },
  dir: number
): number {
  const rank: Record<string, number> = { Urgent: 0, High: 1, Medium: 2, Low: 3, None: 4 }
  const aHas = a.priority !== null
  const bHas = b.priority !== null
  if (aHas && !bHas) return -1
  if (!aHas && bHas) return 1
  if (aHas && bHas) {
    const cmp = rank[a.priority!] - rank[b.priority!]
    if (cmp !== 0) return dir * cmp
  }
  return a.numericId - b.numericId
}

function legacySortTasks(
  tasks: TaskRecord[],
  sortBy: TaskSortBy,
  sortDir: 'asc' | 'desc',
  today: Date,
  dateFormat: string | undefined,
  manualOrder: readonly string[] = []
): TaskRecord[] {
  const dir = sortDir === 'desc' ? -1 : 1
  const rank: Record<string, number> = { Urgent: 0, High: 1, Medium: 2, Low: 3, None: 4 }
  const manualRank = new Map<string, number>()
  manualOrder.forEach((id, idx) => {
    const key = id.trim().toUpperCase()
    if (key && !manualRank.has(key)) manualRank.set(key, idx)
  })
  const statusOrderMap = new Map<string, number>()
  orderStatusesByGroup(DEFAULT_SETTINGS.taskStatuses).forEach((s, idx) => {
    statusOrderMap.set(s.name.toLowerCase(), idx)
  })
  const done = (t: TaskRecord) =>
    isStatusClosed('task', resolveStatusDefinition('task', t.status, DEFAULT_SETTINGS), DEFAULT_SETTINGS)
  const ts = (
    a: string | null | undefined,
    b: string | null | undefined,
    x: TaskRecord,
    y: TaskRecord
  ) => compareTimestampsWithNullsLast(a, b, dir, today, dateFormat) || x.numericId - y.numericId
  const dates = (
    a: string | null | undefined,
    b: string | null | undefined,
    x: TaskRecord,
    y: TaskRecord
  ) => legacyCompareParsedDates(a, b, dir, today, dateFormat) || x.numericId - y.numericId

  return [...tasks].sort((a, b) => {
    switch (sortBy) {
      case 'custom': {
        const aRank = manualRank.get(a.ticketId.toUpperCase())
        const bRank = manualRank.get(b.ticketId.toUpperCase())
        if (aRank !== undefined && bRank !== undefined) {
          if (aRank !== bRank) return aRank - bRank
        } else if (aRank !== undefined) {
          return -1
        } else if (bRank !== undefined) {
          return 1
        }
        if (done(a) !== done(b)) return done(a) ? 1 : -1
        const ap = rank[a.priority ?? 'None']
        const bp = rank[b.priority ?? 'None']
        if (ap !== bp) return ap - bp
        const dueCmp = legacyCompareParsedDates(a.due, b.due, 1, today, dateFormat)
        if (dueCmp !== 0) return dueCmp
        return a.numericId - b.numericId
      }
      case 'id':
        return dir * (a.numericId - b.numericId)
      case 'status':
        return legacyStatusCompare('task', a, b, dir, statusOrderMap)
      case 'priority':
        return legacyPriorityCompare(a, b, dir)
      case 'due':
        return dates(a.due, b.due, a, b)
      case 'scheduled':
        return dates(a.scheduled, b.scheduled, a, b)
      case 'created':
        return ts(a.createdAt, b.createdAt, a, b)
      case 'edited':
        return ts(a.editedAt, b.editedAt, a, b)
      case 'statusChanged':
        return ts(a.statusChangedAt, b.statusChangedAt, a, b)
      case 'name': {
        const cmp = dir * a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
        return cmp || a.numericId - b.numericId
      }
    }
  })
}

function legacySortProjects(
  projects: ProjectRecord[],
  sortBy: ProjectSortBy,
  sortDir: 'asc' | 'desc',
  today: Date,
  dateFormat: string | undefined
): ProjectRecord[] {
  const dir = sortDir === 'desc' ? -1 : 1
  const statusOrderMap = new Map<string, number>()
  orderStatusesByGroup(DEFAULT_SETTINGS.projectStatuses).forEach((s, idx) => {
    statusOrderMap.set(s.name.toLowerCase(), idx)
  })
  const ts = (a: string | null | undefined, b: string | null | undefined, x: ProjectRecord, y: ProjectRecord) =>
    compareTimestampsWithNullsLast(a, b, dir, today, dateFormat) || x.numericId - y.numericId
  const dates = (a: string | null | undefined, b: string | null | undefined, x: ProjectRecord, y: ProjectRecord) =>
    legacyCompareParsedDates(a, b, dir, today, dateFormat) || x.numericId - y.numericId
  return [...projects].sort((a, b) => {
    switch (sortBy) {
      case 'default':
        return a.numericId - b.numericId
      case 'id':
        return dir * (a.numericId - b.numericId)
      case 'status':
        return legacyStatusCompare('project', a, b, dir, statusOrderMap)
      case 'priority':
        return legacyPriorityCompare(a, b, dir)
      case 'targetDate':
        return dates(a.targetDate, b.targetDate, a, b)
      case 'startDate':
        return dates(a.startDate, b.startDate, a, b)
      case 'created':
        return ts(a.createdAt, b.createdAt, a, b)
      case 'edited':
        return ts(a.editedAt, b.editedAt, a, b)
      case 'statusChanged':
        return ts(a.statusChangedAt, b.statusChangedAt, a, b)
      case 'name': {
        const cmp = dir * a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
        return cmp || a.numericId - b.numericId
      }
    }
  })
}

/** Deterministic PRNG (mulberry32) so fixtures are reproducible. */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let r = Math.imul(s ^ (s >>> 15), 1 | s)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

const SORT_TODAY = new Date(2026, 5, 15, 12, 0)
const SORT_DATE_FORMATS = [undefined, 'MMM do, yyyy', 'dd-MM-yyyy', 'dd.MM.yyyy', 'yyyy/MM/dd']
const TASK_STATUS_POOL = ['Backlog', 'TODO', 'In Progress', 'In Review', 'Complete', 'Canceled', 'Duplicate', 'Zeta Custom', 'alpha custom']
const PROJECT_STATUS_POOL = ['Backlog', 'Planned', 'Active', 'On Hold', 'Complete', 'Zeta Custom', 'alpha custom']
const PRIORITY_POOL = [null, null, 'Urgent', 'High', 'Medium', 'Low'] as const
const TITLE_POOL = ['Alpha', 'alpha', 'Beta 10', 'Beta 2', 'beta 2', 'Écran', 'zulu', 'Item 1', 'item 01']

function makeSortFixtures(seed: number, dateFormat: string | undefined) {
  const rand = seededRandom(seed)
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]
  // Few distinct days so ties exercise the numericId tie-breaker.
  const day = () => new Date(2026, 5, 10 + Math.floor(rand() * 8), Math.floor(rand() * 24), Math.floor(rand() * 4) * 15)
  const fmt = dateFormat ?? 'MMM do, yyyy'
  const dateValue = (): string | null => {
    const r = rand()
    if (r < 0.25) return null
    if (r < 0.3) return 'not a date'
    if (r < 0.65) return formatJournalDateLink(day(), fmt)
    return formatLogseqDate(day(), fmt)
  }
  const tsValue = (): string | null => {
    const r = rand()
    if (r < 0.25) return null
    if (r < 0.3) return 'garbage'
    return formatTimestamp(day(), fmt)
  }
  // Shuffled, non-contiguous IDs so input order != numericId order.
  const ids = Array.from({ length: 60 }, (_, i) => i * 3 + 1).sort(() => rand() - 0.5)
  const tasks = ids.map((id) =>
    makeTask(id, pick(TITLE_POOL), {
      status: pick(TASK_STATUS_POOL),
      priority: pick(PRIORITY_POOL),
      due: dateValue(),
      scheduled: dateValue(),
      createdAt: tsValue(),
      editedAt: tsValue(),
      statusChangedAt: tsValue(),
    })
  )
  const projects = ids.map((id) => ({
    ...makeProject(id, pick(TITLE_POOL), pick(PROJECT_STATUS_POOL)),
    priority: pick(PRIORITY_POOL),
    startDate: dateValue(),
    targetDate: dateValue(),
    createdAt: tsValue(),
    editedAt: tsValue(),
    statusChangedAt: tsValue(),
  }))
  const manualOrder = [...ids]
    .filter(() => rand() < 0.4)
    .map((id) => (rand() < 0.2 ? ` t-${id} ` : `T-${id}`))
  return { tasks, projects, manualOrder }
}

const ALL_TASK_SORTS: TaskSortBy[] = ['custom', 'id', 'status', 'priority', 'due', 'scheduled', 'created', 'edited', 'statusChanged', 'name']
const ALL_PROJECT_SORTS: ProjectSortBy[] = ['default', 'id', 'status', 'priority', 'targetDate', 'startDate', 'created', 'edited', 'statusChanged', 'name']

describe('S4.2 precomputed sort keys preserve ordering', () => {
  for (const dateFormat of SORT_DATE_FORMATS) {
    for (const seed of [1, 42]) {
      it(`sortTasks matches the legacy comparator (format ${dateFormat ?? 'default'}, seed ${seed})`, () => {
        const { tasks, manualOrder } = makeSortFixtures(seed, dateFormat)
        for (const sortBy of ALL_TASK_SORTS) {
          for (const sortDir of ['asc', 'desc'] as const) {
            const order = (manual?: readonly string[]) =>
              sortTasks(tasks, DEFAULT_SETTINGS, { sortBy, sortDir, today: SORT_TODAY, dateFormat, manualOrder: manual }).map(
                (t) => t.ticketId
              )
            const expected = legacySortTasks(tasks, sortBy, sortDir, SORT_TODAY, dateFormat, sortBy === 'custom' ? manualOrder : [])
            expect(order(manualOrder), `${sortBy} ${sortDir}`).toEqual(expected.map((t) => t.ticketId))
          }
        }
      })

      it(`sortProjects matches the legacy comparator (format ${dateFormat ?? 'default'}, seed ${seed})`, () => {
        const { projects } = makeSortFixtures(seed, dateFormat)
        for (const sortBy of ALL_PROJECT_SORTS) {
          for (const sortDir of ['asc', 'desc'] as const) {
            const actual = sortProjects(projects, DEFAULT_SETTINGS, { sortBy, sortDir, today: SORT_TODAY, dateFormat })
            const expected = legacySortProjects(projects, sortBy, sortDir, SORT_TODAY, dateFormat)
            expect(actual.map((p) => p.ticketId), `${sortBy} ${sortDir}`).toEqual(expected.map((p) => p.ticketId))
          }
        }
      })
    }
  }

  it('reads day-first numeric dates with dateFormat and keeps nulls last in both directions', () => {
    const tasks = [
      makeTask(1, 'A', { due: '[[03-04-2026]]' }), // 3 April
      makeTask(2, 'B', { due: null }),
      makeTask(3, 'C', { due: '[[02-05-2026]]' }), // 2 May
      makeTask(4, 'D', { due: 'garbage' }),
      makeTask(5, 'E', { due: '[[04-03-2026]]' }), // 4 March
    ]
    const ids = (dir: 'asc' | 'desc') =>
      sortTasks(tasks, DEFAULT_SETTINGS, { sortBy: 'due', sortDir: dir, today: SORT_TODAY, dateFormat: 'dd-MM-yyyy' }).map(
        (t) => t.numericId
      )
    expect(ids('asc')).toEqual([5, 1, 3, 2, 4])
    expect(ids('desc')).toEqual([3, 1, 5, 2, 4])
  })

  it('does not mutate the input array', () => {
    const { tasks, projects } = makeSortFixtures(7, undefined)
    const before = tasks.map((t) => t.ticketId)
    const beforeP = projects.map((p) => p.ticketId)
    sortTasks(tasks, DEFAULT_SETTINGS, { sortBy: 'due', today: SORT_TODAY })
    sortProjects(projects, DEFAULT_SETTINGS, { sortBy: 'targetDate', today: SORT_TODAY })
    expect(tasks.map((t) => t.ticketId)).toEqual(before)
    expect(projects.map((p) => p.ticketId)).toEqual(beforeP)
  })
})

describe('S4.2 saved view counts without sorting', () => {
  const P1 = makeProject(1, 'Website')
  const P2 = makeProject(2, 'Mobile App', 'Complete')
  const projectsByLower = new Map([P1, P2].map((p) => [p.lowerName, p] as const))
  const today = new Date(2026, 5, 15, 12, 0)
  const dateFormat = 'dd.MM.yyyy'
  const tasks = [
    makeTask(1, 'Write docs', { project: P1.originalName, status: 'TODO', due: '[[14.06.2026]]', labels: ['docs'] }),
    makeTask(2, 'Ship site', { project: P1.originalName, status: 'Complete', due: '[[15.06.2026]]', priority: 'High' }),
    makeTask(3, 'Fix login', { project: P2.originalName, status: 'In Progress', due: '[[20.06.2026]]' }),
    makeTask(4, 'Old idea', { status: 'Backlog', labels: ['Ideas'] }),
    makeTask(5, 'Dropped', { project: 'projects/(p-1) website', status: 'Canceled', due: '[[01.06.2026]]' }),
    makeTask(6, 'Mystery', { project: 'Projects/(P-9) Gone', status: 'Weird' }),
    makeTask(7, 'Website copy', { status: 'In Review', priority: 'Urgent' }),
  ]
  const tabs: StatusGroupTab[] = [ALL_STATUS_GROUP_TAB, ...DEFAULT_SETTINGS.taskStatusGroups.map((g) => g.id)]
  const base = createDefaultFilterState(DEFAULT_SETTINGS)
  const filterVariants: Array<Partial<FilterState>> = [
    {},
    { showCompleted: false },
    { search: 'website' },
    { search: 'p-2' },
    { projects: ['P-1'] },
    { projects: ['__unassigned__'] },
    { projects: [P1.lowerName, 'P-9'] },
    { dueStates: ['overdue'] },
    { dueStates: ['today', 'none'] },
    { dueStates: ['upcoming'], projects: ['P-2'] },
    { statuses: ['todo', 'Complete'] },
    { statusGroups: ['closed'] },
    { categories: ['started'] },
    { priorities: ['None'] },
    { labels: ['ideas', 'DOCS'] },
  ]

  it('countTasksForStatusGroupTab always equals filterTasksByStatusGroupTab(...).length', () => {
    for (const tab of tabs) {
      for (const variant of filterVariants) {
        const filters = { ...base, ...variant }
        const expected = filterTasksByStatusGroupTab(tasks, tab, filters, DEFAULT_SETTINGS, projectsByLower, today, undefined, dateFormat).length
        expect(
          countTasksForStatusGroupTab(tasks, tab, filters, DEFAULT_SETTINGS, projectsByLower, today, dateFormat),
          `${tab} ${JSON.stringify(variant)}`
        ).toBe(expected)
      }
    }
  })

  it('countProjectsForStatusGroupTab always equals filterAndSortProjectsByStatusGroupTab(...).length', () => {
    const projects = [
      { ...P1, targetDate: '[[14.06.2026]]', labels: ['web'] },
      { ...P2, targetDate: '[[15.06.2026]]', priority: 'High' as const },
      { ...makeProject(3, 'Backlog thing', 'Backlog'), targetDate: '[[20.06.2026]]' },
      makeProject(4, 'Odd', 'Weird'),
    ]
    const projectTabs = [ALL_STATUS_GROUP_TAB, ...DEFAULT_SETTINGS.projectStatusGroups.map((g) => g.id)]
    const pBase = createDefaultProjectFilterState()
    const variants: Array<Partial<ProjectFilterState>> = [
      {},
      { search: 'web' },
      { statuses: ['active'] },
      { statusGroups: ['closed'] },
      { priorities: ['None'] },
      { labels: ['WEB'] },
      { targetDueStates: ['overdue'] },
      { targetDueStates: ['today', 'none'] },
      { targetDueStates: ['upcoming'], sortBy: 'name', sortDir: 'desc' },
    ]
    for (const tab of projectTabs) {
      for (const variant of variants) {
        const filters = { ...pBase, ...variant }
        const expected = filterAndSortProjectsByStatusGroupTab(projects, tab, filters, DEFAULT_SETTINGS, today, dateFormat).length
        expect(
          countProjectsForStatusGroupTab(projects, tab, filters, DEFAULT_SETTINGS, today, dateFormat),
          `${tab} ${JSON.stringify(variant)}`
        ).toBe(expected)
      }
    }
  })
})
