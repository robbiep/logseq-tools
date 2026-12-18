import { isDateOverdue } from '../model/dates'
import { getDescendantTasks, getSubtaskProgress } from '../model/hierarchy'
import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import { createDefaultFilterState, filterTasks } from '../model/query'
import type { TaskRecord } from '../model/types'
import {
  getLabelColor,
  isStatusClosed,
  PRIORITY_COLORS,
  resolveStatusDefinition,
} from '../model/workflows'
import type { UiContext } from './context'
import {
  latestEntity,
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
  openTaskProjectDialog,
} from './entityPropertyDialogs'
import {
  clearGroupedListResources,
  renderGroupedList,
} from './groupedList'
import { flushPendingKeyboardGrabFocus } from './dragReorder'
import { closeEntityContextMenuIn, createEntityMenuButton } from './entityContextMenu'
import { closePageInfoPopoverIn, createPageInfoButton } from './pageInfoPopover'
import {
  closeTasksDisplayPopoverIn,
  createEntityTasksSection,
  createShowCompletedToggle,
} from './entityTasksSection'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import {
  applyDateRangeTitle,
  bindDateRangeHalves,
  createDateRangeContent,
  dateRangeFieldsFor,
  dateSideFromEvent,
  isDateRangeEmpty,
} from './dateRange'
import { createHeaderLabelsPill, markHeaderDatesFit, markHeaderTextFit, markHeaderProjectFit } from './headerLabelsFit'
import { renderHeaderPropertiesRegion } from './headerPropertiesRegion'
import { destroyPropsTableFitsIn } from './propsRowFit'
import { createMetaPill } from './metaPill'
import { PageAutocompleteController } from './pageAutocomplete'
import { stopEvents } from './popoverPosition'
import { appendRichTitle } from './richTitle'
import { handleTaskListReorder } from './sortUi'
import { TASKS_HUB_PAGE_NAME } from '../hubPage'
import { beginTitleEdit, findOpenTitleEdit } from './titleEditGuard'
import { showErrorMessageToast } from '../reportFailure'

export interface TaskViewState {
  subtasksCollapsed: boolean
  /** Session-only (RED-5): the Subtasks filter query. */
  search?: string
  /** Session-only (RED-5): the Subtasks filter row is open (a non-empty `search` opens it too). */
  searchOpen?: boolean
  /** Session-only (RED-5): the Subtasks list shows completed/canceled subtasks (default `true`). */
  showCompleted?: boolean
  /** Session-only (per view): the expanded Properties table shows empty custom properties (RED-3). */
  propsShowEmpty?: boolean
  /**
   * Main view only (RED-6): toggles the Wide layout's side panel (right rail). Set, the header's
   * table toggle cell and the rail's Properties heading get a side panel toggle button.
   */
  onToggleSidePanel?: () => void
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
}

/** Per rendered header: its title autocomplete and the Labels pill fit (U-69), torn down together. */
const taskHeaderControllers = new WeakMap<HTMLElement, Array<Pick<PageAutocompleteController, 'destroy'>>>()

/**
 * Destroy the autocomplete controllers (and their document listeners), the Labels pill's fit
 * observer, the expanded Properties table's fit observer (RED-8) and the Subtasks section's
 * scroll shadows of a header rendered into `container`, and close its context menu, Page Info and
 * Subtasks Display popovers. Hosts must call it before unmounting the container; a re-render runs
 * `releaseTaskHeader` instead, which keeps an open Display popover (the new render re-anchors it,
 * RED-5).
 */
export function clearTaskHeaderControllers(container: HTMLElement): void {
  closeTasksDisplayPopoverIn(container)
  releaseTaskHeader(container)
}

function releaseTaskHeader(container: HTMLElement): void {
  closeEntityContextMenuIn(container)
  closePageInfoPopoverIn(container)
  // The expanded Properties table's responsive fit observer (RED-8).
  destroyPropsTableFitsIn(container)
  const existing = taskHeaderControllers.get(container)
  if (existing) {
    for (const ctrl of existing) ctrl.destroy()
    taskHeaderControllers.delete(container)
  }
}

