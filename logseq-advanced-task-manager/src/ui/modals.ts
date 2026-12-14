import { formatJournalDateLink, formatShortDateDisplay, parsePlaintextDate } from '../model/dates'
import { parseBlockForPromotion } from '../model/legacy'
import { sanitizeTitleForPageName } from '../model/naming'
import type {
  EntityType,
  LegacyTodoItem,
  Priority,
  ProjectRecord,
  StatusDefinition,
  StatusGroupDefinition,
  TaskRecord,
} from '../model/types'
import {
  getDefaultStatusName,
  getLabelColor,
  orderStatusesByGroup,
  PRIORITY_COLORS,
  PRIORITY_ORDER,
  resolveStatusDefinition,
} from '../model/workflows'
import { promoteBlockToTask } from '../data/promote'
import type { LiveTicketConflict, TicketReconciler } from '../data/reconcile'
import { isGraphChangedError } from '../data/graphChanged'
import { reportFailure, showFailureToast } from '../reportFailure'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { PageAutocompleteController } from './pageAutocomplete'
import {
  createProjectInline,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
} from './pickers'
import { labelEditHandlers } from './optionEditActions'
import { labelColorSaver } from './labelColorPalette'
import { closeAllPopovers, closeTopPopovers, hasAnyActivePopover } from './popoverManager'
import { stopEvents, toAnchorRect } from './popoverPosition'
import { openStatusPopover } from './statusPopover'

const modalStack: Array<() => void> = []

export function closeActiveModal(): void {
  while (modalStack.length > 0) {
    modalStack[modalStack.length - 1]()
  }
}

function createModalShell(
  doc: Document,
  title: string,
  opts: { stack?: boolean } = {}
): {
  backdrop: HTMLDivElement
  modal: HTMLDivElement
  body: HTMLDivElement
  close: () => void
  onClose: (cb: () => void) => void
} {
  if (!opts.stack) {
    closeActiveModal()
  }

  const backdrop = doc.createElement('div')
  backdrop.className = 'latm-modal-backdrop forbid-edit'
  backdrop.setAttribute('data-latm-mount', 'modal')
  stopEvents(backdrop, ['mousedown', 'mouseup', 'click'])

  const modal = doc.createElement('div')
  modal.className = 'latm-modal forbid-edit'
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')
  stopEvents(modal, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input'])

  const header = doc.createElement('div')
  header.className = 'latm-modal-title'
  const hTxt = doc.createElement('span')
  hTxt.textContent = title
  const closeBtn = doc.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'latm-icon-btn forbid-edit'
  closeBtn.setAttribute('aria-label', 'Close dialog')
  closeBtn.appendChild(createUiIcon(doc, 'close', 15))

  header.append(hTxt, closeBtn)

  const body = doc.createElement('div')
  modal.append(header, body)
  backdrop.appendChild(modal)

  let closed = false
  let suppressNextBackdropClick = false
  const closeCallbacks: Array<() => void> = []
  const isTopModal = () => modalStack[modalStack.length - 1] === close
  const onDocMouseDownCapture = (e: MouseEvent) => {
    if (!isTopModal()) return
    if (e.target === backdrop && hasAnyActivePopover()) {
      suppressNextBackdropClick = true
    } else {
      suppressNextBackdropClick = false
    }
  }
  const onEsc = (e: KeyboardEvent) => {
    if (!isTopModal()) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      // Any open popover (picker, date/status/icon picker, `[[Page]]` autocomplete, ...)
      // takes the Escape first, a child popover (the option edit menu) before its parent; the
      // modal closes on the next one. Immediate: the popovers' own Esc listeners (same
      // document, added later) must not close a parent too.
      if (hasAnyActivePopover()) {
        e.stopImmediatePropagation()
        closeTopPopovers()
        return
      }
      close()
    }
  }
  const close = () => {
    if (closed) return
    closed = true
    closeAllPopovers()
    for (const cb of closeCallbacks) {
      try {
        cb()
      } catch {
        // Ignore cleanup errors
      }
    }
    doc.removeEventListener('mousedown', onDocMouseDownCapture, true)
    doc.removeEventListener('keydown', onEsc, true)
    backdrop.remove()
    const idx = modalStack.indexOf(close)
    if (idx !== -1) modalStack.splice(idx, 1)
  }

  closeBtn.addEventListener('click', close)
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      if (suppressNextBackdropClick) {
        suppressNextBackdropClick = false
        return
      }
      close()
    }
  })
  doc.addEventListener('mousedown', onDocMouseDownCapture, true)
  doc.addEventListener('keydown', onEsc, true)

  doc.body.appendChild(backdrop)
  modalStack.push(close)
  return {
    backdrop,
    modal,
    body,
    close,
    onClose: (cb: () => void) => {
      closeCallbacks.push(cb)
    },
  }
}

