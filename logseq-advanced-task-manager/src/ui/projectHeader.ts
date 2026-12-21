import { DEFAULT_VIEW_SORT, projectViewSortKey, sanitizeViewSortsMap } from '../model/graphState'
import { getProjectProgress } from '../model/hierarchy'
import { createDefaultFilterState, filterTasks } from '../model/query'
import type { HubGroupBy, ProjectRecord, SortDirection, TaskSortBy } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { createEntityHeaderShell, renderEntityPills } from './entityHeaderShell'
import { latestEntity } from './entityPropertyDialogs'
import { createEntityTasksSection, createShowCompletedToggle, createTasksActionButton } from './entityTasksSection'
import { renderGroupedList } from './groupedList'
import { renderHeaderPropertiesRegion } from './headerPropertiesRegion'
import { closeActivePicker } from './pickers'
import { toAnchorRect } from './popoverPosition'
import {
  formatSortChipLabel,
  handleTaskListReorder,
  persistGraphStatePatch,
  renderSortOptionsSection,
  TASK_SORT_OPTIONS,
  withCustomPropertySortOptions,
} from './sortUi'
import { createTaskInline, openTaskLinkPicker, TASK_LINK_PICKER_MOUNT } from './taskLinkPicker'

export interface ProjectViewState {
  search: string
  groupBy: Exclude<HubGroupBy, 'project'>
  sortBy: TaskSortBy
  sortDir: SortDirection
  showCompleted: boolean
  /** Session-only: the Tasks filter row is open (a non-empty `search` opens it too). */
  searchOpen?: boolean
  /** Session-only (per view): the expanded Properties table shows empty custom properties. */
  propsShowEmpty?: boolean
  /**
   * Main view only: toggles the Wide layout's side panel (right rail). Set, the header's
   * table toggle cell and the rail's Properties heading get a side panel toggle button.
   */
  onToggleSidePanel?: () => void
  collapsedGroups: Set<string>
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
}

