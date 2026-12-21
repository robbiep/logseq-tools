import { isDateOverdue } from '../model/dates'
import { DEFAULT_VIEW_SORT, projectViewSortKey, sanitizeViewSortsMap } from '../model/graphState'
import { getProjectProgress } from '../model/hierarchy'
import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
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
import type { UiContext } from './context'
import {
  latestEntity,
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
} from './entityPropertyDialogs'
import {
  clearGroupedListResources,
  renderGroupedList,
} from './groupedList'
import { flushPendingKeyboardGrabFocus } from './dragReorder'
import { closeEntityContextMenuIn, createEntityMenuButton } from './entityContextMenu'
import { closePageInfoPopoverIn, createPageInfoButton } from './pageInfoPopover'
import {
  captureEntityTasksSectionState,
  closeTasksDisplayPopoverIn,
  createEntityTasksSection,
  createShowCompletedToggle,
  restoreEntityTasksSectionState,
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
import { createHeaderLabelsPill, markHeaderDatesFit, markHeaderTextFit } from './headerLabelsFit'
import { renderHeaderPropertiesRegion } from './headerPropertiesRegion'
import { destroyPropsTableFitsIn } from './propsRowFit'
import { createMetaPill } from './metaPill'
import { PageAutocompleteController } from './pageAutocomplete'
import { closeActivePicker } from './pickers'
import { stopEvents, toAnchorRect } from './popoverPosition'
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
import { reportFailure, showErrorMessageToast } from '../reportFailure'
import { beginTitleEdit } from './titleEditGuard'

/** Per rendered header: its title autocomplete and the Labels pill fit (U-69), torn down together. */
const projectHeaderControllers = new WeakMap<HTMLElement, Array<Pick<PageAutocompleteController, 'destroy'>>>()

/**
 * Destroy the autocomplete controllers (and their document listeners), the Labels pill's fit
 * observer, the expanded Properties table's fit observer (RED-8) and the Tasks section's
 * scroll shadows of a header rendered into `container`, and close its context menu, Page Info and
 * Tasks Display popovers. Hosts must call it before unmounting the container; a re-render runs
 * `releaseProjectHeader` instead, which keeps an open Display popover (the new render re-anchors it,
 * RED-5).
 */
export function clearProjectHeaderControllers(container: HTMLElement): void {
  closeTasksDisplayPopoverIn(container)
  releaseProjectHeader(container)
}

function releaseProjectHeader(container: HTMLElement): void {
  closeEntityContextMenuIn(container)
  closePageInfoPopoverIn(container)
  // The expanded Properties table's responsive fit observer (RED-8).
  destroyPropsTableFitsIn(container)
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
  /** Session-only: the Tasks filter row is open (RED-5; a non-empty `search` opens it too). */
  searchOpen?: boolean
  /** Session-only (per view): the expanded Properties table shows empty custom properties (RED-3). */
  propsShowEmpty?: boolean
  /**
   * Main view only (RED-6): toggles the Wide layout's side panel (right rail). Set, the header's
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

  const tasksSectionSnapshot = captureEntityTasksSectionState(container, project)
  releaseProjectHeader(container)
  container
    .querySelectorAll('[data-latm-grouped-list="true"]')
    .forEach((el) => clearGroupedListResources(el as HTMLElement))
  const activeControllers: Array<Pick<PageAutocompleteController, 'destroy'>> = []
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

  // Current-entity crumb (U-9, RED-1): plain, non-interactive ticket pill only. The title is
  // not repeated here: the H1 below is its only full display.
  const currentSep = doc.createElement('span')
  currentSep.className = 'latm-breadcrumb-sep'
  currentSep.textContent = '/'
  const currentCrumb = doc.createElement('span')
  currentCrumb.className = 'latm-breadcrumb-current'
  const ticketPill = doc.createElement('span')
  ticketPill.className = 'latm-ticket-pill'
  ticketPill.textContent = project.ticketId
  currentCrumb.appendChild(ticketPill)

  const spacer = doc.createElement('div')
  spacer.className = 'latm-identity-spacer'

  // RED-1: `(i)` Page Info (timestamps + clone source) directly left of `•••`. Hidden by CSS in
  // the Wide layout (RED-6), whose right rail shows the same Details.
  identityRow.append(
    projCrumb,
    currentSep,
    currentCrumb,
    spacer,
    createPageInfoButton(ctx, project),
    createEntityMenuButton(ctx, project)
  )
  card.appendChild(identityRow)

  // 2. Editable Title Row
  const titleRow = doc.createElement('div')
  titleRow.className = 'latm-title-row'

  const renderTitleDisplay = () => {
    titleRow.textContent = ''
    const h1 = doc.createElement('h1')
    h1.className = 'latm-entity-title forbid-edit'
    const { title } = latestEntity(ctx, project)
    if (title) {
      appendRichTitle(doc, h1, title, ctx.openPage)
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
    // This closure's `project` may predate a rename: edit the title as cached now.
    const initialTitle = latestEntity(ctx, project).title
    titleRow.textContent = ''
    const input = doc.createElement('input')
    input.type = 'text'
    input.className = 'latm-entity-title-input forbid-edit'
    input.value = initialTitle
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
      // Renamed elsewhere while this edit was open: an untouched input must not rename it back.
      const current = latestEntity(ctx, project)
      if (sanitized === initialTitle || sanitized === current.title) {
        renderTitleDisplay()
        endEdit()
        return
      }
      try {
        const res = await mutations.renameEntity(current.originalName, input.value)
        if (res.renamed) {
          ctx.showToast(
            formatRenameNotification(current.ticketId, current.title, sanitized),
            'success'
          )
          // No navigation here: in the main view Logseq's `renamePage` already moved the route to
          // the new name, and in the Right Sidebar the main route is deliberately kept. The store
          // notify re-renders this header in place under the new name (`PageViewsManager`).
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
    renderHeaderPropertiesRegion(ctx, project, {
      owner: container,
      viewState,
      renderPills: () => renderProjectPills(ctx, project, activeControllers),
    })
  )

  // 4. Tasks section (RED-5): `▾ Tasks` + progress toggle, Search / Display / Add Task controls
  // and the height-capped list (`entityTasksSection.ts`).
  // Add Task split button (U-25/U-27): the chevron links an existing task instead of opening the
  // modal. Shown collapsed and expanded; a sibling of the toggle, so it never toggles the section.
  const addTaskBtn = doc.createElement('button')
  addTaskBtn.type = 'button'
  addTaskBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  addTaskBtn.title = 'Add Task'
  addTaskBtn.setAttribute('aria-label', 'Add Task')
  addTaskBtn.appendChild(createUiIcon(doc, 'plus', 13))
  const addTxt = doc.createElement('span')
  addTxt.className = 'latm-tasks-btn-label'
  addTxt.textContent = 'Add Task'
  addTaskBtn.appendChild(addTxt)
  addTaskBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openCreateTaskModal({ project: latestEntity(ctx, project).originalName })
  })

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
  })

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
    if (projectHeaderControllers.get(container) === activeControllers) refresh()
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
    // Always shown, `0 / 0` included: RED-5 hides the bar and count only on Task pages without
    // subtasks; a Project is about its tasks, so an empty one still shows where progress goes.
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
  activeControllers.push(tasksSection)
  card.appendChild(tasksSection.el)
  container.appendChild(card)
  restoreEntityTasksSectionState(container, tasksSectionSnapshot)
  flushPendingKeyboardGrabFocus(container)
}

/** The Display popover's `Group by` choices on a Project page (RED-5). */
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

/**
 * The collapsed header's single-line built-in pills row (RED-3): `Status → Priority → Dates →
 * Labels`, never wrapping (`.latm-meta-bar-single`). The Labels pill is fitted to the room left
 * beside the others (`createHeaderLabelsPill`, U-69), its fit observer registered in
 * `activeControllers`. Every pill opens the shared single-entity dialog
 * (`entityPropertyDialogs.ts`, F1.6.1).
 */
function renderProjectPills(
  ctx: UiContext,
  project: ProjectRecord,
  activeControllers: Array<Pick<PageAutocompleteController, 'destroy'>>
): HTMLDivElement {
  const { doc, store } = ctx
  const settings = store.settings
  const statusDef = resolveStatusDefinition('project', project.status, settings)
  /** The record as cached when a pill is clicked: it may have been renamed or edited since. */
  const latest = () => latestEntity(ctx, project)
  const metaBar = doc.createElement('div')
  metaBar.className = 'latm-meta-bar latm-meta-bar-single'
  metaBar.setAttribute('data-latm-header-pills', 'project')

  const stLbl = doc.createElement('span')
  stLbl.textContent = statusDef.name
  const statusPill = createMetaPill(doc, {
    content: [createStatusIcon(doc, statusDef.icon, statusDef.color, 14), stLbl],
    onEdit: (anchor) => openEntityStatusDialog(ctx, latest(), anchor),
  })
  statusPill.setAttribute('data-latm-header-pill', 'status')
  // Last to give way on a short row: then icon only (after Priority).
  markHeaderTextFit(statusPill, stLbl, 'Status')
  metaBar.appendChild(statusPill)

  const prioLbl = doc.createElement('span')
  prioLbl.textContent = project.priority ?? 'Priority'
  if (project.priority) prioLbl.style.color = PRIORITY_COLORS[project.priority]
  const prioPill = createMetaPill(doc, {
    modifierClass: project.priority ? '' : 'latm-meta-pill-muted',
    content: [createPriorityIcon(doc, project.priority, 13), prioLbl],
    onEdit: (anchor) => openEntityPriorityDialog(ctx, latest(), anchor),
  })
  prioPill.setAttribute('data-latm-header-pill', 'priority')
  // Gives way after Project and Dates: then icon only.
  markHeaderTextFit(prioPill, prioLbl, 'Priority')
  metaBar.appendChild(prioPill)

  // Dates (U-67): one `<first> → <second>` pill; a click on a side opens the dual picker there.
  const targetOverdue = isDateOverdue(
    project.targetDate,
    isStatusClosed('project', statusDef, settings),
    undefined,
    store.dateFormat
  )
  const dateValues = { first: project.startDate, second: project.targetDate }
  const datesPill = createMetaPill(doc, {
    modifierClass: targetOverdue ? 'latm-meta-pill-overdue' : isDateRangeEmpty(dateValues) ? 'latm-meta-pill-muted' : '',
    content: createDateRangeContent(doc, { ...dateValues, dateFormat: store.dateFormat, fields: dateRangeFieldsFor('project') }),
    onEdit: (anchor, e) => openEntityDatesDialog(ctx, latest(), anchor, dateSideFromEvent(e)),
  })
  datesPill.classList.add('latm-date-range')
  datesPill.setAttribute('data-latm-header-pill', 'dates')
  applyDateRangeTitle(datesPill, dateRangeFieldsFor('project'), dateValues, store.dateFormat)
  bindDateRangeHalves(datesPill)
  markHeaderDatesFit(datesPill)
  metaBar.appendChild(datesPill)

  // Labels: one button (F1.6), `<tag> +` when empty, else `<tag>` followed by the colored chips,
  // fitted to the room left on the row with a `+N` for the rest (U-69); selected label rows in
  // its dialog have filter/open buttons.
  const { pill: labelsPill, destroy: destroyLabelsFit } = createHeaderLabelsPill(doc, {
    labels: project.labels,
    colorOf: (label) => getLabelColor(label, settings.labelColors),
    onEdit: (anchor) => openEntityLabelsDialog(ctx, latest(), anchor),
  })
  labelsPill.setAttribute('data-latm-header-pill', 'labels')
  activeControllers.push({ destroy: destroyLabelsFit })
  metaBar.appendChild(labelsPill)
  return metaBar
}
