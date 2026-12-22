import {
  customPropertySortBy,
  getCustomPropertyDefsFor,
  getCustomPropertySortLabel,
} from '../model/customProperties'
import { buildFilteredTaskTree } from '../model/hierarchy'
import { groupFilteredTaskTree, planCustomOrderMove } from '../model/query'
import type {
  CustomPropertyDef,
  EntityType,
  GraphState,
  HubGroupBy,
  ProjectRecord,
  ProjectSortBy,
  SortDirection,
  TaskRecord,
  TaskSortBy,
} from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { CUSTOM_PROPERTY_TYPE_ICONS } from './customPropertyFields'
import { applyTaskDropMutations, type ReorderTasksRequest } from './groupedList'
import { createUiIcon, type UiIconName } from './icons'
import { openRemoveSortConfirmModal } from './modals'
import type { ProjectReorderRequest } from './projectReorder'

export const TASK_SORT_OPTIONS: ReadonlyArray<{
  value: Exclude<TaskSortBy, 'custom'>
  label: string
  icon: UiIconName
}> = [
  { value: 'id', label: 'ID', icon: 'hash' },
  { value: 'status', label: 'Status', icon: 'status' },
  { value: 'priority', label: 'Priority', icon: 'flag' },
  { value: 'due', label: 'Due', icon: 'calendar' },
  { value: 'scheduled', label: 'Scheduled', icon: 'clock' },
  { value: 'created', label: 'Created Time', icon: 'clock' },
  { value: 'edited', label: 'Edited Time', icon: 'pencil' },
  { value: 'statusChanged', label: 'Status Changed Time', icon: 'refresh' },
  { value: 'name', label: 'Name', icon: 'text' },
]

export const PROJECT_SORT_OPTIONS: ReadonlyArray<{
  value: Exclude<ProjectSortBy, 'default'>
  label: string
  icon: UiIconName
}> = [
  { value: 'id', label: 'ID', icon: 'hash' },
  { value: 'status', label: 'Status', icon: 'status' },
  { value: 'priority', label: 'Priority', icon: 'flag' },
  { value: 'targetDate', label: 'Target Date', icon: 'calendar' },
  { value: 'startDate', label: 'Start Date', icon: 'clock' },
  { value: 'created', label: 'Created Time', icon: 'clock' },
  { value: 'edited', label: 'Edited Time', icon: 'pencil' },
  { value: 'statusChanged', label: 'Status Changed Time', icon: 'refresh' },
  { value: 'name', label: 'Name', icon: 'text' },
]

/** `base` plus one `prop:<key>` option per custom property that applies to `entityType` (F1.2). */
export function withCustomPropertySortOptions<TSort extends string>(
  base: ReadonlyArray<{ value: TSort; label: string; icon: UiIconName }>,
  defs: readonly CustomPropertyDef[] | undefined,
  entityType: EntityType
): Array<{ value: TSort | ReturnType<typeof customPropertySortBy>; label: string; icon: UiIconName }> {
  return [
    ...base,
    ...getCustomPropertyDefsFor(defs, entityType).map((def) => ({
      value: customPropertySortBy(def.key),
      label: def.label,
      icon: CUSTOM_PROPERTY_TYPE_ICONS[def.type],
    })),
  ]
}

/** Sort option label; `prop:<key>` sorts use the definition's label (`defs`), else the key. */
export function getSortOptionLabel(
  sortBy: TaskSortBy | ProjectSortBy,
  defs?: readonly CustomPropertyDef[]
): string {
  if (sortBy === 'custom' || sortBy === 'default') return 'Manual'
  const propLabel = getCustomPropertySortLabel(sortBy, defs)
  if (propLabel !== null) return propLabel
  return (
    TASK_SORT_OPTIONS.find((o) => o.value === sortBy)?.label ??
    PROJECT_SORT_OPTIONS.find((o) => o.value === sortBy)?.label ??
    sortBy
  )
}

