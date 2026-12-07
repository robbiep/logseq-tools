import {
  formatShortDateDisplay,
  formatShortTimestampDisplay,
  isDateOverdue,
  journalPageNameForDate,
} from '../model/dates'
import { getDescendantTasks, getSubtaskProgress } from '../model/hierarchy'
import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
  toWikiLink,
} from '../model/naming'
import { sortTasks } from '../model/query'
import type { TaskRecord } from '../model/types'
import {
  getLabelColor,
  isStatusClosed,
  PRIORITY_COLORS,
  resolveStatusDefinition,
} from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import {
  clearGroupedListResources,
  flushPendingKeyboardGrabFocus,
  renderGroupedList,
} from './groupedList'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { createMetaPill } from './metaPill'
import { PageAutocompleteController } from './pageAutocomplete'
import {
  createProjectInline,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
  liveEntityLabels,
} from './pickers'
import { stopEvents, toAnchorRect } from './popoverPosition'
import { appendRichTitle } from './richTitle'
import { handleTaskListReorder } from './sortUi'
import { openStatusPopover } from './statusPopover'
import { TASKS_HUB_PAGE_NAME } from '../hubPage'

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
    projCrumb.className = 'latm-breadcrumb-btn forbid-edit'
    projCrumb.appendChild(createUiIcon(doc, 'project', 12))
    const pTxt = doc.createElement('span')
    pTxt.textContent = proj ? `${proj.ticketId} ${proj.title}` : task.project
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
    parentCrumb.className = 'latm-breadcrumb-btn forbid-edit'
    parentCrumb.appendChild(createUiIcon(doc, 'subtask', 12))
    const ptTxt = doc.createElement('span')
    ptTxt.textContent = parent ? `${parent.ticketId} ${parent.title}` : task.parentTask
    parentCrumb.appendChild(ptTxt)
    parentCrumb.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(parent ? parent.originalName : task.parentTask!, e.shiftKey)
    })
    identityRow.append(sep, parentCrumb)
  }

  const ticketChip = doc.createElement('button')
  ticketChip.type = 'button'
  ticketChip.className = 'latm-ticket-chip forbid-edit'
  ticketChip.title = 'Click to copy Markdown link'
  ticketChip.textContent = task.ticketId
  ticketChip.appendChild(createUiIcon(doc, 'copy', 11))
  ticketChip.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    void ctx.copyToClipboard(toWikiLink(task.originalName))
  })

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

  identityRow.append(ticketChip, spacer, deleteBtn)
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
    const commit = async (source: 'enter' | 'blur') => {
      if (finished) return
      if (hasUnclosedWikiLink(input.value)) {
        if (source === 'enter') {
          // Explicit commit: keep the edit open so the user can close the link.
          ctx.showToast(UNCLOSED_WIKILINK_WARNING_MESSAGE, 'warning')
          return
        }
        // Blur: never strip the `[[` and rename silently; discard the edit instead.
        finished = true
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
        return
      }
      if (sanitized === task.title) {
        renderTitleDisplay()
        return
      }
      try {
        const res = await mutations.renameEntity(task.originalName, input.value)
        if (res.renamed) {
          ctx.showToast(formatRenameNotification(task.ticketId, task.title, sanitized), 'success')
          ctx.openPage(res.newPageName, false)
        }
      } catch (err) {
        ctx.showToast((err as Error).message, 'error')
        renderTitleDisplay()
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
        finished = true
        titleAc?.destroy()
        renderTitleDisplay()
      }
    })
    input.addEventListener('blur', () => {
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

  // Status
  /** Opens the Hub's temporary view filtered to this property value (F1.6). */
  const hubTempNavigator = (property: 'status' | 'priority', value: string | null) =>
    value && ctx.openHubTempView
      ? () => ctx.openHubTempView!({ pane: 'tasks', property, value })
      : undefined

  const stLbl = doc.createElement('span')
  stLbl.textContent = statusDef.name
  const statusPill = createMetaPill(doc, {
    content: [createStatusIcon(doc, statusDef.icon, statusDef.color, 14), stLbl],
    editLabel: 'Change status',
    navigateTitle: `Show all tasks with status ${statusDef.name}`,
    onNavigate: hubTempNavigator('status', statusDef.name),
    onEdit: (anchor) => {
      openStatusPopover(doc, toAnchorRect(anchor), {
        entityType: 'task',
        statuses: settings.taskStatuses,
        statusGroups: settings.taskStatusGroups,
        currentStatus: task.status,
        onSelect: (nextStatus) => {
          reportFailure(ctx, mutations.updateTaskFields(task.originalName, { status: nextStatus }))
        },
      })
    },
  })
  metaBar.appendChild(statusPill)

  // Project
  const currentProj = task.project ? store.getProject(task.project) : null
  const projIcon = createUiIcon(doc, 'project', 13)
  const projLbl = doc.createElement('span')
  projLbl.textContent = currentProj ? `${currentProj.ticketId} ${currentProj.title}` : 'No Project'
  const projPill = createMetaPill(doc, {
    modifierClass: currentProj ? '' : 'latm-meta-pill-muted',
    content: [projIcon, projLbl],
    editLabel: 'Change project',
    navigateTitle: 'Open project (Shift+Click for right sidebar)',
    onNavigate: task.project
      ? (shiftKey) => ctx.openPage(currentProj ? currentProj.originalName : task.project!, shiftKey)
      : undefined,
    onEdit: (anchor) => {
      openProjectPicker(doc, toAnchorRect(anchor), {
        projects: store.getAllProjects(),
        currentProject: task.project,
        settings,
        onSelect: (projName) => {
          reportFailure(ctx, mutations.updateTaskFields(task.originalName, { project: projName }))
        },
        onCreateNewProject: (title) => {
          reportFailure(
            ctx,
            createProjectInline(ctx, title).then(async (created) => {
              if (created) {
                await mutations.updateTaskFields(task.originalName, { project: created.originalName })
              }
            })
          )
        },
      })
    },
  })
  metaBar.appendChild(projPill)

  // Priority
  const prioLbl = doc.createElement('span')
  prioLbl.textContent = task.priority ?? 'Priority'
  if (task.priority) prioLbl.style.color = PRIORITY_COLORS[task.priority]
  const prioPill = createMetaPill(doc, {
    modifierClass: task.priority ? '' : 'latm-meta-pill-muted',
    content: [createPriorityIcon(doc, task.priority, 13), prioLbl],
    editLabel: 'Change priority',
    navigateTitle: `Show all tasks with priority ${task.priority ?? ''}`,
    onNavigate: hubTempNavigator('priority', task.priority),
    onEdit: (anchor) => {
      openPriorityPicker(doc, toAnchorRect(anchor), task.priority, (prio) => {
        reportFailure(ctx, mutations.updateTaskFields(task.originalName, { priority: prio }))
      })
    },
  })
  metaBar.appendChild(prioPill)

  // Scheduled
  /** Navigates to the journal page of a stored date, in the graph's date format (F1.6). */
  const dateNavigator = (raw: string | null) => {
    const page = journalPageNameForDate(raw, store.dateFormat)
    return page ? (shiftKey: boolean) => ctx.openPage(page, shiftKey) : undefined
  }
  const schedLbl = doc.createElement('span')
  schedLbl.textContent = task.scheduled
    ? `Scheduled: ${formatShortDateDisplay(task.scheduled, undefined, store.dateFormat)}`
    : 'Scheduled'
  const schedPill = createMetaPill(doc, {
    modifierClass: task.scheduled ? '' : 'latm-meta-pill-muted',
    content: [createUiIcon(doc, 'calendar', 13), schedLbl],
    editLabel: 'Change scheduled date',
    navigateTitle: 'Open journal page (Shift+Click for right sidebar)',
    onNavigate: dateNavigator(task.scheduled),
    onEdit: (anchor) => {
      openDatePicker(doc, toAnchorRect(anchor), {
        currentRaw: task.scheduled,
        dateFormat: store.dateFormat,
        startOfWeek: store.startOfWeek,
        onSelect: (formatted) => {
          reportFailure(ctx, mutations.updateTaskFields(task.originalName, { scheduled: formatted }))
        },
        onClear: () => {
          reportFailure(ctx, mutations.updateTaskFields(task.originalName, { scheduled: null }))
        },
      })
    },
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
    editLabel: 'Change due date',
    navigateTitle: 'Open journal page (Shift+Click for right sidebar)',
    onNavigate: dateNavigator(task.due),
    onEdit: (anchor) => {
      openDatePicker(doc, toAnchorRect(anchor), {
        currentRaw: task.due,
        dateFormat: store.dateFormat,
        startOfWeek: store.startOfWeek,
        onSelect: (formatted) => {
          reportFailure(ctx, mutations.updateTaskFields(task.originalName, { due: formatted }))
        },
        onClear: () => {
          reportFailure(ctx, mutations.updateTaskFields(task.originalName, { due: null }))
        },
      })
    },
  })
  metaBar.appendChild(duePill)

  // Labels
  const labelsWrap = doc.createElement('div')
  labelsWrap.className = 'latm-labels-wrap'
  for (const label of task.labels) {
    const color = getLabelColor(label, settings.labelColors)
    const chip = doc.createElement('button')
    chip.type = 'button'
    chip.className = 'latm-label-chip forbid-edit'
    chip.style.backgroundColor = `${color}20`
    chip.style.color = color
    chip.textContent = label
    chip.title = `Open ${label} (Shift+Click for right sidebar)`
    chip.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(label, e.shiftKey)
    })
    labelsWrap.appendChild(chip)
  }

  const addLabelBtn = doc.createElement('button')
  addLabelBtn.type = 'button'
  addLabelBtn.className = 'latm-meta-pill latm-meta-pill-muted forbid-edit'
  addLabelBtn.appendChild(createUiIcon(doc, 'tag', 12))
  const lblTxt = doc.createElement('span')
  lblTxt.textContent = task.labels.length > 0 ? '+' : 'Labels'
  addLabelBtn.appendChild(lblTxt)
  addLabelBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openLabelsPicker(doc, toAnchorRect(addLabelBtn), {
      selectedLabels: task.labels,
      live: liveEntityLabels(store, 'task', task.originalName),
      availableLabels: Array.from(store.allLabels),
      labelColors: settings.labelColors,
      onChange: (next) =>
        reportFailure(ctx, mutations.updateTaskFields(task.originalName, { labels: next })),
    })
  })
  labelsWrap.appendChild(addLabelBtn)
  metaBar.appendChild(labelsWrap)

  card.appendChild(metaBar)

  if (task.createdAt || task.editedAt || task.statusChangedAt) {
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
