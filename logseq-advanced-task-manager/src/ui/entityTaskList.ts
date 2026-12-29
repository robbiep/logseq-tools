import { readEntityListView, saveEntityListView } from '../data/entityListViews'
import {
  getActiveCustomPropertyFilters,
  getCustomPropertyFilterChoices,
  hasOptions,
  setCustomPropertyFilterTokens,
} from '../model/customProperties'
import { deriveEntityListCreationDefaults, type EntityListView } from '../model/entityListView'
import { filterTasksForEntityList } from '../model/query'
import type { EntityRecord, EntityType, FilterState, ProjectRecord, TaskRecord } from '../model/types'
import type { CalendarViewState } from './calendarView'
import type { TimelineViewState } from './timelineView'
import type { UiContext } from './context'
import type { GroupedListOptions } from './groupedList'
import { handleTaskListReorder } from './sortUi'

/**
 * The list of a Project page's Tasks / Task page's Subtasks section (T-21283): its saved filters and
 * display options, and the grouped-list options they give. The section itself (header, popovers,
 * scroll box) is `entityTasksSection.ts`.
 *
 * A mounted view reads its page's saved view once and keeps its own copy (`LiveEntityListView`)
 * across re-renders; every change is saved at once. Like the list's height (`tasksUnfurl.ts`), it
 * is per view while the same page is open twice: both start as last saved.
 */

/** Session-only state of the list, kept by the host across re-renders of the header. */
export interface EntityTaskListUiState {
  /** The inline search text. */
  search?: string
  /** The search row is open (a non-empty `search` opens it too). */
  searchOpen?: boolean
  collapsedGroups?: Set<string>
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
  /** Where the Calendar layout is (day, scroll position, drawer). */
  calendar?: CalendarViewState
  /** Where the Timeline layout is. */
  timeline?: TimelineViewState
}

/** What the page's list is about, before any filter. Read again for every list render. */
export interface EntityTaskListScope {
  tasks: TaskRecord[]
  projects: ProjectRecord[]
  /** The project new tasks get. */
  projectName: string | null
  /** Task pages: the task whose subtasks these are, and the parent of new ones. */
  parentTaskName?: string
}

export interface LiveEntityListView {
  /** Page and graph the view was read for. */
  readonly key: string
  readonly graphUrl: string | null
  readonly ticketId: string
  readonly entityType: EntityType
  view: EntityListView
  /** Horizontal position shared by the Table layout's groups. */
  tableScrollLeft: number
}

/** The view each header container shows, kept across its re-renders. */
const liveViews = new WeakMap<HTMLElement, LiveEntityListView>()

/**
 * `filter` without the statuses, labels and options the graph no longer has. A rename or delete
 * rewrites the views saved on this computer only, so one synced from another computer leaves values
 * here that match nothing and have no pill in the Filter popover to remove them with.
 */
function dropUnknownFilterValues(ctx: UiContext, filter: FilterState): FilterState {
  const { store } = ctx
  // Before both are read, statuses and options are the built-in defaults and most labels are unknown.
  if (!store.hasSettledGraphState || !store.hasHydratedGraph) return filter
  const { taskStatuses, customProperties } = store.settings
  const next: FilterState = {
    ...filter,
    statuses: filter.statuses.filter((name) => taskStatuses.some((s) => s.name === name)),
    labels: filter.labels.filter((label) => store.allLabels.has(label)),
  }
  for (const { def, tokens } of getActiveCustomPropertyFilters(filter.customFilters, customProperties, 'task')) {
    // Other types offer only some of the values in use, so a missing one may still exist.
    if (!hasOptions(def.type)) continue
    const known = new Set(
      getCustomPropertyFilterChoices(def, store.getAllTasks()).map((choice) => choice.token.toLowerCase())
    )
    const kept = tokens.filter((token) => known.has(token.toLowerCase()))
    next.customFilters = setCustomPropertyFilterTokens(next.customFilters, def.key, kept)
  }
  return next
}

