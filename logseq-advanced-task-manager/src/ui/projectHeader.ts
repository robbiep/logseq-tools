import {
  formatShortDateDisplay,
  formatShortTimestampDisplay,
  isDateOverdue,
} from '../model/dates'
import { DEFAULT_VIEW_SORT, projectViewSortKey, sanitizeViewSortsMap } from '../model/graphState'
import { getProjectProgress } from '../model/hierarchy'
import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  toWikiLink,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import { createDefaultFilterState, filterTasks } from '../model/query'
import type { HubGroupBy, ProjectRecord, SortDirection, TaskSortBy } from '../model/types'
import {
  getLabelColor,
  isStatusClosed,
  PRIORITY_COLORS,
  resolveStatusDefinition,
} from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import { asHostElement } from './dom'
import {
  clearGroupedListResources,
  flushPendingKeyboardGrabFocus,
  renderGroupedList,
} from './groupedList'
import { renderCustomPropertiesBar } from './customPropertyFields'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { PageAutocompleteController } from './pageAutocomplete'
import { openLabelsPicker, openPriorityPicker, liveEntityLabels } from './pickers'
import { closePopover, POPOVER_KEYS, registerActivePopover } from './popoverManager'
import {
  keepPopoverScroll,
  positionAnchoredElement,
  stopEvents,
  toAnchorRect,
} from './popoverPosition'
import { appendRichTitle } from './richTitle'
import {
  formatSortChipLabel,
  handleTaskListReorder,
  persistGraphStatePatch,
  renderSortOptionsSection,
  TASK_SORT_OPTIONS,
  withCustomPropertySortOptions,
} from './sortUi'
import { openStatusPopover } from './statusPopover'
import { TASKS_HUB_PAGE_NAME } from '../hubPage'

const projectHeaderControllers = new WeakMap<HTMLElement, PageAutocompleteController[]>()

export function closeActiveProjectSortPopover(): void {
  closePopover(POPOVER_KEYS.projectSort)
}

/**
 * Destroy the autocomplete controllers (and their document listeners) of a header rendered into
 * `container`. Runs on re-render; hosts must also call it before unmounting the container.
 */
export function clearProjectHeaderControllers(container: HTMLElement): void {
  const existing = projectHeaderControllers.get(container)
  if (existing) {
    for (const ctrl of existing) ctrl.destroy()
    projectHeaderControllers.delete(container)
  }
}

export interface ProjectViewState {
  search: string
  groupBy: Exclude<HubGroupBy, 'project'>
  sortBy: TaskSortBy
  sortDir: SortDirection
  showCompleted: boolean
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
  const statusDef = resolveStatusDefinition('project', project.status, settings)
  const allTasks = store.getAllTasks()
  const prog = getProjectProgress(project.lowerName, allTasks, settings)

  clearProjectHeaderControllers(container)
  container
    .querySelectorAll('[data-latm-grouped-list="true"]')
    .forEach((el) => clearGroupedListResources(el as HTMLElement))
  const activeControllers: PageAutocompleteController[] = []
  projectHeaderControllers.set(container, activeControllers)
  container.textContent = ''

  const card = doc.createElement('div')
  card.className = 'latm-entity-header forbid-edit'

  // 1. Identity / Breadcrumb Row
  const identityRow = doc.createElement('div')
  identityRow.className = 'latm-identity-row'