export function formatSortChipLabel(
  sortBy: TaskSortBy | ProjectSortBy,
  sortDir: SortDirection,
  defs?: readonly CustomPropertyDef[]
): string {
  const label = getSortOptionLabel(sortBy, defs)
  if (sortBy === 'custom' || sortBy === 'default') return label
  return `${label} ${sortDir === 'desc' ? '↓' : '↑'}`
}

/** Saves a `[[Tasks]]` graph-state patch through `ctx.saveGraphState` (Hub hook) or the store. */
export function persistGraphStatePatch(
  ctx: Pick<UiContext, 'store' | 'saveGraphState'>,
  patch: Partial<GraphState>,
  opts?: { persist?: boolean; notify?: boolean }
): void {
  if (ctx.saveGraphState) {
    ctx.saveGraphState(patch, opts)
    return
  }
  ctx.store.updateGraphState(patch, opts)
}

export function renderSortOptionsSection<TSort extends string = TaskSortBy>(
  doc: Document,
  opts: {
    sortBy: TSort
    sortDir: SortDirection
    options?: ReadonlyArray<{ value: TSort; label: string; icon: UiIconName }>
    defaultValue?: TSort
    onSelectSortBy: (next: TSort) => void
    onSelectSortDir: (next: SortDirection) => void
    onRemoveSort: () => void
  }
): HTMLDivElement {
  const sortOptions =
    opts.options ??
    (TASK_SORT_OPTIONS as unknown as ReadonlyArray<{
      value: TSort
      label: string
      icon: UiIconName
    }>)
  const defaultValue = opts.defaultValue ?? ('custom' as TSort)
  const sec = doc.createElement('div')
  sec.className = 'latm-hub-pop-section'

  const hdr = doc.createElement('div')
  hdr.className = 'latm-sort-section-header'
  const lbl = doc.createElement('div')
  lbl.className = 'latm-hub-pop-label'
  lbl.textContent = 'Sort by'
  hdr.appendChild(lbl)

  if (opts.sortBy !== defaultValue) {
    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'latm-link-btn forbid-edit'
    clearBtn.setAttribute('data-latm-remove-sort-btn', 'true')
    clearBtn.textContent = 'Remove sort'
    clearBtn.addEventListener('click', () => {
      opts.onRemoveSort()
    })
    hdr.appendChild(clearBtn)
  }
  sec.appendChild(hdr)

  const list = doc.createElement('div')
  list.className = 'latm-sort-list'
  for (const item of sortOptions) {
    const isActive = opts.sortBy === item.value
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.setAttribute('data-latm-sort-opt', item.value)
    btn.setAttribute('aria-pressed', String(isActive))
    btn.className = `latm-sort-item forbid-edit ${isActive ? 'latm-sort-item-active' : ''}`

    const left = doc.createElement('span')
    left.className = 'latm-sort-item-left'
    left.appendChild(createUiIcon(doc, item.icon, 13))
    const txt = doc.createElement('span')
    txt.textContent = item.label
    left.appendChild(txt)
    btn.appendChild(left)

    if (isActive) {
      btn.appendChild(createUiIcon(doc, 'check', 12))
    }

    btn.addEventListener('click', () => {
      if (isActive) {
        opts.onRemoveSort()
      } else {
        opts.onSelectSortBy(item.value)
      }
    })
    list.appendChild(btn)
  }
  sec.appendChild(list)

  if (opts.sortBy !== defaultValue) {
    const dirRow = doc.createElement('div')
    dirRow.className = 'latm-sort-dir-row'
    for (const [dir, label, icon] of [
      ['asc', 'Ascending', 'arrowUp'],
      ['desc', 'Descending', 'arrowDown'],
    ] as const) {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-latm-sort-dir', dir)
      btn.className = `latm-sort-dir-btn forbid-edit ${opts.sortDir === dir ? 'latm-sort-dir-btn-active' : ''}`
      btn.appendChild(createUiIcon(doc, icon, 12))
      const txt = doc.createElement('span')
      txt.textContent = label
      btn.appendChild(txt)
      btn.addEventListener('click', () => {
        opts.onSelectSortDir(dir)
      })
      dirRow.appendChild(btn)
    }
    sec.appendChild(dirRow)
  }

  return sec
}

