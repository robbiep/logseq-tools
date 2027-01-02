import {
  entityDateSortKey,
  formatJournalDateLink,
  isDateOverdue,
  isDateToday,
  isDateUpcoming,
  parseTimestamp,
} from './dates'
import {
  compareCustomPropertySortKeys,
  createCustomPropertyFilterPredicate,
  CUSTOM_FILTER_ANY,
  CUSTOM_FILTER_CHECKED,
  CUSTOM_FILTER_DATE_PAST,
  CUSTOM_FILTER_DATE_TODAY,
  CUSTOM_FILTER_DATE_UPCOMING,
  CUSTOM_FILTER_EMPTY,
  CUSTOM_FILTER_UNCHECKED,
  customPropertySortKey,
  findCustomPropertyDef,
  getActiveCustomPropertyFilters,
  isCustomPropertySortBy,
  parseCustomPropertySortBy,
  serializeCustomPropertyValue,
} from './customProperties'
import { compareOrderKeys, generateNKeysBetween } from './fractionalIndex'
import { createSubtaskLinkCheck, type FilteredTaskTree, getSubtreeTicketIds, withAnchorGroupingFields } from './hierarchy'
import {
  ALL_STATUS_GROUP_TAB,
  type DueFilter,
  type EntityType,
  type FilterState,
  type PluginSettings,
  type Priority,
  type ProjectCreationDefaults,
  type ProjectFilterState,
  type ProjectGroup,
  type ProjectGroupBy,
  type ProjectRecord,
  type ProjectSortBy,
  type SortDirection,
  type StatusGroupTab,
  type TaskCreationDefaults,
  type TaskGroup,
  type TaskRecord,
  type TaskSortBy,
} from './types'
import { NATURAL_COLLATOR, parseEntityPageName } from './naming'
import {
  normalizeProjectSortBy,
  normalizeSortDirection,
  normalizeTaskSortBy,
  UNASSIGNED_PROJECT_FILTER,
} from './views'
import {
  FIXED_STATUS_GROUPS,
  getPrimaryStatusForGroup,
  getStatusGroupList,
  isStatusClosed,
  orderStatusesForDisplay,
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

/** Whether `task` belongs to the project `projectTicketId`, also under a stale `project::` name. */
export function isTaskInProject(
  task: TaskRecord,
  projectTicketId: string,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
): boolean {
  return resolveProjectFilterKey(task.project, projectsByLower) === projectTicketId
}

/** How many of `tasks` (subtasks included) belong to the project `projectTicketId`; see `isTaskInProject`. */
export function countProjectTasks(
  tasks: Iterable<TaskRecord>,
  projectTicketId: string,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
): number {
  let count = 0
  for (const task of tasks) if (isTaskInProject(task, projectTicketId, projectsByLower)) count++
  return count
}

/** What the task-linking picker of a Project or Task page lists (T-21262). */
export interface TaskLinkChoices {
  /** Every task that is or can be linked to the page. */
  options: TaskRecord[]
  /** Those linked now: the Project's tasks, or the Task's direct subtasks. */
  linked: TaskRecord[]
}

/**
 * The tasks the page of `target` can link, open ones first, then newest ticket first.
 *
 * - Project: every task; linked by ticket ID, so a stale `project::` name still counts.
 * - Task: every task but itself and its ancestors; linked are its direct subtasks
 *   (`createSubtaskLinkCheck`).
 */
export function getTaskLinkChoices(
  tasks: readonly TaskRecord[],
  target: ProjectRecord | TaskRecord,
  settings: PluginSettings,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
): TaskLinkChoices {
  if (target.entityType === 'project') {
    const options = orderLinkCandidates(tasks, settings)
    return { options, linked: options.filter((t) => isTaskInProject(t, target.ticketId, projectsByLower)) }
  }
  const blockOf = createSubtaskLinkCheck(target, tasks)
  const options = orderLinkCandidates(
    tasks.filter((t) => {
      const block = blockOf(t)
      return block === null || block === 'subtask'
    }),
    settings
  )
  return { options, linked: options.filter((t) => blockOf(t) === 'subtask') }
}

/**
 * The tasks that can become the parent of every task in `edited` (T-21226), open ones first, then
 * newest ticket first: all but the edited tasks and their descendants.
 */
export function getParentTaskCandidates(
  tasks: readonly TaskRecord[],
  edited: readonly TaskRecord[],
  settings: PluginSettings
): TaskRecord[] {
  const excluded = getSubtreeTicketIds(edited, tasks)
  return orderLinkCandidates(tasks.filter((t) => !excluded.has(t.ticketId)), settings)
}

/** Open tasks first, then newest ticket first. */
function orderLinkCandidates(tasks: readonly TaskRecord[], settings: PluginSettings): TaskRecord[] {
  const open: TaskRecord[] = []
  const closed: TaskRecord[] = []
  for (const task of tasks) {
    const def = resolveStatusDefinition('task', task.status, settings)
    ;(isStatusClosed('task', def, settings) ? closed : open).push(task)
  }
  const newestFirst = (a: TaskRecord, b: TaskRecord) => b.numericId - a.numericId
  return [...open.sort(newestFirst), ...closed.sort(newestFirst)]
}

/** The lowercased ways to write `task`'s ticket ID: plain, as in page names, as in picker rows. */
function ticketIdForms(task: TaskRecord): string[] {
  const ticketId = task.ticketId.toLowerCase()
  return [ticketId, `(${ticketId})`, `[${ticketId}]`]
}

/**
 * `tasks` whose ticket ID or title contains `query` (case-insensitive), in the given order
 * except that an exact ticket ID match leads (`T-1` before `T-19`). The ticket ID may be in
 * brackets and followed by the title: `(T-1)`, `(T-1) Fix`, `[T-1] Fix`.
 */
export function matchLinkableTasks(tasks: readonly TaskRecord[], query: string): TaskRecord[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...tasks]
  const exact: TaskRecord[] = []
  const partial: TaskRecord[] = []
  for (const task of tasks) {
    const forms = ticketIdForms(task)
    const title = task.title.toLowerCase()
    if (forms.includes(q)) exact.push(task)
    else if (forms.some((form) => `${form} ${title}`.includes(q))) partial.push(task)
  }
  return [...exact, ...partial]
}

