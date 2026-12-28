import type {
  EntityType,
  FilterState,
  PluginSettings,
  TaskCreationDefaults,
  TaskViewMode,
  ViewSubModes,
} from './types'
import { deriveTaskDefaultsFromFilter } from './query'
import {
  cloneFilterState,
  normalizeTaskViewMode,
  normalizeViewSubModes,
  sanitizeFilterState,
  withNormalizedSubModes,
} from './views'
import { getDefaultStatusName, resolveStatusDefinition } from './workflows'

/**
 * How one Project page's Tasks list, or one Task page's Subtasks list, is filtered and displayed
 * (T-21283): a small Tasks Hub view without status-group tabs. Kept per page in `localStorage`
 * (`data/entityListViews.ts`), never in the graph.
 *
 * `filter.projects`, `filter.search` and `filter.showCompleted` are unused and always their neutral
 * value: the page itself is the scope, the search text lasts for the session only, and closed tasks
 * are left out by `filter.statusGroups`.
 *
 * `calendarMode` / `timelineZoom` have the Tasks defaults on Project pages too: the list shows tasks.
 *
 * Pure: no `@logseq/libs` or DOM imports.
 */
export interface EntityListView extends ViewSubModes {
  taskViewMode: TaskViewMode
  showSubtasks: boolean
  showClosedSubtasks: boolean
  filter: FilterState
}

/** A page nobody changed: open tasks in manual order, by status on Projects and ungrouped on Tasks. */
export function createDefaultEntityListView(entityType: EntityType): EntityListView {
  return {
    taskViewMode: 'list',
    showSubtasks: true,
    showClosedSubtasks: false,
    filter: {
      search: '',
      groupBy: entityType === 'project' ? 'status' : 'none',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: true,
      statuses: [],
      statusGroups: ['backlog', 'active'],
      priorities: [],
      labels: [],
      projects: [],
      dueStates: [],
    },
  }
}

/** A stored view with every unknown or missing part replaced; a filter that is no object is the default. */
export function sanitizeEntityListView(raw: unknown, entityType: EntityType): EntityListView {
  const view = createDefaultEntityListView(entityType)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return view
  const src = raw as Record<string, unknown>
  view.taskViewMode = normalizeTaskViewMode(src.taskViewMode)
  Object.assign(view, normalizeViewSubModes(src, 'task'))
  view.showSubtasks = src.showSubtasks !== false
  view.showClosedSubtasks = src.showClosedSubtasks === true
  if (src.filter && typeof src.filter === 'object' && !Array.isArray(src.filter)) {
    const defaultGroupBy = view.filter.groupBy
    const filter = sanitizeFilterState(src.filter, defaultGroupBy)
    view.filter = {
      ...filter,
      groupBy: filter.groupBy === 'project' ? defaultGroupBy : filter.groupBy,
      search: '',
      projects: [],
      showCompleted: true,
    }
  }
  return view
}

export function cloneEntityListView(view: EntityListView): EntityListView {
  return { ...withNormalizedSubModes(view, 'task'), filter: cloneFilterState(view.filter) }
}

/**
 * What a task added from the list starts with so that it matches the filters, like in the Tasks Hub
 * (`deriveTaskDefaultsFromFilter`). A status-group filter that already allows the default task status
 * sets none: `Backlog` + `Active`, which every page starts with, must not turn new tasks into
 * Backlog ones.
 */
export function deriveEntityListCreationDefaults(
  filter: FilterState,
  settings: PluginSettings,
  opts: { today?: Date; dateFormat?: string } = {}
): TaskCreationDefaults {
  const defaultStatus = resolveStatusDefinition('task', getDefaultStatusName('task', settings), settings)
  // Chosen statuses take precedence over the groups, as in `filterTasksForEntityList`.
  const ignoreGroups =
    filter.statuses.length > 0 ||
    filter.statusGroups.some((g) => g.toLowerCase() === defaultStatus.group.toLowerCase())
  return deriveTaskDefaultsFromFilter(ignoreGroups ? { ...filter, statusGroups: [] } : filter, settings, opts)
}