function makeField(doc: Document, labelText: string, control: HTMLElement): HTMLDivElement {
  const wrap = doc.createElement('div')
  wrap.className = 'latm-form-field'
  const lbl = doc.createElement('label')
  lbl.className = 'latm-form-label'
  lbl.textContent = labelText
  wrap.append(lbl, control)
  return wrap
}

function makeStatusSelect(
  doc: Document,
  _entityType: EntityType,
  statuses: StatusDefinition[],
  initialValue: string,
  _statusGroups?: StatusGroupDefinition[]
): HTMLSelectElement {
  const sel = doc.createElement('select')
  sel.className = 'latm-input forbid-edit'
  for (const s of orderStatusesByGroup(statuses)) {
    const opt = doc.createElement('option')
    opt.value = s.name
    opt.textContent = s.name
    if (s.name.toLowerCase() === initialValue.toLowerCase()) opt.selected = true
    sel.appendChild(opt)
  }
  return sel
}

function makePrioritySelect(doc: Document, initial: Priority | null): HTMLSelectElement {
  const sel = doc.createElement('select')
  sel.className = 'latm-input forbid-edit'
  const noneOpt = doc.createElement('option')
  noneOpt.value = ''
  noneOpt.textContent = 'None'
  sel.appendChild(noneOpt)
  for (const p of PRIORITY_ORDER) {
    const opt = doc.createElement('option')
    opt.value = p
    opt.textContent = p
    if (p === initial) opt.selected = true
    sel.appendChild(opt)
  }
  return sel
}

function makeProjectSelect(
  doc: Document,
  projects: ProjectRecord[],
  initialProject: string | null
): HTMLSelectElement {
  const sel = doc.createElement('select')
  sel.className = 'latm-input forbid-edit'
  const noneOpt = doc.createElement('option')
  noneOpt.value = ''
  noneOpt.textContent = 'No Project'
  sel.appendChild(noneOpt)
  for (const proj of projects) {
    const opt = doc.createElement('option')
    opt.value = proj.originalName
    opt.textContent = `[${proj.ticketId}] ${proj.title}`
    if (initialProject && proj.lowerName === initialProject.toLowerCase()) {
      opt.selected = true
    }
    sel.appendChild(opt)
  }
  return sel
}

