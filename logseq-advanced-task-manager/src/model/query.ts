import {
  compareTimestampsWithNullsLast,
  isDateOverdue,
  isDateToday,
  isDateUpcoming,
  parsePlaintextDate,
  startOfLocalDay,
} from './dates'
import { type FilteredTaskTree, withAnchorGroupingFields } from './hierarchy'
import {
  ALL_STATUS_GROUP_TAB,
  type DueFilter,
  type EntityType,
  type FilterState,
  type PluginSettings,
  type Priority,
  type ProjectFilterState,
  type ProjectGroup,
  type ProjectGroupBy,
  type ProjectRecord,
  type ProjectSortBy,
  type SortDirection,
  type StatusGroupTab,
  type TaskGroup,
  type TaskRecord,
  type TaskSortBy,
} from './types'
import { parseEntityPageName } from './naming'
import {
  normalizeProjectFilterEntry,
  normalizeProjectSortBy,
  normalizeSortDirection,
  normalizeTaskSortBy,
  sanitizeManualOrder,
  UNASSIGNED_PROJECT_FILTER,
} from './views'
import {
  FIXED_STATUS_GROUPS,
  getStatusGroupList,
  groupStatusesByStatusGroup,
  isStatusClosed,
  orderStatusesByGroup,
  PRIORITY_ORDER,
  resolveStatusDefinition,
  resolveStatusGroup,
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
    groupBy: 'none',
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
  today: Date,
  dateFormat: string | undefined
): boolean {
  if (dueSet.size === 0) return true
  if (dueSet.has('overdue') && isDateOverdue(rawDate, closed, today, dateFormat)) return true
  if (dueSet.has('today') && isDateToday(rawDate, today, dateFormat)) return true
  if (dueSet.has('upcoming') && isDateUpcoming(rawDate, today, dateFormat)) return true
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

/**
 * Resolve a task's `project::` reference to the key `filter.projects` matches
 * against: the project's immutable ticket ID (`'P-3'`), via the hydrated project
 * map or by parsing the page name (so stale refs to a renamed page still match),
 * else the lowercased ref. Tasks without a project resolve to `'__unassigned__'`.
 */
export function resolveProjectFilterKey(
  projectRef: string | null | undefined,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
): string {
  if (!projectRef) return UNASSIGNED_PROJECT_FILTER
  return (
    projectsByLower?.get(projectRef.toLowerCase())?.ticketId ??
    parseEntityPageName(projectRef)?.ticketId ??
    projectRef.toLowerCase()
  )
}

/**
 * Lowercased set of normalized `filter.projects` keys. Normalizing here (not only
 * in `sanitizeFilterState`) keeps legacy lowercased page names passed directly by
 * callers matching by ticket ID.
 */
function buildProjectFilterSet(projects: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const p of projects) {
    const key = normalizeProjectFilterEntry(p)
    if (key) out.add(key.toLowerCase())
  }
  return out
}

export function filterTasks(
  tasks: Iterable<TaskRecord>,
  filters: FilterState,
  settings: PluginSettings,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>,
  today: Date = new Date(),
  manualOrder?: readonly string[],
  dateFormat?: string
): TaskRecord[] {
  const out: TaskRecord[] = []
  const statusSet = new Set(filters.statuses.map((s) => s.toLowerCase()))
  const statusGroupSet = new Set((filters.statusGroups ?? []).map((g) => g.toLowerCase()))
  const categorySet = new Set(filters.categories)
  const prioritySet = new Set(filters.priorities)
  const labelSet = new Set(filters.labels.map((l) => l.toLowerCase()))
  const projectSet = buildProjectFilterSet(filters.projects)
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
      const projKey = resolveProjectFilterKey(task.project, projectsByLower).toLowerCase()
      if (!projectSet.has(projKey)) continue
    }
    if (dueSet.size > 0 && !matchesDueFilterStates(task.due, closed, dueSet, today, dateFormat)) {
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
    dateFormat,
  })
}

