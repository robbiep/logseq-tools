import { presetViewSortKey } from '../model/graphState'
import { parseEntityPageName } from '../model/naming'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { HubPane, HubViewState, ProjectRecord, TaskRecord } from '../model/types'
import {
  cloneFilterState,
  cloneProjectFilterState,
  normalizeProjectViewMode,
  normalizeTaskViewMode,
} from '../model/views'
import { getDefaultStatusGroupTab, normalizeStatusGroupTab } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { stopEvents } from '../ui/popoverPosition'
import {
  closeActiveProjectSortPopover,
  renderProjectHeader,
  type ProjectViewState,
} from '../ui/projectHeader'
import { renderTaskHeader, type TaskViewState } from '../ui/taskHeader'
import {
  closeActiveHubPopover,
  persistHubViewState,
  renderTasksHub,
  type TasksHubState,
} from '../ui/tasksHub'
import { clearGroupedListResources } from '../ui/groupedList'
import { clearProjectSelectionResources } from '../ui/projectSelection'

type MountedKind = 'task' | 'project' | 'hub'

interface MountedView {
  kind: MountedKind
  pageLower: string
  containerEl: HTMLElement
  mountEl: HTMLDivElement
  renderedVersion: number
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

function asHostElement(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof target !== 'object') return null
  const node = target as Node
  if (node.nodeType === 1 && typeof (node as Element).closest === 'function') {
    return node as HTMLElement
  }
  const parent = (node as { parentElement?: HTMLElement | null }).parentElement
  if (parent && parent.nodeType === 1 && typeof parent.closest === 'function') {
    return parent
  }
  return null
}

function isInsidePluginUi(target: EventTarget | null): boolean {
  const el = asHostElement(target)
  return Boolean(el?.closest(PLUGIN_UI_SELECTOR))
}

export class PageViewsManager {
  private ctx: UiContext
  private mountedMain: MountedView | null = null
  private hubReadOnlyCleanup: (() => void) | null = null
  private taskSubtaskState = new Map<string, TaskViewState>()
  private projectViewState = new Map<string, ProjectViewState>()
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
      manualOrder: [],
      projectSearch: '',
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
    const presetSort = settings.viewSorts?.[presetViewSortKey(taskPreset)]

    this.hubState.activePane = persisted.activePane === 'projects' ? 'projects' : 'tasks'
    this.hubState.preset = taskPreset
    this.hubState.taskViewMode = normalizeTaskViewMode(persisted.tasks.viewMode)
    this.hubState.showSubtasks = persisted.tasks.showSubtasks !== false
    this.hubState.showClosedSubtasks = persisted.tasks.showClosedSubtasks === true
    this.hubState.activeViewId = taskActiveView ? taskActiveView.id : null
    this.hubState.filter = cloneFilterState(persisted.tasks.filter)
    this.hubState.manualOrder = taskActiveView
      ? [...(taskActiveView.manualOrder ?? [])]
      : [...(presetSort?.manualOrder ?? [])]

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
    this.hubState.projectSearch = this.hubState.projectFilter.search