export function openCreateTaskModal(
  ctx: UiContext,
  defaults: {
    project?: string | null
    status?: string
    priority?: Priority | null
    parentTask?: string | null
    onCreated?: (task: TaskRecord) => void
  } = {}
): void {
  const { doc, store, mutations } = ctx
  const { body, close, onClose } = createModalShell(doc, 'New Task')

  const titleInput = doc.createElement('input')
  titleInput.type = 'text'
  titleInput.className = 'latm-input forbid-edit'
  titleInput.placeholder = 'Task title... (type [[ to link a page)'

  const titleAc = ctx.searchPages
    ? new PageAutocompleteController({
        doc,
        input: titleInput,
        searchPages: ctx.searchPages,
      })
    : null
  if (titleAc) onClose(() => titleAc.destroy())

  const errorEl = doc.createElement('div')
  errorEl.className = 'latm-form-error'

  let selectedStatus = defaults.status ?? getDefaultStatusName('task', store.settings)
  let selectedPriority: Priority | null = defaults.priority ?? null
  let selectedProject: string | null = defaults.project ?? null
  let selectedScheduled: string | null = null
  let selectedDue: string | null = null
  let selectedLabels: string[] = []

  const resolveProject = (projName: string | null): ProjectRecord | null =>
    projName ? store.getProject(projName) : null

  const appendChevron = (btn: HTMLButtonElement) => {
    const chev = doc.createElement('span')
    chev.className = 'latm-picker-trigger-chevron'
    chev.appendChild(createUiIcon(doc, 'chevronDown', 13))
    btn.appendChild(chev)
  }

  // Status picker trigger
  const statusBtn = doc.createElement('button')
  statusBtn.type = 'button'
  statusBtn.className = 'latm-picker-trigger forbid-edit'
  statusBtn.dataset.latmField = 'status'
  const renderStatusBtn = () => {
    statusBtn.textContent = ''
    const statusDef = resolveStatusDefinition('task', selectedStatus, store.settings)
    statusBtn.appendChild(createStatusIcon(doc, statusDef.icon, statusDef.color, 14))
    const lbl = doc.createElement('span')
    lbl.className = 'latm-picker-trigger-label'
    lbl.textContent = statusDef.name
    statusBtn.appendChild(lbl)
    appendChevron(statusBtn)
  }
  statusBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    closeAllPopovers()
    openStatusPopover(doc, toAnchorRect(statusBtn), {
      entityType: 'task',
      statuses: store.settings.taskStatuses,
      statusGroups: store.settings.taskStatusGroups,
      currentStatus: selectedStatus,
      onSelect: (nextStatus) => {
        selectedStatus = nextStatus
        renderStatusBtn()
      },
    })
  })
  renderStatusBtn()

  // Priority picker trigger
  const priorityBtn = doc.createElement('button')
  priorityBtn.type = 'button'
  priorityBtn.className = 'latm-picker-trigger forbid-edit'
  priorityBtn.dataset.latmField = 'priority'
  const renderPriorityBtn = () => {
    priorityBtn.textContent = ''
    priorityBtn.classList.toggle('latm-picker-trigger-muted', !selectedPriority)
    priorityBtn.appendChild(createPriorityIcon(doc, selectedPriority, 13))
    const lbl = doc.createElement('span')
    lbl.className = 'latm-picker-trigger-label'
    lbl.textContent = selectedPriority ?? 'No Priority'
    if (selectedPriority) {
      lbl.style.color = PRIORITY_COLORS[selectedPriority]
    }
    priorityBtn.appendChild(lbl)
    appendChevron(priorityBtn)
  }
  priorityBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    closeAllPopovers()
    openPriorityPicker(doc, toAnchorRect(priorityBtn), selectedPriority, (nextPrio) => {
      selectedPriority = nextPrio
      renderPriorityBtn()
    })
  })
  renderPriorityBtn()

  // Project picker trigger
  const projectBtn = doc.createElement('button')
  projectBtn.type = 'button'
  projectBtn.className = 'latm-picker-trigger forbid-edit'
  projectBtn.dataset.latmField = 'project'
  const renderProjectBtn = () => {
    projectBtn.textContent = ''
    const proj = resolveProject(selectedProject)
    projectBtn.classList.toggle('latm-picker-trigger-muted', !selectedProject)
    projectBtn.appendChild(createUiIcon(doc, 'project', 13))
    const lbl = doc.createElement('span')
    lbl.className = 'latm-picker-trigger-label'
    lbl.textContent = proj
      ? `[${proj.ticketId}] ${proj.title}`
      : (selectedProject ?? 'No Project')
    projectBtn.appendChild(lbl)
    appendChevron(projectBtn)
  }
  projectBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    closeAllPopovers()
    openProjectPicker(doc, toAnchorRect(projectBtn), {
      projects: store.getAllProjects(),
      currentProject: selectedProject,
      settings: store.settings,
      onSelect: (nextProj) => {
        selectedProject = nextProj
        renderProjectBtn()
      },
      onCreateNewProject: (title) => {
        reportFailure(
          ctx,
          createProjectInline(ctx, title).then((created) => {
            if (created) {
              selectedProject = created.originalName
              renderProjectBtn()
            }
          })
        )
      },
    })
  })
  renderProjectBtn()

  // Scheduled Date picker trigger
  const scheduledBtn = doc.createElement('button')
  scheduledBtn.type = 'button'
  scheduledBtn.className = 'latm-picker-trigger forbid-edit'
  scheduledBtn.dataset.latmField = 'scheduled'
  const renderScheduledBtn = () => {
    scheduledBtn.textContent = ''
    scheduledBtn.classList.toggle('latm-picker-trigger-muted', !selectedScheduled)
    scheduledBtn.appendChild(createUiIcon(doc, 'calendar', 13))
    const lbl = doc.createElement('span')
    lbl.className = 'latm-picker-trigger-label'
    lbl.textContent = selectedScheduled ? formatShortDateDisplay(selectedScheduled, undefined, store.dateFormat) : 'No date'
    scheduledBtn.appendChild(lbl)
    appendChevron(scheduledBtn)
  }
  scheduledBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    closeAllPopovers()
    openDatePicker(doc, toAnchorRect(scheduledBtn), {
      currentRaw: selectedScheduled,
      dateFormat: store.dateFormat,
      startOfWeek: store.startOfWeek,
      onSelect: (formatted) => {
        selectedScheduled = formatted
        renderScheduledBtn()
      },
      onClear: () => {
        selectedScheduled = null
        renderScheduledBtn()
      },
    })
  })
  renderScheduledBtn()

  // Due Date picker trigger
  const dueBtn = doc.createElement('button')
  dueBtn.type = 'button'
  dueBtn.className = 'latm-picker-trigger forbid-edit'
  dueBtn.dataset.latmField = 'due'
  const renderDueBtn = () => {
    dueBtn.textContent = ''
    dueBtn.classList.toggle('latm-picker-trigger-muted', !selectedDue)
    dueBtn.appendChild(createUiIcon(doc, 'calendar', 13))
    const lbl = doc.createElement('span')
    lbl.className = 'latm-picker-trigger-label'
    lbl.textContent = selectedDue ? formatShortDateDisplay(selectedDue, undefined, store.dateFormat) : 'No date'
    dueBtn.appendChild(lbl)
    appendChevron(dueBtn)
  }
  dueBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    closeAllPopovers()
    openDatePicker(doc, toAnchorRect(dueBtn), {
      currentRaw: selectedDue,
      dateFormat: store.dateFormat,
      startOfWeek: store.startOfWeek,
      onSelect: (formatted) => {
        selectedDue = formatted
        renderDueBtn()
      },
      onClear: () => {
        selectedDue = null
        renderDueBtn()
      },
    })
  })
  renderDueBtn()

  // Labels picker trigger & chips
  const labelsField = doc.createElement('div')
  labelsField.className = 'latm-modal-labels-field forbid-edit'
  labelsField.dataset.latmField = 'labels'
  const openLabelsFrom = (anchorEl: HTMLElement) => {
    closeAllPopovers()
    openLabelsPicker(doc, toAnchorRect(anchorEl), {
      selectedLabels: [...selectedLabels],
      availableLabels: Array.from(store.allLabels ?? []),
      labelColors: store.settings.labelColors,
      onLabelColorChange: labelColorSaver(ctx),
      edit: labelEditHandlers(ctx, {
        onSelectionEdited: (next) => {
          selectedLabels = next
          renderLabelsField()
        },
      }),
      onChange: (next) => {
        selectedLabels = next
        renderLabelsField()
      },
    })
  }
  const renderLabelsField = () => {
    labelsField.textContent = ''
    for (const label of selectedLabels) {
      const color = getLabelColor(label, store.settings.labelColors)
      const chip = doc.createElement('button')
      chip.type = 'button'
      chip.className = 'latm-label-chip forbid-edit'
      chip.style.backgroundColor = `${color}20`
      chip.style.color = color
      chip.textContent = label
      chip.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        openLabelsFrom(chip)
      })
      labelsField.appendChild(chip)
    }

    const addLabelBtn = doc.createElement('button')
    addLabelBtn.type = 'button'
    addLabelBtn.className = 'latm-meta-pill latm-meta-pill-muted forbid-edit'
    addLabelBtn.appendChild(createUiIcon(doc, 'tag', 12))
    const lblTxt = doc.createElement('span')
    lblTxt.textContent = selectedLabels.length > 0 ? '+' : 'Add labels...'
    addLabelBtn.appendChild(lblTxt)
    addLabelBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openLabelsFrom(addLabelBtn)
    })
    labelsField.appendChild(addLabelBtn)
  }
  labelsField.addEventListener('click', (e) => {
    if (e.target === labelsField) {
      e.preventDefault()
      e.stopPropagation()
      openLabelsFrom(labelsField)
    }
  })
  renderLabelsField()

  const grid1 = doc.createElement('div')
  grid1.className = 'latm-form-grid-2'
  grid1.append(makeField(doc, 'Status', statusBtn), makeField(doc, 'Priority', priorityBtn))

  const grid2 = doc.createElement('div')
  grid2.className = 'latm-form-grid-2'
  grid2.append(
    makeField(doc, 'Scheduled Date', scheduledBtn),
    makeField(doc, 'Due Date', dueBtn)
  )

  body.append(
    makeField(doc, 'Title', titleInput),
    errorEl,
    grid1,
    makeField(doc, 'Project', projectBtn),
    grid2,
    makeField(doc, 'Labels', labelsField)
  )

  const footer = doc.createElement('div')
  footer.className = 'latm-modal-footer'
  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.textContent = 'Cancel'
  cancelBtn.addEventListener('click', close)

  const submitBtn = doc.createElement('button')
  submitBtn.type = 'button'
  submitBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  submitBtn.textContent = 'Create Task'

  const submit = async () => {
    const { sanitized } = sanitizeTitleForPageName(titleInput.value)
    if (!sanitized) {
      errorEl.textContent = 'Please enter a valid task title.'
      titleInput.focus()
      return
    }
    submitBtn.disabled = true
    errorEl.textContent = ''
    try {
      const res = await mutations.createTask({
        title: titleInput.value,
        status: selectedStatus,
        priority: selectedPriority,
        project: selectedProject,
        parentTask: defaults.parentTask ?? null,
        scheduled: selectedScheduled,
        due: selectedDue,
        labels: [...selectedLabels],
      })
      close()
      if (res.titleChanged) {
        ctx.showToast(`Created ${res.task.ticketId} (title adjusted to "${res.task.title}")`, 'info')
      } else {
        ctx.showToast(`Created ${res.task.ticketId}: ${res.task.title}`, 'success')
      }
      defaults.onCreated?.(res.task)
    } catch (err) {
      errorEl.textContent = (err as Error).message
      submitBtn.disabled = false
    }
  }

  submitBtn.addEventListener('click', () => void submit())
  titleInput.addEventListener('keydown', (e) => {
    if (titleAc?.handleKeyDown(e)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      void submit()
    }
  })

  footer.append(cancelBtn, submitBtn)
  body.appendChild(footer)
  setTimeout(() => titleInput.focus(), 0)
}

