import {
  countActiveCustomPropertyFilters,
  formatCustomFilterTokenLabel,
  getActiveCustomPropertyFilters,
  getCustomPropertyDefsFor,
  getCustomPropertyFilterChoices,
  setCustomPropertyFilterTokens,
} from '../model/customProperties'
import type {
  CustomPropertyDef,
  CustomPropertyFilters,
  DueFilter,
  EntityType,
  FilterState,
  HubGroupBy,
  ProjectRecord,
  SortDirection,
  TaskSortBy,
  TaskViewMode,
  ViewSubModes,
} from '../model/types'
import { normalizeTaskViewMode, toShownLayout } from '../model/views'
import {
  getLabelColor,
  orderStatusesByGroup,
  PRIORITY_ORDER,
  SETTINGS_STATUS_GROUP_ORDER,
} from '../model/workflows'
import type { UiContext } from './context'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { keepPopoverScroll } from './popoverPosition'
import {
  formatSortChipLabel,
  renderSortOptionsSection,
  TASK_SORT_OPTIONS,
  withCustomPropertySortOptions,
} from './sortUi'
import { createTicketColumn, syncTicketColumnWidth } from './ticketColumn'

/**
 * Filter, Display and active-filter chip controls of a task list, shared by the Tasks Hub's Tasks
 * pane (`tasksHub.ts`) and the Tasks / Subtasks section of Project and Task pages
 * (`entityTasksSection.ts`).
 *
 * They edit the caller's live `TaskViewControlState` in place, then call `onChanged`: saving it and
 * rendering the list again is the caller's job, as are the popover shell and its position.
 */
export interface TaskViewControlState extends ViewSubModes {
  filter: FilterState
  taskViewMode?: TaskViewMode
  /** Display → Subtasks: `true` = Nested, `false` = Flat (every task on one level, with its parent). */
  showSubtasks: boolean
  /** Show subtasks in the Closed status group (default `false`). */
  showClosedSubtasks?: boolean
}

export function toggleInArray<T>(arr: T[], value: T): T[] {
  return arr.includes(value) ? arr.filter((x) => x !== value) : [...arr, value]
}

/** A task or project filter state; custom property filters live on its `customFilters`. */
type CustomFilterHolder = { customFilters?: CustomPropertyFilters }

/**
 * Appends one filter section per custom property that applies to `entityType` (F1.2), each a
 * row of toggle pills (`getCustomPropertyFilterChoices`), tagged `data-latm-cprop-filter`.
 */
export function appendCustomPropertyFilterSections(
  doc: Document,
  body: HTMLElement,
  opts: {
    defs: readonly CustomPropertyDef[]
    entityType: EntityType
    entities: Iterable<{ customProperties: Record<string, string> }>
    filter: CustomFilterHolder
    onToggled: () => void
  }
): void {
  const entities = Array.from(opts.entities)
  for (const def of getCustomPropertyDefsFor(opts.defs, opts.entityType)) {
    const sec = doc.createElement('div')
    sec.className = 'latm-hub-pop-section'
    sec.setAttribute('data-latm-cprop-filter', def.key)
    const title = doc.createElement('div')
    title.className = 'latm-hub-pop-label'
    title.textContent = def.label
    sec.appendChild(title)
    const wrap = doc.createElement('div')
    wrap.className = 'latm-hub-pop-pills'
    const tokens = opts.filter.customFilters?.[def.key] ?? []
    for (const choice of getCustomPropertyFilterChoices(def, entities)) {
      const active = tokens.some((t) => t.toLowerCase() === choice.token.toLowerCase())
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      btn.setAttribute('data-latm-cprop-filter-token', choice.token)
      if (choice.color) {
        const dot = doc.createElement('span')
        dot.className = 'latm-dot'
        dot.style.backgroundColor = choice.color
        btn.appendChild(dot)
      }
      const txt = doc.createElement('span')
      txt.textContent = choice.label
      btn.appendChild(txt)
      btn.addEventListener('click', () => {
        const next = active
          ? tokens.filter((t) => t.toLowerCase() !== choice.token.toLowerCase())
          : [...tokens, choice.token]
        opts.filter.customFilters = setCustomPropertyFilterTokens(opts.filter.customFilters, def.key, next)
        opts.onToggled()
      })
      wrap.appendChild(btn)
    }
    sec.appendChild(wrap)
    body.appendChild(sec)
  }
}

