import type { DeletedEntityRef } from '../model/graphState'
import { renameCustomPropertyKeysInFilter } from '../model/customProperties'
import type { FilterState, ProjectFilterState } from '../model/types'
import { sameUuid } from '../data/uuid'
import { parseEntityPageName } from '../model/naming'
import { deferRenderWhileTitleEditing } from '../ui/titleEditGuard'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { isCommentsOnlyChange } from '../data/store'
import type {
  EntityRecord,
  HubPane,
  HubViewState,
  ProjectRecord,
  TaskCreationDefaults,
  TaskRecord,
} from '../model/types'
import {
  cloneFilterState,
  cloneProjectFilterState,
  isDateLayout,
  removeProjectFromFilterList,
  rewriteStatusFilterList,
  type StatusFilterChanges,
} from '../model/views'
import { getDefaultStatusGroupTab, normalizeStatusGroupTab } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { asHostElement, isEditableElement, PLUGIN_UI_SELECTOR } from '../ui/dom'
import { createCommentsSection, type CommentsSection } from '../ui/commentsSection'
import { getEntityNewTaskDefaults, getHubNewTaskDefaults } from '../ui/newTaskDefaults'
import { stopEvents } from '../ui/popoverPosition'
import { reportFailure } from '../reportFailure'
import { clearCloneIndicators, syncCloneIndicators } from './cloneIndicators'
import { clearLinkedReferences, syncLinkedReferences } from './linkedReferences'
import { HubScrollHistory } from './hubScrollHistory'
import {
  findCommentsBlocks,
  guardHiddenCommentsBlock,
  HIDDEN_COMMENTS_BLOCK_CLASS,
  hideCommentsBlocks,
  type CommentsBlockGuard,
} from './commentsBlock'
import {
  clearDescriptionPlaceholderMarks,
  createDescriptionPlaceholderRow,
  DESCRIPTION_ACTIVATING_CLASS,
  FOREIGN_BLOCK_SCOPE,
  isTopLevelIn,
  iterateTopLevelBlocks,
  syncDescriptionPlaceholder,
} from './descriptionPlaceholder'
import {
  renderProjectHeader,
  type ProjectViewState,
} from '../ui/projectHeader'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { releaseEntityRail, renderEntityRail } from '../ui/entityRail'
import { renderStatusHistorySection, type StatusHistoryViewState } from '../ui/statusHistory'
import {
  renderTaskHeader,
  type TaskViewState,
} from '../ui/taskHeader'
import {
  clearTasksHubResources,
  closeActiveHubPopover,
  patchTasksHub,
  persistHubViewState,
  renderTasksHub,
  applyHubTempView,
  applyProjectLayout,
  applyTaskLayout,
  dismissHubTempView,
  type HubTempViewRequest,
  type TasksHubState,
} from '../ui/tasksHub'
import { rewriteEntityListViewFilters } from '../data/entityListViews'
import { rewriteLiveEntityListFilter } from '../ui/entityTaskList'
import { patchEntityTasksSection } from '../ui/entityTasksSection'
import { clearGroupedListResources } from '../ui/groupedList'
import { closeAllPopovers, closePopoversAnchoredIn } from '../ui/popoverManager'
import { clearProjectSelectionResources } from '../ui/projectSelection'
import { TASKS_HUB_PAGE_LOWER } from '../hubPage'
import {
  ENTITY_ROUTE_PENDING_CLASS,
  pageNameFromRouteHash,
  TASKS_HUB_ROUTE_CLASS,
} from '../routeHash'

type MountedKind = 'task' | 'project' | 'hub'

interface MountedView {
  kind: MountedKind
  pageLower: string
  containerEl: HTMLElement
  mountEl: HTMLDivElement
  renderedVersion: number
  /** Task/Project pages only: "Status Change History" section above Linked References. */
  historyEl?: HTMLDivElement
  /** `store.version` the history section was last rendered at. */
  historyRenderedVersion?: number
  /** Task/Project pages only: the "Comments" section above Status Change History (T-21183.4). */
  comments?: { el: HTMLDivElement; section: CommentsSection }
  /** Task/Project pages only: keeps the caret out of the hidden native `## Comments` block. */
  commentsGuard?: CommentsBlockGuard
  /** Task/Project views only: the page uuid, which a rename keeps (see `resolveMountedEntity`). */
  pageUuid?: string
  /** Main-view Task/Project views only (RED-6): keep a Wide-layout right rail mounted. */
  withRail?: boolean
  /** The `entity-rail` mount, a sibling `<aside>` directly inside `.page` (RED-6). */
  railEl?: HTMLElement
  /** `store.version` the rail was last rendered at; `undefined` while it is empty (not shown). */
  railRenderedVersion?: number
  /** Task/Project views only: the U-94 `Add description...` row shown on a page with no body block. */
  descriptionEl?: HTMLDivElement
  /**
   * U-94: set while the row's click is adding a block and opening its editor. `uuid` is `null`
   * until the block exists (any blank-bullet placeholder is held back), then that block's uuid
   * (held back until its editor shows). Dropped at `until` so a failed open never hides it for good.
   */
  descriptionPending?: { uuid: string | null; until: number }
}

/** How long a pending `Add description...` activation may hold the placeholder back (ms). */
const DESCRIPTION_PENDING_MS = 2000

/**
 * Supplies the UI state a Task/Project detail view renders with. The main view keys it by page
 * name (kept while navigating, dropped on graph switch); each Right Sidebar item owns its own,
 * so selection, collapsed sections and filters there never leak into the main view.
 */
interface EntityViewUiState {
  task(lowerName: string): TaskViewState
  project(lowerName: string): ProjectViewState
  history(lowerName: string): StatusHistoryViewState
}

/** A Task/Project detail view (header, Comments, Status Change History) mounted in one Right Sidebar item. */
interface MountedSidebarEntity extends MountedView {
  kind: 'task' | 'project'
  ui: EntityViewUiState
}

/** Session-only state of a Task or Project detail view (its list's filters: `data/entityListViews.ts`). */
function createEntityViewState(): TaskViewState & ProjectViewState {
  return {
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    selectedTasks: new Set(),
    selectionAnchor: { current: null },
  }
}

function createStatusHistoryViewState(): StatusHistoryViewState {
  return { collapsed: true }
}

interface MountedSidebarHub {
  itemEl: HTMLElement
  contentEl: HTMLElement
  mountEl: HTMLDivElement
  state: TasksHubState
  renderedVersion: number
  cleanupReadOnly: () => void
}

/**
 * Host classes of a mounted main-view Task/Project detail view (RED-6, RED-CLEAN-3): on
 * `#main-content-container` (widens `.cp__sidebar-main-content` like the Hub; `.latm-entity-wide`
 * is toggled by a `ResizeObserver` at `>= 860px` instead of a CSS container query so Logseq's
 * `#main-content-container` never gains layout containment or a stacking context) and on its
 * `.page` (the Wide two-column grid). Removed by `unmountMain()`, `resetForGraphChange()`, and
 * `destroy()`.
 */
const ENTITY_MAIN_CONTAINER_CLASS = 'latm-entity-main-container'
const ENTITY_PAGE_CLASS = 'latm-entity-page'
/**
 * On the main `.page` and `#main-content-container` while the side panel is open (`PageViewsManager.sidePanelOpen`): the Wide
 * two-pane layout's CSS (`ENTITY_WIDE_RULES`) only applies with it.
 */
const ENTITY_SIDE_PANEL_CLASS = 'latm-entity-side-panel'
/** On `#main-content-container` while a main detail view is mounted and the container is `>= 860px` wide. */
const ENTITY_WIDE_CLASS = 'latm-entity-wide'
const ENTITY_WIDE_MIN_WIDTH = 860

/** Every class the manager puts on host elements (page, main container, sidebar item, sections). */
const ALL_HOST_CLASSES = [
  'latm-hidden-native-title',
  'latm-hide-page-props',
  'latm-hide-raw-props',
  'latm-hide-hierarchy',
  'latm-hub-page',
  'latm-hub-main-container',
  'latm-hidden-hierarchy-section',
  'latm-hidden-raw-props-block',
  HIDDEN_COMMENTS_BLOCK_CLASS,
  ENTITY_MAIN_CONTAINER_CLASS,
  ENTITY_PAGE_CLASS,
  ENTITY_SIDE_PANEL_CLASS,
  ENTITY_WIDE_CLASS,
] as const

/** Removes every host class from `root`'s descendants. */
function clearHostClassesIn(root: ParentNode): void {
  root
    .querySelectorAll(ALL_HOST_CLASSES.map((c) => `.${c}`).join(', '))
    .forEach((el) => el.classList.remove(...ALL_HOST_CLASSES))
}

const EXTERNAL_EDITABLE_CONTEXT_SELECTOR =
  '#right-sidebar, #left-sidebar, .cp__cmdk, #ui__ac, .cp__settings-main, .ui__modal, .cp__header'

const BLOCKED_HUB_NAV_KEYS = new Set([
  'Enter',
  'i',
  'I',
  'a',
  'A',
  'o',
  'O',
  'Backspace',
  'Delete',
])

const BLOCKED_HUB_MOD_KEYS = new Set(['v', 'V', 'x', 'X', 'z', 'Z', 'y', 'Y'])

function isInsidePluginUi(target: EventTarget | null): boolean {
  const el = asHostElement(target)
  return Boolean(el?.closest(PLUGIN_UI_SELECTOR))
}

export class PageViewsManager {
  private ctx: UiContext
  private mountedMain: MountedView | null = null
  private mountedSidebarHubs = new Map<HTMLElement, MountedSidebarHub>()
  /** Task/Project detail views in Right Sidebar items, keyed by `.sidebar-item` element. */
  private mountedSidebarEntities = new Map<HTMLElement, MountedSidebarEntity>()
  /** Uncached entity page each sidebar item was read for once (lower-case; `openSidebarPage`). */
  private openedSidebarPages = new Map<HTMLElement, string>()
  private readonly mainEntityUi: EntityViewUiState = {
    task: (lowerName) => this.getTaskUiState(lowerName),
    project: (lowerName) => this.getProjectUiState(lowerName),
    history: (lowerName) => this.getStatusHistoryUiState(lowerName),
  }
  private pendingSidebarHubPane: HubPane | null = null
  /**
   * Main Hub pane requested via `setHubPane` before the persisted Hub view state was hydrated
   * (e.g. a startup `[[Projects]]` redirect): it wins over the persisted `activePane` then.
   */
  private pendingHubPane: HubPane | null = null
  /** Temporary view (F1.6) to open when the main Hub mounts next. */
  private pendingTempView: HubTempViewRequest | null = null
  private hubReadOnlyCleanup: (() => void) | null = null
  private taskSubtaskState = new Map<string, TaskViewState>()
  private projectViewState = new Map<string, ProjectViewState>()
  private statusHistoryViewState = new Map<string, StatusHistoryViewState>()
  private hubState: TasksHubState
  private hasHydratedHubViewState = false
  private syncing = false
  /** Set by `destroy()` (plugin unload): later syncs and refreshes are no-ops. */
  private destroyed = false
  /** Re-check after a U-94 `Add description...` activation's hold can have expired. */
  private descriptionRecheckTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * Lowercased Task/Project page name that `sync()` found no record for (or failed on): its
   * native page is shown instead of being pre-hidden (`ENTITY_ROUTE_PENDING_CLASS`). Cleared once
   * the route names another page.
   */
  private entityRouteFallbackLower: string | null = null
  private resyncRequested = false
  /**
   * RED-6: whether the main view's Task/Project pages show the side panel (two-pane layout, at
   * >= 860px). Off by default; session-only and shared by every entity page (kept across
   * navigation and graph switches, never persisted).
   */
  private sidePanelOpen = false
  /** Observes `#main-content-container` width while a main detail view is mounted (`>= 860px`). */
  private entityWideObserver: ResizeObserver | null = null
  private entityWideObservedEl: HTMLElement | null = null
  /** T-21239: the main Hub's scroll position per history entry. */
  private readonly hubScroll: HubScrollHistory

  constructor(ctx: UiContext) {
    this.ctx = ctx
    ctx.store.setOpenPagesSource(() => this.openEntityPages())
    this.hubScroll = new HubScrollHistory(ctx.doc, () => {
      const { activePane, tempView } = this.hubState
      return JSON.stringify([activePane, tempView?.label ?? null])
    })
    this.hubState = this.createInitialHubState()
    if (ctx.store.settings.hubViewState) {
      this.applyPersistedHubViewState(ctx.store.settings.hubViewState)
      this.hasHydratedHubViewState = true
    }
  }