/** Whether `query` is exactly `task`'s ticket ID (also as `(T-1)` / `[T-1]`), title, or both. */
export function isExactTaskQuery(task: TaskRecord, query: string): boolean {
  const q = query.trim().toLowerCase()
  const title = task.title.toLowerCase()
  return q !== '' && (q === title || ticketIdForms(task).some((form) => q === form || q === `${form} ${title}`))
}

/** Lowercased set of `filter.projects` keys (project ticket IDs and `'__unassigned__'`). */
function buildProjectFilterSet(projects: readonly string[]): Set<string> {
  return new Set(projects.map((p) => p.trim().toLowerCase()).filter(Boolean))
}

/**
 * Shared task filter predicate behind `filterTasks` and `countTasksForStatusGroupTab`,
 * so filtering and counting can never drift. Builds the lookup sets once.
 */
function createTaskFilterPredicate(
  filters: FilterState,
  settings: PluginSettings,
  projectsByLower: ReadonlyMap<string, ProjectRecord> | undefined,
  today: Date,
  dateFormat: string | undefined
): (task: TaskRecord) => boolean {
  const statusSet = new Set(filters.statuses.map((s) => s.toLowerCase()))
  const statusGroupSet = new Set(filters.statusGroups.map((g) => g.toLowerCase()))
  const prioritySet = new Set(filters.priorities)
  const labelSet = new Set(filters.labels.map((l) => l.toLowerCase()))
  const projectSet = buildProjectFilterSet(filters.projects)
  const dueSet = new Set(filters.dueStates)
  const matchesCustom = createCustomPropertyFilterPredicate(
    filters.customFilters,
    settings.customProperties,
    'task',
    today,
    dateFormat
  )

  return (task) => {
    const statusDef = resolveStatusDefinition('task', task.status, settings)
    const closed = isStatusClosed('task', statusDef, settings)

    if (!filters.showCompleted && closed) {
      return false
    }
    if (statusSet.size > 0 && !statusSet.has(statusDef.name.toLowerCase())) {
      return false
    }
    if (statusGroupSet.size > 0 && !statusGroupSet.has(statusDef.group.toLowerCase())) {
      return false
    }
    if (prioritySet.size > 0) {
      const pKey = task.priority ?? 'None'
      if (!prioritySet.has(pKey)) return false
    }
    if (labelSet.size > 0) {
      const hasLabel = task.labels.some((l) => labelSet.has(l.toLowerCase()))
      if (!hasLabel) return false
    }
    if (projectSet.size > 0) {
      const projKey = resolveProjectFilterKey(task.project, projectsByLower).toLowerCase()
      if (!projectSet.has(projKey)) return false
    }
    if (dueSet.size > 0 && !matchesDueFilterStates(task.due, closed, dueSet, today, dateFormat)) {
      return false
    }
    if (matchesCustom && !matchesCustom(task)) {
      return false
    }
    if (filters.search && !matchesTaskSearch(task, filters.search, projectsByLower)) {
      return false
    }
    return true
  }
}

export function filterTasks(
  tasks: Iterable<TaskRecord>,
  filters: FilterState,
  settings: PluginSettings,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>,
  today: Date = new Date(),
  dateFormat?: string
): TaskRecord[] {
  const out: TaskRecord[] = []
  const matches = createTaskFilterPredicate(filters, settings, projectsByLower, today, dateFormat)
  for (const task of tasks) {
    if (matches(task)) out.push(task)
  }

  return sortTasks(out, settings, {
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
    today,
    dateFormat,
  })
}

export interface DeriveTaskDefaultsOptions {
  /** Active Hub status-group tab (e.g. `'in-progress'`, `'all'`). */
  preset?: StatusGroupTab
  /** Hydrated projects used to resolve `filter.projects` ticket IDs to page names. */
  projects?: Iterable<ProjectRecord>
  today?: Date
  dateFormat?: string
}

function shiftLocalDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days)
}