/** One removable chip per active custom property filter token (F1.2). */
export function forEachCustomFilterChip(
  filter: CustomFilterHolder,
  defs: readonly CustomPropertyDef[],
  entityType: EntityType,
  addChip: (label: string, onRemove: () => void) => void
): void {
  for (const { def, tokens } of getActiveCustomPropertyFilters(filter.customFilters, defs, entityType)) {
    for (const token of tokens) {
      addChip(`${def.label}: ${formatCustomFilterTokenLabel(def, token)}`, () => {
        const current = filter.customFilters?.[def.key] ?? []
        filter.customFilters = setCustomPropertyFilterTokens(
          filter.customFilters,
          def.key,
          current.filter((t) => t !== token)
        )
      })
    }
  }
}

export function countActiveFilters(filter: FilterState, defs: readonly CustomPropertyDef[]): number {
  return (
    countActiveCustomPropertyFilters(filter.customFilters, defs, 'task') +
    filter.statuses.length +
    filter.statusGroups.length +
    filter.priorities.length +
    filter.labels.length +
    filter.projects.length +
    filter.dueStates.length
  )
}

/** Clears the task filter fields ("Clear all" in the filter popover / chip row); keeps search. */
export function clearTaskFieldFilters(filter: FilterState): void {
  filter.statuses = []
  filter.statusGroups = []
  filter.priorities = []
  filter.labels = []
  filter.projects = []
  filter.dueStates = []
  delete filter.customFilters
}

/** The Filter button's count badge, tooltip and active style. `label` names it without filters. */
export function syncTaskFilterButton(
  btn: HTMLElement,
  badge: HTMLElement,
  label: string,
  state: Pick<TaskViewControlState, 'filter'>,
  defs: readonly CustomPropertyDef[]
): void {
  const n = countActiveFilters(state.filter, defs)
  badge.textContent = n > 0 ? String(n) : ''
  badge.style.display = n > 0 ? 'inline-flex' : 'none'
  const text = n > 0 ? `${label} (${n} active)` : label
  btn.title = text
  btn.setAttribute('aria-label', text)
  btn.classList.toggle('latm-hub-icon-action-active', n > 0)
}

/** The Display button's sort dot, tooltip and active style, set while a non-manual sort is on. */
export function syncTaskDisplayButton(
  btn: HTMLElement,
  sortDot: HTMLElement,
  state: Pick<TaskViewControlState, 'filter'>,
  defs: readonly CustomPropertyDef[]
): void {
  const { sortBy, sortDir } = state.filter
  const hasSort = sortBy !== 'custom'
  sortDot.style.display = hasSort ? 'inline-block' : 'none'
  btn.classList.toggle('latm-hub-icon-action-active', hasSort)
  const label = hasSort ? `Display options (Sort: ${formatSortChipLabel(sortBy, sortDir, defs)})` : 'Display options'
  btn.title = label
  btn.setAttribute('aria-label', label)
}

/**
 * Fills `strip` with one removable chip per active filter, one for a non-manual sort, and a
 * `Clear` button that removes them all. Leaves it empty when there are none.
 */