  private createInitialHubState(): TasksHubState {
    const baseFilter = createDefaultFilterState(this.ctx.store.settings)
    return {
      activePane: 'tasks',
      preset: getDefaultStatusGroupTab('task', this.ctx.store.settings),
      taskViewMode: 'list',
      activeViewId: null,
      activeProjectViewId: null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: getDefaultStatusGroupTab('project', this.ctx.store.settings),
      projectViewMode: 'table',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: this.ctx.store.settings.showCompletedByDefault,
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: {
        ...baseFilter,
        groupBy: 'status',
      },
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set<string>(),
      expandedSubtasks: new Set<string>(),
      selectedTasks: new Set<string>(),
      selectionAnchor: { current: null },
      legacyCount: 0,
    }
  }

  private applyPersistedHubViewState(persisted: HubViewState): void {
    this.hubState.tempView = null
    const settings = this.ctx.store.settings
    const savedViews = settings.savedViews ?? []
    const projectSavedViews = settings.projectSavedViews ?? []

    const taskActiveView = persisted.tasks.activeViewId
      ? savedViews.find((v) => v.id === persisted.tasks.activeViewId) ?? null
      : null
    const taskPreset = normalizeStatusGroupTab('task', persisted.tasks.preset, settings)

    this.hubState.activePane = persisted.activePane === 'projects' ? 'projects' : 'tasks'
    this.hubState.preset = taskPreset
    applyTaskLayout(this.hubState, persisted.tasks)
    this.hubState.showSubtasks = persisted.tasks.showSubtasks !== false
    this.hubState.showClosedSubtasks = persisted.tasks.showClosedSubtasks === true
    this.hubState.activeViewId = taskActiveView ? taskActiveView.id : null
    this.hubState.filter = cloneFilterState(persisted.tasks.filter)

    const projActiveView = persisted.projects.activeViewId
      ? projectSavedViews.find((v) => v.id === persisted.projects.activeViewId) ?? null
      : null
    this.hubState.projectPreset = normalizeStatusGroupTab(
      'project',
      persisted.projects.preset,
      settings
    )
    applyProjectLayout(this.hubState, persisted.projects)
    this.hubState.activeProjectViewId = projActiveView ? projActiveView.id : null
    this.hubState.projectFilter = cloneProjectFilterState(persisted.projects.filter)

    const activeSearch =
      this.hubState.activePane === 'projects'
        ? this.hubState.projectFilter.search
        : this.hubState.filter.search
    this.hubState.searchExpanded = activeSearch.length > 0
  }

  /** Applies the persisted Hub view state once per graph; `true` when it did just now. */
  private hydrateHubViewStateIfNeeded(): boolean {
    if (this.hasHydratedHubViewState) return false
    if (!this.ctx.store.hasLoadedGraphStateFromPage) return false
    this.hasHydratedHubViewState = true
    const persisted = this.ctx.store.settings.hubViewState
    if (persisted) {
      this.applyPersistedHubViewState(persisted)
    }
    const pending = this.pendingHubPane
    this.pendingHubPane = null
    if (pending && pending !== this.hubState.activePane) {
      this.hubState.activePane = pending
      this.hubState.searchExpanded = false
      if (pending === 'tasks' || pending === 'projects') {
        persistHubViewState(this.ctx, this.hubState)
      }
    }
    return true
  }

  /**
   * Brings a mounted Hub up to the current store version. When the only change since its
   * last render is one entity's update (`store.lastChange`, S6.7) and `allowPatch`, the Hub is
   * patched in place (`patchTasksHub`: the edited row and the counts); otherwise, or when the
   * patch declines, it is fully re-rendered.
   */
  private refreshHub(
    mount: { mountEl: HTMLElement; renderedVersion: number },
    state: TasksHubState,
    compact: boolean,
    allowPatch = true
  ): void {
    const { store } = this.ctx
    // DT-4: never replace an inline title input mid-edit; catch up once the edit ends.
    if (deferRenderWhileTitleEditing(mount.mountEl, this.rerenderAfterTitleEdit)) return
    const change = store.lastChange
    const patched =
      allowPatch &&
      change.kind !== 'full' &&
      change.version === store.version &&
      mount.renderedVersion === store.version - 1 &&
      patchTasksHub(mount.mountEl, state, change)
    mount.renderedVersion = store.version
    if (patched) return
    renderTasksHub(mount.mountEl, this.ctx, state, compact ? { compact: true } : undefined)
  }

  /**
   * Drops every graph-scoped view: the mounted main view (Hub / Task / Project
   * header + comments + status history + right rail), sidebar views, and per-entity UI state keyed by page
   * name, so nothing from the previous graph leaks into the next one (page names
   * like `tasks/(t-1) ...` routinely collide across graphs). Call AFTER
   * `store.resetForGraphChange()` so the fresh Hub state derives its default
   * status tabs from the reset settings rather than the old graph's workflow.
   * The next `sync()` remounts views for the new graph. Also removes every host class
   * (`clearHostClassesIn`, Right Sidebar items included) and closes every open popover: each was
   * opened from the old graph's UI (a header pill, a rail Properties row, a Hub control) and would
   * otherwise stay on screen and act on an entity of the previous graph (RED-7).
   */
  public resetForGraphChange(): void {
    if (this.descriptionRecheckTimer) {
      clearTimeout(this.descriptionRecheckTimer)
      this.descriptionRecheckTimer = null
    }
    closeAllPopovers()
    this.unmountMain()
    this.hubScroll.reset()
    this.entityRouteFallbackLower = null
    this.hasHydratedHubViewState = false
    this.pendingSidebarHubPane = null
    this.pendingHubPane = null
    this.pendingTempView = null
    for (const itemEl of Array.from(this.mountedSidebarHubs.keys())) {
      this.unmountSidebarHub(itemEl)
    }
    for (const itemEl of Array.from(this.mountedSidebarEntities.keys())) {
      this.unmountSidebarEntity(itemEl)
    }
    clearDescriptionPlaceholderMarks(this.ctx.doc)
    clearCloneIndicators(this.ctx.doc)
    clearLinkedReferences(this.ctx.doc)
    clearHostClassesIn(this.ctx.doc)
    this.taskSubtaskState.clear()
    this.projectViewState.clear()
    this.statusHistoryViewState.clear()
    this.hubState = this.createInitialHubState()
  }

  private createSidebarHubState(): TasksHubState {
    this.hydrateHubViewStateIfNeeded()
    const nextPane = this.pendingSidebarHubPane ?? this.hubState.activePane
    this.pendingSidebarHubPane = null
    const { taskViewMode, projectViewMode } = this.hubState
    // List only. A Calendar or Timeline layout is kept, drawn as List (`toShownLayout`), so an active
    // saved view with it doesn't show as modified here, and updating it doesn't make it a List view.
    return {
      activePane: nextPane,
      preset: this.hubState.preset,
      taskViewMode: taskViewMode && isDateLayout(taskViewMode) ? taskViewMode : 'list',
      calendarMode: this.hubState.calendarMode,
      timelineZoom: this.hubState.timelineZoom,
      activeViewId: this.hubState.activeViewId ?? null,
      activeProjectViewId: this.hubState.activeProjectViewId ?? null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: this.hubState.projectPreset,
      projectViewMode: isDateLayout(projectViewMode) ? projectViewMode : 'list',
      projectSubModes: { ...this.hubState.projectSubModes },
      projectFilter: cloneProjectFilterState(this.hubState.projectFilter),
      showCompletedProjects: this.hubState.showCompletedProjects,
      showSubtasks: this.hubState.showSubtasks,
      showClosedSubtasks: this.hubState.showClosedSubtasks === true,
      filter: cloneFilterState(this.hubState.filter),
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: this.hubState.legacyItems,
      legacyLoading: false,
      collapsedGroups: new Set<string>(),
      expandedSubtasks: new Set<string>(),
      selectedTasks: new Set<string>(),
      selectionAnchor: { current: null },
      selectedProjects: new Set<string>(),
      projectSelectionAnchor: { current: null },
      legacyCount: this.hubState.legacyCount,
      ephemeralViewState: true,
      compact: true,
    }
  }

  /**
   * Applies status renames/deletes to the filters held by the main and sidebar Hubs. They
   * are not re-read from `hubViewState` after hydration, so stale names would otherwise stay
   * on screen and be persisted again by the next view change. Does not re-render.
   */
  public rewriteHubStatusFilters(
    taskChanges: StatusFilterChanges,
    projectChanges: StatusFilterChanges
  ): void {
    for (const state of this.liveFilterHolders()) {
      state.filter.statuses = rewriteStatusFilterList(
        state.filter.statuses,
        taskChanges.renamedMap,
        taskChanges.deletedLower
      ).updated
      state.projectFilter.statuses = rewriteStatusFilterList(
        state.projectFilter.statuses,
        projectChanges.renamedMap,
        projectChanges.deletedLower
      ).updated
    }
    this.rewriteEntityListFilters((filter) => {
      const { updated, changed } = rewriteStatusFilterList(
        filter.statuses,
        taskChanges.renamedMap,
        taskChanges.deletedLower
      )
      return changed ? { ...filter, statuses: updated } : filter
    })
  }

  /**
   * Applies `rewrite` to the task filters of every Project / Task page's list in the open graph:
   * the saved ones, and the copies mounted pages hold. Does not re-render.
   */
  private rewriteEntityListFilters(rewrite: (filter: FilterState) => FilterState): void {
    const graphUrl = this.ctx.store.lastHydratedGraphUrl
    if (graphUrl) rewriteEntityListViewFilters(this.ctx.doc, graphUrl, rewrite)
    if (this.mountedMain) rewriteLiveEntityListFilter(this.mountedMain.mountEl, rewrite)
    for (const { mountEl } of this.mountedSidebarEntities.values()) rewriteLiveEntityListFilter(mountEl, rewrite)
  }

  /**
   * Every live filter pair the rewrites above must reach: the main and sidebar Hub states, plus
   * the pre-temp-view snapshot of an open temporary view (F1.6), which closing it restores.
   */
  private liveFilterHolders(): Array<Pick<TasksHubState, 'filter' | 'projectFilter'>> {
    const states = [this.hubState, ...Array.from(this.mountedSidebarHubs.values(), (e) => e.state)]
    return states.flatMap((state) => (state.tempView ? [state, state.tempView.restore] : [state]))
  }

  /** Custom property key renames (Settings) applied to every mounted Hub's live filters/sorts. */
  public rewriteHubCustomPropertyKeys(
    taskRenames: ReadonlyMap<string, string>,
    projectRenames: ReadonlyMap<string, string>
  ): void {
    for (const state of this.liveFilterHolders()) {
      state.filter = renameCustomPropertyKeysInFilter(state.filter, taskRenames)
      state.projectFilter = renameCustomPropertyKeysInFilter(state.projectFilter, projectRenames)
    }
    this.rewriteEntityListFilters((filter) => renameCustomPropertyKeysInFilter(filter, taskRenames))
  }

  /** Applies `task` / `project` to every mounted Hub's live filters (e.g. U-29 option edits). */
  public rewriteHubFilters(
    task: (filter: FilterState) => FilterState,
    project: (filter: ProjectFilterState) => ProjectFilterState
  ): void {
    for (const state of this.liveFilterHolders()) {
      state.filter = task(state.filter)
      state.projectFilter = project(state.projectFilter)
    }
    this.rewriteEntityListFilters(task)
  }

  /**
   * Drops a deleted entity from the live state of every mounted Hub (main + sidebar), which
   * is never re-read from `hubViewState`: a deleted project leaves the task project filter
   * (a deleted task's custom rank lived on its own page, so there is nothing to prune). Without
   * this the Hub keeps filtering on the deleted project and its next view-state save writes it
   * back to `[[Tasks]]`.
   * Called via `EntityMutations.setEntityDeletedListener` before the store re-renders.
   */
  public pruneDeletedEntityFromHubs(deleted: DeletedEntityRef): void {
    if (deleted.entityType !== 'project') return
    for (const state of this.liveFilterHolders()) {
      state.filter.projects = removeProjectFromFilterList(state.filter.projects, deleted.ticketId)
    }
  }

  public setPendingSidebarHubPane(pane: HubPane): void {
    let updatedExisting = false
    for (const entry of this.mountedSidebarHubs.values()) {
      if (!entry.mountEl.isConnected) continue
      entry.state.activePane = pane
      entry.state.searchExpanded = false
      entry.renderedVersion = this.ctx.store.version
      renderTasksHub(entry.mountEl, this.ctx, entry.state, { compact: true })
      updatedExisting = true
    }
    if (!updatedExisting) {
      this.pendingSidebarHubPane = pane
    } else {
      this.pendingSidebarHubPane = null
    }
  }