/** The status of a new entity: explicit status filter > status group filter > status-group tab. */
function deriveStatusDefault(
  entityType: EntityType,
  filters: Pick<FilterState, 'statuses' | 'statusGroups'>,
  settings: PluginSettings,
  preset: StatusGroupTab | undefined
): string | undefined {
  const activePresetGroup = preset && preset !== ALL_STATUS_GROUP_TAB ? preset : null
  const allowedGroups = new Set<string>(filters.statusGroups.map((g) => g.toLowerCase()))

  if (filters.statuses.length > 0) {
    const resolved = filters.statuses.map((s) => resolveStatusDefinition(entityType, s, settings))
    const matchingBoth = resolved.find(
      (def) =>
        (allowedGroups.size === 0 || allowedGroups.has(def.group.toLowerCase())) &&
        (!activePresetGroup || def.group.toLowerCase() === activePresetGroup.toLowerCase())
    )
    const matchingGroup =
      matchingBoth ??
      resolved.find((def) => allowedGroups.size === 0 || allowedGroups.has(def.group.toLowerCase()))
    return (matchingGroup ?? resolved[0]).name
  }
  if (filters.statusGroups.length > 0) {
    const targetGroup =
      activePresetGroup && allowedGroups.has(activePresetGroup.toLowerCase())
        ? activePresetGroup
        : filters.statusGroups[0]
    return getPrimaryStatusForGroup(entityType, targetGroup, settings)
  }
  return activePresetGroup ? getPrimaryStatusForGroup(entityType, activePresetGroup, settings) : undefined
}

/** Raw Block 1 values by key that match the custom property filters: the first concrete token of each. */
function deriveCustomPropertyDefaults(
  entityType: EntityType,
  filters: Pick<FilterState, 'customFilters'>,
  settings: PluginSettings,
  today: Date,
  dateFormat: string | undefined
): Record<string, string> | undefined {
  const activeCustom = getActiveCustomPropertyFilters(
    filters.customFilters,
    settings.customProperties,
    entityType
  )
  const extraProperties: Record<string, string> = {}
  for (const { def, tokens } of activeCustom) {
    const firstToken = tokens[0]
    if (!firstToken || firstToken === CUSTOM_FILTER_EMPTY) continue
    // '__any__' cannot invent a value; fall back to the first concrete token if one follows.
    const token =
      firstToken === CUSTOM_FILTER_ANY
        ? tokens.find((t) => t && t !== CUSTOM_FILTER_ANY && t !== CUSTOM_FILTER_EMPTY)
        : firstToken
    if (!token) continue

    let serialized: string | null = null
    if (def.type === 'checkbox') {
      // Unchecked is the default (never written as `false`).
      if (token === CUSTOM_FILTER_CHECKED) serialized = 'true'
      else if (token === CUSTOM_FILTER_UNCHECKED) serialized = null
    } else if (def.type === 'date') {
      if (token === CUSTOM_FILTER_DATE_TODAY) {
        serialized = formatJournalDateLink(today, dateFormat)
      } else if (token === CUSTOM_FILTER_DATE_UPCOMING) {
        serialized = formatJournalDateLink(shiftLocalDays(today, 1), dateFormat)
      } else if (token === CUSTOM_FILTER_DATE_PAST) {
        serialized = formatJournalDateLink(shiftLocalDays(today, -1), dateFormat)
      }
    } else if (def.type === 'multi-select' || def.type === 'page-link') {
      // A list, so a page name containing commas or `[[links]]` is not split.
      serialized = serializeCustomPropertyValue(def, [token], { today, dateFormat })
    } else {
      serialized = serializeCustomPropertyValue(def, token, { today, dateFormat })
    }

    if (serialized !== null) {
      extraProperties[def.key] = serialized
    }
  }
  return Object.keys(extraProperties).length > 0 ? extraProperties : undefined
}

/** `deriveTaskDefaultsFromFilter` for a project. The Target Date filter sets nothing. */
export function deriveProjectDefaultsFromFilter(
  filters: ProjectFilterState,
  settings: PluginSettings,
  opts: Pick<DeriveTaskDefaultsOptions, 'preset' | 'today' | 'dateFormat'> = {}
): ProjectCreationDefaults {
  const defaults: ProjectCreationDefaults = {}
  const status = deriveStatusDefault('project', filters, settings, opts.preset)
  if (status) defaults.status = status
  const [priority] = filters.priorities
  if (priority) defaults.priority = priority === 'None' ? null : priority
  const label = filters.labels.map((l) => l.trim()).find(Boolean)
  if (label) defaults.labels = [label]
  const extraProperties = deriveCustomPropertyDefaults(
    'project',
    filters,
    settings,
    opts.today ?? new Date(),
    opts.dateFormat
  )
  if (extraProperties) defaults.extraProperties = extraProperties
  return defaults
}

/** `defaults` with the status or priority of `group`, if it is a group of one of those. */
export function withGroupDefaults<D extends TaskCreationDefaults | ProjectCreationDefaults>(
  entityType: EntityType,
  group: Pick<TaskGroup | ProjectGroup, 'kind' | 'statusDef' | 'statusGroupDef' | 'priority'>,
  defaults: D,
  settings: PluginSettings
): D {
  if (group.kind === 'status' && group.statusDef) return { ...defaults, status: group.statusDef.name }
  if (group.kind === 'priority') return { ...defaults, priority: group.priority ?? null }
  if (group.kind === 'statusGroup' && group.statusGroupDef) {
    const { id } = group.statusGroupDef
    const isInGroup =
      defaults.status && resolveStatusDefinition(entityType, defaults.status, settings).group === id
    return isInGroup ? defaults : { ...defaults, status: getPrimaryStatusForGroup(entityType, id, settings) }
  }
  return defaults
}

