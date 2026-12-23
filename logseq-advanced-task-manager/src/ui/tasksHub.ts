import {
  countActiveCustomPropertyFilters,
  formatCustomFilterTokenLabel,
  getActiveCustomPropertyFilters,
  getCustomPropertyDefsFor,
  getCustomPropertyFilterChoices,
  setCustomPropertyFilterTokens,
} from '../model/customProperties'
import { createQaBuildBadge, QA_BUILD_INFO } from '../buildInfo'
import { isDateOverdue } from '../model/dates'
import {
  createDateRangeContent,
  createRowDateRangeButton,
  dateRangeFieldsFor,
  applyDateRangeTitle,
  bindDateRangeHalves,
  dateSideFromEvent,
  isDateRangeEmpty,
} from './dateRange'
import { DEFAULT_VIEW_SORT, presetViewSortKey, sanitizeViewSortsMap } from '../model/graphState'
import { buildProjectProgressMap, getProgressFromMap, type ProgressStats } from '../model/hierarchy'
import {
  computeStatusGroupTabCounts,
  countProjectsForStatusGroupTab,
  countTasksForStatusGroupTab,
  deriveTaskDefaultsFromFilter,
  filterAndSortProjectsByStatusGroupTab,
  filterProjects,
  filterTasksForHierarchicalTab,
  groupProjects,
} from '../model/query'
import {
  ALL_STATUS_GROUP_TAB,
  type CustomPropertyDef,
  type CustomPropertyFilters,
  type DueFilter,
  type EntityType,
  type FilterState,
  type HubGroupBy,
  type HubPane,
  type Priority,
  type HubViewState,
  type LegacyTodoItem,
  type ProjectFilterState,
  type ProjectGroupBy,
  type ProjectRecord,
  type ProjectSavedView,
  type ProjectSortBy,
  type ProjectViewMode,
  type SavedView,
  type SortDirection,
  type StatusGroupTab,
  type TaskSortBy,
  type TaskViewMode,
} from '../model/types'
import {
  applyProjectSavedViewToState,
  applySavedViewToState,
  cloneFilterState,
  cloneProjectFilterState,
  createProjectSavedViewFromState,
  createSavedViewFromState,
  deleteProjectSavedView,
  deleteSavedView,
  duplicateProjectSavedView,
  duplicateSavedView,
  hasDuplicateProjectSavedViewName,
  hasDuplicateSavedViewName,
  isProjectSavedViewModified,
  isSavedViewModified,
  normalizeProjectViewMode,
  normalizeTaskViewMode,
  renameProjectSavedView,
  renameSavedView,
  upsertProjectSavedView,
  upsertSavedView,
} from '../model/views'
import {
  getDefaultStatusGroupTab,
  getLabelColor,
  getPrimaryStatusForGroup,
  isStatusClosed,
  normalizeStatusGroupTab,
  orderStatusesByGroup,
  PRIORITY_COLORS,
  PRIORITY_ORDER,
  resolveStatusDefinition,
  SETTINGS_STATUS_GROUP_ORDER,
} from '../model/workflows'
import { isCommentsOnlyChange, type EntityUpdatedChange, type TaskUpdatedChange } from '../data/store'
import { createCommentsTrigger, openCommentsPopover, updateCommentsTriggers } from './commentsPopover'
import type { UiContext } from './context'
import {
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
} from './entityPropertyDialogs'
import { asHostElement, isPointerClick } from './dom'
import {
  clearGroupedListResources,
  type GroupedListOptions,
  patchGroupedList,
  renderGroupedList,
} from './groupedList'
import { flushPendingKeyboardGrabFocus } from './dragReorder'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { createInlineTitleArea } from './inlineTitleCell'
import { createRowLabelPill } from './metaPill'
import {
  clearProjectSelectionResources,
  createProjectSelectionController,
  type ProjectSelectionController,
} from './projectSelection'
import { openPromoteModalForLegacyItem } from './modals'
import { bindHubSearchEscape } from './hubSearchEscape'
import { bindHubSearchShortcut } from './hubSearchShortcut'
import { HUB_SEARCH_INPUT_ATTR } from './selectionController'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'
import {
  type AnchorRect,
  keepPopoverScroll,
  positionAnchoredElement,
  stopEvents,
  toAnchorRect,
} from './popoverPosition'
import { bindProjectReorder, createProjectDragHandle, type ProjectReorderRequest } from './projectReorder'
import { appendRichTitle } from './richTitle'
import { appendRowPropertySlots, type RowPropertySlot } from './rowProps'
import { bindRowPropsFit, type RowPropsFitter } from './rowPropsFit'
import {
  createDatesSlot,
  createEmptyLabelsSlot,
  createLabelsSlot,
  createTimestampSlot,
  sortTimestampOf,
} from './rowSlots'
import {
  applyRowHeights,
  captureElementAnchor,
  captureRowLayout,
  restoreElementAnchor,
  restoreScrollAnchor,
} from './rowLayout'
import { createTicketColumn, syncTicketColumnWidth } from './ticketColumn'
import {
  createTableDateCell,
  createTableHeaderRow,
  createTableLabelsCell,
  createTableNameCell,
  createTablePriorityCell,
  createTableProgressCell,
  createTableScrollWrap,
  createTableStatusCell,
  tableRowClassName,
} from './table'
import { bindGroupScrollSync, type GroupScrollSyncHandle } from './groupScrollSync'
import { bindHubTextSelectionGuard } from './textSelectionGuard'
import { createSavedViewsBar, type SavedViewsBarHandle } from './savedViewsBar'
import {
  formatSortChipLabel,
  handleProjectListReorder,
  handleTaskListReorder,
  persistGraphStatePatch,
  PROJECT_SORT_OPTIONS,
  TASK_SORT_OPTIONS,
  withCustomPropertySortOptions,
  renderSortOptionsSection,
} from './sortUi'

export interface TasksHubState {
  activePane: HubPane
  preset: StatusGroupTab
  taskViewMode?: TaskViewMode
  activeViewId?: string | null
  activeProjectViewId?: string | null
  searchExpanded?: boolean
  viewsScrollLeft?: number
  projectPreset: StatusGroupTab
  projectViewMode: ProjectViewMode
  projectFilter: ProjectFilterState
  showCompletedProjects: boolean
  showSubtasks: boolean
  /** Show subtasks in the Closed status group (persisted; default false). */
  showClosedSubtasks?: boolean
  filter: FilterState
  legacySearch: string
  legacyMarkerFilter: string | null
  legacyItems: LegacyTodoItem[] | null
  legacyLoading: boolean
  collapsedGroups: Set<string>
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
  selectedProjects?: Set<string>
  projectSelectionAnchor?: { current: string | null }
  legacyCount: number
  /** When true, UI pane/tab/layout/filter changes stay local to this instance and do not overwrite [[Tasks]] hubViewState. */
  ephemeralViewState?: boolean
  /** Renders the compact variant (used inside Logseq's right sidebar). */
  compact?: boolean
  /** Unsaved temporary view opened from a Status/Priority pill (F1.6); never persisted. */
  tempView?: HubTempView | null
}

/** Which property value a temporary Hub view filters on (F1.6). */
export type HubTempViewRequest =
  | {
      pane: 'tasks' | 'projects'
      /** `project` filters tasks only (`value` is the project's ticket ID, e.g. `P-3`). */
      property: 'status' | 'priority' | 'label' | 'project'
      value: string
      /** Tab label value (defaults to `value`), e.g. the project's `P-3 Title`. */
      display?: string
    }
  | {
      pane: 'tasks' | 'projects'
      /** A custom property (F1.2): `customFilters[key] = [value]` (a value token). */
      property: 'custom'
      key: string
      /** The definition's label, shown in the tab (`<label>: <value>`). */
      propertyLabel: string
      value: string
      display?: string
    }

const TEMP_VIEW_PROPERTY_NAMES: Record<Exclude<HubTempViewRequest['property'], 'custom'>, string> = {
  status: 'Status',
  priority: 'Priority',
  label: 'Label',
  project: 'Project',
}

/**
 * An unsaved Hub view opened from the filter button of a Task/Project page property dialog: the
 * "All" status-group tab filtered to that one value, shown as an extra closable tab. While it is
 * open the Hub's view state is not written to `latm-hub-view`; closing it (its ×, or leaving the
 * Hub) restores `restore`, while picking a status-group tab or a saved view, or saving it as a
 * view, simply drops it.
 */
export interface HubTempView {
  pane: 'tasks' | 'projects'
  label: string
  restore: Pick<
    TasksHubState,
    | 'activePane'
    | 'preset'
    | 'activeViewId'
    | 'filter'
    | 'projectPreset'
    | 'activeProjectViewId'
    | 'projectFilter'
    | 'searchExpanded'
  >
}

/** Opens (or replaces) the temporary view `req` on `state`. Does not render. */
export function applyHubTempView(state: TasksHubState, req: HubTempViewRequest): void {
  // Replacing an open temp view of the OTHER pane first puts that pane's fields back, so only
  // one pane ever holds temp filters (the one `tempView.pane` names).
  if (state.tempView && state.tempView.pane !== req.pane) restoreTempPaneFields(state, state.tempView)
  // Replacing an open temp view keeps restoring to the state from before the first one.
  const restore = state.tempView?.restore ?? {
    activePane: state.activePane,
    preset: state.preset,
    activeViewId: state.activeViewId ?? null,
    filter: cloneFilterState(state.filter),
    projectPreset: state.projectPreset,
    activeProjectViewId: state.activeProjectViewId ?? null,
    projectFilter: cloneProjectFilterState(state.projectFilter),
    searchExpanded: state.searchExpanded,
  }
  const propertyName =
    req.property === 'custom' ? req.propertyLabel : TEMP_VIEW_PROPERTY_NAMES[req.property]
  const label = `${propertyName}: ${req.display ?? req.value}`
  state.activePane = req.pane
  state.searchExpanded = false
  if (req.pane === 'tasks') {
    state.activeViewId = null
    state.preset = ALL_STATUS_GROUP_TAB
    state.filter = cloneFilterState(state.filter)
    clearTaskFilters(state.filter)
    if (req.property === 'status') state.filter.statuses = [req.value]
    else if (req.property === 'priority') state.filter.priorities = [req.value as Priority]
    else if (req.property === 'label') state.filter.labels = [req.value]
    else if (req.property === 'project') state.filter.projects = [req.value]
    else if (req.property === 'custom') state.filter.customFilters = { [req.key]: [req.value] }
    state.selectedTasks?.clear()
    if (state.selectionAnchor) state.selectionAnchor.current = null
  } else {
    state.activeProjectViewId = null
    state.projectPreset = ALL_STATUS_GROUP_TAB
    state.projectFilter = cloneProjectFilterState(state.projectFilter)
    clearProjectFilters(state.projectFilter)
    if (req.property === 'status') state.projectFilter.statuses = [req.value]
    else if (req.property === 'priority') state.projectFilter.priorities = [req.value as Priority]
    else if (req.property === 'label') state.projectFilter.labels = [req.value]
    else if (req.property === 'custom') state.projectFilter.customFilters = { [req.key]: [req.value] }
    state.selectedProjects?.clear()
    if (state.projectSelectionAnchor) state.projectSelectionAnchor.current = null
  }
  state.tempView = { pane: req.pane, label, restore }
}

/** Closes the temporary view and restores the Hub state from before it. Does not render. */
export function dismissHubTempView(state: TasksHubState): boolean {
  const temp = state.tempView
  if (!temp) return false
  state.tempView = null
  Object.assign(state, temp.restore)
  state.selectedTasks?.clear()
  if (state.selectionAnchor) state.selectionAnchor.current = null
  state.selectedProjects?.clear()
  if (state.projectSelectionAnchor) state.projectSelectionAnchor.current = null
  return true
}

/** Puts back the pre-temp-view status-group tab, saved view and filters of `temp.pane` only. */
function restoreTempPaneFields(state: TasksHubState, temp: HubTempView): void {
  const { restore } = temp
  if (temp.pane === 'tasks') {
    state.preset = restore.preset
    state.activeViewId = restore.activeViewId
    state.filter = restore.filter
    state.selectedTasks?.clear()
    if (state.selectionAnchor) state.selectionAnchor.current = null
  } else {
    state.projectPreset = restore.projectPreset
    state.activeProjectViewId = restore.activeProjectViewId
    state.projectFilter = restore.projectFilter
    state.selectedProjects?.clear()
    if (state.projectSelectionAnchor) state.projectSelectionAnchor.current = null
  }
}

/**
 * Called by a `pane` action that changes its view (a status-group tab, or selecting, saving or
 * duplicating a saved view) before it persists. A temp view of `pane` itself is left: it is
 * dropped (that action replaces it) and `true` is returned. A temp view of the OTHER pane is
 * closed by restoring that pane's own fields first (the current pane, search and this action
 * are kept), so its temp filters are never persisted as that pane's normal view; returns
 * `false`. Returns `false` when no temp view is open.
 */
export function releaseHubTempViewForPane(state: TasksHubState, pane: 'tasks' | 'projects'): boolean {
  const temp = state.tempView
  if (!temp) return false
  state.tempView = null
  if (temp.pane === pane) return true
  restoreTempPaneFields(state, temp)
  return false
}

/**
 * Closes `pane`'s temporary view (like its ×, restoring the pre-temp state) once the user has
 * removed every filter from it: no field filter (status, group, priority, label, project,
 * due/target, custom property) and no search text. The sort chip is not a filter. Called after
 * a filter chip's ×, the chip row's **Clear**, and every Filter popover change (unchecking an
 * option, **Clear all**); while another filter remains, the temp view stays. Returns whether it was dismissed. Does not render.
 */
export function dismissHubTempViewIfUnfiltered(
  state: TasksHubState,
  pane: 'tasks' | 'projects',
  defs: readonly CustomPropertyDef[]
): boolean {
  if (state.tempView?.pane !== pane) return false
  const remaining =
    pane === 'tasks'
      ? countActiveFilters(state.filter, defs) + (state.filter.search.trim() ? 1 : 0)
      : countActiveProjectFilters(state.projectFilter, defs) +
        (state.projectFilter.search.trim() ? 1 : 0)
  if (remaining > 0) return false
  return dismissHubTempView(state)
}

/** The closable, never-persisted tab of an open temporary view. */
function createTempViewTab(
  doc: Document,
  temp: HubTempView,
  count: number,
  onDismiss: () => void
): HTMLElement {
  const tab = doc.createElement('span')
  tab.className = 'latm-preset-tab latm-preset-tab-active latm-temp-view-tab forbid-edit'
  tab.setAttribute('data-latm-temp-view', temp.label)
  tab.title = 'Temporary view (not saved). Save it with "+ Save View".'
  const lbl = doc.createElement('span')
  lbl.textContent = temp.label
  const cnt = doc.createElement('span')
  cnt.className = 'latm-preset-count latm-tabular-nums'
  cnt.textContent = String(count)
  const close = doc.createElement('button')
  close.type = 'button'
  close.className = 'latm-temp-view-close forbid-edit'
  close.title = 'Close temporary view'
  close.setAttribute('aria-label', 'Close temporary view')
  close.appendChild(createUiIcon(doc, 'close', 11))
  close.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  close.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onDismiss()
  })
  tab.append(lbl, cnt, close)
  return tab
}

/**
 * Anchor metadata of the open Hub popover (Filter/Display/...) and its nested sub-popover, used
 * to toggle a popover closed when its own anchor is clicked again. Their `close` callbacks live in
 * the popover registry (`POPOVER_KEYS.hub` / `POPOVER_KEYS.hubSub`).
 */
let activeHubPopover: {
  anchor: HTMLElement
  anchorSelector: string | null
  root: HTMLElement | null
  el: HTMLElement
} | null = null
let activeHubSubPopover: { anchor: HTMLElement; el: HTMLElement } | null = null
const viewsBarCleanups = new WeakMap<HTMLElement, () => void>()
/** In-place single-task patchers of rendered Tasks panes (S6.7), keyed by Hub container. */
const tasksPanePatchers = new WeakMap<HTMLElement, (change: TaskUpdatedChange) => boolean>()
const syncedPresetSortState = new WeakMap<
  TasksHubState,
  { preset: StatusGroupTab; viewSorts: unknown }
>()

/** Grouped-table horizontal scroll sync of the rendered Tasks/Projects pane (U-51), per Hub container. */
const groupScrollSyncs = new WeakMap<HTMLElement, GroupScrollSyncHandle>()
/** Last shared grouped-table `scrollLeft` per pane, kept across full Hub re-renders (U-51). */
const groupScrollPositions = new WeakMap<HTMLElement, Partial<Record<HubPane, number>>>()

/**
 * Keeps every expanded group's table under `body` at one horizontal scroll position while
 * `isGroupedTable()` holds (see ui/groupScrollSync.ts), starting from the pane's last position so
 * a full Hub re-render (store change, filter, expand/collapse) keeps the columns where they were.
 */
function bindHubGroupScrollSync(
  hubContainer: HTMLElement,
  pane: HubPane,
  body: HTMLElement,
  isGroupedTable: () => boolean
): void {
  groupScrollSyncs.get(hubContainer)?.destroy()
  let positions = groupScrollPositions.get(hubContainer)
  if (!positions) {
    positions = {}
    groupScrollPositions.set(hubContainer, positions)
  }
  const kept = positions
  groupScrollSyncs.set(
    hubContainer,
    bindGroupScrollSync(body, {
      initialScrollLeft: kept[pane] ?? 0,
      isEnabled: isGroupedTable,
      onScroll: (left) => {
        kept[pane] = left
      },
    })
  )
}

/** Removes the rendered pane's search `Escape` and `Cmd+F` listeners (T-21236, T-21237), per Hub container. */
const searchKeyCleanups = new WeakMap<HTMLElement, () => void>()

function clearViewsBarCleanup(hubContainer: HTMLElement): void {
  const existing = viewsBarCleanups.get(hubContainer)
  if (existing) {
    existing()
    viewsBarCleanups.delete(hubContainer)
  }
}

export function clearTasksHubResources(container: HTMLElement): void {
  clearViewsBarCleanup(container)
  searchKeyCleanups.get(container)?.()
  searchKeyCleanups.delete(container)
  tasksPanePatchers.delete(container)
  groupScrollSyncs.get(container)?.destroy()
  groupScrollSyncs.delete(container)
  clearProjectSelectionResources(container)
  // Project list/table cleanups are keyed by render target: `.latm-hub-body` when ungrouped,
  // otherwise each project group body.
  runProjectRendererCleanups(container)
  container
    .querySelectorAll('.latm-hub-body, [data-latm-project-group-body="true"]')
    .forEach((el) => runProjectRendererCleanups(el as HTMLElement))
  container
    .querySelectorAll('[data-latm-grouped-list="true"]')
    .forEach((el) => clearGroupedListResources(el as HTMLElement))
}

/**
 * Applies a single-entity store change to a Hub that `renderTasksHub` rendered into `container`
 * from the previous store version, without re-rendering it (S6.7): the Tasks list patches the
 * edited row in place (`patchGroupedList`), and the status-tab and saved-view counts are
 * updated in place. The Projects pane only patches a project's comment count. A comment on an entity
 * of the other pane changes nothing here. Returns `false`, changing nothing in the list, when a full
 * `renderTasksHub` is needed: the pane doesn't show the change that way, or the list cannot be
 * patched (the task moves, enters or leaves the view, ...). The caller must then re-render.
 */