  /**
   * Opens an unsaved temporary Hub view (F1.6) filtered to one Status/Priority value: applied
   * now when the main Hub is mounted, else when it mounts next (the caller navigates there).
   */
  public openHubTempView(req: HubTempViewRequest): void {
    closeActiveHubPopover()
    if (this.mountedMain?.kind === 'hub' && this.mountedMain.mountEl.isConnected) {
      this.hydrateHubViewStateIfNeeded()
      this.hubScroll.freeze()
      applyHubTempView(this.hubState, req)
      this.mountedMain.renderedVersion = this.ctx.store.version
      renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
      return
    }
    this.pendingTempView = req
  }

  /**
   * Drops `req` if it is still the pending temporary view (the navigation to the Hub failed),
   * so a later, unrelated Hub open does not show it. A newer request is left alone.
   */
  public cancelPendingTempView(req: HubTempViewRequest): void {
    if (this.pendingTempView === req) this.pendingTempView = null
  }

  /** Applies a pending temporary view to the main Hub state; call after hydration. */
  private consumePendingTempView(): void {
    if (!this.pendingTempView) return
    applyHubTempView(this.hubState, this.pendingTempView)
    this.pendingTempView = null
  }

  /**
   * The plugin is about to restore the main route to `pageName` after Logseq redirected away from
   * it (`EntityMutations.setRouteRestoringListener`): on the Hub, the scroll position is kept.
   */
  public onRouteRestoring(pageName: string): void {
    if (pageName.trim().toLowerCase() === TASKS_HUB_PAGE_LOWER) this.hubScroll.keepPositionOnNextVisit()
  }

  /**
   * Handles opening the Hub in the main view when it is already there and at (or near) the top:
   * scrolls to the top and returns `true`, so the caller doesn't push a duplicate history entry
   * (Logseq OG pushes one even for the current page). `false` when the caller has to navigate,
   * including from a scrolled-down Hub: the new entry opens at the top and Back returns to the
   * position left behind.
   */
  public reopenMountedHub(): boolean {
    if (this.destroyed || !this.syncHubRoute()) return false
    const pageEl = this.findMainPageContainer()
    if (!pageEl || !this.isViewMountedIn(this.mountedMain, pageEl, TASKS_HUB_PAGE_LOWER)) return false
    if (!this.hubScroll.isNearTop()) return false
    this.hubScroll.scrollToTop()
    return true
  }

  public setHubPane(pane: HubPane): void {
    // Hydrate first so the persisted state can't later overwrite this choice; if the graph state
    // isn't loaded yet, remember the pane for when hydration does run.
    this.hydrateHubViewStateIfNeeded()
    if (!this.hasHydratedHubViewState) {
      this.pendingHubPane = pane
      this.hubState.activePane = pane
      return
    }
    const changed = this.hubState.activePane !== pane || Boolean(this.hubState.searchExpanded)
    if (!changed) return
    this.hubScroll.freeze()
    closeActiveHubPopover()
    this.hubState.searchExpanded = false
    this.hubState.activePane = pane
    if (pane === 'tasks' || pane === 'projects') {
      persistHubViewState(this.ctx, this.hubState)
    }
    if (this.mountedMain?.kind === 'hub' && this.mountedMain.mountEl.isConnected) {
      this.mountedMain.renderedVersion = this.ctx.store.version
      renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
    }
  }

  private updateLegacyBadgeInMount(mountEl: HTMLElement, count: number): boolean {
    const btn = mountEl.querySelector('[data-latm-legacy-btn="true"]')
    if (!btn) return false
    let badge = btn.querySelector('.latm-badge-count') as HTMLSpanElement | null
    if (count > 0) {
      if (!badge) {
        badge = this.ctx.doc.createElement('span')
        badge.className = 'latm-badge-count'
        btn.appendChild(badge)
      }
      badge.textContent = String(count)
    } else if (badge) {
      badge.remove()
    }
    return true
  }

  public setLegacyCount(count: number): void {
    const changed = this.hubState.legacyCount !== count
    this.hubState.legacyCount = count
    if (changed && this.mountedMain?.kind === 'hub' && this.mountedMain.mountEl.isConnected) {
      if (!this.updateLegacyBadgeInMount(this.mountedMain.mountEl, count)) {
        renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
      }
    }
    for (const entry of this.mountedSidebarHubs.values()) {
      const entryChanged = entry.state.legacyCount !== count
      entry.state.legacyCount = count
      if (entryChanged && entry.mountEl.isConnected) {
        if (!this.updateLegacyBadgeInMount(entry.mountEl, count)) {
          renderTasksHub(entry.mountEl, this.ctx, entry.state, { compact: true })
        }
      }
    }
  }

  public async refreshLegacyCount(): Promise<void> {
    const items = await this.ctx.todoSync.queryLegacyTodos()
    this.hubState.legacyItems = items
    this.setLegacyCount(items.length)
    if (
      this.mountedMain?.kind === 'hub' &&
      this.mountedMain.mountEl.isConnected &&
      this.hubState.activePane === 'legacy'
    ) {
      renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
    }
    for (const entry of this.mountedSidebarHubs.values()) {
      entry.state.legacyItems = items
      if (entry.mountEl.isConnected && entry.state.activePane === 'legacy') {
        renderTasksHub(entry.mountEl, this.ctx, entry.state, { compact: true })
      }
    }
  }

  /**
   * Re-checks what depends on the rendered blocks of every mounted Task/Project view: the hidden
   * `## Comments` block (T-21183.4) and the `Add description...` placeholder (U-94).
   * `HostDomObserver` calls it synchronously on each mutation batch (pre-paint), so a page that
   * just gained a body block (Enter or click in the blank first bullet) never paints the
   * placeholder for a frame before the debounced `sync()` runs. It therefore has to stay cheap: one
   * query over the page's rendered property rows, then a walk that stops at the first top-level
   * block that rules the placeholder out.
   */
  public syncPageBlocks(): void {
    if (this.destroyed) return
    const views: MountedView[] = []
    if (this.mountedMain) views.push(this.mountedMain)
    for (const entry of this.mountedSidebarEntities.values()) views.push(entry)
    for (const mounted of views) {
      if (mounted.kind === 'hub' || !mounted.mountEl.isConnected) continue
      // Same lookup as the click path and `renderEntityView`: follows a just-renamed page.
      const entity = this.resolveMountedEntity(mounted, mounted.pageLower)
      if (entity) this.syncEntityBlocks(mounted, entity)
    }
  }

  /**
   * Synchronous no-flash fast path for the main view, driven by the host URL hash instead of
   * the `getCurrentPage()` IPC: the Tasks Hub (`syncHubRoute`) and Task/Project detail views
   * (`syncEntityRoute`). `HostDomObserver` calls this from its MutationObserver callback, a
   * microtask that runs before the browser paints, and `main.ts` on every route change.
   */
  public syncMainRoute(): void {
    if (this.destroyed) return
    const routeName = this.readRoutePageName()
    this.syncHubRoute(false, routeName)
    this.syncEntityRoute(routeName)
  }

  /**
   * Synchronous `[[Tasks Hub]]` fast path. Toggles `TASKS_HUB_ROUTE_CLASS` on the host `<html>`
   * (CSS pre-hides the native page) and, on the Hub route, mounts the Hub into the main page
   * container as soon as Logseq has rendered it, so the native page is never shown.
   *
   * Returns `true` when the route is the Hub (whether or not it could mount yet). With
   * `force`, an already-mounted Hub is re-synced through `mountHub` (classes, guards, render on a
   * newer store version); without it, an already-mounted Hub is left alone so frequent
   * mutation callbacks stay cheap. `routeName` is the already-read hash page name, if any.
   */
  public syncHubRoute(force = false, routeName = this.readRoutePageName()): boolean {
    const isHubRoute = routeName?.toLowerCase() === TASKS_HUB_PAGE_LOWER
    this.setRootClass(TASKS_HUB_ROUTE_CLASS, isHubRoute)
    if (!isHubRoute) {
      this.hubScroll.leave()
      // Leaving the Hub closes its temporary view (F1.6), unless one is on its way in.
      if (!this.pendingTempView) dismissHubTempView(this.hubState)
      return false
    }
    // So does Back / Forward from one Hub visit to another, where the Hub stays mounted.
    const closedTempView =
      this.hubScroll.visit() && !this.pendingTempView && dismissHubTempView(this.hubState)

    const pageEl = this.findMainPageContainer()
    // No page yet, or Logseq still shows the previous route's page: the next mutation retries.
    if (!pageEl || this.isContainerStaleFor(pageEl, TASKS_HUB_PAGE_LOWER)) return true
    const alreadyMounted = this.isViewMountedIn(this.mountedMain, pageEl, TASKS_HUB_PAGE_LOWER)
    if (alreadyMounted && closedTempView && this.mountedMain) {
      closeActiveHubPopover()
      this.mountedMain.renderedVersion = this.ctx.store.version
      renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
    }
    if (alreadyMounted && !force) {
      this.hubScroll.mounted(false)
      return true
    }
    this.ctx.ensureHydrated?.('hub-mount', { forceIfEmpty: true })
    // mountHub has no await, so the Hub is in the DOM when this returns.
    this.mountHub(pageEl).catch((err: unknown) => {
      console.error('[logseq-advanced-task-manager] Tasks Hub mount failed:', err)
    })
    this.hubScroll.mounted(!alreadyMounted)
    return true
  }

  /**
   * Synchronous Task/Project detail-view fast path (DT-7), the entity-page counterpart of
   * `syncHubRoute`. On a `Tasks/(T-N) ...` / `Projects/(P-N) ...` route it mounts the detail view
   * as soon as the main page container shows that page and the store already holds its record,
   * and keeps `ENTITY_ROUTE_PENDING_CLASS` on the host `<html>` (CSS pre-hides the whole native
   * page) until the view is mounted. A record the store doesn't hold yet is left to `sync()`
   * (which refreshes the page from Logseq, then mounts or falls back to the native page).
   * Mounted views are never re-rendered here, so frequent mutation callbacks stay cheap.
   */
  private syncEntityRoute(routeName = this.readRoutePageName()): void {
    const lower = parseEntityPageName(routeName)?.lowerName ?? null
    if (this.entityRouteFallbackLower !== lower) this.entityRouteFallbackLower = null
    this.setRootClass(
      ENTITY_ROUTE_PENDING_CLASS,
      lower !== null && this.entityRouteFallbackLower !== lower && !this.tryMountEntityRoute(lower)
    )
  }

  /**
   * Whether the main view shows page `lower`'s detail view, mounting it first when the main
   * container already renders that page and the store holds its record. The common case, an
   * already-mounted view, is answered without DOM queries.
   */
  private tryMountEntityRoute(lower: string): boolean {
    const mounted = this.mountedMain
    if (mounted?.pageLower === lower && mounted.mountEl.isConnected && mounted.containerEl.isConnected) {
      return true
    }
    const pageEl = this.findMainPageContainer()
    // No page yet, or Logseq still shows the previous route's page: the next mutation retries.
    if (!pageEl || this.isContainerStaleFor(pageEl, lower)) return false
    const entity = this.resolveMountedEntity(mounted, lower)
    if (!entity) {
      // Logseq's rename redirect lands before `renameEntity` moves the store record: keep showing
      // the same ticket's view rather than pre-hiding (blanking) the page; the store's rename
      // notify then re-keys it, and `sync()` corrects a different page reusing the ticket ID.
      const ticketId = parseEntityPageName(lower)?.ticketId
      return Boolean(
        mounted?.mountEl.isConnected &&
          mounted.containerEl === pageEl &&
          ticketId &&
          parseEntityPageName(mounted.pageLower)?.ticketId === ticketId
      )
    }
    this.mountMainEntityView(pageEl, entity)
    return true
  }

  /** Adds or removes a route class on the host `<html>`, touching it only on a change. */
  private setRootClass(className: string, on: boolean): void {
    const root = this.ctx.doc.documentElement
    if (root && root.classList.contains(className) !== on) {
      root.classList.toggle(className, on)
    }
  }

  /** The page name in the host URL hash (Logseq OG `#/page/<name>` routes), or `null`. */
  private readRoutePageName(): string | null {
    let hash = ''
    try {
      hash = this.ctx.doc.defaultView?.location?.hash ?? ''
    } catch {
      return null
    }
    return pageNameFromRouteHash(hash)
  }

  /**
   * Whether `pageEl` still shows a page other than `expectedLower` (the hash changes before
   * Logseq re-renders). Judged by the native title's `data-ref`, else its text; a page without a
   * title counts as current.
   */
  private isContainerStaleFor(pageEl: HTMLElement, expectedLower: string): boolean {
    const titleEl = pageEl.querySelector('.ls-page-title [data-ref], .ls-page-title .title')
    if (!titleEl) return false
    const name = (titleEl.getAttribute('data-ref') ?? titleEl.textContent ?? '').trim().toLowerCase()
    return Boolean(name) && name !== expectedLower
  }