/**
 * Derives task creation defaults from an active `FilterState` (and optional status-group tab)
 * using the Notion "forcing function" rule: every active filter contributes its first matching
 * concrete value so a newly created task satisfies the view's filters and stays visible.
 */
export function deriveTaskDefaultsFromFilter(
  filters: FilterState,
  settings: PluginSettings,
  opts: DeriveTaskDefaultsOptions = {}
): TaskCreationDefaults {
  const today = opts.today ?? new Date()
  const dateFormat = opts.dateFormat
  const defaults: TaskCreationDefaults = {}

  // 1. Status.
  const status = deriveStatusDefault('task', filters, settings, opts.preset)
  if (status) defaults.status = status

  // 2. Project (ticket IDs or '__unassigned__'; first resolvable entry wins).
  if (filters.projects.length > 0) {
    const byTicket = new Map<string, ProjectRecord>()
    if (opts.projects) {
      for (const p of opts.projects) byTicket.set(p.ticketId.toLowerCase(), p)
    }
    for (const rawEntry of filters.projects) {
      const entry = rawEntry.trim()
      if (!entry) continue
      if (entry.toLowerCase() === UNASSIGNED_PROJECT_FILTER) {
        defaults.project = null
        break
      }
      const proj = byTicket.get(entry.toLowerCase())
      if (proj) {
        defaults.project = proj.originalName
        break
      }
    }
  }

  // 3. Priority (first entry; 'None' maps to null).
  if (filters.priorities.length > 0) {
    const firstPriority = filters.priorities[0]
    defaults.priority = firstPriority === 'None' ? null : firstPriority
  }

  // 4. Labels (OR filter: apply the first non-empty label so the task matches without over-tagging).
  const firstLabel = filters.labels.map((l) => l.trim()).find(Boolean)
  if (firstLabel) {
    defaults.labels = [firstLabel]
  }

  // 5. Due state (first entry maps to a matching date, or null for 'none').
  if (filters.dueStates.length > 0) {
    const firstDue = filters.dueStates[0]
    if (firstDue === 'none') {
      defaults.due = null
    } else if (firstDue === 'today') {
      defaults.due = formatJournalDateLink(today, dateFormat)
    } else if (firstDue === 'upcoming') {
      defaults.due = formatJournalDateLink(shiftLocalDays(today, 1), dateFormat)
    } else if (firstDue === 'overdue') {
      defaults.due = formatJournalDateLink(shiftLocalDays(today, -1), dateFormat)
    }
  }

  // 6. Custom property filters.
  const extraProperties = deriveCustomPropertyDefaults('task', filters, settings, today, dateFormat)
  if (extraProperties) defaults.extraProperties = extraProperties

  return defaults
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
    if (projectSet.size > 0 && !projectSet.has(project.ticketId.toLowerCase())) {
      continue
    }
    out.push(project)
  }

  return out.sort((a, b) => a.numericId - b.numericId)
}

export interface SortTasksOptions {
  sortBy?: TaskSortBy
  sortDir?: SortDirection
  today?: Date
  /** Graph `preferredDateFormat`, needed to read stored numeric dates correctly. */
  dateFormat?: string
}

/** Epoch ms of a stored `created`/`edited`/`status-changed` timestamp (`null` when empty or unparseable). */
function timestampMs(
  raw: string | null | undefined,
  today: Date,
  dateFormat: string | undefined
): number | null {
  const d = parseTimestamp(raw, today, dateFormat)
  return d ? d.getTime() : null
}

/** Nulls always sort last regardless of `dir` (same contract as `compareTimestampsWithNullsLast`). */
function compareMsWithNullsLast(a: number | null, b: number | null, dir: number): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  return dir * (a - b)
}

/**
 * Schwartzian transform: compute each item's sort key once (date/timestamp parsing,
 * status resolution) instead of on both sides of every `O(N log N)` comparison.
 * `Array.prototype.sort` is stable, so ordering is identical to comparing raw items.
 */
function sortByPrecomputedKey<T, K>(
  items: readonly T[],
  keyOf: (item: T) => K,
  compare: (a: T, aKey: K, b: T, bKey: K) => number
): T[] {
  const decorated = items.map((item) => ({ item, key: keyOf(item) }))
  decorated.sort((x, y) => compare(x.item, x.key, y.item, y.key))
  return decorated.map((d) => d.item)
}

/** Sort by a precomputed nullable epoch-ms key (nulls last), ties broken by `numericId`. */
function sortByMsKey<T extends { numericId: number }>(
  items: readonly T[],
  keyOf: (item: T) => number | null,
  dir: number
): T[] {
  return sortByPrecomputedKey(items, keyOf, (a, aMs, b, bMs) => {
    const cmp = compareMsWithNullsLast(aMs, bMs, dir)
    if (cmp !== 0) return cmp
    return a.numericId - b.numericId
  })
}

