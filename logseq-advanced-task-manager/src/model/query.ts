import {
  compareTimestampsWithNullsLast,
  isDateOverdue,
  isDateToday,
  isDateUpcoming,
  parsePlaintextDate,
  startOfLocalDay,
} from './dates'
import {
  ALL_STATUS_GROUP_TAB,
  type DueFilter,
  type EntityType,
  type FilterState,
  type PluginSettings,
  type Priority,
  type ProjectFilterState,
  type ProjectRecord,
  type ProjectSortBy,
  type SortDirection,
  type StatusGroupTab,
  type TaskGroup,
  type TaskRecord,
  type TaskSortBy,
} from './types'
import {
  normalizeProjectSortBy,
  normalizeSortDirection,
  normalizeTaskSortBy,
  sanitizeManualOrder,
} from './views'
import {
  getStatusGroupList,
  isStatusClosed,
  orderStatusesByGroup,
  PRIORITY_ORDER,
  resolveStatusDefinition,
  resolveStatusGroup,
  SETTINGS_STATUS_GROUP_ORDER,
} from './workflows'

const PRIORITY_RANK: Record<Priority | 'None', number> = {
  Urgent: 0,
  High: 1,
  Medium: 2,
  Low: 3,
  None: 4,
}

export function createDefaultFilterState(settings: PluginSettings): FilterState {
  return {
    search: '',
    groupBy: settings.defaultHubGroupBy,
    sortBy: 'custom',
    sortDir: 'asc',
    showCompleted: settings.showCompletedByDefault,
    statuses: [],
    statusGroups: [],
    categories: [],
    priorities: [],
    labels: [],
    projects: [],
    dueStates: [],
  }
}

export function createDefaultProjectFilterState(): ProjectFilterState {
  return {
    search: '',
    sortBy: 'default',
    sortDir: 'asc',
    statuses: [],
    statusGroups: [],
    priorities: [],
    labels: [],
    targetDueStates: [],
  }
}

function matchesDueFilterStates(
  rawDate: string | null | undefined,
  closed: boolean,
  dueSet: ReadonlySet<DueFilter>,
  today: Date
): boolean {
  if (dueSet.size === 0) return true
  if (dueSet.has('overdue') && isDateOverdue(rawDate, closed, today)) return true
  if (dueSet.has('today') && isDateToday(rawDate, today)) return true
  if (dueSet.has('upcoming') && isDateUpcoming(rawDate, today)) return true
  if (dueSet.has('none') && !rawDate) return true
  return false
}

export function matchesTaskSearch(
  task: TaskRecord,
  query: string,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (task.title.toLowerCase().includes(q)) return true
  if (task.ticketId.toLowerCase().includes(q)) return true
  if (task.labels.some((l) => l.toLowerCase().includes(q))) return true
  if (task.project) {
    if (task.project.toLowerCase().includes(q)) return true
    const proj = projectsByLower?.get(task.project.toLowerCase())
    if (proj && (proj.title.toLowerCase().includes(q) || proj.ticketId.toLowerCase().includes(q))) {
      return true
    }
  }
  return false
}

export function matchesProjectSearch(project: ProjectRecord, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  if (project.title.toLowerCase().includes(q)) return true
  if (project.ticketId.toLowerCase().includes(q)) return true
  if (project.labels.some((l) => l.toLowerCase().includes(q))) return true
  return false
}