  public async sync(): Promise<void> {
    if (this.destroyed) return
    if (this.syncing) {
      this.resyncRequested = true
      return
    }
    this.syncing = true
    let unresolvedEntityLower: string | null = null
    try {
      this.syncRightSidebarPages()

      // The hash already names the Hub: mount without waiting on the getCurrentPage IPC.
      if (this.syncHubRoute(true)) return

      const currentPage = (await logseq.Editor.getCurrentPage()) as {
        originalName?: string
        name?: string
      } | null
      if (this.destroyed) return
      const rawName =
        typeof currentPage?.originalName === 'string'
          ? currentPage.originalName
          : typeof currentPage?.name === 'string'
            ? currentPage.name
            : ''
      const lowerName = rawName.trim().toLowerCase()

      // The route moved to the Hub during the IPC; don't act on the stale page name.
      if (this.syncHubRoute(true)) return

      const mainPageEl = this.findMainPageContainer()
      if (!mainPageEl || !lowerName) {
        this.unmountMain()
        return
      }

      if (lowerName === TASKS_HUB_PAGE_LOWER) {
        this.ctx.ensureHydrated?.('hub-mount', { forceIfEmpty: true })
        await this.mountHub(mainPageEl)
        return
      }

      const parsed = parseEntityPageName(rawName)
      if (!parsed) {
        this.unmountMain()
        return
      }
      // Until the view mounts, a failure below shows this page natively rather than blank.
      unresolvedEntityLower = parsed.lowerName

      if (!this.ctx.store.hasHydratedGraph) {
        this.ctx.ensureHydrated?.('entity-page-mount')
      }

      let entity = this.resolveMountedEntity(this.mountedMain, lowerName)
      // Found only through the mounted view's page uuid: refresh first, so a different page now
      // reusing the ticket ID at this route is read rather than shown as the mounted one.
      if (!entity || entity.lowerName !== lowerName) {
        await this.ctx.store.refreshPages([rawName], { opened: true })
        if (this.destroyed) return
        entity = this.resolveMountedEntity(this.mountedMain, lowerName)
      }

      if (!entity) {
        this.unmountMain()
        return
      }

      this.mountMainEntityView(mainPageEl, entity)
      unresolvedEntityLower = null
    } finally {
      this.syncing = false
      if (!this.destroyed) {
        if (unresolvedEntityLower !== null) this.entityRouteFallbackLower = unresolvedEntityLower
        // Settle the entity-route pre-hide against what is mounted now.
        this.syncEntityRoute()
        this.syncCloneIndicators()
        this.syncLinkedReferences()
      }
      if (this.resyncRequested && !this.destroyed) {
        this.resyncRequested = false
        void this.sync()
      }
    }
  }

  /**
   * U-116: `<source ID> cloned as` before clones' pills in the Linked References of every mounted Task/Project view
   * (main and Right Sidebar). Needs the views mounted, so it also runs at the end of `sync()`.
   */
  public syncCloneIndicators(): void {
    if (this.destroyed) return
    syncCloneIndicators(this.ctx, this.getEntityPageLowerAt)
  }

  /**
   * T-21261: leaves child Tasks out of the Linked References of every mounted Task/Project view and
   * corrects the count. Like `syncCloneIndicators`, needs the views mounted.
   */
  public syncLinkedReferences(): void {
    if (this.destroyed) return
    syncLinkedReferences(this.ctx, this.getEntityPageLowerAt)
  }

  /** Whether a Tasks Hub or Task/Project view is mounted, in the main view or the Right Sidebar. */
  public hasMountedViews(): boolean {
    return (
      this.mountedMain !== null ||
      this.mountedSidebarHubs.size > 0 ||
      this.mountedSidebarEntities.size > 0
    )
  }

  /**
   * What the New Task shortcut (T-21306) pre-fills: as the create button of the view in
   * `sidebarItem`, or in the main view for `null`. `undefined` when no Hub or Task/Project view is there.
   */
  public getNewTaskDefaults(sidebarItem: HTMLElement | null): TaskCreationDefaults | undefined {
    const sidebarHub = sidebarItem && this.mountedSidebarHubs.get(sidebarItem)
    if (sidebarHub) return getHubNewTaskDefaults(this.ctx, sidebarHub.state)
    const view = sidebarItem ? this.mountedSidebarEntities.get(sidebarItem) : this.mountedMain
    // Logseq already replaced the page; its view is unmounted on the next sync.
    if (!view?.mountEl.isConnected) return undefined
    if (view.kind === 'hub') return getHubNewTaskDefaults(this.ctx, this.hubState)
    const entity = this.resolveMountedEntity(view, view.pageLower)
    return entity ? getEntityNewTaskDefaults(this.ctx, entity) : undefined
  }

  /** The Task/Project page (lower-case) whose mounted view contains `el`, or `null`. */
  private readonly getEntityPageLowerAt = (el: Element): string | null => {
    const views = [this.mountedMain, ...this.mountedSidebarEntities.values()]
    const view = views.find((v) => v && v.kind !== 'hub' && v.containerEl.contains(el))
    return view?.pageLower ?? null
  }

  /** Re-runs the renders `deferRenderWhileTitleEditing` skipped (one shared instance dedupes). */
  private readonly rerenderAfterTitleEdit = (): void => {
    this.refreshMounted({ allowPatch: false })
  }

  /**
   * Brings every mounted view up to date after a store change. Pass `allowPatch: false` when view
   * state changed instead: updating just the changed row (`store.lastChange`) would miss that.
   */
  public refreshMounted({ allowPatch = true }: { allowPatch?: boolean } = {}): void {
    if (this.destroyed) return
    // Re-render sidebar Task/Project headers even without a store change: a per-page
    // "Show raw properties" toggle also lands here.
    this.syncRightSidebarPages({ forceEntityRender: true, allowPatch })
    for (const entry of this.mountedSidebarHubs.values()) {
      if (!entry.mountEl.isConnected) continue
      this.refreshHub(entry, entry.state, true)
    }
    if (!this.mountedMain) return
    if (!this.mountedMain.mountEl.isConnected) {
      void this.sync()
      return
    }

    if (this.mountedMain.kind === 'hub') {
      // Newly applied persisted view state changes more than the list: render in full.
      const hydratedNow = this.hydrateHubViewStateIfNeeded()
      this.refreshHub(this.mountedMain, this.hubState, false, !hydratedNow)
      return
    }

    const entity = this.resolveMountedEntity(this.mountedMain, this.mountedMain.pageLower)
    if (!entity) {
      this.unmountMain()
      // Converted to the other type (U-22): the route may already show its new page.
      this.syncMainRoute()
      return
    }

    this.applyPageClasses(this.mountedMain.containerEl, entity)
    this.renderEntityView(this.mountedMain, entity, this.mainEntityUi, true, allowPatch)
  }

  public destroy(): void {
    // In-flight `sync()`/`mountHub()` awaits check this and never remount after teardown (T-03).
    this.destroyed = true
    this.ctx.store.setOpenPagesSource(null)
    this.openedSidebarPages.clear()
    // Popovers opened from these views (header pills, rail Properties rows, Hub controls) render
    // on <body>, outside the mounts removed below (`main.ts` also calls it for other modules).
    closeAllPopovers()
    if (this.descriptionRecheckTimer) {
      clearTimeout(this.descriptionRecheckTimer)
      this.descriptionRecheckTimer = null
    }
    this.ctx.doc.documentElement?.classList.remove(TASKS_HUB_ROUTE_CLASS, ENTITY_ROUTE_PENDING_CLASS)
    this.hubScroll.destroy()
    this.unmountMain()
    for (const itemEl of Array.from(this.mountedSidebarHubs.keys())) {
      this.unmountSidebarHub(itemEl)
    }
    for (const itemEl of Array.from(this.mountedSidebarEntities.keys())) {
      this.unmountSidebarEntity(itemEl)
    }
    this.ctx.doc
      .querySelectorAll(
        '[data-latm-mount="task-header"], [data-latm-mount="project-header"], [data-latm-mount="tasks-hub"], [data-latm-mount="comments"], [data-latm-mount="status-history"], [data-latm-mount="entity-rail"], [data-latm-mount="description-placeholder"]'
      )
      .forEach((el) => el.remove())
    clearDescriptionPlaceholderMarks(this.ctx.doc)
    clearCloneIndicators(this.ctx.doc)
    clearLinkedReferences(this.ctx.doc)
    clearHostClassesIn(this.ctx.doc)
  }

  private findMainPageContainer(): HTMLElement | null {
    const { doc } = this.ctx
    const pageEl = doc.querySelector('#main-content-container .page') as HTMLElement | null
    if (pageEl) return pageEl
    const blocksInner = doc.querySelector(
      '#main-content-container .page-blocks-inner'
    ) as HTMLElement | null
    return blocksInner?.parentElement ?? null
  }

  private getMainContentContainer(): HTMLElement | null {
    return this.ctx.doc.querySelector('#main-content-container') as HTMLElement | null
  }

  private createMountElement(
    mountType:
      | 'tasks-hub'
      | 'task-header'
      | 'project-header'
      | 'comments'
      | 'status-history'
      | 'description-placeholder'
  ): HTMLDivElement
  private createMountElement(mountType: 'entity-rail', tagName: 'aside'): HTMLElement
  private createMountElement(mountType: string, tagName: 'div' | 'aside' = 'div'): HTMLElement {
    const mountEl = this.ctx.doc.createElement(tagName)
    mountEl.setAttribute('data-latm-mount', mountType)
    mountEl.className = 'forbid-edit'
    // Keep mouse interactions inside plugin UI from bubbling into Logseq's outliner editor
    stopEvents(mountEl, ['mousedown', 'mouseup', 'click'])
    return mountEl
  }

  private async mountHub(pageEl: HTMLElement): Promise<void> {
    const blocksInner = pageEl.querySelector('.page-blocks-inner') as HTMLElement | null
    const insertParent = blocksInner?.parentElement ?? pageEl

    if (this.isViewMountedIn(this.mountedMain, pageEl, TASKS_HUB_PAGE_LOWER)) {
      this.applyHubPageClasses(pageEl)
      this.attachHubReadOnlyGuards()
      if (this.pendingTempView) {
        this.hydrateHubViewStateIfNeeded()
        this.consumePendingTempView()
        this.refreshHub(this.mountedMain, this.hubState, false, false)
        return
      }
      if (this.mountedMain.renderedVersion !== this.ctx.store.version) {
        const hydratedNow = this.hydrateHubViewStateIfNeeded()
        this.refreshHub(this.mountedMain, this.hubState, false, !hydratedNow)
      }
      return
    }

    this.unmountMain()
    this.hydrateHubViewStateIfNeeded()
    this.consumePendingTempView()

    const mountEl = this.createMountElement('tasks-hub')

    if (blocksInner) {
      insertParent.insertBefore(mountEl, blocksInner)
    } else {
      insertParent.prepend(mountEl)
    }

    this.mountedMain = {
      kind: 'hub',
      pageLower: TASKS_HUB_PAGE_LOWER,
      containerEl: pageEl,
      mountEl,
      renderedVersion: this.ctx.store.version,
    }

    this.applyHubPageClasses(pageEl)
    this.attachHubReadOnlyGuards()
    this.blurNativeMainEditorIfFocused()

    renderTasksHub(mountEl, this.ctx, this.hubState)
    void this.refreshLegacyCount()
  }

  /** Mounts (or brings up to date) the main view's Task/Project detail view. */
  private mountMainEntityView(pageEl: HTMLElement, entity: TaskRecord | ProjectRecord): void {
    // U-7: record the opened page's content, so blank edits to it don't stamp `edited::`
    // (a no-op once recorded; retried on later calls while Logseq is still indexing).
    void this.ctx.store.primeContentBaseline(entity.originalName)
    if (this.isViewMountedIn(this.mountedMain, pageEl, entity.lowerName)) {
      this.applyPageClasses(pageEl, entity)
      this.renderEntityView(this.mountedMain, entity, this.mainEntityUi, false)
      return
    }

    this.unmountMain()
    const mounted = this.createEntityView(pageEl, entity, { compact: false })
    // RED-6: only the main view gets the Wide right rail, never a Right Sidebar item.
    mounted.withRail = true
    this.mountedMain = mounted
    this.applyPageClasses(pageEl, entity)
    this.renderEntityView(mounted, entity, this.mainEntityUi, true)
    this.ctx.onEntityPageOpened?.(entity.originalName)
  }

