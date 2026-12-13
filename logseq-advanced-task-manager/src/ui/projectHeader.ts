import {
  formatShortDateDisplay,
  isDateOverdue,
} from '../model/dates'
import { DEFAULT_VIEW_SORT, projectViewSortKey, sanitizeViewSortsMap } from '../model/graphState'
import { getProjectProgress } from '../model/hierarchy'
import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import { countProjectTasks, createDefaultFilterState, filterTasks } from '../model/query'
import type { HubGroupBy, ProjectRecord, SortDirection, TaskSortBy } from '../model/types'
import {
  getLabelColor,
  isStatusClosed,
  PRIORITY_COLORS,
  resolveStatusDefinition,
} from '../model/workflows'
import type { UiContext } from './context'
import {
  latestEntity,
  openEntityDateDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
} from './entityPropertyDialogs'
import { asHostElement } from './dom'
import {
  clearGroupedListResources,
  renderGroupedList,
} from './groupedList'
import { flushPendingKeyboardGrabFocus } from './dragReorder'
import { closeEntityContextMenuIn, createEntityMenuButton } from './entityContextMenu'
import { createTimestampsRow } from './timestampsRow'
import { renderCustomPropertiesBar } from './customPropertyFields'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { createHeaderLabelChips, createMetaPill } from './metaPill'
import { PageAutocompleteController } from './pageAutocomplete'
import { closeActivePicker } from './pickers'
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
import { createTaskInline, openTaskLinkPicker, TASK_LINK_PICKER_MOUNT } from './taskLinkPicker'
import { TASKS_HUB_PAGE_NAME } from '../hubPage'
import { reportFailure } from '../reportFailure'
import { beginTitleEdit, findOpenTitleEdit } from './titleEditGuard'

const projectHeaderControllers = new WeakMap<HTMLElement, PageAutocompleteController[]>()

export function closeActiveProjectSortPopover(): void {
  closePopover(POPOVER_KEYS.projectSort)
}

/**
 * Destroy the autocomplete controllers (and their document listeners) of a header rendered into
 * `container`, and close its context menu. Runs on re-render; hosts must also call it before
 * unmounting the container.
 */