export function filterProjects(
  projects: Iterable<ProjectRecord>,
  filters: FilterState,
  settings: PluginSettings
): ProjectRecord[] {
  const out: ProjectRecord[] = []
  const projectSet = buildProjectFilterSet(filters.projects)

  for (const project of projects) {
    const statusDef = resolveStatusDefinition('project', project.status, settings)
    if (!filters.showCompleted && isStatusClosed('project', statusDef, settings)) {
      continue
    }
    if (
      projectSet.size > 0 &&
      !projectSet.has(project.ticketId.toLowerCase()) &&
      !projectSet.has(project.lowerName)
    ) {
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
  /** Graph `preferredDateFormat`, needed to read stored numeric dates correctly. */
  dateFormat?: string
}

function compareParsedDatesWithNullsLast(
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

function compareDefaultFallback(
  a: TaskRecord,
  b: TaskRecord,
  settings: PluginSettings,
  today: Date,
  dateFormat: string | undefined
): number {
  const aDone = isStatusClosed('task', resolveStatusDefinition('task', a.status, settings), settings)
  const bDone = isStatusClosed('task', resolveStatusDefinition('task', b.status, settings), settings)
  if (aDone !== bDone) return aDone ? 1 : -1

  const aPrio = PRIORITY_RANK[a.priority ?? 'None']
  const bPrio = PRIORITY_RANK[b.priority ?? 'None']
  if (aPrio !== bPrio) return aPrio - bPrio

  const dueCmp = compareParsedDatesWithNullsLast(a.due, b.due, 1, today, dateFormat)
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
  const { dateFormat } = opts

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
        return compareDefaultFallback(a, b, settings, today, dateFormat)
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
        const cmp = compareParsedDatesWithNullsLast(a.due, b.due, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'scheduled': {
        const cmp = compareParsedDatesWithNullsLast(a.scheduled, b.scheduled, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'created': {
        const cmp = compareTimestampsWithNullsLast(a.createdAt, b.createdAt, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'edited': {
        const cmp = compareTimestampsWithNullsLast(a.editedAt, b.editedAt, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'statusChanged': {
        const cmp = compareTimestampsWithNullsLast(a.statusChangedAt, b.statusChangedAt, dir, today, dateFormat)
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

    for (const groupDef of FIXED_STATUS_GROUPS) {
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

    const orderedStatuses = groupStatusesByStatusGroup(
      'task',
      orderStatusesByGroup(settings.taskStatuses),
      FIXED_STATUS_GROUPS
    ).flatMap((section) => [...section.statuses].reverse())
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

/**
 * Groups the root rows of a filtered task tree. Non-primary roots (shown only to
 * preserve hierarchy) are placed in the group of their first matching descendant,
 * so e.g. a Complete parent of an In Progress subtask shows up under "In Progress"
 * on the Active tab rather than creating a Complete group.
 */
export function groupFilteredTaskTree(
  tree: FilteredTaskTree,
  opts: Omit<GroupTasksOptions, 'tasks'>
): TaskGroup[] {
  const realByLower = new Map(tree.rootTasks.map((t) => [t.lowerName, t] as const))
  let proxied = false
  const groupingRoots = tree.rootTasks.map((t) => {
    if (tree.primaryLowerNames.has(t.lowerName)) return t
    const anchor = tree.anchorByRoot.get(t.lowerName)
    if (!anchor) return t
    proxied = true
    return withAnchorGroupingFields(t, anchor)
  })
  const groups = groupTasks({ ...opts, tasks: groupingRoots })
  if (!proxied) return groups
  return groups.map((g) => ({
    ...g,
    tasks: g.tasks.map((t) => realByLower.get(t.lowerName) ?? t),
  }))
}

/** Number of direct matches represented by a group's root rows (hierarchy-only roots count their matching descendants). */
export function countMatchingGroupTasks(group: TaskGroup, tree: FilteredTaskTree): number {
  let count = 0
  for (const t of group.tasks) count += tree.matchCountByRoot.get(t.lowerName) ?? 0
  return count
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
  manualOrder?: readonly string[],
  dateFormat?: string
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
    manualOrder,
    dateFormat
  )
}

export interface HierarchicalTabFilterOptions {
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
  today?: Date
  manualOrder?: readonly string[]
  dateFormat?: string
  /** Nested subtask display; when false the result is the flat tab match list. */
  showSubtasks: boolean
  /** Show subtasks in the Closed status group (ignored on Closed-group tabs, which always show them). */
  showClosedSubtasks: boolean
}

export interface HierarchicalTabFilterResult {
  /** Tasks to render, in sorted display order. */
  tasks: TaskRecord[]
  /** Tasks that directly match the tab + filters (the rest are shown to preserve hierarchy). */
  primaryLowerNames: Set<string>
}

/**
 * Status-group tab filtering that preserves hierarchy across tabs: a task matching
 * the tab pulls in its ancestors and descendants even when they belong to another
 * status group (e.g. a Complete parent of an In Progress subtask on the Active tab).
 * Explicit filters (search, priority, labels, ...) stay strict: related tasks failing
 * them are not pulled in (failing ancestors render as read-only context rows instead).
 * Closed-group subtasks are hidden unless `showClosedSubtasks` is on or the tab is
 * itself a Closed group, except when needed as an ancestor of a visible match.
 */
export function filterTasksForHierarchicalTab(
  tasks: Iterable<TaskRecord>,
  tabId: StatusGroupTab,
  filters: FilterState,
  settings: PluginSettings,
  opts: HierarchicalTabFilterOptions
): HierarchicalTabFilterResult {
  const all = Array.from(tasks)
  const byLower = new Map(all.map((t) => [t.lowerName, t] as const))
  const passing = filterTasks(
    all,
    { ...filters, showCompleted: true },
    settings,
    opts.projectsByLower,
    opts.today ?? new Date(),
    opts.manualOrder,
    opts.dateFormat
  )
  const passingSet = new Set(passing.map((t) => t.lowerName))

  const tabGroup =
    tabId === ALL_STATUS_GROUP_TAB ? null : settings.taskStatusGroups.find((g) => g.id === tabId)
  const hideClosedSubtasks = !opts.showClosedSubtasks && !tabGroup?.isClosed
  const parentLowerOf = (t: TaskRecord): string | null => {
    const lower = t.parentTask?.toLowerCase() ?? null
    return lower && lower !== t.lowerName && byLower.has(lower) ? lower : null
  }
  const isHiddenClosedSubtask = (t: TaskRecord) =>
    hideClosedSubtasks &&
    parentLowerOf(t) !== null &&
    resolveStatusGroup('task', t.status, settings).isClosed === true

  const primary = passing.filter(
    (t) => matchesStatusGroupTab('task', t.status, tabId, settings) && !isHiddenClosedSubtask(t)
  )
  const primaryLowerNames = new Set(primary.map((t) => t.lowerName))
  if (!opts.showSubtasks) {
    return { tasks: primary, primaryLowerNames }
  }

  const visible = new Set(primaryLowerNames)

  // Ancestors: always kept when they pass explicit filters (closed or not)
  for (const task of primary) {
    const seen = new Set<string>([task.lowerName])
    let cur = parentLowerOf(task)
    while (cur && !seen.has(cur)) {
      seen.add(cur)
      if (passingSet.has(cur)) visible.add(cur)
      const rec = byLower.get(cur)
      cur = rec ? parentLowerOf(rec) : null
    }
  }

  // Descendants: kept when they pass explicit filters; hidden Closed subtasks prune their subtree
  const childrenByParent = new Map<string, TaskRecord[]>()
  for (const t of all) {
    const parent = parentLowerOf(t)
    if (!parent) continue
    const list = childrenByParent.get(parent) ?? []
    list.push(t)
    childrenByParent.set(parent, list)
  }
  const expanded = new Set<string>()
  const stack = primary.map((t) => t.lowerName)
  while (stack.length > 0) {
    const lower = stack.pop()!
    if (expanded.has(lower)) continue
    expanded.add(lower)
    for (const child of childrenByParent.get(lower) ?? []) {
      if (!passingSet.has(child.lowerName) || isHiddenClosedSubtask(child)) continue
      visible.add(child.lowerName)
      stack.push(child.lowerName)
    }
  }

  return { tasks: passing.filter((t) => visible.has(t.lowerName)), primaryLowerNames }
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
  /** Graph `preferredDateFormat`, needed to read stored numeric dates correctly. */
  dateFormat?: string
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
  const { dateFormat } = opts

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
        const cmp = compareParsedDatesWithNullsLast(a.targetDate, b.targetDate, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'startDate': {
        const cmp = compareParsedDatesWithNullsLast(a.startDate, b.startDate, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'created': {
        const cmp = compareTimestampsWithNullsLast(a.createdAt, b.createdAt, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'edited': {
        const cmp = compareTimestampsWithNullsLast(a.editedAt, b.editedAt, dir, today, dateFormat)
        if (cmp !== 0) return cmp
        return a.numericId - b.numericId
      }

      case 'statusChanged': {
        const cmp = compareTimestampsWithNullsLast(a.statusChangedAt, b.statusChangedAt, dir, today, dateFormat)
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
  today: Date = new Date(),
  dateFormat?: string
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
    if (dueSet.size > 0 && !matchesDueFilterStates(project.targetDate, closed, dueSet, today, dateFormat)) {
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
    dateFormat,
  })
}

/**
 * Buckets already filtered & sorted projects into display groups, preserving the
 * incoming order within each bucket. Empty buckets are omitted.
 */
export function groupProjects(
  projects: readonly ProjectRecord[],
  groupBy: ProjectGroupBy,
  settings: PluginSettings
): ProjectGroup[] {
  if (groupBy === 'none') {
    return [{ key: 'all', label: 'All Projects', kind: 'all', projects: [...projects] }]
  }

  if (groupBy === 'statusGroup') {
    const byGroupId = new Map<string, ProjectRecord[]>()
    for (const project of projects) {
      const groupDef = resolveStatusGroup('project', project.status, settings)
      const list = byGroupId.get(groupDef.id) ?? []
      list.push(project)
      byGroupId.set(groupDef.id, list)
    }
    const groups: ProjectGroup[] = []
    for (const groupDef of FIXED_STATUS_GROUPS) {
      const bucket = byGroupId.get(groupDef.id) ?? []
      if (bucket.length === 0) continue
      groups.push({
        key: `statusGroup:${groupDef.id}`,
        label: groupDef.name,
        kind: 'statusGroup',
        statusGroupDef: groupDef,
        projects: bucket,
      })
    }
    return groups
  }

  if (groupBy === 'status') {
    const byStatus = new Map<string, ProjectRecord[]>()
    const unknownBuckets = new Map<string, ProjectRecord[]>()
    const configuredLower = new Set(settings.projectStatuses.map((s) => s.name.toLowerCase()))
    for (const project of projects) {
      const def = resolveStatusDefinition('project', project.status, settings)
      const lower = def.name.toLowerCase()
      const target = configuredLower.has(lower) ? byStatus : unknownBuckets
      const key = configuredLower.has(lower) ? lower : def.name
      const list = target.get(key) ?? []
      list.push(project)
      target.set(key, list)
    }
    const orderedStatuses = groupStatusesByStatusGroup(
      'project',
      orderStatusesByGroup(settings.projectStatuses),
      FIXED_STATUS_GROUPS
    ).flatMap((section) => [...section.statuses].reverse())
    const groups: ProjectGroup[] = []
    for (const statusDef of orderedStatuses) {
      const bucket = byStatus.get(statusDef.name.toLowerCase()) ?? []
      if (bucket.length === 0) continue
      groups.push({
        key: `status:${statusDef.name}`,
        label: statusDef.name,
        kind: 'status',
        statusDef,
        projects: bucket,
      })
    }
    for (const [name, bucket] of unknownBuckets.entries()) {
      groups.push({
        key: `status:${name}`,
        label: name,
        kind: 'status',
        statusDef: resolveStatusDefinition('project', name, settings),
        projects: bucket,
      })
    }
    return groups
  }

  // groupBy === 'priority'
  const byPrio = new Map<Priority | 'None', ProjectRecord[]>()
  for (const project of projects) {
    const key: Priority | 'None' = project.priority ?? 'None'
    const list = byPrio.get(key) ?? []
    list.push(project)
    byPrio.set(key, list)
  }
  const groups: ProjectGroup[] = []
  for (const prio of [...PRIORITY_ORDER, 'None'] as Array<Priority | 'None'>) {
    const bucket = byPrio.get(prio) ?? []
    if (bucket.length === 0) continue
    groups.push({
      key: `priority:${prio}`,
      label: prio === 'None' ? 'No Priority' : prio,
      kind: 'priority',
      priority: prio === 'None' ? null : prio,
      projects: bucket,
    })
  }
  return groups
}