export function patchTasksHub(
  container: HTMLElement,
  state: TasksHubState,
  change: EntityUpdatedChange
): boolean {
  const commentsOnly = isCommentsOnlyChange(change)
  const changedPane = change.kind === 'task-updated' ? 'tasks' : 'projects'
  if (commentsOnly && state.activePane !== changedPane) return true
  if (state.activePane === 'projects') {
    // Any other change can alter a project row's controls or place; so can `edited::` when sorting by it.
    if (
      change.kind !== 'project-updated' ||
      state.projectFilter.sortBy === 'edited' ||
      !commentsOnly
    ) {
      return false
    }
    for (const btn of updateCommentsTriggers(container, change.next)) {
      const row = btn.closest<HTMLElement>('.latm-proj-list-row')
      const body = row?.closest<HTMLElement>('.latm-proj-list-body')
      if (row && body) projectListFitters.get(body)?.remeasure(row)
    }
    return true
  }
  if (state.activePane !== 'tasks' || change.kind !== 'task-updated') return false
  const patcher = tasksPanePatchers.get(container)
  return patcher ? patcher(change) : false
}

export function closeActiveHubSubPopover(): void {
  closePopover(POPOVER_KEYS.hubSub)
  activeHubSubPopover = null
}

export function closeActiveHubPopover(): void {
  closeActiveHubSubPopover()
  closePopover(POPOVER_KEYS.hub)
  activeHubPopover = null
}

function toggleInArray<T>(arr: T[], value: T): T[] {
  return arr.includes(value) ? arr.filter((x) => x !== value) : [...arr, value]
}

/** A task or project filter state; custom property filters live on its `customFilters`. */
type CustomFilterHolder = { customFilters?: CustomPropertyFilters }

/**
 * Appends one filter section per custom property that applies to `entityType` (F1.2), each a
 * row of toggle pills (`getCustomPropertyFilterChoices`), tagged `data-latm-cprop-filter`.
 */
function appendCustomPropertyFilterSections(
  doc: Document,
  body: HTMLElement,
  opts: {
    defs: readonly CustomPropertyDef[]
    entityType: EntityType
    entities: Iterable<{ customProperties: Record<string, string> }>
    filter: CustomFilterHolder
    onToggled: () => void
  }
): void {
  const entities = Array.from(opts.entities)
  for (const def of getCustomPropertyDefsFor(opts.defs, opts.entityType)) {
    const sec = doc.createElement('div')
    sec.className = 'latm-hub-pop-section'
    sec.setAttribute('data-latm-cprop-filter', def.key)
    const title = doc.createElement('div')
    title.className = 'latm-hub-pop-label'
    title.textContent = def.label
    sec.appendChild(title)
    const wrap = doc.createElement('div')
    wrap.className = 'latm-hub-pop-pills'
    const tokens = opts.filter.customFilters?.[def.key] ?? []
    for (const choice of getCustomPropertyFilterChoices(def, entities)) {
      const active = tokens.some((t) => t.toLowerCase() === choice.token.toLowerCase())
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.setAttribute('data-latm-cprop-filter-token', choice.token)
      if (choice.color) {
        const dot = doc.createElement('span')
        dot.className = 'latm-dot'
        dot.style.backgroundColor = choice.color
        btn.appendChild(dot)
      }
      const txt = doc.createElement('span')
      txt.textContent = choice.label
      btn.appendChild(txt)
      btn.addEventListener('click', () => {
        const next = active
          ? tokens.filter((t) => t.toLowerCase() !== choice.token.toLowerCase())
          : [...tokens, choice.token]
        opts.filter.customFilters = setCustomPropertyFilterTokens(opts.filter.customFilters, def.key, next)
        opts.onToggled()
      })
      wrap.appendChild(btn)
    }
    sec.appendChild(wrap)
    body.appendChild(sec)
  }
}

/** One removable chip per active custom property filter token (F1.2). */
function forEachCustomFilterChip(
  filter: CustomFilterHolder,
  defs: readonly CustomPropertyDef[],
  entityType: EntityType,
  addChip: (label: string, onRemove: () => void) => void
): void {
  for (const { def, tokens } of getActiveCustomPropertyFilters(filter.customFilters, defs, entityType)) {
    for (const token of tokens) {
      addChip(`${def.label}: ${formatCustomFilterTokenLabel(def, token)}`, () => {
        const current = filter.customFilters?.[def.key] ?? []
        filter.customFilters = setCustomPropertyFilterTokens(
          filter.customFilters,
          def.key,
          current.filter((t) => t !== token)
        )
      })
    }
  }
}

function countActiveFilters(filter: FilterState, defs: readonly CustomPropertyDef[]): number {
  return (
    countActiveCustomPropertyFilters(filter.customFilters, defs, 'task') +
    filter.statuses.length +
    filter.statusGroups.length +
    filter.priorities.length +
    filter.labels.length +
    filter.projects.length +
    filter.dueStates.length
  )
}

/** Clears every task filter, search included. */
function clearTaskFilters(filter: FilterState): void {
  filter.search = ''
  clearTaskFieldFilters(filter)
}

/** Clears the task filter fields ("Clear all" in the filter popover / chip row); keeps search. */
function clearTaskFieldFilters(filter: FilterState): void {
  filter.statuses = []
  filter.statusGroups = []
  filter.priorities = []
  filter.labels = []
  filter.projects = []
  filter.dueStates = []
  delete filter.customFilters
}

function persistSavedViews(ctx: UiContext, nextViews: SavedView[]): void {
  persistGraphStatePatch(ctx, { savedViews: nextViews })
}

function persistProjectSavedViews(ctx: UiContext, nextViews: ProjectSavedView[]): void {
  persistGraphStatePatch(ctx, { projectSavedViews: nextViews })
}

function countActiveProjectFilters(filter: ProjectFilterState, defs: readonly CustomPropertyDef[]): number {
  return (
    countActiveCustomPropertyFilters(filter.customFilters, defs, 'project') +
    filter.statuses.length +
    filter.statusGroups.length +
    filter.priorities.length +
    filter.labels.length +
    filter.targetDueStates.length
  )
}

/** Clears every project filter, search included. */
function clearProjectFilters(filter: ProjectFilterState): void {
  filter.search = ''
  clearProjectFieldFilters(filter)
}

/** Clears the project filter fields ("Clear all" in the filter popover / chip row); keeps search. */
function clearProjectFieldFilters(filter: ProjectFilterState): void {
  filter.statuses = []
  filter.statusGroups = []
  filter.priorities = []
  filter.labels = []
  filter.targetDueStates = []
  delete filter.customFilters
}

function buildHubViewStateSnapshot(
  state: TasksHubState,
  settings: UiContext['store']['settings']
): HubViewState {
  const fallbackPane = settings.hubViewState?.activePane === 'projects' ? 'projects' : 'tasks'
  const activePane: 'tasks' | 'projects' =
    state.activePane === 'projects'
      ? 'projects'
      : state.activePane === 'tasks'
        ? 'tasks'
        : fallbackPane
  const projectFilter = state.projectFilter
  const activeViewId = state.activeViewId ?? null
  const activeProjectViewId = state.activeProjectViewId ?? null

  return {
    activePane,
    tasks: {
      preset: normalizeStatusGroupTab('task', state.preset, settings),
      activeViewId,
      viewMode: normalizeTaskViewMode(state.taskViewMode),
      showSubtasks: state.showSubtasks !== false,
      showClosedSubtasks: state.showClosedSubtasks === true,
      filter: {
        ...cloneFilterState(state.filter),
        search: activeViewId ? state.filter.search : '',
      },
    },
    projects: {
      preset: normalizeStatusGroupTab('project', state.projectPreset, settings),
      activeViewId: activeProjectViewId,
      viewMode: normalizeProjectViewMode(state.projectViewMode),
      filter: {
        ...cloneProjectFilterState(projectFilter),
        search: activeProjectViewId ? projectFilter.search : '',
      },
    },
  }
}

export function persistHubViewState(ctx: UiContext, state: TasksHubState): void {
  // A temporary view (F1.6) is never written; the Hub state from before it stays on disk.
  if (state.ephemeralViewState || state.tempView) return
  persistGraphStatePatch(
    ctx,
    { hubViewState: buildHubViewStateSnapshot(state, ctx.store.settings) },
    { persist: true, notify: false }
  )
}

function toTaskViewSnapshot(state: TasksHubState) {
  return {
    preset: state.preset,
    viewMode: normalizeTaskViewMode(state.taskViewMode),
    filter: state.filter,
    showSubtasks: state.showSubtasks,
    showClosedSubtasks: state.showClosedSubtasks === true,
  }
}

function describeCurrentProjectViewSummary(
  state: TasksHubState,
  filter: ProjectFilterState,
  settings: UiContext['store']['settings']
): string {
  const scopeLabel =
    state.projectPreset === ALL_STATUS_GROUP_TAB
      ? 'All'
      : settings.projectStatusGroups.find((g) => g.id === state.projectPreset)?.name ??
        state.projectPreset
  const viewMode = normalizeProjectViewMode(state.projectViewMode)
  const layoutLabel = viewMode === 'grid' ? 'Card Grid' : viewMode === 'table' ? 'Table' : 'List'
  const parts = [`Tab: ${scopeLabel}`, `Layout: ${layoutLabel}`]
  const activeCount = countActiveProjectFilters(filter, settings.customProperties)
  if (activeCount > 0) {
    parts.push(`${activeCount} filter${activeCount === 1 ? '' : 's'}`)
  }
  if (filter.groupBy !== 'none') {
    parts.push(`Group: ${PROJECT_GROUP_LABELS[filter.groupBy] ?? filter.groupBy}`)
  }
  if (filter.sortBy !== 'default') {
    parts.push(`Sort: ${formatSortChipLabel(filter.sortBy, filter.sortDir, settings.customProperties)}`)
  }
  if (filter.search.trim()) {
    parts.push(`Search: "${filter.search.trim()}"`)
  }
  return parts.join(' · ')
}

const PROJECT_GROUP_LABELS: Record<ProjectGroupBy, string> = {
  status: 'Status',
  statusGroup: 'Status Group',
  priority: 'Priority',
  none: 'No Grouping',
}

function getPresetSortConfig(settings: UiContext['store']['settings'], preset: StatusGroupTab) {
  return settings.viewSorts?.[presetViewSortKey(preset)] ?? DEFAULT_VIEW_SORT
}

function persistPresetSortConfig(
  ctx: UiContext,
  preset: StatusGroupTab,
  cfg: { sortBy: TaskSortBy; sortDir: SortDirection }
): void {
  const key = presetViewSortKey(preset)
  const nextMap = sanitizeViewSortsMap({
    ...(ctx.store.settings.viewSorts ?? {}),
    [key]: cfg,
  })
  persistGraphStatePatch(ctx, { viewSorts: nextMap })
}

/** Switches a saved view to custom sort (the order itself is global, per task, in its Block 1 `latm` comment). */
function persistActiveSavedViewCustomSort(ctx: UiContext, activeView: SavedView): void {
  const savedViews = ctx.store.settings.savedViews ?? []
  const updated: SavedView = {
    ...activeView,
    filter: { ...activeView.filter, sortBy: 'custom', sortDir: 'asc' },
  }
  persistSavedViews(ctx, upsertSavedView(savedViews, updated))
}

function describeCurrentViewSummary(state: TasksHubState, settings: UiContext['store']['settings']): string {
  const scopeLabel =
    state.preset === ALL_STATUS_GROUP_TAB
      ? 'All'
      : settings.taskStatusGroups.find((g) => g.id === state.preset)?.name ?? state.preset
  const groupLabels: Record<HubGroupBy, string> = {
    project: 'Project',
    status: 'Status',
    statusGroup: 'Status Group',
    priority: 'Priority',
    none: 'No Grouping',
  }
  const layoutLabel = normalizeTaskViewMode(state.taskViewMode) === 'table' ? 'Table' : 'List'
  const parts = [
    `Tab: ${scopeLabel}`,
    `Layout: ${layoutLabel}`,
    `Group: ${groupLabels[state.filter.groupBy] ?? state.filter.groupBy}`,
  ]
  const activeCount = countActiveFilters(state.filter, settings.customProperties)
  if (activeCount > 0) {
    parts.push(`${activeCount} filter${activeCount === 1 ? '' : 's'}`)
  }
  if (state.filter.sortBy !== 'custom') {
    parts.push(`Sort: ${formatSortChipLabel(state.filter.sortBy, state.filter.sortDir, settings.customProperties)}`)
  }
  if (state.filter.search.trim()) {
    parts.push(`Search: "${state.filter.search.trim()}"`)
  }
  return parts.join(' · ')
}

interface TopbarSearchControl {
  el: HTMLDivElement
  setValue: (next: string) => void
  collapse: () => void
}

/**
 * The pane's topbar search. Its clear button, and `Escape` once nothing else needs it
 * (`bindHubSearchEscape`, also while the input is focused), clear and collapse it. `Cmd+F` /
 * `Ctrl+F` (`bindHubSearchShortcut`) opens it, or focuses it and selects its text.
 */
function createTopbarSearchControl(
  doc: Document,
  hubContainer: HTMLElement,
  opts: {
    value: string
    placeholder: string
    ariaLabel: string
    expanded: boolean
    onExpandedChange: (expanded: boolean) => void
    onInput: (value: string) => void
  }
): TopbarSearchControl {
  const wrap = doc.createElement('div')
  wrap.className = 'latm-topbar-search-wrap'

  let currentValue = opts.value
  let expanded = opts.expanded || currentValue.length > 0
  let inputEl: HTMLInputElement | null = null

  const clear = () => {
    const hadText = currentValue.length > 0
    currentValue = ''
    expanded = false
    opts.onExpandedChange(false)
    if (hadText) opts.onInput('')
    render(false)
  }

  const open = () => {
    if (inputEl) {
      inputEl.focus()
      inputEl.select()
      return
    }
    expanded = true
    opts.onExpandedChange(true)
    render(true)
  }

  const render = (focusInput = false) => {
    wrap.textContent = ''
    inputEl = null

    if (!expanded && !currentValue) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-latm-open-search', 'true')
      btn.className = 'latm-icon-btn latm-hub-icon-action forbid-edit'
      btn.title = opts.ariaLabel
      btn.setAttribute('aria-label', opts.ariaLabel)
      btn.appendChild(createUiIcon(doc, 'search', 14))
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        open()
      })
      wrap.appendChild(btn)
      return
    }

    const box = doc.createElement('div')
    box.className = 'latm-topbar-search'
    box.appendChild(createUiIcon(doc, 'search', 12))

    const input = doc.createElement('input')
    input.type = 'text'
    input.className = 'latm-search-input forbid-edit'
    input.setAttribute(HUB_SEARCH_INPUT_ATTR, 'true')
    input.placeholder = opts.placeholder
    input.value = currentValue
    stopEvents(input, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup'])

    input.addEventListener('input', () => {
      currentValue = input.value
      opts.onInput(currentValue)
    })
    input.addEventListener('blur', () => {
      if (!currentValue.trim()) {
        currentValue = ''
        expanded = false
        opts.onExpandedChange(false)
        render(false)
      }
    })

    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.setAttribute('data-latm-clear-search', 'true')
    clearBtn.className = 'latm-topbar-search-clear forbid-edit'
    clearBtn.title = 'Clear search'
    clearBtn.setAttribute('aria-label', 'Clear search')
    clearBtn.appendChild(createUiIcon(doc, 'close', 11))
    clearBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    clearBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      clear()
    })

    box.append(input, clearBtn)
    wrap.appendChild(box)
    inputEl = input
    if (focusInput) {
      input.focus()
    }
  }

  render(false)

  searchKeyCleanups.get(hubContainer)?.()
  const unbindEscape = bindHubSearchEscape(doc, {
    searchEl: wrap,
    hasText: () => currentValue.length > 0,
    clear,
  })
  const unbindShortcut = bindHubSearchShortcut(doc, hubContainer, open)
  searchKeyCleanups.set(hubContainer, () => {
    unbindEscape()
    unbindShortcut()
  })

  return {
    el: wrap,
    setValue: (next: string) => {
      currentValue = next
      expanded = next.length > 0
      if (inputEl && expanded) {
        inputEl.value = next
      } else {
        render(false)
      }
    },
    collapse: () => {
      currentValue = ''
      expanded = false
      render(false)
    },
  }
}

function openHubSubPopover(
  doc: Document,
  anchorEl: HTMLElement,
  anchorRect: AnchorRect,
  className: string,
  buildContent: (pop: HTMLDivElement, close: () => void) => void
): void {
  if (
    activeHubSubPopover?.el.isConnected &&
    isPopoverOpen(POPOVER_KEYS.hubSub) &&
    activeHubSubPopover.anchor === anchorEl
  ) {
    closeActiveHubSubPopover()
    return
  }

  closeActiveHubSubPopover()

  const pop = doc.createElement('div')
  pop.className = `latm-popover latm-view-subpopover ${className} forbid-edit`
  pop.setAttribute('data-latm-mount', 'hub-subpopover')
  pop.setAttribute('role', 'dialog')
  stopEvents(pop, ['mousedown', 'mouseup', 'click'])

  let closed = false
  let attachTimer: ReturnType<typeof setTimeout> | null = null
  let unregisterPopover = (): void => {}

  const onOutside = (e: MouseEvent) => {
    const target = e.target as Node | null
    if (target && (pop.contains(target) || anchorEl.contains(target))) {
      return
    }
    close()
  }

  const close = () => {
    if (closed) return
    closed = true
    if (attachTimer !== null) {
      clearTimeout(attachTimer)
      attachTimer = null
    }
    doc.removeEventListener('mousedown', onOutside, true)
    pop.remove()
    unregisterPopover()
    if (activeHubSubPopover?.el === pop) activeHubSubPopover = null
  }

  buildContent(pop, close)

  doc.body.appendChild(pop)
  positionAnchoredElement(doc, pop, anchorRect)

  attachTimer = setTimeout(() => {
    attachTimer = null
    if (!closed) {
      doc.addEventListener('mousedown', onOutside, true)
    }
  }, 0)

  unregisterPopover = registerActivePopover(POPOVER_KEYS.hubSub, close, { doc })
  activeHubSubPopover = { anchor: anchorEl, el: pop }
}