/**
 * Sort by status display order (`orderStatusesForDisplay`; `desc` is its exact mirror):
 * configured statuses first in `dir` order, unknown statuses after them by name, ties by `numericId`.
 */
function sortByStatusKey<T extends { status: string | null; numericId: number }>(
  items: readonly T[],
  entityType: EntityType,
  settings: PluginSettings,
  dir: number
): T[] {
  const statusOrderMap = new Map<string, number>()
  orderStatusesForDisplay(
    entityType,
    entityType === 'task' ? settings.taskStatuses : settings.projectStatuses
  ).forEach((s, idx) => {
    statusOrderMap.set(s.name.toLowerCase(), idx)
  })
  return sortByPrecomputedKey(
    items,
    (item) => {
      const name = resolveStatusDefinition(entityType, item.status, settings).name
      return { idx: statusOrderMap.get(name.toLowerCase()), name }
    },
    (a, ak, b, bk) => {
      if (ak.idx !== undefined && bk.idx !== undefined) {
        if (ak.idx !== bk.idx) return dir * (ak.idx - bk.idx)
      } else if (ak.idx !== undefined) {
        return -1
      } else if (bk.idx !== undefined) {
        return 1
      } else {
        const nameCmp = dir * ak.name.localeCompare(bk.name, undefined, { sensitivity: 'base' })
        if (nameCmp !== 0) return nameCmp
      }
      return a.numericId - b.numericId
    }
  )
}