export function renderTaskHeader(
  container: HTMLElement,
  ctx: UiContext,
  task: TaskRecord,
  uiState: TaskViewState
): void {
  const { doc, store, mutations } = ctx
  const settings = store.settings

  releaseTaskHeader(container)
  container
    .querySelectorAll('[data-latm-grouped-list="true"]')
    .forEach((el) => clearGroupedListResources(el as HTMLElement))
  const activeControllers: Array<Pick<PageAutocompleteController, 'destroy'>> = []
  taskHeaderControllers.set(container, activeControllers)
  container.textContent = ''

  const card = doc.createElement('div')
  card.className = 'latm-entity-header forbid-edit'

  // 1. Breadcrumb / Identity Row
  const identityRow = doc.createElement('div')
  identityRow.className = 'latm-identity-row'

  const tasksCrumb = doc.createElement('button')
  tasksCrumb.type = 'button'
  tasksCrumb.className = 'latm-breadcrumb-btn forbid-edit'
  tasksCrumb.textContent = 'Tasks'
  tasksCrumb.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (ctx.openTasksHub) {
      ctx.openTasksHub('tasks', e.shiftKey)
    } else {
      ctx.openPage(TASKS_HUB_PAGE_NAME, e.shiftKey)
    }
  })
  identityRow.appendChild(tasksCrumb)

  if (task.project) {
    const sep = doc.createElement('span')
    sep.className = 'latm-breadcrumb-sep'
    sep.textContent = '/'
    const proj = store.getProject(task.project)
    const projCrumb = doc.createElement('button')
    projCrumb.type = 'button'
    projCrumb.className = 'latm-breadcrumb-btn latm-breadcrumb-entity forbid-edit'
    projCrumb.appendChild(createUiIcon(doc, 'project', 12))
    if (proj) {
      const pPill = doc.createElement('span')
      pPill.className = 'latm-ticket-pill'
      pPill.textContent = proj.ticketId
      projCrumb.appendChild(pPill)
    }
    const pTxt = doc.createElement('span')
    pTxt.className = 'latm-breadcrumb-label'
    pTxt.textContent = proj ? proj.title : task.project
    projCrumb.appendChild(pTxt)
    projCrumb.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(proj ? proj.originalName : task.project!, e.shiftKey)
    })
    identityRow.append(sep, projCrumb)
  }

  if (task.parentTask) {
    const sep = doc.createElement('span')
    sep.className = 'latm-breadcrumb-sep'
    sep.textContent = '/'
    const parent = store.getTask(task.parentTask)
    const parentCrumb = doc.createElement('button')
    parentCrumb.type = 'button'
    parentCrumb.className = 'latm-breadcrumb-btn latm-breadcrumb-entity forbid-edit'
    parentCrumb.appendChild(createUiIcon(doc, 'subtask', 12))
    if (parent) {
      const ptPill = doc.createElement('span')
      ptPill.className = 'latm-ticket-pill'
      ptPill.textContent = parent.ticketId
      parentCrumb.appendChild(ptPill)
    }
    const ptTxt = doc.createElement('span')
    ptTxt.className = 'latm-breadcrumb-label'
    ptTxt.textContent = parent ? parent.title : task.parentTask
    parentCrumb.appendChild(ptTxt)
    parentCrumb.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(parent ? parent.originalName : task.parentTask!, e.shiftKey)
    })
    identityRow.append(sep, parentCrumb)
  }

  // Current-entity crumb (U-9, RED-1): plain, non-interactive ticket pill only. The title is
  // not repeated here: the H1 below is its only full display.
  const currentSep = doc.createElement('span')
  currentSep.className = 'latm-breadcrumb-sep'
  currentSep.textContent = '/'
  const currentCrumb = doc.createElement('span')
  currentCrumb.className = 'latm-breadcrumb-current'
  const ticketPill = doc.createElement('span')
  ticketPill.className = 'latm-ticket-pill'
  ticketPill.textContent = task.ticketId
  currentCrumb.appendChild(ticketPill)

  const spacer = doc.createElement('div')
  spacer.className = 'latm-identity-spacer'

  // RED-1: `(i)` Page Info (timestamps + clone source) directly left of `•••`. Hidden by CSS in
  // the Wide layout (RED-6), whose right rail shows the same Details.
  identityRow.append(
    currentSep,
    currentCrumb,
    spacer,
    createPageInfoButton(ctx, task),
    createEntityMenuButton(ctx, task)
  )
  card.appendChild(identityRow)

  // 2. Editable Title Row
  const titleRow = doc.createElement('div')
  titleRow.className = 'latm-title-row'

  const renderTitleDisplay = () => {
    titleRow.textContent = ''
    const h1 = doc.createElement('h1')
    h1.className = 'latm-entity-title forbid-edit'
    if (task.title) {
      appendRichTitle(doc, h1, task.title, ctx.openPage)
    } else {
      h1.textContent = '(Untitled Task)'
    }
    h1.title = 'Click to rename task'
    h1.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement | null)?.closest?.('.latm-title-page-link')) return
      e.preventDefault()
      e.stopPropagation()
    })
    h1.addEventListener('click', (e) => {
      if ((e.target as HTMLElement | null)?.closest?.('.latm-title-page-link')) return
      e.preventDefault()
      e.stopPropagation()
      startTitleEdit()
    })
    titleRow.appendChild(h1)
  }

  const startTitleEdit = () => {
    titleRow.textContent = ''
    const input = doc.createElement('input')
    input.type = 'text'
    input.className = 'latm-entity-title-input forbid-edit'
    input.value = task.title
    stopEvents(input, ['mousedown', 'mouseup', 'click'])

    const titleAc = ctx.searchPages
      ? new PageAutocompleteController({
        doc,
        input,
        searchPages: ctx.searchPages,
      })
      : null
    if (titleAc) activeControllers.push(titleAc)

    let finished = false
    const endEdit = beginTitleEdit(input)
    const finish = () => {
      finished = true
      endEdit()
    }
    const commit = async (source: 'enter' | 'blur') => {
      if (finished) return
      if (hasUnclosedWikiLink(input.value)) {
        if (source === 'enter') {
          // Explicit commit: keep the edit open so the user can close the link.
          ctx.showToast(UNCLOSED_WIKILINK_WARNING_MESSAGE, 'warning')
          return
        }
        // Blur: never strip the `[[` and rename silently; discard the edit instead.
        finish()
        titleAc?.destroy()
        ctx.showToast(UNCLOSED_WIKILINK_CANCEL_MESSAGE, 'warning')
        renderTitleDisplay()
        return
      }
      finished = true
      titleAc?.destroy()
      const { sanitized } = sanitizeTitleForPageName(input.value)
      if (!sanitized) {
        ctx.showToast('Title cannot be empty.', 'warning')
        renderTitleDisplay()
        endEdit()
        return
      }
      if (sanitized === task.title) {
        renderTitleDisplay()
        endEdit()
        return
      }
      try {
        const res = await mutations.renameEntity(task.originalName, input.value)
        if (res.renamed) {
          ctx.showToast(formatRenameNotification(task.ticketId, task.title, sanitized), 'success')
          // No navigation: see the matching comment in `projectHeader.ts`.
        }
      } catch (err) {
        showErrorMessageToast(ctx, err)
        renderTitleDisplay()
      } finally {
        // End the edit only once the rename settles (DT-4): renders held back while it was open
        // then run once with the renamed record instead of redrawing the old title mid-rename.
        endEdit()
        // Nothing re-rendered the header (e.g. `{ renamed: false }` with no store change): the
        // input would stay open after its edit ended, so show the title again (T-03).
        if (input.isConnected) renderTitleDisplay()
      }
    }

    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (titleAc?.handleKeyDown(e)) return
      if (e.key === 'Enter') {
        e.preventDefault()
        void commit('enter')
      } else if (e.key === 'Escape') {
        e.preventDefault()
        finish()
        titleAc?.destroy()
        renderTitleDisplay()
      }
    })
    input.addEventListener('blur', () => {
      // Already committed or cancelled: a blur from the input being swapped out is ignored.
      if (finished) return
      // Detached by a re-render (DT-4): drop the partial title instead of committing it.
      if (!input.isConnected) {
        finish()
        titleAc?.destroy()
        return
      }
      void commit('blur')
    })

    titleRow.appendChild(input)
    input.focus()
    input.select()
  }

  renderTitleDisplay()
  card.appendChild(titleRow)

  // 3. Properties region (RED-3; hidden by CSS in the Wide layout, RED-6, where the right rail holds
  // the Properties table): the single-line built-in pills (collapsed) or the unified
  // Properties table (expanded), with the table toggle anchored in the top-right cell.
  card.appendChild(
    renderHeaderPropertiesRegion(ctx, task, {
      viewState: uiState,
      renderPills: () => renderTaskPills(ctx, task, activeControllers),
    })
  )

  // 4. Subtasks section (RED-5): `▾ Subtasks` + progress toggle, Search / Display / Add Subtask
  // controls and the height-capped list of this task's descendants (`entityTasksSection.ts`).
  const prog = getSubtaskProgress(task.lowerName, store.getAllTasks(), settings)

  // `+ Add Subtask` (shown collapsed and expanded): the New Task dialog for a child of this task.
  const addSubtaskBtn = doc.createElement('button')
  addSubtaskBtn.type = 'button'
  addSubtaskBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  addSubtaskBtn.setAttribute('data-latm-add-subtask-btn', '')
  addSubtaskBtn.title = 'Add Subtask'
  addSubtaskBtn.setAttribute('aria-label', 'Add Subtask')
  addSubtaskBtn.appendChild(createUiIcon(doc, 'plus', 13))
  const addTxt = doc.createElement('span')
  addTxt.className = 'latm-tasks-btn-label'
  addTxt.textContent = 'Add Subtask'
  addSubtaskBtn.appendChild(addTxt)
  addSubtaskBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  addSubtaskBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    // This closure's `task` may predate a rename or field edit: use the record as cached now.
    const latest = latestEntity(ctx, task)
    ctx.openCreateTaskModal({ parentTask: latest.originalName, project: latest.project })
  })

  if (!uiState.selectedTasks) uiState.selectedTasks = new Set<string>()
  if (!uiState.selectionAnchor) uiState.selectionAnchor = { current: null }

  const renderSubtasksList = (listWrap: HTMLElement) => {
    const latestSettings = store.settings
    // Search and Show Completed filter the descendants; `renderGroupedList` keeps a match's
    // filtered-out ancestors as context rows, so the nested hierarchy stays. Always custom
    // (manual, Block 1 `latm` rank) order.
    const visibleDescendants = filterTasks(
      getDescendantTasks(task.lowerName, store.getAllTasks()),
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
    const collapsedGroups = new Set<string>()

    renderGroupedList(listWrap, ctx, {
      groupBy: 'none',
      tasks: visibleDescendants,
      projects,
      search: uiState.search ?? '',
      showCompleted: uiState.showCompleted !== false,
      showSubtasks: true,
      hideGroupHeader: true,
      hideEmptyGroupMessage: true,
      hideProjectPillOnRows: true,
      hideQuickAddRows: true,
      lockedProjectName: task.project,
      rootParentTaskName: task.originalName,
      collapsedGroups,
      expandedSubtasks: uiState.expandedSubtasks,
      selectedTasks: uiState.selectedTasks,
      selectionAnchor: uiState.selectionAnchor,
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
          rootParentTaskName: task.originalName,
          req,
          selectedTasks: uiState.selectedTasks!,
          selectionAnchor: uiState.selectionAnchor!,
          // Subtasks are always custom-sorted (global per-task Block 1 `latm` rank): never prompts to remove a sort.
          onApplyCustomSort: () => {},
        })
      },
    })
  }

  const subtasksSection = createEntityTasksSection(ctx, {
    owner: container,
    kind: 'task',
    collapsed: uiState.subtasksCollapsed,
    onToggleCollapsed: () => {
      uiState.subtasksCollapsed = !uiState.subtasksCollapsed
      // The re-render replaces the title input too: end an open title edit first (T-03).
      const openEdit = findOpenTitleEdit(container)
      if (openEdit) {
        if (doc.activeElement === openEdit) openEdit.blur()
        else openEdit.dispatchEvent(new FocusEvent('blur'))
      }
      renderTaskHeader(container, ctx, latestEntity(ctx, task), uiState)
    },
    // No subtasks at all: no progress bar or count.
    progress: prog.allCount > 0 ? prog : null,
    addControl: addSubtaskBtn,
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
    renderList: renderSubtasksList,
  })
  activeControllers.push(subtasksSection)
  card.appendChild(subtasksSection.el)
  container.appendChild(card)
  flushPendingKeyboardGrabFocus(container)
}