export function openCreateProjectModal(
  ctx: UiContext,
  optsOrCallback?:
    | ((project: ProjectRecord) => void)
    | { status?: string; stack?: boolean; onCreated?: (project: ProjectRecord) => void }
): void {
  const defaults =
    typeof optsOrCallback === 'function'
      ? { onCreated: optsOrCallback }
      : (optsOrCallback ?? {})
  const { doc, store, mutations } = ctx
  const { body, close, onClose } = createModalShell(doc, 'New Project', {
    stack: defaults.stack,
  })

  const titleInput = doc.createElement('input')
  titleInput.type = 'text'
  titleInput.className = 'latm-input forbid-edit'
  titleInput.placeholder = 'Project title... (type [[ to link a page)'

  const titleAc = ctx.searchPages
    ? new PageAutocompleteController({
        doc,
        input: titleInput,
        searchPages: ctx.searchPages,
      })
    : null
  if (titleAc) onClose(() => titleAc.destroy())

  const errorEl = doc.createElement('div')
  errorEl.className = 'latm-form-error'

  const statusSel = makeStatusSelect(
    doc,
    'project',
    store.settings.projectStatuses,
    defaults.status ?? getDefaultStatusName('project', store.settings),
    store.settings.projectStatusGroups
  )
  const prioSel = makePrioritySelect(doc, null)

  const startInput = doc.createElement('input')
  startInput.type = 'text'
  startInput.className = 'latm-input forbid-edit'
  startInput.placeholder = 'today, Nov 26...'

  const targetInput = doc.createElement('input')
  targetInput.type = 'text'
  targetInput.className = 'latm-input forbid-edit'
  targetInput.placeholder = 'Dec 15, +2w...'

  const labelsInput = doc.createElement('input')
  labelsInput.type = 'text'
  labelsInput.className = 'latm-input forbid-edit'
  labelsInput.placeholder = 'Comma-separated (e.g. engineering, q4)'

  const grid1 = doc.createElement('div')
  grid1.className = 'latm-form-grid-2'
  grid1.append(makeField(doc, 'Status', statusSel), makeField(doc, 'Priority', prioSel))

  const grid2 = doc.createElement('div')
  grid2.className = 'latm-form-grid-2'
  grid2.append(
    makeField(doc, 'Start Date', startInput),
    makeField(doc, 'Target Date', targetInput)
  )

  body.append(
    makeField(doc, 'Title', titleInput),
    errorEl,
    grid1,
    grid2,
    makeField(doc, 'Labels', labelsInput)
  )

  const footer = doc.createElement('div')
  footer.className = 'latm-modal-footer'
  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.textContent = 'Cancel'
  cancelBtn.addEventListener('click', close)

  const submitBtn = doc.createElement('button')
  submitBtn.type = 'button'
  submitBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  submitBtn.textContent = 'Create Project'

  const submit = async () => {
    const { sanitized } = sanitizeTitleForPageName(titleInput.value)
    if (!sanitized) {
      errorEl.textContent = 'Please enter a valid project title.'
      titleInput.focus()
      return
    }
    submitBtn.disabled = true
    errorEl.textContent = ''
    try {
      const labels = labelsInput.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const res = await mutations.createProject({
        title: titleInput.value,
        status: statusSel.value,
        priority: (prioSel.value || null) as Priority | null,
        startDate: startInput.value.trim() || null,
        targetDate: targetInput.value.trim() || null,
        labels,
      })
      close()
      if (res.titleChanged) {
        ctx.showToast(
          `Created ${res.project.ticketId} (title adjusted to "${res.project.title}")`,
          'info'
        )
      } else {
        ctx.showToast(`Created ${res.project.ticketId}: ${res.project.title}`, 'success')
      }
      defaults.onCreated?.(res.project)
    } catch (err) {
      errorEl.textContent = (err as Error).message
      submitBtn.disabled = false
    }
  }

  submitBtn.addEventListener('click', () => void submit())
  titleInput.addEventListener('keydown', (e) => {
    if (titleAc?.handleKeyDown(e)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      void submit()
    }
  })

  footer.append(cancelBtn, submitBtn)
  body.appendChild(footer)
  setTimeout(() => titleInput.focus(), 0)
}