export function renderProjectHeader(
  container: HTMLElement,
  ctx: UiContext,
  project: ProjectRecord,
  viewState: ProjectViewState
): void {
  const { doc, store, mutations } = ctx
  const settings = store.settings
  const prog = getProjectProgress(project.lowerName, store.getAllTasks(), settings)

  const { card, controllers, isCurrent, mount } = createEntityHeaderShell(ctx, container, project)

  // Properties region: the single-line built-in pills (collapsed) or the unified Properties table
  // (expanded), with the table toggle top right. Hidden by CSS in the Wide layout, whose right
  // rail holds the table.
  card.appendChild(
    renderHeaderPropertiesRegion(ctx, project, {
      owner: container,
      viewState,
      renderPills: () => renderEntityPills(ctx, project, controllers),
    })
  )

  // Tasks section (`entityTasksSection.ts`). Its Add Task split button shows collapsed and
  // expanded; the chevron links an existing task instead of opening the modal.
  const addTaskBtn = createTasksActionButton(doc, {
    icon: 'plus',
    title: 'Add Task',
    label: 'Add Task',
    onClick: () => ctx.openCreateTaskModal({ project: latestEntity(ctx, project).originalName }),
  })
  const linkTaskBtn = createTasksActionButton(doc, {
    icon: 'chevronDown',
    title: 'Add existing task',
    onClick: () => {
      if (doc.querySelector(`[data-latm-mount="${TASK_LINK_PICKER_MOUNT}"]`)) {
        closeActivePicker()
        return
      }
      openTaskLinkPicker(doc, toAnchorRect(addTaskSplit), {
        tasks: store.getAllTasks(),
        project: latestEntity(ctx, project),
        projectsByLower: store.projectsByLower,
        settings: store.settings,
        onSelect: (task) => {
          // The task or the project may have been renamed while the popover was open.
          const { originalName } = latestEntity(ctx, task)
          reportFailure(
            ctx,
            mutations.updateTaskFields(originalName, { project: latestEntity(ctx, project).originalName })
          )
        },
        onCreateNewTask: (title) => void createTaskInline(ctx, title, latestEntity(ctx, project).originalName),
      })
    },
  })
  linkTaskBtn.setAttribute('data-latm-link-task-btn', 'true')
  linkTaskBtn.setAttribute('aria-haspopup', 'dialog')
  const addTaskSplit = doc.createElement('div')
  addTaskSplit.className = 'latm-split-btn'
  addTaskSplit.append(addTaskBtn, linkTaskBtn)

  if (!viewState.selectedTasks) viewState.selectedTasks = new Set<string>()
  if (!viewState.selectionAnchor) viewState.selectionAnchor = { current: null }

  const sortKey = projectViewSortKey(project.ticketId)
  const storedProjectSort = settings.viewSorts?.[sortKey] ?? DEFAULT_VIEW_SORT
  viewState.sortBy = storedProjectSort.sortBy
  viewState.sortDir = storedProjectSort.sortDir

  const persistProjectSort = (nextSortBy: TaskSortBy, nextSortDir: SortDirection) => {
    viewState.sortBy = nextSortBy
    viewState.sortDir = nextSortDir
    const nextMap = sanitizeViewSortsMap({
      ...(ctx.store.settings.viewSorts ?? {}),
      [sortKey]: { sortBy: nextSortBy, sortDir: nextSortDir },
    })
    persistGraphStatePatch(ctx, { viewSorts: nextMap })
  }

  /**
   * Applies a sort chosen in the Display popover. The graph-state update normally re-renders this
   * header at once (list and open popover included); `refresh` only when it did not (e.g. the
   * render is held back by an open title edit), so a click never renders the list twice.
   */
  const applyDisplaySort = (nextSortBy: TaskSortBy, nextSortDir: SortDirection, refresh: () => void) => {
    persistProjectSort(nextSortBy, nextSortDir)
    if (isCurrent()) refresh()
  }

  const renderList = (listWrap: HTMLElement, bulkBarHost: HTMLElement) => {
    // Read live: the section re-renders its list (search, Display) without a new header render.
    const latestSettings = store.settings
    const latest = latestEntity(ctx, project)
    const filter = {
      ...createDefaultFilterState(latestSettings),
      search: viewState.search,
      groupBy: viewState.groupBy,
      sortBy: viewState.sortBy,
      sortDir: viewState.sortDir,
      showCompleted: viewState.showCompleted,
      projects: [project.ticketId],
    }
    const filtered = filterTasks(
      store.getAllTasks(),
      filter,
      latestSettings,
      store.projectsByLower,
      undefined,
      store.dateFormat
    )
    renderGroupedList(listWrap, ctx, {
      groupBy: viewState.groupBy,
      tasks: filtered,
      projects: [latest],
      search: viewState.search,
      showCompleted: viewState.showCompleted,
      activeSortBy: viewState.sortBy,
      hideProjectPillOnRows: true,
      hideUnassignedIfEmpty: true,
      hideQuickAddRows: true,
      lockedProjectName: latest.originalName,
      collapsedGroups: viewState.collapsedGroups,
      expandedSubtasks: viewState.expandedSubtasks,
      selectedTasks: viewState.selectedTasks,
      selectionAnchor: viewState.selectionAnchor,
      bulkBarHost,
      dismissSelectionOnOutsideClick: true,
      selectRowsOnClickWhenSelecting: true,
      onReorderTasks: (req) => {
        void handleTaskListReorder({
          ctx,
          groupBy: viewState.groupBy,
          sortBy: viewState.sortBy,
          sortDir: viewState.sortDir,
          visibleTasks: filtered,
          projects: [latest],
          search: viewState.search,
          showSubtasks: true,
          hideUnassignedIfEmpty: true,
          collapsedGroups: viewState.collapsedGroups,
          expandedSubtasks: viewState.expandedSubtasks,
          req,
          selectedTasks: viewState.selectedTasks!,
          selectionAnchor: viewState.selectionAnchor!,
          onApplyCustomSort: () => {
            persistProjectSort('custom', 'asc')
            if (listWrap.isConnected) renderList(listWrap, bulkBarHost)
          },
        })
      },
    })
  }

  const tasksSection = createEntityTasksSection(ctx, {
    owner: container,
    kind: 'project',
    entity: project,
    // Always shown, `0 / 0` included: only Task pages without subtasks hide the bar and count;
    // a Project is about its tasks, so an empty one still shows where progress goes.
    progress: prog,
    addControl: addTaskSplit,
    search: viewState.search,
    searchOpen: Boolean(viewState.searchOpen || viewState.search),
    searchPlaceholder: 'Filter tasks...',
    onSearchChange: (value) => {
      viewState.search = value
    },
    onSearchOpenChange: (open) => {
      viewState.searchOpen = open
    },
    renderDisplayBody: (body, refresh) => {
      body.appendChild(createProjectGroupSection(doc, viewState, refresh))
      body.appendChild(
        renderSortOptionsSection(doc, {
          sortBy: viewState.sortBy,
          sortDir: viewState.sortDir,
          options: withCustomPropertySortOptions(TASK_SORT_OPTIONS, store.settings.customProperties, 'task'),
          onSelectSortBy: (nextSortBy) =>
            applyDisplaySort(nextSortBy, nextSortBy === 'custom' ? 'asc' : viewState.sortDir, refresh),
          onSelectSortDir: (nextDir) => applyDisplaySort(viewState.sortBy, nextDir, refresh),
          onRemoveSort: () => applyDisplaySort('custom', 'asc', refresh),
        })
      )
      body.appendChild(
        createShowCompletedToggle(doc, viewState.showCompleted, (next) => {
          viewState.showCompleted = next
          refresh()
        })
      )
    },
    // Like the Tasks Hub's Display button: the blue dot marks a non-default (non-manual) sort.
    displaySortLabel: () =>
      viewState.sortBy !== 'custom'
        ? formatSortChipLabel(viewState.sortBy, viewState.sortDir, store.settings.customProperties)
        : null,
    renderList,
  })
  controllers.push(tasksSection)
  card.appendChild(tasksSection.el)
  mount()
}

/** The Display popover's `Group by` choices on a Project page. */
const PROJECT_TASK_GROUP_CHOICES: ReadonlyArray<[ProjectViewState['groupBy'], string]> = [
  ['status', 'Status'],
  ['statusGroup', 'Status Group'],
  ['priority', 'Priority'],
  ['none', 'None'],
]

function createProjectGroupSection(
  doc: Document,
  viewState: ProjectViewState,
  refresh: () => void
): HTMLElement {
  const sec = doc.createElement('div')
  sec.className = 'latm-hub-pop-section'
  const lbl = doc.createElement('div')
  lbl.className = 'latm-hub-pop-label'
  lbl.textContent = 'Group by'
  sec.appendChild(lbl)
  const grid = doc.createElement('div')
  grid.className = 'latm-pop-grid-2'
  for (const [val, label] of PROJECT_TASK_GROUP_CHOICES) {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-tasks-group-opt', val)
    btn.className = `latm-pop-grid-btn forbid-edit ${viewState.groupBy === val ? 'latm-pop-grid-btn-active' : ''}`
    btn.setAttribute('aria-pressed', String(viewState.groupBy === val))
    btn.textContent = label
    btn.addEventListener('click', () => {
      viewState.groupBy = val
      refresh()
    })
    grid.appendChild(btn)
  }
  sec.appendChild(grid)
  return sec
}