  const projCrumb = doc.createElement('button')
  projCrumb.type = 'button'
  projCrumb.className = 'latm-breadcrumb-btn forbid-edit'
  projCrumb.textContent = 'Projects'
  projCrumb.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (ctx.openTasksHub) {
      ctx.openTasksHub('projects', e.shiftKey)
    } else {
      ctx.openPage(TASKS_HUB_PAGE_NAME, e.shiftKey)
    }
  })

  const ticketChip = doc.createElement('button')
  ticketChip.type = 'button'
  ticketChip.className = 'latm-ticket-chip forbid-edit'
  ticketChip.title = 'Click to copy Markdown link'
  ticketChip.textContent = project.ticketId
  ticketChip.appendChild(createUiIcon(doc, 'copy', 11))
  ticketChip.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    void ctx.copyToClipboard(toWikiLink(project.originalName))
  })

  const progWrap = doc.createElement('div')
  progWrap.className = 'latm-progress-bar-wrap'
  const track = doc.createElement('div')
  track.className = 'latm-progress-track'
  const fill = doc.createElement('div')
  fill.className = 'latm-progress-fill'
  fill.style.width = `${prog.percent}%`
  track.appendChild(fill)
  const progLabel = doc.createElement('span')
  progLabel.style.cssText = 'font-size:12px;color:var(--ls-secondary-text-color,#64748b);'
  progLabel.textContent = `${prog.completed} / ${prog.total} tasks completed`
  progWrap.append(track, progLabel)

  const spacer = doc.createElement('div')
  spacer.className = 'latm-identity-spacer'

  const deleteBtn = doc.createElement('button')
  deleteBtn.type = 'button'
  deleteBtn.className = 'latm-icon-btn latm-icon-btn-danger forbid-edit'
  deleteBtn.title = 'Delete Project'
  deleteBtn.setAttribute('aria-label', 'Delete Project')
  deleteBtn.appendChild(createUiIcon(doc, 'trash', 15))
  deleteBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openConfirmDeleteProject(project)
  })

  identityRow.append(projCrumb, ticketChip, progWrap, spacer, deleteBtn)
  card.appendChild(identityRow)

  // 2. Editable Title Row
  const titleRow = doc.createElement('div')
  titleRow.className = 'latm-title-row'

  const renderTitleDisplay = () => {
    titleRow.textContent = ''
    const h1 = doc.createElement('h1')
    h1.className = 'latm-entity-title forbid-edit'
    if (project.title) {
      appendRichTitle(doc, h1, project.title, ctx.openPage)
    } else {
      h1.textContent = '(Untitled Project)'
    }
    h1.title = 'Click to rename project'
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
    input.value = project.title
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
      if (sanitized === project.title) {
        renderTitleDisplay()
        return
      }
      try {
        const res = await mutations.renameEntity(project.originalName, input.value)
        if (res.renamed) {
          ctx.showToast(
            formatRenameNotification(project.ticketId, project.title, sanitized),
            'success'
          )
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
    input.addEventListener('blur', () => void commit('blur'))

    titleRow.appendChild(input)
    input.focus()
    input.select()
  }

  renderTitleDisplay()
  card.appendChild(titleRow)

  // 3. Interactive Metadata Bar
  const metaBar = doc.createElement('div')
  metaBar.className = 'latm-meta-bar'

  const statusPill = doc.createElement('button')
  statusPill.type = 'button'
  statusPill.className = 'latm-meta-pill forbid-edit'
  statusPill.appendChild(createStatusIcon(doc, statusDef.icon, statusDef.color, 14))
  const stLbl = doc.createElement('span')
  stLbl.textContent = statusDef.name
  statusPill.appendChild(stLbl)
  statusPill.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openStatusPopover(doc, toAnchorRect(statusPill), {
      entityType: 'project',
      statuses: settings.projectStatuses,
      statusGroups: settings.projectStatusGroups,
      currentStatus: project.status,
      onSelect: (next) => {
        reportFailure(ctx, mutations.updateProjectFields(project.originalName, { status: next }))
      },
    })
  })
  metaBar.appendChild(statusPill)

  const prioPill = doc.createElement('button')
  prioPill.type = 'button'
  prioPill.className = `latm-meta-pill ${project.priority ? '' : 'latm-meta-pill-muted'} forbid-edit`
  prioPill.appendChild(createPriorityIcon(doc, project.priority, 13))
  const prioLbl = doc.createElement('span')
  prioLbl.textContent = project.priority ?? 'Priority'
  if (project.priority) prioLbl.style.color = PRIORITY_COLORS[project.priority]
  prioPill.appendChild(prioLbl)
  prioPill.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openPriorityPicker(doc, toAnchorRect(prioPill), project.priority, (prio) => {
      reportFailure(ctx, mutations.updateProjectFields(project.originalName, { priority: prio }))
    })
  })
  metaBar.appendChild(prioPill)

  const startPill = doc.createElement('button')
  startPill.type = 'button'
  startPill.className = `latm-meta-pill ${project.startDate ? '' : 'latm-meta-pill-muted'} forbid-edit`
  startPill.appendChild(createUiIcon(doc, 'calendar', 13))
  const startLbl = doc.createElement('span')
  startLbl.textContent = project.startDate
    ? `Start: ${formatShortDateDisplay(project.startDate, undefined, store.dateFormat)}`
    : 'Start Date'
  startPill.appendChild(startLbl)
  startPill.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openDatePicker(doc, toAnchorRect(startPill), {
      currentRaw: project.startDate,
      dateFormat: store.dateFormat,
      startOfWeek: store.startOfWeek,
      onSelect: (formatted) => {
        reportFailure(
          ctx,
          mutations.updateProjectFields(project.originalName, { startDate: formatted })
        )
      },
      onClear: () => {
        reportFailure(ctx, mutations.updateProjectFields(project.originalName, { startDate: null }))
      },
    })
  })
  metaBar.appendChild(startPill)

  const targetOverdue = isDateOverdue(
    project.targetDate,
    isStatusClosed('project', statusDef, settings),
    undefined,
    store.dateFormat
  )
  const targetPill = doc.createElement('button')
  targetPill.type = 'button'
  targetPill.className = `latm-meta-pill ${targetOverdue ? 'latm-meta-pill-overdue' : project.targetDate ? '' : 'latm-meta-pill-muted'} forbid-edit`
  targetPill.appendChild(createUiIcon(doc, 'calendar', 13))
  const targetLbl = doc.createElement('span')
  targetLbl.textContent = project.targetDate
    ? `Target: ${formatShortDateDisplay(project.targetDate, undefined, store.dateFormat)}`
    : 'Target Date'
  targetPill.appendChild(targetLbl)
  targetPill.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openDatePicker(doc, toAnchorRect(targetPill), {
      currentRaw: project.targetDate,
      dateFormat: store.dateFormat,
      startOfWeek: store.startOfWeek,
      onSelect: (formatted) => {
        reportFailure(
          ctx,
          mutations.updateProjectFields(project.originalName, { targetDate: formatted })
        )
      },
      onClear: () => {
        reportFailure(
          ctx,
          mutations.updateProjectFields(project.originalName, { targetDate: null })
        )
      },
    })
  })
  metaBar.appendChild(targetPill)

  const labelsWrap = doc.createElement('div')
  labelsWrap.className = 'latm-labels-wrap'
  for (const label of project.labels) {
    const color = getLabelColor(label, settings.labelColors)
    const chip = doc.createElement('button')
    chip.type = 'button'
    chip.className = 'latm-label-chip forbid-edit'
    chip.style.backgroundColor = `${color}20`
    chip.style.color = color
    chip.textContent = label
    chip.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      openLabelsPicker(doc, toAnchorRect(chip), {
        selectedLabels: project.labels,
        live: liveEntityLabels(store, 'project', project.originalName),
        availableLabels: Array.from(store.allLabels),
        labelColors: settings.labelColors,
        onChange: (next) =>
          reportFailure(ctx, mutations.updateProjectFields(project.originalName, { labels: next })),
      })
    })
    labelsWrap.appendChild(chip)
  }

  const addLabelBtn = doc.createElement('button')
  addLabelBtn.type = 'button'
  addLabelBtn.className = 'latm-meta-pill latm-meta-pill-muted forbid-edit'
  addLabelBtn.appendChild(createUiIcon(doc, 'tag', 12))
  const lblTxt = doc.createElement('span')
  lblTxt.textContent = project.labels.length > 0 ? '+' : 'Labels'
  addLabelBtn.appendChild(lblTxt)
  addLabelBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    openLabelsPicker(doc, toAnchorRect(addLabelBtn), {
      selectedLabels: project.labels,
      live: liveEntityLabels(store, 'project', project.originalName),
      availableLabels: Array.from(store.allLabels),
      labelColors: settings.labelColors,
      onChange: (next) =>
        reportFailure(ctx, mutations.updateProjectFields(project.originalName, { labels: next })),
    })
  })
  labelsWrap.appendChild(addLabelBtn)
  metaBar.appendChild(labelsWrap)

  card.appendChild(metaBar)

  // Custom properties (F1.2): one editable pill per definition that applies to projects.
  const customBar = renderCustomPropertiesBar(ctx, project)
  if (customBar) card.appendChild(customBar)

  if (project.createdAt || project.editedAt || project.statusChangedAt) {
    const tsRow = doc.createElement('div')
    tsRow.className = 'latm-timestamps-row'
    if (project.createdAt) {
      const createdEl = doc.createElement('span')
      createdEl.className = 'latm-timestamp-item latm-tabular-nums'
      createdEl.setAttribute('data-latm-timestamp', 'created')
      createdEl.title = `Created: ${project.createdAt}`
      createdEl.textContent = `Created: ${formatShortTimestampDisplay(project.createdAt, undefined, store.dateFormat)}`
      tsRow.appendChild(createdEl)
    }
    if (project.editedAt) {
      const editedEl = doc.createElement('span')
      editedEl.className = 'latm-timestamp-item latm-tabular-nums'
      editedEl.setAttribute('data-latm-timestamp', 'edited')
      editedEl.title = `Edited: ${project.editedAt}`
      editedEl.textContent = `Edited: ${formatShortTimestampDisplay(project.editedAt, undefined, store.dateFormat)}`
      tsRow.appendChild(editedEl)
    }
    if (project.statusChangedAt) {
      const statusChangedEl = doc.createElement('span')
      statusChangedEl.className = 'latm-timestamp-item latm-tabular-nums'
      statusChangedEl.setAttribute('data-latm-timestamp', 'status-changed')
      statusChangedEl.title = `Status changed: ${project.statusChangedAt}`
      statusChangedEl.textContent = `Status changed: ${formatShortTimestampDisplay(project.statusChangedAt, undefined, store.dateFormat)}`
      tsRow.appendChild(statusChangedEl)
    }
    card.appendChild(tsRow)
  }

  // 4. Embedded Project Tasks View
  const tasksSection = doc.createElement('div')
  tasksSection.className = 'latm-subtasks-card'

  const toolbar = doc.createElement('div')
  toolbar.className = 'latm-toolbar'

  const searchBox = doc.createElement('div')
  searchBox.className = 'latm-search-box'
  searchBox.appendChild(createUiIcon(doc, 'search', 13))
  const searchInput = doc.createElement('input')
  searchInput.type = 'text'
  searchInput.className = 'latm-search-input forbid-edit'
  searchInput.placeholder = 'Filter project tasks...'
  searchInput.value = viewState.search
  stopEvents(searchInput, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup'])
  searchBox.appendChild(searchInput)

  const groupSel = doc.createElement('select')
  groupSel.className = 'latm-select forbid-edit'
  for (const [val, label] of [
    ['status', 'Group: Status'],
    ['statusGroup', 'Group: Status Group'],
    ['priority', 'Group: Priority'],
    ['none', 'Group: None'],
  ] as const) {
    const opt = doc.createElement('option')
    opt.value = val
    opt.textContent = label
    if (viewState.groupBy === val) opt.selected = true
    groupSel.appendChild(opt)
  }

  const showDoneBtn = doc.createElement('button')
  showDoneBtn.type = 'button'
  showDoneBtn.className = `latm-toggle-pill forbid-edit ${viewState.showCompleted ? 'latm-toggle-pill-active' : ''}`
  showDoneBtn.textContent = 'Show Completed'

  const sortBtn = doc.createElement('button')
  sortBtn.type = 'button'
  sortBtn.className = 'latm-toggle-pill forbid-edit'
  sortBtn.setAttribute('data-latm-proj-sort-btn', 'true')
  const updateSortBtnLabel = () => {
    sortBtn.textContent = ''
    sortBtn.appendChild(createUiIcon(doc, 'sort', 12))
    const lbl = doc.createElement('span')
    lbl.textContent =
      viewState.sortBy === 'custom'
        ? 'Sort'
        : `Sort: ${formatSortChipLabel(viewState.sortBy, viewState.sortDir, store.settings.customProperties)}`
    sortBtn.appendChild(lbl)
    sortBtn.classList.toggle('latm-toggle-pill-active', viewState.sortBy !== 'custom')
  }

  const addTaskBtn = doc.createElement('button')
  addTaskBtn.type = 'button'
  addTaskBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  addTaskBtn.appendChild(createUiIcon(doc, 'plus', 13))
  const addTxt = doc.createElement('span')
  addTxt.textContent = 'Add Task'
  addTaskBtn.appendChild(addTxt)
  addTaskBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openCreateTaskModal({ project: project.originalName })
  })

  toolbar.append(searchBox, groupSel, sortBtn, showDoneBtn, addTaskBtn)
  tasksSection.appendChild(toolbar)

  const listWrap = doc.createElement('div')
  tasksSection.appendChild(listWrap)

  if (!viewState.selectedTasks) viewState.selectedTasks = new Set<string>()
  if (!viewState.selectionAnchor) viewState.selectionAnchor = { current: null }

  const sortKey = projectViewSortKey(project.ticketId)
  const storedProjectSort = settings.viewSorts?.[sortKey] ?? DEFAULT_VIEW_SORT
  viewState.sortBy = storedProjectSort.sortBy
  viewState.sortDir = storedProjectSort.sortDir
  updateSortBtnLabel()

  const persistProjectSort = (nextSortBy: TaskSortBy, nextSortDir: SortDirection) => {
    viewState.sortBy = nextSortBy
    viewState.sortDir = nextSortDir
    const nextMap = sanitizeViewSortsMap({
      ...(ctx.store.settings.viewSorts ?? {}),
      [sortKey]: { sortBy: nextSortBy, sortDir: nextSortDir },
    })
    persistGraphStatePatch(ctx, { viewSorts: nextMap })
    updateSortBtnLabel()
  }

  const renderList = () => {
    const filter = {
      ...createDefaultFilterState(settings),
      search: viewState.search,
      groupBy: viewState.groupBy,
      sortBy: viewState.sortBy,
      sortDir: viewState.sortDir,
      showCompleted: viewState.showCompleted,
      projects: [project.ticketId],
    }
    const filtered = filterTasks(
      allTasks,
      filter,
      settings,
      store.projectsByLower,
      undefined,
      store.dateFormat
    )
    renderGroupedList(listWrap, ctx, {
      groupBy: viewState.groupBy,
      tasks: filtered,
      projects: [project],
      search: viewState.search,
      showCompleted: viewState.showCompleted,
      activeSortBy: viewState.sortBy,
      hideProjectPillOnRows: true,
      hideUnassignedIfEmpty: true,
      lockedProjectName: project.originalName,
      collapsedGroups: viewState.collapsedGroups,
      expandedSubtasks: viewState.expandedSubtasks,
      selectedTasks: viewState.selectedTasks,
      selectionAnchor: viewState.selectionAnchor,
      onReorderTasks: (req) => {
        void handleTaskListReorder({
          ctx,
          groupBy: viewState.groupBy,
          sortBy: viewState.sortBy,
          sortDir: viewState.sortDir,
          visibleTasks: filtered,
          projects: [project],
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
            if (listWrap.isConnected) renderList()
          },
        })
      },
    })
  }

  sortBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  sortBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (doc.querySelector('[data-latm-mount="project-sort-popover"]')) {
      closeActiveProjectSortPopover()
      return
    }
    closeActiveProjectSortPopover()

    const pop = doc.createElement('div')
    pop.className = 'latm-popover latm-hub-display-popover forbid-edit'
    pop.setAttribute('data-latm-mount', 'project-sort-popover')
    stopEvents(pop, ['mousedown', 'mouseup', 'click'])

    let closed = false
    let unregisterPopover = (): void => {}
    const onOutside = (ev: MouseEvent) => {
      const target = ev.target as Node | null
      const targetEl = asHostElement(target)
      if (
        target &&
        (pop.contains(target) ||
          sortBtn.contains(target) ||
          Boolean(targetEl?.closest?.('[data-latm-proj-sort-btn="true"]')))
      ) {
        return
      }
      close()
    }
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        close()
      }
    }
    const close = () => {
      if (closed) return
      closed = true
      doc.removeEventListener('mousedown', onOutside, true)
      doc.removeEventListener('keydown', onEsc, true)
      pop.remove()
      unregisterPopover()
    }

    const renderBody = () => {
      const restoreScroll = keepPopoverScroll(pop)
      pop.textContent = ''
      const hdr = doc.createElement('div')
      hdr.className = 'latm-popover-header'
      hdr.textContent = 'Sort Project Tasks'
      pop.appendChild(hdr)

      const body = doc.createElement('div')
      body.className = 'latm-hub-pop-body'
      body.appendChild(
        renderSortOptionsSection(doc, {
          sortBy: viewState.sortBy,
          sortDir: viewState.sortDir,
          options: withCustomPropertySortOptions(TASK_SORT_OPTIONS, store.settings.customProperties, 'task'),
          onSelectSortBy: (nextSortBy) => {
            const nextDir = nextSortBy === 'custom' ? 'asc' : viewState.sortDir
            persistProjectSort(nextSortBy, nextDir)
            if (listWrap.isConnected) renderList()
            renderBody()
          },
          onSelectSortDir: (nextDir) => {
            persistProjectSort(viewState.sortBy, nextDir)
            if (listWrap.isConnected) renderList()
            renderBody()
          },
          onRemoveSort: () => {
            persistProjectSort('custom', 'asc')
            if (listWrap.isConnected) renderList()
            renderBody()
          },
        })
      )
      pop.appendChild(body)
      restoreScroll()
    }

    renderBody()
    doc.body.appendChild(pop)
    positionAnchoredElement(doc, pop, toAnchorRect(sortBtn))
    setTimeout(() => {
      if (!closed) {
        doc.addEventListener('mousedown', onOutside, true)
        doc.addEventListener('keydown', onEsc, true)
      }
    }, 0)
    unregisterPopover = registerActivePopover(POPOVER_KEYS.projectSort, close)
  })

  searchInput.addEventListener('input', () => {
    viewState.search = searchInput.value
    renderList()
  })

  groupSel.addEventListener('change', () => {
    viewState.groupBy = groupSel.value as ProjectViewState['groupBy']
    renderList()
  })

  showDoneBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    viewState.showCompleted = !viewState.showCompleted
    showDoneBtn.classList.toggle('latm-toggle-pill-active', viewState.showCompleted)
    renderList()
  })

  renderList()
  card.appendChild(tasksSection)
  container.appendChild(card)
  flushPendingKeyboardGrabFocus(container)
}