function openAnchoredHubPopover(
  doc: Document,
  anchorEl: HTMLElement,
  anchorRect: AnchorRect,
  className: string,
  buildContent: (pop: HTMLDivElement, close: () => void) => void,
  anchorSelector?: string
): void {
  const hubRoot = anchorEl.closest('.latm-hub') as HTMLElement | null
  const sameRoot =
    !hubRoot || !activeHubPopover?.root || activeHubPopover.root === hubRoot
  if (
    activeHubPopover?.el.isConnected &&
    isPopoverOpen(POPOVER_KEYS.hub) &&
    (activeHubPopover.anchor === anchorEl ||
      (anchorSelector && sameRoot && activeHubPopover.anchorSelector === anchorSelector))
  ) {
    closeActiveHubPopover()
    return
  }

  closeActiveHubPopover()

  const pop = doc.createElement('div')
  pop.className = `latm-popover ${className} forbid-edit`
  pop.setAttribute('data-latm-mount', 'hub-popover')
  pop.setAttribute('role', 'dialog')
  stopEvents(pop, ['mousedown', 'mouseup', 'click'])

  let closed = false
  let attachTimer: ReturnType<typeof setTimeout> | null = null
  let unregisterPopover = (): void => {}

  const onOutside = (e: MouseEvent) => {
    const target = e.target as Node | null
    const targetEl = asHostElement(target)
    const matchedAnchor = anchorSelector ? targetEl?.closest?.(anchorSelector) ?? null : null
    const insideOwnAnchorSelector = Boolean(
      matchedAnchor && (!hubRoot || hubRoot.contains(matchedAnchor))
    )
    if (
      target &&
      (pop.contains(target) ||
        activeHubSubPopover?.el.contains(target) ||
        anchorEl.contains(target) ||
        insideOwnAnchorSelector)
    ) {
      return
    }
    close()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (isPopoverOpen(POPOVER_KEYS.hubSub)) {
        closeActiveHubSubPopover()
        return
      }
      close()
    }
  }

  const close = () => {
    if (closed) return
    closed = true
    closeActiveHubSubPopover()
    if (attachTimer !== null) {
      clearTimeout(attachTimer)
      attachTimer = null
    }
    doc.removeEventListener('mousedown', onOutside, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    pop.remove()
    if (anchorEl.hasAttribute('aria-expanded')) {
      anchorEl.setAttribute('aria-expanded', 'false')
    }
    if (anchorSelector) {
      const scopeRoot: ParentNode = hubRoot ?? doc
      scopeRoot.querySelectorAll(anchorSelector).forEach((el) => {
        if (el.hasAttribute('aria-expanded')) {
          el.setAttribute('aria-expanded', 'false')
        }
      })
    }
    unregisterPopover()
    if (activeHubPopover?.el === pop) activeHubPopover = null
  }

  buildContent(pop, close)

  doc.body.appendChild(pop)
  positionAnchoredElement(doc, pop, anchorRect)
  if (anchorEl.hasAttribute('aria-expanded')) {
    anchorEl.setAttribute('aria-expanded', 'true')
  }

  attachTimer = setTimeout(() => {
    attachTimer = null
    if (!closed) {
      doc.addEventListener('mousedown', onOutside, true)
      doc.addEventListener('keydown', onKeyDown, true)
    }
  }, 0)

  unregisterPopover = registerActivePopover(POPOVER_KEYS.hub, close, { doc })
  activeHubPopover = { anchor: anchorEl, anchorSelector: anchorSelector ?? null, root: hubRoot, el: pop }
}

export function renderTasksHub(
  container: HTMLElement,
  ctx: UiContext,
  state: TasksHubState,
  opts?: { onLegacyCountChanged?: (count: number) => void; compact?: boolean }
): void {
  const { doc, store } = ctx
  const settings = store.settings
  clearTasksHubResources(container)
  // Read before the old rows go away; see ui/rowLayout.ts.
  const rowLayout = captureRowLayout(container)
  container.textContent = ''

  const isCompact = Boolean(opts?.compact || state.compact)
  const hub = doc.createElement('div')
  hub.className = isCompact ? 'latm-hub latm-hub-compact forbid-edit' : 'latm-hub forbid-edit'
  if (isCompact) {
    hub.setAttribute('data-latm-hub-variant', 'compact')
  }
  // U-65: Shift+Click on rows never highlights text (the listener lives and dies with `hub`).
  bindHubTextSelectionGuard(hub)

  const shell = doc.createElement('div')
  shell.className = 'latm-hub-shell'

  // ---------------------------------------------------------------------------
  // 1. Top Bar: Segmented Switcher (Tasks | Projects | Logseq TODOs) + Actions
  // ---------------------------------------------------------------------------
  const topbar = doc.createElement('div')
  topbar.className = 'latm-hub-topbar'

  const segmented = doc.createElement('div')
  segmented.className = 'latm-segmented'
  segmented.setAttribute('role', 'tablist')

  const makePaneTab = (
    pane: HubPane,
    label: string,
    iconName: 'tasks' | 'projects' | 'inbox',
    extra?: { isLegacy?: boolean }
  ) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('role', 'tab')
    btn.setAttribute('aria-selected', String(state.activePane === pane))
    btn.setAttribute('data-latm-pane', pane)
    btn.className = `latm-seg-btn forbid-edit ${state.activePane === pane ? 'latm-seg-btn-active' : ''}`
    if (extra?.isLegacy) {
      btn.setAttribute('data-latm-legacy-btn', 'true')
    }
    btn.appendChild(createUiIcon(doc, iconName, 14))
    const span = doc.createElement('span')
    span.textContent = label
    btn.appendChild(span)
    if (extra?.isLegacy && state.legacyCount > 0) {
      const badge = doc.createElement('span')
      badge.className = 'latm-badge-count'
      badge.textContent = String(state.legacyCount)
      btn.appendChild(badge)
    }
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (state.activePane === pane) return
      closeActiveHubPopover()
      state.searchExpanded = false
      state.activePane = pane
      if (pane === 'tasks' || pane === 'projects') {
        persistHubViewState(ctx, state)
      }
      renderTasksHub(container, ctx, state, opts)
    })
    return btn
  }

  segmented.append(
    makePaneTab('tasks', 'Tasks', 'tasks'),
    makePaneTab('projects', 'Projects', 'projects'),
    makePaneTab('legacy', 'Logseq TODOs', 'inbox', { isLegacy: true })
  )

  const actions = doc.createElement('div')
  actions.className = 'latm-hub-actions'

  const paneActions = doc.createElement('div')
  paneActions.className = 'latm-hub-pane-actions'

  const settingsBtn = doc.createElement('button')
  settingsBtn.type = 'button'
  settingsBtn.setAttribute('data-latm-open-settings', 'true')
  settingsBtn.className = 'latm-icon-btn latm-hub-icon-action forbid-edit'
  settingsBtn.title = 'Workflow & Status Settings'
  settingsBtn.setAttribute('aria-label', 'Workflow & Status Settings')
  settingsBtn.appendChild(createUiIcon(doc, 'gear', 14))
  settingsBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  settingsBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openSettingsDrawer()
  })

  const createBtn = doc.createElement('button')
  createBtn.type = 'button'
  createBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  createBtn.appendChild(createUiIcon(doc, 'plus', 13))
  const createTxt = doc.createElement('span')
  createTxt.textContent = state.activePane === 'projects' ? 'New Project' : 'New Task'
  createBtn.appendChild(createTxt)
  createBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  createBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (state.activePane === 'projects') {
      const activeProjTab = normalizeStatusGroupTab('project', state.projectPreset, settings)
      const defaultProjTab = getDefaultStatusGroupTab('project', settings)
      const projStatusDefault =
        activeProjTab !== ALL_STATUS_GROUP_TAB && activeProjTab !== defaultProjTab
          ? getPrimaryStatusForGroup('project', activeProjTab, settings)
          : undefined
      ctx.openCreateProjectModal(projStatusDefault ? { status: projStatusDefault } : undefined)
    } else {
      const activeTaskTab = normalizeStatusGroupTab('task', state.preset, settings)
      const defaults =
        state.activePane === 'tasks'
          ? deriveTaskDefaultsFromFilter(state.filter, settings, {
              preset: activeTaskTab,
              projects: store.getAllProjects(),
              dateFormat: store.dateFormat,
            })
          : undefined
      ctx.openCreateTaskModal(defaults && Object.keys(defaults).length > 0 ? defaults : undefined)
    }
  })

  actions.append(paneActions, settingsBtn, createBtn)
  topbar.appendChild(segmented)
  const qaBadge = createQaBuildBadge(doc, QA_BUILD_INFO)
  if (qaBadge) topbar.appendChild(qaBadge)
  topbar.appendChild(actions)
  shell.appendChild(topbar)

  // ---------------------------------------------------------------------------
  // 2. Pane-specific Sub-toolbar + Filter Strip + Body
  // ---------------------------------------------------------------------------
  let viewsBar: SavedViewsBarHandle | null = null
  if (state.activePane === 'tasks') {
    viewsBar = renderTasksPane(shell, container, paneActions, ctx, state, opts)
  } else if (state.activePane === 'projects') {
    viewsBar = renderProjectsPane(shell, container, paneActions, ctx, state, opts)
  } else {
    renderLegacyPane(shell, container, paneActions, ctx, state, opts)
  }

  hub.appendChild(shell)
  applyRowHeights(hub, rowLayout)
  container.appendChild(hub)
  restoreScrollAnchor(container, rowLayout)
  flushPendingKeyboardGrabFocus(container)

  if (viewsBar) {
    viewsBar.syncLayout()
    const raf = (doc.defaultView || globalThis).requestAnimationFrame
    if (typeof raf === 'function') {
      const bar = viewsBar
      raf(() => {
        if (bar.el.isConnected) bar.syncLayout()
      })
    }
  }
}