  /**
   * Whether `mounted` is still the connected view of page `lower` (the Hub, or a Task/Project
   * detail view; a page name fixes the kind) inside `pageEl`, so it can be updated in place
   * instead of remounted.
   */
  private isViewMountedIn(
    mounted: MountedView | null | undefined,
    pageEl: HTMLElement,
    lower: string
  ): mounted is MountedView {
    return Boolean(
      mounted &&
        mounted.pageLower === lower &&
        mounted.mountEl.isConnected &&
        mounted.containerEl === pageEl
    )
  }

  /**
   * Page `lower`'s record for `mounted`, the view showing it. A rename moves the store record and
   * Logseq's route/DOM in either order, and a view may sync several times in between (e.g. the
   * store's rename notify, then the `edited::` write), so when `lower` is not in the store the
   * record with the view's entity type, ticket ID and page uuid is used instead, whichever name
   * the view was last keyed by (M-21). The view (with the main view's page-name-keyed UI state)
   * is then re-keyed to the record's name: updated in place, never remounted. A page converted to
   * the other type (U-22) keeps its uuid too, but needs a view of that type: the view stays keyed
   * by the old name, so its caller remounts it.
   */
  private resolveMountedEntity(
    mounted: MountedView | null | undefined,
    lower: string
  ): TaskRecord | ProjectRecord | null {
    // Through the store, since the page may have been re-indexed under a new uuid (T-21294).
    const isSamePage = (e: EntityRecord) =>
      Boolean(mounted?.pageUuid) &&
      (sameUuid(mounted?.pageUuid, e.uuid) ||
        sameUuid(this.ctx.store.getEntityByUuid(mounted?.pageUuid)?.uuid, e.uuid))
    let entity = this.ctx.store.getEntityByPageName(lower)
    if (!entity && mounted?.pageUuid) {
      const wanted = parseEntityPageName(lower)
      const shown = parseEntityPageName(mounted.pageLower)
      if (wanted && shown && wanted.entityType === shown.entityType && wanted.ticketId === shown.ticketId) {
        entity =
          this.ctx.store
            .getEntitiesByTicketId(wanted.ticketId)
            .find((e) => e.entityType === wanted.entityType && isSamePage(e)) ?? null
      }
    }
    if (
      !mounted ||
      !entity ||
      mounted.pageLower === entity.lowerName ||
      mounted.kind !== entity.entityType ||
      !isSamePage(entity)
    ) {
      return entity
    }
    if (mounted === this.mountedMain) {
      const maps: Map<string, unknown>[] = [
        this.taskSubtaskState,
        this.projectViewState,
        this.statusHistoryViewState,
      ]
      for (const states of maps) {
        const state = states.get(mounted.pageLower)
        if (state !== undefined && !states.has(entity.lowerName)) {
          states.set(entity.lowerName, state)
          states.delete(mounted.pageLower)
        }
      }
    }
    mounted.pageLower = entity.lowerName
    return entity
  }

  /**
   * Inserts an empty Task/Project header mount directly above `.page-blocks-inner` in `pageEl`
   * (or at its top when the blocks aren't rendered). Shared by the main view and Right Sidebar
   * items; render it with `renderEntityView(..., true)`. `compact` adds `latm-entity-compact`
   * (Right Sidebar list-row and overflow rules in `styles.ts`; the header's compact form is
   * width-based only, RED-4).
   */
  private createEntityView(
    pageEl: HTMLElement,
    entity: TaskRecord | ProjectRecord,
    opts: { compact: boolean }
  ): MountedView {
    const mountEl = this.createMountElement(
      entity.entityType === 'task' ? 'task-header' : 'project-header'
    )
    if (opts.compact) mountEl.classList.add('latm-entity-compact')
    const blocksInner = pageEl.querySelector('.page-blocks-inner') as HTMLElement | null
    const insertParent = blocksInner?.parentElement ?? pageEl
    if (blocksInner) {
      insertParent.insertBefore(mountEl, blocksInner)
    } else {
      insertParent.prepend(mountEl)
    }
    return {
      kind: entity.entityType,
      pageLower: entity.lowerName,
      containerEl: pageEl,
      mountEl,
      renderedVersion: this.ctx.store.version,
      pageUuid: entity.uuid,
    }
  }

  /**
   * When all that changed since the header's last render is a comment on another task, updates that
   * task's row in the header's list in place (T-21183.5). `false`: render the header.
   */
  private patchSubtaskComments(mounted: MountedView, entity: EntityRecord): boolean {
    const { version, lastChange: change } = this.ctx.store
    return (
      change.kind === 'task-updated' &&
      change.version === version &&
      mounted.renderedVersion === version - 1 &&
      change.lowerName !== entity.lowerName &&
      isCommentsOnlyChange(change) &&
      patchEntityTasksSection(mounted.mountEl, change)
    )
  }

  /**
   * Renders a mounted detail view's header (when `force`, or when `store.version` moved since
   * its last render, so unchanged scans cause zero DOM churn) and keeps its Comments and Status
   * Change History sections (and, in the main view, its Wide right rail) placed and current.
   * `allowPatch: false` when `force` is for a view state change (see `refreshMounted`).
   */
  private renderEntityView(
    mounted: MountedView,
    entity: TaskRecord | ProjectRecord,
    ui: EntityViewUiState,
    force: boolean,
    allowPatch = true
  ): void {
    if (
      (force || mounted.renderedVersion !== this.ctx.store.version) &&
      // DT-4: never replace the title input of the header or of a row in its list mid-edit; catch
      // up once the edit ends.
      !deferRenderWhileTitleEditing(mounted.mountEl, this.rerenderAfterTitleEdit)
    ) {
      const patched = allowPatch && this.patchSubtaskComments(mounted, entity)
      mounted.renderedVersion = this.ctx.store.version
      if (patched) {
        // Its row is up to date; the rest of the header did not change.
      } else if (entity.entityType === 'task') {
        renderTaskHeader(mounted.mountEl, this.ctx, entity, ui.task(entity.lowerName))
      } else {
        renderProjectHeader(mounted.mountEl, this.ctx, entity, ui.project(entity.lowerName))
      }
    }
    this.syncStatusHistory(mounted, entity, ui)
    this.syncComments(mounted, entity)
    if (mounted.withRail) this.syncEntityRail(mounted, entity, ui, force)
    this.syncEntityBlocks(mounted, entity)
  }

  /**
   * Keeps the main view's Wide-layout right rail (RED-6) mounted as the last child of `.page`, a
   * sibling of Logseq's own sections (nothing React-owned is moved or wrapped; CSS places it in
   * the grid's second column while the side panel is open at >= 860px and hides it otherwise).
   * While it shows (`isRailShown`) it is re-rendered on the header's cadence (`force`, or a new
   * `store.version`), so unchanged scans touch no DOM; otherwise it is kept empty, with nothing
   * rendered or observed. A rename keeps the same node (the view is re-keyed,
   * `resolveMountedEntity`).
   *
   * Also handles the switch between the header's properties region and the rail, whether the side
   * panel was toggled or the page crossed 860px: popovers opened from the side that hides (the
   * whole header, or the rail) close, and the side that shows is brought up to date with the
   * shared per-view `propsShowEmpty`.
   */
  private syncEntityRail(
    mounted: MountedView,
    entity: TaskRecord | ProjectRecord,
    ui: EntityViewUiState,
    force: boolean
  ): void {
    const pageEl = mounted.containerEl
    let el = mounted.railEl
    if (!el) {
      el = this.createMountElement('entity-rail', 'aside')
      el.classList.add('latm-entity-rail')
      el.setAttribute('aria-label', 'Properties and details')
      mounted.railEl = el
      mounted.railRenderedVersion = undefined
    }
    if (el.parentElement !== pageEl) pageEl.appendChild(el)
    const viewState =
      entity.entityType === 'task' ? ui.task(entity.lowerName) : ui.project(entity.lowerName)
    const wasShown = mounted.railRenderedVersion !== undefined
    if (!this.isRailShown()) {
      if (!wasShown) return
      closePopoversAnchoredIn(el)
      releaseEntityRail(el)
      el.replaceChildren()
      mounted.railRenderedVersion = undefined
      this.syncHeaderShowEmpty(mounted, entity, viewState)
      return
    }
    if (!wasShown) closePopoversAnchoredIn(mounted.mountEl)
    if (force || mounted.railRenderedVersion !== this.ctx.store.version) {
      mounted.railRenderedVersion = this.ctx.store.version
      renderEntityRail(el, this.ctx, entity, viewState)
    }
  }

  /** Whether CSS shows the right rail: the side panel is open and the page is >= 860px wide. */
  private isRailShown(): boolean {
    return (
      this.sidePanelOpen &&
      this.getMainContentContainer()?.classList.contains(ENTITY_WIDE_CLASS) === true
    )
  }

  /**
   * Re-renders the main header if its expanded Properties table shows another `+ N empty` state
   * than `viewState.propsShowEmpty` (toggled in the rail while the table was hidden).
   */
  private syncHeaderShowEmpty(
    mounted: MountedView,
    entity: TaskRecord | ProjectRecord,
    viewState: TaskViewState | ProjectViewState
  ): void {
    const toggle = mounted.mountEl.querySelector('[data-latm-props-empty-toggle]')
    if (!toggle) return
    const shown = toggle.getAttribute('data-latm-props-empty-toggle') === 'shown'
    if (shown !== (viewState.propsShowEmpty === true)) {
      this.renderEntityView(mounted, entity, this.mainEntityUi, true, false)
    }
  }

  /**
   * Opens / closes the side panel (RED-6) from either side panel button: flips the class on the
   * mounted main `.page` and `#main-content-container` (CSS swaps the layouts), and
   * `syncEntityRail` closes the hidden side's popovers and brings the shown side up to date.
   * Keyboard focus then moves to the other button, since the one used is hidden by the switch.
   */
  private readonly toggleSidePanel = (): void => {
    this.sidePanelOpen = !this.sidePanelOpen
    const mounted = this.mountedMain
    if (!mounted || mounted.kind === 'hub' || !mounted.mountEl.isConnected) return
    const { doc } = this.ctx
    const hadFocus = Boolean(asHostElement(doc.activeElement)?.closest('[data-latm-side-panel-toggle]'))
    mounted.containerEl.classList.toggle(ENTITY_SIDE_PANEL_CLASS, this.sidePanelOpen)
    this.getMainContentContainer()?.classList.toggle(ENTITY_SIDE_PANEL_CLASS, this.sidePanelOpen)
    const entity = this.resolveMountedEntity(mounted, mounted.pageLower)
    if (entity) this.syncEntityRail(mounted, entity, this.mainEntityUi, false)
    if (hadFocus) {
      const next = this.sidePanelOpen
        ? mounted.railEl?.querySelector<HTMLElement>('[data-latm-side-panel-toggle="close"]')
        : mounted.mountEl.querySelector<HTMLElement>('[data-latm-side-panel-toggle="open"]')
      next?.focus()
    }
  }

  /** Hides the native `## Comments` block, then places the description placeholder around it. */
  private syncEntityBlocks(mounted: MountedView, entity: EntityRecord): void {
    const commentsBlocks = findCommentsBlocks(mounted.containerEl, entity.commentsBlockUuid)
    hideCommentsBlocks(
      mounted.containerEl,
      this.hidesRawProps(entity.lowerName) ? commentsBlocks : new Set()
    )
    mounted.commentsGuard ??= guardHiddenCommentsBlock(mounted.containerEl, () =>
      this.safeExitEditingMode()
    )
    mounted.commentsGuard.check()
    this.syncDescriptionPlaceholder(mounted, entity, commentsBlocks)
  }

  /**
   * Whether the page hides its raw data (Block 1 and the `## Comments` block): the setting is on
   * and the page's "Show raw properties" is off.
   */
  private hidesRawProps(pageLower: string): boolean {
    return (
      this.ctx.store.settings.hideRawPropertiesOnEntityPages &&
      !this.ctx.isRawPropsShownForPage(pageLower)
    )
  }

  /**
   * U-94: shows `Add description...` where the first body bullet would be while the page has
   * no body content beyond Block 1 (see `host/descriptionPlaceholder.ts`). Runs on every sync;
   * touches the DOM only when the empty state changed.
   */
  private syncDescriptionPlaceholder(
    mounted: MountedView,
    entity: EntityRecord,
    commentsBlocks: ReadonlySet<HTMLElement>
  ): void {
    mounted.descriptionEl = syncDescriptionPlaceholder(
      mounted.containerEl,
      entity.hasPropertiesBlock,
      mounted.descriptionEl,
      () =>
        createDescriptionPlaceholderRow(
          () => this.createMountElement('description-placeholder'),
          () => this.startDescription(mounted)
        ),
      (blockEl) => this.isDescriptionEditPending(mounted, blockEl),
      commentsBlocks
    )
  }

