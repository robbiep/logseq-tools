import type { DeletedEntityRef } from '../model/graphState'
import { parseEntityPageName } from '../model/naming'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { EntityRecord, HubPane, HubViewState, ProjectRecord, TaskRecord } from '../model/types'
import {
  cloneFilterState,
  cloneProjectFilterState,
  normalizeProjectViewMode,
  normalizeTaskViewMode,
  removeProjectFromFilterList,
  rewriteStatusFilterList,
  type StatusFilterChanges,
} from '../model/views'
import { getDefaultStatusGroupTab, normalizeStatusGroupTab } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { asHostElement } from '../ui/dom'
import { stopEvents } from '../ui/popoverPosition'
import {
  clearProjectHeaderControllers,
  closeActiveProjectSortPopover,
  renderProjectHeader,
  type ProjectViewState,
} from '../ui/projectHeader'
import { renderStatusHistorySection, type StatusHistoryViewState } from '../ui/statusHistory'
import {
  clearTaskHeaderControllers,
  renderTaskHeader,
  type TaskViewState,
} from '../ui/taskHeader'
import {
  clearTasksHubResources,
  closeActiveHubPopover,
  patchTasksHub,
  persistHubViewState,
  renderTasksHub,
  type TasksHubState,
} from '../ui/tasksHub'
import { clearGroupedListResources } from '../ui/groupedList'
import { clearProjectSelectionResources } from '../ui/projectSelection'
import { isTasksHubRouteHash, TASKS_HUB_PAGE_LOWER, TASKS_HUB_ROUTE_CLASS } from '../hubPage'

type MountedKind = 'task' | 'project' | 'hub'

interface MountedView {
  kind: MountedKind
  pageLower: string
  containerEl: HTMLElement
  mountEl: HTMLDivElement
  renderedVersion: number
  /** Task/Project pages only: "Status Change History" section above Linked References. */
  historyEl?: HTMLDivElement
  /** `${store.version}:${store.statusHistoryVersion}` the history section was last rendered at. */
  historyRenderedKey?: string
}

interface MountedSidebarHub {
  itemEl: HTMLElement
  contentEl: HTMLElement
  mountEl: HTMLDivElement
  state: TasksHubState
  renderedVersion: number
  cleanupReadOnly: () => void
}