// =============================================================================
// Tasks Pane
// =============================================================================
function renderTasksPane(
  shell: HTMLElement,
  hubContainer: HTMLElement,
  paneActions: HTMLElement,
  ctx: UiContext,
  state: TasksHubState,
  opts?: { onLegacyCountChanged?: (count: number) => void }
): SavedViewsBarHandle {
  const { doc, store } = ctx
  const settings = store.settings
  clearViewsBarCleanup(hubContainer)
  const allTasks = store.getAllTasks()
  state.preset = normalizeStatusGroupTab('task', state.preset, settings)
  state.taskViewMode = normalizeTaskViewMode(state.taskViewMode)
  if (!state.selectedTasks) state.selectedTasks = new Set<string>()
  if (!state.selectionAnchor) state.selectionAnchor = { current: null }

  const savedViews = settings.savedViews ?? []
  const activeView = state.activeViewId
    ? savedViews.find((v) => v.id === state.activeViewId) ?? null
    : null
  if (state.activeViewId && !activeView) {
    state.activeViewId = null
  }
  if (!activeView) {
    const prevSync = syncedPresetSortState.get(state)
    const presetEntry = settings.viewSorts?.[presetViewSortKey(state.preset)]
    const presetChanged = prevSync !== undefined && prevSync.preset !== state.preset
    const settingsChanged = prevSync !== undefined && prevSync.viewSorts !== settings.viewSorts
    if (presetChanged || settingsChanged || (!prevSync && presetEntry)) {
      const presetCfg = presetEntry ?? DEFAULT_VIEW_SORT
      state.filter.sortBy = presetCfg.sortBy
      state.filter.sortDir = presetCfg.sortDir
    }
    syncedPresetSortState.set(state, {
      preset: state.preset,
      viewSorts: settings.viewSorts,
    })
  }
  const tabCounts = computeStatusGroupTabCounts('task', allTasks, settings)
  const tasksTemp = state.tempView?.pane === 'tasks' ? state.tempView : null

  const subbar = doc.createElement('div')
  subbar.className = 'latm-hub-subbar latm-hub-subbar-tasks'

  // Left: Core status-group tabs (default: Active | Backlog | Closed | All)
  const presetBar = doc.createElement('div')
  presetBar.className = 'latm-preset-tabs latm-core-tabs'
  const presetCountEls = new Map<StatusGroupTab, HTMLElement>()
  const presets: Array<{ key: StatusGroupTab; label: string; count: number }> = [
    ...settings.taskStatusGroups.map((g) => ({
      key: g.id,
      label: g.name,
      count: tabCounts[g.id] ?? 0,
    })),
    {
      key: ALL_STATUS_GROUP_TAB,
      label: 'All',
      count: tabCounts[ALL_STATUS_GROUP_TAB] ?? 0,
    },
  ]
  for (const p of presets) {
    const isPresetActive = !activeView && !tasksTemp && state.preset === p.key
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-preset', p.key)
    btn.className = `latm-preset-tab forbid-edit ${isPresetActive ? 'latm-preset-tab-active' : ''}`
    const lbl = doc.createElement('span')
    lbl.textContent = p.label
    const cnt = doc.createElement('span')
    cnt.className = 'latm-preset-count latm-tabular-nums'
    cnt.textContent = String(p.count)
    presetCountEls.set(p.key, cnt)
    btn.append(lbl, cnt)
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      // Leaving a temporary view (F1.6) drops it like leaving a saved view.
      const leavingTemp = releaseHubTempViewForPane(state, 'tasks')
      if (activeView || leavingTemp) {
        state.activeViewId = null
        state.searchExpanded = false
        clearTaskFilters(state.filter)
        state.preset = p.key
        const nextPresetSort = getPresetSortConfig(settings, p.key)
        state.filter.sortBy = nextPresetSort.sortBy
        state.filter.sortDir = nextPresetSort.sortDir
        state.selectedTasks?.clear()
        if (state.selectionAnchor) state.selectionAnchor.current = null
        closeActiveHubPopover()
        persistHubViewState(ctx, state)
        renderTasksHub(hubContainer, ctx, state, opts)
        return
      }
      if (state.preset === p.key) return
      state.preset = p.key
      const nextPresetSort = getPresetSortConfig(settings, p.key)
      state.filter.sortBy = nextPresetSort.sortBy
      state.filter.sortDir = nextPresetSort.sortDir
      state.selectedTasks?.clear()
      if (state.selectionAnchor) state.selectionAnchor.current = null
      closeActiveHubPopover()
      persistHubViewState(ctx, state)
      renderTasksHub(hubContainer, ctx, state, opts)
    })
    presetBar.appendChild(btn)
  }

  // Always show separator between core views and custom views
  const divider = doc.createElement('span')
  divider.className = 'latm-preset-divider'
  divider.setAttribute('aria-hidden', 'true')

  // Right: Notion-style saved views bar with "N more..." overflow + "+ Save View"
  const viewsBar = createSavedViewsBar({
    doc,
    views: savedViews,
    activeViewId: activeView?.id ?? null,
    isActiveViewDirty: activeView ? isSavedViewModified(activeView, toTaskViewSnapshot(state), settings) : false,
    // Latest tasks (not this render's): `updateCounts` re-reads it after an in-place patch.
    getViewCount: (view) =>
      countTasksForStatusGroupTab(
        store.getAllTasks(),
        view.preset,
        view.filter,
        settings,
        store.projectsByLower,
        undefined,
        store.dateFormat
      ),
    describeCurrentState: () => describeCurrentViewSummary(state, settings),
    hasDuplicateName: (candidate, excludeId) =>
      hasDuplicateSavedViewName(ctx.store.settings.savedViews ?? [], candidate, excludeId),
    onSelectView: (view) => {
      releaseHubTempViewForPane(state, 'tasks')
      const applied = applySavedViewToState(view, settings)
      state.activeViewId = view.id
      state.preset = applied.preset
      state.taskViewMode = normalizeTaskViewMode(applied.viewMode)
      state.filter = applied.filter
      state.showSubtasks = applied.showSubtasks
      state.showClosedSubtasks = applied.showClosedSubtasks
      state.searchExpanded = applied.filter.search.length > 0
      state.selectedTasks?.clear()
      if (state.selectionAnchor) state.selectionAnchor.current = null
      closeActiveHubPopover()
      persistHubViewState(ctx, state)
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    onCreateView: (trimmedName) => {
      const latest = ctx.store.settings.savedViews ?? []
      releaseHubTempViewForPane(state, 'tasks')
      const created = createSavedViewFromState(trimmedName, toTaskViewSnapshot(state), latest)
      const nextViews = upsertSavedView(latest, created)
      persistSavedViews(ctx, nextViews)
      state.activeViewId = created.id
      persistHubViewState(ctx, state)
      ctx.showToast(`Saved view "${created.name}"`, 'success')
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    onRenameView: (view, trimmedName) => {
      const latest = ctx.store.settings.savedViews ?? []
      const nextViews = renameSavedView(latest, view.id, trimmedName)
      persistSavedViews(ctx, nextViews)
      ctx.showToast(`Renamed view to "${trimmedName}"`, 'success')
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    onDuplicateView: (view) => {
      const latest = ctx.store.settings.savedViews ?? []
      releaseHubTempViewForPane(state, 'tasks')
      const { views: nextViews, duplicated } = duplicateSavedView(latest, view.id)
      if (!duplicated) return null
      persistSavedViews(ctx, nextViews)
      const applied = applySavedViewToState(duplicated, settings)
      state.activeViewId = duplicated.id
      state.preset = applied.preset
      state.taskViewMode = normalizeTaskViewMode(applied.viewMode)
      state.filter = applied.filter
      state.showSubtasks = applied.showSubtasks
      state.showClosedSubtasks = applied.showClosedSubtasks
      state.searchExpanded = applied.filter.search.length > 0
      state.selectedTasks?.clear()
      if (state.selectionAnchor) state.selectionAnchor.current = null
      persistHubViewState(ctx, state)
      ctx.showToast(`Duplicated view "${duplicated.name}"`, 'success')
      renderTasksHub(hubContainer, ctx, state, opts)
      return duplicated
    },
    onDeleteView: (view) => {
      const latest = ctx.store.settings.savedViews ?? []
      const nextViews = deleteSavedView(latest, view.id)
      if (state.activeViewId === view.id) {
        state.activeViewId = null
      }
      persistSavedViews(ctx, nextViews)
      persistHubViewState(ctx, state)
      ctx.showToast(`Deleted view "${view.name}"`, 'info')
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    openPopover: openAnchoredHubPopover,
    openSubPopover: openHubSubPopover,
    closeSubPopover: closeActiveHubSubPopover,
  })
  viewsBarCleanups.set(hubContainer, () => viewsBar.destroy())

  const controls = doc.createElement('div')
  controls.className = 'latm-subbar-controls'

  const viewToggle = doc.createElement('div')
  viewToggle.className = 'latm-view-toggle'

  const taskListBtn = doc.createElement('button')
  taskListBtn.type = 'button'
  taskListBtn.setAttribute('data-latm-task-view', 'list')
  taskListBtn.title = 'List view'
  taskListBtn.setAttribute('aria-label', 'List view')
  taskListBtn.className = `latm-view-toggle-btn forbid-edit ${state.taskViewMode === 'list' ? 'latm-view-toggle-btn-active' : ''}`
  taskListBtn.appendChild(createUiIcon(doc, 'list', 13))

  const taskTableBtn = doc.createElement('button')
  taskTableBtn.type = 'button'
  taskTableBtn.setAttribute('data-latm-task-view', 'table')
  taskTableBtn.title = 'Table view'
  taskTableBtn.setAttribute('aria-label', 'Table view')
  taskTableBtn.className = `latm-view-toggle-btn forbid-edit ${state.taskViewMode === 'table' ? 'latm-view-toggle-btn-active' : ''}`
  taskTableBtn.appendChild(createUiIcon(doc, 'table', 13))

  viewToggle.append(taskListBtn, taskTableBtn)
  controls.append(viewToggle)

  if (tasksTemp) {
    const tempCount = countTasksForStatusGroupTab(
      allTasks,
      ALL_STATUS_GROUP_TAB,
      state.filter,
      settings,
      store.projectsByLower,
      undefined,
      store.dateFormat
    )
    presetBar.appendChild(
      createTempViewTab(doc, tasksTemp, tempCount, () => {
        dismissHubTempView(state)
        closeActiveHubPopover()
        renderTasksHub(hubContainer, ctx, state, opts)
      })
    )
  }
  subbar.append(presetBar, divider, viewsBar.el, controls)
  shell.appendChild(subbar)

  // Topbar icon actions: Search (inflates input) + Filter + Display
  const filterBtn = doc.createElement('button')
  filterBtn.type = 'button'
  filterBtn.setAttribute('data-latm-open-filter', 'true')
  filterBtn.setAttribute('aria-expanded', 'false')
  filterBtn.className = 'latm-icon-btn latm-hub-icon-action forbid-edit'
  filterBtn.title = 'Filter tasks'
  filterBtn.setAttribute('aria-label', 'Filter tasks')
  filterBtn.appendChild(createUiIcon(doc, 'filter', 14))
  const filterBadge = doc.createElement('span')
  filterBadge.className = 'latm-icon-action-badge latm-tabular-nums'
  filterBadge.style.display = 'none'
  filterBtn.appendChild(filterBadge)

  const displayBtn = doc.createElement('button')
  displayBtn.type = 'button'
  displayBtn.setAttribute('data-latm-open-display', 'true')
  displayBtn.setAttribute('aria-expanded', 'false')
  displayBtn.className = 'latm-icon-btn latm-hub-icon-action forbid-edit'
  displayBtn.title = 'Display options'
  displayBtn.setAttribute('aria-label', 'Display options')
  displayBtn.appendChild(createUiIcon(doc, 'sliders', 14))
  const displaySortDot = doc.createElement('span')
  displaySortDot.className = 'latm-icon-action-dot'
  displaySortDot.setAttribute('data-latm-display-sort-indicator', 'true')
  displaySortDot.style.display = 'none'
  displayBtn.appendChild(displaySortDot)

  const searchCtrl = createTopbarSearchControl(doc, hubContainer, {
    value: state.filter.search,
    placeholder: 'Search tasks...',
    ariaLabel: 'Search tasks',
    expanded: Boolean(state.searchExpanded),
    onExpandedChange: (exp) => {
      state.searchExpanded = exp
    },
    onInput: (val) => {
      state.filter.search = val
      renderTaskListBody()
    },
  })

  paneActions.append(searchCtrl.el, filterBtn, displayBtn)

  const chipsStrip = doc.createElement('div')
  chipsStrip.className = 'latm-hub-filters-strip'
  shell.appendChild(chipsStrip)

  const conflicts = store.getDuplicateTicketConflicts()
  if (conflicts.length > 0) {
    const conflictBanner = doc.createElement('div')
    conflictBanner.className = 'latm-conflict-banner forbid-edit'
    conflictBanner.setAttribute('data-latm-mount', 'conflict-banner')

    const first = conflicts[0]
    const dup = first.duplicates[0]
    const msg = doc.createElement('span')
    msg.className = 'latm-conflict-banner-text'
    msg.textContent =
      conflicts.length === 1
        ? `Duplicate ID ${first.ticketId}: "${first.canonical.title}" and "${dup.title || dup.originalName}"`
        : `${conflicts.length} duplicate ticket IDs detected (starting with ${first.ticketId})`

    const resolveBtn = doc.createElement('button')
    resolveBtn.type = 'button'
    resolveBtn.className = 'latm-btn latm-btn-primary forbid-edit'
    resolveBtn.textContent = 'Resolve'
    resolveBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    resolveBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openTicketConflictModal({
        ticketId: first.ticketId,
        canonical: first.canonical,
        duplicate: {
          entityType: dup.entityType,
          ticketId: dup.ticketId,
          numericId: dup.numericId,
          title: dup.title,
          originalName: dup.originalName,
          lowerName: dup.lowerName,
        },
        reason: dup.title.trim() ? 'non-empty-duplicate' : 'empty-title',
      })
    })

    conflictBanner.append(msg, resolveBtn)
    shell.appendChild(conflictBanner)
  }

  const listBody = doc.createElement('div')
  listBody.className = 'latm-hub-body'
  shell.appendChild(listBody)
  bindHubGroupScrollSync(
    hubContainer,
    'tasks',
    listBody,
    () => normalizeTaskViewMode(state.taskViewMode) === 'table' && state.filter.groupBy !== 'none'
  )

  const updateFilterButtonLabel = () => {
    const n = countActiveFilters(state.filter, store.settings.customProperties)
    filterBadge.textContent = n > 0 ? String(n) : ''
    filterBadge.style.display = n > 0 ? 'inline-flex' : 'none'
    filterBtn.title = n > 0 ? `Filter tasks (${n} active)` : 'Filter tasks'
    filterBtn.classList.toggle('latm-hub-icon-action-active', n > 0)
  }

  const updateDisplayButtonLabel = () => {
    const hasSort = state.filter.sortBy !== 'custom'
    displaySortDot.style.display = hasSort ? 'inline-block' : 'none'
    displayBtn.classList.toggle('latm-hub-icon-action-active', hasSort)
    const label = hasSort
      ? `Display options (Sort: ${formatSortChipLabel(state.filter.sortBy, state.filter.sortDir, store.settings.customProperties)})`
      : 'Display options'
    displayBtn.title = label
    displayBtn.setAttribute('aria-label', label)
  }

  /**
   * The grouped-list options for the current state and store data: used by full list renders
   * and by the in-place patch (S6.7), which must see exactly what a full render would.
   */
  const buildListOptions = (activeTaskViewMode: TaskViewMode): GroupedListOptions => {
    const activeGroupDef =
      state.preset === ALL_STATUS_GROUP_TAB
        ? null
        : settings.taskStatusGroups.find((g) => g.id === state.preset) ?? null
    const includesClosed =
      state.preset === ALL_STATUS_GROUP_TAB || Boolean(activeGroupDef?.isClosed)

    const { tasks, primaryLowerNames } = filterTasksForHierarchicalTab(
      store.getAllTasks(),
      state.preset,
      state.filter,
      settings,
      {
        projectsByLower: store.projectsByLower,
        dateFormat: store.dateFormat,
        showSubtasks: state.showSubtasks !== false,
        showClosedSubtasks: state.showClosedSubtasks === true,
      }
    )
    const projects = filterProjects(
      store.getAllProjects(),
      { ...state.filter, showCompleted: includesClosed || state.showCompletedProjects },
      settings
    )

    const activeTaskTab = normalizeStatusGroupTab('task', state.preset, settings)
    const filterDefaults = deriveTaskDefaultsFromFilter(state.filter, settings, {
      preset: activeTaskTab,
      projects: store.getAllProjects(),
      dateFormat: store.dateFormat,
    })

    return {
      groupBy: state.filter.groupBy,
      viewMode: activeTaskViewMode,
      tasks,
      projects,
      search: state.filter.search,
      showCompleted: includesClosed,
      showSubtasks: state.showSubtasks,
      primaryLowerNames,
      activeSortBy: state.filter.sortBy,
      filterDefaults,
      emptyMessage:
        store.isInitialLoading && store.getAllTasks().length === 0
          ? 'Loading tasks…'
          : undefined,
      hideUnassignedIfEmpty:
        state.filter.projects.length > 0 && !state.filter.projects.includes('__unassigned__'),
      collapsedGroups: state.collapsedGroups,
      expandedSubtasks: state.expandedSubtasks,
      selectedTasks: state.selectedTasks,
      selectionAnchor: state.selectionAnchor,
      dismissSelectionOnOutsideClick: true,
      selectRowsOnClickWhenSelecting: true,
      onReorderTasks: (req) => {
        void handleTaskListReorder({
          ctx,
          groupBy: state.filter.groupBy,
          sortBy: state.filter.sortBy,
          sortDir: state.filter.sortDir,
          visibleTasks: tasks,
          primaryLowerNames,
          projects,
          search: state.filter.search,
          showSubtasks: state.showSubtasks,
          hideUnassignedIfEmpty:
            state.filter.projects.length > 0 && !state.filter.projects.includes('__unassigned__'),
          collapsedGroups: state.collapsedGroups,
          expandedSubtasks: state.expandedSubtasks,
          req,
          selectedTasks: state.selectedTasks!,
          selectionAnchor: state.selectionAnchor!,
          onApplyCustomSort: () => {
            state.filter.sortBy = 'custom'
            state.filter.sortDir = 'asc'
            if (activeView) {
              persistActiveSavedViewCustomSort(ctx, activeView)
            } else {
              persistPresetSortConfig(ctx, state.preset, { sortBy: 'custom', sortDir: 'asc' })
            }
            persistHubViewState(ctx, state)
            if (listBody.isConnected) renderTaskListBody()
          },
        })
      },
    }
  }

  /** Removing the temp view's last filter closes it like its × (re-renders the Hub). */
  const dismissTasksTempViewIfUnfiltered = (): boolean => {
    if (!dismissHubTempViewIfUnfiltered(state, 'tasks', store.settings.customProperties)) return false
    closeActiveHubPopover()
    renderTasksHub(hubContainer, ctx, state, opts)
    return true
  }

  const renderTaskListBody = () => {
    const activeTaskViewMode = normalizeTaskViewMode(state.taskViewMode)
    state.taskViewMode = activeTaskViewMode
    taskListBtn.classList.toggle('latm-view-toggle-btn-active', activeTaskViewMode === 'list')
    taskTableBtn.classList.toggle('latm-view-toggle-btn-active', activeTaskViewMode === 'table')
    updateFilterButtonLabel()
    updateDisplayButtonLabel()

    // Active filter chips
    chipsStrip.textContent = ''
    const addChip = (label: string, onRemove: () => void) => {
      const chip = doc.createElement('span')
      chip.className = 'latm-filter-chip'
      const txt = doc.createElement('span')
      txt.textContent = label
      const rm = doc.createElement('button')
      rm.type = 'button'
      rm.className = 'latm-filter-chip-remove forbid-edit'
      rm.setAttribute('aria-label', `Remove ${label}`)
      rm.appendChild(createUiIcon(doc, 'close', 10))
      rm.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      rm.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        onRemove()
        if (dismissTasksTempViewIfUnfiltered()) return
        persistHubViewState(ctx, state)
        if (listBody.isConnected) renderTaskListBody()
      })
      chip.append(txt, rm)
      chipsStrip.appendChild(chip)
    }

    ;state.filter.statusGroups.forEach((gid) => {
      const grp = settings.taskStatusGroups.find((g) => g.id === gid)
      addChip(`Group: ${grp ? grp.name : gid}`, () => {
        state.filter.statusGroups = state.filter.statusGroups.filter((x) => x !== gid)
      })
    })
    state.filter.statuses.forEach((st) =>
      addChip(`Status: ${st}`, () => {
        state.filter.statuses = state.filter.statuses.filter((x) => x !== st)
      })
    )
    state.filter.priorities.forEach((pr) =>
      addChip(`Priority: ${pr}`, () => {
        state.filter.priorities = state.filter.priorities.filter((x) => x !== pr)
      })
    )
    state.filter.labels.forEach((lb) =>
      addChip(`Label: ${lb}`, () => {
        state.filter.labels = state.filter.labels.filter((x) => x !== lb)
      })
    )
    state.filter.projects.forEach((pj) => {
      // Entries are immutable `P-N` ticket IDs, so the chip shows the project's
      // current title after a rename.
      const proj =
        pj === '__unassigned__'
          ? null
          : (store.getEntitiesByTicketId(pj).find((e): e is ProjectRecord => e.entityType === 'project') ??
            null)
      const label =
        pj === '__unassigned__' ? 'No Project' : proj ? `${proj.ticketId} ${proj.title}` : pj
      addChip(`Project: ${label}`, () => {
        state.filter.projects = state.filter.projects.filter((x) => x !== pj)
      })
    })
    state.filter.dueStates.forEach((du) =>
      addChip(`Due: ${du}`, () => {
        state.filter.dueStates = state.filter.dueStates.filter((x) => x !== du)
      })
    )
    forEachCustomFilterChip(state.filter, store.settings.customProperties, 'task', addChip)
    if (state.filter.sortBy !== 'custom') {
      addChip(`Sort: ${formatSortChipLabel(state.filter.sortBy, state.filter.sortDir, store.settings.customProperties)}`, () => {
        state.filter.sortBy = 'custom'
        state.filter.sortDir = 'asc'
        if (!activeView) {
          persistPresetSortConfig(ctx, state.preset, {
            sortBy: 'custom',
            sortDir: 'asc',
          })
        }
      })
    }

    if (chipsStrip.childElementCount > 0) {
      const clearBtn = doc.createElement('button')
      clearBtn.type = 'button'
      clearBtn.className = 'latm-clear-filters-btn forbid-edit'
      clearBtn.textContent = 'Clear'
      clearBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      clearBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        clearTaskFieldFilters(state.filter)
        if (state.filter.sortBy !== 'custom') {
          state.filter.sortBy = 'custom'
          state.filter.sortDir = 'asc'
          if (!activeView) {
            persistPresetSortConfig(ctx, state.preset, {
              sortBy: 'custom',
              sortDir: 'asc',
            })
          }
        }
        if (dismissTasksTempViewIfUnfiltered()) return
        persistHubViewState(ctx, state)
        if (listBody.isConnected) renderTaskListBody()
      })
      chipsStrip.appendChild(clearBtn)
    }

    const isDirty = activeView
      ? isSavedViewModified(activeView, toTaskViewSnapshot(state), settings)
      : false
    viewsBar.getActiveTabEl()?.classList.toggle('latm-view-tab-dirty', isDirty)

    const hasUnsavedFiltersOrSearch =
      countActiveFilters(state.filter, store.settings.customProperties) > 0 ||
      state.filter.search.trim().length > 0 ||
      state.filter.sortBy !== 'custom'

    if ((activeView && isDirty) || (!activeView && hasUnsavedFiltersOrSearch)) {
      const viewStripActions = doc.createElement('div')
      viewStripActions.className = 'latm-view-strip-actions'

      if (activeView) {
        const updateBtn = doc.createElement('button')
        updateBtn.type = 'button'
        updateBtn.setAttribute('data-latm-update-view-btn', 'true')
        updateBtn.className = 'latm-view-action-btn latm-view-action-btn-primary forbid-edit'
        updateBtn.textContent = 'Update view'
        updateBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        updateBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          const updated = createSavedViewFromState(
            activeView.name,
            toTaskViewSnapshot(state),
            savedViews,
            activeView.id
          )
          const nextViews = upsertSavedView(savedViews, updated)
          persistSavedViews(ctx, nextViews)
          persistHubViewState(ctx, state)
          ctx.showToast(`Updated view "${activeView.name}"`, 'success')
          renderTasksHub(hubContainer, ctx, state, opts)
        })

        const saveAsNewBtn = doc.createElement('button')
        saveAsNewBtn.type = 'button'
        saveAsNewBtn.setAttribute('data-latm-save-as-new-view-btn', 'true')
        saveAsNewBtn.className = 'latm-view-action-btn forbid-edit'
        saveAsNewBtn.textContent = 'Save as new'
        saveAsNewBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        saveAsNewBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          viewsBar.openCreateViewPopover(saveAsNewBtn)
        })

        const resetBtn = doc.createElement('button')
        resetBtn.type = 'button'
        resetBtn.setAttribute('data-latm-reset-view-btn', 'true')
        resetBtn.className = 'latm-view-action-btn forbid-edit'
        resetBtn.textContent = 'Reset'
        resetBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        resetBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          const restored = applySavedViewToState(activeView, settings)
          state.preset = restored.preset
          state.taskViewMode = normalizeTaskViewMode(restored.viewMode)
          state.filter = restored.filter
          state.showSubtasks = restored.showSubtasks
          state.showClosedSubtasks = restored.showClosedSubtasks
          state.searchExpanded = state.filter.search.length > 0
          searchCtrl.setValue(state.filter.search)
          persistHubViewState(ctx, state)
          renderTasksHub(hubContainer, ctx, state, opts)
        })

        viewStripActions.append(updateBtn, saveAsNewBtn, resetBtn)
      } else {
        const saveViewBtn = doc.createElement('button')
        saveViewBtn.type = 'button'
        saveViewBtn.setAttribute('data-latm-save-view-btn', 'true')
        saveViewBtn.className = 'latm-view-action-btn latm-view-action-btn-primary forbid-edit'
        saveViewBtn.textContent = 'Save view'
        saveViewBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        saveViewBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          viewsBar.openCreateViewPopover(saveViewBtn)
        })
        viewStripActions.appendChild(saveViewBtn)
      }

      chipsStrip.appendChild(viewStripActions)
    }

    chipsStrip.style.display = chipsStrip.childElementCount > 0 ? 'flex' : 'none'

    renderGroupedList(listBody, ctx, buildListOptions(activeTaskViewMode))
  }

  taskListBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  taskListBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (state.taskViewMode === 'list') return
    state.taskViewMode = 'list'
    persistHubViewState(ctx, state)
    renderTaskListBody()
  })

  taskTableBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  taskTableBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (state.taskViewMode === 'table') return
    state.taskViewMode = 'table'
    persistHubViewState(ctx, state)
    renderTaskListBody()
  })

  filterBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  filterBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openTasksFilterPopover(doc, filterBtn, ctx, state, () => {
      // Unchecking the temp view's last filter (or Clear all) closes it and this popover.
      if (dismissTasksTempViewIfUnfiltered()) return
      persistHubViewState(ctx, state)
      if (listBody.isConnected) renderTaskListBody()
    })
  })

  displayBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  displayBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openTasksDisplayPopover(doc, displayBtn, ctx, state, Boolean(activeView), () => {
      persistHubViewState(ctx, state)
      if (listBody.isConnected) renderTaskListBody()
    })
  })

  renderTaskListBody()

  tasksPanePatchers.set(hubContainer, (change) => {
    if (!listBody.isConnected) return false
    const viewMode = normalizeTaskViewMode(state.taskViewMode)
    if (!patchGroupedList(listBody, buildListOptions(viewMode), change)) return false
    const counts = computeStatusGroupTabCounts('task', store.getAllTasks(), settings)
    let presetCountsChanged = false
    for (const [key, el] of presetCountEls) {
      const text = String(counts[key] ?? 0)
      if (el.textContent === text) continue
      el.textContent = text
      presetCountsChanged = true
    }
    viewsBar.updateCounts()
    // Wider/narrower status tabs change the room left for the saved-view tabs.
    if (presetCountsChanged) viewsBar.syncLayout()
    return true
  })
  return viewsBar
}