  /**
   * Whether `blockEl` is the block a pending row activation is about to edit (see
   * `MountedView.descriptionPending`). Clears the pending state once that block shows its editor
   * or the hold expires.
   */
  private isDescriptionEditPending(mounted: MountedView, blockEl: HTMLElement): boolean {
    const pending = mounted.descriptionPending
    if (!pending) return false
    if (Date.now() > pending.until) {
      mounted.descriptionPending = undefined
      return false
    }
    if (pending.uuid === null) return true
    if (blockEl.getAttribute('blockid') !== pending.uuid) return false
    if (blockEl.querySelector('.editor-wrapper')) {
      mounted.descriptionPending = undefined
      return false
    }
    return true
  }

  /**
   * Opens the editor on the description's first block, adding a blank one when the page has
   * only Block 1. Ignored while a previous activation of the same view is still writing (double
   * clicks). The placeholder stays hidden throughout (`descriptionPending`); on failure the row's
   * text comes back.
   */
  private startDescription(mounted: MountedView): void {
    if (mounted.descriptionPending?.uuid === null && Date.now() <= mounted.descriptionPending.until) {
      return
    }
    const entity = this.resolveMountedEntity(mounted, mounted.pageLower)
    if (!entity) return
    const pending: { uuid: string | null; until: number } = {
      uuid: null,
      until: Date.now() + DESCRIPTION_PENDING_MS,
    }
    mounted.descriptionPending = pending
    const work = (async () => {
      const uuid = await this.ctx.mutations.ensureDescriptionBlock(entity)
      if (this.destroyed) return
      pending.uuid = uuid
      pending.until = Date.now() + DESCRIPTION_PENDING_MS
      await logseq.Editor.editBlock(uuid)
    })()
    const settle = () => {
      if (this.destroyed) return
      // Re-check once the hold can have expired (e.g. the editor never opened).
      if (this.descriptionRecheckTimer) clearTimeout(this.descriptionRecheckTimer)
      this.descriptionRecheckTimer = setTimeout(() => {
        this.descriptionRecheckTimer = null
        this.syncPageBlocks()
      }, DESCRIPTION_PENDING_MS + 50)
    }
    reportFailure(
      this.ctx,
      work.then(settle, (err: unknown) => {
        if (mounted.descriptionPending === pending) mounted.descriptionPending = undefined
        mounted.descriptionEl?.classList.remove(DESCRIPTION_ACTIVATING_CLASS)
        settle()
        throw err
      }),
      'Could not start the description'
    )
  }

  /**
   * Keep the "Status Change History" section mounted directly above the page's
   * Linked References. Only moves/re-renders when placement or `store.version` changed (the
   * history comes from the entity's Block 1, so it changes with the record).
   */
  private syncStatusHistory(
    mounted: MountedView,
    entity: EntityRecord,
    ui: EntityViewUiState
  ): void {
    if (mounted.kind === 'hub') return
    const pageEl = mounted.containerEl
    let el = mounted.historyEl
    if (!el) {
      el = this.createMountElement('status-history')
      // Same layout classes as Logseq's `.references.page-linked` sibling.
      el.classList.add('flex-1', 'flex-row')
      mounted.historyEl = el
      mounted.historyRenderedVersion = undefined
    }

    const refs = this.findLinkedReferencesEl(pageEl)
    if (refs?.parentElement) {
      if (el.nextElementSibling !== refs) refs.parentElement.insertBefore(el, refs)
    } else if (!pageEl.contains(el)) {
      // Linked References not rendered yet (Logseq lazy-loads them): sit after the page blocks.
      const blocksInner = pageEl.querySelector('.page-blocks-inner') as HTMLElement | null
      const blocksWrapper = blocksInner?.parentElement
      if (blocksWrapper && blocksWrapper !== pageEl && blocksWrapper.parentElement) {
        blocksWrapper.parentElement.insertBefore(el, blocksWrapper.nextSibling)
      } else {
        pageEl.appendChild(el)
      }
    }

    if (mounted.historyRenderedVersion !== this.ctx.store.version) {
      mounted.historyRenderedVersion = this.ctx.store.version
      renderStatusHistorySection(el, this.ctx, entity, ui.history(entity.lowerName))
    }
  }

  /**
   * Keeps the Comments section mounted directly above Status Change History, which
   * `syncStatusHistory` has just placed. The section lives as long as the view: it is updated,
   * never re-rendered, so a comment being written keeps its text and caret. That includes the move
   * when Logseq renders Linked References late, as moving an element drops its focus.
   */
  private syncComments(mounted: MountedView, entity: EntityRecord): void {
    const { historyEl } = mounted
    if (!historyEl?.parentElement) return
    if (!mounted.comments) {
      const el = this.createMountElement('comments')
      // Same layout classes as Logseq's `.references.page-linked` sibling.
      el.classList.add('flex-1', 'flex-row')
      mounted.comments = { el, section: createCommentsSection(el, this.ctx, entity) }
    } else {
      mounted.comments.section.update(entity)
    }
    const { el } = mounted.comments
    if (el.nextElementSibling === historyEl) return
    const active = asHostElement(this.ctx.doc.activeElement)
    historyEl.parentElement.insertBefore(el, historyEl)
    if (active && el.contains(active)) active.focus({ preventScroll: true })
  }

  /** Removes what a Task/Project view mounted around the page's blocks, except its header. */
  private unmountEntitySections(mounted: MountedView): void {
    if (mounted.comments) {
      closePopoversAnchoredIn(mounted.comments.el)
      mounted.comments.section.destroy()
      mounted.comments.el.remove()
    }
    mounted.commentsGuard?.destroy()
    hideCommentsBlocks(mounted.containerEl, new Set())
    mounted.historyEl?.remove()
    mounted.descriptionEl?.remove()
    clearDescriptionPlaceholderMarks(mounted.containerEl)
  }

  private findLinkedReferencesEl(pageEl: HTMLElement): HTMLElement | null {
    const candidates = Array.from(pageEl.querySelectorAll<HTMLElement>('.references'))
    return (
      candidates.find(
        (el) =>
          !el.closest('[data-latm-mount], .page-blocks-inner, .embed-page') &&
          !el.parentElement?.closest('.references')
      ) ?? null
    )
  }

  private getStatusHistoryUiState(lowerName: string): StatusHistoryViewState {
    let state = this.statusHistoryViewState.get(lowerName)
    if (!state) {
      state = createStatusHistoryViewState()
      this.statusHistoryViewState.set(lowerName, state)
    }
    return state
  }

  private applyHubPageClasses(pageEl: HTMLElement): void {
    if (!pageEl.classList.contains('latm-hidden-native-title')) {
      pageEl.classList.add('latm-hidden-native-title')
    }
    if (!pageEl.classList.contains('latm-hide-hierarchy')) {
      pageEl.classList.add('latm-hide-hierarchy')
    }
    if (!pageEl.classList.contains('latm-hub-page')) {
      pageEl.classList.add('latm-hub-page')
    }
    if (pageEl.classList.contains('latm-hide-page-props')) {
      pageEl.classList.remove('latm-hide-page-props')
    }
    if (pageEl.classList.contains('latm-hide-raw-props')) {
      pageEl.classList.remove('latm-hide-raw-props')
    }
    if (pageEl.classList.contains(ENTITY_PAGE_CLASS) || pageEl.classList.contains(ENTITY_SIDE_PANEL_CLASS)) {
      pageEl.classList.remove(ENTITY_PAGE_CLASS, ENTITY_SIDE_PANEL_CLASS)
    }
    this.syncPagePropertiesBlocks(pageEl, false, false)
    this.detachEntityWideObserver()
    const mainEl = this.getMainContentContainer()
    if (mainEl) {
      if (!mainEl.classList.contains('latm-hide-hierarchy')) {
        mainEl.classList.add('latm-hide-hierarchy')
      }
      if (!mainEl.classList.contains('latm-hub-main-container')) {
        mainEl.classList.add('latm-hub-main-container')
      }
      if (
        mainEl.classList.contains(ENTITY_MAIN_CONTAINER_CLASS) ||
        mainEl.classList.contains(ENTITY_SIDE_PANEL_CLASS) ||
        mainEl.classList.contains(ENTITY_WIDE_CLASS)
      ) {
        mainEl.classList.remove(
          ENTITY_MAIN_CONTAINER_CLASS,
          ENTITY_SIDE_PANEL_CLASS,
          ENTITY_WIDE_CLASS
        )
      }
      this.markHierarchySections(mainEl)
    } else {
      this.markHierarchySections(pageEl)
    }
  }

  /**
   * Host classes of the main view's Task/Project page (main view only: Right Sidebar items go
   * through `syncRightSidebarPages`), incl. RED-6's `latm-entity-page` / `latm-entity-main-container`
   * and RED-CLEAN-3's `ResizeObserver`-managed `latm-entity-wide` (`>= 860px`).
   * Each is touched only when it changes (zero churn on unchanged scans).
   */
  private applyPageClasses(pageEl: HTMLElement, entity: TaskRecord | ProjectRecord): void {
    if (!pageEl.classList.contains(ENTITY_PAGE_CLASS)) {
      pageEl.classList.add(ENTITY_PAGE_CLASS)
    }
    if (pageEl.classList.contains(ENTITY_SIDE_PANEL_CLASS) !== this.sidePanelOpen) {
      pageEl.classList.toggle(ENTITY_SIDE_PANEL_CLASS, this.sidePanelOpen)
    }
    if (!pageEl.classList.contains('latm-hidden-native-title')) {
      pageEl.classList.add('latm-hidden-native-title')
    }
    if (!pageEl.classList.contains('latm-hide-hierarchy')) {
      pageEl.classList.add('latm-hide-hierarchy')
    }
    if (pageEl.classList.contains('latm-hub-page')) {
      pageEl.classList.remove('latm-hub-page')
    }
    const shouldHidePageProps = this.hidesRawProps(entity.lowerName)
    const shouldHideRaw = shouldHidePageProps && entity.hasPropertiesBlock
    if (pageEl.classList.contains('latm-hide-page-props') !== shouldHidePageProps) {
      pageEl.classList.toggle('latm-hide-page-props', shouldHidePageProps)
    }
    if (pageEl.classList.contains('latm-hide-raw-props') !== shouldHideRaw) {
      pageEl.classList.toggle('latm-hide-raw-props', shouldHideRaw)
    }
    this.syncPagePropertiesBlocks(pageEl, shouldHidePageProps, entity.hasPropertiesBlock)
    const mainEl = this.getMainContentContainer()
    if (mainEl) {
      if (!mainEl.classList.contains('latm-hide-hierarchy')) {
        mainEl.classList.add('latm-hide-hierarchy')
      }
      if (mainEl.classList.contains('latm-hub-main-container')) {
        mainEl.classList.remove('latm-hub-main-container')
      }
      if (!mainEl.classList.contains(ENTITY_MAIN_CONTAINER_CLASS)) {
        mainEl.classList.add(ENTITY_MAIN_CONTAINER_CLASS)
      }
      if (mainEl.classList.contains(ENTITY_SIDE_PANEL_CLASS) !== this.sidePanelOpen) {
        mainEl.classList.toggle(ENTITY_SIDE_PANEL_CLASS, this.sidePanelOpen)
      }
      this.syncEntityWideObserver(mainEl)
      this.markHierarchySections(mainEl)
    } else {
      this.detachEntityWideObserver()
      this.markHierarchySections(pageEl)
    }
  }

  private readMainContainerWidth(mainEl: HTMLElement, entries?: ResizeObserverEntry[]): number {
    const entry = entries?.find((e) => e.target === mainEl) ?? entries?.[0]
    const box = Array.isArray(entry?.contentBoxSize)
      ? entry.contentBoxSize[0]
      : (entry?.contentBoxSize as ResizeObserverSize | undefined)
    if (typeof box?.inlineSize === 'number' && Number.isFinite(box.inlineSize)) {
      return box.inlineSize
    }
    const rectWidth = entry?.contentRect?.width
    if (typeof rectWidth === 'number' && Number.isFinite(rectWidth)) {
      return rectWidth
    }
    if (mainEl.clientWidth > 0) return mainEl.clientWidth
    return mainEl.getBoundingClientRect?.().width ?? 0
  }

  /** Returns whether the class changed (the page crossed 860px). */
  private applyEntityWideClass(mainEl: HTMLElement, entries?: ResizeObserverEntry[]): boolean {
    const isWide = this.readMainContainerWidth(mainEl, entries) >= ENTITY_WIDE_MIN_WIDTH
    if (mainEl.classList.contains(ENTITY_WIDE_CLASS) === isWide) return false
    mainEl.classList.toggle(ENTITY_WIDE_CLASS, isWide)
    return true
  }