export function clearProjectHeaderControllers(container: HTMLElement): void {
  closeEntityContextMenuIn(container)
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
  /** Session-only (per page, not persisted): hides the toolbar and list, leaving the tasks header (U-2-1). */
  tasksCollapsed?: boolean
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

  // Current-entity crumb (U-9): plain, non-interactive ticket pill + title.
  const currentSep = doc.createElement('span')
  currentSep.className = 'latm-breadcrumb-sep'
  currentSep.textContent = '/'
  const currentCrumb = doc.createElement('span')
  currentCrumb.className = 'latm-breadcrumb-current'
  const ticketPill = doc.createElement('span')
  ticketPill.className = 'latm-ticket-pill'
  ticketPill.textContent = project.ticketId
  const currentTitle = doc.createElement('span')
  currentTitle.className = 'latm-breadcrumb-current-title'
  currentTitle.textContent = project.title || '(Untitled Project)'
  currentCrumb.append(ticketPill, currentTitle)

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

  identityRow.append(projCrumb, currentSep, currentCrumb, spacer, progWrap, createEntityMenuButton(ctx, project))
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
      if (sanitized === project.title) {
        renderTitleDisplay()
        endEdit()
        return
      }
      try {
        const res = await mutations.renameEntity(project.originalName, input.value)
        if (res.renamed) {
          ctx.showToast(
            formatRenameNotification(project.ticketId, project.title, sanitized),
            'success'
          )
          // No navigation here: in the main view Logseq's `renamePage` already moved the route to
          // the new name, and in the Right Sidebar the main route is deliberately kept. The store
          // notify re-renders this header in place under the new name (`PageViewsManager`).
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

  // Property dialogs are shared with the Tasks Hub rows (`entityPropertyDialogs.ts`).
  const stLbl = doc.createElement('span')
  stLbl.textContent = statusDef.name
  const statusPill = createMetaPill(doc, {
    content: [createStatusIcon(doc, statusDef.icon, statusDef.color, 14), stLbl],
    onEdit: (anchor) => openEntityStatusDialog(ctx, project, anchor),
  })
  metaBar.appendChild(statusPill)

  const prioLbl = doc.createElement('span')
  prioLbl.textContent = project.priority ?? 'Priority'
  if (project.priority) prioLbl.style.color = PRIORITY_COLORS[project.priority]
  const prioPill = createMetaPill(doc, {
    modifierClass: project.priority ? '' : 'latm-meta-pill-muted',
    content: [createPriorityIcon(doc, project.priority, 13), prioLbl],
    onEdit: (anchor) => openEntityPriorityDialog(ctx, project, anchor),
  })
  metaBar.appendChild(prioPill)

  const startLbl = doc.createElement('span')
  startLbl.textContent = project.startDate
    ? `Start: ${formatShortDateDisplay(project.startDate, undefined, store.dateFormat)}`
    : 'Start Date'
  const startPill = createMetaPill(doc, {
    modifierClass: project.startDate ? '' : 'latm-meta-pill-muted',
    content: [createUiIcon(doc, 'calendar', 13), startLbl],
    onEdit: (anchor) => openEntityDateDialog(ctx, project, 'startDate', anchor),
  })
  metaBar.appendChild(startPill)

  const targetOverdue = isDateOverdue(
    project.targetDate,
    isStatusClosed('project', statusDef, settings),
    undefined,
    store.dateFormat
  )
  const targetLbl = doc.createElement('span')
  targetLbl.textContent = project.targetDate
    ? `Target: ${formatShortDateDisplay(project.targetDate, undefined, store.dateFormat)}`
    : 'Target Date'
  const targetPill = createMetaPill(doc, {
    modifierClass: targetOverdue ? 'latm-meta-pill-overdue' : project.targetDate ? '' : 'latm-meta-pill-muted',
    content: [createUiIcon(doc, 'calendar', 13), targetLbl],
    onEdit: (anchor) => openEntityDateDialog(ctx, project, 'targetDate', anchor),
  })
  metaBar.appendChild(targetPill)

  /** Labels dialog; selected label rows have filter/open buttons (F1.6). */
  const openEntityLabelsPicker = (anchor: HTMLElement) => openEntityLabelsDialog(ctx, project, anchor)

  // One labels button (F1.6): `<tag> +` when empty, else `<tag>` followed by the colored chips.
  const labelChips: Node[] = createHeaderLabelChips(doc, project.labels, (label) =>
    getLabelColor(label, settings.labelColors)
  )
  const emptyLabelsTxt = doc.createElement('span')
  emptyLabelsTxt.textContent = '+'
  const labelsPill = createMetaPill(doc, {
    modifierClass: project.labels.length > 0 ? 'latm-meta-pill-labels' : 'latm-meta-pill-muted',
    content: [
      createUiIcon(doc, 'tag', 12),
      ...(project.labels.length > 0 ? labelChips : [emptyLabelsTxt]),
    ],
    onEdit: openEntityLabelsPicker,
  })
  labelsPill.title = 'Labels'
  labelsPill.setAttribute('aria-label', project.labels.length > 0 ? `Labels: ${project.labels.join(', ')}` : 'Add labels')
  metaBar.appendChild(labelsPill)

  // Custom properties (F1.2): one editable pill per definition that applies to projects. The
  // bar nests inside the meta bar (`display: contents`), so custom pills flow and wrap
  // inline with the standard ones instead of starting a new line (U-16).
  const customBar = renderCustomPropertiesBar(ctx, project)
  if (customBar) metaBar.appendChild(customBar)
  card.appendChild(metaBar)

  const tsRow = createTimestampsRow(ctx, project)
  if (tsRow) card.appendChild(tsRow)

  // 4. Embedded Project Tasks View
  const tasksSection = doc.createElement('div')
  tasksSection.className = 'latm-subtasks-card'

  // Header row: the show/hide toggle, and the Add Task split button, which stays available while
  // collapsed (U-27). They are siblings, so using the button never toggles the section.
  const tasksHeader = doc.createElement('div')
  tasksHeader.className = 'latm-subtasks-header latm-project-tasks-header forbid-edit'

  // Dropdown toggle: collapsing hides search/group/sort/show-completed and the list itself.
  const tasksToggle = doc.createElement('div')
  tasksToggle.className = 'latm-project-tasks-toggle'
  tasksToggle.setAttribute('role', 'button')
  tasksToggle.setAttribute('aria-expanded', String(!viewState.tasksCollapsed))
  tasksToggle.setAttribute('data-latm-project-tasks-toggle', 'true')
  tasksToggle.appendChild(
    createUiIcon(doc, viewState.tasksCollapsed ? 'chevronRight' : 'chevronDown', 13)
  )
  const tasksTitle = doc.createElement('span')
  // Every assigned task and subtask, whatever the list filters hide. Matched by ticket ID like the
  // list itself, so tasks still holding a stale project name count too.
  const taskCount = countProjectTasks(allTasks, project.ticketId, store.projectsByLower)
  tasksTitle.textContent = `${viewState.tasksCollapsed ? 'Show' : 'Hide'} Tasks (${taskCount})`
  tasksToggle.appendChild(tasksTitle)
  tasksToggle.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  tasksToggle.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    viewState.tasksCollapsed = !viewState.tasksCollapsed
    // The re-render below replaces the header, title input included. End an open title edit
    // first (as clicking elsewhere would: a blur commits it), so its deferred re-renders still
    // run rather than being dropped with the detached input (T-03).
    const openEdit = findOpenTitleEdit(container)
    if (openEdit) {
      if (doc.activeElement === openEdit) openEdit.blur()
      else openEdit.dispatchEvent(new FocusEvent('blur'))
    }
    // This closure's `project` may predate a rename or field edit: render the record as cached now.
    renderProjectHeader(container, ctx, latestEntity(ctx, project), viewState)
  })
  tasksHeader.appendChild(tasksToggle)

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

  // Split button (U-25): the chevron links an existing task instead of opening the modal.
  const linkTaskBtn = doc.createElement('button')
  linkTaskBtn.type = 'button'
  linkTaskBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  linkTaskBtn.setAttribute('data-latm-link-task-btn', 'true')
  linkTaskBtn.setAttribute('aria-haspopup', 'dialog')
  linkTaskBtn.setAttribute('aria-label', 'Add existing task')
  linkTaskBtn.title = 'Add existing task'
  linkTaskBtn.appendChild(createUiIcon(doc, 'chevronDown', 13))

  const addTaskSplit = doc.createElement('div')
  addTaskSplit.className = 'latm-split-btn'
  addTaskSplit.append(addTaskBtn, linkTaskBtn)
  linkTaskBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (doc.querySelector(`[data-latm-mount="${TASK_LINK_PICKER_MOUNT}"]`)) {
      closeActivePicker()
      return
    }
    openTaskLinkPicker(doc, toAnchorRect(addTaskSplit), {
      tasks: store.getAllTasks(),
      project,
      projectsByLower: store.projectsByLower,
      settings: store.settings,
      onSelect: (task) => {
        // The task may have been renamed while the popover was open; the mutation itself
        // resolves a renamed project.
        const { originalName } = latestEntity(ctx, task)
        reportFailure(ctx, mutations.updateTaskFields(originalName, { project: project.originalName }))
      },
      onCreateNewTask: (title) => void createTaskInline(ctx, title, project.originalName),
    })
  })
  tasksHeader.appendChild(addTaskSplit)
  tasksSection.appendChild(tasksHeader)

  const toolbar = doc.createElement('div')
  toolbar.className = 'latm-toolbar latm-project-tasks-toolbar'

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

  toolbar.append(searchBox, groupSel, sortBtn, showDoneBtn)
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

  if (viewState.tasksCollapsed) {
    toolbar.remove()
    listWrap.remove()
  } else {
    renderList()
  }
  card.appendChild(tasksSection)
  container.appendChild(card)
  flushPendingKeyboardGrabFocus(container)
}
