import {
  formatShortDateDisplay,
  formatShortTimestampDisplay,
  isDateOverdue,
} from '../model/dates'
import { getDescendantTasks, getSubtaskProgress } from '../model/hierarchy'
import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import { sortTasks } from '../model/query'
import type { TaskRecord } from '../model/types'
import {
  getLabelColor,
  isStatusClosed,
  PRIORITY_COLORS,
  resolveStatusDefinition,
} from '../model/workflows'
import type { UiContext } from './context'
import {
  openEntityDateDialog,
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
import { createClonesTimestampItem } from './clonesLink'
import { renderCustomPropertiesBar } from './customPropertyFields'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { createHeaderLabelChips, createMetaPill, truncateHeaderText } from './metaPill'
import { PageAutocompleteController } from './pageAutocomplete'
import { stopEvents } from './popoverPosition'
import { appendRichTitle } from './richTitle'
import { handleTaskListReorder } from './sortUi'
import { TASKS_HUB_PAGE_NAME } from '../hubPage'
import { beginTitleEdit } from './titleEditGuard'

export interface TaskViewState {
  subtasksCollapsed: boolean
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
}

const taskHeaderControllers = new WeakMap<HTMLElement, PageAutocompleteController[]>()

/**
 * Destroy the autocomplete controllers (and their document listeners) of a header rendered into
 * `container`. Runs on re-render; hosts must also call it before unmounting the container.
 */
export function clearTaskHeaderControllers(container: HTMLElement): void {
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
  const statusDef = resolveStatusDefinition('task', task.status, settings)

  clearTaskHeaderControllers(container)
  container
    .querySelectorAll('[data-latm-grouped-list="true"]')
    .forEach((el) => clearGroupedListResources(el as HTMLElement))
  const activeControllers: PageAutocompleteController[] = []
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

  // Current-entity crumb (U-9): plain, non-interactive ticket pill + title.
  const currentSep = doc.createElement('span')
  currentSep.className = 'latm-breadcrumb-sep'
  currentSep.textContent = '/'
  const currentCrumb = doc.createElement('span')
  currentCrumb.className = 'latm-breadcrumb-current'
  const ticketPill = doc.createElement('span')
  ticketPill.className = 'latm-ticket-pill'
  ticketPill.textContent = task.ticketId
  const currentTitle = doc.createElement('span')
  currentTitle.className = 'latm-breadcrumb-current-title'
  currentTitle.textContent = task.title || '(Untitled Task)'
  currentCrumb.append(ticketPill, currentTitle)

  const spacer = doc.createElement('div')
  spacer.className = 'latm-identity-spacer'

  const deleteBtn = doc.createElement('button')
  deleteBtn.type = 'button'
  deleteBtn.className = 'latm-icon-btn latm-icon-btn-danger forbid-edit'
  deleteBtn.title = 'Delete Task'
  deleteBtn.setAttribute('aria-label', 'Delete Task')
  deleteBtn.appendChild(createUiIcon(doc, 'trash', 15))
  deleteBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openConfirmDeleteTask(task)
  })

  identityRow.append(currentSep, currentCrumb, spacer, deleteBtn)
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
        ctx.showToast((err as Error).message, 'error')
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

  // 3. Interactive Metadata Bar
  const metaBar = doc.createElement('div')
  metaBar.className = 'latm-meta-bar'

  // Status (property dialogs are shared with the Tasks Hub rows: `entityPropertyDialogs.ts`)
  const stLbl = doc.createElement('span')
  stLbl.textContent = statusDef.name
  const statusPill = createMetaPill(doc, {
    content: [createStatusIcon(doc, statusDef.icon, statusDef.color, 14), stLbl],
    onEdit: (anchor) => openEntityStatusDialog(ctx, task, anchor),
  })
  metaBar.appendChild(statusPill)

  // Project
  const currentProj = task.project ? store.getProject(task.project) : null
  const projIcon = createUiIcon(doc, 'project', 13)
  const projLbl = doc.createElement('span')
  projLbl.textContent = currentProj ? `${currentProj.ticketId} ${truncateHeaderText(currentProj.title)}` : 'No Project'
  const projPill = createMetaPill(doc, {
    modifierClass: currentProj ? '' : 'latm-meta-pill-muted',
    content: [projIcon, projLbl],
    onEdit: (anchor) => openTaskProjectDialog(ctx, task, anchor),
  })
  if (currentProj) projPill.title = `${currentProj.ticketId} ${currentProj.title}`
  metaBar.appendChild(projPill)

  // Priority
  const prioLbl = doc.createElement('span')
  prioLbl.textContent = task.priority ?? 'Priority'
  if (task.priority) prioLbl.style.color = PRIORITY_COLORS[task.priority]
  const prioPill = createMetaPill(doc, {
    modifierClass: task.priority ? '' : 'latm-meta-pill-muted',
    content: [createPriorityIcon(doc, task.priority, 13), prioLbl],
    onEdit: (anchor) => openEntityPriorityDialog(ctx, task, anchor),
  })
  metaBar.appendChild(prioPill)

  // Scheduled
  const schedLbl = doc.createElement('span')
  schedLbl.textContent = task.scheduled
    ? `Scheduled: ${formatShortDateDisplay(task.scheduled, undefined, store.dateFormat)}`
    : 'Scheduled'
  const schedPill = createMetaPill(doc, {
    modifierClass: task.scheduled ? '' : 'latm-meta-pill-muted',
    content: [createUiIcon(doc, 'calendar', 13), schedLbl],
    onEdit: (anchor) => openEntityDateDialog(ctx, task, 'scheduled', anchor),
  })
  metaBar.appendChild(schedPill)

  // Due
  const dueOverdue = isDateOverdue(
    task.due,
    isStatusClosed('task', statusDef, settings),
    undefined,
    store.dateFormat
  )
  const dueLbl = doc.createElement('span')
  dueLbl.textContent = task.due
    ? `Due: ${formatShortDateDisplay(task.due, undefined, store.dateFormat)}`
    : 'Due Date'
  const duePill = createMetaPill(doc, {
    modifierClass: dueOverdue ? 'latm-meta-pill-overdue' : task.due ? '' : 'latm-meta-pill-muted',
    content: [createUiIcon(doc, 'calendar', 13), dueLbl],
    onEdit: (anchor) => openEntityDateDialog(ctx, task, 'due', anchor),
  })
  metaBar.appendChild(duePill)

  // Labels
  /** Labels dialog; selected label rows have filter/open buttons (F1.6). */
  const openEntityLabelsPicker = (anchor: HTMLElement) => openEntityLabelsDialog(ctx, task, anchor)

  // One labels button (F1.6): `<tag> +` when empty, else `<tag>` followed by the colored chips.
  const labelChips: Node[] = createHeaderLabelChips(doc, task.labels, (label) =>
    getLabelColor(label, settings.labelColors)
  )
  const emptyLabelsTxt = doc.createElement('span')
  emptyLabelsTxt.textContent = '+'
  const labelsPill = createMetaPill(doc, {
    modifierClass: task.labels.length > 0 ? 'latm-meta-pill-labels' : 'latm-meta-pill-muted',
    content: [
      createUiIcon(doc, 'tag', 12),
      ...(task.labels.length > 0 ? labelChips : [emptyLabelsTxt]),
    ],
    onEdit: openEntityLabelsPicker,
  })
  labelsPill.title = 'Labels'
  labelsPill.setAttribute('aria-label', task.labels.length > 0 ? `Labels: ${task.labels.join(', ')}` : 'Add labels')
  metaBar.appendChild(labelsPill)

  // Custom properties (F1.2): one editable pill per definition that applies to tasks. The
  // bar nests inside the meta bar (`display: contents`), so custom pills flow and wrap
  // inline with the standard ones instead of starting a new line (U-16).
  const customBar = renderCustomPropertiesBar(ctx, task)
  if (customBar) metaBar.appendChild(customBar)
  card.appendChild(metaBar)

  const clonesItem = createClonesTimestampItem(ctx, task)
  if (task.createdAt || task.editedAt || task.statusChangedAt || clonesItem) {
    const tsRow = doc.createElement('div')
    tsRow.className = 'latm-timestamps-row'
    if (task.createdAt) {
      const createdEl = doc.createElement('span')
      createdEl.className = 'latm-timestamp-item latm-tabular-nums'
      createdEl.setAttribute('data-latm-timestamp', 'created')
      createdEl.title = `Created: ${task.createdAt}`
      createdEl.textContent = `Created: ${formatShortTimestampDisplay(task.createdAt, undefined, store.dateFormat)}`
      tsRow.appendChild(createdEl)
    }
    if (task.editedAt) {
      const editedEl = doc.createElement('span')
      editedEl.className = 'latm-timestamp-item latm-tabular-nums'
      editedEl.setAttribute('data-latm-timestamp', 'edited')
      editedEl.title = `Edited: ${task.editedAt}`
      editedEl.textContent = `Edited: ${formatShortTimestampDisplay(task.editedAt, undefined, store.dateFormat)}`
      tsRow.appendChild(editedEl)
    }
    if (task.statusChangedAt) {
      const statusChangedEl = doc.createElement('span')
      statusChangedEl.className = 'latm-timestamp-item latm-tabular-nums'
      statusChangedEl.setAttribute('data-latm-timestamp', 'status-changed')
      statusChangedEl.title = `Status changed: ${task.statusChangedAt}`
      statusChangedEl.textContent = `Status changed: ${formatShortTimestampDisplay(task.statusChangedAt, undefined, store.dateFormat)}`
      tsRow.appendChild(statusChangedEl)
    }
    // U-19: the clone source, right after `Status changed:`.
    if (clonesItem) tsRow.appendChild(clonesItem)
    card.appendChild(tsRow)
  }

  // 4. Subtasks Section (shared Grouped List subsection for this task)
  const allTasks = store.getAllTasks()
  const prog = getSubtaskProgress(task.lowerName, allTasks, settings)

  const subCard = doc.createElement('div')
  subCard.className = 'latm-subtasks-card'

  const subHeader = doc.createElement('div')
  subHeader.className = 'latm-subtasks-header'
  subHeader.appendChild(
    createUiIcon(doc, uiState.subtasksCollapsed ? 'chevronRight' : 'chevronDown', 13)
  )
  const subTitle = doc.createElement('span')
  subTitle.textContent = 'Subtasks'
  subHeader.appendChild(subTitle)

  if (prog.allCount > 0) {
    const pill = doc.createElement('span')
    pill.className = 'latm-progress-pill'
    pill.textContent = `${prog.completed}/${prog.total} done`
    subHeader.appendChild(pill)
  }

  subHeader.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    uiState.subtasksCollapsed = !uiState.subtasksCollapsed
    renderTaskHeader(container, ctx, task, uiState)
  })
  subCard.appendChild(subHeader)

  if (!uiState.subtasksCollapsed) {
    if (!uiState.selectedTasks) uiState.selectedTasks = new Set<string>()
    if (!uiState.selectionAnchor) uiState.selectionAnchor = { current: null }

    const listShell = doc.createElement('div')
    listShell.className = 'latm-subtasks-list-shell'
    const listWrap = doc.createElement('div')
    listShell.appendChild(listWrap)

    const renderSubtasksList = () => {
      const latestTasks = store.getAllTasks()
      const latestSettings = store.settings
      const descendants = getDescendantTasks(task.lowerName, latestTasks)
      const sortedDescendants = sortTasks(descendants, latestSettings, {
        sortBy: 'custom',
        sortDir: 'asc',
        dateFormat: store.dateFormat,
      })
      const projects = store.getAllProjects()
      const collapsedGroups = new Set<string>()

      renderGroupedList(listWrap, ctx, {
        groupBy: 'none',
        tasks: sortedDescendants,
        projects,
        showCompleted: true,
        showSubtasks: true,
        hideGroupHeader: true,
        hideEmptyGroupMessage: true,
        hideProjectPillOnRows: true,
        lockedProjectName: task.project,
        rootParentTaskName: task.originalName,
        quickAddPlaceholder: 'Add subtask...',
        collapsedGroups,
        expandedSubtasks: uiState.expandedSubtasks,
        selectedTasks: uiState.selectedTasks,
        selectionAnchor: uiState.selectionAnchor,
        dismissSelectionOnOutsideClick: true,
        selectRowsOnClickWhenSelecting: true,
        onReorderTasks: (req) => {
          void handleTaskListReorder({
            ctx,
            groupBy: 'none',
            sortBy: 'custom',
            sortDir: 'asc',
            visibleTasks: sortedDescendants,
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

    renderSubtasksList()
    subCard.appendChild(listShell)
  }

  card.appendChild(subCard)
  container.appendChild(card)
  flushPendingKeyboardGrabFocus(container)
}