export function renderTaskFilterChips(
  strip: HTMLElement,
  ctx: UiContext,
  state: Pick<TaskViewControlState, 'filter'>,
  opts: {
    onChanged: () => void
    /** The sort was reset to manual; runs before `onChanged`. */
    onSortRemoved?: () => void
  }
): void {
  const { doc, store } = ctx
  strip.textContent = ''
  const addChip = (label: string, onRemove: () => void) => {
    const chip = doc.createElement('span')
    chip.className = 'latm-filter-chip'
    const txt = doc.createElement('span')
    txt.textContent = label
    const rm = doc.createElement('button')
    rm.type = 'button'
    rm.className = 'latm-filter-chip-remove forbid-edit'
    rm.setAttribute('aria-label', `Remove ${label}`)
    rm.appendChild(createUiIcon(doc, 'close', 10))
    rm.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    rm.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onRemove()
      opts.onChanged()
    })
    chip.append(txt, rm)
    strip.appendChild(chip)
  }

  state.filter.statusGroups.forEach((gid) => {
    const grp = store.settings.taskStatusGroups.find((g) => g.id === gid)
    addChip(`Group: ${grp ? grp.name : gid}`, () => {
      state.filter.statusGroups = state.filter.statusGroups.filter((x) => x !== gid)
    })
  })
  state.filter.statuses.forEach((st) =>
    addChip(`Status: ${st}`, () => {
      state.filter.statuses = state.filter.statuses.filter((x) => x !== st)
    })
  )
  state.filter.priorities.forEach((pr) =>
    addChip(`Priority: ${pr}`, () => {
      state.filter.priorities = state.filter.priorities.filter((x) => x !== pr)
    })
  )
  state.filter.labels.forEach((lb) =>
    addChip(`Label: ${lb}`, () => {
      state.filter.labels = state.filter.labels.filter((x) => x !== lb)
    })
  )
  state.filter.projects.forEach((pj) => {
    // Entries are immutable `P-N` ticket IDs, so the chip shows the project's
    // current title after a rename.
    const proj =
      pj === '__unassigned__'
        ? null
        : (store.getEntitiesByTicketId(pj).find((e): e is ProjectRecord => e.entityType === 'project') ??
          null)
    const label =
      pj === '__unassigned__' ? 'No Project' : proj ? `${proj.ticketId} ${proj.title}` : pj
    addChip(`Project: ${label}`, () => {
      state.filter.projects = state.filter.projects.filter((x) => x !== pj)
    })
  })
  state.filter.dueStates.forEach((du) =>
    addChip(`Due: ${du}`, () => {
      state.filter.dueStates = state.filter.dueStates.filter((x) => x !== du)
    })
  )
  forEachCustomFilterChip(state.filter, store.settings.customProperties, 'task', addChip)
  if (state.filter.sortBy !== 'custom') {
    addChip(`Sort: ${formatSortChipLabel(state.filter.sortBy, state.filter.sortDir, store.settings.customProperties)}`, () => {
      state.filter.sortBy = 'custom'
      state.filter.sortDir = 'asc'
      opts.onSortRemoved?.()
    })
  }

  if (strip.childElementCount > 0) {
    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'latm-clear-filters-btn forbid-edit'
    clearBtn.textContent = 'Clear'
    clearBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    clearBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      clearTaskFieldFilters(state.filter)
      if (state.filter.sortBy !== 'custom') {
        state.filter.sortBy = 'custom'
        state.filter.sortDir = 'asc'
        opts.onSortRemoved?.()
      }
      opts.onChanged()
    })
    strip.appendChild(clearBtn)
  }
}

export interface TaskFilterPopoverOptions {
  onChanged: () => void
  /** Renders the popover again, after a change that its controls show. */
  rerender: () => void
  /** Closes the popover (`Clear all`). */
  close: () => void
  /** Leave out the Project section: the list already belongs to one project or task. */
  hideProjects?: boolean
}