export function openPromoteTaskModal(
  ctx: UiContext,
  opts: {
    blockUuid: string
    rawContent: string
    onPromoted?: (task: TaskRecord) => void
  }
): void {
  const { doc, store, mutations } = ctx
  const parsed = parseBlockForPromotion(opts.rawContent, store.settings, store.dateFormat)
  const { body, close, onClose } = createModalShell(doc, 'Promote to Task')

  const titleInput = doc.createElement('input')
  titleInput.type = 'text'
  titleInput.className = 'latm-input forbid-edit'
  titleInput.value = parsed.title
  titleInput.placeholder = 'Task title... (type [[ to link a page)'

  const titleAc = ctx.searchPages
    ? new PageAutocompleteController({
        doc,
        input: titleInput,
        searchPages: ctx.searchPages,
      })
    : null
  if (titleAc) onClose(() => titleAc.destroy())

  const errorEl = doc.createElement('div')
  errorEl.className = 'latm-form-error'

  const statusSel = makeStatusSelect(
    doc,
    'task',
    store.settings.taskStatuses,
    parsed.status,
    store.settings.taskStatusGroups
  )
  const prioSel = makePrioritySelect(doc, parsed.priority)
  const projSel = makeProjectSelect(doc, store.getAllProjects(), null)

  const scheduledInput = doc.createElement('input')
  scheduledInput.type = 'text'
  scheduledInput.className = 'latm-input forbid-edit'
  scheduledInput.value = parsed.scheduled ? parsed.scheduled.replace(/^\[\[(.+)\]\]$/, '$1') : ''
  scheduledInput.placeholder = 'Optional date...'

  const dueInput = doc.createElement('input')
  dueInput.type = 'text'
  dueInput.className = 'latm-input forbid-edit'
  dueInput.value = parsed.due ? parsed.due.replace(/^\[\[(.+)\]\]$/, '$1') : ''
  dueInput.placeholder = 'Optional date...'

  const labelsInput = doc.createElement('input')
  labelsInput.type = 'text'
  labelsInput.className = 'latm-input forbid-edit'
  labelsInput.placeholder = 'Comma-separated labels...'

  const moveChildrenLabel = doc.createElement('label')
  moveChildrenLabel.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer;margin-top:6px;'
  const moveChildrenCheck = doc.createElement('input')
  moveChildrenCheck.type = 'checkbox'
  moveChildrenCheck.checked = true
  const moveTxt = doc.createElement('span')
  moveTxt.textContent = 'Move nested child blocks into the Task page'
  moveChildrenLabel.append(moveChildrenCheck, moveTxt)

  const grid1 = doc.createElement('div')
  grid1.className = 'latm-form-grid-2'
  grid1.append(makeField(doc, 'Status', statusSel), makeField(doc, 'Priority', prioSel))

  const grid2 = doc.createElement('div')
  grid2.className = 'latm-form-grid-2'
  grid2.append(
    makeField(doc, 'Scheduled Date', scheduledInput),
    makeField(doc, 'Due Date', dueInput)
  )

  body.append(
    makeField(doc, 'Task Title', titleInput),
    errorEl,
    grid1,
    makeField(doc, 'Project', projSel),
    grid2,
    makeField(doc, 'Labels', labelsInput),
    moveChildrenLabel
  )

  const footer = doc.createElement('div')
  footer.className = 'latm-modal-footer'
  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.textContent = 'Cancel'
  cancelBtn.addEventListener('click', close)

  const submitBtn = doc.createElement('button')
  submitBtn.type = 'button'
  submitBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  submitBtn.textContent = 'Promote to Task'

  const formatOptDate = (val: string): string | null => {
    const trimmed = val.trim()
    if (!trimmed) return null
    const d = parsePlaintextDate(trimmed, new Date(), store.dateFormat)
    return d ? formatJournalDateLink(d, store.dateFormat) : trimmed
  }

  const submit = async () => {
    const { sanitized } = sanitizeTitleForPageName(titleInput.value)
    if (!sanitized) {
      errorEl.textContent = 'Please enter a valid task title.'
      titleInput.focus()
      return
    }
    submitBtn.disabled = true
    errorEl.textContent = ''
    try {
      const labels = labelsInput.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

      const res = await promoteBlockToTask(
        opts.blockUuid,
        {
          title: titleInput.value,
          status: statusSel.value,
          project: projSel.value || null,
          priority: (prioSel.value || null) as Priority | null,
          scheduled: formatOptDate(scheduledInput.value),
          due: formatOptDate(dueInput.value),
          labels,
          moveChildren: moveChildrenCheck.checked,
          remainingBodyLines: parsed.remainingBodyLines,
        },
        mutations,
        store
      )
      close()
      ctx.showToast(`Promoted to ${res.task.ticketId}: ${res.task.title}`, 'success')
      opts.onPromoted?.(res.task)
    } catch (err) {
      errorEl.textContent = (err as Error).message
      submitBtn.disabled = false
    }
  }

  submitBtn.addEventListener('click', () => void submit())
  titleInput.addEventListener('keydown', (e) => {
    if (titleAc?.handleKeyDown(e)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      void submit()
    }
  })

  footer.append(cancelBtn, submitBtn)
  body.appendChild(footer)
  setTimeout(() => titleInput.focus(), 0)
}