/**
 * Shared drop handler of the Tasks Hub, Project Header and Task Header (subtasks) lists.
 *
 * - Non-custom sort: a cross-group / re-parenting drop applies only its property or parent
 *   change; a plain reorder asks to remove the sort (`onApplyCustomSort` then switches the
 *   view to `custom`, persisting only `sortBy`/`sortDir`) and selects the dragged tasks.
 * - Custom sort: plans the drop against the visible siblings at the drop point
 *   (`planCustomOrderMove`) and writes only the changed tasks' Block 1 ranks via
 *   `mutations.updateTaskOrders` (applied in memory first), after any cross-group / parent change.
 *   Custom order is global: `[[Tasks]]` is never written by a reorder.
 *
 * Returns the write (already wrapped in `reportFailure`) so callers/tests can await it.
 */
export function handleTaskListReorder(opts: {
  ctx: UiContext
  groupBy: HubGroupBy
  sortBy: TaskSortBy
  sortDir: SortDirection
  visibleTasks: TaskRecord[]
  /** Direct matches among visibleTasks (see GroupedListOptions.primaryLowerNames). */
  primaryLowerNames?: ReadonlySet<string>
  projects: ProjectRecord[]
  search?: string
  showSubtasks: boolean
  hideUnassignedIfEmpty?: boolean
  collapsedGroups: ReadonlySet<string>
  expandedSubtasks?: Set<string>
  rootParentTaskName?: string | null
  req: ReorderTasksRequest
  selectedTasks: Set<string>
  selectionAnchor: { current: string | null }
  /** Switch the view to custom sort (persist `{ sortBy: 'custom', sortDir }` only). */
  onApplyCustomSort: () => void
}): Promise<void> {
  const { ctx, req } = opts
  const dropMutations = () =>
    applyTaskDropMutations(ctx, req, opts.groupBy, {
      expandedSubtasks: opts.expandedSubtasks,
      rootParentTaskName: opts.rootParentTaskName,
    })

  // Cross-group or hierarchy drop while non-custom sorted: apply property/parent change without removing sort
  if ((req.isCrossGroup || req.isParentChange) && opts.sortBy !== 'custom') {
    const work = dropMutations()
    reportFailure(ctx, work)
    return work.catch(() => undefined)
  }

  // Reorder attempt while non-custom sorted: prompt to remove sorting and select dragged task(s)
  if (opts.sortBy !== 'custom') {
    promptRemoveSortForReorder(ctx, opts, req.draggedTaskNames.map((n) => n.toLowerCase()), opts.selectedTasks)
    return Promise.resolve()
  }

  // Custom sort mode: siblings at the drop point, as renderGroupedList shows them
  // (filtered-out ancestors stay as context rows).
  const filteredTree = buildFilteredTaskTree(opts.visibleTasks, ctx.store.tasksByLower, {
    includeContext: opts.showSubtasks,
    rootParentLowerName: opts.rootParentTaskName?.toLowerCase() ?? null,
    primaryLowerNames: opts.primaryLowerNames,
  })
  const childrenByParent = filteredTree.subtaskIndex.childrenByParent
  const groups = groupFilteredTaskTree(filteredTree, {
    groupBy: opts.groupBy,
    projects: opts.projects,
    settings: ctx.store.settings,
    search: opts.search,
    includeEmptyGroups: false,
    hideUnassignedIfEmpty: opts.hideUnassignedIfEmpty,
  })
  const groupRoots =
    groups.find((g) => g.key === req.targetGroup.key)?.tasks ?? req.targetGroup.tasks

  const displayIndex = new Map(opts.visibleTasks.map((t, i) => [t.lowerName, i] as const))
  const moved = req.draggedTaskNames
    .map((name) => ctx.store.getTask(name))
    .filter((t): t is TaskRecord => Boolean(t))
    .sort(
      (a, b) =>
        (displayIndex.get(a.lowerName) ?? Number.MAX_SAFE_INTEGER) -
        (displayIndex.get(b.lowerName) ?? Number.MAX_SAFE_INTEGER)
    )

  const rootLower = (opts.rootParentTaskName ?? '').toLowerCase()
  let siblings: readonly TaskRecord[] = groupRoots
  let targetTicketId: string | null = null
  let position: 'before' | 'after' = 'after'
  const targetTask = req.targetTaskName ? ctx.store.getTask(req.targetTaskName) : undefined
  if (req.position === 'inside' && targetTask) {
    // Dropped onto a task: becomes its last child.
    siblings = childrenByParent.get(targetTask.lowerName) ?? []
  } else {
    const parentLower = req.targetParentName?.toLowerCase() ?? null
    if (parentLower && parentLower !== rootLower && childrenByParent.has(parentLower)) {
      siblings = childrenByParent.get(parentLower) ?? []
    }
    targetTicketId = targetTask?.ticketId ?? null
    position = req.position === 'before' ? 'before' : 'after'
  }

  const updates = planCustomOrderMove({
    siblings,
    moved,
    targetTicketId,
    position,
    sortDir: opts.sortDir,
    allTasks: ctx.store.getAllTasks(),
  })

  if (
    req.expandTargetParent &&
    req.targetParentName &&
    opts.expandedSubtasks &&
    req.targetParentName.toLowerCase() !== rootLower
  ) {
    opts.expandedSubtasks.add(req.targetParentName.toLowerCase())
  }

  // Sequential, never concurrent: both patch the moved task's Block 1, and two concurrent
  // read-patch-write cycles would drop one property. The property / parent change starts
  // synchronously; a plain reorder re-renders as soon as `updateTaskOrders` puts the new
  // ranks in memory, before its page writes, so the drop lands without waiting on Logseq.
  // Not one store batch, which would hold that re-render until every write finished.
  const work = (async () => {
    if (req.isCrossGroup || req.isParentChange) await dropMutations()
    await ctx.mutations.updateTaskOrders(updates)
  })()
  reportFailure(ctx, work)
  return work.catch(() => undefined)
}