function openTasksFilterPopover(
  doc: Document,
  anchorBtn: HTMLElement,
  ctx: UiContext,
  state: TasksHubState,
  onChanged: () => void
): void {
  const { store } = ctx
  const settings = store.settings

  const renderPopoverBody = (pop: HTMLDivElement, close: () => void) => {
    const restoreScroll = keepPopoverScroll(pop)
    pop.textContent = ''

    const hdr = doc.createElement('div')
    hdr.className = 'latm-popover-header latm-popover-header-row'
    const hdrTitle = doc.createElement('span')
    hdrTitle.textContent = 'Filter Tasks'
    const clearAll = doc.createElement('button')
    clearAll.type = 'button'
    clearAll.className = 'latm-link-btn forbid-edit'
    clearAll.textContent = 'Clear all'
    clearAll.addEventListener('click', () => {
      clearTaskFieldFilters(state.filter)
      onChanged()
      close()
    })
    hdr.append(hdrTitle, clearAll)
    pop.appendChild(hdr)

    const body = doc.createElement('div')
    body.className = 'latm-hub-pop-body'

    // 1. Project section
    const projSec = doc.createElement('div')
    projSec.className = 'latm-hub-pop-section'
    const projTitle = doc.createElement('div')
    projTitle.className = 'latm-hub-pop-label'
    projTitle.textContent = 'Project'
    projSec.appendChild(projTitle)

    const projList = doc.createElement('div')
    projList.className = 'latm-hub-pop-checks'
    for (const proj of store.getAllProjects()) {
      const lbl = doc.createElement('label')
      lbl.className = 'latm-hub-pop-check-row'
      const chk = doc.createElement('input')
      chk.type = 'checkbox'
      // Store the immutable ticket ID (not the renameable page name).
      const isThisProject = (entry: string) => entry.toUpperCase() === proj.ticketId
      chk.checked = state.filter.projects.some(isThisProject)
      chk.addEventListener('change', () => {
        const rest = state.filter.projects.filter((entry) => !isThisProject(entry))
        state.filter.projects = chk.checked ? [...rest, proj.ticketId] : rest
        onChanged()
      })
      const idSpan = createTicketColumn(doc, proj.ticketId)
      const nameSpan = doc.createElement('span')
      nameSpan.className = 'latm-truncate'
      nameSpan.textContent = proj.title
      lbl.append(chk, idSpan, nameSpan)
      projList.appendChild(lbl)
    }

    const unLbl = doc.createElement('label')
    unLbl.className = 'latm-hub-pop-check-row'
    const unChk = doc.createElement('input')
    unChk.type = 'checkbox'
    unChk.checked = state.filter.projects.includes('__unassigned__')
    unChk.addEventListener('change', () => {
      state.filter.projects = toggleInArray(state.filter.projects, '__unassigned__')
      onChanged()
    })
    const unTxt = doc.createElement('span')
    unTxt.textContent = 'No Project (Standalone)'
    unLbl.append(unChk, unTxt)
    projList.appendChild(unLbl)
    syncTicketColumnWidth(projList)
    projSec.appendChild(projList)
    body.appendChild(projSec)

    // 2. Priority section
    const prioSec = doc.createElement('div')
    prioSec.className = 'latm-hub-pop-section'
    const prioTitle = doc.createElement('div')
    prioTitle.className = 'latm-hub-pop-label'
    prioTitle.textContent = 'Priority'
    prioSec.appendChild(prioTitle)

    const prioWrap = doc.createElement('div')
    prioWrap.className = 'latm-hub-pop-pills'
    for (const p of [...PRIORITY_ORDER, 'None' as const]) {
      const active = state.filter.priorities.includes(p)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.appendChild(createPriorityIcon(doc, p === 'None' ? null : p, 11))
      const txt = doc.createElement('span')
      txt.textContent = p
      btn.appendChild(txt)
      btn.addEventListener('click', () => {
        state.filter.priorities = toggleInArray(state.filter.priorities, p)
        onChanged()
        renderPopoverBody(pop, close)
      })
      prioWrap.appendChild(btn)
    }
    prioSec.appendChild(prioWrap)
    body.appendChild(prioSec)

    // 3. Status Group section
    const sgSec = doc.createElement('div')
    sgSec.className = 'latm-hub-pop-section'
    const sgTitle = doc.createElement('div')
    sgTitle.className = 'latm-hub-pop-label'
    sgTitle.textContent = 'Status Group'
    sgSec.appendChild(sgTitle)

    const sgWrap = doc.createElement('div')
    sgWrap.className = 'latm-hub-pop-pills'
    for (const grp of SETTINGS_STATUS_GROUP_ORDER) {
      const active = state.filter.statusGroups.includes(grp.id)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-latm-filter-group', grp.id)
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.textContent = grp.name
      btn.addEventListener('click', () => {
        state.filter.statusGroups = toggleInArray(state.filter.statusGroups, grp.id)
        onChanged()
        renderPopoverBody(pop, close)
      })
      sgWrap.appendChild(btn)
    }
    sgSec.appendChild(sgWrap)
    body.appendChild(sgSec)

    // 4. Status section
    const stSec = doc.createElement('div')
    stSec.className = 'latm-hub-pop-section'
    const stTitle = doc.createElement('div')
    stTitle.className = 'latm-hub-pop-label'
    stTitle.textContent = 'Status'
    stSec.appendChild(stTitle)

    const stWrap = doc.createElement('div')
    stWrap.className = 'latm-hub-pop-pills'
    for (const st of orderStatusesByGroup(settings.taskStatuses)) {
      const active = state.filter.statuses.includes(st.name)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.appendChild(createStatusIcon(doc, st.icon, st.color, 12))
      const txt = doc.createElement('span')
      txt.textContent = st.name
      btn.appendChild(txt)
      btn.addEventListener('click', () => {
        state.filter.statuses = toggleInArray(state.filter.statuses, st.name)
        onChanged()
        renderPopoverBody(pop, close)
      })
      stWrap.appendChild(btn)
    }
    stSec.appendChild(stWrap)
    body.appendChild(stSec)

    // 4. Due Date section
    const dueSec = doc.createElement('div')
    dueSec.className = 'latm-hub-pop-section'
    const dueTitle = doc.createElement('div')
    dueTitle.className = 'latm-hub-pop-label'
    dueTitle.textContent = 'Due Date'
    dueSec.appendChild(dueTitle)

    const dueWrap = doc.createElement('div')
    dueWrap.className = 'latm-hub-pop-pills'
    const dueOpts: Array<[DueFilter, string]> = [
      ['overdue', 'Overdue'],
      ['today', 'Today'],
      ['upcoming', 'Upcoming'],
      ['none', 'No Due Date'],
    ]
    for (const [val, label] of dueOpts) {
      const active = state.filter.dueStates.includes(val)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.textContent = label
      btn.addEventListener('click', () => {
        state.filter.dueStates = toggleInArray(state.filter.dueStates, val)
        onChanged()
        renderPopoverBody(pop, close)
      })
      dueWrap.appendChild(btn)
    }
    dueSec.appendChild(dueWrap)
    body.appendChild(dueSec)

    // 5. Labels section (when labels exist)
    const allLabels = Array.from(store.allLabels).sort((a, b) => a.localeCompare(b))
    if (allLabels.length > 0) {
      const lblSec = doc.createElement('div')
      lblSec.className = 'latm-hub-pop-section'
      const lblTitle = doc.createElement('div')
      lblTitle.className = 'latm-hub-pop-label'
      lblTitle.textContent = 'Labels'
      lblSec.appendChild(lblTitle)

      const lblWrap = doc.createElement('div')
      lblWrap.className = 'latm-hub-pop-pills'
      for (const lb of allLabels) {
        const active = state.filter.labels.includes(lb)
        const color = getLabelColor(lb, settings.labelColors)
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
        const dot = doc.createElement('span')
        dot.className = 'latm-dot'
        dot.style.backgroundColor = color
        const txt = doc.createElement('span')
        txt.textContent = lb
        btn.append(dot, txt)
        btn.addEventListener('click', () => {
          state.filter.labels = toggleInArray(state.filter.labels, lb)
          onChanged()
          renderPopoverBody(pop, close)
        })
        lblWrap.appendChild(btn)
      }
      lblSec.appendChild(lblWrap)
      body.appendChild(lblSec)
    }

    // 6. Custom property sections (F1.2)
    appendCustomPropertyFilterSections(doc, body, {
      defs: settings.customProperties,
      entityType: 'task',
      entities: store.getAllTasks(),
      filter: state.filter,
      onToggled: () => {
        onChanged()
        renderPopoverBody(pop, close)
      },
    })

    pop.appendChild(body)
    restoreScroll()
  }

  openAnchoredHubPopover(
    doc,
    anchorBtn,
    toAnchorRect(anchorBtn),
    'latm-hub-filter-popover',
    renderPopoverBody,
    '[data-latm-open-filter="true"]'
  )
}

function openTasksDisplayPopover(
  doc: Document,
  anchorBtn: HTMLElement,
  ctx: UiContext,
  state: TasksHubState,
  hasActiveCustomView: boolean,
  onChanged: () => void
): void {
  const renderDisplayBody = (pop: HTMLDivElement, close: () => void) => {
    const restoreScroll = keepPopoverScroll(pop)
    pop.textContent = ''
    const hdr = doc.createElement('div')
    hdr.className = 'latm-popover-header'
    hdr.textContent = 'Display Options'
    pop.appendChild(hdr)

    const body = doc.createElement('div')
    body.className = 'latm-hub-pop-body'

    const layoutSec = doc.createElement('div')
    layoutSec.className = 'latm-hub-pop-section'
    const layoutLbl = doc.createElement('div')
    layoutLbl.className = 'latm-hub-pop-label'
    layoutLbl.textContent = 'Layout'
    layoutSec.appendChild(layoutLbl)

    const layoutGrid = doc.createElement('div')
    layoutGrid.className = 'latm-pop-grid-2'
    const activeTaskLayout = normalizeTaskViewMode(state.taskViewMode)
    for (const [val, label] of [
      ['list', 'List'],
      ['table', 'Table'],
    ] as const) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-latm-task-layout-opt', val)
      btn.className = `latm-pop-grid-btn forbid-edit ${activeTaskLayout === val ? 'latm-pop-grid-btn-active' : ''}`
      btn.textContent = label
      btn.addEventListener('click', () => {
        state.taskViewMode = val
        onChanged()
        close()
      })
      layoutGrid.appendChild(btn)
    }
    layoutSec.appendChild(layoutGrid)
    body.appendChild(layoutSec)

    const groupSec = doc.createElement('div')
    groupSec.className = 'latm-hub-pop-section'
    const groupLbl = doc.createElement('div')
    groupLbl.className = 'latm-hub-pop-label'
    groupLbl.textContent = 'Group by'
    groupSec.appendChild(groupLbl)

    const grid = doc.createElement('div')
    grid.className = 'latm-pop-grid-2'
    const groupChoices: Array<[HubGroupBy, string]> = [
      ['status', 'Status'],
      ['statusGroup', 'Status Group'],
      ['project', 'Project'],
      ['priority', 'Priority'],
      ['none', 'No Grouping'],
    ]
    for (const [val, label] of groupChoices) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-latm-group-opt', val)
      btn.className = `latm-pop-grid-btn forbid-edit ${state.filter.groupBy === val ? 'latm-pop-grid-btn-active' : ''}`
      btn.textContent = label
      btn.addEventListener('click', () => {
        state.filter.groupBy = val
        onChanged()
        close()
      })
      grid.appendChild(btn)
    }
    groupSec.appendChild(grid)
    body.appendChild(groupSec)

    const commitSortChange = (nextSortBy: TaskSortBy, nextSortDir: SortDirection) => {
      state.filter.sortBy = nextSortBy
      state.filter.sortDir = nextSortDir
      if (!hasActiveCustomView) {
        persistPresetSortConfig(ctx, state.preset, { sortBy: nextSortBy, sortDir: nextSortDir })
      }
      onChanged()
      renderDisplayBody(pop, close)
    }

    body.appendChild(
      renderSortOptionsSection(doc, {
        sortBy: state.filter.sortBy,
        sortDir: state.filter.sortDir,
        options: withCustomPropertySortOptions(TASK_SORT_OPTIONS, ctx.store.settings.customProperties, 'task'),
        onSelectSortBy: (nextSortBy) => {
          const nextDir = nextSortBy === 'custom' ? 'asc' : state.filter.sortDir
          commitSortChange(nextSortBy, nextDir)
        },
        onSelectSortDir: (nextDir) => {
          commitSortChange(state.filter.sortBy, nextDir)
        },
        onRemoveSort: () => {
          commitSortChange('custom', 'asc')
        },
      })
    )

    const subRow = doc.createElement('label')
    subRow.className = 'latm-pop-toggle-row'
    const subTxt = doc.createElement('span')
    subTxt.textContent = 'Show nested subtasks'
    const subChk = doc.createElement('input')
    subChk.type = 'checkbox'
    subChk.checked = state.showSubtasks
    subChk.addEventListener('change', () => {
      state.showSubtasks = subChk.checked
      onChanged()
    })
    subRow.append(subTxt, subChk)
    body.appendChild(subRow)

    const closedSubRow = doc.createElement('label')
    closedSubRow.className = 'latm-pop-toggle-row'
    const closedSubTxt = doc.createElement('span')
    closedSubTxt.textContent = 'Show Closed sub-tasks'
    const closedSubChk = doc.createElement('input')
    closedSubChk.type = 'checkbox'
    closedSubChk.setAttribute('data-latm-show-closed-subtasks', 'true')
    closedSubChk.checked = state.showClosedSubtasks === true
    closedSubChk.addEventListener('change', () => {
      state.showClosedSubtasks = closedSubChk.checked
      onChanged()
    })
    closedSubRow.append(closedSubTxt, closedSubChk)
    body.appendChild(closedSubRow)

    pop.appendChild(body)
    restoreScroll()
  }

  openAnchoredHubPopover(
    doc,
    anchorBtn,
    toAnchorRect(anchorBtn),
    'latm-hub-display-popover',
    renderDisplayBody,
    '[data-latm-open-display="true"]'
  )
}