/**
 * The collapsed header's single-line built-in pills row (RED-3): `Status → Priority → Project →
 * Dates → Labels`, never wrapping (`.latm-meta-bar-single`). The Project pill is capped and cut
 * with an ellipsis (full name in its tooltip); the Labels pill is fitted to the room left beside
 * the others (`createHeaderLabelsPill`, U-69), its fit observer registered in `activeControllers`.
 * Every pill opens the shared single-entity dialog (`entityPropertyDialogs.ts`, F1.6.1).
 */
function renderTaskPills(
  ctx: UiContext,
  task: TaskRecord,
  activeControllers: Array<Pick<PageAutocompleteController, 'destroy'>>
): HTMLDivElement {
  const { doc, store } = ctx
  const settings = store.settings
  const statusDef = resolveStatusDefinition('task', task.status, settings)
  const metaBar = doc.createElement('div')
  metaBar.className = 'latm-meta-bar latm-meta-bar-single'
  metaBar.setAttribute('data-latm-header-pills', 'task')

  // Status
  const stLbl = doc.createElement('span')
  stLbl.textContent = statusDef.name
  const statusPill = createMetaPill(doc, {
    content: [createStatusIcon(doc, statusDef.icon, statusDef.color, 14), stLbl],
    onEdit: (anchor) => openEntityStatusDialog(ctx, task, anchor),
  })
  statusPill.setAttribute('data-latm-header-pill', 'status')
  // Last to give way on a short row: then icon only (after Priority).
  markHeaderTextFit(statusPill, stLbl, 'Status')
  metaBar.appendChild(statusPill)

  // Priority
  const prioLbl = doc.createElement('span')
  prioLbl.textContent = task.priority ?? 'Priority'
  if (task.priority) prioLbl.style.color = PRIORITY_COLORS[task.priority]
  const prioPill = createMetaPill(doc, {
    modifierClass: task.priority ? '' : 'latm-meta-pill-muted',
    content: [createPriorityIcon(doc, task.priority, 13), prioLbl],
    onEdit: (anchor) => openEntityPriorityDialog(ctx, task, anchor),
  })
  prioPill.setAttribute('data-latm-header-pill', 'priority')
  // Gives way after Project and Dates: then icon only.
  markHeaderTextFit(prioPill, prioLbl, 'Priority')
  metaBar.appendChild(prioPill)

  // Project: capped width; the title is cut with an ellipsis, then hidden, leaving the ticket ID
  // (`markHeaderProjectFit`, fitted by the row fit in `headerLabelsFit.ts`).
  const currentProj = task.project ? store.getProject(task.project) : null
  const projContent: Node[] = [createUiIcon(doc, 'project', 13)]
  if (currentProj) {
    const ticket = doc.createElement('span')
    ticket.className = 'latm-meta-pill-ticket'
    ticket.textContent = currentProj.ticketId
    const title = doc.createElement('span')
    title.className = 'latm-meta-pill-text'
    title.textContent = currentProj.title
    markHeaderProjectFit(title)
    projContent.push(ticket, title)
  } else {
    const none = doc.createElement('span')
    none.textContent = 'No Project'
    projContent.push(none)
  }
  const projPill = createMetaPill(doc, {
    modifierClass: `latm-meta-pill-project${currentProj ? '' : ' latm-meta-pill-muted'}`,
    content: projContent,
    onEdit: (anchor) => openTaskProjectDialog(ctx, task, anchor),
  })
  projPill.setAttribute('data-latm-header-pill', 'project')
  if (currentProj) projPill.title = `${currentProj.ticketId} ${currentProj.title}`
  metaBar.appendChild(projPill)

  // Dates (U-67): one `<first> → <second>` pill; a click on a side opens the dual picker there.
  const dueOverdue = isDateOverdue(
    task.due,
    isStatusClosed('task', statusDef, settings),
    undefined,
    store.dateFormat
  )
  const dateValues = { first: task.scheduled, second: task.due }
  const datesPill = createMetaPill(doc, {
    modifierClass: dueOverdue ? 'latm-meta-pill-overdue' : isDateRangeEmpty(dateValues) ? 'latm-meta-pill-muted' : '',
    content: createDateRangeContent(doc, { ...dateValues, dateFormat: store.dateFormat, fields: dateRangeFieldsFor('task') }),
    onEdit: (anchor, e) => openEntityDatesDialog(ctx, task, anchor, dateSideFromEvent(e)),
  })
  datesPill.classList.add('latm-date-range')
  datesPill.setAttribute('data-latm-header-pill', 'dates')
  applyDateRangeTitle(datesPill, dateRangeFieldsFor('task'), dateValues, store.dateFormat)
  bindDateRangeHalves(datesPill)
  markHeaderDatesFit(datesPill)
  metaBar.appendChild(datesPill)

  // Labels: one button (F1.6), `<tag> +` when empty, else `<tag>` followed by the colored chips,
  // fitted to the room left on the row with a `+N` for the rest (U-69); selected label rows in
  // its dialog have filter/open buttons.
  const { pill: labelsPill, destroy: destroyLabelsFit } = createHeaderLabelsPill(doc, {
    labels: task.labels,
    colorOf: (label) => getLabelColor(label, settings.labelColors),
    onEdit: (anchor) => openEntityLabelsDialog(ctx, task, anchor),
  })
  labelsPill.setAttribute('data-latm-header-pill', 'labels')
  activeControllers.push({ destroy: destroyLabelsFit })
  metaBar.appendChild(labelsPill)
  return metaBar
}