/** Priorities first (Urgent → Low, flipped by `dir`), no priority last, ties by `numericId`. */
function compareByPriority(
  a: { priority: Priority | null; numericId: number },
  b: { priority: Priority | null; numericId: number },
  dir: number
): number {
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

/**
 * Sort by a custom property (`prop:<key>`, F1.2): values by type (`customPropertySortKey`),
 * empty values last in both directions, ties by `numericId`.
 */
function sortByCustomPropertyKey<T extends { numericId: number; customProperties: Record<string, string> }>(
  items: readonly T[],
  def: Parameters<typeof customPropertySortKey>[0],
  dir: number,
  today: Date,
  dateFormat: string | undefined
): T[] {
  return sortByPrecomputedKey(
    items,
    (item) => customPropertySortKey(def, item.customProperties[def.key], today, dateFormat),
    (a, ak, b, bk) => compareCustomPropertySortKeys(ak, bk, dir) || a.numericId - b.numericId
  )
}

function compareByTitle(
  a: { title: string; numericId: number },
  b: { title: string; numericId: number },
  dir: number
): number {
  const cmp = dir * NATURAL_COLLATOR.compare(a.title, b.title)
  if (cmp !== 0) return cmp
  return a.numericId - b.numericId
}

/**
 * Purely manual order (Tasks `custom`, Projects `custom`): the global rank from each entity's
 * Block 1 `latm` comment (code-point order, flipped by `dir`; unranked after ranked in both
 * directions). Unranked items and equal ranks fall back to ticket number (creation order)
 * only, never status / priority / dates, so manual mode never looks sorted by a field the
 * user didn't pick.
 */
function sortByManualOrder<T extends { order: string | null; numericId: number }>(
  items: T[],
  dir: number
): T[] {
  return sortByPrecomputedKey(
    items,
    (t) => t.order,
    (a, ak, b, bk) => {
      if (ak !== null && bk !== null) {
        if (ak !== bk) return dir * compareOrderKeys(ak, bk)
      } else if (ak !== null) {
        return -1
      } else if (bk !== null) {
        return 1
      }
      return a.numericId - b.numericId
    }
  )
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

  if (isCustomPropertySortBy(sortBy)) {
    const propKey = parseCustomPropertySortBy(sortBy) ?? ''
    // A key without a (task) definition, e.g. deleted in Settings, falls back to manual order.
    const def = findCustomPropertyDef(settings.customProperties, propKey, 'task')
    return def
      ? sortByCustomPropertyKey(tasks, def, dir, today, dateFormat)
      : sortTasks(tasks, settings, { ...opts, sortBy: 'custom', sortDir: 'asc' })
  }

  switch (sortBy) {
    case 'custom':
      return sortByManualOrder(tasks, dir)

    case 'id':
      return [...tasks].sort((a, b) => dir * (a.numericId - b.numericId))

    case 'status':
      return sortByStatusKey(tasks, 'task', settings, dir)

    case 'priority':
      return [...tasks].sort((a, b) => compareByPriority(a, b, dir))

    case 'due':
      return sortByMsKey(tasks, (t) => entityDateSortKey(t.due, today, dateFormat), dir)

    case 'scheduled':
      return sortByMsKey(tasks, (t) => entityDateSortKey(t.scheduled, today, dateFormat), dir)

    case 'created':
      return sortByMsKey(tasks, (t) => timestampMs(t.createdAt, today, dateFormat), dir)

    case 'edited':
      return sortByMsKey(tasks, (t) => timestampMs(t.editedAt, today, dateFormat), dir)

    case 'statusChanged':
      return sortByMsKey(tasks, (t) => timestampMs(t.statusChangedAt, today, dateFormat), dir)

    case 'name':
      return [...tasks].sort((a, b) => compareByTitle(a, b, dir))
  }
}

/**
 * A task's (or project's, F1.4) identity and current global rank, as `planCustomOrderMove`
 * sees it. One plan only ever mixes entities of one type: ranks are per entity type.
 */
export interface OrderedTaskRef {
  ticketId: string
  order: string | null
}

export interface CustomOrderMoveOptions {
  /**
   * The drop target's visible siblings (same parent, same group) in display order; may
   * include the moved tasks (they are skipped).
   */
  siblings: readonly OrderedTaskRef[]
  /** Moved tasks, in the display order they should land in. */
  moved: readonly OrderedTaskRef[]
  /** Sibling to drop next to; `null` (or not found) drops at the end of `siblings`. */
  targetTicketId: string | null
  position: 'before' | 'after'
  sortDir: SortDirection
  /**
   * Every task in the graph (visible or not), or every project when planning a project drop.
   * Used to keep new keys clear of hidden items' keys and to place newly seeded items after
   * every ranked one. `O(N)` scan.
   */
  allTasks: Iterable<OrderedTaskRef>
}

/**
 * Plans a custom-order drop as the minimal set of rank writes (lazy rank assignment):
 * - Ranked neighbors: one key between them for the moved task(s); nothing else changes.
 * - Dropped among unranked tasks: unranked tasks sort after every ranked one by the
 *   deterministic fallback, so the unranked siblings visually *before* the drop point are
 *   seeded (in display order, after every ranked key in the graph) together with the moved
 *   tasks; unranked tasks after the drop point stay unranked. This is the smallest set
 *   that keeps every other visible row where it was; a drop near the top of an unranked
 *   list writes only the moved task.
 * - Colliding neighbors (equal keys, e.g. the same slot ranked on two machines): the run of
 *   following siblings that do not sort strictly after the previous key is re-keyed too.
 * - Hidden tasks (filtered out of this view) never get new keys, and new keys are placed
 *   before the nearest hidden key, so no new key ever equals an existing one.
 * `sortDir === 'desc'` displays keys descending, so its bounds and key order are mirrored.
 * Returns only tasks whose key changes, in display order; nothing for a drop that keeps the
 * displayed order (back onto its own slot, or onto a moved item itself).
 */
export function planCustomOrderMove(opts: CustomOrderMoveOptions): OrderedTaskRef[] {
  const dir = opts.sortDir === 'desc' ? -1 : 1
  // Display-order comparison of two keys: > 0 when `a` is shown after `b`.
  const cmpVis = (a: string, b: string) => dir * compareOrderKeys(a, b)
  const movedIds = new Set(opts.moved.map((t) => t.ticketId.toUpperCase()))
  if (movedIds.size === 0) return []
  const rest = opts.siblings.filter((t) => !movedIds.has(t.ticketId.toUpperCase()))

  let idx = rest.length
  if (opts.targetTicketId) {
    const targetUpper = opts.targetTicketId.toUpperCase()
    // Dropped onto one of the moved items itself: nothing moves.
    if (movedIds.has(targetUpper)) return []
    const found = rest.findIndex((t) => t.ticketId.toUpperCase() === targetUpper)
    if (found !== -1) idx = opts.position === 'before' ? found : found + 1
  }

  if (isSameDisplayOrder(opts.siblings, rest, opts.moved, idx)) return []

  const prev = idx > 0 ? rest[idx - 1] : null
  const next = idx < rest.length ? rest[idx] : null
  const allTasks = Array.from(opts.allTasks)
  let seq: OrderedTaskRef[]
  // Display-order bounds (`null` = open-ended): keys must sort after `before` and before `after`.
  let before: string | null
  let after: string | null

  if (prev && prev.order === null) {
    const seeds = rest.slice(0, idx).filter((t) => t.order === null)
    seq = [...seeds, ...opts.moved]
    const seqIds = new Set(seq.map((t) => t.ticketId.toUpperCase()))
    // After the last-displayed ranked key in the whole graph.
    before = null
    for (const t of allTasks) {
      if (t.order === null || seqIds.has(t.ticketId.toUpperCase())) continue
      if (before === null || cmpVis(t.order, before) > 0) before = t.order
    }
    after = null
  } else {
    seq = [...opts.moved]
    before = prev?.order ?? null
    after = next?.order ?? null
    if (before !== null && after !== null && cmpVis(after, before) <= 0) {
      let j = idx
      while (j < rest.length && rest[j].order !== null && cmpVis(rest[j].order!, before) <= 0) {
        seq.push(rest[j])
        j++
      }
      after = j < rest.length ? rest[j].order : null
    }
  }

  // Tighten `after` to the nearest existing key (visible or hidden) past `before`.
  const seqIds = new Set(seq.map((t) => t.ticketId.toUpperCase()))
  for (const t of allTasks) {
    if (t.order === null || seqIds.has(t.ticketId.toUpperCase())) continue
    if (before !== null && cmpVis(t.order, before) <= 0) continue
    if (after === null || cmpVis(t.order, after) < 0) after = t.order
  }

  const keys =
    dir === 1
      ? generateNKeysBetween(before, after, seq.length)
      : generateNKeysBetween(after, before, seq.length).reverse()
  const out: OrderedTaskRef[] = []
  seq.forEach((t, i) => {
    if (t.order !== keys[i]) out.push({ ticketId: t.ticketId, order: keys[i] })
  })
  return out
}

/** Whether `rest` with `moved` inserted at `idx` is exactly `siblings` (no allocation). */
function isSameDisplayOrder(
  siblings: readonly OrderedTaskRef[],
  rest: readonly OrderedTaskRef[],
  moved: readonly OrderedTaskRef[],
  idx: number
): boolean {
  if (rest.length + moved.length !== siblings.length) return false
  for (let k = 0; k < siblings.length; k++) {
    const sim = k < idx ? rest[k] : k < idx + moved.length ? moved[k - idx] : rest[k - moved.length]
    if (sim.ticketId.toUpperCase() !== siblings[k].ticketId.toUpperCase()) return false
  }
  return true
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

    const orderedStatuses = orderStatusesForDisplay(
      'task',
      settings.taskStatuses,
      FIXED_STATUS_GROUPS
    )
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
    dateFormat
  )
}