// =============================================================================
// Projects Pane (Linear Classic Table + Card Grid Toggle)
// =============================================================================
function renderProjectsPane(
  shell: HTMLElement,
  hubContainer: HTMLElement,
  paneActions: HTMLElement,
  ctx: UiContext,
  state: TasksHubState,
  opts?: { onLegacyCountChanged?: (count: number) => void }
): SavedViewsBarHandle {
  const { doc, store, mutations } = ctx
  const settings = store.settings
  clearViewsBarCleanup(hubContainer)
  const allProjects = store.getAllProjects()
  state.projectPreset = normalizeStatusGroupTab('project', state.projectPreset, settings)
  state.projectViewMode = normalizeProjectViewMode(state.projectViewMode)
  if (!state.selectedProjects) state.selectedProjects = new Set<string>()
  if (!state.projectSelectionAnchor) state.projectSelectionAnchor = { current: null }
  const clearProjectSelectionState = () => {
    state.selectedProjects?.clear()
    if (state.projectSelectionAnchor) state.projectSelectionAnchor.current = null
  }

  const projectSavedViews = settings.projectSavedViews ?? []
  const activeProjectView = state.activeProjectViewId
    ? projectSavedViews.find((v) => v.id === state.activeProjectViewId) ?? null
    : null
  if (state.activeProjectViewId && !activeProjectView) {
    state.activeProjectViewId = null
  }

  const projectFilter = state.projectFilter
  const projCounts = computeStatusGroupTabCounts('project', allProjects, settings)
  const projectsTemp = state.tempView?.pane === 'projects' ? state.tempView : null

  const subbar = doc.createElement('div')
  subbar.className = 'latm-hub-subbar latm-hub-subbar-tasks'

  // Left: Underline status-group tabs (default: Active | Backlog | Closed | All)
  const presetBar = doc.createElement('div')
  presetBar.className = 'latm-preset-tabs latm-core-tabs'
  const projectTabs: Array<{ key: StatusGroupTab; label: string; count: number }> = [
    ...settings.projectStatusGroups.map((g) => ({
      key: g.id,
      label: g.name,
      count: projCounts[g.id] ?? 0,
    })),
    {
      key: ALL_STATUS_GROUP_TAB,
      label: 'All',
      count: projCounts[ALL_STATUS_GROUP_TAB] ?? 0,
    },
  ]
  for (const tab of projectTabs) {
    const isPresetActive = !activeProjectView && !projectsTemp && state.projectPreset === tab.key
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-project-preset', tab.key)
    btn.className = `latm-preset-tab forbid-edit ${isPresetActive ? 'latm-preset-tab-active' : ''}`
    const lbl = doc.createElement('span')
    lbl.textContent = tab.label
    const cnt = doc.createElement('span')
    cnt.className = 'latm-preset-count latm-tabular-nums'
    cnt.textContent = String(tab.count)
    btn.append(lbl, cnt)
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      const leavingTemp = releaseHubTempViewForPane(state, 'projects')
      if (activeProjectView || leavingTemp) {
        state.activeProjectViewId = null
        state.searchExpanded = false
        clearProjectFilters(projectFilter)
        projectFilter.sortBy = 'default'
        projectFilter.sortDir = 'asc'
        state.projectPreset = tab.key
        clearProjectSelectionState()
        closeActiveHubPopover()
        persistHubViewState(ctx, state)
        renderTasksHub(hubContainer, ctx, state, opts)
        return
      }
      if (state.projectPreset === tab.key) return
      state.projectPreset = tab.key
      clearProjectSelectionState()
      closeActiveHubPopover()
      persistHubViewState(ctx, state)
      renderTasksHub(hubContainer, ctx, state, opts)
    })
    presetBar.appendChild(btn)
  }

  const divider = doc.createElement('span')
  divider.className = 'latm-preset-divider'
  divider.setAttribute('aria-hidden', 'true')

  const isProjectViewSnapshotDirty = (view: ProjectSavedView) =>
    isProjectSavedViewModified(view, {
      preset: state.projectPreset,
      viewMode: state.projectViewMode,
      filter: projectFilter,
    })

  const viewsBar = createSavedViewsBar({
    doc,
    views: projectSavedViews,
    activeViewId: activeProjectView?.id ?? null,
    isActiveViewDirty: activeProjectView ? isProjectViewSnapshotDirty(activeProjectView) : false,
    getViewCount: (view) =>
      countProjectsForStatusGroupTab(
        allProjects,
        view.preset,
        view.filter,
        settings,
        undefined,
        store.dateFormat
      ),
    describeCurrentState: () => describeCurrentProjectViewSummary(state, projectFilter, settings),
    hasDuplicateName: (candidate, excludeId) =>
      hasDuplicateProjectSavedViewName(
        ctx.store.settings.projectSavedViews ?? [],
        candidate,
        excludeId
      ),
    onSelectView: (view) => {
      releaseHubTempViewForPane(state, 'projects')
      const applied = applyProjectSavedViewToState(view)
      state.activeProjectViewId = view.id
      state.projectPreset = applied.preset
      state.projectViewMode = applied.viewMode
      state.projectFilter = applied.filter
      state.searchExpanded = applied.filter.search.length > 0
      clearProjectSelectionState()
      closeActiveHubPopover()
      persistHubViewState(ctx, state)
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    onCreateView: (trimmedName) => {
      const latest = ctx.store.settings.projectSavedViews ?? []
      releaseHubTempViewForPane(state, 'projects')
      const created = createProjectSavedViewFromState(
        trimmedName,
        {
          preset: state.projectPreset,
          viewMode: state.projectViewMode,
          filter: projectFilter,
        },
        latest
      )
      const nextViews = upsertProjectSavedView(latest, created)
      persistProjectSavedViews(ctx, nextViews)
      state.activeProjectViewId = created.id
      persistHubViewState(ctx, state)
      ctx.showToast(`Saved view "${created.name}"`, 'success')
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    onRenameView: (view, trimmedName) => {
      const latest = ctx.store.settings.projectSavedViews ?? []
      const nextViews = renameProjectSavedView(latest, view.id, trimmedName)
      persistProjectSavedViews(ctx, nextViews)
      ctx.showToast(`Renamed view to "${trimmedName}"`, 'success')
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    onDuplicateView: (view) => {
      const latest = ctx.store.settings.projectSavedViews ?? []
      releaseHubTempViewForPane(state, 'projects')
      const { views: nextViews, duplicated } = duplicateProjectSavedView(latest, view.id)
      if (!duplicated) return null
      persistProjectSavedViews(ctx, nextViews)
      const applied = applyProjectSavedViewToState(duplicated)
      state.activeProjectViewId = duplicated.id
      state.projectPreset = applied.preset
      state.projectViewMode = applied.viewMode
      state.projectFilter = applied.filter
      state.searchExpanded = applied.filter.search.length > 0
      clearProjectSelectionState()
      persistHubViewState(ctx, state)
      ctx.showToast(`Duplicated view "${duplicated.name}"`, 'success')
      renderTasksHub(hubContainer, ctx, state, opts)
      return duplicated
    },
    onDeleteView: (view) => {
      const latest = ctx.store.settings.projectSavedViews ?? []
      const nextViews = deleteProjectSavedView(latest, view.id)
      if (state.activeProjectViewId === view.id) {
        state.activeProjectViewId = null
      }
      persistProjectSavedViews(ctx, nextViews)
      persistHubViewState(ctx, state)
      ctx.showToast(`Deleted view "${view.name}"`, 'info')
      renderTasksHub(hubContainer, ctx, state, opts)
    },
    openPopover: openAnchoredHubPopover,
    openSubPopover: openHubSubPopover,
    closeSubPopover: closeActiveHubSubPopover,
  })
  viewsBarCleanups.set(hubContainer, () => viewsBar.destroy())

  const controls = doc.createElement('div')
  controls.className = 'latm-subbar-controls'

  const viewToggle = doc.createElement('div')
  viewToggle.className = 'latm-view-toggle'

  const listBtn = doc.createElement('button')
  listBtn.type = 'button'
  listBtn.setAttribute('data-latm-proj-view', 'list')
  listBtn.title = 'List view'
  listBtn.setAttribute('aria-label', 'List view')
  listBtn.className = `latm-view-toggle-btn forbid-edit ${state.projectViewMode === 'list' ? 'latm-view-toggle-btn-active' : ''}`
  listBtn.appendChild(createUiIcon(doc, 'list', 13))

  const tableBtn = doc.createElement('button')
  tableBtn.type = 'button'
  tableBtn.setAttribute('data-latm-proj-view', 'table')
  tableBtn.title = 'Table view'
  tableBtn.setAttribute('aria-label', 'Table view')
  tableBtn.className = `latm-view-toggle-btn forbid-edit ${state.projectViewMode === 'table' ? 'latm-view-toggle-btn-active' : ''}`
  tableBtn.appendChild(createUiIcon(doc, 'table', 13))

  const gridBtn = doc.createElement('button')
  gridBtn.type = 'button'
  gridBtn.setAttribute('data-latm-proj-view', 'grid')
  gridBtn.title = 'Card grid'
  gridBtn.setAttribute('aria-label', 'Card grid')
  gridBtn.className = `latm-view-toggle-btn forbid-edit ${state.projectViewMode === 'grid' ? 'latm-view-toggle-btn-active' : ''}`
  gridBtn.appendChild(createUiIcon(doc, 'grid', 13))

  viewToggle.append(listBtn, tableBtn, gridBtn)

  controls.append(viewToggle)
  if (projectsTemp) {
    const tempCount = countProjectsForStatusGroupTab(
      allProjects,
      ALL_STATUS_GROUP_TAB,
      projectFilter,
      settings,
      undefined,
      store.dateFormat
    )
    presetBar.appendChild(
      createTempViewTab(doc, projectsTemp, tempCount, () => {
        dismissHubTempView(state)
        clearProjectSelectionState()
        closeActiveHubPopover()
        renderTasksHub(hubContainer, ctx, state, opts)
      })
    )
  }
  subbar.append(presetBar, divider, viewsBar.el, controls)
  shell.appendChild(subbar)

  const searchCtrl = createTopbarSearchControl(doc, hubContainer, {
    value: projectFilter.search,
    placeholder: 'Search projects...',
    ariaLabel: 'Search projects',
    expanded: Boolean(state.searchExpanded),
    onExpandedChange: (exp) => {
      state.searchExpanded = exp
    },
    onInput: (val) => {
      projectFilter.search = val
      renderProjectsBody()
    },
  })

  const filterBtn = doc.createElement('button')
  filterBtn.type = 'button'
  filterBtn.setAttribute('data-latm-open-filter', 'true')
  filterBtn.setAttribute('aria-expanded', 'false')
  filterBtn.className = 'latm-icon-btn latm-hub-icon-action forbid-edit'
  filterBtn.title = 'Filter projects'
  filterBtn.setAttribute('aria-label', 'Filter projects')
  filterBtn.appendChild(createUiIcon(doc, 'filter', 14))
  const filterBadge = doc.createElement('span')
  filterBadge.className = 'latm-icon-action-badge latm-tabular-nums'
  filterBadge.style.display = 'none'
  filterBtn.appendChild(filterBadge)

  const displayBtn = doc.createElement('button')
  displayBtn.type = 'button'
  displayBtn.setAttribute('data-latm-open-display', 'true')
  displayBtn.setAttribute('aria-expanded', 'false')
  displayBtn.className = 'latm-icon-btn latm-hub-icon-action forbid-edit'
  displayBtn.title = 'Display options'
  displayBtn.setAttribute('aria-label', 'Display options')
  displayBtn.appendChild(createUiIcon(doc, 'sliders', 14))
  const displaySortDot = doc.createElement('span')
  displaySortDot.className = 'latm-icon-action-dot'
  displaySortDot.setAttribute('data-latm-display-sort-indicator', 'true')
  displaySortDot.style.display = 'none'
  displayBtn.appendChild(displaySortDot)

  paneActions.append(searchCtrl.el, filterBtn, displayBtn)

  const chipsStrip = doc.createElement('div')
  chipsStrip.className = 'latm-hub-filters-strip'
  shell.appendChild(chipsStrip)

  const body = doc.createElement('div')
  body.className = 'latm-hub-body'
  shell.appendChild(body)
  bindHubGroupScrollSync(
    hubContainer,
    'projects',
    body,
    () => state.projectViewMode === 'table' && state.projectFilter.groupBy !== 'none'
  )

  const selection = createProjectSelectionController({
    ctx,
    hubContainer,
    rootEl: body,
    selected: state.selectedProjects,
    anchor: state.projectSelectionAnchor,
  })

  const updateProjectFilterButtonLabel = () => {
    const n = countActiveProjectFilters(projectFilter, store.settings.customProperties)
    filterBadge.textContent = n > 0 ? String(n) : ''
    filterBadge.style.display = n > 0 ? 'inline-flex' : 'none'
    filterBtn.title = n > 0 ? `Filter projects (${n} active)` : 'Filter projects'
    filterBtn.classList.toggle('latm-hub-icon-action-active', n > 0)
  }

  const updateProjectDisplayButtonLabel = () => {
    const hasSort = projectFilter.sortBy !== 'default'
    displaySortDot.style.display = hasSort ? 'inline-block' : 'none'
    displayBtn.classList.toggle('latm-hub-icon-action-active', hasSort)
    const label = hasSort
      ? `Display options (Sort: ${formatSortChipLabel(projectFilter.sortBy, projectFilter.sortDir, store.settings.customProperties)})`
      : 'Display options'
    displayBtn.title = label
    displayBtn.setAttribute('aria-label', label)
  }

  /** Removing the temp view's last filter closes it like its × (re-renders the Hub). */
  const dismissProjectsTempViewIfUnfiltered = (): boolean => {
    if (!dismissHubTempViewIfUnfiltered(state, 'projects', store.settings.customProperties)) {
      return false
    }
    clearProjectSelectionState()
    closeActiveHubPopover()
    renderTasksHub(hubContainer, ctx, state, opts)
    return true
  }

  /** F1.4 drop: see `handleProjectListReorder`. */
  const onProjectReorder = (req: ProjectReorderRequest) => {
    void handleProjectListReorder({
      ctx,
      sortBy: projectFilter.sortBy,
      sortDir: projectFilter.sortDir,
      req,
      selectedProjects: state.selectedProjects ?? new Set<string>(),
      selectionAnchor: state.projectSelectionAnchor ?? { current: null },
      onApplyCustomSort: () => {
        projectFilter.sortBy = 'default'
        projectFilter.sortDir = 'asc'
        persistHubViewState(ctx, state)
        if (body.isConnected) renderProjectsBody()
      },
    })
  }

  const renderProjectsBody = () => {
    updateProjectFilterButtonLabel()
    updateProjectDisplayButtonLabel()

    chipsStrip.textContent = ''
    const addChip = (label: string, onRemove: () => void) => {
      const chip = doc.createElement('span')
      chip.className = 'latm-filter-chip'
      const txt = doc.createElement('span')
      txt.textContent = label
      const rm = doc.createElement('button')
      rm.type = 'button'
      rm.className = 'latm-filter-chip-remove forbid-edit'
      rm.setAttribute('aria-label', `Remove ${label}`)
      rm.appendChild(createUiIcon(doc, 'close', 10))
      rm.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      rm.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        onRemove()
        if (dismissProjectsTempViewIfUnfiltered()) return
        persistHubViewState(ctx, state)
        if (body.isConnected) renderProjectsBody()
      })
      chip.append(txt, rm)
      chipsStrip.appendChild(chip)
    }

    projectFilter.statusGroups.forEach((gid) => {
      const grp = settings.projectStatusGroups.find((g) => g.id === gid)
      addChip(`Group: ${grp ? grp.name : gid}`, () => {
        projectFilter.statusGroups = projectFilter.statusGroups.filter((x) => x !== gid)
      })
    })
    projectFilter.statuses.forEach((st) =>
      addChip(`Status: ${st}`, () => {
        projectFilter.statuses = projectFilter.statuses.filter((x) => x !== st)
      })
    )
    projectFilter.priorities.forEach((pr) =>
      addChip(`Priority: ${pr}`, () => {
        projectFilter.priorities = projectFilter.priorities.filter((x) => x !== pr)
      })
    )
    projectFilter.labels.forEach((lb) =>
      addChip(`Label: ${lb}`, () => {
        projectFilter.labels = projectFilter.labels.filter((x) => x !== lb)
      })
    )
    projectFilter.targetDueStates.forEach((du) =>
      addChip(`Target: ${du}`, () => {
        projectFilter.targetDueStates = projectFilter.targetDueStates.filter((x) => x !== du)
      })
    )
    forEachCustomFilterChip(projectFilter, store.settings.customProperties, 'project', addChip)
    if (projectFilter.sortBy !== 'default') {
      addChip(`Sort: ${formatSortChipLabel(projectFilter.sortBy, projectFilter.sortDir, store.settings.customProperties)}`, () => {
        projectFilter.sortBy = 'default'
        projectFilter.sortDir = 'asc'
      })
    }

    if (chipsStrip.childElementCount > 0) {
      const clearBtn = doc.createElement('button')
      clearBtn.type = 'button'
      clearBtn.className = 'latm-clear-filters-btn forbid-edit'
      clearBtn.textContent = 'Clear'
      clearBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      clearBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        clearProjectFieldFilters(projectFilter)
        projectFilter.sortBy = 'default'
        projectFilter.sortDir = 'asc'
        if (dismissProjectsTempViewIfUnfiltered()) return
        persistHubViewState(ctx, state)
        if (body.isConnected) renderProjectsBody()
      })
      chipsStrip.appendChild(clearBtn)
    }

    const isDirty = activeProjectView ? isProjectViewSnapshotDirty(activeProjectView) : false
    viewsBar.getActiveTabEl()?.classList.toggle('latm-view-tab-dirty', isDirty)

    const hasUnsavedFiltersOrSearch =
      countActiveProjectFilters(projectFilter, store.settings.customProperties) > 0 ||
      projectFilter.search.trim().length > 0 ||
      projectFilter.sortBy !== 'default'

    if ((activeProjectView && isDirty) || (!activeProjectView && hasUnsavedFiltersOrSearch)) {
      const viewStripActions = doc.createElement('div')
      viewStripActions.className = 'latm-view-strip-actions'

      if (activeProjectView) {
        const updateBtn = doc.createElement('button')
        updateBtn.type = 'button'
        updateBtn.setAttribute('data-latm-update-view-btn', 'true')
        updateBtn.className = 'latm-view-action-btn latm-view-action-btn-primary forbid-edit'
        updateBtn.textContent = 'Update view'
        updateBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        updateBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          const updated = createProjectSavedViewFromState(
            activeProjectView.name,
            {
              preset: state.projectPreset,
              viewMode: state.projectViewMode,
              filter: projectFilter,
            },
            projectSavedViews,
            activeProjectView.id
          )
          const nextViews = upsertProjectSavedView(projectSavedViews, updated)
          persistProjectSavedViews(ctx, nextViews)
          persistHubViewState(ctx, state)
          ctx.showToast(`Updated view "${activeProjectView.name}"`, 'success')
          renderTasksHub(hubContainer, ctx, state, opts)
        })

        const saveAsNewBtn = doc.createElement('button')
        saveAsNewBtn.type = 'button'
        saveAsNewBtn.setAttribute('data-latm-save-as-new-view-btn', 'true')
        saveAsNewBtn.className = 'latm-view-action-btn forbid-edit'
        saveAsNewBtn.textContent = 'Save as new'
        saveAsNewBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        saveAsNewBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          viewsBar.openCreateViewPopover(saveAsNewBtn)
        })

        const resetBtn = doc.createElement('button')
        resetBtn.type = 'button'
        resetBtn.setAttribute('data-latm-reset-view-btn', 'true')
        resetBtn.className = 'latm-view-action-btn forbid-edit'
        resetBtn.textContent = 'Reset'
        resetBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        resetBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          const restored = applyProjectSavedViewToState(activeProjectView)
          state.projectPreset = restored.preset
          state.projectViewMode = restored.viewMode
          state.projectFilter = restored.filter
          state.searchExpanded = restored.filter.search.length > 0
          searchCtrl.setValue(restored.filter.search)
          persistHubViewState(ctx, state)
          renderTasksHub(hubContainer, ctx, state, opts)
        })

        viewStripActions.append(updateBtn, saveAsNewBtn, resetBtn)
      } else {
        const saveViewBtn = doc.createElement('button')
        saveViewBtn.type = 'button'
        saveViewBtn.setAttribute('data-latm-save-view-btn', 'true')
        saveViewBtn.className = 'latm-view-action-btn latm-view-action-btn-primary forbid-edit'
        saveViewBtn.textContent = 'Save view'
        saveViewBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        saveViewBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          viewsBar.openCreateViewPopover(saveViewBtn)
        })
        viewStripActions.appendChild(saveViewBtn)
      }

      chipsStrip.appendChild(viewStripActions)
    }

    chipsStrip.style.display = chipsStrip.childElementCount > 0 ? 'flex' : 'none'

    const projects = filterAndSortProjectsByStatusGroupTab(
      store.getAllProjects(),
      state.projectPreset,
      projectFilter,
      settings,
      undefined,
      store.dateFormat
    )
    listBtn.classList.toggle('latm-view-toggle-btn-active', state.projectViewMode === 'list')
    tableBtn.classList.toggle('latm-view-toggle-btn-active', state.projectViewMode === 'table')
    gridBtn.classList.toggle('latm-view-toggle-btn-active', state.projectViewMode === 'grid')

    runProjectRendererCleanups(body)
    body
      .querySelectorAll('[data-latm-project-group-body="true"]')
      .forEach((el) => runProjectRendererCleanups(el as HTMLElement))
    body.textContent = ''
    // The pane body is the List view's list element, as `.latm-grouped-list` is on Tasks: the narrow
    // layout's size container (group headers included) and what the row fit and drag ghosts measure.
    const isList = state.projectViewMode === 'list'
    body.classList.toggle('latm-proj-list-body', isList)
    if (!isList) body.style.removeProperty('--latm-ticket-col-width')
    const bulkBarHost = doc.createElement('div')
    bulkBarHost.className = 'latm-bulk-bar-host'
    body.appendChild(bulkBarHost)
    selection.beginRender(bulkBarHost)
    if (projects.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-empty-state'
      empty.textContent =
        store.isInitialLoading && allProjects.length === 0
          ? 'Loading projects…'
          : projectFilter.search.trim() || countActiveProjectFilters(projectFilter, store.settings.customProperties) > 0
            ? 'No projects match the current filter.'
            : 'No projects in this status group yet.'
      body.appendChild(empty)
      selection.endRender()
      return
    }

    // One O(N) task pass per render; rows/cards look progress up in O(1).
    const projectProgress = buildProjectProgressMap(store.getAllTasks(), settings)
    const isTable = state.projectViewMode === 'table'
    /** `groupSelect`: Table view's select-all checkbox, placed in the table header row (U-46). */
    const renderProjectsInto = (
      target: HTMLElement,
      items: ProjectRecord[],
      groupSelect?: HTMLInputElement
    ) => {
      if (state.projectViewMode === 'grid') {
        renderProjectsGrid(target, items, projectProgress, ctx, selection)
      } else if (isTable) {
        renderProjectsTable(target, items, projectProgress, ctx, selection, groupSelect)
      } else {
        renderProjectsList(target, items, projectProgress, ctx, projectFilter.sortBy, selection)
      }
      // F1.4: drag handles reorder within this container (one group when grouped).
      const cleanups = projectTableCleanups.get(target) ?? []
      projectTableCleanups.set(target, cleanups)
      cleanups.push(
        bindProjectReorder({
          ctx,
          container: target,
          projects: items,
          layout: state.projectViewMode === 'grid' ? 'grid' : 'rows',
          selected: state.selectedProjects ?? new Set<string>(),
          onReorder: onProjectReorder,
        })
      )
    }

    // U-57: ungrouped Table and Grid views render without an "All Projects" header (Table keeps
    // its select-all in the table header row). Ungrouped List view falls through to the group
    // loop below, which renders the single "All Projects" group with a collapsible header. Its
    // collapse state is ignored here, so collapsing it in List view never hides Table/Grid rows.
    if (projectFilter.groupBy === 'none' && state.projectViewMode !== 'list') {
      renderProjectsInto(
        body,
        projects,
        isTable ? selection.registerGroup('all', 'this view', projects) : undefined
      )
      selection.endRender()
      return
    }

    for (const group of groupProjects(projects, projectFilter.groupBy, settings)) {
      // Prefix keys so project group collapse state never collides with Tasks groups.
      const collapseKey = `project-group:${group.key}`
      const isCollapsed = state.collapsedGroups.has(collapseKey)
      const groupEl = doc.createElement('div')
      groupEl.className = `latm-group latm-proj-group forbid-edit${isCollapsed ? ' latm-group-collapsed' : ''}`
      groupEl.setAttribute('data-latm-project-group-key', group.key)

      const header = doc.createElement('div')
      header.className = isTable ? 'latm-group-header latm-group-header-table' : 'latm-group-header'
      const leftPart = doc.createElement('div')
      leftPart.className = 'latm-group-header-left'

      // Collapsed groups render no rows, so their select-all stays disabled (as on Tasks).
      // Table view moves it into the group's table header row, which collapsed groups omit.
      let tableGroupSelect: HTMLInputElement | undefined
      if (!isTable) {
        leftPart.appendChild(
          selection.registerGroup(group.key, group.label, isCollapsed ? [] : group.projects)
        )
      } else if (!isCollapsed) {
        tableGroupSelect = selection.registerGroup(group.key, group.label, group.projects)
      }

      const chevBtn = doc.createElement('button')
      chevBtn.type = 'button'
      chevBtn.className = 'latm-icon-btn latm-group-toggle forbid-edit'
      chevBtn.setAttribute('aria-label', isCollapsed ? 'Expand group' : 'Collapse group')
      chevBtn.appendChild(createUiIcon(doc, isCollapsed ? 'chevronRight' : 'chevronDown', 12))
      chevBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      chevBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (state.collapsedGroups.has(collapseKey)) state.collapsedGroups.delete(collapseKey)
        else state.collapsedGroups.add(collapseKey)
        // U-76: keep the clicked header still, so the group opens and closes below it.
        const anchor = captureElementAnchor(header)
        renderProjectsBody()
        const newHeader = Array.from(body.children)
          .find((el) => el.getAttribute('data-latm-project-group-key') === group.key)
          ?.querySelector<HTMLElement>(':scope > .latm-group-header')
        // The cancel function is not needed: the pane has no later deliberate scroll (no drag
        // `beforeRefocus`), and the pre-paint pass is a no-op once this header is detached.
        if (anchor && newHeader) restoreElementAnchor(newHeader, anchor)
      })
      leftPart.appendChild(chevBtn)

      if (group.kind === 'status' && group.statusDef) {
        leftPart.appendChild(createStatusIcon(doc, group.statusDef.icon, group.statusDef.color, 14))
      } else if (group.kind === 'statusGroup' && group.statusGroupDef) {
        const groupId = group.statusGroupDef.id.toLowerCase()
        const sample = settings.projectStatuses.find((st) => st.group.toLowerCase() === groupId)
        leftPart.appendChild(
          sample
            ? createStatusIcon(doc, sample.icon, sample.color, 14)
            : createUiIcon(doc, 'layers', 13)
        )
      } else if (group.kind === 'priority') {
        leftPart.appendChild(createPriorityIcon(doc, group.priority ?? null, 13))
      } else if (group.kind === 'all') {
        leftPart.appendChild(createUiIcon(doc, 'projects', 13))
      }
      const lbl = doc.createElement('span')
      lbl.className = 'latm-group-label'
      lbl.textContent = group.label
      const countSpan = doc.createElement('span')
      countSpan.className = 'latm-group-count'
      countSpan.textContent = String(group.projects.length)
      leftPart.append(lbl, countSpan)
      header.appendChild(leftPart)
      groupEl.appendChild(header)

      if (!isCollapsed) {
        const groupBody = doc.createElement('div')
        groupBody.className = 'latm-group-body latm-proj-group-body'
        groupBody.setAttribute('data-latm-project-group-body', 'true')
        renderProjectsInto(groupBody, group.projects, tableGroupSelect)
        groupEl.appendChild(groupBody)
      }
      body.appendChild(groupEl)
    }
    if (isList) {
      // Ticket column first: the fit measures where the titles start.
      syncTicketColumnWidth(body)
      const propsFit = bindRowPropsFit(body)
      if (propsFit) {
        projectListFitters.set(body, propsFit)
        projectTableCleanups.set(body, [
          () => {
            propsFit.destroy()
            projectListFitters.delete(body)
          },
        ])
        body.querySelectorAll<HTMLElement>('.latm-proj-list-row').forEach((row) => propsFit.observe(row))
      }
    }
    selection.endRender()
  }

  listBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  listBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (state.projectViewMode === 'list') return
    state.projectViewMode = 'list'
    persistHubViewState(ctx, state)
    renderProjectsBody()
  })

  tableBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  tableBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (state.projectViewMode === 'table') return
    state.projectViewMode = 'table'
    persistHubViewState(ctx, state)
    renderProjectsBody()
  })

  gridBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  gridBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (state.projectViewMode === 'grid') return
    state.projectViewMode = 'grid'
    persistHubViewState(ctx, state)
    renderProjectsBody()
  })

  filterBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  filterBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openProjectsFilterPopover(doc, filterBtn, ctx, projectFilter, () => {
      // Unchecking the temp view's last filter (or Clear all) closes it and this popover.
      if (dismissProjectsTempViewIfUnfiltered()) return
      persistHubViewState(ctx, state)
      if (body.isConnected) renderProjectsBody()
    })
  })

  displayBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  displayBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    const renderProjectDisplayBody = (pop: HTMLDivElement, close: () => void) => {
      const restoreScroll = keepPopoverScroll(pop)
      pop.textContent = ''
      const hdr = doc.createElement('div')
      hdr.className = 'latm-popover-header'
      hdr.textContent = 'Display Options'
      pop.appendChild(hdr)

      const pBody = doc.createElement('div')
      pBody.className = 'latm-hub-pop-body'

      const layoutSec = doc.createElement('div')
      layoutSec.className = 'latm-hub-pop-section'
      const layoutLbl = doc.createElement('div')
      layoutLbl.className = 'latm-hub-pop-label'
      layoutLbl.textContent = 'Layout'
      layoutSec.appendChild(layoutLbl)

      const grid = doc.createElement('div')
      grid.className = 'latm-pop-grid-3'
      for (const [val, label] of [
        ['list', 'List'],
        ['table', 'Table'],
        ['grid', 'Card Grid'],
      ] as const) {
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.setAttribute('data-latm-proj-layout-opt', val)
        btn.className = `latm-pop-grid-btn forbid-edit ${state.projectViewMode === val ? 'latm-pop-grid-btn-active' : ''}`
        btn.textContent = label
        btn.addEventListener('click', () => {
          state.projectViewMode = val
          persistHubViewState(ctx, state)
          renderProjectsBody()
          close()
        })
        grid.appendChild(btn)
      }
      layoutSec.appendChild(grid)
      pBody.appendChild(layoutSec)

      const groupSec = doc.createElement('div')
      groupSec.className = 'latm-hub-pop-section'
      const groupLbl = doc.createElement('div')
      groupLbl.className = 'latm-hub-pop-label'
      groupLbl.textContent = 'Group by'
      groupSec.appendChild(groupLbl)
      const groupGrid = doc.createElement('div')
      groupGrid.className = 'latm-pop-grid-2'
      const groupChoices: ProjectGroupBy[] = ['status', 'statusGroup', 'priority', 'none']
      for (const val of groupChoices) {
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.setAttribute('data-latm-proj-group-opt', val)
        btn.className = `latm-pop-grid-btn forbid-edit ${projectFilter.groupBy === val ? 'latm-pop-grid-btn-active' : ''}`
        btn.textContent = PROJECT_GROUP_LABELS[val]
        btn.addEventListener('click', () => {
          projectFilter.groupBy = val
          persistHubViewState(ctx, state)
          renderProjectsBody()
          close()
        })
        groupGrid.appendChild(btn)
      }
      groupSec.appendChild(groupGrid)
      pBody.appendChild(groupSec)

      pBody.appendChild(
        renderSortOptionsSection<ProjectSortBy>(doc, {
          sortBy: projectFilter.sortBy,
          sortDir: projectFilter.sortDir,
          options: withCustomPropertySortOptions(PROJECT_SORT_OPTIONS, store.settings.customProperties, 'project'),
          defaultValue: 'default',
          onSelectSortBy: (nextSortBy) => {
            projectFilter.sortBy = nextSortBy
            persistHubViewState(ctx, state)
            renderProjectsBody()
            renderProjectDisplayBody(pop, close)
          },
          onSelectSortDir: (nextDir) => {
            projectFilter.sortDir = nextDir
            persistHubViewState(ctx, state)
            renderProjectsBody()
            renderProjectDisplayBody(pop, close)
          },
          onRemoveSort: () => {
            projectFilter.sortBy = 'default'
            projectFilter.sortDir = 'asc'
            persistHubViewState(ctx, state)
            renderProjectsBody()
            renderProjectDisplayBody(pop, close)
          },
        })
      )

      pop.appendChild(pBody)
      restoreScroll()
    }

    openAnchoredHubPopover(
      doc,
      displayBtn,
      toAnchorRect(displayBtn),
      'latm-hub-display-popover',
      renderProjectDisplayBody,
      '[data-latm-open-display="true"]'
    )
  })

  void mutations

  renderProjectsBody()
  return viewsBar
}

