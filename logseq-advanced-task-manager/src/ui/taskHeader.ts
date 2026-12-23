import { createSubtaskLinkCheck, getDescendantTasks, getSubtaskProgress } from '../model/hierarchy'
import { formatPageDisplayName } from '../model/naming'
import { createDefaultFilterState, filterTasks } from '../model/query'
import type { TaskRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { createEntityHeaderShell, renderEntityPills } from './entityHeaderShell'
import { latestEntity, openTaskProjectDialog } from './entityPropertyDialogs'
import { createEntityTasksSection, createShowCompletedToggle, createTasksActionButton } from './entityTasksSection'
import type { GroupedListOptions } from './groupedList'
import { markHeaderNoProjectFit, markHeaderProjectFit } from './headerLabelsFit'
import { renderHeaderPropertiesRegion } from './headerPropertiesRegion'
import { createUiIcon } from './icons'
import { createMetaPill } from './metaPill'
import { handleTaskListReorder } from './sortUi'
import { createTaskBreadcrumbAncestors } from './taskBreadcrumb'
import { createAddTaskSplitButton, createTaskInline } from './taskLinkPicker'

export interface TaskViewState {
  /** Session-only: the Subtasks filter query. */
  search?: string
  /** Session-only: the Subtasks filter row is open (a non-empty `search` opens it too). */
  searchOpen?: boolean
  /** Session-only: the Subtasks list shows completed/canceled subtasks (default `true`). */
  showCompleted?: boolean
  /** Session-only (per view): the expanded Properties table shows empty custom properties. */
  propsShowEmpty?: boolean
  /**
   * Main view only: toggles the Wide layout's side panel (right rail). Set, the header's
   * table toggle cell and the rail's Properties heading get a side panel toggle button.
   */
  onToggleSidePanel?: () => void
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
}

export function renderTaskHeader(
  container: HTMLElement,
  ctx: UiContext,
  task: TaskRecord,
  uiState: TaskViewState
): void {
  const { doc, store } = ctx
  const settings = store.settings
  const { card, controllers, mount } = createEntityHeaderShell(ctx, container, task, () =>
    createTaskBreadcrumbAncestors(ctx, task)
  )

  // Properties region: the single-line built-in pills (collapsed) or the unified Properties table
  // (expanded), with the table toggle top right. Hidden by CSS in the Wide layout, whose right
  // rail holds the table.
  card.appendChild(
    renderHeaderPropertiesRegion(ctx, task, {
      owner: container,
      viewState: uiState,
      renderPills: () => renderEntityPills(ctx, task, controllers, createProjectPill(ctx, task)),
    })
  )

  // Subtasks section: this task's descendants (`entityTasksSection.ts`).
  const prog = getSubtaskProgress(task.lowerName, store.getAllTasks(), settings)

  // Add Subtask split button (shown collapsed and expanded): the New Task dialog for a child of
  // this task; the chevron moves an existing task under it instead.
  const addSubtaskBtn = createTasksActionButton(doc, {
    icon: 'plus',
    title: 'Add Subtask',
    label: 'Add Subtask',
    onClick: () => {
      // This closure's `task` may predate a rename or field edit: use the record as cached now.
      const latest = latestEntity(ctx, task)
      ctx.openCreateTaskModal({ parentTask: latest.originalName, project: latest.project })
    },
  })
  addSubtaskBtn.setAttribute('data-latm-add-subtask-btn', '')
  const addSubtaskSplit = createAddTaskSplitButton(ctx, {
    owner: container,
    primary: addSubtaskBtn,
    getTarget: () => latestEntity(ctx, task),
    onSelect: (picked) => moveUnderTask(ctx, picked, task),
    onCreateNewTask: (title) => {
      const latest = latestEntity(ctx, task)
      void createTaskInline(ctx, title, { parentTask: latest.originalName, project: latest.project })
    },
  })

  if (!uiState.selectedTasks) uiState.selectedTasks = new Set<string>()
  if (!uiState.selectionAnchor) uiState.selectionAnchor = { current: null }

  // One set for every call: an in-place patch needs the options' state objects unchanged.
  const collapsedGroups = new Set<string>()
  const subtaskListOptions = (bulkBarHost: HTMLElement): GroupedListOptions => {
    const latestSettings = store.settings
    const latest = latestEntity(ctx, task)
    // Search and Show Completed filter the descendants; `renderGroupedList` keeps a match's
    // filtered-out ancestors as context rows, so the nested hierarchy stays. Always custom
    // (manual, Block 1 `latm` rank) order.
    const visibleDescendants = filterTasks(
      getDescendantTasks(latest.lowerName, store.getAllTasks()),
      {
        ...createDefaultFilterState(latestSettings),
        search: uiState.search ?? '',
        showCompleted: uiState.showCompleted !== false,
        sortBy: 'custom',
        sortDir: 'asc',
      },
      latestSettings,
      store.projectsByLower,
      undefined,
      store.dateFormat
    )
    const projects = store.getAllProjects()

    return {
      groupBy: 'none',
      tasks: visibleDescendants,
      projects,
      search: uiState.search ?? '',
      showCompleted: uiState.showCompleted !== false,
      showSubtasks: true,
      hideGroupHeader: true,
      hideProjectPillOnRows: true,
      hideQuickAddRows: true,
      lockedProjectName: latest.project,
      rootParentTaskName: latest.originalName,
      collapsedGroups,
      expandedSubtasks: uiState.expandedSubtasks,
      selectedTasks: uiState.selectedTasks,
      selectionAnchor: uiState.selectionAnchor,
      bulkBarHost,
      dismissSelectionOnOutsideClick: true,
      selectRowsOnClickWhenSelecting: true,
      emptyMessage: uiState.search || uiState.showCompleted === false
        ? 'No subtasks match the current filters.'
        : 'No subtasks yet.',
      onReorderTasks: (req) => {
        void handleTaskListReorder({
          ctx,
          groupBy: 'none',
          sortBy: 'custom',
          sortDir: 'asc',
          visibleTasks: visibleDescendants,
          projects,
          showSubtasks: true,
          collapsedGroups,
          expandedSubtasks: uiState.expandedSubtasks,
          rootParentTaskName: latest.originalName,
          req,
          selectedTasks: uiState.selectedTasks!,
          selectionAnchor: uiState.selectionAnchor!,
          // Subtasks are always custom-sorted (global per-task Block 1 `latm` rank): never prompts to remove a sort.
          onApplyCustomSort: () => {},
        })
      },
    }
  }

  const subtasksSection = createEntityTasksSection(ctx, {
    owner: container,
    kind: 'task',
    entity: task,
    // No subtasks at all: no progress bar or count.
    progress: prog.allCount > 0 ? prog : null,
    addControl: addSubtaskSplit,
    search: uiState.search ?? '',
    searchOpen: Boolean(uiState.searchOpen || uiState.search),
    searchPlaceholder: 'Filter subtasks...',
    onSearchChange: (value) => {
      uiState.search = value
    },
    onSearchOpenChange: (open) => {
      uiState.searchOpen = open
    },
    renderDisplayBody: (body, refresh) => {
      body.appendChild(
        createShowCompletedToggle(doc, uiState.showCompleted !== false, (next) => {
          uiState.showCompleted = next
          refresh()
        })
      )
    },
    listOptions: subtaskListOptions,
  })
  controllers.push(subtasksSection)
  card.appendChild(subtasksSection.el)
  mount()
}

/**
 * Makes `picked` a direct subtask of `target`, in `target`'s project (which cascades to `picked`'s
 * descendants; they keep their parents, so the subtree moves intact). Both are re-read first:
 * either may have been renamed, moved or deleted while the picker was open.
 */
function moveUnderTask(ctx: UiContext, picked: TaskRecord, target: TaskRecord): void {
  const { store, mutations } = ctx
  const moved = latestEntity(ctx, picked)
  const parent = latestEntity(ctx, target)
  if (!store.getTask(moved.originalName) || !store.getTask(parent.originalName)) {
    ctx.showToast('Could not move the task: it no longer exists.', 'warning')
    return
  }
  const block = createSubtaskLinkCheck(parent, store.getAllTasks())(moved)
  if (block === 'self' || block === 'ancestor') {
    ctx.showToast(`${moved.ticketId} is now a parent of ${parent.ticketId}, so it cannot be its subtask.`, 'warning')
    return
  }
  reportFailure(
    ctx,
    mutations.updateTaskFields(moved.originalName, {
      parentTask: parent.originalName,
      ...((moved.project ?? '').toLowerCase() !== (parent.project ?? '').toLowerCase() ? { project: parent.project } : {}),
    })
  )
}

/**
 * The Project pill: `<ticket> <title>` (the title is cut with `…`, then hidden, on a short row),
 * the page name when no such project is loaded (as in the Properties table and breadcrumb), or a
 * muted `No Project`.
 */
function createProjectPill(ctx: UiContext, task: TaskRecord): HTMLButtonElement {
  const { doc, store } = ctx
  const span = (text: string, className = '') => {
    const el = doc.createElement('span')
    el.className = className
    el.textContent = text
    return el
  }
  const project = task.project ? store.getProject(task.project) : null
  const name = project ? project.title : task.project ? formatPageDisplayName(task.project) : null
  const text = name === null ? span('No Project') : span(name, 'latm-meta-pill-text')
  const pill = createMetaPill(doc, {
    modifierClass: `latm-meta-pill-project${name === null ? ' latm-meta-pill-muted' : ''}`,
    content: [
      createUiIcon(doc, 'project', 13),
      ...(project ? [span(project.ticketId, 'latm-meta-pill-ticket')] : []),
      text,
    ],
    onEdit: (anchor) => openTaskProjectDialog(ctx, latestEntity(ctx, task), anchor),
  })
  pill.setAttribute('data-latm-header-pill', 'project')
  if (name === null) {
    markHeaderNoProjectFit(pill, text)
  } else {
    markHeaderProjectFit(text)
    pill.title = project ? `${project.ticketId} ${name}` : name
  }
  return pill
}