/**
 * A reorder attempt on a sorted list: asks to remove the sort, then selects the dragged items
 * (lower names) and switches the view to manual order via `onApplyCustomSort`.
 */
function promptRemoveSortForReorder(
  ctx: UiContext,
  opts: {
    sortBy: TaskSortBy | ProjectSortBy
    sortDir: SortDirection
    selectionAnchor: { current: string | null }
    onApplyCustomSort: () => void
  },
  draggedLowerNames: readonly string[],
  selected: Set<string>
): void {
  openRemoveSortConfirmModal(ctx, {
    sortLabel: formatSortChipLabel(opts.sortBy, opts.sortDir, ctx.store.settings.customProperties),
    onRemove: () => {
      for (const name of draggedLowerNames) selected.add(name)
      if (draggedLowerNames.length > 0) opts.selectionAnchor.current = draggedLowerNames[0]
      opts.onApplyCustomSort()
    },
  })
}

/**
 * Projects pane drop (F1.4), like `handleTaskListReorder` without groups or hierarchy: a sorted
 * pane asks to switch to manual order first; manual order writes only the changed projects'
 * Block 1 ranks (`mutations.updateProjectOrders`), never `[[Tasks]]`.
 */
export function handleProjectListReorder(opts: {
  ctx: UiContext
  sortBy: ProjectSortBy
  sortDir: SortDirection
  req: ProjectReorderRequest
  selectedProjects: Set<string>
  selectionAnchor: { current: string | null }
  /** Switch the pane to manual sort (persist `{ sortBy: 'default', sortDir: 'asc' }`). */
  onApplyCustomSort: () => void
}): Promise<void> {
  const { ctx, req } = opts
  if (opts.sortBy !== 'default') {
    promptRemoveSortForReorder(ctx, opts, req.moved.map((p) => p.lowerName), opts.selectedProjects)
    return Promise.resolve()
  }
  const updates = planCustomOrderMove({
    siblings: req.siblings,
    moved: req.moved,
    targetTicketId: req.targetTicketId,
    position: req.position,
    sortDir: opts.sortDir,
    allTasks: ctx.store.projectsByLower.values(),
  })
  const work = ctx.mutations.updateProjectOrders(updates)
  reportFailure(ctx, work)
  return work.catch(() => undefined)
}