export function openPromoteModalForLegacyItem(
  ctx: UiContext,
  item: LegacyTodoItem,
  onPromoted?: (task: TaskRecord) => void
): void {
  openPromoteTaskModal(ctx, {
    blockUuid: item.uuid,
    rawContent: item.content,
    onPromoted,
  })
}

export function openConfirmDeleteModal(
  ctx: UiContext,
  opts: {
    title: string
    message: string
    confirmLabel: string
    onConfirm: () => Promise<void>
  }
): void {
  const { doc } = ctx
  const { body, close } = createModalShell(doc, opts.title)

  const msg = doc.createElement('p')
  msg.style.cssText = 'margin:0 0 12px 0;font-size:13.5px;line-height:1.5;'
  msg.textContent = opts.message
  body.appendChild(msg)

  const footer = doc.createElement('div')
  footer.className = 'latm-modal-footer'

  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.textContent = 'Cancel'
  cancelBtn.addEventListener('click', close)

  const delBtn = doc.createElement('button')
  delBtn.type = 'button'
  delBtn.className = 'latm-btn latm-btn-danger forbid-edit'
  delBtn.textContent = opts.confirmLabel
  const confirmDelete = async () => {
    delBtn.disabled = true
    try {
      await opts.onConfirm()
      close()
    } catch (err) {
      if (isGraphChangedError(err)) {
        // The selection belonged to the previous graph; nothing left to retry here.
        showFailureToast(ctx, err)
        close()
        return
      }
      ctx.showToast((err as Error).message, 'error')
      delBtn.disabled = false
    }
  }
  delBtn.addEventListener('click', () => void confirmDelete())

  footer.append(cancelBtn, delBtn)
  body.appendChild(footer)
}

