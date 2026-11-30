import { buildFilteredTaskTree } from '../model/hierarchy'
import {
  groupFilteredTaskTree,
  materializeManualOrder,
  reorderManualOrder,
} from '../model/query'
import type {
  GraphState,
  HubGroupBy,
  ProjectRecord,
  ProjectSortBy,
  SortDirection,
  TaskRecord,
  TaskSortBy,
} from '../model/types'
import type { UiContext } from './context'
import { applyTaskDropMutations, type ReorderTasksRequest } from './groupedList'
import { createUiIcon, type UiIconName } from './icons'
import { openRemoveSortConfirmModal } from './modals'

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

export function getSortOptionLabel(sortBy: TaskSortBy | ProjectSortBy): string {
  if (sortBy === 'custom') return 'Manual'
  if (sortBy === 'default') return 'Default'
  return (
    TASK_SORT_OPTIONS.find((o) => o.value === sortBy)?.label ??
    PROJECT_SORT_OPTIONS.find((o) => o.value === sortBy)?.label ??
    sortBy
  )
}

export function formatSortChipLabel(
  sortBy: TaskSortBy | ProjectSortBy,
  sortDir: SortDirection
): string {
  const label = getSortOptionLabel(sortBy)
  if (sortBy === 'custom' || sortBy === 'default') return label
  return `${label} ${sortDir === 'desc' ? '↓' : '↑'}`
}

export function persistGraphStatePatch(
  ctx: UiContext,
  patch: Partial<GraphState>,
  opts?: { persist?: boolean; notify?: boolean }
): void {
  if (ctx.saveGraphState) {
    ctx.saveGraphState(patch, opts)
    return
  }
  if (typeof ctx.store.updateGraphState === 'function') {
    ctx.store.updateGraphState(patch, opts)
    return
  }
  if (patch.savedViews && ctx.saveSavedViews) {
    ctx.saveSavedViews(patch.savedViews)
    return
  }
  if (opts?.notify === false) {
    ctx.store.settings = { ...ctx.store.settings, ...patch }
    return
  }
  ctx.store.updateSettings({ ...ctx.store.settings, ...patch })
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

export function handleTaskListReorder(opts: {
  ctx: UiContext
  groupBy: HubGroupBy
  sortBy: TaskSortBy
  sortDir: SortDirection
  manualOrder: readonly string[]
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
  onApplyCustomSort: (materializedOrder: string[]) => void
  onUpdateManualOrder: (nextOrder: string[]) => void
}): void {
  const { ctx, req } = opts
  const settings = ctx.store.settings
  // Mirror renderGroupedList: filtered-out ancestors stay as context rows (always expanded)
  const filteredTree = buildFilteredTaskTree(opts.visibleTasks, ctx.store.tasksByLower, {
    includeContext: opts.showSubtasks,
    rootParentLowerName: opts.rootParentTaskName?.toLowerCase() ?? null,
    primaryLowerNames: opts.primaryLowerNames,
  })
  const subtaskIndex = filteredTree.subtaskIndex

  const groups = groupFilteredTaskTree(filteredTree, {
    groupBy: opts.groupBy,
    projects: opts.projects,
    settings,
    search: opts.search,
    includeEmptyGroups: false,
    hideUnassignedIfEmpty: opts.hideUnassignedIfEmpty,
  })

  const collectTreeIds = (tasks: readonly TaskRecord[], out: string[]) => {
    for (const t of tasks) {
      out.push(t.ticketId)
      if (
        opts.showSubtasks &&
        (filteredTree.forcedExpandedLowerNames.has(t.lowerName) ||
          opts.expandedSubtasks?.has(t.lowerName))
      ) {
        const children = subtaskIndex.childrenByParent.get(t.lowerName) ?? []
        if (children.length > 0) {
          collectTreeIds(children, out)
        }
      }
    }
  }

  const visibleTicketIds: string[] = []
  for (const g of groups) {
    if (opts.collapsedGroups.has(g.key)) continue
    collectTreeIds(g.tasks, visibleTicketIds)
  }

  const validTicketIds = new Set(
    ctx.store.getAllTasks().map((t) => t.ticketId.trim().toUpperCase())
  )

  // Cross-group or hierarchy drop while non-custom sorted: apply property/parent change without removing sort
  if ((req.isCrossGroup || req.isParentChange) && opts.sortBy !== 'custom') {
    void applyTaskDropMutations(ctx, req, opts.groupBy, {
      expandedSubtasks: opts.expandedSubtasks,
      rootParentTaskName: opts.rootParentTaskName,
    })
    return
  }

  // Reorder attempt while non-custom sorted: prompt to remove sorting and select dragged task(s)
  if (opts.sortBy !== 'custom') {
    openRemoveSortConfirmModal(ctx, {
      sortLabel: formatSortChipLabel(opts.sortBy, opts.sortDir),
      onRemove: () => {
        const materialized = materializeManualOrder(
          visibleTicketIds,
          opts.manualOrder,
          validTicketIds
        )
        for (const name of req.draggedTaskNames) {
          opts.selectedTasks.add(name.toLowerCase())
        }
        if (req.draggedTaskNames.length > 0) {
          opts.selectionAnchor.current = req.draggedTaskNames[0].toLowerCase()
        }
        opts.onApplyCustomSort(materialized)
      },
    })
    return
  }

  // Custom sort mode: apply reorder immediately (and cross-group / parent change if needed)
  const movedTicketIds: string[] = []
  const movedLowerSet = new Set<string>()
  for (const name of req.draggedTaskNames) {
    const t = ctx.store.getTask(name)
    if (t) {
      movedTicketIds.push(t.ticketId)
      movedLowerSet.add(t.lowerName)
    }
  }

  let reorderTargetId: string | null = req.targetTaskName
    ? ctx.store.getTask(req.targetTaskName)?.ticketId ?? null
    : null
  let reorderPosition: 'before' | 'after' = req.position === 'inside' ? 'after' : req.position

  if (req.position === 'inside' && req.targetTaskName) {
    const targetTask = ctx.store.getTask(req.targetTaskName)
    if (targetTask) {
      const directChildren = (subtaskIndex.childrenByParent.get(targetTask.lowerName) ?? []).filter(
        (c) => !movedLowerSet.has(c.lowerName)
      )
      reorderTargetId =
        directChildren.length > 0
          ? directChildren[directChildren.length - 1].ticketId
          : targetTask.ticketId
      reorderPosition = 'after'
    }
  }

  const targetGroupVisibleIds: string[] = []
  collectTreeIds(req.targetGroup.tasks, targetGroupVisibleIds)

  const nextOrder = reorderManualOrder({
    visibleTicketIds,
    existingOrder: opts.manualOrder,
    movedTicketIds,
    targetTicketId: reorderTargetId,
    position: reorderPosition,
    targetGroupVisibleIds,
    validTicketIds,
  })

  if (
    req.targetParentName &&
    opts.expandedSubtasks &&
    req.targetParentName.toLowerCase() !== (opts.rootParentTaskName ?? '').toLowerCase()
  ) {
    opts.expandedSubtasks.add(req.targetParentName.toLowerCase())
  }

  opts.onUpdateManualOrder(nextOrder)
  if (req.isCrossGroup || req.isParentChange) {
    void applyTaskDropMutations(ctx, req, opts.groupBy, {
      expandedSubtasks: opts.expandedSubtasks,
      rootParentTaskName: opts.rootParentTaskName,
    })
  }
}