function openProjectsFilterPopover(
  doc: Document,
  anchorBtn: HTMLElement,
  ctx: UiContext,
  filter: ProjectFilterState,
  onChanged: () => void
): void {
  const { store } = ctx
  const settings = store.settings

  const renderPopoverBody = (pop: HTMLDivElement, close: () => void) => {
    const restoreScroll = keepPopoverScroll(pop)
    pop.textContent = ''

    const hdr = doc.createElement('div')
    hdr.className = 'latm-popover-header latm-popover-header-row'
    const hdrTitle = doc.createElement('span')
    hdrTitle.textContent = 'Filter Projects'
    const clearAll = doc.createElement('button')
    clearAll.type = 'button'
    clearAll.className = 'latm-link-btn forbid-edit'
    clearAll.textContent = 'Clear all'
    clearAll.addEventListener('click', () => {
      clearProjectFieldFilters(filter)
      onChanged()
      close()
    })
    hdr.append(hdrTitle, clearAll)
    pop.appendChild(hdr)

    const body = doc.createElement('div')
    body.className = 'latm-hub-pop-body'

    // 1. Priority section
    const prioSec = doc.createElement('div')
    prioSec.className = 'latm-hub-pop-section'
    const prioTitle = doc.createElement('div')
    prioTitle.className = 'latm-hub-pop-label'
    prioTitle.textContent = 'Priority'
    prioSec.appendChild(prioTitle)

    const prioWrap = doc.createElement('div')
    prioWrap.className = 'latm-hub-pop-pills'
    for (const p of [...PRIORITY_ORDER, 'None' as const]) {
      const active = filter.priorities.includes(p)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.appendChild(createPriorityIcon(doc, p === 'None' ? null : p, 11))
      const txt = doc.createElement('span')
      txt.textContent = p
      btn.appendChild(txt)
      btn.addEventListener('click', () => {
        filter.priorities = toggleInArray(filter.priorities, p)
        onChanged()
        renderPopoverBody(pop, close)
      })
      prioWrap.appendChild(btn)
    }
    prioSec.appendChild(prioWrap)
    body.appendChild(prioSec)

    // 2. Status Group section
    const sgSec = doc.createElement('div')
    sgSec.className = 'latm-hub-pop-section'
    const sgTitle = doc.createElement('div')
    sgTitle.className = 'latm-hub-pop-label'
    sgTitle.textContent = 'Status Group'
    sgSec.appendChild(sgTitle)

    const sgWrap = doc.createElement('div')
    sgWrap.className = 'latm-hub-pop-pills'
    for (const grp of SETTINGS_STATUS_GROUP_ORDER) {
      const active = filter.statusGroups.includes(grp.id)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-latm-filter-group', grp.id)
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.textContent = grp.name
      btn.addEventListener('click', () => {
        filter.statusGroups = toggleInArray(filter.statusGroups, grp.id)
        onChanged()
        renderPopoverBody(pop, close)
      })
      sgWrap.appendChild(btn)
    }
    sgSec.appendChild(sgWrap)
    body.appendChild(sgSec)

    // 3. Status section
    const stSec = doc.createElement('div')
    stSec.className = 'latm-hub-pop-section'
    const stTitle = doc.createElement('div')
    stTitle.className = 'latm-hub-pop-label'
    stTitle.textContent = 'Status'
    stSec.appendChild(stTitle)

    const stWrap = doc.createElement('div')
    stWrap.className = 'latm-hub-pop-pills'
    for (const st of orderStatusesByGroup(settings.projectStatuses)) {
      const active = filter.statuses.includes(st.name)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.appendChild(createStatusIcon(doc, st.icon, st.color, 12))
      const txt = doc.createElement('span')
      txt.textContent = st.name
      btn.appendChild(txt)
      btn.addEventListener('click', () => {
        filter.statuses = toggleInArray(filter.statuses, st.name)
        onChanged()
        renderPopoverBody(pop, close)
      })
      stWrap.appendChild(btn)
    }
    stSec.appendChild(stWrap)
    body.appendChild(stSec)

    // 4. Target Date section
    const dueSec = doc.createElement('div')
    dueSec.className = 'latm-hub-pop-section'
    const dueTitle = doc.createElement('div')
    dueTitle.className = 'latm-hub-pop-label'
    dueTitle.textContent = 'Target Date'
    dueSec.appendChild(dueTitle)

    const dueWrap = doc.createElement('div')
    dueWrap.className = 'latm-hub-pop-pills'
    const dueOpts: Array<[DueFilter, string]> = [
      ['overdue', 'Overdue'],
      ['today', 'Today'],
      ['upcoming', 'Upcoming'],
      ['none', 'No Target Date'],
    ]
    for (const [val, label] of dueOpts) {
      const active = filter.targetDueStates.includes(val)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.textContent = label
      btn.addEventListener('click', () => {
        filter.targetDueStates = toggleInArray(filter.targetDueStates, val)
        onChanged()
        renderPopoverBody(pop, close)
      })
      dueWrap.appendChild(btn)
    }
    dueSec.appendChild(dueWrap)
    body.appendChild(dueSec)

    // 5. Labels section
    const allLabels = Array.from(store.allLabels).sort((a, b) => a.localeCompare(b))
    if (allLabels.length > 0) {
      const lblSec = doc.createElement('div')
      lblSec.className = 'latm-hub-pop-section'
      const lblTitle = doc.createElement('div')
      lblTitle.className = 'latm-hub-pop-label'
      lblTitle.textContent = 'Labels'
      lblSec.appendChild(lblTitle)

      const lblWrap = doc.createElement('div')
      lblWrap.className = 'latm-hub-pop-pills'
      for (const lb of allLabels) {
        const active = filter.labels.includes(lb)
        const color = getLabelColor(lb, settings.labelColors)
        const btn = doc.createElement('button')
        btn.type = 'button'
        btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
        const dot = doc.createElement('span')
        dot.className = 'latm-dot'
        dot.style.backgroundColor = color
        const txt = doc.createElement('span')
        txt.textContent = lb
        btn.append(dot, txt)
        btn.addEventListener('click', () => {
          filter.labels = toggleInArray(filter.labels, lb)
          onChanged()
          renderPopoverBody(pop, close)
        })
        lblWrap.appendChild(btn)
      }
      lblSec.appendChild(lblWrap)
      body.appendChild(lblSec)
    }

    // 6. Custom property sections (F1.2)
    appendCustomPropertyFilterSections(doc, body, {
      defs: settings.customProperties,
      entityType: 'project',
      entities: store.getAllProjects(),
      filter,
      onToggled: () => {
        onChanged()
        renderPopoverBody(pop, close)
      },
    })

    pop.appendChild(body)
    restoreScroll()
  }

  openAnchoredHubPopover(
    doc,
    anchorBtn,
    toAnchorRect(anchorBtn),
    'latm-hub-filter-popover',
    renderPopoverBody,
    '[data-latm-open-filter="true"]'
  )
}

/** The live row fit of a Projects List pane body, for rows patched in place. */
const projectListFitters = new WeakMap<HTMLElement, RowPropsFitter>()

const projectTableCleanups = new WeakMap<HTMLElement, (() => void)[]>()

function runProjectRendererCleanups(container: HTMLElement): void {
  const fns = projectTableCleanups.get(container)
  if (!fns) return
  projectTableCleanups.delete(container)
  for (const fn of fns) fn()
}

/**
 * Wires a project row control to the picker of `property`, tagged for `isTriggerPress`, keeping the
 * click away from Logseq.
 */
function bindProjectCellAction(btn: HTMLButtonElement, property: string, open: (e: MouseEvent) => void): void {
  btn.setAttribute('data-latm-picker', property)
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    open(e)
  })
}

/** A project row's or card's comments button (T-21183.5). */
function createProjectCommentsTrigger(ctx: UiContext, proj: ProjectRecord): HTMLButtonElement {
  const btn = createCommentsTrigger(ctx.doc, proj)
  bindProjectCellAction(btn, 'comments', (e) =>
    openCommentsPopover(ctx, proj, btn, { fromPointer: isPointerClick(e) })
  )
  return btn
}

function renderProjectsTable(
  container: HTMLElement,
  projects: ProjectRecord[],
  projectProgress: ReadonlyMap<string, ProgressStats>,
  ctx: UiContext,
  selection?: ProjectSelectionController,
  groupSelect?: HTMLInputElement
): void {
  const { doc, store } = ctx
  const settings = store.settings
  const prevCleanups = projectTableCleanups.get(container)
  if (prevCleanups) {
    for (const fn of prevCleanups) fn()
  }
  const activeCleanups: (() => void)[] = []
  projectTableCleanups.set(container, activeCleanups)

  // U-53: the shared table (ui/table.ts), so every column the Tasks table also has (Name,
  // Status, Priority, Date, Labels) matches it in width and presentation.
  const scrollWrap = createTableScrollWrap(doc, 'Projects table', 'project')
  // Leading header items mirror a row's checkbox and drag handle (U-46).
  scrollWrap.appendChild(
    createTableHeaderRow(doc, {
      layout: 'project',
      className: 'latm-proj-table-header',
      labels: { name: 'Project', date: 'Dates' },
      // A checkbox-sized spacer keeps the label aligned if no select-all is passed.
      lead: [groupSelect ?? 'checkbox-spacer', 'spacer'],
    })
  )

  for (const proj of projects) {
    const st = resolveStatusDefinition('project', proj.status, settings)
    const overdue = isDateOverdue(
      proj.targetDate,
      isStatusClosed('project', st, settings),
      undefined,
      store.dateFormat
    )

    const row = doc.createElement('div')
    row.className = `${tableRowClassName('project')} latm-proj-row forbid-edit`
    row.setAttribute('data-latm-project-ticket', proj.ticketId)

    const titleArea = createInlineTitleArea({
      doc,
      ctx,
      entityType: 'project',
      ticketId: proj.ticketId,
      originalName: proj.originalName,
      title: proj.title,
      titleClassName: 'latm-proj-title',
      rowEl: row,
      onRegisterCleanup: (fn) => activeCleanups.push(fn),
    })

    // Checkbox first (shown on hover/selection), then the always-visible grip, as on Tasks rows.
    // Status is shown only in the Status column.
    const nameCol = createTableNameCell(doc, {
      lead: [selection?.registerItem(proj, row), createProjectDragHandle(doc, proj)],
      ticketId: proj.ticketId,
      titleArea,
      trailing: [createProjectCommentsTrigger(ctx, proj)],
    })

    const status = createTableStatusCell(doc, st)
    bindProjectCellAction(status.button, 'status', () => openEntityStatusDialog(ctx, proj, status.button))

    const priority = createTablePriorityCell(doc, proj.priority)
    bindProjectCellAction(priority.button, 'priority', () => openEntityPriorityDialog(ctx, proj, priority.button))

    const progress = createTableProgressCell(doc, getProgressFromMap(projectProgress, proj.lowerName))

    // Dates: Start → Target (U-67); a click opens the dual picker on the side clicked.
    const dateValues = { first: proj.startDate, second: proj.targetDate }
    const target = createTableDateCell(doc, {
      content: createDateRangeContent(doc, {
        ...dateValues,
        dateFormat: store.dateFormat,
        iconSize: 12,
        emptyMarker: true,
        fields: dateRangeFieldsFor('project'),
      }),
      empty: isDateRangeEmpty(dateValues),
      title: '',
      overdue,
    })
    applyDateRangeTitle(target.button, dateRangeFieldsFor('project'), dateValues, store.dateFormat)
    bindDateRangeHalves(target.button)
    bindProjectCellAction(target.button, 'dates', (e) => openEntityDatesDialog(ctx, proj, target.button, dateSideFromEvent(e)))

    const labels = createTableLabelsCell(doc, proj.labels, settings.labelColors)
    for (const control of labels.controls) {
      bindProjectCellAction(control, 'labels', () => openEntityLabelsDialog(ctx, proj, control))
    }

    row.append(nameCol, status.cell, priority.cell, progress, target.cell, labels.cell)
    scrollWrap.appendChild(row)
  }

  container.appendChild(scrollWrap)
  syncTicketColumnWidth(scrollWrap)
}