export function filterTasks(
  tasks: Iterable<TaskRecord>,
  filters: FilterState,
  settings: PluginSettings,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>,
  today: Date = new Date(),
  manualOrder?: readonly string[]
): TaskRecord[] {
  const out: TaskRecord[] = []
  const statusSet = new Set(filters.statuses.map((s) => s.toLowerCase()))
  const statusGroupSet = new Set((filters.statusGroups ?? []).map((g) => g.toLowerCase()))
  const categorySet = new Set(filters.categories)
  const prioritySet = new Set(filters.priorities)
  const labelSet = new Set(filters.labels.map((l) => l.toLowerCase()))
  const projectSet = new Set(filters.projects.map((p) => p.toLowerCase()))
  const dueSet = new Set(filters.dueStates)

  for (const task of tasks) {
    const statusDef = resolveStatusDefinition('task', task.status, settings)
    const closed = isStatusClosed('task', statusDef, settings)

    if (!filters.showCompleted && closed) {
      continue
    }
    if (statusSet.size > 0 && !statusSet.has(statusDef.name.toLowerCase())) {
      continue
    }
    if (statusGroupSet.size > 0 && !statusGroupSet.has(statusDef.group.toLowerCase())) {
      continue
    }
    if (categorySet.size > 0 && !categorySet.has(statusDef.category as never)) {
      continue
    }
    if (prioritySet.size > 0) {
      const pKey = task.priority ?? 'None'
      if (!prioritySet.has(pKey)) continue
    }
    if (labelSet.size > 0) {
      const hasLabel = task.labels.some((l) => labelSet.has(l.toLowerCase()))
      if (!hasLabel) continue
    }
    if (projectSet.size > 0) {
      const projKey = task.project ? task.project.toLowerCase() : '__unassigned__'
      if (!projectSet.has(projKey)) continue
    }
    if (dueSet.size > 0 && !matchesDueFilterStates(task.due, closed, dueSet, today)) {
      continue
    }
    if (filters.search && !matchesTaskSearch(task, filters.search, projectsByLower)) {
      continue
    }

    out.push(task)
  }

  return sortTasks(out, settings, {
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
    manualOrder,
    today,
  })
}

export function filterProjects(
  projects: Iterable<ProjectRecord>,
  filters: FilterState,
  settings: PluginSettings
): ProjectRecord[] {
  const out: ProjectRecord[] = []
  const projectSet = new Set(filters.projects.map((p) => p.toLowerCase()))

  for (const project of projects) {
    const statusDef = resolveStatusDefinition('project', project.status, settings)
    if (!filters.showCompleted && isStatusClosed('project', statusDef, settings)) {
      continue
    }
    if (projectSet.size > 0 && !projectSet.has(project.lowerName)) {
      continue
    }
    out.push(project)
  }

  return out.sort((a, b) => a.numericId - b.numericId)
}

export interface SortTasksOptions {
  sortBy?: TaskSortBy
  sortDir?: SortDirection
  manualOrder?: readonly string[]
  today?: Date
}

function compareParsedDatesWithNullsLast(
  aRaw: string | null | undefined,
  bRaw: string | null | undefined,
  dir: number,
  today: Date
): number {
  const a = parsePlaintextDate(aRaw, today)
  const b = parsePlaintextDate(bRaw, today)
  if (!a && !b) return 0
  if (!a) return 1
  if (!b) return -1
  return dir * (startOfLocalDay(a).getTime() - startOfLocalDay(b).getTime())
}

function compareDefaultFallback(
  a: TaskRecord,
  b: TaskRecord,
  settings: PluginSettings,
  today: Date
): number {
  const aDone = isStatusClosed('task', resolveStatusDefinition('task', a.status, settings), settings)
  const bDone = isStatusClosed('task', resolveStatusDefinition('task', b.status, settings), settings)
  if (aDone !== bDone) return aDone ? 1 : -1

  const aPrio = PRIORITY_RANK[a.priority ?? 'None']
  const bPrio = PRIORITY_RANK[b.priority ?? 'None']
  if (aPrio !== bPrio) return aPrio - bPrio

  const dueCmp = compareParsedDatesWithNullsLast(a.due, b.due, 1, today)
  if (dueCmp !== 0) return dueCmp

  return a.numericId - b.numericId
}