  private syncEntityWideObserver(mainEl: HTMLElement): void {
    if (this.entityWideObservedEl === mainEl && this.entityWideObserver) return
    if (this.entityWideObservedEl !== mainEl) this.detachEntityWideObserver()
    this.entityWideObservedEl = mainEl
    this.applyEntityWideClass(mainEl)
    // The plugin runs in an iframe but renders into the host document: use the container's realm.
    const Observer = this.ctx.doc.defaultView?.ResizeObserver
    if (typeof Observer !== 'function') return
    const observer = new Observer((entries) => {
      if (this.destroyed || this.entityWideObserver !== observer || !mainEl.isConnected) {
        observer.disconnect()
        if (this.entityWideObserver === observer) this.detachEntityWideObserver()
        return
      }
      if (!this.applyEntityWideClass(mainEl, entries)) return
      const mounted = this.mountedMain
      if (!mounted || mounted.kind === 'hub' || !mounted.mountEl.isConnected) return
      const entity = this.resolveMountedEntity(mounted, mounted.pageLower)
      if (entity) this.syncEntityRail(mounted, entity, this.mainEntityUi, false)
    })
    this.entityWideObserver = observer
    observer.observe(mainEl)
  }

  private detachEntityWideObserver(): void {
    if (this.entityWideObserver) {
      this.entityWideObserver.disconnect()
      this.entityWideObserver = null
    }
    if (this.entityWideObservedEl) {
      this.entityWideObservedEl.classList.remove(ENTITY_WIDE_CLASS)
      this.entityWideObservedEl = null
    }
  }

  private isDomPurePropertiesBlock(blockEl: HTMLElement): boolean {
    if (blockEl.classList.contains('pre-block')) return true
    const propsEl = blockEl.querySelector('.page-properties, .block-properties') as HTMLElement | null
    if (!propsEl) return false
    const childrenContainer = propsEl.closest('.block-children-container')
    if (childrenContainer && blockEl.contains(childrenContainer) && childrenContainer !== blockEl) {
      return false
    }
    if (propsEl.closest('.embed-page, .custom-query')) return false
    if (propsEl.classList.contains('page-properties')) return true
    const contentEl = blockEl.querySelector('.block-content') as HTMLElement | null
    const propsText = (propsEl.textContent ?? '').trim()
    const contentText = (contentEl?.textContent ?? '').trim()
    return Boolean(propsText && contentEl && contentText === propsText)
  }

  private syncPagePropertiesBlocks(
    rootEl: HTMLElement,
    hidePageProps: boolean,
    hasConfirmedPropertiesBlock: boolean
  ): void {
    const blocksRoot = (rootEl.querySelector('.page-blocks-inner') ??
      rootEl.querySelector('.sidebar-item-content')) as HTMLElement | null
    const targets = new Set<HTMLElement>()

    if (hidePageProps && blocksRoot) {
      blocksRoot.querySelectorAll('.pre-block').forEach((node) => {
        if (isTopLevelIn(node, blocksRoot)) targets.add(node as HTMLElement)
      })

      blocksRoot.querySelectorAll('.page-properties').forEach((node) => {
        const propsEl = node as HTMLElement
        if (propsEl.closest(FOREIGN_BLOCK_SCOPE)) return
        const ownerBlock = propsEl.closest('.ls-block') as HTMLElement | null
        if (ownerBlock && blocksRoot.contains(ownerBlock)) {
          const childrenContainer = propsEl.closest('.block-children-container')
          if (
            childrenContainer &&
            ownerBlock.contains(childrenContainer) &&
            childrenContainer !== ownerBlock
          ) {
            return
          }
          if (isTopLevelIn(ownerBlock, blocksRoot)) targets.add(ownerBlock)
        } else {
          targets.add(propsEl)
        }
      })

      const firstBlock = iterateTopLevelBlocks(blocksRoot).next().value
      if (firstBlock && (hasConfirmedPropertiesBlock || this.isDomPurePropertiesBlock(firstBlock))) {
        targets.add(firstBlock)
      }
    }

    rootEl.querySelectorAll('.latm-hidden-raw-props-block').forEach((el) => {
      if (!targets.has(el as HTMLElement)) {
        el.classList.remove('latm-hidden-raw-props-block')
      }
    })
    targets.forEach((el) => {
      if (!el.classList.contains('latm-hidden-raw-props-block')) {
        el.classList.add('latm-hidden-raw-props-block')
      }
    })
  }

  private markHierarchySections(rootEl: HTMLElement): void {
    const foldableTitles = rootEl.querySelectorAll('.foldable-title')
    foldableTitles.forEach((titleEl) => {
      if (titleEl.closest('[data-latm-mount]')) return
      const headingEl = titleEl.querySelector('h1, h2, h3, h4, .title, a') ?? titleEl
      const text = (headingEl.textContent ?? '').trim().toLowerCase()
      if (text !== 'hierarchy') return

      let section = titleEl.closest(
        '.page-hierarchy, .page-hierarchy-links, .cp__page-hierarchy, .namespaces'
      ) as HTMLElement | null

      if (!section) {
        const candidate = titleEl.closest('.mt-6, .references') as HTMLElement | null
        if (
          candidate &&
          !candidate.querySelector('.page-linked, .page-unlinked, .page-blocks-inner')
        ) {
          section = candidate
        } else {
          section = titleEl.parentElement
        }
      }

      if (
        section &&
        section !== rootEl &&
        (!this.mountedMain?.mountEl || !section.contains(this.mountedMain.mountEl)) &&
        !section.querySelector('.page-linked, .page-unlinked, .page-blocks-inner') &&
        !section.classList.contains('latm-hidden-hierarchy-section')
      ) {
        section.classList.add('latm-hidden-hierarchy-section')
      }
    })
  }

  /** Page name shown by a Right Sidebar item, and whether the item is a page (not a block). */
  private readSidebarItemPage(itemEl: HTMLElement): { rawName: string; isPageItem: boolean } {
    const header = itemEl.querySelector('.sidebar-item-header')
    const titleNode = header?.querySelector('a.page-ref[data-ref], .page-title') as HTMLElement | null
    const rawName = (titleNode?.getAttribute('data-ref') || titleNode?.textContent || '').trim()
    const hasItemTypeClass = Array.from(itemEl.classList).some((c) => c.startsWith('item-type-'))
    return { rawName, isPageItem: !hasItemTypeClass || itemEl.classList.contains('item-type-page') }
  }

  /**
   * Syncs every Right Sidebar item: hides hierarchy / raw properties on Task, Project and Hub
   * pages, mounts the compact Tasks Hub on `[[Tasks Hub]]` and the compact Task/Project detail
   * view (header, Comments, Status Change History, B2.5) on entity pages, and unmounts views whose item
   * was closed or now shows another page. `forceEntityRender` re-renders entity headers even
   * when `store.version` is unchanged.
   */
  public syncRightSidebarPages(opts?: { forceEntityRender?: boolean; allowPatch?: boolean }): void {
    if (this.destroyed) return
    for (const [itemEl] of this.mountedSidebarHubs) {
      if (!itemEl.isConnected) {
        this.unmountSidebarHub(itemEl)
      }
    }
    for (const [itemEl] of this.mountedSidebarEntities) {
      if (!itemEl.isConnected) {
        this.unmountSidebarEntity(itemEl)
      }
    }
    for (const itemEl of this.openedSidebarPages.keys()) {
      if (!itemEl.isConnected) this.openedSidebarPages.delete(itemEl)
    }

    const sidebar = this.ctx.doc.querySelector('#right-sidebar')
    if (!sidebar) return

    const items = sidebar.querySelectorAll('.sidebar-item')
    items.forEach((node) => {
      const itemEl = node as HTMLElement
      const { rawName, isPageItem } = this.readSidebarItemPage(itemEl)
      const lower = rawName.toLowerCase()
      const isHub = isPageItem && lower === TASKS_HUB_PAGE_LOWER
      const isEntity = isPageItem && Boolean(rawName && parseEntityPageName(rawName))
      const shouldHideHierarchy = isHub || isEntity
      const mountedEntity = this.mountedSidebarEntities.get(itemEl)
      const entity = isEntity ? this.resolveMountedEntity(mountedEntity, lower) : null
      // U-7: a sidebar page can be edited too; seed its content baseline (no-op once known).
      // Keyed by the record's name: the item may still show a name a rename just moved away from.
      if (entity) void this.ctx.store.primeContentBaseline(entity.originalName)
      const shouldHidePageProps = isEntity && this.hidesRawProps(entity?.lowerName ?? lower)
      const shouldHideRaw = shouldHidePageProps && Boolean(entity?.hasPropertiesBlock)

      if (itemEl.classList.contains('latm-hide-hierarchy') !== shouldHideHierarchy) {
        itemEl.classList.toggle('latm-hide-hierarchy', shouldHideHierarchy)
      }
      if (itemEl.classList.contains('latm-hub-page') !== isHub) {
        itemEl.classList.toggle('latm-hub-page', isHub)
      }
      if (itemEl.classList.contains('latm-hide-page-props') !== shouldHidePageProps) {
        itemEl.classList.toggle('latm-hide-page-props', shouldHidePageProps)
      }
      if (itemEl.classList.contains('latm-hide-raw-props') !== shouldHideRaw) {
        itemEl.classList.toggle('latm-hide-raw-props', shouldHideRaw)
      }
      this.syncPagePropertiesBlocks(itemEl, shouldHidePageProps, Boolean(entity?.hasPropertiesBlock))

      if (shouldHideHierarchy) {
        this.markHierarchySections(itemEl)
      } else {
        itemEl
          .querySelectorAll('.latm-hidden-hierarchy-section')
          .forEach((el) => el.classList.remove('latm-hidden-hierarchy-section'))
      }

      if (isHub) {
        this.mountSidebarHub(itemEl)
      } else if (this.mountedSidebarHubs.has(itemEl)) {
        this.unmountSidebarHub(itemEl)
      }

      if (entity) {
        this.mountSidebarEntity(itemEl, entity, opts?.forceEntityRender === true, opts?.allowPatch)
      } else {
        if (isEntity && !this.ctx.store.hasHydratedGraph) {
          this.ctx.ensureHydrated?.('entity-page-mount')
        } else if (isEntity) {
          this.openSidebarPage(itemEl, rawName)
        }
        if (this.mountedSidebarEntities.has(itemEl)) this.unmountSidebarEntity(itemEl)
      }
    })
  }

  /** Lower-case names of the Task/Project pages on screen (`TaskManagerStore.setOpenPagesSource`). */
  private openEntityPages(): Set<string> {
    const names = new Set<string>()
    for (const view of [this.mountedMain, ...this.mountedSidebarEntities.values()]) {
      if (view && view.kind !== 'hub') names.add(view.pageLower)
    }
    // Also a folded item, which has no mounted view.
    for (const [itemEl, lower] of this.openedSidebarPages) {
      if (itemEl.isConnected) names.add(lower)
    }
    return names
  }

  /**
   * Reads the uncached entity page a sidebar item shows, as opening it in the main view does, so a
   * page without content gets its header too. Once per item and page: a name that stays uncached
   * (stale, deleted) is not read again on every sync.
   */
  private openSidebarPage(itemEl: HTMLElement, rawName: string): void {
    const lower = rawName.toLowerCase()
    if (this.openedSidebarPages.get(itemEl) === lower) return
    this.openedSidebarPages.set(itemEl, lower)
    this.ctx.store
      .refreshPages([rawName], { opened: true })
      .then(() => {
        if (this.ctx.store.getEntityByPageName(lower)) this.syncRightSidebarPages()
      })
      .catch((err) => {
        console.error(`[logseq-advanced-task-manager] could not read sidebar page "${rawName}":`, err)
      })
  }

  /** The collapsible content region of a Right Sidebar item (below its header), if rendered. */
  private findSidebarContentRegion(itemEl: HTMLElement): HTMLElement | null {
    const blocksInner = itemEl.querySelector('.page-blocks-inner') as HTMLElement | null
    return (itemEl.querySelector('[id^="sidebar-panel-content-"], .sidebar-item-content, .page') ??
      blocksInner?.parentElement ??
      null) as HTMLElement | null
  }