/**
 * `filterTasksByStatusGroupTab(...).length` without allocating the result or sorting
 * it (saved view badge counts). Shares `createTaskFilterPredicate` with `filterTasks`.
 */
export function countTasksForStatusGroupTab(
  tasks: Iterable<TaskRecord>,
  tabId: StatusGroupTab,
  filters: FilterState,
  settings: PluginSettings,
  projectsByLower?: ReadonlyMap<string, ProjectRecord>,
  today: Date = new Date(),
  dateFormat?: string
): number {
  const matches = createTaskFilterPredicate(
    { ...filters, showCompleted: true },
    settings,
    projectsByLower,
    today,
    dateFormat
  )
  let count = 0
  for (const task of tasks) {
    if (matchesStatusGroupTab('task', task.status, tabId, settings) && matches(task)) count++
  }
  return count
}

export interface HierarchicalTabFilterOptions {
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
  today?: Date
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
 * `All` or itself a Closed group, except when needed as an ancestor of a visible match.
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
    opts.dateFormat
  )
  const passingSet = new Set(passing.map((t) => t.lowerName))

  const tabGroup =
    tabId === ALL_STATUS_GROUP_TAB ? null : settings.taskStatusGroups.find((g) => g.id === tabId)
  // `All` shows every task regardless of status or nesting; Closed-group tabs always
  // show their closed subtasks. Only the other tabs honor `showClosedSubtasks`.
  const hideClosedSubtasks =
    tabId !== ALL_STATUS_GROUP_TAB && !opts.showClosedSubtasks && !tabGroup?.isClosed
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

export interface EntityListFilterOptions {
  projectsByLower?: ReadonlyMap<string, ProjectRecord>
  today?: Date
  dateFormat?: string
  showSubtasks: boolean
  showClosedSubtasks: boolean
  /** The list is one task's subtasks, so every task in it is a subtask. */
  isSubtaskList: boolean
}

/**
 * Filters the Tasks / Subtasks list of a Project / Task page (T-21283). `filters.statusGroups` takes
 * the place of the Tasks Hub's status-group tabs (`filterTasksForHierarchicalTab`), but as an
 * explicit filter: ancestors failing it are left out here and drawn as read-only context rows.
 *
 * A status filter takes precedence over the status groups: every page starts with Backlog + Active, so
 * picking only `Complete` would otherwise show nothing.
 *
 * `showClosedSubtasks` adds the Closed subtasks a status-group filter without Closed leaves out:
 * on a Task page as normal matches, on a Project page nested under a task that matches. They must
 * pass every other filter. Without such a filter Closed tasks show anyway and it changes nothing.
 */