export function sortTasks(
  tasks: TaskRecord[],
  settings: PluginSettings,
  optsOrToday: SortTasksOptions | Date = {}
): TaskRecord[] {
  const opts: SortTasksOptions =
    optsOrToday instanceof Date ? { today: optsOrToday } : optsOrToday
  const sortBy = normalizeTaskSortBy(opts.sortBy)
  const sortDir = normalizeSortDirection(opts.sortDir)
  const dir = sortDir === 'desc' ? -1 : 1
  const today = opts.today ?? new Date()

  const manualRank = new Map<string, number>()
  if (sortBy === 'custom' && opts.manualOrder && opts.manualOrder.length > 0) {
    opts.manualOrder.forEach((id, idx) => {
      const key = id.trim().toUpperCase()
      if (key && !manualRank.has(key)) {
        manualRank.set(key, idx)
      }
    })
  }

  const statusOrderMap = new Map<string, number>()
  if (sortBy === 'status') {
    orderStatusesByGroup(settings.taskStatuses).forEach((s, idx) => {
      statusOrderMap.set(s.name.toLowerCase(), idx)
    })
  }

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
        return compareDefaultFallback(a, b, settings, today)
      }

      case 'id':
        return dir * (a.numericId - b.numericId)

      case 'status': {
        const aDef = resolveStatusDefinition('task', a.status, settings)
        const bDef = resolveStatusDefinition('task', b.status, settings)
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

      case 'priority': {
        const aHas = a.priority !== null
        const bHas = b.priority !== null
        if (aHas && !bHas) return -1
        if (!aHas && bHas) return 1
        if (aHas && bHas) {
          const cmp = PRIORITY_RANK[a.priority!] - PRIORITY_RANK[b.priority!]
          if (cmp !== 0) return dir * cmp
        }
        return a.numericId - b.numericId
      }

      case 'due': {
        const cmp = compareParsedDatesWithNullsLast(a.due, b.due, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'scheduled': {
        const cmp = compareParsedDatesWithNullsLast(a.scheduled, b.scheduled, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'created': {
        const cmp = compareTimestampsWithNullsLast(a.createdAt, b.createdAt, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'edited': {
        const cmp = compareTimestampsWithNullsLast(a.editedAt, b.editedAt, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'name': {
        const cmp = dir * a.title.localeCompare(b.title, undefined, {
          numeric: true,
          sensitivity: 'base',
        })
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }
    }
  })
}

export function materializeManualOrder(
  visibleTicketIds: readonly string[],
  existingOrder: readonly string[],
  validTicketIds?: ReadonlySet<string>
): string[] {
  const cleanVisible = sanitizeManualOrder(visibleTicketIds)
  const cleanExisting = sanitizeManualOrder(existingOrder)
  const out: string[] = []
  const seen = new Set<string>()

  const pushIfValid = (id: string) => {
    if (seen.has(id)) return
    if (validTicketIds && !validTicketIds.has(id)) return
    seen.add(id)
    out.push(id)
  }

  for (const id of cleanVisible) pushIfValid(id)
  for (const id of cleanExisting) pushIfValid(id)
  return out
}

export interface ReorderManualOrderOptions {
  visibleTicketIds: readonly string[]
  existingOrder: readonly string[]
  movedTicketIds: readonly string[]
  targetTicketId: string | null
  position: 'before' | 'after'
  targetGroupVisibleIds?: readonly string[]
  validTicketIds?: ReadonlySet<string>
}

export function reorderManualOrder(opts: ReorderManualOrderOptions): string[] {
  const cleanVisible = sanitizeManualOrder(opts.visibleTicketIds)
  const cleanExisting = sanitizeManualOrder(opts.existingOrder)
  const movedInputSet = new Set(sanitizeManualOrder(opts.movedTicketIds))
  if (movedInputSet.size === 0) {
    return materializeManualOrder(cleanVisible, cleanExisting, opts.validTicketIds)
  }

  // Order moved IDs according to their current visible order, falling back to input order
  const movedOrdered: string[] = []
  const movedSeen = new Set<string>()
  for (const id of cleanVisible) {
    if (movedInputSet.has(id) && !movedSeen.has(id)) {
      movedSeen.add(id)
      movedOrdered.push(id)
    }
  }
  for (const id of sanitizeManualOrder(opts.movedTicketIds)) {
    if (!movedSeen.has(id)) {
      movedSeen.add(id)
      movedOrdered.push(id)
    }
  }

  // Build baseline preserving interleaved hidden items from existingOrder when available
  const base: string[] = []
  const baseSeen = new Set<string>()
  const pushBase = (id: string) => {
    if (baseSeen.has(id)) return
    if (opts.validTicketIds && !opts.validTicketIds.has(id)) return
    baseSeen.add(id)
    base.push(id)
  }
  for (const id of cleanExisting) pushBase(id)
  for (const id of cleanVisible) pushBase(id)

  const remaining = base.filter((id) => !movedSeen.has(id))
  const targetId = opts.targetTicketId ? opts.targetTicketId.trim().toUpperCase() : null

  let insertIndex = -1
  if (targetId && !movedSeen.has(targetId)) {
    const idx = remaining.indexOf(targetId)
    if (idx !== -1) {
      insertIndex = opts.position === 'before' ? idx : idx + 1
    }
  }

  if (insertIndex === -1 && opts.targetGroupVisibleIds && opts.targetGroupVisibleIds.length > 0) {
    const cleanGroupIds = sanitizeManualOrder(opts.targetGroupVisibleIds).filter(
      (id) => !movedSeen.has(id)
    )
    if (cleanGroupIds.length > 0) {
      const lastGroupId = cleanGroupIds[cleanGroupIds.length - 1]
      const idx = remaining.indexOf(lastGroupId)
      if (idx !== -1) {
        insertIndex = idx + 1
      }
    }
  }

  if (insertIndex === -1) {
    return [...remaining, ...movedOrdered]
  }

  const next = [...remaining]
  next.splice(insertIndex, 0, ...movedOrdered)
  return next
}

export interface GroupTasksOptions {
  groupBy: FilterState['groupBy']
  tasks: TaskRecord[]
  projects: ProjectRecord[]
  settings: PluginSettings
  search?: string
  includeEmptyGroups?: boolean
  hideUnassignedIfEmpty?: boolean
}

export function groupTasks(opts: GroupTasksOptions): TaskGroup[] {
  const { groupBy, tasks, projects, settings, search = '', includeEmptyGroups = false } = opts

  if (groupBy === 'none') {
    return [
      {
        key: 'all',
        label: 'All Tasks',
        kind: 'all',
        tasks,
      },
    ]
  }

  if (groupBy === 'project') {
    const groups: TaskGroup[] = []
    const byProject = new Map<string, TaskRecord[]>()
    const unassigned: TaskRecord[] = []

    const projectSet = new Set(projects.map((p) => p.lowerName))

    for (const task of tasks) {
      const pLower = task.project?.toLowerCase() ?? ''
      if (pLower && projectSet.has(pLower)) {
        const list = byProject.get(pLower) ?? []
        list.push(task)
        byProject.set(pLower, list)
      } else {
        unassigned.push(task)
      }
    }

    for (const proj of projects) {
      const projTasks = byProject.get(proj.lowerName) ?? []
      // When searching, keep project if either project itself matches OR it has matching tasks
      if (search.trim() && projTasks.length === 0 && !matchesProjectSearch(proj, search)) {
        continue
      }
      groups.push({
        key: proj.lowerName,
        label: proj.title,
        kind: 'project',
        project: proj,
        tasks: projTasks,
      })
    }

    if (!opts.hideUnassignedIfEmpty || unassigned.length > 0) {
      groups.push({
        key: '__unassigned__',
        label: 'Unassigned',
        kind: 'unassigned',
        tasks: unassigned,
      })
    }

    return groups
  }

  if (groupBy === 'statusGroup') {
    const groups: TaskGroup[] = []
    const byGroupId = new Map<string, TaskRecord[]>()

    for (const task of tasks) {
      const groupDef = resolveStatusGroup('task', task.status, settings)
      const list = byGroupId.get(groupDef.id) ?? []
      list.push(task)
      byGroupId.set(groupDef.id, list)
    }

    for (const groupDef of [...SETTINGS_STATUS_GROUP_ORDER].reverse()) {
      const bucket = byGroupId.get(groupDef.id) ?? []
      if (!includeEmptyGroups && bucket.length === 0) continue
      groups.push({
        key: `statusGroup:${groupDef.id}`,
        label: groupDef.name,
        kind: 'statusGroup',
        statusGroupDef: groupDef,
        tasks: bucket,
      })
    }

    return groups
  }

  if (groupBy === 'status') {
    const groups: TaskGroup[] = []
    const byStatus = new Map<string, TaskRecord[]>()
    const unknownBuckets = new Map<string, TaskRecord[]>()
    const configuredLower = new Set(settings.taskStatuses.map((s) => s.name.toLowerCase()))

    for (const task of tasks) {
      const def = resolveStatusDefinition('task', task.status, settings)
      const lower = def.name.toLowerCase()
      if (configuredLower.has(lower)) {
        const list = byStatus.get(lower) ?? []
        list.push(task)
        byStatus.set(lower, list)
      } else {
        const list = unknownBuckets.get(def.name) ?? []
        list.push(task)
        unknownBuckets.set(def.name, list)
      }
    }

    const orderedStatuses = [...orderStatusesByGroup(settings.taskStatuses)].reverse()
    for (const statusDef of orderedStatuses) {
      const bucket = byStatus.get(statusDef.name.toLowerCase()) ?? []
      if (!includeEmptyGroups && bucket.length === 0) continue
      groups.push({
        key: `status:${statusDef.name}`,
        label: statusDef.name,
        kind: 'status',
        statusDef,
        tasks: bucket,
      })
    }

    for (const [name, bucket] of unknownBuckets.entries()) {
      groups.push({
        key: `status:${name}`,
        label: name,
        kind: 'status',
        statusDef: resolveStatusDefinition('task', name, settings),
        tasks: bucket,
      })
    }

    return groups
  }

  // groupBy === 'priority'
  const byPrio = new Map<Priority | 'None', TaskRecord[]>()
  for (const task of tasks) {
    const key: Priority | 'None' = task.priority ?? 'None'
    const list = byPrio.get(key) ?? []
    list.push(task)
    byPrio.set(key, list)
  }

  const order: Array<Priority | 'None'> = [...PRIORITY_ORDER, 'None']
  const groups: TaskGroup[] = []
  for (const prio of order) {
    const bucket = byPrio.get(prio) ?? []
    if (!includeEmptyGroups && bucket.length === 0) continue
    groups.push({
      key: `priority:${prio}`,
      label: prio === 'None' ? 'No Priority' : prio,
      kind: 'priority',
      priority: prio === 'None' ? null : prio,
      tasks: bucket,
    })
  }
  return groups
}

export function matchesStatusGroupTab(
  entityType: EntityType,
  statusName: string,
  tabId: StatusGroupTab,
  settings: PluginSettings
): boolean {
  if (tabId === ALL_STATUS_GROUP_TAB) return true
  const groupDef = resolveStatusGroup(entityType, statusName, settings)
  return groupDef.id === tabId
}

export function computeStatusGroupTabCounts(
  entityType: EntityType,
  items: Iterable<{ status: string }>,
  settings: PluginSettings
): Record<string, number> {
  const counts: Record<string, number> = { [ALL_STATUS_GROUP_TAB]: 0 }
  for (const g of getStatusGroupList(entityType, settings)) {
    counts[g.id] = 0
  }
  for (const item of items) {
    counts[ALL_STATUS_GROUP_TAB]++
    const groupDef = resolveStatusGroup(entityType, item.status, settings)
    counts[groupDef.id] = (counts[groupDef.id] ?? 0) + 1
  }
  return counts
}

export function filterTasksByStatusGroupTab(
  tasks: Iterable<TaskRecord>,
  tabId: StatusGroupTab,
  filters: FilterState,
  settings: PluginSettings,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>,
  today: Date = new Date(),
  manualOrder?: readonly string[]
): TaskRecord[] {
  const tabPool: TaskRecord[] = []
  for (const task of tasks) {
    if (matchesStatusGroupTab('task', task.status, tabId, settings)) {
      tabPool.push(task)
    }
  }
  return filterTasks(
    tabPool,
    { ...filters, showCompleted: true },
    settings,
    projectsByLower,
    today,
    manualOrder
  )
}

export function filterProjectsByStatusGroupTab(
  projects: Iterable<ProjectRecord>,
  tabId: StatusGroupTab,
  search: string,
  settings: PluginSettings
): ProjectRecord[] {
  const out: ProjectRecord[] = []
  const q = search.trim()
  for (const project of projects) {
    if (!matchesStatusGroupTab('project', project.status, tabId, settings)) {
      continue
    }
    if (q && !matchesProjectSearch(project, q)) {
      continue
    }
    out.push(project)
  }
  return out.sort((a, b) => a.numericId - b.numericId)
}

export interface SortProjectsOptions {
  sortBy?: ProjectSortBy
  sortDir?: SortDirection
  today?: Date
}

export function sortProjects(
  projects: ProjectRecord[],
  settings: PluginSettings,
  opts: SortProjectsOptions = {}
): ProjectRecord[] {
  const sortBy = normalizeProjectSortBy(opts.sortBy)
  const sortDir = normalizeSortDirection(opts.sortDir)
  const dir = sortDir === 'desc' ? -1 : 1
  const today = opts.today ?? new Date()

  const statusOrderMap = new Map<string, number>()
  if (sortBy === 'status') {
    orderStatusesByGroup(settings.projectStatuses).forEach((s, idx) => {
      statusOrderMap.set(s.name.toLowerCase(), idx)
    })
  }

  return [...projects].sort((a, b) => {
    switch (sortBy) {
      case 'default':
        return a.numericId - b.numericId

      case 'id':
        return dir * (a.numericId - b.numericId)

      case 'status': {
        const aDef = resolveStatusDefinition('project', a.status, settings)
        const bDef = resolveStatusDefinition('project', b.status, settings)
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

      case 'priority': {
        const aHas = a.priority !== null
        const bHas = b.priority !== null
        if (aHas && !bHas) return -1
        if (!aHas && bHas) return 1
        if (aHas && bHas) {
          const cmp = PRIORITY_RANK[a.priority!] - PRIORITY_RANK[b.priority!]
          if (cmp !== 0) return dir * cmp
        }
        return a.numericId - b.numericId
      }

      case 'targetDate': {
        const cmp = compareParsedDatesWithNullsLast(a.targetDate, b.targetDate, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'startDate': {
        const cmp = compareParsedDatesWithNullsLast(a.startDate, b.startDate, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'created': {
        const cmp = compareTimestampsWithNullsLast(a.createdAt, b.createdAt, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'edited': {
        const cmp = compareTimestampsWithNullsLast(a.editedAt, b.editedAt, dir, today)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'name': {
        const cmp = dir * a.title.localeCompare(b.title, undefined, {
          numeric: true,
          sensitivity: 'base',
        })
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }
    }
  })
}

export function filterAndSortProjectsByStatusGroupTab(
  projects: Iterable<ProjectRecord>,
  tabId: StatusGroupTab,
  filters: ProjectFilterState,
  settings: PluginSettings,
  today: Date = new Date()
): ProjectRecord[] {
  const out: ProjectRecord[] = []
  const statusSet = new Set(filters.statuses.map((s) => s.toLowerCase()))
  const statusGroupSet = new Set(filters.statusGroups.map((g) => g.toLowerCase()))
  const prioritySet = new Set(filters.priorities)
  const labelSet = new Set(filters.labels.map((l) => l.toLowerCase()))
  const dueSet = new Set(filters.targetDueStates)
  const q = filters.search.trim()

  for (const project of projects) {
    if (!matchesStatusGroupTab('project', project.status, tabId, settings)) {
      continue
    }
    const statusDef = resolveStatusDefinition('project', project.status, settings)
    const closed = isStatusClosed('project', statusDef, settings)

    if (statusSet.size > 0 && !statusSet.has(statusDef.name.toLowerCase())) {
      continue
    }
    if (statusGroupSet.size > 0 && !statusGroupSet.has(statusDef.group.toLowerCase())) {
      continue
    }
    if (prioritySet.size > 0) {
      const pKey = project.priority ?? 'None'
      if (!prioritySet.has(pKey)) continue
    }
    if (labelSet.size > 0) {
      const hasLabel = project.labels.some((l) => labelSet.has(l.toLowerCase()))
      if (!hasLabel) continue
    }
    if (dueSet.size > 0 && !matchesDueFilterStates(project.targetDate, closed, dueSet, today)) {
      continue
    }
    if (q && !matchesProjectSearch(project, q)) {
      continue
    }
    out.push(project)
  }

  return sortProjects(out, settings, {
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
    today,
  })
}