export function openTicketConflictModal(
  ctx: UiContext,
  reconciler: TicketReconciler,
  conflict: LiveTicketConflict
): void {
  const { doc } = ctx
  const { canonical, duplicate, reason } = conflict
  const entityLabel = canonical.entityType === 'task' ? 'Task' : 'Project'
  const { body, close } = createModalShell(doc, `Duplicate ${entityLabel} ID (${conflict.ticketId})`)

  const intro = doc.createElement('p')
  intro.className = 'latm-conflict-desc'
  if (reason === 'same-block-both') {
    intro.textContent = `This block references both "${canonical.originalName}" and "${duplicate.originalName}" with the same ID (${conflict.ticketId}). How would you like to resolve it?`
  } else if (reason === 'empty-title') {
    intro.textContent = `"${duplicate.originalName}" uses ${conflict.ticketId} without a title, while "${canonical.originalName}" already exists.`
  } else {
    intro.textContent = `Two pages share ${conflict.ticketId}: "${canonical.originalName}" and "${duplicate.originalName}". Choose how to resolve without losing notes:`
  }
  body.appendChild(intro)

  const actionsWrap = doc.createElement('div')
  actionsWrap.className = 'latm-conflict-actions'

  const runAction = async (btn: HTMLButtonElement, fn: () => Promise<void>) => {
    actionsWrap.querySelectorAll('button').forEach((b) => {
      ;(b as HTMLButtonElement).disabled = true
    })
    try {
      await fn()
      close()
    } catch (err) {
      ctx.showToast(err instanceof Error ? err.message : 'Failed to resolve conflict.', 'error')
      actionsWrap.querySelectorAll('button').forEach((b) => {
        ;(b as HTMLButtonElement).disabled = false
      })
    }
    void btn
  }

  const { sanitized: cleanDupTitle } = sanitizeTitleForPageName(duplicate.title)
  if (cleanDupTitle) {
    const renameBtn = doc.createElement('button')
    renameBtn.type = 'button'
    renameBtn.className = 'latm-btn latm-btn-primary forbid-edit'
    renameBtn.textContent = `Rename ${conflict.ticketId} to "${cleanDupTitle}" (merge notes)`
    renameBtn.addEventListener('click', () => {
      void runAction(renameBtn, () =>
        reconciler.resolveByRenamingCanonical(
          canonical,
          duplicate.originalName,
          duplicate.title,
          conflict.triggeringBlockUuid
        )
      )
    })
    actionsWrap.appendChild(renameBtn)

    const reassignBtn = doc.createElement('button')
    reassignBtn.type = 'button'
    reassignBtn.className = 'latm-btn forbid-edit'
    reassignBtn.textContent = `Create "${cleanDupTitle}" with a new ID`
    reassignBtn.addEventListener('click', () => {
      void runAction(reassignBtn, async () => {
        await reconciler.resolveByReassigningNewId(
          duplicate.originalName,
          canonical.entityType,
          duplicate.title
        )
      })
    })
    actionsWrap.appendChild(reassignBtn)
  }

  const keepBtn = doc.createElement('button')
  keepBtn.type = 'button'
  keepBtn.className = 'latm-btn forbid-edit'
  keepBtn.textContent = `Keep "${canonical.title}" & fix links`
  keepBtn.addEventListener('click', () => {
    void runAction(keepBtn, () =>
      reconciler.resolveByKeepingCanonical(
        canonical,
        duplicate.originalName,
        conflict.triggeringBlockUuid
      )
    )
  })
  actionsWrap.appendChild(keepBtn)

  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.textContent = 'Decide Later'
  cancelBtn.addEventListener('click', close)
  actionsWrap.appendChild(cancelBtn)

  body.appendChild(actionsWrap)
}