export function filterTasksForEntityList(
  tasks: Iterable<TaskRecord>,
  filters: FilterState,
  settings: PluginSettings,
  opts: EntityListFilterOptions
): HierarchicalTabFilterResult {
  const passing = filterTasks(
    tasks,
    { ...filters, statusGroups: [], showCompleted: true },
    settings,
    opts.projectsByLower,
    opts.today,
    opts.dateFormat
  )
  const wantedGroups = new Set(filters.statuses.length > 0 ? [] : filters.statusGroups.map((g) => g.toLowerCase()))
  const groupOf = (t: TaskRecord) => resolveStatusGroup('task', t.status, settings)
  const isMatch = (t: TaskRecord) => {
    const group = groupOf(t)
    return (
      wantedGroups.size === 0 ||
      wantedGroups.has(group.id.toLowerCase()) ||
      (opts.isSubtaskList && opts.showClosedSubtasks && group.isClosed === true)
    )
  }
  const primary = passing.filter(isMatch)
  const primaryLowerNames = new Set(primary.map((t) => t.lowerName))
  if (primary.length === passing.length || !opts.showSubtasks || !opts.showClosedSubtasks) {
    return { tasks: primary, primaryLowerNames }
  }

  const closedChildren = new Map<string, TaskRecord[]>()
  for (const t of passing) {
    const parent = t.parentTask?.toLowerCase()
    if (!parent || primaryLowerNames.has(t.lowerName) || !groupOf(t).isClosed) continue
    const list = closedChildren.get(parent) ?? []
    list.push(t)
    closedChildren.set(parent, list)
  }
  const visible = new Set(primaryLowerNames)
  const stack = [...primaryLowerNames]
  while (stack.length > 0) {
    for (const child of closedChildren.get(stack.pop()!) ?? []) {
      if (visible.has(child.lowerName)) continue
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

  if (isCustomPropertySortBy(sortBy)) {
    const propKey = parseCustomPropertySortBy(sortBy) ?? ''
    // A key without a (project) definition falls back to the default order.
    const def = findCustomPropertyDef(settings.customProperties, propKey, 'project')
    return def
      ? sortByCustomPropertyKey(projects, def, dir, today, dateFormat)
      : sortProjects(projects, settings, { ...opts, sortBy: 'default', sortDir: 'asc' })
  }

  switch (sortBy) {
    case 'default':
      // Manual order (F1.4); plain ticket order until a project is ranked.
      return sortByManualOrder(projects, dir)

    case 'id':
      return [...projects].sort((a, b) => dir * (a.numericId - b.numericId))

    case 'status':
      return sortByStatusKey(projects, 'project', settings, dir)

    case 'priority':
      return [...projects].sort((a, b) => compareByPriority(a, b, dir))

    case 'targetDate':
      return sortByMsKey(projects, (p) => entityDateSortKey(p.targetDate, today, dateFormat), dir)

    case 'startDate':
      return sortByMsKey(projects, (p) => entityDateSortKey(p.startDate, today, dateFormat), dir)

    case 'created':
      return sortByMsKey(projects, (p) => timestampMs(p.createdAt, today, dateFormat), dir)

    case 'edited':
      return sortByMsKey(projects, (p) => timestampMs(p.editedAt, today, dateFormat), dir)

    case 'statusChanged':
      return sortByMsKey(projects, (p) => timestampMs(p.statusChangedAt, today, dateFormat), dir)

    case 'name':
      return [...projects].sort((a, b) => compareByTitle(a, b, dir))
  }
}

/**
 * Shared project tab + filter predicate behind `filterAndSortProjectsByStatusGroupTab`
 * and `countProjectsForStatusGroupTab`, so filtering and counting can never drift.
 */
function createProjectTabFilterPredicate(
  tabId: StatusGroupTab,
  filters: ProjectFilterState,
  settings: PluginSettings,
  today: Date,
  dateFormat: string | undefined
): (project: ProjectRecord) => boolean {
  const statusSet = new Set(filters.statuses.map((s) => s.toLowerCase()))
  const statusGroupSet = new Set(filters.statusGroups.map((g) => g.toLowerCase()))
  const prioritySet = new Set(filters.priorities)
  const labelSet = new Set(filters.labels.map((l) => l.toLowerCase()))
  const dueSet = new Set(filters.targetDueStates)
  const q = filters.search.trim()
  const matchesCustom = createCustomPropertyFilterPredicate(
    filters.customFilters,
    settings.customProperties,
    'project',
    today,
    dateFormat
  )

  return (project) => {
    if (!matchesStatusGroupTab('project', project.status, tabId, settings)) {
      return false
    }
    const statusDef = resolveStatusDefinition('project', project.status, settings)
    const closed = isStatusClosed('project', statusDef, settings)

    if (statusSet.size > 0 && !statusSet.has(statusDef.name.toLowerCase())) {
      return false
    }
    if (statusGroupSet.size > 0 && !statusGroupSet.has(statusDef.group.toLowerCase())) {
      return false
    }
    if (prioritySet.size > 0) {
      const pKey = project.priority ?? 'None'
      if (!prioritySet.has(pKey)) return false
    }
    if (labelSet.size > 0) {
      const hasLabel = project.labels.some((l) => labelSet.has(l.toLowerCase()))
      if (!hasLabel) return false
    }
    if (dueSet.size > 0 && !matchesDueFilterStates(project.targetDate, closed, dueSet, today, dateFormat)) {
      return false
    }
    if (matchesCustom && !matchesCustom(project)) {
      return false
    }
    if (q && !matchesProjectSearch(project, q)) {
      return false
    }
    return true
  }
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
  const matches = createProjectTabFilterPredicate(tabId, filters, settings, today, dateFormat)
  for (const project of projects) {
    if (matches(project)) out.push(project)
  }

  return sortProjects(out, settings, {
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
    today,
    dateFormat,
  })
}

/**
 * `filterAndSortProjectsByStatusGroupTab(...).length` without allocating the result
 * or sorting it (Projects saved view badge counts).
 */
export function countProjectsForStatusGroupTab(
  projects: Iterable<ProjectRecord>,
  tabId: StatusGroupTab,
  filters: ProjectFilterState,
  settings: PluginSettings,
  today: Date = new Date(),
  dateFormat?: string
): number {
  const matches = createProjectTabFilterPredicate(tabId, filters, settings, today, dateFormat)
  let count = 0
  for (const project of projects) {
    if (matches(project)) count++
  }
  return count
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
    const orderedStatuses = orderStatusesForDisplay(
      'project',
      settings.projectStatuses,
      FIXED_STATUS_GROUPS
    )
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