/** The list view of `entity`'s page in the header rendered into `owner`; read when it is a new page. */
export function getLiveEntityListView(ctx: UiContext, owner: HTMLElement, entity: EntityRecord): LiveEntityListView {
  const { ticketId, entityType } = entity
  // Kept with the view: a change must not be saved under a graph switched to since.
  const graphUrl = ctx.store.lastHydratedGraphUrl
  const key = `${ticketId} ${graphUrl ?? ''}`
  const known = liveViews.get(owner)
  if (known?.key === key) return known
  const view = readEntityListView(ctx.doc, graphUrl ?? '', ticketId, entityType)
  view.filter = dropUnknownFilterValues(ctx, view.filter)
  const live: LiveEntityListView = {
    key,
    graphUrl,
    ticketId,
    entityType,
    view,
    tableScrollLeft: 0,
  }
  liveViews.set(owner, live)
  return live
}

export function saveLiveEntityListView(doc: Document, live: LiveEntityListView): void {
  if (live.graphUrl) saveEntityListView(doc, live.graphUrl, live.ticketId, live.entityType, live.view)
}

/**
 * Applies a rename / delete of a filtered value to the list shown in `owner`, which never reads the
 * saved views again (those: `rewriteEntityListViewFilters`). Does not re-render.
 */
export function rewriteLiveEntityListFilter(owner: HTMLElement, rewrite: (filter: FilterState) => FilterState): void {
  const live = liveViews.get(owner)
  if (live) live.view.filter = rewrite(live.view.filter)
}

/** `renderGroupedList` options for the list as it is filtered and displayed now. */
export function buildEntityListOptions(
  ctx: UiContext,
  live: LiveEntityListView,
  ui: EntityTaskListUiState,
  scope: EntityTaskListScope,
  opts: {
    bulkBarHost: HTMLElement
    /** The view was changed from the list (a reorder removed the sort): save and render it. */
    onViewChanged: () => void
  }
): GroupedListOptions {
  const { store } = ctx
  const { settings, dateFormat } = store
  const { view } = live
  const { groupBy, sortBy, sortDir } = view.filter
  const search = ui.search ?? ''
  // The same sets for every call: an in-place patch needs the options' state objects unchanged.
  const collapsedGroups = (ui.collapsedGroups ??= new Set<string>())
  const selectedTasks = (ui.selectedTasks ??= new Set<string>())
  const selectionAnchor = (ui.selectionAnchor ??= { current: null })
  const isSubtaskList = scope.parentTaskName !== undefined
  const { tasks, primaryLowerNames } = filterTasksForEntityList(scope.tasks, { ...view.filter, search }, settings, {
    projectsByLower: store.projectsByLower,
    dateFormat,
    showSubtasks: view.showSubtasks,
    showClosedSubtasks: view.showClosedSubtasks,
    isSubtaskList,
  })
  /** Shared by the list and the drop handler, which must see the same rows. */
  const shared = {
    groupBy,
    projects: scope.projects,
    search,
    showSubtasks: view.showSubtasks,
    primaryLowerNames,
    hideUnassignedIfEmpty: true,
    collapsedGroups,
    expandedSubtasks: ui.expandedSubtasks,
    rootParentTaskName: scope.parentTaskName,
    selectedTasks,
    selectionAnchor,
  }
  return {
    ...shared,
    viewMode: view.taskViewMode,
    tasks,
    showCompleted: true,
    activeSortBy: sortBy,
    hideProjectPillOnRows: true,
    // Ungrouped, the section's own header already says "Subtasks".
    hideGroupHeader: isSubtaskList && groupBy === 'none',
    lockedProjectName: scope.projectName,
    filterDefaults: deriveEntityListCreationDefaults(view.filter, settings, { dateFormat }),
    emptyMessage: isSubtaskList
      ? scope.tasks.length === 0
        ? 'No subtasks yet.'
        : 'No subtasks match the current filters.'
      : undefined,
    bulkBarHost: opts.bulkBarHost,
    dismissSelectionOnOutsideClick: true,
    selectRowsOnClickWhenSelecting: true,
    onReorderTasks: (req) => {
      void handleTaskListReorder({
        ...shared,
        ctx,
        sortBy,
        sortDir,
        visibleTasks: tasks,
        req,
        onApplyCustomSort: () => {
          view.filter.sortBy = 'custom'
          view.filter.sortDir = 'asc'
          opts.onViewChanged()
        },
      })
    },
  }
}