const PLUGIN_UI_SELECTOR =
  '[data-latm-mount], .latm-hub, .latm-popover, .latm-page-ac, .latm-modal-backdrop, .latm-drawer-backdrop'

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
  private pendingSidebarHubPane: HubPane | null = null
  private hubReadOnlyCleanup: (() => void) | null = null
  private taskSubtaskState = new Map<string, TaskViewState>()
  private projectViewState = new Map<string, ProjectViewState>()
  private statusHistoryViewState = new Map<string, StatusHistoryViewState>()
  private hubState: TasksHubState
  private hasHydratedHubViewState = false
  private syncing = false
  private resyncRequested = false

  constructor(ctx: UiContext) {
    this.ctx = ctx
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
    const settings = this.ctx.store.settings
    const savedViews = settings.savedViews ?? []
    const projectSavedViews = settings.projectSavedViews ?? []

    const taskActiveView = persisted.tasks.activeViewId
      ? savedViews.find((v) => v.id === persisted.tasks.activeViewId) ?? null
      : null
    const taskPreset = normalizeStatusGroupTab('task', persisted.tasks.preset, settings)

    this.hubState.activePane = persisted.activePane === 'projects' ? 'projects' : 'tasks'
    this.hubState.preset = taskPreset
    this.hubState.taskViewMode = normalizeTaskViewMode(persisted.tasks.viewMode)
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
    this.hubState.projectViewMode = normalizeProjectViewMode(persisted.projects.viewMode)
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
    return true
  }

  /**
   * Brings a mounted Hub up to the current store version. When the only change since its
   * last render is one task's update (`store.lastChange`, S6.7) and `allowPatch`, the Hub is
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
    const change = store.lastChange
    const patched =
      allowPatch &&
      change.kind === 'task-updated' &&
      change.version === store.version &&
      mount.renderedVersion === store.version - 1 &&
      patchTasksHub(mount.mountEl, state, change)
    mount.renderedVersion = store.version
    if (patched) return
    renderTasksHub(mount.mountEl, this.ctx, state, compact ? { compact: true } : undefined)
  }

  /**
   * Drops every graph-scoped view: the mounted main view (Hub / Task / Project
   * header + status history), sidebar Hubs, and per-entity UI state keyed by page
   * name, so nothing from the previous graph leaks into the next one (page names
   * like `tasks/(t-1) ...` routinely collide across graphs). Call AFTER
   * `store.resetForGraphChange()` so the fresh Hub state derives its default
   * status tabs from the reset settings rather than the old graph's workflow.
   * The next `sync()` remounts views for the new graph.
   */
  public resetForGraphChange(): void {
    this.unmountMain()
    this.hasHydratedHubViewState = false
    this.pendingSidebarHubPane = null
    for (const itemEl of Array.from(this.mountedSidebarHubs.keys())) {
      this.unmountSidebarHub(itemEl)
    }
    this.taskSubtaskState.clear()
    this.projectViewState.clear()
    this.statusHistoryViewState.clear()
    this.hubState = this.createInitialHubState()
  }

  private createSidebarHubState(): TasksHubState {
    this.hydrateHubViewStateIfNeeded()
    const nextPane = this.pendingSidebarHubPane ?? this.hubState.activePane
    this.pendingSidebarHubPane = null
    return {
      activePane: nextPane,
      preset: this.hubState.preset,
      taskViewMode: 'list',
      activeViewId: this.hubState.activeViewId ?? null,
      activeProjectViewId: this.hubState.activeProjectViewId ?? null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: this.hubState.projectPreset,
      projectViewMode: 'list',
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
    const sidebarStates = Array.from(this.mountedSidebarHubs.values(), (entry) => entry.state)
    for (const state of [this.hubState, ...sidebarStates]) {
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
    const sidebarStates = Array.from(this.mountedSidebarHubs.values(), (entry) => entry.state)
    for (const state of [this.hubState, ...sidebarStates]) {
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

  public setHubPane(pane: HubPane): void {
    const changed = this.hubState.activePane !== pane || Boolean(this.hubState.searchExpanded)
    if (!changed) return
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
   * Synchronous `[[Tasks Hub]]` fast path, driven by the host URL hash instead of the
   * `getCurrentPage()` IPC. Toggles `TASKS_HUB_ROUTE_CLASS` on the host `<html>` (CSS pre-hides
   * the native page) and, on the Hub route, mounts the Hub into the main page container as soon
   * as Logseq has rendered it. `HostDomObserver` calls this from its MutationObserver callback,
   * a microtask that runs before the browser paints, so the native page is never shown.
   *
   * Returns `true` when the route is the Hub (whether or not it could mount yet). With
   * `force`, an already-mounted Hub is re-synced through `mountHub` (classes, guards, render on a
   * newer store version); without it, an already-mounted Hub is left alone so frequent
   * mutation callbacks stay cheap.
   */
  public syncHubRoute(force = false): boolean {
    const isHubRoute = isTasksHubRouteHash(this.readRouteHash())
    const root = this.ctx.doc.documentElement
    if (root && root.classList.contains(TASKS_HUB_ROUTE_CLASS) !== isHubRoute) {
      root.classList.toggle(TASKS_HUB_ROUTE_CLASS, isHubRoute)
    }
    if (!isHubRoute) return false

    const pageEl = this.findMainPageContainer()
    // No page yet, or Logseq still shows the previous route's page: the next mutation retries.
    if (!pageEl || this.isStaleForHubRoute(pageEl)) return true
    if (
      !force &&
      this.mountedMain?.kind === 'hub' &&
      this.mountedMain.mountEl.isConnected &&
      this.mountedMain.containerEl === pageEl
    ) {
      return true
    }
    this.ctx.ensureHydrated?.('hub-mount', { forceIfEmpty: true })
    // mountHub has no await, so the Hub is in the DOM when this returns.
    this.mountHub(pageEl).catch((err: unknown) => {
      console.error('[logseq-advanced-task-manager] Tasks Hub mount failed:', err)
    })
    return true
  }

  /** The host URL hash (Logseq OG uses `#/page/<name>` routes), or `''` if unreadable. */
  private readRouteHash(): string {
    try {
      return this.ctx.doc.defaultView?.location?.hash ?? ''
    } catch {
      return ''
    }
  }

  /**
   * Whether `pageEl` still shows another page (the hash changes before Logseq re-renders).
   * Judged by the native title's `data-ref`, else its text; a page without a title counts as
   * current.
   */
  private isStaleForHubRoute(pageEl: HTMLElement): boolean {
    const titleEl = pageEl.querySelector('.ls-page-title [data-ref], .ls-page-title .title')
    if (!titleEl) return false
    const name = (titleEl.getAttribute('data-ref') ?? titleEl.textContent ?? '').trim().toLowerCase()
    return Boolean(name) && name !== TASKS_HUB_PAGE_LOWER
  }

  public async sync(): Promise<void> {
    if (this.syncing) {
      this.resyncRequested = true
      return
    }
    this.syncing = true
    try {
      this.syncRightSidebarPages()

      // The hash already names the Hub: mount without waiting on the getCurrentPage IPC.
      if (this.syncHubRoute(true)) return

      const currentPage = (await logseq.Editor.getCurrentPage()) as {
        originalName?: string
        name?: string
      } | null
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

      if (!this.ctx.store.hasHydratedGraph) {
        this.ctx.ensureHydrated?.('entity-page-mount')
      }

      let entity = this.ctx.store.getEntityByPageName(rawName)
      if (!entity) {
        await this.ctx.store.refreshPages([rawName])
        entity = this.ctx.store.getEntityByPageName(rawName)
      }

      if (!entity) {
        this.unmountMain()
        return
      }

      if (entity.entityType === 'task') {
        this.mountTaskView(mainPageEl, entity)
      } else {
        this.mountProjectView(mainPageEl, entity)
      }
    } finally {
      this.syncing = false
      if (this.resyncRequested) {
        this.resyncRequested = false
        void this.sync()
      }
    }
  }

  public refreshMounted(): void {
    this.syncRightSidebarPages()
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

    const entity = this.ctx.store.getEntityByPageName(this.mountedMain.pageLower)
    if (!entity) {
      this.unmountMain()
      return
    }

    this.applyPageClasses(this.mountedMain.containerEl, entity)
    this.mountedMain.renderedVersion = this.ctx.store.version
    if (entity.entityType === 'task') {
      renderTaskHeader(
        this.mountedMain.mountEl,
        this.ctx,
        entity,
        this.getTaskUiState(entity.lowerName)
      )
    } else {
      renderProjectHeader(
        this.mountedMain.mountEl,
        this.ctx,
        entity,
        this.getProjectUiState(entity.lowerName)
      )
    }
    this.syncStatusHistory(this.mountedMain.containerEl, entity)
  }

  /**
   * Status-history-only refresh (`store.subscribeStatusHistory`): re-syncs the hidden
   * history blocks and the Status Change History section of the mounted Task/Project
   * main view, and the hidden history blocks of Right Sidebar entity pages. Never touches
   * Tasks Hubs (main or sidebar) or entity headers, which don't show history, so a status
   * change from the Hub re-renders it once (via `refreshMounted`), not twice.
   */
  public refreshStatusHistory(): void {
    const mounted = this.mountedMain
    if (mounted && mounted.kind !== 'hub' && mounted.mountEl.isConnected) {
      const entity = this.ctx.store.getEntityByPageName(mounted.pageLower)
      if (entity) {
        this.syncHiddenMetadataBlocks(mounted.containerEl, entity)
        this.syncStatusHistory(mounted.containerEl, entity)
      }
    }
    const sidebar = this.ctx.doc.querySelector('#right-sidebar')
    sidebar?.querySelectorAll('.sidebar-item').forEach((node) => {
      const itemEl = node as HTMLElement
      const { rawName, isPageItem } = this.readSidebarItemPage(itemEl)
      if (!isPageItem || !rawName || !parseEntityPageName(rawName)) return
      const entity = this.ctx.store.getEntityByPageName(rawName)
      if (entity) this.syncHiddenMetadataBlocks(itemEl, entity)
    })
  }

  public destroy(): void {
    this.ctx.doc.documentElement?.classList.remove(TASKS_HUB_ROUTE_CLASS)
    this.unmountMain()
    for (const itemEl of Array.from(this.mountedSidebarHubs.keys())) {
      this.unmountSidebarHub(itemEl)
    }
    this.ctx.doc
      .querySelectorAll(
        '[data-latm-mount="task-header"], [data-latm-mount="project-header"], [data-latm-mount="tasks-hub"], [data-latm-mount="status-history"]'
      )
      .forEach((el) => el.remove())
    this.ctx.doc
      .querySelectorAll(
        '.latm-hidden-native-title, .latm-hide-page-props, .latm-hide-raw-props, .latm-hide-hierarchy, .latm-hub-page, .latm-hub-main-container, .latm-hidden-hierarchy-section, .latm-hidden-raw-props-block, .latm-hidden-status-history-block'
      )
      .forEach((el) => {
        el.classList.remove(
          'latm-hidden-native-title',
          'latm-hide-page-props',
          'latm-hide-raw-props',
          'latm-hide-hierarchy',
          'latm-hub-page',
          'latm-hub-main-container',
          'latm-hidden-hierarchy-section',
          'latm-hidden-raw-props-block',
          'latm-hidden-status-history-block'
        )
      })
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
    mountType: 'tasks-hub' | 'task-header' | 'project-header' | 'status-history'
  ): HTMLDivElement {
    const mountEl = this.ctx.doc.createElement('div')
    mountEl.setAttribute('data-latm-mount', mountType)
    mountEl.className = 'forbid-edit'
    // Keep mouse interactions inside plugin UI from bubbling into Logseq's outliner editor
    stopEvents(mountEl, ['mousedown', 'mouseup', 'click'])
    return mountEl
  }

  private async mountHub(pageEl: HTMLElement): Promise<void> {
    const blocksInner = pageEl.querySelector('.page-blocks-inner') as HTMLElement | null
    const insertParent = blocksInner?.parentElement ?? pageEl

    if (
      this.mountedMain?.kind === 'hub' &&
      this.mountedMain.mountEl.isConnected &&
      this.mountedMain.containerEl === pageEl
    ) {
      this.applyHubPageClasses(pageEl)
      this.attachHubReadOnlyGuards()
      if (this.mountedMain.renderedVersion !== this.ctx.store.version) {
        const hydratedNow = this.hydrateHubViewStateIfNeeded()
        this.refreshHub(this.mountedMain, this.hubState, false, !hydratedNow)
      }
      return
    }

    this.unmountMain()
    this.hydrateHubViewStateIfNeeded()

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

  private mountTaskView(pageEl: HTMLElement, task: TaskRecord): void {
    const blocksInner = pageEl.querySelector('.page-blocks-inner') as HTMLElement | null
    const insertParent = blocksInner?.parentElement ?? pageEl

    if (
      this.mountedMain?.kind === 'task' &&
      this.mountedMain.pageLower === task.lowerName &&
      this.mountedMain.mountEl.isConnected &&
      this.mountedMain.containerEl === pageEl
    ) {
      this.applyPageClasses(pageEl, task)
      if (this.mountedMain.renderedVersion !== this.ctx.store.version) {
        this.mountedMain.renderedVersion = this.ctx.store.version
        renderTaskHeader(
          this.mountedMain.mountEl,
          this.ctx,
          task,
          this.getTaskUiState(task.lowerName)
        )
      }
      this.syncStatusHistory(pageEl, task)
      return
    }

    this.unmountMain()

    const mountEl = this.createMountElement('task-header')

    if (blocksInner) {
      insertParent.insertBefore(mountEl, blocksInner)
    } else {
      insertParent.prepend(mountEl)
    }

    this.mountedMain = {
      kind: 'task',
      pageLower: task.lowerName,
      containerEl: pageEl,
      mountEl,
      renderedVersion: this.ctx.store.version,
    }

    this.applyPageClasses(pageEl, task)
    renderTaskHeader(mountEl, this.ctx, task, this.getTaskUiState(task.lowerName))
    this.syncStatusHistory(pageEl, task)
  }

  private mountProjectView(pageEl: HTMLElement, project: ProjectRecord): void {
    const blocksInner = pageEl.querySelector('.page-blocks-inner') as HTMLElement | null
    const insertParent = blocksInner?.parentElement ?? pageEl

    if (
      this.mountedMain?.kind === 'project' &&
      this.mountedMain.pageLower === project.lowerName &&
      this.mountedMain.mountEl.isConnected &&
      this.mountedMain.containerEl === pageEl
    ) {
      this.applyPageClasses(pageEl, project)
      if (this.mountedMain.renderedVersion !== this.ctx.store.version) {
        this.mountedMain.renderedVersion = this.ctx.store.version
        renderProjectHeader(
          this.mountedMain.mountEl,
          this.ctx,
          project,
          this.getProjectUiState(project.lowerName)
        )
      }
      this.syncStatusHistory(pageEl, project)
      return
    }

    this.unmountMain()

    const mountEl = this.createMountElement('project-header')

    if (blocksInner) {
      insertParent.insertBefore(mountEl, blocksInner)
    } else {
      insertParent.prepend(mountEl)
    }

    this.mountedMain = {
      kind: 'project',
      pageLower: project.lowerName,
      containerEl: pageEl,
      mountEl,
      renderedVersion: this.ctx.store.version,
    }

    this.applyPageClasses(pageEl, project)
    renderProjectHeader(mountEl, this.ctx, project, this.getProjectUiState(project.lowerName))
    this.syncStatusHistory(pageEl, project)
  }

  /**
   * Keep the "Status Change History" section mounted directly above the page's
   * Linked References. Only moves/re-renders when placement, `store.version` or
   * `store.statusHistoryVersion` changed.
   */
  private syncStatusHistory(pageEl: HTMLElement, entity: EntityRecord): void {
    const mounted = this.mountedMain
    if (!mounted || mounted.kind === 'hub') return
    let el = mounted.historyEl
    if (!el) {
      el = this.createMountElement('status-history')
      // Same layout classes as Logseq's `.references.page-linked` sibling.
      el.classList.add('flex-1', 'flex-row')
      mounted.historyEl = el
      mounted.historyRenderedKey = undefined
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

    const renderKey = `${this.ctx.store.version}:${this.ctx.store.statusHistoryVersion}`
    if (mounted.historyRenderedKey !== renderKey) {
      mounted.historyRenderedKey = renderKey
      renderStatusHistorySection(el, this.ctx, entity, this.getStatusHistoryUiState(entity.lowerName))
    }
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
      state = { collapsed: true }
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
    this.syncPagePropertiesBlocks(pageEl, false, false)
    this.syncHiddenMetadataBlocks(pageEl, null)
    const mainEl = this.getMainContentContainer()
    if (mainEl) {
      if (!mainEl.classList.contains('latm-hide-hierarchy')) {
        mainEl.classList.add('latm-hide-hierarchy')
      }
      if (!mainEl.classList.contains('latm-hub-main-container')) {
        mainEl.classList.add('latm-hub-main-container')
      }
      this.markHierarchySections(mainEl)
    } else {
      this.markHierarchySections(pageEl)
    }
  }

  private applyPageClasses(pageEl: HTMLElement, entity: TaskRecord | ProjectRecord): void {
    if (!pageEl.classList.contains('latm-hidden-native-title')) {
      pageEl.classList.add('latm-hidden-native-title')
    }
    if (!pageEl.classList.contains('latm-hide-hierarchy')) {
      pageEl.classList.add('latm-hide-hierarchy')
    }
    if (pageEl.classList.contains('latm-hub-page')) {
      pageEl.classList.remove('latm-hub-page')
    }
    const shouldHidePageProps =
      this.ctx.store.settings.hideRawPropertiesOnEntityPages &&
      !this.ctx.isRawPropsShownForPage(entity.lowerName)
    const shouldHideRaw = shouldHidePageProps && entity.hasPropertiesBlock
    if (pageEl.classList.contains('latm-hide-page-props') !== shouldHidePageProps) {
      pageEl.classList.toggle('latm-hide-page-props', shouldHidePageProps)
    }
    if (pageEl.classList.contains('latm-hide-raw-props') !== shouldHideRaw) {
      pageEl.classList.toggle('latm-hide-raw-props', shouldHideRaw)
    }
    this.syncPagePropertiesBlocks(pageEl, shouldHidePageProps, entity.hasPropertiesBlock)
    this.syncHiddenMetadataBlocks(pageEl, entity)
    const mainEl = this.getMainContentContainer()
    if (mainEl) {
      if (!mainEl.classList.contains('latm-hide-hierarchy')) {
        mainEl.classList.add('latm-hide-hierarchy')
      }
      if (mainEl.classList.contains('latm-hub-main-container')) {
        mainEl.classList.remove('latm-hub-main-container')
      }
      this.markHierarchySections(mainEl)
    } else {
      this.markHierarchySections(pageEl)
    }
  }

  private findFirstTopLevelBlock(blocksRoot: HTMLElement): HTMLElement | null {
    const blocks = blocksRoot.querySelectorAll('.ls-block')
    for (const node of blocks) {
      const el = node as HTMLElement
      if (el.closest('[data-latm-mount], .embed-page, .custom-query, .references')) continue
      const parentBlock = el.parentElement?.closest('.ls-block')
      if (parentBlock && blocksRoot.contains(parentBlock)) continue
      return el
    }
    return null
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
        const el = node as HTMLElement
        if (el.closest('[data-latm-mount], .embed-page, .custom-query, .references')) return
        const parentBlock = el.parentElement?.closest('.ls-block')
        if (parentBlock && blocksRoot.contains(parentBlock)) return
        targets.add(el)
      })

      blocksRoot.querySelectorAll('.page-properties').forEach((node) => {
        const propsEl = node as HTMLElement
        if (propsEl.closest('[data-latm-mount], .embed-page, .custom-query, .references')) return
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
          const parentBlock = ownerBlock.parentElement?.closest('.ls-block')
          if (parentBlock && blocksRoot.contains(parentBlock)) return
          targets.add(ownerBlock)
        } else {
          targets.add(propsEl)
        }
      })

      const firstBlock = this.findFirstTopLevelBlock(blocksRoot)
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

  /**
   * Hides the entity page's own plugin metadata blocks, `<!-- latm-status-history: ... -->` and
   * (Tasks) `<!-- latm-order: ... -->`, which Logseq OG renders as empty bullets. Their
   * `.block-content` text is empty, so they can only be matched by the `blockid` UUIDs the
   * plugin knows for the entity (`StatusHistoryStore` / `TaskRecord.orderBlockUuid`; top-level
   * blocks only; embeds, queries and references are ignored). `entity: null` (Hub /
   * non-entity page) only clears the classes.
   *
   * History is never loaded at startup, so the first sync of an entity page whose history isn't
   * cached yet starts `loadForEntity` (deduplicated in flight, swallows its own errors). Its
   * `store.notifyStatusHistory()` re-runs this sync via `refreshStatusHistory()` (never
   * re-rendering Hubs), which then hides the block and re-renders the Status Change History
   * section. Order block UUIDs are known from hydration.
   */
  private syncHiddenMetadataBlocks(rootEl: HTMLElement, entity: EntityRecord | null): void {
    const history = this.ctx.store.statusHistory
    if (entity && !history.hasLoaded(entity.ticketId)) {
      void history.loadForEntity(entity)
    }
    const historyUuids = new Set(entity ? history.getBlockUuids(entity.ticketId) : [])
    const orderUuid = entity?.entityType === 'task' ? entity.orderBlockUuid : null
    this.syncHiddenBlocksByUuid(rootEl, historyUuids, 'latm-hidden-status-history-block')
    this.syncHiddenBlocksByUuid(
      rootEl,
      new Set(orderUuid ? [orderUuid] : []),
      'latm-hidden-order-block'
    )
  }

  /**
   * Puts `className` on exactly the top-level page blocks whose `blockid` is in `uuids`.
   * Classes are diffed in place (zero DOM churn on unchanged scans).
   */
  private syncHiddenBlocksByUuid(
    rootEl: HTMLElement,
    uuids: ReadonlySet<string>,
    className: string
  ): void {
    const blocksRoot = (rootEl.querySelector('.page-blocks-inner') ??
      rootEl.querySelector('.sidebar-item-content')) as HTMLElement | null
    const targets = new Set<HTMLElement>()

    if (blocksRoot && uuids.size > 0) {
      blocksRoot.querySelectorAll('.ls-block[blockid]').forEach((node) => {
        const el = node as HTMLElement
        const uuid = el.getAttribute('blockid')
        if (!uuid || !uuids.has(uuid)) return
        if (el.closest('[data-latm-mount], .embed-page, .custom-query, .references')) return
        const parentBlock = el.parentElement?.closest('.ls-block')
        if (parentBlock && blocksRoot.contains(parentBlock)) return
        targets.add(el)
      })
    }

    rootEl.querySelectorAll(`.${className}`).forEach((el) => {
      if (!targets.has(el as HTMLElement)) {
        el.classList.remove(className)
      }
    })
    targets.forEach((el) => {
      if (!el.classList.contains(className)) {
        el.classList.add(className)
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

  public syncRightSidebarPages(): void {
    for (const [itemEl] of this.mountedSidebarHubs) {
      if (!itemEl.isConnected) {
        this.unmountSidebarHub(itemEl)
      }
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
      const entity = isEntity ? this.ctx.store.getEntityByPageName(rawName) : null
      const shouldHidePageProps =
        isEntity &&
        this.ctx.store.settings.hideRawPropertiesOnEntityPages &&
        !this.ctx.isRawPropsShownForPage(lower)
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
      this.syncHiddenMetadataBlocks(itemEl, entity)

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
    })
  }

  private mountSidebarHub(itemEl: HTMLElement): void {
    const blocksInner = itemEl.querySelector('.page-blocks-inner') as HTMLElement | null
    const contentRegion = (itemEl.querySelector(
      '[id^="sidebar-panel-content-"], .sidebar-item-content, .page'
    ) ??
      blocksInner?.parentElement ??
      null) as HTMLElement | null
    if (!contentRegion) return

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
    clearTasksHubResources(entry.mountEl)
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

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isActive()) return
      if (isInsidePluginUi(e.target)) return

      const el = asHostElement(e.target)
      if (opts.listenKeydownOnDoc) {
        if (
          el &&
          !rootEl.contains(el) &&
          (el.closest(EXTERNAL_EDITABLE_CONTEXT_SELECTOR) ||
            el.matches('input, textarea, select, [contenteditable="true"], [contenteditable=""]'))
        ) {
          return
        }
        const targetInRoot = Boolean(el && rootEl.contains(el))
        const targetIsBodyOrRoot = !el || el === doc.body || el === doc.documentElement
        if (!targetInRoot && !targetIsBodyOrRoot) return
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

    return () => {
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

  private unmountMain(): void {
    closeActiveHubPopover()
    closeActiveProjectSortPopover()
    this.detachHubReadOnlyGuards()
    if (this.mountedMain?.mountEl) {
      clearTasksHubResources(this.mountedMain.mountEl)
      clearGroupedListResources(this.mountedMain.mountEl)
      clearProjectSelectionResources(this.mountedMain.mountEl)
      clearTaskHeaderControllers(this.mountedMain.mountEl)
      clearProjectHeaderControllers(this.mountedMain.mountEl)
      this.mountedMain.mountEl
        .querySelectorAll('[data-latm-grouped-list="true"], .latm-hub-body, .latm-subtasks-card > div')
        .forEach((el) => clearGroupedListResources(el as HTMLElement))
    }
    const mainEl = this.getMainContentContainer()
    if (mainEl) {
      mainEl.classList.remove('latm-hide-hierarchy', 'latm-hub-main-container')
      mainEl
        .querySelectorAll('.latm-hidden-hierarchy-section')
        .forEach((el) => el.classList.remove('latm-hidden-hierarchy-section'))
    }
    if (!this.mountedMain) return
    this.mountedMain.containerEl.classList.remove(
      'latm-hidden-native-title',
      'latm-hide-page-props',
      'latm-hide-raw-props',
      'latm-hide-hierarchy',
      'latm-hub-page'
    )
    this.mountedMain.containerEl
      .querySelectorAll(
        '.latm-hidden-hierarchy-section, .latm-hidden-raw-props-block, .latm-hidden-status-history-block'
      )
      .forEach((el) => {
        el.classList.remove(
          'latm-hidden-hierarchy-section',
          'latm-hidden-raw-props-block',
          'latm-hidden-status-history-block'
        )
      })
    this.mountedMain.mountEl.remove()
    this.mountedMain.historyEl?.remove()
    this.mountedMain = null
  }

  private getTaskUiState(lowerName: string): TaskViewState {
    let state = this.taskSubtaskState.get(lowerName)
    if (!state) {
      state = {
        subtasksCollapsed: false,
        expandedSubtasks: new Set(),
        selectedTasks: new Set(),
        selectionAnchor: { current: null },
      }
      this.taskSubtaskState.set(lowerName, state)
    }
    return state
  }

  private getProjectUiState(lowerName: string): ProjectViewState {
    let state = this.projectViewState.get(lowerName)
    if (!state) {
      state = {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: this.ctx.store.settings.showCompletedByDefault,
        collapsedGroups: new Set(),
        expandedSubtasks: new Set(),
        selectedTasks: new Set(),
        selectionAnchor: { current: null },
      }
      this.projectViewState.set(lowerName, state)
    }
    return state
  }
}