/** (Re)fills `pop` with the Filter popover's header and sections, keeping its scroll position. */
export function renderTaskFilterPopover(
  pop: HTMLElement,
  ctx: UiContext,
  state: Pick<TaskViewControlState, 'filter'>,
  opts: TaskFilterPopoverOptions
): void {
  const { doc, store } = ctx
  const settings = store.settings
  const restoreScroll = keepPopoverScroll(pop)
  pop.textContent = ''

  const hdr = doc.createElement('div')
  hdr.className = 'latm-popover-header latm-popover-header-row'
  const hdrTitle = doc.createElement('span')
  hdrTitle.textContent = 'Filter Tasks'
  const clearAll = doc.createElement('button')
  clearAll.type = 'button'
  clearAll.className = 'latm-link-btn forbid-edit'
  clearAll.textContent = 'Clear all'
  clearAll.addEventListener('click', () => {
    clearTaskFieldFilters(state.filter)
    opts.onChanged()
    opts.close()
  })
  hdr.append(hdrTitle, clearAll)
  pop.appendChild(hdr)

  const body = doc.createElement('div')
  body.className = 'latm-hub-pop-body'

  if (!opts.hideProjects) body.appendChild(createProjectFilterSection(ctx, state, opts.onChanged))

  // 1. Priority section
  const prioSec = doc.createElement('div')
  prioSec.className = 'latm-hub-pop-section'
  const prioTitle = doc.createElement('div')
  prioTitle.className = 'latm-hub-pop-label'
  prioTitle.textContent = 'Priority'
  prioSec.appendChild(prioTitle)

  const prioWrap = doc.createElement('div')
  prioWrap.className = 'latm-hub-pop-pills'
  for (const p of [...PRIORITY_ORDER, 'None' as const]) {
    const active = state.filter.priorities.includes(p)
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
    btn.appendChild(createPriorityIcon(doc, p === 'None' ? null : p, 11))
    const txt = doc.createElement('span')
    txt.textContent = p
    btn.appendChild(txt)
    btn.addEventListener('click', () => {
      state.filter.priorities = toggleInArray(state.filter.priorities, p)
      opts.onChanged()
      opts.rerender()
    })
    prioWrap.appendChild(btn)
  }
  prioSec.appendChild(prioWrap)
  body.appendChild(prioSec)

  // 2. Status Group section
  const sgSec = doc.createElement('div')
  sgSec.className = 'latm-hub-pop-section'
  const sgTitle = doc.createElement('div')
  sgTitle.className = 'latm-hub-pop-label'
  sgTitle.textContent = 'Status Group'
  sgSec.appendChild(sgTitle)

  const sgWrap = doc.createElement('div')
  sgWrap.className = 'latm-hub-pop-pills'
  for (const grp of SETTINGS_STATUS_GROUP_ORDER) {
    const active = state.filter.statusGroups.includes(grp.id)
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-filter-group', grp.id)
    btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
    btn.textContent = grp.name
    btn.addEventListener('click', () => {
      state.filter.statusGroups = toggleInArray(state.filter.statusGroups, grp.id)
      opts.onChanged()
      opts.rerender()
    })
    sgWrap.appendChild(btn)
  }
  sgSec.appendChild(sgWrap)
  body.appendChild(sgSec)

  // 3. Status section
  const stSec = doc.createElement('div')
  stSec.className = 'latm-hub-pop-section'
  const stTitle = doc.createElement('div')
  stTitle.className = 'latm-hub-pop-label'
  stTitle.textContent = 'Status'
  stSec.appendChild(stTitle)

  const stWrap = doc.createElement('div')
  stWrap.className = 'latm-hub-pop-pills'
  for (const st of orderStatusesByGroup(settings.taskStatuses)) {
    const active = state.filter.statuses.includes(st.name)
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
    btn.appendChild(createStatusIcon(doc, st.icon, st.color, 12))
    const txt = doc.createElement('span')
    txt.textContent = st.name
    btn.appendChild(txt)
    btn.addEventListener('click', () => {
      state.filter.statuses = toggleInArray(state.filter.statuses, st.name)
      opts.onChanged()
      opts.rerender()
    })
    stWrap.appendChild(btn)
  }
  stSec.appendChild(stWrap)
  body.appendChild(stSec)

  // 4. Due Date section
  const dueSec = doc.createElement('div')
  dueSec.className = 'latm-hub-pop-section'
  const dueTitle = doc.createElement('div')
  dueTitle.className = 'latm-hub-pop-label'
  dueTitle.textContent = 'Due Date'
  dueSec.appendChild(dueTitle)

  const dueWrap = doc.createElement('div')
  dueWrap.className = 'latm-hub-pop-pills'
  const dueOpts: Array<[DueFilter, string]> = [
    ['overdue', 'Overdue'],
    ['today', 'Today'],
    ['upcoming', 'Upcoming'],
    ['none', 'No Due Date'],
  ]
  for (const [val, label] of dueOpts) {
    const active = state.filter.dueStates.includes(val)
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
    btn.textContent = label
    btn.addEventListener('click', () => {
      state.filter.dueStates = toggleInArray(state.filter.dueStates, val)
      opts.onChanged()
      opts.rerender()
    })
    dueWrap.appendChild(btn)
  }
  dueSec.appendChild(dueWrap)
  body.appendChild(dueSec)

  // 5. Labels section (when labels exist)
  const allLabels = Array.from(store.allLabels).sort((a, b) => a.localeCompare(b))
  if (allLabels.length > 0) {
    const lblSec = doc.createElement('div')
    lblSec.className = 'latm-hub-pop-section'
    const lblTitle = doc.createElement('div')
    lblTitle.className = 'latm-hub-pop-label'
    lblTitle.textContent = 'Labels'
    lblSec.appendChild(lblTitle)

    const lblWrap = doc.createElement('div')
    lblWrap.className = 'latm-hub-pop-pills'
    for (const lb of allLabels) {
      const active = state.filter.labels.includes(lb)
      const color = getLabelColor(lb, settings.labelColors)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-pop-pill forbid-edit ${active ? 'latm-pop-pill-active' : ''}`
      const dot = doc.createElement('span')
      dot.className = 'latm-dot'
      dot.style.backgroundColor = color
      const txt = doc.createElement('span')
      txt.textContent = lb
      btn.append(dot, txt)
      btn.addEventListener('click', () => {
        state.filter.labels = toggleInArray(state.filter.labels, lb)
        opts.onChanged()
        opts.rerender()
      })
      lblWrap.appendChild(btn)
    }
    lblSec.appendChild(lblWrap)
    body.appendChild(lblSec)
  }

  // 6. Custom property sections (F1.2)
  appendCustomPropertyFilterSections(doc, body, {
    defs: settings.customProperties,
    entityType: 'task',
    entities: store.getAllTasks(),
    filter: state.filter,
    onToggled: () => {
      opts.onChanged()
      opts.rerender()
    },
  })

  pop.appendChild(body)
  restoreScroll()
}

function createProjectFilterSection(
  ctx: UiContext,
  state: Pick<TaskViewControlState, 'filter'>,
  onChanged: () => void
): HTMLElement {
  const { doc, store } = ctx
  const projSec = doc.createElement('div')
  projSec.className = 'latm-hub-pop-section'
  const projTitle = doc.createElement('div')
  projTitle.className = 'latm-hub-pop-label'
  projTitle.textContent = 'Project'
  projSec.appendChild(projTitle)

  const projList = doc.createElement('div')
  projList.className = 'latm-hub-pop-checks'
  for (const proj of store.getAllProjects()) {
    const lbl = doc.createElement('label')
    lbl.className = 'latm-hub-pop-check-row'
    const chk = doc.createElement('input')
    chk.type = 'checkbox'
    // Store the immutable ticket ID (not the renameable page name).
    const isThisProject = (entry: string) => entry.toUpperCase() === proj.ticketId
    chk.checked = state.filter.projects.some(isThisProject)
    chk.addEventListener('change', () => {
      const rest = state.filter.projects.filter((entry) => !isThisProject(entry))
      state.filter.projects = chk.checked ? [...rest, proj.ticketId] : rest
      onChanged()
    })
    const idSpan = createTicketColumn(doc, proj.ticketId)
    const nameSpan = doc.createElement('span')
    nameSpan.className = 'latm-truncate'
    nameSpan.textContent = proj.title
    lbl.append(chk, idSpan, nameSpan)
    projList.appendChild(lbl)
  }

  const unLbl = doc.createElement('label')
  unLbl.className = 'latm-hub-pop-check-row'
  const unChk = doc.createElement('input')
  unChk.type = 'checkbox'
  unChk.checked = state.filter.projects.includes('__unassigned__')
  unChk.addEventListener('change', () => {
    state.filter.projects = toggleInArray(state.filter.projects, '__unassigned__')
    onChanged()
  })
  const unTxt = doc.createElement('span')
  unTxt.textContent = 'No Project (Standalone)'
  unLbl.append(unChk, unTxt)
  projList.appendChild(unLbl)
  syncTicketColumnWidth(projList)
  projSec.appendChild(projList)
  return projSec
}

export interface TaskDisplayPopoverOptions {
  groupChoices: ReadonlyArray<readonly [HubGroupBy, string]>
  onChanged: () => void
  /** The sort changed; runs before `onChanged`. */
  onSortChanged?: () => void
  /** A layout or grouping was picked; runs after `onChanged` (close the popover, or render it again). */
  onChoice: () => void
  /** Renders the popover again, after a sort change. */
  rerender: () => void
  /** Offers the Calendar and Timeline layouts: everywhere but the compact Hub, which has only Lists. */
  hasDateLayouts: boolean
}

/** (Re)fills `pop` with the Display popover's header and sections, keeping its scroll position. */
export function renderTaskDisplayPopover(
  pop: HTMLElement,
  ctx: UiContext,
  state: TaskViewControlState,
  opts: TaskDisplayPopoverOptions
): void {
  const { doc } = ctx
  const restoreScroll = keepPopoverScroll(pop)
  pop.textContent = ''
  const hdr = doc.createElement('div')
  hdr.className = 'latm-popover-header'
  hdr.textContent = 'Display Options'
  pop.appendChild(hdr)

  const body = doc.createElement('div')
  body.className = 'latm-hub-pop-body'

  const layoutSec = doc.createElement('div')
  layoutSec.className = 'latm-hub-pop-section'
  const layoutLbl = doc.createElement('div')
  layoutLbl.className = 'latm-hub-pop-label'
  layoutLbl.textContent = 'Layout'
  layoutSec.appendChild(layoutLbl)

  const layoutGrid = doc.createElement('div')
  layoutGrid.className = 'latm-pop-grid-2'
  const activeTaskLayout = toShownLayout(normalizeTaskViewMode(state.taskViewMode), opts.hasDateLayouts)
  for (const [val, label] of [
    ['list', 'List'],
    ['table', 'Table'],
    ...(opts.hasDateLayouts
      ? ([
          ['calendar', 'Calendar'],
          ['timeline', 'Timeline'],
        ] as const)
      : []),
  ] as const) {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-task-layout-opt', val)
    btn.className = `latm-pop-grid-btn forbid-edit ${activeTaskLayout === val ? 'latm-pop-grid-btn-active' : ''}`
    btn.textContent = label
    btn.addEventListener('click', () => {
      // The layout shown already: a compact Calendar or Timeline drawn as List stays stored.
      if (activeTaskLayout !== val) state.taskViewMode = val
      opts.onChanged()
      opts.onChoice()
    })
    layoutGrid.appendChild(btn)
  }
  layoutSec.appendChild(layoutGrid)
  body.appendChild(layoutSec)

  const groupSec = doc.createElement('div')
  groupSec.className = 'latm-hub-pop-section'
  const groupLbl = doc.createElement('div')
  groupLbl.className = 'latm-hub-pop-label'
  groupLbl.textContent = 'Group by'
  groupSec.appendChild(groupLbl)

  const grid = doc.createElement('div')
  grid.className = 'latm-pop-grid-2'
  for (const [val, label] of opts.groupChoices) {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-group-opt', val)
    btn.className = `latm-pop-grid-btn forbid-edit ${state.filter.groupBy === val ? 'latm-pop-grid-btn-active' : ''}`
    btn.textContent = label
    btn.addEventListener('click', () => {
      state.filter.groupBy = val
      opts.onChanged()
      opts.onChoice()
    })
    grid.appendChild(btn)
  }
  groupSec.appendChild(grid)
  body.appendChild(groupSec)

  const commitSortChange = (nextSortBy: TaskSortBy, nextSortDir: SortDirection) => {
    state.filter.sortBy = nextSortBy
    state.filter.sortDir = nextSortDir
    opts.onSortChanged?.()
    opts.onChanged()
    opts.rerender()
  }

  body.appendChild(
    renderSortOptionsSection(doc, {
      sortBy: state.filter.sortBy,
      sortDir: state.filter.sortDir,
      options: withCustomPropertySortOptions(TASK_SORT_OPTIONS, ctx.store.settings.customProperties, 'task'),
      onSelectSortBy: (nextSortBy) => {
        const nextDir = nextSortBy === 'custom' ? 'asc' : state.filter.sortDir
        commitSortChange(nextSortBy, nextDir)
      },
      onSelectSortDir: (nextDir) => {
        commitSortChange(state.filter.sortBy, nextDir)
      },
      onRemoveSort: () => {
        commitSortChange('custom', 'asc')
      },
    })
  )

  const subSec = doc.createElement('div')
  subSec.className = 'latm-hub-pop-section'
  const subLbl = doc.createElement('div')
  subLbl.className = 'latm-hub-pop-label'
  subLbl.textContent = 'Subtasks'
  subSec.appendChild(subLbl)

  const subGrid = doc.createElement('div')
  subGrid.className = 'latm-pop-grid-2'
  subGrid.setAttribute('role', 'group')
  subGrid.setAttribute('aria-label', 'Subtasks')
  // Updated in place: rendering the popover again would drop keyboard focus from the picked button.
  const syncSubtaskButtons: Array<() => void> = []
  for (const [val, label, nested] of [
    ['nested', 'Nested', true],
    ['flat', 'Flat', false],
  ] as const) {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-subtasks-opt', val)
    btn.className = 'latm-pop-grid-btn forbid-edit'
    btn.textContent = label
    const sync = () => {
      const active = state.showSubtasks === nested
      btn.setAttribute('aria-pressed', String(active))
      btn.classList.toggle('latm-pop-grid-btn-active', active)
    }
    sync()
    syncSubtaskButtons.push(sync)
    btn.addEventListener('click', () => {
      if (state.showSubtasks === nested) return
      state.showSubtasks = nested
      for (const syncButton of syncSubtaskButtons) syncButton()
      opts.onChanged()
    })
    subGrid.appendChild(btn)
  }
  subSec.appendChild(subGrid)
  body.appendChild(subSec)

  const closedSubRow = doc.createElement('label')
  closedSubRow.className = 'latm-pop-toggle-row'
  const closedSubTxt = doc.createElement('span')
  closedSubTxt.textContent = 'Show Closed sub-tasks'
  const closedSubChk = doc.createElement('input')
  closedSubChk.type = 'checkbox'
  closedSubChk.setAttribute('data-latm-show-closed-subtasks', 'true')
  closedSubChk.checked = state.showClosedSubtasks === true
  closedSubChk.addEventListener('change', () => {
    state.showClosedSubtasks = closedSubChk.checked
    opts.onChanged()
  })
  closedSubRow.append(closedSubTxt, closedSubChk)
  body.appendChild(closedSubRow)

  pop.appendChild(body)
  restoreScroll()
}