    const activeSearch =
      this.hubState.activePane === 'projects'
        ? this.hubState.projectFilter.search
        : this.hubState.filter.search
    this.hubState.searchExpanded = activeSearch.length > 0
  }

  private hydrateHubViewStateIfNeeded(): void {
    if (this.hasHydratedHubViewState) return
    if (!this.ctx.store.hasLoadedGraphStateFromPage) return
    this.hasHydratedHubViewState = true
    const persisted = this.ctx.store.settings.hubViewState
    if (persisted) {
      this.applyPersistedHubViewState(persisted)
    }
  }

  public resetForGraphChange(): void {
    this.hasHydratedHubViewState = false
    this.hubState = this.createInitialHubState()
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

  public setLegacyCount(count: number): void {
    if (this.hubState.legacyCount === count) return
    this.hubState.legacyCount = count
    if (this.mountedMain?.kind === 'hub' && this.mountedMain.mountEl.isConnected) {
      const btn = this.mountedMain.mountEl.querySelector('[data-latm-legacy-btn="true"]')
      if (btn) {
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
        return
      }
      renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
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
  }

  public async sync(): Promise<void> {
    if (this.syncing) {
      this.resyncRequested = true
      return
    }
    this.syncing = true
    try {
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

      const mainPageEl = this.findMainPageContainer()
      this.syncRightSidebarPages()
      if (!mainPageEl || !lowerName) {
        this.unmountMain()
        return
      }

      if (lowerName === 'tasks') {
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
    if (!this.mountedMain) return
    if (!this.mountedMain.mountEl.isConnected) {
      void this.sync()
      return
    }

    if (this.mountedMain.kind === 'hub') {
      this.hydrateHubViewStateIfNeeded()
      this.mountedMain.renderedVersion = this.ctx.store.version
      renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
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
  }

  public destroy(): void {
    this.unmountMain()
    this.ctx.doc
      .querySelectorAll(
        '[data-latm-mount="task-header"], [data-latm-mount="project-header"], [data-latm-mount="tasks-hub"]'
      )
      .forEach((el) => el.remove())
    this.ctx.doc
      .querySelectorAll(
        '.latm-hidden-native-title, .latm-hide-page-props, .latm-hide-raw-props, .latm-hide-hierarchy, .latm-hub-page, .latm-hub-main-container, .latm-hidden-hierarchy-section, .latm-hidden-raw-props-block'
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
          'latm-hidden-raw-props-block'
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

  private createMountElement(mountType: 'tasks-hub' | 'task-header' | 'project-header'): HTMLDivElement {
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
        this.hydrateHubViewStateIfNeeded()
        this.mountedMain.renderedVersion = this.ctx.store.version
        renderTasksHub(this.mountedMain.mountEl, this.ctx, this.hubState)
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
      pageLower: 'tasks',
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

  private syncRightSidebarPages(): void {
    const sidebar = this.ctx.doc.querySelector('#right-sidebar')
    if (!sidebar) return

    const items = sidebar.querySelectorAll('.sidebar-item')
    items.forEach((node) => {
      const itemEl = node as HTMLElement
      const header = itemEl.querySelector('.sidebar-item-header')
      const titleNode = header?.querySelector('a.page-ref[data-ref], .page-title') as HTMLElement | null
      const rawName = (titleNode?.getAttribute('data-ref') || titleNode?.textContent || '').trim()
      const lower = rawName.toLowerCase()
      const isHub = lower === 'tasks'
      const isEntity = Boolean(rawName && parseEntityPageName(rawName))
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

      if (shouldHideHierarchy) {
        this.markHierarchySections(itemEl)
      } else {
        itemEl
          .querySelectorAll('.latm-hidden-hierarchy-section')
          .forEach((el) => el.classList.remove('latm-hidden-hierarchy-section'))
      }
    })
  }

  private attachHubReadOnlyGuards(): void {
    if (this.hubReadOnlyCleanup) return
    const { doc } = this.ctx
    const mainEl = this.getMainContentContainer()
    if (!mainEl) return

    const onMainMouseEvent = (e: Event) => {
      if (this.mountedMain?.kind !== 'hub') return
      if (isInsidePluginUi(e.target)) return

      const mouseEvt = e as MouseEvent
      if (e.target === mainEl) {
        const rect = mainEl.getBoundingClientRect()
        const onVerticalScrollbar =
          mainEl.clientWidth > 0 && mouseEvt.clientX >= rect.left + mainEl.clientWidth
        const onHorizontalScrollbar =
          mainEl.clientHeight > 0 && mouseEvt.clientY >= rect.top + mainEl.clientHeight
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

    const onMainFocusIn = (e: Event) => {
      if (this.mountedMain?.kind !== 'hub') return
      if (isInsidePluginUi(e.target)) return
      e.stopImmediatePropagation()
      const el = asHostElement(e.target)
      if (el && typeof el.blur === 'function') {
        el.blur()
      }
      this.safeExitEditingMode()
    }

    const onMainEditEvent = (e: Event) => {
      if (this.mountedMain?.kind !== 'hub') return
      if (isInsidePluginUi(e.target)) return
      if (e.type === 'mousedown') {
        const active = asHostElement(doc.activeElement)
        if (active && isInsidePluginUi(active) && typeof active.blur === 'function') {
          active.blur()
        }
      }

      e.preventDefault()
      e.stopImmediatePropagation()
    }

    const onDocKeyDown = (e: KeyboardEvent) => {
      if (this.mountedMain?.kind !== 'hub') return
      if (isInsidePluginUi(e.target)) return

      const el = asHostElement(e.target)
      if (
        el &&
        !mainEl.contains(el) &&
        (el.closest(EXTERNAL_EDITABLE_CONTEXT_SELECTOR) ||
          el.matches('input, textarea, select, [contenteditable="true"], [contenteditable=""]'))
      ) {
        return
      }

      const targetInMain = Boolean(el && mainEl.contains(el))
      const targetIsBodyOrRoot = !el || el === doc.body || el === doc.documentElement
      if (!targetInMain && !targetIsBodyOrRoot) return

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

    for (const evt of mouseEvents) {
      mainEl.addEventListener(evt, onMainMouseEvent, true)
    }
    mainEl.addEventListener('focusin', onMainFocusIn, true)
    for (const evt of editEvents) {
      mainEl.addEventListener(evt, onMainEditEvent, true)
    }
    doc.addEventListener('keydown', onDocKeyDown, true)

    this.hubReadOnlyCleanup = () => {
      for (const evt of mouseEvents) {
        mainEl.removeEventListener(evt, onMainMouseEvent, true)
      }
      mainEl.removeEventListener('focusin', onMainFocusIn, true)
      for (const evt of editEvents) {
        mainEl.removeEventListener(evt, onMainEditEvent, true)
      }
      doc.removeEventListener('keydown', onDocKeyDown, true)
    }
  }

  private detachHubReadOnlyGuards(): void {
    if (this.hubReadOnlyCleanup) {
      this.hubReadOnlyCleanup()
      this.hubReadOnlyCleanup = null
    }
  }

  private blurNativeMainEditorIfFocused(): void {
    const mainEl = this.getMainContentContainer()
    const active = asHostElement(this.ctx.doc.activeElement)
    if (mainEl && active && mainEl.contains(active) && !isInsidePluginUi(active)) {
      if (typeof active.blur === 'function') {
        active.blur()
      }
      this.safeExitEditingMode()
    }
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
      clearGroupedListResources(this.mountedMain.mountEl)
      clearProjectSelectionResources(this.mountedMain.mountEl)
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
      .querySelectorAll('.latm-hidden-hierarchy-section, .latm-hidden-raw-props-block')
      .forEach((el) => {
        el.classList.remove('latm-hidden-hierarchy-section', 'latm-hidden-raw-props-block')
      })
    this.mountedMain.mountEl.remove()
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
        manualOrder: [],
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