  /**
   * Mounts the compact Task/Project detail view into a Right Sidebar item with the same
   * renderers as the main view (`createEntityView` / `renderEntityView`), so edits there and in
   * the main view or Hub stay in step through the store. Each item keeps its own UI state.
   */
  private mountSidebarEntity(
    itemEl: HTMLElement,
    entity: TaskRecord | ProjectRecord,
    force: boolean,
    allowPatch?: boolean
  ): void {
    const contentRegion = this.findSidebarContentRegion(itemEl)
    if (!contentRegion) {
      // Folded: Logseq removed the content but keeps the item.
      this.unmountSidebarEntity(itemEl)
      return
    }

    const existing = this.mountedSidebarEntities.get(itemEl)
    if (this.isViewMountedIn(existing, contentRegion, entity.lowerName)) {
      this.renderEntityView(existing, entity, existing.ui, force, allowPatch)
      return
    }
    if (existing) this.unmountSidebarEntity(itemEl)

    const entry: MountedSidebarEntity = {
      ...this.createEntityView(contentRegion, entity, { compact: true }),
      kind: entity.entityType,
      ui: this.createSidebarEntityUiState(),
    }
    this.mountedSidebarEntities.set(itemEl, entry)
    // The entity header shows the title; the item's own header (outside the region) stays.
    contentRegion.classList.add('latm-hidden-native-title')
    this.renderEntityView(entry, entity, entry.ui, true)
    this.ctx.onEntityPageOpened?.(entity.originalName)
  }

  private unmountSidebarEntity(itemEl: HTMLElement): void {
    const entry = this.mountedSidebarEntities.get(itemEl)
    if (!entry) return
    this.clearMountResources(entry.mountEl)
    entry.mountEl.remove()
    this.unmountEntitySections(entry)
    entry.containerEl.classList.remove('latm-hidden-native-title')
    this.mountedSidebarEntities.delete(itemEl)
  }

  /** Fresh UI state owned by one sidebar detail view (created lazily per kind). */
  private createSidebarEntityUiState(): EntityViewUiState {
    let task: TaskViewState | undefined
    let project: ProjectViewState | undefined
    let history: StatusHistoryViewState | undefined
    return {
      task: () => (task ??= createEntityViewState()),
      project: () => (project ??= createEntityViewState()),
      history: () => (history ??= createStatusHistoryViewState()),
    }
  }

  private mountSidebarHub(itemEl: HTMLElement): void {
    const blocksInner = itemEl.querySelector('.page-blocks-inner') as HTMLElement | null
    const contentRegion = this.findSidebarContentRegion(itemEl)
    if (!contentRegion) {
      this.unmountSidebarHub(itemEl)
      return
    }

    const insertParent = blocksInner?.parentElement ?? contentRegion
    const existing = this.mountedSidebarHubs.get(itemEl)
    if (existing && existing.mountEl.isConnected && existing.contentEl === contentRegion) {
      if (existing.renderedVersion !== this.ctx.store.version) {
        this.refreshHub(existing, existing.state, true)
      }
      return
    }

    if (existing) {
      this.unmountSidebarHub(itemEl)
    }

    this.ctx.ensureHydrated?.('hub-mount', { forceIfEmpty: true })

    const mountEl = this.createMountElement('tasks-hub')
    if (blocksInner) {
      insertParent.insertBefore(mountEl, blocksInner)
    } else {
      insertParent.prepend(mountEl)
    }

    const cleanupReadOnly = this.attachScopedHubReadOnlyGuards(
      contentRegion,
      () => this.mountedSidebarHubs.get(itemEl)?.mountEl.isConnected === true,
      { listenKeydownOnDoc: false }
    )
    this.blurNativeEditorIfFocused(contentRegion)

    const state = this.createSidebarHubState()
    const entry: MountedSidebarHub = {
      itemEl,
      contentEl: contentRegion,
      mountEl,
      state,
      renderedVersion: this.ctx.store.version,
      cleanupReadOnly,
    }
    this.mountedSidebarHubs.set(itemEl, entry)
    renderTasksHub(mountEl, this.ctx, state, { compact: true })
    if (this.hubState.legacyItems === null) {
      void this.refreshLegacyCount()
    }
  }

  private unmountSidebarHub(itemEl: HTMLElement): void {
    const entry = this.mountedSidebarHubs.get(itemEl)
    if (!entry) return
    entry.cleanupReadOnly()
    this.clearMountResources(entry.mountEl)
    entry.mountEl.remove()
    this.mountedSidebarHubs.delete(itemEl)
  }

  private attachScopedHubReadOnlyGuards(
    rootEl: HTMLElement,
    isActive: () => boolean,
    opts: { listenKeydownOnDoc: boolean }
  ): () => void {
    const { doc } = this.ctx

    const onMouseEvent = (e: Event) => {
      if (!isActive()) return
      if (isInsidePluginUi(e.target)) return

      const mouseEvt = e as MouseEvent
      if (e.target === rootEl) {
        const rect = rootEl.getBoundingClientRect()
        const onVerticalScrollbar =
          rootEl.clientWidth > 0 && mouseEvt.clientX >= rect.left + rootEl.clientWidth
        const onHorizontalScrollbar =
          rootEl.clientHeight > 0 && mouseEvt.clientY >= rect.top + rootEl.clientHeight
        if (onVerticalScrollbar || onHorizontalScrollbar) {
          return
        }
      }

      if (e.type === 'mousedown') {
        const active = asHostElement(doc.activeElement)
        if (active && isInsidePluginUi(active) && typeof active.blur === 'function') {
          active.blur()
        }
      }

      e.preventDefault()
      e.stopImmediatePropagation()
    }

    const onFocusIn = (e: Event) => {
      if (!isActive()) return
      if (isInsidePluginUi(e.target)) return
      e.stopImmediatePropagation()
      const el = asHostElement(e.target)
      if (el && typeof el.blur === 'function') {
        el.blur()
      }
      this.safeExitEditingMode()
    }

    const onEditEvent = (e: Event) => {
      if (!isActive()) return
      if (isInsidePluginUi(e.target)) return

      e.preventDefault()
      e.stopImmediatePropagation()
    }

    // Whether the user's last click was in another editable context (e.g. a Task/Project header
    // in the Right Sidebar). Keys aimed at <body> then belong to that context, not the Hub: a
    // sidebar header re-renders after an edit, so focus falls back to <body> and its Cmd+Z /
    // Cmd+Shift+Z must still reach Logseq's undo/redo. Clicks in plugin popovers and modals
    // (rendered on <body>) keep the context of whatever opened them.
    let lastPointerInExternalContext = false
    const onDocPointerDown = (e: Event) => {
      const el = asHostElement(e.target)
      if (!el) return
      if (rootEl.contains(el)) {
        lastPointerInExternalContext = false
      } else if (el.closest(EXTERNAL_EDITABLE_CONTEXT_SELECTOR)) {
        lastPointerInExternalContext = true
      } else if (!isInsidePluginUi(el)) {
        lastPointerInExternalContext = false
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isActive()) return
      if (isInsidePluginUi(e.target)) return

      const el = asHostElement(e.target)
      if (opts.listenKeydownOnDoc) {
        if (
          el &&
          !rootEl.contains(el) &&
          (el.closest(EXTERNAL_EDITABLE_CONTEXT_SELECTOR) || isEditableElement(el))
        ) {
          return
        }
        const targetInRoot = Boolean(el && rootEl.contains(el))
        const targetIsBodyOrRoot = !el || el === doc.body || el === doc.documentElement
        if (!targetInRoot && !targetIsBodyOrRoot) return
        if (targetIsBodyOrRoot && lastPointerInExternalContext) return
      } else if (!el || !rootEl.contains(el)) {
        return
      }

      if (e.metaKey || e.ctrlKey) {
        if (BLOCKED_HUB_MOD_KEYS.has(e.key)) {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        return
      }

      if (!e.altKey && BLOCKED_HUB_NAV_KEYS.has(e.key)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        this.safeExitEditingMode()
      }
    }

    const mouseEvents = ['mousedown', 'mouseup', 'click', 'dblclick'] as const
    const editEvents = ['beforeinput', 'input', 'paste', 'cut', 'drop', 'dragover'] as const
    const keyTarget: HTMLElement | Document = opts.listenKeydownOnDoc ? doc : rootEl

    for (const evt of mouseEvents) {
      rootEl.addEventListener(evt, onMouseEvent, true)
    }
    rootEl.addEventListener('focusin', onFocusIn, true)
    for (const evt of editEvents) {
      rootEl.addEventListener(evt, onEditEvent, true)
    }
    keyTarget.addEventListener('keydown', onKeyDown as EventListener, true)
    if (opts.listenKeydownOnDoc) doc.addEventListener('mousedown', onDocPointerDown, true)

    return () => {
      if (opts.listenKeydownOnDoc) doc.removeEventListener('mousedown', onDocPointerDown, true)
      for (const evt of mouseEvents) {
        rootEl.removeEventListener(evt, onMouseEvent, true)
      }
      rootEl.removeEventListener('focusin', onFocusIn, true)
      for (const evt of editEvents) {
        rootEl.removeEventListener(evt, onEditEvent, true)
      }
      keyTarget.removeEventListener('keydown', onKeyDown as EventListener, true)
    }
  }

  private attachHubReadOnlyGuards(): void {
    if (this.hubReadOnlyCleanup) return
    const mainEl = this.getMainContentContainer()
    if (!mainEl) return
    this.hubReadOnlyCleanup = this.attachScopedHubReadOnlyGuards(
      mainEl,
      () => this.mountedMain?.kind === 'hub',
      { listenKeydownOnDoc: true }
    )
  }

  private detachHubReadOnlyGuards(): void {
    if (this.hubReadOnlyCleanup) {
      this.hubReadOnlyCleanup()
      this.hubReadOnlyCleanup = null
    }
  }

  private blurNativeEditorIfFocused(containerEl: HTMLElement | null): void {
    const active = asHostElement(this.ctx.doc.activeElement)
    if (containerEl && active && containerEl.contains(active) && !isInsidePluginUi(active)) {
      if (typeof active.blur === 'function') {
        active.blur()
      }
      this.safeExitEditingMode()
    }
  }

  private blurNativeMainEditorIfFocused(): void {
    this.blurNativeEditorIfFocused(this.getMainContentContainer())
  }

  private safeExitEditingMode(): void {
    try {
      const editor = (
        globalThis as {
          logseq?: { Editor?: { exitEditingMode?: (selectBlock?: boolean) => Promise<void> | void } }
        }
      ).logseq?.Editor
      if (typeof editor?.exitEditingMode === 'function') {
        void editor.exitEditingMode(false)
      }
    } catch {
      // Ignore if Logseq editor API unavailable
    }
  }

  /**
   * Releases everything a Hub / Task / Project mount registered outside its DOM (autocomplete
   * controllers, selection controllers and their document listeners) before it is removed.
   */
  private clearMountResources(mountEl: HTMLElement): void {
    // Popovers render on <body>, and keyboard navigation sends no outside mousedown.
    closePopoversAnchoredIn(mountEl)
    clearTasksHubResources(mountEl)
    clearGroupedListResources(mountEl)
    clearProjectSelectionResources(mountEl)
    clearEntityHeaderControllers(mountEl)
    mountEl
      .querySelectorAll('[data-latm-grouped-list="true"], .latm-hub-body')
      .forEach((el) => clearGroupedListResources(el as HTMLElement))
  }

  private unmountMain(): void {
    closeActiveHubPopover()
    this.detachHubReadOnlyGuards()
    this.detachEntityWideObserver()
    if (this.mountedMain) {
      if (this.mountedMain.railEl) closePopoversAnchoredIn(this.mountedMain.railEl)
      this.clearMountResources(this.mountedMain.mountEl)
    }
    const mainEl = this.getMainContentContainer()
    if (mainEl) {
      mainEl.classList.remove(...ALL_HOST_CLASSES)
      mainEl
        .querySelectorAll('.latm-hidden-hierarchy-section')
        .forEach((el) => el.classList.remove('latm-hidden-hierarchy-section'))
    }
    if (!this.mountedMain) return
    this.mountedMain.containerEl.classList.remove(...ALL_HOST_CLASSES)
    clearHostClassesIn(this.mountedMain.containerEl)
    this.mountedMain.mountEl.remove()
    this.unmountEntitySections(this.mountedMain)
    if (this.mountedMain.railEl) {
      // An open `...` menu (RED-15) and its Properties table's responsive fit observer (RED-8).
      releaseEntityRail(this.mountedMain.railEl)
      this.mountedMain.railEl.remove()
    }
    this.mountedMain = null
  }

  private getTaskUiState(lowerName: string): TaskViewState {
    let state = this.taskSubtaskState.get(lowerName)
    if (!state) {
      state = createEntityViewState()
      state.onToggleSidePanel = this.toggleSidePanel
      this.taskSubtaskState.set(lowerName, state)
    }
    return state
  }

  private getProjectUiState(lowerName: string): ProjectViewState {
    let state = this.projectViewState.get(lowerName)
    if (!state) {
      state = createEntityViewState()
      state.onToggleSidePanel = this.toggleSidePanel
      this.projectViewState.set(lowerName, state)
    }
    return state
  }
}