export function openRemoveSortConfirmModal(
  ctx: UiContext,
  opts: {
    sortLabel: string
    onRemove: () => void
    onCancel?: () => void
  }
): void {
  const { doc } = ctx
  closeActiveModal()

  const backdrop = doc.createElement('div')
  backdrop.className = 'latm-modal-backdrop forbid-edit'
  backdrop.setAttribute('data-latm-mount', 'modal')
  stopEvents(backdrop, ['mousedown', 'mouseup', 'click'])

  const modal = doc.createElement('div')
  modal.className = 'latm-modal latm-modal-remove-sort forbid-edit'
  modal.setAttribute('role', 'dialog')
  modal.setAttribute('aria-modal', 'true')
  modal.setAttribute('data-latm-modal', 'remove-sort')
  stopEvents(modal, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input'])

  const title = doc.createElement('h3')
  title.className = 'latm-remove-sort-title'
  title.textContent = 'Would you like to remove sorting?'

  const hint = doc.createElement('p')
  hint.className = 'latm-remove-sort-hint'
  hint.textContent = `Currently sorted by ${opts.sortLabel}. Removing sorting will revert to manual order.`

  const btnStack = doc.createElement('div')
  btnStack.className = 'latm-remove-sort-actions'

  const removeBtn = doc.createElement('button')
  removeBtn.type = 'button'
  removeBtn.className = 'latm-btn-remove-sort-danger forbid-edit'
  removeBtn.setAttribute('data-latm-remove-sort-confirm', 'true')
  removeBtn.textContent = 'Remove'

  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn-remove-sort-cancel forbid-edit'
  cancelBtn.setAttribute('data-latm-remove-sort-cancel', 'true')
  cancelBtn.textContent = "Don't remove"

  btnStack.append(removeBtn, cancelBtn)
  modal.append(title, hint, btnStack)
  backdrop.appendChild(modal)

  let closed = false
  const finish = (confirmed: boolean) => {
    if (closed) return
    closed = true
    doc.removeEventListener('keydown', onKeyDown, true)
    backdrop.remove()
    const idx = modalStack.indexOf(cancelClose)
    if (idx !== -1) modalStack.splice(idx, 1)
    if (confirmed) {
      opts.onRemove()
    } else {
      opts.onCancel?.()
    }
  }
  const cancelClose = () => finish(false)

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      finish(false)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      finish(true)
    }
  }

  removeBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    finish(true)
  })
  cancelBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    finish(false)
  })
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) finish(false)
  })
  doc.addEventListener('keydown', onKeyDown, true)

  doc.body.appendChild(backdrop)
  modalStack.push(cancelClose)
}

export function openDeleteStatusModal(
  ctx: UiContext,
  opts: {
    entityType: EntityType
    statusName: string
    affectedCount: number
    includesReassigned?: boolean
    remainingStatuses: StatusDefinition[]
    defaultTargetName: string
    onConfirm: (replacementStatusName: string) => void
  }
): void {
  const { doc } = ctx
  const { body, close } = createModalShell(doc, `Delete "${opts.statusName}" Status`)

  const noun =
    opts.entityType === 'task'
      ? opts.affectedCount === 1
        ? 'task'
        : 'tasks'
      : opts.affectedCount === 1
        ? 'project'
        : 'projects'
  const verb = opts.affectedCount === 1 ? 'is' : 'are'
  const extra = opts.includesReassigned
    ? ` (including previously reassigned ${opts.entityType === 'task' ? 'tasks' : 'projects'})`
    : ''

  const msg = doc.createElement('p')
  msg.style.cssText = 'margin:0 0 12px 0;font-size:13.5px;line-height:1.5;'
  msg.textContent = `${opts.affectedCount} ${noun} ${verb} currently marked "${opts.statusName}"${extra}. Choose a new status to assign them:`
  body.appendChild(msg)

  const sel = doc.createElement('select')
  sel.className = 'latm-input forbid-edit'
  sel.setAttribute('data-latm-reassign-status-select', 'true')
  const ordered = orderStatusesByGroup(opts.remainingStatuses)
  for (const s of ordered) {
    const opt = doc.createElement('option')
    opt.value = s.name
    const isDefault = s.name.toLowerCase() === opts.defaultTargetName.toLowerCase()
    opt.textContent = isDefault ? `${s.name} (Default)` : s.name
    if (isDefault) opt.selected = true
    sel.appendChild(opt)
  }
  body.appendChild(makeField(doc, 'Reassign to status', sel))

  const footer = doc.createElement('div')
  footer.className = 'latm-modal-footer'

  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.setAttribute('data-latm-cancel-delete-status', 'true')
  cancelBtn.textContent = 'Cancel'
  cancelBtn.addEventListener('click', close)

  const confirmBtn = doc.createElement('button')
  confirmBtn.type = 'button'
  confirmBtn.className = 'latm-btn latm-btn-danger forbid-edit'
  confirmBtn.setAttribute('data-latm-confirm-delete-status', 'true')
  confirmBtn.textContent = 'Reassign & Delete'
  confirmBtn.addEventListener('click', () => {
    const chosen = sel.value || opts.defaultTargetName
    close()
    opts.onConfirm(chosen)
  })

  footer.append(cancelBtn, confirmBtn)
  body.appendChild(footer)
  setTimeout(() => sel.focus(), 0)
}