function renderProjectsList(
  container: HTMLElement,
  projects: ProjectRecord[],
  projectProgress: ReadonlyMap<string, ProgressStats>,
  ctx: UiContext,
  sortBy: ProjectSortBy,
  selection?: ProjectSelectionController
): void {
  const { doc, store } = ctx
  const settings = store.settings
  const prevCleanups = projectTableCleanups.get(container)
  if (prevCleanups) {
    for (const fn of prevCleanups) fn()
  }
  const activeCleanups: (() => void)[] = []
  projectTableCleanups.set(container, activeCleanups)

  const listWrap = doc.createElement('div')
  listWrap.className = 'latm-proj-list'

  for (const proj of projects) {
    const st = resolveStatusDefinition('project', proj.status, settings)
    const prog = getProgressFromMap(projectProgress, proj.lowerName)
    const overdue = isDateOverdue(
      proj.targetDate,
      isStatusClosed('project', st, settings),
      undefined,
      store.dateFormat
    )

    const row = doc.createElement('div')
    row.className = 'latm-proj-list-row forbid-edit'
    row.setAttribute('data-latm-project-ticket', proj.ticketId)

    // Left cluster: Priority icon + P-N + Status icon + Title + Progress pill + Comments
    const left = doc.createElement('div')
    left.className = 'latm-task-row-left'

    const prioBtn = doc.createElement('button')
    prioBtn.type = 'button'
    prioBtn.className = 'latm-row-icon-btn forbid-edit'
    prioBtn.title = proj.priority ? `Priority: ${proj.priority}` : 'Set priority'
    prioBtn.appendChild(createPriorityIcon(doc, proj.priority, 13))
    if (proj.priority) {
      prioBtn.style.color = PRIORITY_COLORS[proj.priority]
    }
    prioBtn.setAttribute('data-latm-picker', 'priority')
    prioBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    prioBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openEntityPriorityDialog(ctx, proj, prioBtn)
    })

    const statusBtn = doc.createElement('button')
    statusBtn.type = 'button'
    statusBtn.className = 'latm-pill-status-btn forbid-edit'
    statusBtn.title = `Status: ${st.name}`
    statusBtn.appendChild(createStatusIcon(doc, st.icon, st.color, 14))
    statusBtn.setAttribute('data-latm-picker', 'status')
    statusBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    statusBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openEntityStatusDialog(ctx, proj, statusBtn)
    })

    const ticket = createTicketColumn(doc, proj.ticketId)

    const titleArea = createInlineTitleArea({
      doc,
      ctx,
      entityType: 'project',
      ticketId: proj.ticketId,
      originalName: proj.originalName,
      title: proj.title,
      titleClassName: 'latm-task-row-title latm-proj-title',
      rowEl: row,
      onRegisterCleanup: (fn) => activeCleanups.push(fn),
    })

    const progPill = doc.createElement('span')
    progPill.className = 'latm-progress-pill latm-tabular-nums'
    progPill.textContent = `${prog.completed}/${prog.total}`

    if (selection) left.appendChild(selection.registerItem(proj, row))
    left.appendChild(createProjectDragHandle(doc, proj))
    left.append(prioBtn, ticket, statusBtn, titleArea, progPill, createProjectCommentsTrigger(ctx, proj))

    // Right cluster: the Tasks List row's property slots (ui/rowProps.ts), minus the project pill,
    // fitted by the pane's `bindRowPropsFit`.
    const right = doc.createElement('div')
    right.className = 'latm-task-row-right'
    const slots: RowPropertySlot[] = []

    const bindLabels = (btn: HTMLButtonElement) =>
      bindProjectCellAction(btn, 'labels', () => openEntityLabelsDialog(ctx, proj, btn))
    slots.push(
      proj.labels.length > 0
        ? createLabelsSlot(doc, proj.labels, settings.labelColors, bindLabels)
        : createEmptyLabelsSlot(doc, bindLabels)
    )

    // Dates: Start → Target (U-67).
    const datesSlot = createDatesSlot(
      doc,
      {
        first: proj.startDate,
        second: proj.targetDate,
        fields: dateRangeFieldsFor('project'),
        dateFormat: store.dateFormat,
        overdue,
      },
      (btn) => {
        bindDateRangeHalves(btn)
        bindProjectCellAction(btn, 'dates', (e) => openEntityDatesDialog(ctx, proj, btn, dateSideFromEvent(e)))
      }
    )
    if (datesSlot) slots.push(datesSlot)

    const sortTimestamp = sortTimestampOf(proj, sortBy)
    if (sortTimestamp) slots.push(createTimestampSlot(doc, sortTimestamp, store.dateFormat))

    appendRowPropertySlots(doc, right, slots)

    row.append(left, right)
    listWrap.appendChild(row)
  }

  container.appendChild(listWrap)
}

function renderProjectsGrid(
  container: HTMLElement,
  projects: ProjectRecord[],
  projectProgress: ReadonlyMap<string, ProgressStats>,
  ctx: UiContext,
  selection?: ProjectSelectionController
): void {
  const { doc, store } = ctx
  const settings = store.settings

  const grid = doc.createElement('div')
  grid.className = 'latm-proj-grid'

  for (const proj of projects) {
    const st = resolveStatusDefinition('project', proj.status, settings)
    const prog = getProgressFromMap(projectProgress, proj.lowerName)
    const overdue = isDateOverdue(
      proj.targetDate,
      isStatusClosed('project', st, settings),
      undefined,
      store.dateFormat
    )

    const card = doc.createElement('div')
    card.className = 'latm-proj-card forbid-edit'
    card.setAttribute('data-latm-project-ticket', proj.ticketId)

    const cardBody = doc.createElement('div')
    cardBody.className = 'latm-proj-card-body'

    const topRow = doc.createElement('div')
    topRow.className = 'latm-proj-card-top'

    const idWrap = doc.createElement('div')
    idWrap.className = 'latm-proj-card-id'

    const stBtn = doc.createElement('button')
    stBtn.type = 'button'
    stBtn.className = 'latm-pill-status-btn forbid-edit'
    stBtn.title = `Status: ${st.name}`
    stBtn.appendChild(createStatusIcon(doc, st.icon, st.color, 15))
    stBtn.setAttribute('data-latm-picker', 'status')
    stBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    stBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openEntityStatusDialog(ctx, proj, stBtn)
    })

    const ticket = doc.createElement('span')
    ticket.className = 'latm-task-row-ticket'
    ticket.textContent = proj.ticketId

    if (selection) idWrap.appendChild(selection.registerItem(proj, card))
    idWrap.appendChild(createProjectDragHandle(doc, proj))
    idWrap.append(ticket, stBtn)

    const rightMeta = doc.createElement('div')
    rightMeta.className = 'latm-proj-card-meta'

    const prioBtn = doc.createElement('button')
    prioBtn.type = 'button'
    prioBtn.className = 'latm-row-icon-btn forbid-edit'
    prioBtn.title = proj.priority ? `Priority: ${proj.priority}` : 'Set priority'
    prioBtn.appendChild(createPriorityIcon(doc, proj.priority, 13))
    prioBtn.setAttribute('data-latm-picker', 'priority')
    prioBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    prioBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openEntityPriorityDialog(ctx, proj, prioBtn)
    })

    const stBadge = doc.createElement('span')
    stBadge.className = 'latm-proj-card-status'
    stBadge.textContent = st.name

    rightMeta.append(prioBtn, stBadge)
    topRow.append(idWrap, rightMeta)

    const titleBtn = doc.createElement('button')
    titleBtn.type = 'button'
    titleBtn.className = 'latm-proj-card-title forbid-edit'
    appendRichTitle(doc, titleBtn, proj.title, ctx.openPage)
    titleBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    titleBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(proj.originalName, e.shiftKey)
    })

    const labelsRow = doc.createElement('div')
    labelsRow.className = 'latm-proj-card-labels'
    for (const lb of proj.labels) {
      const chip = createRowLabelPill(doc, 'button', lb, getLabelColor(lb, settings.labelColors))
      chip.setAttribute('data-latm-picker', 'labels')
      chip.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      chip.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        openEntityLabelsDialog(ctx, proj, chip)
      })
      labelsRow.appendChild(chip)
    }

    cardBody.append(topRow, titleBtn, labelsRow)

    const footer = doc.createElement('div')
    footer.className = 'latm-proj-card-footer'

    const progWrap = doc.createElement('div')
    progWrap.className = 'latm-proj-card-prog'
    const track = doc.createElement('span')
    track.className = 'latm-progress-track latm-progress-track-flex'
    const fill = doc.createElement('span')
    fill.className = 'latm-progress-fill'
    fill.style.width = `${prog.percent}%`
    track.appendChild(fill)
    const cnt = doc.createElement('span')
    cnt.className = 'latm-proj-prog-count latm-tabular-nums'
    cnt.textContent = `${prog.completed}/${prog.total}`
    progWrap.append(track, cnt)

    const footRight = doc.createElement('div')
    footRight.className = 'latm-proj-card-foot-right'
    // Dates: Start → Target (U-67), like the List row's button.
    const datesBtn = createRowDateRangeButton(doc, {
      first: proj.startDate,
      second: proj.targetDate,
      fields: dateRangeFieldsFor('project'),
      dateFormat: store.dateFormat,
      overdue,
    })
    bindDateRangeHalves(datesBtn)
    datesBtn.setAttribute('data-latm-picker', 'dates')
    datesBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    datesBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openEntityDatesDialog(ctx, proj, datesBtn, dateSideFromEvent(e))
    })
    footRight.append(datesBtn, createProjectCommentsTrigger(ctx, proj))
    const addTaskBtn = doc.createElement('button')
    addTaskBtn.type = 'button'
    addTaskBtn.className = 'latm-icon-btn forbid-edit'
    addTaskBtn.title = `New task in ${proj.title}`
    addTaskBtn.appendChild(createUiIcon(doc, 'plus', 12))
    addTaskBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    addTaskBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openCreateTaskModal({ project: proj.originalName })
    })
    footRight.appendChild(addTaskBtn)

    footer.append(progWrap, footRight)
    card.append(cardBody, footer)
    grid.appendChild(card)
  }

  container.appendChild(grid)
}

// =============================================================================
// Logseq TODOs Pane (Embedded Triage Tab replacing the old Legacy Drawer button)
// =============================================================================
function renderLegacyPane(
  shell: HTMLElement,
  hubContainer: HTMLElement,
  paneActions: HTMLElement,
  ctx: UiContext,
  state: TasksHubState,
  opts?: { onLegacyCountChanged?: (count: number) => void }
): void {
  const { doc, todoSync } = ctx

  const subbar = doc.createElement('div')
  subbar.className = 'latm-hub-subbar'

  const markerTabs = doc.createElement('div')
  markerTabs.className = 'latm-preset-tabs'

  const controls = doc.createElement('div')
  controls.className = 'latm-subbar-controls'

  const refreshBtn = doc.createElement('button')
  refreshBtn.type = 'button'
  refreshBtn.className = 'latm-subbar-btn forbid-edit'
  refreshBtn.appendChild(createUiIcon(doc, 'refresh', 12))
  const refTxt = doc.createElement('span')
  refTxt.textContent = 'Refresh'
  refreshBtn.appendChild(refTxt)

  controls.append(refreshBtn)
  subbar.append(markerTabs, controls)
  shell.appendChild(subbar)

  const searchCtrl = createTopbarSearchControl(doc, hubContainer, {
    value: state.legacySearch,
    placeholder: 'Search TODOs...',
    ariaLabel: 'Search TODOs',
    expanded: Boolean(state.searchExpanded),
    onExpandedChange: (exp) => {
      state.searchExpanded = exp
    },
    onInput: (val) => {
      state.legacySearch = val
      renderLegacyBody()
    },
  })
  paneActions.append(searchCtrl.el)

  const body = doc.createElement('div')
  body.className = 'latm-hub-body'
  shell.appendChild(body)

  const updateLegacyBadgeInTopbar = (count: number) => {
    state.legacyCount = count
    opts?.onLegacyCountChanged?.(count)
    const tabBtn = hubContainer.querySelector('[data-latm-legacy-btn="true"]')
    if (!tabBtn) return
    let badge = tabBtn.querySelector('.latm-badge-count') as HTMLSpanElement | null
    if (count > 0) {
      if (!badge) {
        badge = doc.createElement('span')
        badge.className = 'latm-badge-count'
        tabBtn.appendChild(badge)
      }
      badge.textContent = String(count)
    } else if (badge) {
      badge.remove()
    }
  }

  const renderLegacyBody = () => {
    markerTabs.textContent = ''
    body.textContent = ''

    if (state.legacyLoading && state.legacyItems === null) {
      const loading = doc.createElement('div')
      loading.className = 'latm-empty-state'
      loading.textContent = 'Scanning graph for open Logseq TODO blocks...'
      body.appendChild(loading)
      return
    }

    const items = state.legacyItems ?? []

    // Build marker filter tabs from available markers
    const markerCounts = new Map<string, number>()
    for (const item of items) {
      const m = item.marker.toUpperCase()
      markerCounts.set(m, (markerCounts.get(m) ?? 0) + 1)
    }
    const markerOrder = ['TODO', 'DOING', 'NOW', 'WAITING', 'LATER']
    const presentMarkers = [
      ...markerOrder.filter((m) => markerCounts.has(m)),
      ...Array.from(markerCounts.keys()).filter((m) => !markerOrder.includes(m)),
    ]

    if (state.legacyMarkerFilter && !markerCounts.has(state.legacyMarkerFilter)) {
      state.legacyMarkerFilter = null
    }

    const addMarkerTab = (marker: string | null, label: string, count: number) => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-preset-tab forbid-edit ${state.legacyMarkerFilter === marker ? 'latm-preset-tab-active' : ''}`
      const lbl = doc.createElement('span')
      lbl.textContent = label
      const cnt = doc.createElement('span')
      cnt.className = 'latm-preset-count latm-tabular-nums'
      cnt.textContent = String(count)
      btn.append(lbl, cnt)
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        state.legacyMarkerFilter = marker
        renderLegacyBody()
      })
      markerTabs.appendChild(btn)
    }

    addMarkerTab(null, 'All', items.length)
    for (const m of presentMarkers) {
      addMarkerTab(m, m, markerCounts.get(m) ?? 0)
    }

    const q = state.legacySearch.trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (state.legacyMarkerFilter && item.marker.toUpperCase() !== state.legacyMarkerFilter) {
        return false
      }
      if (q) {
        const hay = `${item.marker} ${item.content} ${item.pageOriginalName}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    if (filtered.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-empty-state'
      empty.textContent =
        items.length === 0
          ? 'No unpromoted open Logseq TODO/DOING/LATER/NOW/WAITING blocks found.'
          : 'No Logseq TODOs match the current filter.'
      body.appendChild(empty)
      return
    }

    for (const item of filtered) {
      const row = doc.createElement('div')
      row.className = 'latm-legacy-row forbid-edit'

      const left = doc.createElement('div')
      left.className = 'latm-legacy-row-left'

      const markerBadge = doc.createElement('span')
      markerBadge.className = `latm-legacy-marker latm-legacy-marker-${item.marker.toLowerCase()}`
      markerBadge.textContent = item.marker

      const textCol = doc.createElement('div')
      textCol.className = 'latm-legacy-text-col'

      const contentEl = doc.createElement('div')
      contentEl.className = 'latm-legacy-content'
      contentEl.textContent = item.content

      const pageBtn = doc.createElement('button')
      pageBtn.type = 'button'
      pageBtn.className = 'latm-legacy-page-btn forbid-edit'
      pageBtn.textContent = item.pageOriginalName
      pageBtn.title = `Open ${item.pageOriginalName}`
      pageBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      pageBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        ctx.openPage(item.pageOriginalName, e.shiftKey)
      })

      textCol.append(contentEl, pageBtn)
      left.append(markerBadge, textCol)

      const right = doc.createElement('div')
      right.className = 'latm-legacy-row-right'

      const openBtn = doc.createElement('button')
      openBtn.type = 'button'
      openBtn.className = 'latm-subbar-btn forbid-edit'
      openBtn.title = 'Jump to block (Shift+Click for Right Sidebar)'
      openBtn.appendChild(createUiIcon(doc, 'externalLink', 12))
      const openLbl = doc.createElement('span')
      openLbl.textContent = 'Open'
      openBtn.appendChild(openLbl)
      openBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      openBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (e.shiftKey) {
          logseq.Editor.openInRightSidebar(item.uuid)
        } else {
          logseq.Editor.scrollToBlockInPage(item.pageOriginalName, item.uuid)
        }
      })

      const promoteBtn = doc.createElement('button')
      promoteBtn.type = 'button'
      promoteBtn.className = 'latm-btn latm-btn-primary latm-btn-sm forbid-edit'
      promoteBtn.textContent = 'Promote...'
      promoteBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      promoteBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        openPromoteModalForLegacyItem(ctx, item, () => {
          void loadLegacyItems()
        })
      })

      right.append(openBtn, promoteBtn)
      row.append(left, right)
      body.appendChild(row)
    }
  }

  const loadLegacyItems = async () => {
    state.legacyLoading = true
    refreshBtn.disabled = true
    if (state.legacyItems === null) renderLegacyBody()
    try {
      const items = await todoSync.queryLegacyTodos()
      state.legacyItems = items
      updateLegacyBadgeInTopbar(items.length)
    } finally {
      state.legacyLoading = false
      refreshBtn.disabled = false
      if (hubContainer.isConnected && state.activePane === 'legacy') {
        renderLegacyBody()
      }
    }
  }

  refreshBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  refreshBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    void loadLegacyItems()
  })

  if (state.legacyItems === null && !state.legacyLoading) {
    void loadLegacyItems()
  } else {
    renderLegacyBody()
  }
}
