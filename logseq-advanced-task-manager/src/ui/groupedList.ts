import {
  formatShortDateDisplay,
  formatShortTimestampDisplay,
  isDateOverdue,
} from '../model/dates'
import { formatTableBadgeLabel } from '../model/views'
import {
  buildFilteredTaskTree,
  buildProjectProgressMap,
  buildSubtaskIndex,
  buildSubtaskProgressMap,
  collectForbiddenDropTargets,
  filterEffectiveMovedTasks,
  getProgressFromMap,
  type ProgressStats,
  wouldCreateCycle,
} from '../model/hierarchy'
import { countMatchingGroupTasks, groupFilteredTaskTree } from '../model/query'
import type {
  HubGroupBy,
  Priority,
  ProjectRecord,
  TaskGroup,
  TaskRecord,
  TaskSortBy,
  TaskViewMode,
} from '../model/types'
import {
  getLabelColor,
  getPrimaryStatusForGroup,
  isStatusClosed,
  PRIORITY_COLORS,
  resolveStatusDefinition,
  resolveStatusGroup,
} from '../model/workflows'
import { reportFailure } from '../reportFailure'
import type { TaskUpdatedChange } from '../data/store'
import type { UiContext } from './context'
import { openDatePicker } from './datePicker'
import { asHostElement } from './dom'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { createInlineTitleArea } from './inlineTitleCell'
import { openConfirmDeleteModal } from './modals'
import { PageAutocompleteController } from './pageAutocomplete'
import {
  createProjectInline,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
  liveEntityLabels,
} from './pickers'
import { labelColorSaver } from './labelColorPalette'
import { stopEvents, toAnchorRect } from './popoverPosition'
import { SelectionController } from './selectionController'
import {
  applyRowHeights,
  captureRowLayout,
  copyRowIntrinsicSize,
  restoreScrollAnchor,
} from './rowLayout'
import { createTicketColumn, syncTicketColumnWidth } from './ticketColumn'
import { appendRichTitle } from './richTitle'
import { openStatusPopover } from './statusPopover'

const groupedListControllers = new WeakMap<HTMLElement, PageAutocompleteController[]>()
const groupedListCleanups = new WeakMap<HTMLElement, Array<() => void>>()
const fallbackSelectionState = new WeakMap<
  HTMLElement,
  { selected: Set<string>; anchor: { current: string | null } }
>()
const keyboardGrabStateByDoc = new WeakMap<
  Document,
  { ticketId: string; refocus: boolean; announcement: string | null }
>()
/** In-place patchers of rendered lists (S6.7), registered by `renderGroupedList`. */
const groupedListPatchers = new WeakMap<
  HTMLElement,
  (nextOpts: GroupedListOptions, change: TaskUpdatedChange) => boolean
>()

const DRAG_THRESHOLD_PX = 4
/** Most row clones in the pointer-drag ghost; extra dragged tasks show as a "+N more" pill. */
const MAX_DRAG_GHOST_ROWS = 5
// Per-depth list-mode indent: drag handle width (18px) + `.latm-task-row-left` gap (7px),
// so a subtask's drag handle lines up directly under its parent's subtask caret.
const LIST_SUBTASK_INDENT_PX = 25
const INTERACTIVE_DESCENDANT_SELECTOR =
  'button, input, a, select, textarea, [role="button"], .latm-row-select, .latm-drag-handle, .latm-title-page-link'

/**
 * Finishes a keyboard grab-move-drop refocus that `renderGroupedList` had to leave pending
 * because it rendered into a detached container (a full Tasks Hub / header re-render builds
 * its DOM before attaching it, e.g. when a reorder's store notify re-renders the mounted
 * view). Call once the rendered view is attached; a no-op when nothing is pending.
 */
export function flushPendingKeyboardGrabFocus(root: HTMLElement): void {
  const doc = root.ownerDocument
  const pending = keyboardGrabStateByDoc.get(doc)
  if (!pending?.refocus || !root.isConnected) return
  const handle = root.querySelector<HTMLElement>(
    `[data-latm-drag-handle="${pending.ticketId.replace(/["\\]/g, '\\$&')}"]`
  )
  if (!handle) return
  pending.refocus = false
  handle.closest<HTMLElement>('.latm-task-row')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  handle.focus({ preventScroll: true })
}

/**
 * Applies a single-task store change (`store.lastChange`, `task-updated`) to a list that
 * `renderGroupedList` rendered into `container` from the previous store version, without
 * rebuilding it (S6.7): only the edited task's row and its rendered ancestors' rows (their
 * subtask progress) are rebuilt and swapped in place, and every group header's count and
 * project progress is updated. `nextOpts` are the options a full render would use now.
 *
 * Returns `false`, changing nothing, whenever a full `renderGroupedList` is needed instead:
 * the change moves the task to another parent, group or sort position, makes it enter or
 * leave the view, changes any other row's place, expansion or context state, or any option
 * other than the task data changed; also while a row drag is in progress, when nothing was
 * rendered (empty state) or the container is detached.
 */
export function patchGroupedList(
  container: HTMLElement,
  nextOpts: GroupedListOptions,
  change: TaskUpdatedChange
): boolean {
  const patcher = groupedListPatchers.get(container)
  return patcher ? patcher(nextOpts, change) : false
}

export function clearGroupedListResources(container: HTMLElement): void {
  groupedListPatchers.delete(container)
  const controllers = groupedListControllers.get(container)
  if (controllers) {
    for (const ctrl of controllers) ctrl.destroy()
    groupedListControllers.delete(container)
  }
  const cleanups = groupedListCleanups.get(container)
  if (cleanups) {
    for (const fn of cleanups) {
      try {
        fn()
      } catch {
        // Ignore cleanup error
      }
    }
    groupedListCleanups.delete(container)
  }
}

export interface ReorderTasksRequest {
  draggedTaskNames: string[]
  targetTaskName: string | null
  position: 'before' | 'after' | 'inside'
  targetGroup: TaskGroup
  targetParentName: string | null
  isCrossGroup: boolean
  isParentChange: boolean
}

export interface GroupedListOptions {
  groupBy: HubGroupBy
  viewMode?: TaskViewMode
  tasks: TaskRecord[]
  projects: ProjectRecord[]
  search?: string
  showCompleted: boolean
  showSubtasks?: boolean
  /**
   * Tasks that directly match the view; others in `tasks` are shown only to preserve
   * hierarchy (grouped/counted by their matches). Defaults to every task in `tasks`.
   */
  primaryLowerNames?: ReadonlySet<string>
  activeSortBy?: TaskSortBy
  hideProjectPillOnRows?: boolean
  hideUnassignedIfEmpty?: boolean
  hideGroupHeader?: boolean
  hideEmptyGroupMessage?: boolean
  lockedProjectName?: string | null
  rootParentTaskName?: string | null
  quickAddPlaceholder?: string
  defaultStatusForQuickAdd?: string
  emptyMessage?: string
  collapsedGroups: Set<string>
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
  dismissSelectionOnOutsideClick?: boolean
  selectRowsOnClickWhenSelecting?: boolean
  onSelectionChange?: () => void
  onReorderTasks?: (req: ReorderTasksRequest) => void
}

interface RenderedTaskEntry {
  lowerName: string
  originalName: string
  ticketId: string
  title: string
  rowEl: HTMLElement
  handleEl: HTMLButtonElement | null
  checkboxEl: HTMLInputElement
  groupKey: string
  depth: number
  parentLowerName: string | null
  parentOriginalName: string | null
  hasExpandedChildrenArea: boolean
  addSubtaskRowEl: HTMLElement | null
}

interface RenderedGroupEntry {
  /** Replaced by an in-place patch with the equal-keyed group of the newer data. */
  group: TaskGroup
  groupEl: HTMLElement
  checkboxEl: HTMLInputElement | null
  rootLowerNames: string[]
  entries: RenderedTaskEntry[]
  /** Header task count (`null` without a header); updated in place by a patch. */
  countEl: HTMLElement | null
  /** Project group progress bar parts; updated in place by a patch. */
  progressEls: { fill: HTMLElement; count: HTMLElement } | null
}

/** Lookup data for a rendered row (delegated events and in-place patches). */
interface RowMeta {
  lowerName: string
  rowEl: HTMLElement
  /** `null` for read-only context rows. */
  entry: RenderedTaskEntry | null
  groupEntry: RenderedGroupEntry
  depth: number
  parentOriginalName: string | null
}

export async function applyGroupPropertyDrop(
  ctx: UiContext,
  taskOriginalNames: readonly string[],
  groupBy: HubGroupBy,
  group: TaskGroup
): Promise<void> {
  // One batched store notification for the whole multi-task drop (not one re-render per task).
  await ctx.store.batch(async () => {
    for (const name of taskOriginalNames) {
      await handleDropIntoGroup(ctx, name, groupBy, group)
    }
  })
}

export async function applyTaskDropMutations(
  ctx: UiContext,
  req: ReorderTasksRequest,
  groupBy: HubGroupBy,
  opts?: {
    expandedSubtasks?: Set<string>
    rootParentTaskName?: string | null
  }
): Promise<void> {
  const effectiveNames = filterEffectiveMovedTasks(req.draggedTaskNames, ctx.store.tasksByLower)
  if (effectiveNames.length === 0) return
  // One batched store notification for the whole multi-task drop (not one re-render per task).
  await ctx.store.batch(() => applyTaskDropMutationsUnbatched(ctx, req, groupBy, effectiveNames, opts))
}

async function applyTaskDropMutationsUnbatched(
  ctx: UiContext,
  req: ReorderTasksRequest,
  groupBy: HubGroupBy,
  effectiveNames: readonly string[],
  opts?: {
    expandedSubtasks?: Set<string>
    rootParentTaskName?: string | null
  }
): Promise<void> {
  if (req.targetParentName) {
    const targetParent = ctx.store.getTask(req.targetParentName)
    if (!targetParent) return
    if (
      opts?.expandedSubtasks &&
      (opts.rootParentTaskName ?? '').toLowerCase() !== targetParent.lowerName
    ) {
      opts.expandedSubtasks.add(targetParent.lowerName)
    }

    for (const name of effectiveNames) {
      const task = ctx.store.getTask(name)
      if (!task) continue
      if (wouldCreateCycle(task.lowerName, targetParent.originalName, ctx.store.tasksByLower)) {
        continue
      }
      const patch: { parentTask?: string | null; project?: string | null } = {}
      if ((task.parentTask ?? '').toLowerCase() !== targetParent.lowerName) {
        patch.parentTask = targetParent.originalName
      }
      if ((task.project ?? '').toLowerCase() !== (targetParent.project ?? '').toLowerCase()) {
        patch.project = targetParent.project
      }
      if (Object.keys(patch).length > 0) {
        await ctx.mutations.updateTaskFields(task.originalName, patch)
      }
    }
    return
  }

  for (const name of effectiveNames) {
    const task = ctx.store.getTask(name)
    if (!task) continue
    const patch: {
      parentTask?: string | null
      project?: string | null
      status?: string
      priority?: Priority | null
    } = {}

    if (task.parentTask !== null) {
      patch.parentTask = null
    }

    if (req.isCrossGroup || task.parentTask !== null) {
      if (groupBy === 'project') {
        const targetProject =
          req.targetGroup.kind === 'project' && req.targetGroup.project
            ? req.targetGroup.project.originalName
            : null
        if ((task.project ?? '').toLowerCase() !== (targetProject ?? '').toLowerCase()) {
          patch.project = targetProject
        }
      } else if (groupBy === 'statusGroup' && req.targetGroup.statusGroupDef) {
        const curGroup = resolveStatusGroup('task', task.status, ctx.store.settings)
        if (curGroup.id !== req.targetGroup.statusGroupDef.id) {
          patch.status = getPrimaryStatusForGroup(
            'task',
            req.targetGroup.statusGroupDef.id,
            ctx.store.settings
          )
        }
      } else if (groupBy === 'status' && req.targetGroup.statusDef) {
        if (task.status.toLowerCase() !== req.targetGroup.statusDef.name.toLowerCase()) {
          patch.status = req.targetGroup.statusDef.name
        }
      } else if (groupBy === 'priority') {
        const targetPrio = req.targetGroup.priority ?? null
        if (task.priority !== targetPrio) {
          patch.priority = targetPrio
        }
      }
    }

    if (Object.keys(patch).length > 0) {
      await ctx.mutations.updateTaskFields(task.originalName, patch)
    }
  }
}

export function renderGroupedList(
  container: HTMLElement,
  ctx: UiContext,
  initialOpts: GroupedListOptions
): void {
  const { doc, store, mutations } = ctx
  // Reassigned (with the derived data below) by an in-place patch, so every closure of this
  // render reads the latest options and task data.
  let opts = initialOpts
  const settings = store.settings
  const showSubtasks = opts.showSubtasks !== false
  const viewMode: TaskViewMode = opts.viewMode === 'table' ? 'table' : 'list'
  const hideProjectColumn = Boolean(opts.hideProjectPillOnRows || opts.groupBy === 'project')
  clearGroupedListResources(container)

  const activeControllers: PageAutocompleteController[] = []
  const activeCleanups: Array<() => void> = []
  groupedListControllers.set(container, activeControllers)
  groupedListCleanups.set(container, activeCleanups)
  container.classList.add('latm-grouped-list')
  container.classList.toggle('latm-grouped-list-table', viewMode === 'table')
  container.classList.toggle('latm-task-table-no-project', viewMode === 'table' && hideProjectColumn)
  container.setAttribute('data-latm-grouped-list', 'true')
  container.removeAttribute('data-drop')
  // Read before the old rows go away; see ui/rowLayout.ts.
  const rowLayout = captureRowLayout(container)
  container.textContent = ''

  let localSel = fallbackSelectionState.get(container)
  if (!localSel) {
    localSel = { selected: new Set<string>(), anchor: { current: null } }
    fallbackSelectionState.set(container, localSel)
  }
  const selectedTasks = opts.selectedTasks ?? localSel.selected
  const selectionAnchor = opts.selectionAnchor ?? localSel.anchor

  const canDragBetweenGroups =
    opts.groupBy === 'project' ||
    opts.groupBy === 'status' ||
    opts.groupBy === 'statusGroup' ||
    opts.groupBy === 'priority'
  const canDragRows = canDragBetweenGroups || Boolean(opts.onReorderTasks)

  let allTasks = store.getAllTasks()
  // Progress rollups: built lazily at most once per render (one O(N) pass each), then
  // O(1) per group header / row instead of rescanning `allTasks` every time.
  let projectProgress: Map<string, ProgressStats> | null = null
  let subtaskProgress: Map<string, ProgressStats> | null = null
  const getSubtaskProgressFor = (taskLowerName: string): ProgressStats =>
    getProgressFromMap((subtaskProgress ??= buildSubtaskProgressMap(allTasks, settings)), taskLowerName)
  const rootParentOriginalName = opts.rootParentTaskName ?? null
  const rootParentLowerName = rootParentOriginalName ? rootParentOriginalName.toLowerCase() : null

  // Notion-style filtered hierarchy: ancestors excluded by filters stay visible as
  // de-emphasized context rows so matching subtasks keep their nested position.
  const buildTree = (o: GroupedListOptions) =>
    buildFilteredTaskTree(o.tasks, store.tasksByLower, {
      includeContext: showSubtasks,
      rootParentLowerName,
      primaryLowerNames: o.primaryLowerNames,
    })
  const buildGroups = (o: GroupedListOptions, tree: ReturnType<typeof buildFilteredTaskTree>) =>
    groupFilteredTaskTree(tree, {
      groupBy: o.groupBy,
      projects: o.projects,
      settings,
      search: o.search,
      includeEmptyGroups: false,
      hideUnassignedIfEmpty: o.hideUnassignedIfEmpty,
    })
  let filteredTree = buildTree(opts)
  let subtaskIndex = filteredTree.subtaskIndex
  let contextLowerNames = filteredTree.contextLowerNames
  let forcedExpandedLowerNames = filteredTree.forcedExpandedLowerNames

  let groups = buildGroups(opts, filteredTree)

  if (groups.length === 0) {
    container.classList.remove('latm-has-selection')
    keyboardGrabStateByDoc.delete(doc)
    const empty = doc.createElement('div')
    empty.className = 'latm-empty-state'
    empty.textContent = opts.emptyMessage ?? 'No tasks match the current view and filters.'
    container.appendChild(empty)
    return
  }

  const liveRegion = doc.createElement('div')
  liveRegion.className = 'latm-sr-only'
  liveRegion.setAttribute('aria-live', 'polite')
  liveRegion.setAttribute('aria-atomic', 'true')
  container.appendChild(liveRegion)

  let announceTimer: ReturnType<typeof setTimeout> | null = null
  const announce = (message: string) => {
    if (announceTimer !== null) {
      clearTimeout(announceTimer)
      announceTimer = null
    }
    liveRegion.textContent = ''
    announceTimer = setTimeout(() => {
      announceTimer = null
      if (liveRegion.isConnected) {
        liveRegion.textContent = message
      }
    }, 30)
  }
  activeCleanups.push(() => {
    if (announceTimer !== null) {
      clearTimeout(announceTimer)
      announceTimer = null
    }
  })

  const bulkBarHost = doc.createElement('div')
  bulkBarHost.className = 'latm-bulk-bar-host'
  container.appendChild(bulkBarHost)

  let listHost: HTMLElement = container
  if (viewMode === 'table') {
    const scrollWrap = doc.createElement('div')
    scrollWrap.className = 'latm-table-scroll-wrap'
    scrollWrap.tabIndex = 0
    scrollWrap.setAttribute('role', 'region')
    scrollWrap.setAttribute('aria-label', 'Tasks table')

    const headerRow = doc.createElement('div')
    headerRow.className = 'latm-task-table-header'
    headerRow.setAttribute('role', 'row')

    const cols: Array<[string, string]> = [
      ['latm-task-col-name', 'Task'],
      ['latm-task-col-status', 'Status'],
      ['latm-task-col-prio', 'Priority'],
    ]
    if (!hideProjectColumn) {
      cols.push(['latm-task-col-proj', 'Project'])
    }
    cols.push(['latm-task-col-due', 'Due'], ['latm-task-col-labels', 'Labels'])

    for (const [cls, label] of cols) {
      const colEl = doc.createElement('div')
      colEl.className = cls
      colEl.setAttribute('role', 'columnheader')
      colEl.textContent = label
      headerRow.appendChild(colEl)
    }

    scrollWrap.appendChild(headerRow)
    container.appendChild(scrollWrap)
    listHost = scrollWrap
  }

  const renderedEntries: RenderedTaskEntry[] = []
  const renderedGroups: RenderedGroupEntry[] = []
  const win = doc.defaultView || window
  let activeDragCleanup: (() => void) | null = null

  // Drag hot path state (S6.4): the drop line is one fixed-position element on `doc.body`
  // moved with `transform` (no inherited custom properties on the list), and the
  // highlighted row/group are tracked so clearing them is O(1), not a loop over every row.
  let dropIndicatorEl: HTMLElement | null = null
  let activeDropInsideEl: HTMLElement | null = null
  let activeDropGroupEl: HTMLElement | null = null

  const clearDropMarker = () => {
    // Attribute writes only on change: `data-drop` stays as a cheap "line shown" flag.
    if (container.hasAttribute('data-drop')) container.removeAttribute('data-drop')
    if (dropIndicatorEl && !dropIndicatorEl.hidden) dropIndicatorEl.hidden = true
    activeDropGroupEl?.classList.remove('latm-group-drop-active')
    activeDropGroupEl = null
    activeDropInsideEl?.classList.remove('latm-task-row-drop-inside')
    activeDropInsideEl = null
  }

  const markDropGroup = (el: HTMLElement) => {
    if (activeDropGroupEl === el) return
    activeDropGroupEl?.classList.remove('latm-group-drop-active')
    el.classList.add('latm-group-drop-active')
    activeDropGroupEl = el
  }

  const markDropInside = (el: HTMLElement) => {
    el.classList.add('latm-task-row-drop-inside')
    activeDropInsideEl = el
  }

  const showDropLine = (x: number, y: number, w: number) => {
    if (!container.hasAttribute('data-drop')) container.setAttribute('data-drop', 'true')
    if (!dropIndicatorEl) return
    dropIndicatorEl.style.transform = `translate3d(${x}px, ${y}px, 0)`
    dropIndicatorEl.style.width = `${w}px`
    if (dropIndicatorEl.hidden) dropIndicatorEl.hidden = false
  }

  const findScrollContainer = (startEl: HTMLElement): HTMLElement | null => {
    let cur = startEl.parentElement
    while (cur && cur !== doc.body && cur !== doc.documentElement) {
      try {
        const oy = win.getComputedStyle(cur).overflowY
        if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight + 1) {
          return cur
        }
      } catch {
        // Ignore computed style error
      }
      cur = cur.parentElement
    }
    return (doc.scrollingElement as HTMLElement | null) ?? null
  }

  const getTaskRecord = (lowerName: string, group: TaskGroup): TaskRecord | null => {
    return (
      store.getTask(lowerName) ??
      opts.tasks.find((t) => t.lowerName === lowerName) ??
      group.tasks.find((t) => t.lowerName === lowerName) ??
      null
    )
  }

  const startPointerDrag = (
    downEv: PointerEvent,
    entry: RenderedTaskEntry,
    group: TaskGroup,
    fromHandle: boolean
  ) => {
    if (downEv.button !== 0) return
    if (activeDragCleanup) return
    if (!fromHandle) {
      const targetEl = asHostElement(downEv.target)
      if (targetEl?.closest(INTERACTIVE_DESCENDANT_SELECTOR)) return
    }

    downEv.stopPropagation()
    if (fromHandle) {
      downEv.preventDefault()
    }

    const activePointerId = typeof downEv.pointerId === 'number' ? downEv.pointerId : null
    const captureEl: HTMLElement = fromHandle && entry.handleEl ? entry.handleEl : entry.rowEl
    if (fromHandle && activePointerId !== null && typeof captureEl.setPointerCapture === 'function') {
      try {
        captureEl.setPointerCapture(activePointerId)
      } catch {
        // Ignore capture failure on detached/synthetic nodes
      }
    }

    const startX = typeof downEv.clientX === 'number' ? downEv.clientX : 0
    const startY = typeof downEv.clientY === 'number' ? downEv.clientY : 0
    let lastClientX = startX
    let lastClientY = startY
    const scrollEl = findScrollContainer(container)

    let dragging = false
    let currentDx = 0
    let currentDy = 0
    let draggingTaskNames: string[] = []
    let draggingLowerSet = new Set<string>()
    let dragOverlayEl: HTMLElement | null = null
    let forbiddenTargetLowers = new Set<string>()
    const draggingSourceGroupKey = group.key
    let currentDrop: {
      targetGroup: TaskGroup
      targetTask: TaskRecord | null
      position: 'before' | 'after' | 'inside'
      targetParentName: string | null
      isCrossGroup: boolean
      isParentChange: boolean
    } | null = null
    let rafId: number | null = null
    let lastFrameTime = 0
    // rAF coalescing (S6.4): the first `pointermove` of a frame resolves the drop target at
    // once; later moves in the same frame only move the ghost and set `pendingDropUpdate`,
    // which the per-frame `stepAutoScroll` (or `pointerup`) flushes with the latest position.
    const hasRaf = typeof win.requestAnimationFrame === 'function'
    let dropComputedThisFrame = false
    let pendingDropUpdate = false

    const isSamePointer = (ev: PointerEvent): boolean =>
      activePointerId === null || typeof ev.pointerId !== 'number' || ev.pointerId === activePointerId

    const findTargetGroupEntry = (clientY: number): RenderedGroupEntry | null => {
      if (renderedGroups.length === 0) return null
      let best = renderedGroups[0]
      let bestDist = Infinity
      for (const grpEntry of renderedGroups) {
        const r = grpEntry.groupEl.getBoundingClientRect()
        if (clientY >= r.top && clientY <= r.bottom) {
          return grpEntry
        }
        const dist = clientY < r.top ? r.top - clientY : clientY - r.bottom
        if (dist < bestDist) {
          bestDist = dist
          best = grpEntry
        }
      }
      return best
    }

    // Element → rendered entry lookups for O(1) hit-testing, built once per drag (rows do
    // not change mid-drag; a store re-render cancels the drag via `activeCleanups`).
    let rowHitMap = new WeakMap<HTMLElement, { grp: RenderedGroupEntry; idx: number }>()
    let addRowHitMap = new WeakMap<HTMLElement, { grp: RenderedGroupEntry; idx: number }>()
    let groupHitMap = new WeakMap<HTMLElement, RenderedGroupEntry>()
    const groupIndexByLower = new Map<RenderedGroupEntry, Map<string, number>>()
    const buildHitMaps = () => {
      rowHitMap = new WeakMap()
      addRowHitMap = new WeakMap()
      groupHitMap = new WeakMap()
      for (const grp of renderedGroups) {
        groupHitMap.set(grp.groupEl, grp)
        const byLower = new Map<string, number>()
        grp.entries.forEach((re, idx) => {
          byLower.set(re.lowerName, idx)
          rowHitMap.set(re.rowEl, { grp, idx })
          if (re.addSubtaskRowEl) addRowHitMap.set(re.addSubtaskRowEl, { grp, idx })
        })
        groupIndexByLower.set(grp, byLower)
      }
    }

    /**
     * O(1) hit-test via `elementFromPoint` (the drag overlay and drop line are
     * `pointer-events: none`). Returns `undefined` when unavailable (e.g. jsdom) or when it
     * hits nothing of this list, so callers fall back to the rect scan.
     */
    const hitTest = (
      clientX: number,
      clientY: number
    ):
      | { grp: RenderedGroupEntry; rowIdx: number; addIdx: number }
      | undefined => {
      if (typeof doc.elementFromPoint !== 'function') return undefined
      let hitEl: HTMLElement | null
      try {
        hitEl = asHostElement(doc.elementFromPoint(clientX, clientY))
      } catch {
        return undefined
      }
      const el = hitEl?.closest('.latm-task-row, .latm-subtask-quick-add-row, .latm-group')
      if (!el || !container.contains(el)) return undefined
      const row = rowHitMap.get(el as HTMLElement)
      if (row) return { grp: row.grp, rowIdx: row.idx, addIdx: -1 }
      const add = addRowHitMap.get(el as HTMLElement)
      if (add) return { grp: add.grp, rowIdx: -1, addIdx: add.idx }
      const grp = groupHitMap.get(el as HTMLElement)
      return grp ? { grp, rowIdx: -1, addIdx: -1 } : undefined
    }

    // Per-drag cache of same-parent sibling orders for the no-op drop check, keyed by group
    // and parent, so dragging within a large group allocates nothing per frame.
    const siblingCache = new Map<string, { curOrder: string[]; movedSibs: string[]; remaining: string[] }>()

    const moveOverlay = (clientX: number, clientY: number) => {
      if (dragging && dragOverlayEl) {
        currentDx = clientX - startX
        currentDy = clientY - startY
        dragOverlayEl.style.translate = `${currentDx}px ${currentDy}px`
      }
    }

    const updateDropTarget = (clientX: number, clientY: number) => {
      moveOverlay(clientX, clientY)
      pendingDropUpdate = false

      clearDropMarker()
      const hit = hitTest(clientX, clientY)
      const targetGrpEntry = hit?.grp ?? findTargetGroupEntry(clientY)
      if (!targetGrpEntry) {
        currentDrop = null
        return
      }

      const isCrossGroup = targetGrpEntry.group.key !== draggingSourceGroupKey
      const entries = targetGrpEntry.entries
      const isParentForbidden = (parentLower: string | null): boolean =>
        Boolean(parentLower && forbiddenTargetLowers.has(parentLower))

      if (entries.length === 0) {
        const draggedHasDiffParent = draggingTaskNames.some((n) => {
          const curParent = getTaskRecord(n.toLowerCase(), group)?.parentTask?.toLowerCase() ?? null
          return curParent !== rootParentLowerName
        })
        if (isCrossGroup || draggedHasDiffParent) {
          markDropGroup(targetGrpEntry.groupEl)
          currentDrop = {
            targetGroup: targetGrpEntry.group,
            targetTask: null,
            position: 'after',
            targetParentName: rootParentOriginalName,
            isCrossGroup,
            isParentChange: draggedHasDiffParent,
          }
        } else {
          currentDrop = null
        }
        return
      }

      // Rects are read lazily and only for the rows the hit-test needs (S6.4): never a full
      // `getBoundingClientRect()` sweep of the group per frame when `elementFromPoint` works.
      type Rect = { left: number; right: number; width: number; top: number; bottom: number; height: number }
      const toRect = (el: HTMLElement): Rect => {
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, width: r.width, top: r.top, bottom: r.bottom, height: r.height }
      }
      const rowRectCache = new Map<number, Rect>()
      const rowRect = (i: number): Rect => {
        let r = rowRectCache.get(i)
        if (!r) {
          r = toRect(entries[i].rowEl)
          rowRectCache.set(i, r)
        }
        return r
      }
      const addRectCache = new Map<number, Rect | null>()
      const addRect = (i: number): Rect | null => {
        if (addRectCache.has(i)) return addRectCache.get(i)!
        const el = entries[i].addSubtaskRowEl
        const r = el ? toRect(el) : null
        addRectCache.set(i, r)
        return r
      }
      const sameGroupHit = hit && hit.grp === targetGrpEntry ? hit : undefined

      type ResolvedDrop = {
        targetEntry: RenderedTaskEntry | null
        position: 'before' | 'after' | 'inside'
        targetParentName: string | null
        targetDepth: number
        markerX: number
        markerY: number
        markerW: number
        drawLine?: boolean
      }
      let resolved: ResolvedDrop | null = null

      const inY = (r: Rect | null): boolean =>
        r !== null && r.height > 0 && clientY >= r.top && clientY <= r.bottom
      let hitRowIdx = -1
      if (sameGroupHit) {
        if (sameGroupHit.rowIdx !== -1 && inY(rowRect(sameGroupHit.rowIdx))) hitRowIdx = sameGroupHit.rowIdx
      } else {
        for (let i = 0; i < entries.length; i++) {
          if (inY(rowRect(i))) {
            hitRowIdx = i
            break
          }
        }
      }

      if (hitRowIdx !== -1) {
        const re = entries[hitRowIdx]
        const r = rowRect(hitRowIdx)
        if (forbiddenTargetLowers.has(re.lowerName)) {
          currentDrop = null
          return
        }
        const relY = (clientY - r.top) / r.height
        const topThreshold = showSubtasks ? 0.28 : 0.5
        const bottomThreshold = showSubtasks ? 0.72 : 0.5

        if (showSubtasks && relY > topThreshold && relY < bottomThreshold) {
          if (!isCrossGroup && draggingTaskNames.length === 1) {
            const dt = getTaskRecord(draggingTaskNames[0].toLowerCase(), group)
            if (dt && (dt.parentTask ?? '').toLowerCase() === re.lowerName) {
              currentDrop = null
              return
            }
          }
          resolved = {
            targetEntry: re,
            position: 'inside',
            targetParentName: re.originalName,
            targetDepth: re.depth + 1,
            markerX: r.left,
            markerY: r.top,
            markerW: r.width,
          }
        } else if (relY <= topThreshold) {
          if (isParentForbidden(re.parentLowerName)) {
            currentDrop = null
            return
          }
          const indentOffset = re.depth * LIST_SUBTASK_INDENT_PX
          resolved = {
            targetEntry: re,
            position: 'before',
            targetParentName: re.parentOriginalName,
            targetDepth: re.depth,
            markerX: r.left + 12 + indentOffset,
            markerY: r.top,
            markerW: Math.max(0, r.width - 24 - indentOffset),
          }
        } else if (re.hasExpandedChildrenArea && !forbiddenTargetLowers.has(re.lowerName)) {
          const childDepth = re.depth + 1
          const indentOffset = childDepth * LIST_SUBTASK_INDENT_PX
          const firstChild = entries.find(
            (e) => e.parentLowerName === re.lowerName && !draggingLowerSet.has(e.lowerName)
          )
          if (firstChild) {
            resolved = {
              targetEntry: firstChild,
              position: 'before',
              targetParentName: re.originalName,
              targetDepth: childDepth,
              markerX: r.left + 12 + indentOffset,
              markerY: r.bottom,
              markerW: Math.max(0, r.width - 24 - indentOffset),
            }
          } else {
            resolved = {
              targetEntry: re,
              position: 'inside',
              targetParentName: re.originalName,
              targetDepth: childDepth,
              markerX: r.left + 12 + indentOffset,
              markerY: r.bottom,
              markerW: Math.max(0, r.width - 24 - indentOffset),
              drawLine: true,
            }
          }
        } else {
          if (isParentForbidden(re.parentLowerName)) {
            currentDrop = null
            return
          }
          const indentOffset = re.depth * LIST_SUBTASK_INDENT_PX
          resolved = {
            targetEntry: re,
            position: 'after',
            targetParentName: re.parentOriginalName,
            targetDepth: re.depth,
            markerX: r.left + 12 + indentOffset,
            markerY: r.bottom,
            markerW: Math.max(0, r.width - 24 - indentOffset),
          }
        }
      } else {
        let hitAddIdx = -1
        if (sameGroupHit) {
          if (sameGroupHit.addIdx !== -1 && inY(addRect(sameGroupHit.addIdx))) hitAddIdx = sameGroupHit.addIdx
        } else {
          for (let i = 0; i < entries.length; i++) {
            if (entries[i].addSubtaskRowEl && inY(addRect(i))) {
              hitAddIdx = i
              break
            }
          }
        }
        if (hitAddIdx !== -1) {
          const owner = entries[hitAddIdx]
          const ar = addRect(hitAddIdx)!
          const isOutdent =
            clientY > ar.top + ar.height * 0.65 || clientX < ar.left + 16 + owner.depth * LIST_SUBTASK_INDENT_PX + 20
          if (!isOutdent) {
            if (forbiddenTargetLowers.has(owner.lowerName)) {
              currentDrop = null
              return
            }
            const childDepth = owner.depth + 1
            const indentOffset = childDepth * LIST_SUBTASK_INDENT_PX
            const ownerChildren = entries.filter(
              (e) => e.parentLowerName === owner.lowerName && !draggingLowerSet.has(e.lowerName)
            )
            const lastChild = ownerChildren[ownerChildren.length - 1]
            if (lastChild) {
              resolved = {
                targetEntry: lastChild,
                position: 'after',
                targetParentName: owner.originalName,
                targetDepth: childDepth,
                markerX: ar.left + 12 + indentOffset,
                markerY: ar.top,
                markerW: Math.max(0, ar.width - 24 - indentOffset),
              }
            } else {
              resolved = {
                targetEntry: owner,
                position: 'inside',
                targetParentName: owner.originalName,
                targetDepth: childDepth,
                markerX: ar.left + 12 + indentOffset,
                markerY: ar.top,
                markerW: Math.max(0, ar.width - 24 - indentOffset),
                drawLine: true,
              }
            }
          } else {
            if (
              forbiddenTargetLowers.has(owner.lowerName) ||
              isParentForbidden(owner.parentLowerName)
            ) {
              currentDrop = null
              return
            }
            const indentOffset = owner.depth * LIST_SUBTASK_INDENT_PX
            resolved = {
              targetEntry: owner,
              position: 'after',
              targetParentName: owner.parentOriginalName,
              targetDepth: owner.depth,
              markerX: ar.left + 12 + indentOffset,
              markerY: ar.bottom,
              markerW: Math.max(0, ar.width - 24 - indentOffset),
            }
          }
        } else {
          const firstRect = rowRect(0)
          const lastRect = rowRect(entries.length - 1)
          // The group's bottom edge is the last row or an add-subtask row of it or one of its
          // ancestors (each renders after its expanded children): O(depth), not O(rows).
          let maxBottom = lastRect.bottom
          const byLower = groupIndexByLower.get(targetGrpEntry)
          let chainIdx: number | undefined = entries.length - 1
          const seen = new Set<number>()
          while (chainIdx !== undefined && !seen.has(chainIdx)) {
            seen.add(chainIdx)
            const ar = addRect(chainIdx)
            if (ar && ar.height > 0 && ar.bottom > maxBottom) maxBottom = ar.bottom
            const parentLower: string | null = entries[chainIdx].parentLowerName
            chainIdx = parentLower ? byLower?.get(parentLower) : undefined
          }

          if (firstRect.height > 0 && clientY < firstRect.top) {
            const firstRoot = entries.find(
              (e) => e.depth === 0 && !draggingLowerSet.has(e.lowerName)
            )
            if (firstRoot) {
              resolved = {
                targetEntry: firstRoot,
                position: 'before',
                targetParentName: rootParentOriginalName,
                targetDepth: 0,
                markerX: firstRect.left + 12,
                markerY: firstRect.top,
                markerW: Math.max(0, firstRect.width - 24),
              }
            }
          } else if (lastRect.height > 0 && clientY > maxBottom) {
            let lastRoot: RenderedTaskEntry | null = null
            for (let i = entries.length - 1; i >= 0; i--) {
              if (entries[i].depth === 0 && !draggingLowerSet.has(entries[i].lowerName)) {
                lastRoot = entries[i]
                break
              }
            }
            if (lastRoot) {
              resolved = {
                targetEntry: lastRoot,
                position: 'after',
                targetParentName: rootParentOriginalName,
                targetDepth: 0,
                markerX: lastRect.left + 12,
                markerY: maxBottom,
                markerW: Math.max(0, lastRect.width - 24),
              }
            }
          } else {
            // Rows are in vertical order: binary-search the first row whose midpoint is
            // below the pointer (O(log n) rect reads).
            let lo = 0
            let hi = entries.length
            while (lo < hi) {
              const mid = (lo + hi) >> 1
              const r = rowRect(mid)
              if (clientY < r.top + r.height / 2) hi = mid
              else lo = mid + 1
            }
            const slotIdx = lo
            let refIdx = -1
            let pos: 'before' | 'after' = 'before'
            for (let i = slotIdx; i < entries.length; i++) {
              if (!draggingLowerSet.has(entries[i].lowerName)) {
                refIdx = i
                pos = 'before'
                break
              }
            }
            if (refIdx === -1) {
              for (let i = slotIdx - 1; i >= 0; i--) {
                if (!draggingLowerSet.has(entries[i].lowerName)) {
                  refIdx = i
                  pos = 'after'
                  break
                }
              }
            }
            if (refIdx !== -1) {
              const refEntry = entries[refIdx]
              const refRect = rowRect(refIdx)
              if (isParentForbidden(refEntry.parentLowerName)) {
                currentDrop = null
                return
              }
              const indentOffset = refEntry.depth * LIST_SUBTASK_INDENT_PX
              resolved = {
                targetEntry: refEntry,
                position: pos,
                targetParentName: refEntry.parentOriginalName,
                targetDepth: refEntry.depth,
                markerX: refRect.left + 12 + indentOffset,
                markerY: pos === 'before' ? refRect.top : refRect.bottom,
                markerW: Math.max(0, refRect.width - 24 - indentOffset),
              }
            }
          }
        }
      }

      if (!resolved || !resolved.targetEntry) {
        const draggedHasDiffParent = draggingTaskNames.some((n) => {
          const curParent = getTaskRecord(n.toLowerCase(), group)?.parentTask?.toLowerCase() ?? null
          return curParent !== rootParentLowerName
        })
        if (isCrossGroup || draggedHasDiffParent) {
          markDropGroup(targetGrpEntry.groupEl)
          currentDrop = {
            targetGroup: targetGrpEntry.group,
            targetTask: null,
            position: 'after',
            targetParentName: rootParentOriginalName,
            isCrossGroup,
            isParentChange: draggedHasDiffParent,
          }
        } else {
          currentDrop = null
        }
        return
      }

      const targetParentLower = resolved.targetParentName?.toLowerCase() ?? null
      const isParentChange = draggingTaskNames.some((n) => {
        const curParent = getTaskRecord(n.toLowerCase(), group)?.parentTask?.toLowerCase() ?? null
        return curParent !== targetParentLower
      })

      if (!isCrossGroup && !isParentChange && resolved.position !== 'inside') {
        const sibKey = `${targetGrpEntry.group.key}\u0000${targetParentLower ?? ''}`
        let sib = siblingCache.get(sibKey)
        if (!sib) {
          sib = { curOrder: [], movedSibs: [], remaining: [] }
          for (const e of entries) {
            if (e.parentLowerName !== targetParentLower) continue
            sib.curOrder.push(e.lowerName)
            ;(draggingLowerSet.has(e.lowerName) ? sib.movedSibs : sib.remaining).push(e.lowerName)
          }
          siblingCache.set(sibKey, sib)
        }
        const { curOrder, movedSibs, remaining } = sib
        if (movedSibs.length === draggingLowerSet.size && movedSibs.length > 0) {
          const targetSibIdx = remaining.indexOf(resolved.targetEntry.lowerName)
          if (targetSibIdx !== -1) {
            // No-op iff the moved block would land exactly where it already sits:
            // compare the simulated order with the current one without allocating it.
            const insertAt = resolved.position === 'before' ? targetSibIdx : targetSibIdx + 1
            let same = true
            for (let k = 0; k < curOrder.length && same; k++) {
              const simVal =
                k < insertAt
                  ? remaining[k]
                  : k < insertAt + movedSibs.length
                    ? movedSibs[k - insertAt]
                    : remaining[k - movedSibs.length]
              same = simVal === curOrder[k]
            }
            if (same) {
              currentDrop = null
              return
            }
          }
        }
      }

      if (resolved.position === 'inside' && !resolved.drawLine) {
        markDropInside(resolved.targetEntry.rowEl)
      } else {
        showDropLine(resolved.markerX, resolved.markerY, resolved.markerW)
      }
      if (isCrossGroup) {
        markDropGroup(targetGrpEntry.groupEl)
      }

      const targetTask = getTaskRecord(resolved.targetEntry.lowerName, targetGrpEntry.group)
      currentDrop = {
        targetGroup: targetGrpEntry.group,
        targetTask,
        position: resolved.position,
        targetParentName: resolved.targetParentName,
        isCrossGroup,
        isParentChange,
      }
    }

    const stepAutoScroll = (now: number) => {
      if (!dragging) return
      if (lastFrameTime === 0) lastFrameTime = now
      const dt = Math.min(48, Math.max(0, now - lastFrameTime))
      lastFrameTime = now
      dropComputedThisFrame = false
      let scrolled = false
      if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight + 1) {
        const sr = scrollEl.getBoundingClientRect()
        const edgeZone = Math.min(48, sr.height / 3)
        let delta = 0
        if (edgeZone > 0 && sr.height > 0) {
          if (lastClientY < sr.top + edgeZone) {
            const intensity = Math.min(2, (sr.top + edgeZone - lastClientY) / edgeZone)
            delta = -intensity * 0.45 * dt
          } else if (lastClientY > sr.bottom - edgeZone) {
            const intensity = Math.min(2, (lastClientY - (sr.bottom - edgeZone)) / edgeZone)
            delta = intensity * 0.45 * dt
          }
        }
        if (delta !== 0) {
          const prevTop = scrollEl.scrollTop
          scrollEl.scrollTop += delta
          scrolled = scrollEl.scrollTop !== prevTop
        }
      }
      if (scrolled || pendingDropUpdate) {
        updateDropTarget(lastClientX, lastClientY)
        dropComputedThisFrame = true
      }
      if (typeof win.requestAnimationFrame === 'function') {
        rafId = win.requestAnimationFrame(stepAutoScroll)
      }
    }

    const animateSnapback = (
      overlayEl: HTMLElement | null,
      fromDx: number,
      fromDy: number
    ) => {
      if (!overlayEl) return
      const reducedMotion =
        typeof win.matchMedia === 'function' &&
        win.matchMedia('(prefers-reduced-motion: reduce)').matches
      if (reducedMotion || (fromDx === 0 && fromDy === 0) || typeof overlayEl.animate !== 'function') {
        overlayEl.remove()
        return
      }
      overlayEl.style.translate = ''
      try {
        const anim = overlayEl.animate(
          [{ translate: `${fromDx}px ${fromDy}px` }, { translate: '0px 0px' }],
          { duration: 150, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
        )
        if (anim && typeof anim === 'object') {
          anim.onfinish = () => overlayEl.remove()
          anim.oncancel = () => overlayEl.remove()
        } else {
          overlayEl.remove()
        }
      } catch {
        overlayEl.remove()
      }
    }

    const cleanup = (keepOverlayForSnapback = false) => {
      doc.removeEventListener('pointermove', onPointerMove as EventListener, true)
      doc.removeEventListener('pointerup', onPointerUp as EventListener, true)
      doc.removeEventListener('pointercancel', onPointerCancel as EventListener, true)
      doc.removeEventListener('keydown', onDragEscape, true)
      captureEl.removeEventListener('lostpointercapture', onLostCapture)
      if (rafId !== null && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId)
        rafId = null
      }
      if (
        activePointerId !== null &&
        typeof captureEl.hasPointerCapture === 'function' &&
        typeof captureEl.releasePointerCapture === 'function'
      ) {
        try {
          if (captureEl.hasPointerCapture(activePointerId)) {
            captureEl.releasePointerCapture(activePointerId)
          }
        } catch {
          // Ignore release failure
        }
      }
      doc.documentElement?.classList.remove('latm-dragging-active')
      doc.body?.classList.remove('latm-dragging-active')
      pendingDropUpdate = false
      for (const r of renderedEntries) {
        r.rowEl.classList.remove(
          'latm-task-row-dragging',
          'latm-task-row-dragging-source',
          'latm-task-row-dragging-secondary'
        )
      }
      if (!keepOverlayForSnapback && dragOverlayEl) {
        dragOverlayEl.remove()
      }
      dragOverlayEl = null
      clearDropMarker()
      dropIndicatorEl?.remove()
      dropIndicatorEl = null
      if (activeDragCleanup === cleanup) {
        activeDragCleanup = null
      }
    }

    const onPointerMove = (moveEv: PointerEvent) => {
      if (!isSamePointer(moveEv)) return
      const cx = typeof moveEv.clientX === 'number' ? moveEv.clientX : startX
      const cy = typeof moveEv.clientY === 'number' ? moveEv.clientY : startY
      lastClientX = cx
      lastClientY = cy

      if (!dragging) {
        if (Math.hypot(cx - startX, cy - startY) < DRAG_THRESHOLD_PX) return
        dragging = true
        moveEv.preventDefault()

        if (selectedTasks.has(entry.lowerName) && selectedTasks.size > 0) {
          draggingTaskNames = renderedEntries
            .filter((r) => selectedTasks.has(r.lowerName))
            .map((r) => r.originalName)
        } else {
          draggingTaskNames = [entry.originalName]
        }
        draggingLowerSet = new Set(draggingTaskNames.map((n) => n.toLowerCase()))
        const draggingEntries = renderedEntries.filter((r) => draggingLowerSet.has(r.lowerName))
        forbiddenTargetLowers = collectForbiddenDropTargets(draggingLowerSet, allTasks)
        buildHitMaps()

        if (activePointerId !== null && typeof captureEl.setPointerCapture === 'function') {
          try {
            if (typeof captureEl.hasPointerCapture !== 'function' || !captureEl.hasPointerCapture(activePointerId)) {
              captureEl.setPointerCapture(activePointerId)
            }
          } catch {
            // Ignore capture failure
          }
        }

        for (const oldOverlay of Array.from(doc.querySelectorAll('[data-latm-mount="drag-overlay"]'))) {
          oldOverlay.remove()
        }
        const overlay = doc.createElement('div')
        overlay.className = 'latm-drag-overlay forbid-edit'
        overlay.setAttribute('data-latm-mount', 'drag-overlay')
        overlay.setAttribute('aria-hidden', 'true')
        // Cap the lifted ghost at MAX_DRAG_GHOST_ROWS clones plus a "+N more" pill, so a
        // large multi-select drag never deep-clones hundreds of rows (all still move on drop).
        const ghostEntries = draggingEntries.slice(0, MAX_DRAG_GHOST_ROWS)
        let lastGhostRect: DOMRect | null = null
        for (const draggedEntry of ghostEntries) {
          const rect = draggedEntry.rowEl.getBoundingClientRect()
          lastGhostRect = rect
          const ghost = draggedEntry.rowEl.cloneNode(true) as HTMLElement
          ghost.removeAttribute('id')
          ghost.removeAttribute('data-latm-task-ticket')
          for (const attrEl of Array.from(
            ghost.querySelectorAll('[id], [data-latm-task-ticket], [data-latm-drag-handle], [data-latm-row-select], [data-latm-subtask-toggle]')
          )) {
            attrEl.removeAttribute('id')
            attrEl.removeAttribute('data-latm-task-ticket')
            attrEl.removeAttribute('data-latm-drag-handle')
            attrEl.removeAttribute('data-latm-row-select')
            attrEl.removeAttribute('data-latm-subtask-toggle')
          }
          ghost.classList.remove(
            'latm-task-row-dragging-source',
            'latm-task-row-dragging-secondary',
            'latm-task-row-kbd-grabbed'
          )
          ghost.classList.add('latm-task-row-dragging')
          ghost.style.position = 'fixed'
          ghost.style.left = `${rect.left}px`
          ghost.style.top = `${rect.top}px`
          ghost.style.width = `${rect.width}px`
          ghost.style.height = `${rect.height}px`
          ghost.style.margin = '0'
          ghost.style.boxSizing = 'border-box'
          overlay.appendChild(ghost)
        }
        const hiddenCount = draggingTaskNames.length - ghostEntries.length
        if (hiddenCount > 0) {
          const more = doc.createElement('div')
          more.className = 'latm-drag-ghost-more'
          more.setAttribute('data-latm-drag-ghost-more', String(hiddenCount))
          more.textContent = `+${hiddenCount} more`
          if (lastGhostRect) {
            more.style.left = `${lastGhostRect.left + 12}px`
            more.style.top = `${lastGhostRect.bottom + 4}px`
          }
          overlay.appendChild(more)
        }
        doc.body.appendChild(overlay)
        dragOverlayEl = overlay

        for (const oldIndicator of Array.from(
          doc.querySelectorAll('[data-latm-mount="drag-drop-indicator"]')
        )) {
          oldIndicator.remove()
        }
        const indicator = doc.createElement('div')
        indicator.className = 'latm-drop-indicator forbid-edit'
        indicator.setAttribute('data-latm-mount', 'drag-drop-indicator')
        indicator.setAttribute('aria-hidden', 'true')
        indicator.hidden = true
        doc.body.appendChild(indicator)
        dropIndicatorEl = indicator

        doc.documentElement?.classList.add('latm-dragging-active')
        doc.body?.classList.add('latm-dragging-active')
        for (const r of renderedEntries) {
          if (draggingLowerSet.has(r.lowerName)) {
            r.rowEl.classList.add('latm-task-row-dragging-source')
          } else if (forbiddenTargetLowers.has(r.lowerName)) {
            r.rowEl.classList.add('latm-task-row-dragging-secondary')
          }
        }

        if (typeof win.requestAnimationFrame === 'function') {
          lastFrameTime = 0
          rafId = win.requestAnimationFrame(stepAutoScroll)
        }
      }

      moveEv.preventDefault()
      if (hasRaf && dropComputedThisFrame) {
        moveOverlay(cx, cy)
        pendingDropUpdate = true
        return
      }
      updateDropTarget(cx, cy)
      dropComputedThisFrame = hasRaf
    }

    const onPointerUp = (upEv: PointerEvent) => {
      if (!isSamePointer(upEv)) return
      // Flush a coalesced move so a fast flick never drops at a stale target.
      if (dragging) {
        if (typeof upEv.clientX === 'number') lastClientX = upEv.clientX
        if (typeof upEv.clientY === 'number') lastClientY = upEv.clientY
        if (pendingDropUpdate || lastClientX !== startX + currentDx || lastClientY !== startY + currentDy) {
          updateDropTarget(lastClientX, lastClientY)
        }
      }
      const wasDragging = dragging
      const finalDrop = currentDrop
      const finalDragged = [...draggingTaskNames]
      const snapOverlay = dragOverlayEl
      const snapDx = currentDx
      const snapDy = currentDy
      cleanup(wasDragging && !finalDrop)
      if (!wasDragging) return

      upEv.preventDefault()
      upEv.stopPropagation()

      let suppressNextClick = true
      const onPostDragClick = (clickEv: MouseEvent) => {
        if (!suppressNextClick) return
        suppressNextClick = false
        clickEv.preventDefault()
        clickEv.stopPropagation()
        entry.rowEl.removeEventListener('click', onPostDragClick, true)
      }
      entry.rowEl.addEventListener('click', onPostDragClick, true)
      setTimeout(() => {
        suppressNextClick = false
        entry.rowEl.removeEventListener('click', onPostDragClick, true)
      }, 0)

      if (!finalDrop) {
        animateSnapback(snapOverlay, snapDx, snapDy)
        return
      }
      const req: ReorderTasksRequest = {
        draggedTaskNames: finalDragged,
        targetTaskName: finalDrop.targetTask?.originalName ?? null,
        position: finalDrop.position,
        targetGroup: finalDrop.targetGroup,
        targetParentName: finalDrop.targetParentName,
        isCrossGroup: finalDrop.isCrossGroup,
        isParentChange: finalDrop.isParentChange,
      }
      if (opts.onReorderTasks) {
        opts.onReorderTasks(req)
      } else if (canDragBetweenGroups && (finalDrop.isCrossGroup || finalDrop.isParentChange)) {
        reportFailure(
          ctx,
          applyTaskDropMutations(ctx, req, opts.groupBy, {
            expandedSubtasks: opts.expandedSubtasks,
            rootParentTaskName: opts.rootParentTaskName,
          })
        )
      }
    }

    const onPointerCancel = (cancelEv: PointerEvent) => {
      if (!isSamePointer(cancelEv)) return
      const wasDragging = dragging
      const snapOverlay = dragOverlayEl
      const snapDx = currentDx
      const snapDy = currentDy
      cleanup(wasDragging)
      if (wasDragging) {
        animateSnapback(snapOverlay, snapDx, snapDy)
        announce('Reorder canceled.')
      }
    }

    const onDragEscape = (keyEv: KeyboardEvent) => {
      if (keyEv.key !== 'Escape') return
      const wasDragging = dragging
      const snapOverlay = dragOverlayEl
      const snapDx = currentDx
      const snapDy = currentDy
      keyEv.preventDefault()
      keyEv.stopPropagation()
      cleanup(wasDragging)
      if (wasDragging) {
        animateSnapback(snapOverlay, snapDx, snapDy)
        announce('Reorder canceled.')
      }
    }

    const onLostCapture = () => {
      if (!activeDragCleanup) return
      const wasDragging = dragging
      cleanup()
      if (wasDragging) {
        announce('Reorder canceled.')
      }
    }

    activeDragCleanup = cleanup
    doc.addEventListener('pointermove', onPointerMove as EventListener, true)
    doc.addEventListener('pointerup', onPointerUp as EventListener, true)
    doc.addEventListener('pointercancel', onPointerCancel as EventListener, true)
    doc.addEventListener('keydown', onDragEscape, true)
    captureEl.addEventListener('lostpointercapture', onLostCapture)
  }

  activeCleanups.push(() => {
    activeDragCleanup?.()
  })

  const getSelectedOriginalNames = (): string[] => {
    return renderedEntries
      .filter((entry) => selectedTasks.has(entry.lowerName))
      .map((entry) => entry.originalName)
  }

  const syncBulkBar = () => {
    bulkBarHost.textContent = ''
    const selectedNames = getSelectedOriginalNames()
    if (selectedNames.length === 0) {
      bulkBarHost.style.display = 'none'
      return
    }
    bulkBarHost.style.display = 'flex'

    const bar = doc.createElement('div')
    bar.className = 'latm-bulk-bar forbid-edit'
    bar.setAttribute('data-latm-bulk-bar', 'true')
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('aria-label', 'Bulk edit selected tasks')
    stopEvents(bar, ['mousedown', 'mouseup', 'click'])

    const countEl = doc.createElement('span')
    countEl.className = 'latm-bulk-count latm-tabular-nums'
    countEl.textContent = `${selectedNames.length} selected`
    bar.appendChild(countEl)

    const addSep = () => {
      const sep = doc.createElement('span')
      sep.className = 'latm-bulk-sep'
      bar.appendChild(sep)
    }

    const makeActionBtn = (
      actionKey: string,
      label: string,
      iconName: Parameters<typeof createUiIcon>[1],
      onClick: (btn: HTMLButtonElement) => void,
      extraClass?: string
    ) => {
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = `latm-bulk-btn forbid-edit ${extraClass ?? ''}`
      btn.setAttribute('data-latm-bulk-action', actionKey)
      btn.title = label
      btn.appendChild(createUiIcon(doc, iconName, 12))
      const span = doc.createElement('span')
      span.textContent = label
      btn.appendChild(span)
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      btn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        onClick(btn)
      })
      return btn
    }

    addSep()

    bar.appendChild(
      makeActionBtn('status', 'Status', 'status', (btn) => {
        const firstTask = store.getTask(selectedNames[0])
        openStatusPopover(doc, toAnchorRect(btn), {
          entityType: 'task',
          statuses: settings.taskStatuses,
          statusGroups: settings.taskStatusGroups,
          currentStatus: firstTask?.status ?? '',
          onSelect: (nextStatus) => {
            reportFailure(
              ctx,
              mutations.bulkUpdateTaskFields(selectedNames, { status: nextStatus })
            )
          },
        })
      })
    )

    bar.appendChild(
      makeActionBtn('priority', 'Priority', 'flag', (btn) => {
        const firstTask = store.getTask(selectedNames[0])
        openPriorityPicker(doc, toAnchorRect(btn), firstTask?.priority ?? null, (prio) => {
          reportFailure(ctx, mutations.bulkUpdateTaskFields(selectedNames, { priority: prio }))
        })
      })
    )

    if (!opts.lockedProjectName) {
      bar.appendChild(
        makeActionBtn('project', 'Project', 'project', (btn) => {
          const firstTask = store.getTask(selectedNames[0])
          openProjectPicker(doc, toAnchorRect(btn), {
            projects: store.getAllProjects(),
            currentProject: firstTask?.project ?? null,
            settings,
            onSelect: (projName) => {
              reportFailure(
                ctx,
                mutations.bulkUpdateTaskFields(selectedNames, { project: projName })
              )
            },
            onCreateNewProject: (title) => {
              reportFailure(
                ctx,
                createProjectInline(ctx, title).then(async (created) => {
                  if (created) {
                    await mutations.bulkUpdateTaskFields(selectedNames, {
                      project: created.originalName,
                    })
                  }
                })
              )
            },
          })
        })
      )
    }

    bar.appendChild(
      makeActionBtn('due', 'Due', 'calendar', (btn) => {
        const firstTask = store.getTask(selectedNames[0])
        openDatePicker(doc, toAnchorRect(btn), {
          currentRaw: firstTask?.due ?? null,
          dateFormat: store.dateFormat,
          startOfWeek: store.startOfWeek,
          onSelect: (formatted) => {
            reportFailure(ctx, mutations.bulkUpdateTaskFields(selectedNames, { due: formatted }))
          },
          onClear: () => {
            reportFailure(ctx, mutations.bulkUpdateTaskFields(selectedNames, { due: null }))
          },
        })
      })
    )

    bar.appendChild(
      makeActionBtn('scheduled', 'Scheduled', 'clock', (btn) => {
        const firstTask = store.getTask(selectedNames[0])
        openDatePicker(doc, toAnchorRect(btn), {
          currentRaw: firstTask?.scheduled ?? null,
          dateFormat: store.dateFormat,
          startOfWeek: store.startOfWeek,
          onSelect: (formatted) => {
            reportFailure(
              ctx,
              mutations.bulkUpdateTaskFields(selectedNames, { scheduled: formatted })
            )
          },
          onClear: () => {
            reportFailure(ctx, mutations.bulkUpdateTaskFields(selectedNames, { scheduled: null }))
          },
        })
      })
    )

    bar.appendChild(
      makeActionBtn('labels', 'Labels', 'tag', (btn) => {
        const selectedTaskRecords = selectedNames
          .map((n) => store.getTask(n))
          .filter((t): t is TaskRecord => Boolean(t))
        // Common labels present on ALL selected tasks
        let commonLabels: string[] = []
        if (selectedTaskRecords.length > 0) {
          commonLabels = selectedTaskRecords[0].labels.filter((lbl) =>
            selectedTaskRecords.every((t) =>
              t.labels.some((other) => other.toLowerCase() === lbl.toLowerCase())
            )
          )
        }
        let prevSelected = new Set(commonLabels.map((l) => l.toLowerCase()))

        openLabelsPicker(doc, toAnchorRect(btn), {
          selectedLabels: commonLabels,
          availableLabels: Array.from(store.allLabels),
          labelColors: settings.labelColors,
          onLabelColorChange: labelColorSaver(ctx),
          onChange: (nextLabels) => {
            const nextLowerMap = new Map<string, string>()
            for (const l of nextLabels) {
              nextLowerMap.set(l.toLowerCase(), l)
            }
            for (const [lower, orig] of nextLowerMap.entries()) {
              if (!prevSelected.has(lower)) {
                reportFailure(ctx, mutations.bulkModifyTaskLabels(selectedNames, { add: orig }))
              }
            }
            for (const prevLower of prevSelected) {
              if (!nextLowerMap.has(prevLower)) {
                reportFailure(
                  ctx,
                  mutations.bulkModifyTaskLabels(selectedNames, { remove: prevLower })
                )
              }
            }
            prevSelected = new Set(nextLowerMap.keys())
          },
        })
      })
    )

    addSep()

    bar.appendChild(
      makeActionBtn(
        'delete',
        'Delete',
        'trash',
        () => {
          const count = selectedNames.length
          openConfirmDeleteModal(ctx, {
            title: `Delete ${count} task${count === 1 ? '' : 's'}?`,
            message: `Are you sure you want to delete ${count} selected task${count === 1 ? '' : 's'}? Any direct subtasks will be re-parented automatically.`,
            confirmLabel: `Delete ${count} Task${count === 1 ? '' : 's'}`,
            onConfirm: async () => {
              await mutations.bulkDeleteTasks(selectedNames)
              selection.clear()
              ctx.showToast(`Deleted ${count} task${count === 1 ? '' : 's'}`, 'info')
            },
          })
        },
        'latm-bulk-btn-danger'
      )
    )

    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'latm-icon-btn latm-bulk-clear-btn forbid-edit'
    clearBtn.setAttribute('data-latm-bulk-clear', 'true')
    clearBtn.title = 'Clear selection (Esc)'
    clearBtn.setAttribute('aria-label', 'Clear selection')
    clearBtn.appendChild(createUiIcon(doc, 'close', 12))
    clearBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    clearBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      selection.clear()
    })
    bar.appendChild(clearBtn)

    bulkBarHost.appendChild(bar)
  }

  // Checkbox multi-select (toggle, Shift+Click range, drag-sweep, group select-all, Escape and
  // optional outside-click dismissal) lives in the shared `SelectionController`; this module keeps
  // the task bulk bar. A fresh controller per render; `clearGroupedListResources` destroys it.
  const selection = new SelectionController({
    doc,
    rootEl: container,
    selected: selectedTasks,
    anchor: selectionAnchor,
    selectedClass: 'latm-task-row-selected',
    itemSelector: '.latm-task-row',
    rowClickSelect: Boolean(opts.selectRowsOnClickWhenSelecting),
    rowClickIgnoreSelector: '.latm-row-select, .latm-drag-handle, .latm-subtask-toggle',
    dismissOnOutsideClick: Boolean(opts.dismissSelectionOnOutsideClick),
    sweepHitTest: 'rows',
    // Let a row drag's own Escape handler cancel the drag.
    shouldYieldEscape: () => activeDragCleanup !== null,
    onChange: () => {
      syncBulkBar()
      opts.onSelectionChange?.()
    },
  })
  activeCleanups.push(() => selection.destroy())

  {
    const pointerTarget: Window | Document = doc.defaultView || doc
    const onQuickAddOutsidePointerDown = (e: Event) => {
      const activeEl = asHostElement(doc.activeElement)
      if (
        !activeEl ||
        !container.contains(activeEl) ||
        typeof activeEl.matches !== 'function' ||
        !activeEl.matches('.latm-quick-add-input')
      ) {
        return
      }
      const targetEl = asHostElement(e.target)
      if (targetEl && (targetEl === activeEl || targetEl.closest('.latm-page-ac'))) {
        return
      }
      if (typeof (activeEl as HTMLElement).blur === 'function') {
        ; (activeEl as HTMLElement).blur()
      }
    }
    pointerTarget.addEventListener('pointerdown', onQuickAddOutsidePointerDown, true)
    pointerTarget.addEventListener('mousedown', onQuickAddOutsidePointerDown, true)
    activeCleanups.push(() => {
      pointerTarget.removeEventListener('pointerdown', onQuickAddOutsidePointerDown, true)
      pointerTarget.removeEventListener('mousedown', onQuickAddOutsidePointerDown, true)
    })
  }

  /**
   * Keyboard grab-move-drop on a row's drag handle (delegated `keydown`): Space/Enter picks the
   * row up or drops it, arrows move / nest / promote it, Escape cancels.
   */
  const onHandleKeydown = (e: KeyboardEvent, entry: RenderedTaskEntry, group: TaskGroup) => {
    const handleEl = entry.handleEl
    if (!handleEl) return
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const cur = keyboardGrabStateByDoc.get(doc)
      if (cur?.ticketId === entry.ticketId) {
        keyboardGrabStateByDoc.delete(doc)
        handleEl.setAttribute('aria-pressed', 'false')
        entry.rowEl.classList.remove('latm-task-row-kbd-grabbed')
        announce(`Dropped ${entry.ticketId} ${entry.title}.`)
      } else {
        keyboardGrabStateByDoc.set(doc, {
          ticketId: entry.ticketId,
          refocus: false,
          announcement: null,
        })
        handleEl.setAttribute('aria-pressed', 'true')
        entry.rowEl.classList.add('latm-task-row-kbd-grabbed')
        announce(
          `Picked up ${entry.ticketId} ${entry.title}. Use Up and Down arrow keys to move, Left and Right to nest or promote, Space or Enter to drop, Escape to cancel.`
        )
      }
      return
    }

    const cur = keyboardGrabStateByDoc.get(doc)
    if (!cur || cur.ticketId !== entry.ticketId) return

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      keyboardGrabStateByDoc.delete(doc)
      handleEl.setAttribute('aria-pressed', 'false')
      entry.rowEl.classList.remove('latm-task-row-kbd-grabbed')
      announce(`Reorder canceled for ${entry.ticketId}.`)
      return
    }

    const dispatchKeyboardMove = (
      req: ReorderTasksRequest,
      msg: string
    ) => {
      cur.refocus = true
      cur.announcement = msg
      if (opts.onReorderTasks) {
        opts.onReorderTasks(req)
      } else if (canDragBetweenGroups && (req.isCrossGroup || req.isParentChange)) {
        reportFailure(
          ctx,
          applyTaskDropMutations(ctx, req, opts.groupBy, {
            expandedSubtasks: opts.expandedSubtasks,
            rootParentTaskName: opts.rootParentTaskName,
          })
        )
      }

      if (doc.querySelector('[data-latm-modal]') || handleEl.isConnected) {
        if (doc.querySelector('[data-latm-modal]')) {
          keyboardGrabStateByDoc.delete(doc)
          handleEl.setAttribute('aria-pressed', 'false')
          entry.rowEl.classList.remove('latm-task-row-kbd-grabbed')
        } else {
          cur.refocus = false
        }
      }
    }

    const curIdx = renderedEntries.findIndex((r) => r.lowerName === entry.lowerName)
    if (curIdx === -1) return
    const forbidden = collectForbiddenDropTargets([entry.lowerName], allTasks)

    if (e.key === 'ArrowRight' && showSubtasks) {
      e.preventDefault()
      e.stopPropagation()
      let prevSibling: RenderedTaskEntry | null = null
      for (let i = curIdx - 1; i >= 0; i--) {
        const cand = renderedEntries[i]
        if (cand.groupKey !== entry.groupKey || cand.depth < entry.depth) break
        if (cand.parentLowerName === entry.parentLowerName) {
          prevSibling = cand
          break
        }
      }
      if (!prevSibling || forbidden.has(prevSibling.lowerName)) {
        announce(`Cannot nest ${entry.ticketId} further here.`)
        return
      }
      dispatchKeyboardMove(
        {
          draggedTaskNames: [entry.originalName],
          targetTaskName: prevSibling.originalName,
          position: 'inside',
          targetGroup: group,
          targetParentName: prevSibling.originalName,
          isCrossGroup: false,
          isParentChange: true,
        },
        `Nested ${entry.ticketId} under ${prevSibling.ticketId}.`
      )
      return
    }

    if (e.key === 'ArrowLeft' && showSubtasks && entry.depth > 0 && entry.parentLowerName) {
      e.preventDefault()
      e.stopPropagation()
      const parentEntry = renderedEntries.find(
        (r) => r.lowerName === entry.parentLowerName && r.groupKey === entry.groupKey
      )
      if (!parentEntry) return
      dispatchKeyboardMove(
        {
          draggedTaskNames: [entry.originalName],
          targetTaskName: parentEntry.originalName,
          position: 'after',
          targetGroup: group,
          targetParentName: parentEntry.parentOriginalName,
          isCrossGroup: false,
          isParentChange: true,
        },
        `Moved ${entry.ticketId} out of ${parentEntry.ticketId}.`
      )
      return
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      e.stopPropagation()
      const step = e.key === 'ArrowUp' ? -1 : 1
      let nextIdx = curIdx + step
      while (
        nextIdx >= 0 &&
        nextIdx < renderedEntries.length &&
        (forbidden.has(renderedEntries[nextIdx].lowerName) ||
          Boolean(
            renderedEntries[nextIdx].parentLowerName &&
            forbidden.has(renderedEntries[nextIdx].parentLowerName!)
          ))
      ) {
        nextIdx += step
      }
      if (nextIdx < 0 || nextIdx >= renderedEntries.length) {
        announce(
          e.key === 'ArrowUp'
            ? `${entry.ticketId} is at the top of the list.`
            : `${entry.ticketId} is at the bottom of the list.`
        )
        return
      }

      const targetEntry = renderedEntries[nextIdx]
      const targetGroupEntry = renderedGroups.find(
        (g) => g.group.key === targetEntry.groupKey
      )
      const targetTask = targetGroupEntry
        ? getTaskRecord(targetEntry.lowerName, targetGroupEntry.group)
        : null
      if (!targetGroupEntry || !targetTask) return

      const position = e.key === 'ArrowUp' ? 'before' : 'after'
      const isCrossGroup = targetEntry.groupKey !== entry.groupKey
      const isParentChange =
        (entry.parentLowerName ?? null) !== (targetEntry.parentLowerName ?? null)
      dispatchKeyboardMove(
        {
          draggedTaskNames: [entry.originalName],
          targetTaskName: targetTask.originalName,
          position,
          targetGroup: targetGroupEntry.group,
          targetParentName: targetEntry.parentOriginalName,
          isCrossGroup,
          isParentChange,
        },
        `Moved ${entry.ticketId} to position ${nextIdx + 1} of ${renderedEntries.length}.`
      )
    }
  }

  /** Drag handle lost focus (delegated `focusout`): drop an un-moved keyboard grab. */
  const onHandleBlur = (entry: RenderedTaskEntry) => {
    const cur = keyboardGrabStateByDoc.get(doc)
    if (cur && cur.ticketId === entry.ticketId && !cur.refocus) {
      keyboardGrabStateByDoc.delete(doc)
      entry.handleEl?.setAttribute('aria-pressed', 'false')
      entry.rowEl.classList.remove('latm-task-row-kbd-grabbed')
    }
  }

  // Rendered rows by element (delegated events) and by task (in-place patches).
  let rowMetaByEl = new WeakMap<HTMLElement, RowMeta>()
  const rowMetaByLower = new Map<string, RowMeta>()
  const setRowMeta = (meta: RowMeta) => {
    rowMetaByEl.set(meta.rowEl, meta)
    rowMetaByLower.set(meta.lowerName, meta)
  }

  /** Marks a row's handle as keyboard-grabbed when the document's grab targets its task. */
  const applyKeyboardGrabState = (entry: RenderedTaskEntry) => {
    if (!canDragRows || !entry.handleEl) return
    const isGrabbed = keyboardGrabStateByDoc.get(doc)?.ticketId === entry.ticketId
    entry.handleEl.setAttribute('aria-pressed', String(isGrabbed))
    entry.rowEl.classList.toggle('latm-task-row-kbd-grabbed', isGrabbed)
  }

  /** Registers a freshly rendered row (selection, drag hit-testing, delegated events). */
  const registerRow = (info: RenderedRowInfo, groupEntry: RenderedGroupEntry) => {
    setRowMeta({ ...info, groupEntry })
    const entry = info.entry
    if (!entry) return
    renderedEntries.push(entry)
    groupEntry.entries.push(entry)
    groupEntry.rootLowerNames.push(entry.lowerName)
    selection.registerItem(entry.lowerName, entry.rowEl, entry.checkboxEl)
    applyKeyboardGrabState(entry)
  }

  const rowRenderOptions = (
    groupEntry: RenderedGroupEntry,
    depth: number,
    parentOriginalName: string | null,
    onRow: (info: RenderedRowInfo, groupEntry: RenderedGroupEntry) => void,
    rowOnly = false
  ): TaskRowRenderOptions => ({
    depth,
    parentOriginalName,
    group: groupEntry.group,
    subtaskIndex,
    contextLowerNames,
    forcedExpandedLowerNames,
    getSubtaskProgress: getSubtaskProgressFor,
    showSubtasks,
    viewMode,
    activeSortBy: opts.activeSortBy,
    hideProjectPill: hideProjectColumn,
    lockedProjectName: opts.lockedProjectName ?? null,
    defaultStatusForQuickAdd: opts.defaultStatusForQuickAdd,
    expandedSubtasks: opts.expandedSubtasks,
    canDrag: canDragRows,
    activeControllers,
    onRowRendered: (info) => onRow(info, groupEntry),
    rowOnly,
  })

  // -------------------------------------------------------------------------------------
  // Delegated row events (S6.7): one set of listeners on the list container instead of
  // ~10-15 per row. Row controls are found by `data-latm-row-action` / `.latm-drag-handle`
  // and their row by `rowMetaByEl`; the task is read from the store when the event fires.
  // Each handler stops propagation at the container, like the old per-control listeners
  // did at the control (the Hub mount also stops `mousedown`/`click` from reaching Logseq).
  // -------------------------------------------------------------------------------------
  const rowMetaFor = (el: HTMLElement | null): RowMeta | null => {
    const rowEl = el?.closest<HTMLElement>('.latm-task-row')
    if (!rowEl || !container.contains(rowEl)) return null
    return rowMetaByEl.get(rowEl) ?? null
  }
  const latestTask = (meta: RowMeta): TaskRecord | null =>
    store.getTask(meta.lowerName) ?? opts.tasks.find((t) => t.lowerName === meta.lowerName) ?? null
  /** The row control (`data-latm-row-action` or drag handle) an event targets, if any. */
  const rowControlFor = (target: HTMLElement | null): HTMLElement | null => {
    const el = target?.closest<HTMLElement>('[data-latm-row-action], .latm-drag-handle')
    return el && rowMetaFor(el) ? el : null
  }

  const onListMouseDown = (e: MouseEvent) => {
    // Keep focus where it is and Logseq's outliner out of it (was per control).
    if (!rowControlFor(asHostElement(e.target))) return
    e.preventDefault()
    e.stopPropagation()
  }

  const onListClickCapture = (e: MouseEvent) => {
    // Row click while selecting adds subtask rows too (root rows: `SelectionController`).
    if (!opts.selectRowsOnClickWhenSelecting) return
    const target = asHostElement(e.target)
    const meta = rowMetaFor(target)
    if (!meta?.entry || meta.depth === 0) return
    if (target?.closest('.latm-row-select, .latm-drag-handle, .latm-subtask-toggle')) return
    if (selection.selectForRowClick(meta.lowerName, e.shiftKey)) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  const onListClick = (e: MouseEvent) => {
    const controlEl = rowControlFor(asHostElement(e.target))
    if (!controlEl) return
    e.preventDefault()
    e.stopPropagation()
    const action = controlEl.getAttribute('data-latm-row-action')
    if (!action || !ROW_ACTIONS.has(action)) return // drag handle: click does nothing
    if ((controlEl as HTMLButtonElement).disabled) return
    const meta = rowMetaFor(controlEl)
    if (!meta) return
    if (action === 'subtask-toggle') {
      if (forcedExpandedLowerNames.has(meta.lowerName)) return
      if (opts.expandedSubtasks.has(meta.lowerName)) opts.expandedSubtasks.delete(meta.lowerName)
      else opts.expandedSubtasks.add(meta.lowerName)
      renderGroupedList(container, ctx, opts)
      return
    }
    const task = latestTask(meta)
    if (!task) return
    dispatchRowAction(ctx, action as Exclude<RowAction, 'subtask-toggle'>, task, controlEl, e.shiftKey)
  }

  const onListPointerDown = (e: PointerEvent) => {
    if (!canDragRows) return
    const target = asHostElement(e.target)
    const meta = rowMetaFor(target)
    if (!meta?.entry) return
    const fromHandle = Boolean(meta.entry.handleEl && target && meta.entry.handleEl.contains(target))
    startPointerDrag(e, meta.entry, meta.groupEntry.group, fromHandle)
  }

  const handleEntryFor = (target: HTMLElement | null): RowMeta | null => {
    const handle = target?.closest<HTMLElement>('.latm-drag-handle')
    if (!handle) return null
    const meta = rowMetaFor(handle)
    return meta?.entry?.handleEl === handle ? meta : null
  }

  const onListKeyDown = (e: KeyboardEvent) => {
    if (!canDragRows) return
    const meta = handleEntryFor(asHostElement(e.target))
    if (meta?.entry) onHandleKeydown(e, meta.entry, meta.groupEntry.group)
  }

  // Set while a patch swaps rows, so the old handle's focus loss never drops a grab.
  let patchingRows = false
  const onListFocusOut = (e: FocusEvent) => {
    if (!canDragRows || patchingRows) return
    const meta = handleEntryFor(asHostElement(e.target))
    if (meta?.entry) onHandleBlur(meta.entry)
  }

  container.addEventListener('mousedown', onListMouseDown)
  container.addEventListener('click', onListClickCapture, true)
  container.addEventListener('click', onListClick)
  container.addEventListener('pointerdown', onListPointerDown)
  container.addEventListener('keydown', onListKeyDown)
  container.addEventListener('focusout', onListFocusOut)
  activeCleanups.push(() => {
    container.removeEventListener('mousedown', onListMouseDown)
    container.removeEventListener('click', onListClickCapture, true)
    container.removeEventListener('click', onListClick)
    container.removeEventListener('pointerdown', onListPointerDown)
    container.removeEventListener('keydown', onListKeyDown)
    container.removeEventListener('focusout', onListFocusOut)
    rowMetaByEl = new WeakMap()
    rowMetaByLower.clear()
  })

  for (const group of groups) {
    const groupEl = doc.createElement('div')
    groupEl.className = 'latm-group forbid-edit'
    groupEl.setAttribute('data-latm-group-key', group.key)
    const isCollapsed = !opts.hideGroupHeader && opts.collapsedGroups.has(group.key)
    if (isCollapsed) groupEl.classList.add('latm-group-collapsed')

    const groupRootLowers: string[] = []
    const groupEntries: RenderedTaskEntry[] = []
    let groupChk: HTMLInputElement | null = null
    let quickInputRef: HTMLInputElement | null = null
    let groupCountEl: HTMLElement | null = null
    let groupProgressEls: RenderedGroupEntry['progressEls'] = null

    if (!opts.hideGroupHeader) {
      // Flat Linear-style hairline section header
      const header = doc.createElement('div')
      header.className = 'latm-group-header'

      const leftPart = doc.createElement('div')
      leftPart.className = 'latm-group-header-left'

      groupChk = doc.createElement('input')
      groupChk.type = 'checkbox'
      groupChk.className = 'latm-row-select latm-group-select forbid-edit'
      groupChk.setAttribute('data-latm-group-select', group.key)
      groupChk.title = `Select all tasks in ${group.label}`
      groupChk.setAttribute('aria-label', `Select all tasks in ${group.label}`)
      // Reads `groupRootLowers` live: it is filled as this group's rows register below.
      selection.registerGroup(groupRootLowers, groupChk)
      leftPart.appendChild(groupChk)

      const chevBtn = doc.createElement('button')
      chevBtn.type = 'button'
      chevBtn.className = 'latm-icon-btn latm-group-toggle forbid-edit'
      chevBtn.setAttribute('aria-label', isCollapsed ? 'Expand group' : 'Collapse group')
      chevBtn.appendChild(createUiIcon(doc, isCollapsed ? 'chevronRight' : 'chevronDown', 12))
      chevBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      chevBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (opts.collapsedGroups.has(group.key)) {
          opts.collapsedGroups.delete(group.key)
        } else {
          opts.collapsedGroups.add(group.key)
        }
        renderGroupedList(container, ctx, opts)
      })
      leftPart.appendChild(chevBtn)

      const meta = doc.createElement('div')
      meta.className = 'latm-group-meta'

      if (group.kind === 'project' && group.project) {
        const proj = group.project
        const st = resolveStatusDefinition('project', proj.status, settings)

        const statusBtn = doc.createElement('button')
        statusBtn.type = 'button'
        statusBtn.className = 'latm-pill-status-btn forbid-edit'
        statusBtn.title = `Project Status: ${st.name}`
        statusBtn.appendChild(createStatusIcon(doc, st.icon, st.color, 14))
        statusBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        statusBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          openStatusPopover(doc, toAnchorRect(statusBtn), {
            entityType: 'project',
            statuses: settings.projectStatuses,
            statusGroups: settings.projectStatusGroups,
            currentStatus: proj.status,
            onSelect: (nextStatus) => {
              reportFailure(
                ctx,
                mutations.updateProjectFields(proj.originalName, { status: nextStatus })
              )
            },
          })
        })

        const ticket = doc.createElement('span')
        ticket.className = 'latm-group-ticket'
        ticket.textContent = proj.ticketId

        const titleBtn = doc.createElement('button')
        titleBtn.type = 'button'
        titleBtn.className = 'latm-group-title-btn forbid-edit'
        appendRichTitle(doc, titleBtn, proj.title, ctx.openPage)
        titleBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        titleBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          ctx.openPage(proj.originalName, e.shiftKey)
        })

        const countSpan = doc.createElement('span')
        countSpan.className = 'latm-group-count'
        countSpan.textContent = String(countMatchingGroupTasks(group, filteredTree))
        groupCountEl = countSpan

        leftPart.append(ticket, statusBtn, titleBtn, countSpan)

        const prog = getProgressFromMap(
          (projectProgress ??= buildProjectProgressMap(allTasks, settings)),
          proj.lowerName
        )
        const progWrap = doc.createElement('span')
        progWrap.className = 'latm-progress-bar-wrap'
        const track = doc.createElement('span')
        track.className = 'latm-progress-track'
        const fill = doc.createElement('span')
        fill.className = 'latm-progress-fill'
        fill.style.width = `${prog.percent}%`
        track.appendChild(fill)
        const cnt = doc.createElement('span')
        cnt.className = 'latm-tabular-nums'
        cnt.textContent = `${prog.completed}/${prog.total}`
        progWrap.append(track, cnt)
        groupProgressEls = { fill, count: cnt }
        meta.appendChild(progWrap)

        if (proj.targetDate) {
          const dueBadge = doc.createElement('span')
          const overdue = isDateOverdue(
            proj.targetDate,
            isStatusClosed('project', st, settings),
            undefined,
            store.dateFormat
          )
          dueBadge.className = `latm-tabular-nums ${overdue ? 'latm-text-danger' : ''}`
          dueBadge.textContent = formatShortDateDisplay(proj.targetDate, undefined, store.dateFormat)
          meta.appendChild(dueBadge)
        }
      } else if (group.kind === 'statusGroup' && group.statusGroupDef) {
        const sampleStatus = settings.taskStatuses.find(
          (s) => s.group.toLowerCase() === group.statusGroupDef!.id.toLowerCase()
        )
        if (sampleStatus) {
          leftPart.appendChild(createStatusIcon(doc, sampleStatus.icon, sampleStatus.color, 14))
        } else {
          leftPart.appendChild(createUiIcon(doc, 'layers', 13))
        }
        const lbl = doc.createElement('span')
        lbl.className = 'latm-group-label'
        lbl.textContent = group.label
        const countSpan = doc.createElement('span')
        countSpan.className = 'latm-group-count'
        countSpan.textContent = String(countMatchingGroupTasks(group, filteredTree))
        groupCountEl = countSpan
        leftPart.append(lbl, countSpan)
      } else if (group.kind === 'status' && group.statusDef) {
        leftPart.appendChild(
          createStatusIcon(doc, group.statusDef.icon, group.statusDef.color, 14)
        )
        const lbl = doc.createElement('span')
        lbl.className = 'latm-group-label'
        lbl.textContent = group.label
        const countSpan = doc.createElement('span')
        countSpan.className = 'latm-group-count'
        countSpan.textContent = String(countMatchingGroupTasks(group, filteredTree))
        groupCountEl = countSpan
        leftPart.append(lbl, countSpan)
      } else if (group.kind === 'priority') {
        leftPart.appendChild(createPriorityIcon(doc, group.priority ?? null, 13))
        const lbl = doc.createElement('span')
        lbl.className = 'latm-group-label'
        lbl.textContent = group.label
        const countSpan = doc.createElement('span')
        countSpan.className = 'latm-group-count'
        countSpan.textContent = String(countMatchingGroupTasks(group, filteredTree))
        groupCountEl = countSpan
        leftPart.append(lbl, countSpan)
      } else {
        leftPart.appendChild(createUiIcon(doc, 'tasks', 13))
        const lbl = doc.createElement('span')
        lbl.className = 'latm-group-label'
        lbl.textContent = group.label
        const countSpan = doc.createElement('span')
        countSpan.className = 'latm-group-count'
        countSpan.textContent = String(countMatchingGroupTasks(group, filteredTree))
        groupCountEl = countSpan
        leftPart.append(lbl, countSpan)
      }

      const addBtn = doc.createElement('button')
      addBtn.type = 'button'
      addBtn.className = 'latm-icon-btn forbid-edit'
      addBtn.title = `Add task to ${group.label}`
      addBtn.appendChild(createUiIcon(doc, 'plus', 13))
      addBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      addBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (quickInputRef && !isCollapsed) {
          quickInputRef.focus()
        } else {
          const defaults = getGroupDefaults(
            group,
            opts.lockedProjectName ?? null,
            settings,
            opts.defaultStatusForQuickAdd
          )
          ctx.openCreateTaskModal({
            project: defaults.project,
            status: defaults.status,
            priority: defaults.priority,
            parentTask: rootParentOriginalName ?? undefined,
          })
        }
      })
      meta.appendChild(addBtn)

      header.append(leftPart, meta)
      groupEl.appendChild(header)
    }

    const groupEntry: RenderedGroupEntry = {
      group,
      groupEl,
      checkboxEl: groupChk,
      rootLowerNames: groupRootLowers,
      entries: groupEntries,
      countEl: groupCountEl,
      progressEls: groupProgressEls,
    }
    renderedGroups.push(groupEntry)

    if (!isCollapsed) {
      const body = doc.createElement('div')
      body.className = 'latm-group-body'

      if (group.tasks.length === 0) {
        if (!opts.hideEmptyGroupMessage) {
          const emptyMsg = doc.createElement('div')
          emptyMsg.className = 'latm-empty-group-msg'
          emptyMsg.textContent = 'No tasks in this group yet.'
          body.appendChild(emptyMsg)
        }
      } else {
        for (const task of group.tasks) {
          renderTaskRowAndSubtasks(
            body,
            ctx,
            task,
            rowRenderOptions(groupEntry, 0, rootParentOriginalName, registerRow)
          )
        }
      }

      // Inline Quick-Add Hairline Row
      const quickRow = doc.createElement('div')
      quickRow.className = 'latm-quick-add-row forbid-edit'
      const plusBtn = doc.createElement('button')
      plusBtn.type = 'button'
      plusBtn.className = 'latm-icon-btn latm-quick-add-icon forbid-edit'
      plusBtn.setAttribute('data-latm-quick-add-modal-btn', group.key)
      plusBtn.title = rootParentOriginalName
        ? 'Open New Subtask dialog'
        : `Open New Task dialog for ${group.label}`
      plusBtn.setAttribute('aria-label', plusBtn.title)
      plusBtn.appendChild(createUiIcon(doc, 'plus', 12))
      plusBtn.addEventListener('mousedown', (e) => {
        e.preventDefault()
        e.stopPropagation()
      })
      plusBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const defaults = getGroupDefaults(
          group,
          opts.lockedProjectName ?? null,
          settings,
          opts.defaultStatusForQuickAdd
        )
        ctx.openCreateTaskModal({
          project: defaults.project,
          status: defaults.status,
          priority: defaults.priority,
          parentTask: rootParentOriginalName ?? undefined,
        })
      })

      const quickInput = doc.createElement('input')
      quickInput.type = 'text'
      quickInput.className = 'latm-quick-add-input forbid-edit'
      quickInput.placeholder =
        opts.quickAddPlaceholder ??
        (rootParentOriginalName ? 'Add subtask...' : `Add task to ${group.label}...`)
      quickInputRef = quickInput
      const quickAc = ctx.searchPages
        ? new PageAutocompleteController({
          doc,
          input: quickInput,
          searchPages: ctx.searchPages,
        })
        : null
      if (quickAc) activeControllers.push(quickAc)
      quickInput.addEventListener('mousedown', (e) => e.stopPropagation())
      quickInput.addEventListener('click', (e) => e.stopPropagation())
      const onQuickAddKeydown = async (e: KeyboardEvent) => {
        e.stopPropagation()
        if (quickAc?.handleKeyDown(e)) return
        if (e.key === 'Escape') {
          e.preventDefault()
          quickInput.blur()
          return
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          const rawTitle = quickInput.value.trim()
          if (!rawTitle) return
          try {
            const defaults = getGroupDefaults(
              group,
              opts.lockedProjectName ?? null,
              settings,
              opts.defaultStatusForQuickAdd
            )
            quickInput.disabled = true
            const res = await mutations.createTask({
              title: rawTitle,
              ...defaults,
              ...(rootParentOriginalName ? { parentTask: rootParentOriginalName } : {}),
            })
            quickInput.value = ''
            if (res.titleChanged) {
              ctx.showToast(`Title adjusted to "${res.task.title}"`, 'info')
            }
          } catch (err) {
            ctx.showToast((err as Error).message, 'warning')
          } finally {
            quickInput.disabled = false
          }
        }
      }
      quickInput.addEventListener('keydown', (e) => void onQuickAddKeydown(e))
      quickRow.append(plusBtn, quickInput)
      body.appendChild(quickRow)

      groupEl.appendChild(body)
    }

    listHost.appendChild(groupEl)
  }

  // Prune selections that are no longer visible in the rendered tree, then sync the DOM.
  selection.endRender()

  // Reveal whole row when keyboard focus enters a drag handle
  const onContainerFocusIn = (e: FocusEvent) => {
    const target = asHostElement(e.target)
    if (!target || typeof target.matches !== 'function') return
    try {
      if (!target.matches('.latm-drag-handle:focus-visible')) return
    } catch {
      if (!target.matches('.latm-drag-handle')) return
    }
    const rowEl = target.closest('.latm-task-row') as HTMLElement | null
    rowEl?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  container.addEventListener('focusin', onContainerFocusIn)
  activeCleanups.push(() => {
    container.removeEventListener('focusin', onContainerFocusIn)
  })

  // Restore focus + announce after keyboard grab-move-drop re-render
  const pendingKbd = keyboardGrabStateByDoc.get(doc)
  applyRowHeights(container, rowLayout)
  const cancelScrollAnchor = restoreScrollAnchor(container, rowLayout)

  if (pendingKbd) {
    const grabbedEntry = renderedEntries.find((r) => r.ticketId === pendingKbd.ticketId)
    if (grabbedEntry && pendingKbd.refocus) {
      // Detached (full view re-render): leave it to `flushPendingKeyboardGrabFocus`.
      if (container.isConnected) {
        if (grabbedEntry.handleEl) {
          // Keep the moved row in view; don't let the anchor pass scroll it back.
          cancelScrollAnchor()
          grabbedEntry.rowEl.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
          grabbedEntry.handleEl.focus({ preventScroll: true })
        }
        pendingKbd.refocus = false
      }
    } else if (!grabbedEntry) {
      keyboardGrabStateByDoc.delete(doc)
    }
    if (pendingKbd.announcement) {
      const msg = pendingKbd.announcement
      pendingKbd.announcement = null
      announce(msg)
    }
  }

  syncTicketColumnWidth(container)

  // -------------------------------------------------------------------------------------
  // In-place single-task patch (S6.7); see `patchGroupedList` for the contract.
  // -------------------------------------------------------------------------------------
  const configKey = listConfigKey(opts)
  let signature = computeListSignature(groups, filteredTree, opts)

  /** Where focus was inside `rowEl`, as a selector to find the same control in its replacement. */
  const describeRowFocus = (rowEl: HTMLElement): string | null => {
    const active = asHostElement(doc.activeElement)
    if (!active || !rowEl.contains(active)) return null
    const action = active.getAttribute('data-latm-row-action')
    if (action) return `[data-latm-row-action="${action}"]`
    if (active.matches('.latm-drag-handle')) return '.latm-drag-handle'
    if (active.matches('.latm-row-select')) return '.latm-row-select'
    return null
  }

  /** Rebuilds one rendered row from the latest record and swaps it in place. */
  const replaceRow = (meta: RowMeta, task: TaskRecord) => {
    let built: RenderedRowInfo | null = null
    const frag = doc.createDocumentFragment()
    renderTaskRowAndSubtasks(
      frag,
      ctx,
      task,
      rowRenderOptions(
        meta.groupEntry,
        meta.depth,
        meta.parentOriginalName,
        (info) => {
          built = info
        },
        true
      )
    )
    const next = built as RenderedRowInfo | null
    if (!next) return
    const oldRow = meta.rowEl
    const focusSelector = describeRowFocus(oldRow)
    copyRowIntrinsicSize(oldRow, next.rowEl)

    const oldEntry = meta.entry
    const newEntry = next.entry
    if (oldEntry && newEntry) {
      // Subtask rows and the add-subtask row stay; the entry keeps pointing at the latter.
      newEntry.addSubtaskRowEl = oldEntry.addSubtaskRowEl
      const idx = renderedEntries.indexOf(oldEntry)
      if (idx !== -1) renderedEntries[idx] = newEntry
      const groupIdx = meta.groupEntry.entries.indexOf(oldEntry)
      if (groupIdx !== -1) meta.groupEntry.entries[groupIdx] = newEntry
      selection.replaceItem(meta.lowerName, newEntry.rowEl, newEntry.checkboxEl)
      applyKeyboardGrabState(newEntry)
    }

    patchingRows = true
    try {
      oldRow.replaceWith(next.rowEl)
    } finally {
      patchingRows = false
    }
    rowMetaByEl.delete(oldRow)
    setRowMeta({ ...meta, rowEl: next.rowEl, entry: newEntry })
    if (focusSelector) {
      next.rowEl.querySelector<HTMLElement>(focusSelector)?.focus({ preventScroll: true })
    }
  }

  /** Updates every group header's task count and project progress in place. */
  const updateGroupHeaders = () => {
    for (const grp of renderedGroups) {
      if (grp.countEl) {
        const text = String(countMatchingGroupTasks(grp.group, filteredTree))
        if (grp.countEl.textContent !== text) grp.countEl.textContent = text
      }
      const proj = grp.group.kind === 'project' ? grp.group.project : null
      if (grp.progressEls && proj) {
        const prog = getProgressFromMap(
          (projectProgress ??= buildProjectProgressMap(allTasks, settings)),
          proj.lowerName
        )
        const width = `${prog.percent}%`
        if (grp.progressEls.fill.style.width !== width) grp.progressEls.fill.style.width = width
        const text = `${prog.completed}/${prog.total}`
        if (grp.progressEls.count.textContent !== text) grp.progressEls.count.textContent = text
      }
    }
  }

  groupedListPatchers.set(container, (nextOpts, change) => {
    if (activeDragCleanup || !container.isConnected) return false
    // A new parent always moves the row (and changes both parents' subtask rows).
    if ((change.prev.parentTask ?? '').toLowerCase() !== (change.next.parentTask ?? '').toLowerCase()) {
      return false
    }
    if (
      listConfigKey(nextOpts) !== configKey ||
      nextOpts.collapsedGroups !== opts.collapsedGroups ||
      nextOpts.expandedSubtasks !== opts.expandedSubtasks ||
      nextOpts.selectedTasks !== opts.selectedTasks ||
      nextOpts.selectionAnchor !== opts.selectionAnchor
    ) {
      return false
    }
    const nextTree = buildTree(nextOpts)
    const nextGroups = buildGroups(nextOpts, nextTree)
    if (nextGroups.length !== renderedGroups.length) return false
    const nextSignature = computeListSignature(nextGroups, nextTree, nextOpts)
    if (
      nextSignature.length !== signature.length ||
      nextSignature.some((part, i) => part !== signature[i])
    ) {
      return false
    }

    // Same rows in the same places: adopt the new data, then rebuild only the rows whose
    // content can depend on this task (itself, plus its ancestors' subtask progress).
    opts = nextOpts
    allTasks = store.getAllTasks()
    filteredTree = nextTree
    subtaskIndex = nextTree.subtaskIndex
    contextLowerNames = nextTree.contextLowerNames
    forcedExpandedLowerNames = nextTree.forcedExpandedLowerNames
    groups = nextGroups
    signature = nextSignature
    projectProgress = null
    subtaskProgress = null
    renderedGroups.forEach((grp, i) => {
      grp.group = nextGroups[i]
    })

    const seen = new Set<string>()
    let cur: TaskRecord | null = store.getTask(change.lowerName) ?? change.next
    while (cur && !seen.has(cur.lowerName)) {
      seen.add(cur.lowerName)
      const meta = rowMetaByLower.get(cur.lowerName)
      if (meta) replaceRow(meta, cur)
      cur = cur.parentTask ? store.getTask(cur.parentTask) ?? null : null
    }
    updateGroupHeaders()
    // Selected classes / checkbox state on the new rows (also refreshes the bulk bar).
    selection.sync()
    return true
  })
}

function getGroupDefaults(
  group: TaskGroup,
  lockedProjectName: string | null,
  settings: UiContext['store']['settings'],
  defaultStatusForQuickAdd?: string
): { project?: string | null; status?: string; priority?: Priority | null } {
  const defaults: { project?: string | null; status?: string; priority?: Priority | null } = {}
  if (defaultStatusForQuickAdd) {
    defaults.status = defaultStatusForQuickAdd
  }
  if (lockedProjectName) {
    defaults.project = lockedProjectName
  }
  if (group.kind === 'project' && group.project) {
    defaults.project = group.project.originalName
  } else if (group.kind === 'statusGroup' && group.statusGroupDef) {
    defaults.status = getPrimaryStatusForGroup('task', group.statusGroupDef.id, settings)
  } else if (group.kind === 'status' && group.statusDef) {
    defaults.status = group.statusDef.name
  } else if (group.kind === 'priority') {
    defaults.priority = group.priority ?? null
  }
  return defaults
}

async function handleDropIntoGroup(
  ctx: UiContext,
  taskOriginalName: string,
  groupBy: HubGroupBy,
  group: TaskGroup
): Promise<void> {
  const task = ctx.store.getTask(taskOriginalName)
  if (!task) return

  if (groupBy === 'project') {
    const targetProject =
      group.kind === 'project' && group.project ? group.project.originalName : null
    if ((task.project ?? '').toLowerCase() === (targetProject ?? '').toLowerCase()) return
    await ctx.mutations.updateTaskFields(task.originalName, { project: targetProject })
  } else if (groupBy === 'statusGroup' && group.statusGroupDef) {
    const curGroup = resolveStatusGroup('task', task.status, ctx.store.settings)
    if (curGroup.id === group.statusGroupDef.id) return
    const nextStatus = getPrimaryStatusForGroup(
      'task',
      group.statusGroupDef.id,
      ctx.store.settings
    )
    await ctx.mutations.updateTaskFields(task.originalName, { status: nextStatus })
  } else if (groupBy === 'status' && group.statusDef) {
    if (task.status.toLowerCase() === group.statusDef.name.toLowerCase()) return
    await ctx.mutations.updateTaskFields(task.originalName, { status: group.statusDef.name })
  } else if (groupBy === 'priority') {
    const targetPrio = group.priority ?? null
    if (task.priority === targetPrio) return
    await ctx.mutations.updateTaskFields(task.originalName, { priority: targetPrio })
  }
}

/** Row control kinds handled by the list's delegated listeners (`data-latm-row-action`). */
type RowAction =
  | 'subtask-toggle'
  | 'status'
  | 'priority'
  | 'date'
  | 'labels'
  | 'project-open'
  | 'project-pick'

/**
 * Runs a row control's action for `task` (the latest record, looked up when the event fires,
 * so a row patched in place or rendered from an older record never edits stale data).
 * `subtask-toggle` is handled by the caller (it re-renders the list).
 */
function dispatchRowAction(
  ctx: UiContext,
  action: Exclude<RowAction, 'subtask-toggle'>,
  task: TaskRecord,
  actionEl: HTMLElement,
  shiftKey: boolean
): void {
  const { doc, store, mutations } = ctx
  const settings = store.settings
  const update = (patch: Parameters<typeof mutations.updateTaskFields>[1]) =>
    reportFailure(ctx, mutations.updateTaskFields(task.originalName, patch))

  switch (action) {
    case 'status':
      openStatusPopover(doc, toAnchorRect(actionEl), {
        entityType: 'task',
        statuses: settings.taskStatuses,
        statusGroups: settings.taskStatusGroups,
        currentStatus: task.status,
        onSelect: (nextStatus) => update({ status: nextStatus }),
      })
      return
    case 'priority':
      openPriorityPicker(doc, toAnchorRect(actionEl), task.priority, (prio) => update({ priority: prio }))
      return
    case 'date':
      openDatePicker(doc, toAnchorRect(actionEl), {
        currentRaw: task.due,
        dateFormat: store.dateFormat,
        startOfWeek: store.startOfWeek,
        onSelect: (formatted) => update({ due: formatted }),
        onClear: () => update({ due: null }),
      })
      return
    case 'labels':
      openLabelsPicker(doc, toAnchorRect(actionEl), {
        selectedLabels: task.labels,
        live: liveEntityLabels(store, 'task', task.originalName),
        availableLabels: Array.from(store.allLabels),
        labelColors: settings.labelColors,
        onLabelColorChange: labelColorSaver(ctx),
        onChange: (nextLabels) => update({ labels: nextLabels }),
      })
      return
    case 'project-open': {
      const proj = task.project ? store.getProject(task.project) : null
      if (proj) ctx.openPage(proj.originalName, shiftKey)
      return
    }
    case 'project-pick': {
      // The pill's edit button anchors on the whole pill, like the old per-row handler did.
      const anchorEl = actionEl.closest<HTMLElement>('.latm-row-proj-pill') ?? actionEl
      openProjectPicker(doc, toAnchorRect(anchorEl), {
        projects: store.getAllProjects(),
        currentProject: task.project,
        settings,
        onSelect: (projName) => update({ project: projName }),
        onCreateNewProject: (title) => {
          reportFailure(
            ctx,
            createProjectInline(ctx, title).then(async (created) => {
              if (created) {
                await mutations.updateTaskFields(task.originalName, {
                  project: created.originalName,
                })
              }
            })
          )
        },
      })
      return
    }
  }
}

const ROW_ACTIONS: ReadonlySet<string> = new Set<RowAction>([
  'subtask-toggle',
  'status',
  'priority',
  'date',
  'labels',
  'project-open',
  'project-pick',
])

/**
 * Structural fingerprint of what `renderGroupedList` renders: each group's key and collapsed /
 * empty state and, in render order, each row's task, depth, context / expanded /
 * forced-expanded state and subtask count (which decides its chevron). Mirrors the renderer's
 * expansion rules. Two renders with equal signatures put the same rows in the same places,
 * so a single-task change can patch rows in place instead of re-rendering (S6.7).
 */
function computeListSignature(
  groups: readonly TaskGroup[],
  tree: ReturnType<typeof buildFilteredTaskTree>,
  opts: Pick<GroupedListOptions, 'hideGroupHeader' | 'collapsedGroups' | 'expandedSubtasks' | 'showSubtasks'>
): string[] {
  const showSubtasks = opts.showSubtasks !== false
  const out: string[] = []
  const visit = (task: TaskRecord, depth: number) => {
    const children = showSubtasks ? tree.subtaskIndex.childrenByParent.get(task.lowerName) ?? [] : []
    const forced = tree.forcedExpandedLowerNames.has(task.lowerName)
    const expanded = showSubtasks && (forced || opts.expandedSubtasks.has(task.lowerName))
    const isContext = tree.contextLowerNames.has(task.lowerName)
    out.push(
      `r\u0000${task.lowerName}\u0000${depth}\u0000${isContext ? 1 : 0}${expanded ? 1 : 0}${forced ? 1 : 0}\u0000${children.length}`
    )
    if (expanded) {
      for (const child of children) visit(child, depth + 1)
    }
  }
  for (const group of groups) {
    const collapsed = !opts.hideGroupHeader && opts.collapsedGroups.has(group.key)
    out.push(`g\u0000${group.key}\u0000${collapsed ? 1 : 0}\u0000${group.tasks.length === 0 ? 1 : 0}`)
    if (collapsed) continue
    for (const task of group.tasks) visit(task, 0)
  }
  return out
}

/** Options that must be unchanged (besides the task data) for an in-place patch. */
function listConfigKey(o: GroupedListOptions): string {
  return JSON.stringify([
    o.groupBy,
    o.viewMode === 'table' ? 'table' : 'list',
    o.showSubtasks !== false,
    o.activeSortBy ?? null,
    o.search ?? '',
    o.showCompleted,
    Boolean(o.hideProjectPillOnRows),
    Boolean(o.hideUnassignedIfEmpty),
    Boolean(o.hideGroupHeader),
    Boolean(o.hideEmptyGroupMessage),
    o.lockedProjectName ?? null,
    o.rootParentTaskName ?? null,
    o.quickAddPlaceholder ?? null,
    o.defaultStatusForQuickAdd ?? null,
    o.emptyMessage ?? null,
    Boolean(o.dismissSelectionOnOutsideClick),
    Boolean(o.selectRowsOnClickWhenSelecting),
    Boolean(o.onReorderTasks),
  ])
}

/** A row `renderTaskRowAndSubtasks` built (context rows have no `entry`). */
interface RenderedRowInfo {
  lowerName: string
  rowEl: HTMLElement
  entry: RenderedTaskEntry | null
  depth: number
  parentOriginalName: string | null
}

interface TaskRowRenderOptions {
  depth: number
  parentOriginalName: string | null
  group: TaskGroup
  subtaskIndex: ReturnType<typeof buildSubtaskIndex>
  contextLowerNames: ReadonlySet<string>
  forcedExpandedLowerNames: ReadonlySet<string>
  /** `O(1)` lookup into the render's shared `buildSubtaskProgressMap`. */
  getSubtaskProgress: (taskLowerName: string) => ProgressStats
  showSubtasks: boolean
  viewMode: TaskViewMode
  activeSortBy?: TaskSortBy
  hideProjectPill: boolean
  lockedProjectName: string | null
  defaultStatusForQuickAdd?: string
  expandedSubtasks: Set<string>
  canDrag: boolean
  activeControllers: PageAutocompleteController[]
  /**
   * Called for every row (context rows included) right after its entry exists, before its
   * subtasks render, so rows are reported in visual order.
   */
  onRowRendered: (info: RenderedRowInfo) => void
  /**
   * Build only this task's row (no subtask rows, no add-subtask row): an in-place row patch
   * (S6.7) keeps the rows around it.
   */
  rowOnly?: boolean
}

/**
 * Builds one task row (plus, unless `rowOnly`, its expanded subtasks and add-subtask row)
 * into `parentEl`. Row controls carry no listeners of their own: they are tagged with
 * `data-latm-row-action` (and the drag handle with `data-latm-drag-handle`) and handled by
 * the list container's delegated listeners in `renderGroupedList`, which look the current
 * task up when the event fires.
 */
function renderTaskRowAndSubtasks(
  parentEl: HTMLElement | DocumentFragment,
  ctx: UiContext,
  task: TaskRecord,
  opts: TaskRowRenderOptions
): void {
  const { doc, store, mutations } = ctx
  const settings = store.settings
  const statusDef = resolveStatusDefinition('task', task.status, settings)
  const doneOrCanceled = isStatusClosed('task', statusDef, settings)
  const directChildren = opts.showSubtasks
    ? opts.subtaskIndex.childrenByParent.get(task.lowerName) ?? []
    : []
  // Context rows are ancestors excluded by the explicit filters, kept only to preserve
  // hierarchy: read-only and excluded from selection, keyboard navigation and drag-and-drop.
  // Forced-expanded rows (context rows and other ancestors shown only for a matching
  // descendant) always render their children so the matches stay visible.
  const isContext = opts.contextLowerNames.has(task.lowerName)
  const isForcedExpanded = opts.forcedExpandedLowerNames.has(task.lowerName)
  const isExpanded =
    opts.showSubtasks && (isForcedExpanded || opts.expandedSubtasks.has(task.lowerName))
  const inClosedGroup = resolveStatusGroup('task', task.status, settings).isClosed === true
  const isTable = opts.viewMode === 'table'

  const row = doc.createElement('div')
  row.className = isTable ? 'latm-task-row latm-task-row-table forbid-edit' : 'latm-task-row forbid-edit'
  row.setAttribute('data-latm-task-ticket', task.ticketId)
  if (doneOrCanceled) row.classList.add('latm-task-row-done')
  if (inClosedGroup) row.classList.add('latm-task-row-closed')
  if (isContext) {
    row.classList.add('latm-task-row-context')
    row.setAttribute('data-latm-context-row', 'true')
    row.title = 'Shown for context: this parent task does not match the current filters'
  }
  if (opts.depth > 0) {
    row.classList.add('latm-task-row-subtask')
    row.setAttribute('data-latm-subtask-depth', String(opts.depth))
    if (!isTable) {
      const indentPx = 16 + opts.depth * LIST_SUBTASK_INDENT_PX
      row.style.paddingLeft = `${indentPx}px`
    }
  }
  const chkEl = doc.createElement('input')
  chkEl.type = 'checkbox'
  chkEl.className = 'latm-row-select forbid-edit'
  chkEl.setAttribute('data-latm-row-select', task.ticketId)
  chkEl.title = `Select ${task.ticketId}`
  chkEl.setAttribute('aria-label', `Select ${task.ticketId} ${task.title}`)

  if (isContext) {
    chkEl.disabled = true
    chkEl.tabIndex = -1
    chkEl.setAttribute('aria-hidden', 'true')
  }

  let handleEl: HTMLButtonElement | null = null
  if (opts.canDrag && !isContext) {
    handleEl = doc.createElement('button')
    handleEl.type = 'button'
    handleEl.className = 'latm-drag-handle forbid-edit'
    handleEl.setAttribute('data-latm-drag-handle', task.ticketId)
    handleEl.setAttribute('aria-label', `Drag to reorder ${task.ticketId} ${task.title}`)
    handleEl.setAttribute('aria-pressed', 'false')
    handleEl.title = 'Drag to reorder (or Space/Enter + Arrow keys)'
    handleEl.appendChild(createUiIcon(doc, 'grip', 11))
  }

  const entry: RenderedTaskEntry = {
    lowerName: task.lowerName,
    originalName: task.originalName,
    ticketId: task.ticketId,
    title: task.title,
    rowEl: row,
    handleEl,
    checkboxEl: chkEl,
    groupKey: opts.group.key,
    depth: opts.depth,
    parentLowerName: opts.parentOriginalName ? opts.parentOriginalName.toLowerCase() : null,
    parentOriginalName: opts.parentOriginalName,
    hasExpandedChildrenArea: isExpanded,
    addSubtaskRowEl: null,
  }
  opts.onRowRendered({
    lowerName: task.lowerName,
    rowEl: row,
    entry: isContext ? null : entry,
    depth: opts.depth,
    parentOriginalName: opts.parentOriginalName,
  })

  let subChev: HTMLButtonElement | null = null
  if (opts.showSubtasks) {
    subChev = doc.createElement('button')
    subChev.type = 'button'
    subChev.className = `latm-icon-btn latm-subtask-toggle forbid-edit ${directChildren.length === 0 ? 'latm-subtask-toggle-empty' : ''}`
    subChev.setAttribute('data-latm-subtask-toggle', task.ticketId)
    subChev.setAttribute('aria-expanded', String(isExpanded))
    subChev.setAttribute('aria-label', isExpanded ? 'Collapse subtasks' : 'Expand subtasks')
    subChev.title = isExpanded ? 'Collapse subtasks' : 'Expand subtasks'
    subChev.setAttribute('data-latm-row-action', 'subtask-toggle')
    subChev.appendChild(createUiIcon(doc, isExpanded ? 'chevronDown' : 'chevronRight', 12))
    if (isForcedExpanded) {
      subChev.disabled = true
      subChev.tabIndex = -1
      subChev.title = 'Expanded to show matching subtasks'
      subChev.setAttribute('aria-label', subChev.title)
    }
  }

  const createProjectCellContent = (): HTMLElement => {
    const proj = task.project ? store.getProject(task.project) : null
    if (proj) {
      const projPill = doc.createElement('span')
      projPill.className = 'latm-row-proj-pill forbid-edit'

      const pSt = resolveStatusDefinition('project', proj.status, settings)
      const projLinkBtn = doc.createElement('button')
      projLinkBtn.type = 'button'
      projLinkBtn.className = 'latm-row-proj-link forbid-edit'
      projLinkBtn.title = `${proj.ticketId} ${proj.title} (Shift+Click for right sidebar)`
      const dot = doc.createElement('span')
      dot.className = 'latm-dot'
      dot.style.backgroundColor = pSt.color
      const txt = doc.createElement('span')
      txt.className = 'latm-truncate'
      txt.textContent = formatTableBadgeLabel(proj.title)
      projLinkBtn.append(dot, txt)
      projLinkBtn.setAttribute('data-latm-row-action', 'project-open')

      const editBtn = doc.createElement('button')
      editBtn.type = 'button'
      editBtn.className = 'latm-row-proj-edit-btn forbid-edit'
      editBtn.setAttribute('aria-label', `Change project from ${proj.title}`)
      editBtn.title = 'Change project'
      editBtn.appendChild(createUiIcon(doc, 'pencil', 11))
      // Anchored on the whole pill (`.latm-row-proj-pill`), see `dispatchRowAction`.
      editBtn.setAttribute('data-latm-row-action', 'project-pick')

      projPill.append(projLinkBtn, editBtn)
      return projPill
    }

    const projBtn = doc.createElement('button')
    projBtn.type = 'button'
    projBtn.className = isTable
      ? 'latm-proj-cell-btn forbid-edit'
      : 'latm-row-ghost-btn latm-hover-reveal forbid-edit'
    projBtn.textContent = isTable ? '—' : '+ Project'
    projBtn.title = 'Assign project'
    projBtn.setAttribute('data-latm-row-action', 'project-pick')
    return projBtn
  }

  const dateText = task.due ?? task.scheduled
  const dueOverdue = isDateOverdue(task.due, doneOrCanceled, undefined, store.dateFormat)
  const rawTs =
    opts.activeSortBy === 'created'
      ? task.createdAt
      : opts.activeSortBy === 'edited'
        ? task.editedAt
        : opts.activeSortBy === 'statusChanged'
          ? task.statusChangedAt
          : null

  if (isTable) {
    // Col 1: Checkbox + Drag Handle + Subtask Chevron + Ticket ID + Title + Subtask Progress + Timestamp
    const nameCol = doc.createElement('div')
    nameCol.className = 'latm-task-col-name'
    if (opts.depth > 0) {
      nameCol.style.paddingLeft = `${opts.depth * 24}px`
    }
    nameCol.appendChild(chkEl)
    if (handleEl) nameCol.appendChild(handleEl)
    if (subChev) nameCol.appendChild(subChev)

    const ticket = createTicketColumn(doc, task.ticketId)

    const titleArea = createInlineTitleArea({
      doc,
      ctx,
      entityType: 'task',
      ticketId: task.ticketId,
      originalName: task.originalName,
      title: task.title,
      titleClassName: 'latm-task-row-title',
      rowEl: row,
      activeControllers: opts.activeControllers,
      readOnly: isContext,
    })

    nameCol.append(ticket, titleArea)

    if (directChildren.length > 0) {
      const subProg = opts.getSubtaskProgress(task.lowerName)
      const progPill = doc.createElement('span')
      progPill.className = 'latm-progress-pill latm-tabular-nums'
      progPill.appendChild(createUiIcon(doc, 'subtask', 11))
      const txt = doc.createElement('span')
      txt.textContent = `${subProg.completed}/${subProg.total}`
      progPill.appendChild(txt)
      nameCol.appendChild(progPill)
    }

    if (rawTs) {
      const tsBadge = doc.createElement('span')
      tsBadge.className = 'latm-row-timestamp latm-tabular-nums'
      tsBadge.setAttribute('data-latm-row-timestamp', opts.activeSortBy!)
      const labelPrefix = getTimestampLabel(opts.activeSortBy)
      tsBadge.title = `${labelPrefix}: ${rawTs}`
      tsBadge.textContent = formatShortTimestampDisplay(rawTs, undefined, store.dateFormat)
      nameCol.appendChild(tsBadge)
    }

    // Col 2: Status Pill
    const statusCol = doc.createElement('div')
    statusCol.className = 'latm-task-col-status'
    const statusPill = doc.createElement('button')
    statusPill.type = 'button'
    statusPill.className = 'latm-proj-status-pill forbid-edit'
    statusPill.title = `Status: ${statusDef.name}`
    statusPill.appendChild(createStatusIcon(doc, statusDef.icon, statusDef.color, 13))
    const stTxt = doc.createElement('span')
    stTxt.className = 'latm-truncate'
    stTxt.textContent = formatTableBadgeLabel(statusDef.name)
    statusPill.appendChild(stTxt)
    statusPill.setAttribute('data-latm-row-action', 'status')
    statusCol.appendChild(statusPill)

    // Col 3: Priority
    const prioCol = doc.createElement('div')
    prioCol.className = 'latm-task-col-prio'
    const prioBtn = doc.createElement('button')
    prioBtn.type = 'button'
    prioBtn.className = 'latm-proj-cell-btn forbid-edit'
    prioBtn.title = task.priority ? `Priority: ${task.priority}` : 'Set priority'
    prioBtn.appendChild(createPriorityIcon(doc, task.priority, 13))
    const prioLbl = doc.createElement('span')
    prioLbl.textContent = task.priority ?? '—'
    if (task.priority) prioLbl.style.color = PRIORITY_COLORS[task.priority]
    prioBtn.appendChild(prioLbl)
    prioBtn.setAttribute('data-latm-row-action', 'priority')
    prioCol.appendChild(prioBtn)

    // Col 4: Project (optional)
    let projCol: HTMLDivElement | null = null
    if (!opts.hideProjectPill) {
      projCol = doc.createElement('div')
      projCol.className = 'latm-task-col-proj'
      projCol.appendChild(createProjectCellContent())
    }

    // Col 5: Due / Scheduled Date
    const dueCol = doc.createElement('div')
    dueCol.className = 'latm-task-col-due'
    const dateBtn = doc.createElement('button')
    dateBtn.type = 'button'
    dateBtn.className = `latm-proj-cell-btn latm-tabular-nums forbid-edit ${dueOverdue ? 'latm-text-danger' : ''}`
    dateBtn.title = task.due
      ? `Due: ${task.due}`
      : task.scheduled
        ? `Scheduled: ${task.scheduled}`
        : 'Set due date'
    dateBtn.textContent = dateText ? formatShortDateDisplay(dateText, undefined, store.dateFormat) : '—'
    dateBtn.setAttribute('data-latm-row-action', 'date')
    dueCol.appendChild(dateBtn)

    // Col 6: Labels
    const labelsCol = doc.createElement('div')
    labelsCol.className = 'latm-task-col-labels'
    const lblTrigger = doc.createElement('button')
    lblTrigger.type = 'button'
    lblTrigger.className = 'latm-proj-labels-btn forbid-edit'
    lblTrigger.title = task.labels.length > 0 ? task.labels.join(', ') : 'Add labels'
    if (task.labels.length > 0) {
      for (const lb of task.labels.slice(0, 2)) {
        const chip = doc.createElement('span')
        chip.className = 'latm-row-label-chip'
        const dot = doc.createElement('span')
        dot.className = 'latm-dot'
        dot.style.backgroundColor = getLabelColor(lb, settings.labelColors)
        const txt = doc.createElement('span')
        txt.className = 'latm-truncate'
        txt.textContent = lb
        chip.append(dot, txt)
        lblTrigger.appendChild(chip)
      }
      if (task.labels.length > 2) {
        const extra = doc.createElement('span')
        extra.className = 'latm-proj-prog-count'
        extra.textContent = `+${task.labels.length - 2}`
        lblTrigger.appendChild(extra)
      }
    } else {
      const dash = doc.createElement('span')
      dash.className = 'latm-proj-prog-count'
      dash.textContent = '—'
      lblTrigger.appendChild(dash)
    }
    lblTrigger.setAttribute('data-latm-row-action', 'labels')
    labelsCol.appendChild(lblTrigger)

    if (projCol) {
      row.append(nameCol, statusCol, prioCol, projCol, dueCol, labelsCol)
    } else {
      row.append(nameCol, statusCol, prioCol, dueCol, labelsCol)
    }
    parentEl.appendChild(row)
  } else {
    // List view: Left cluster + Right cluster
    const left = doc.createElement('div')
    left.className = 'latm-task-row-left'
    left.appendChild(chkEl)
    if (handleEl) left.appendChild(handleEl)
    if (subChev) left.appendChild(subChev)

    // Priority icon (Linear Classic places priority cleanly on the left)
    const prioBtn = doc.createElement('button')
    prioBtn.type = 'button'
    prioBtn.className = 'latm-row-icon-btn forbid-edit'
    prioBtn.title = task.priority ? `Priority: ${task.priority}` : 'Set priority'
    prioBtn.appendChild(createPriorityIcon(doc, task.priority, 13))
    if (task.priority) {
      prioBtn.style.color = PRIORITY_COLORS[task.priority]
    }
    prioBtn.setAttribute('data-latm-row-action', 'priority')
    left.appendChild(prioBtn)

    // Status indicator
    const statusBtn = doc.createElement('button')
    statusBtn.type = 'button'
    statusBtn.className = 'latm-pill-status-btn forbid-edit'
    statusBtn.title = `Status: ${statusDef.name}`
    statusBtn.appendChild(createStatusIcon(doc, statusDef.icon, statusDef.color, 14))
    statusBtn.setAttribute('data-latm-row-action', 'status')

    const ticket = createTicketColumn(doc, task.ticketId)

    const titleArea = createInlineTitleArea({
      doc,
      ctx,
      entityType: 'task',
      ticketId: task.ticketId,
      originalName: task.originalName,
      title: task.title,
      titleClassName: 'latm-task-row-title',
      rowEl: row,
      activeControllers: opts.activeControllers,
      readOnly: isContext,
    })

    left.append(ticket, statusBtn, titleArea)

    if (directChildren.length > 0) {
      const subProg = opts.getSubtaskProgress(task.lowerName)
      const progPill = doc.createElement('span')
      progPill.className = 'latm-progress-pill latm-tabular-nums'
      progPill.appendChild(createUiIcon(doc, 'subtask', 11))
      const txt = doc.createElement('span')
      txt.textContent = `${subProg.completed}/${subProg.total}`
      progPill.appendChild(txt)
      left.appendChild(progPill)
    }

    // Right cluster: Labels (dot + text), Project badge, Due date
    const right = doc.createElement('div')
    right.className = 'latm-task-row-right'

    if (task.labels.length > 0) {
      for (const label of task.labels.slice(0, 2)) {
        const color = getLabelColor(label, settings.labelColors)
        const chip = doc.createElement('button')
        chip.type = 'button'
        chip.className = 'latm-row-label-chip forbid-edit'
        const dot = doc.createElement('span')
        dot.className = 'latm-dot'
        dot.style.backgroundColor = color
        const txt = doc.createElement('span')
        txt.textContent = label
        chip.append(dot, txt)
        chip.setAttribute('data-latm-row-action', 'labels')
        right.appendChild(chip)
      }
      if (task.labels.length > 2) {
        const more = doc.createElement('span')
        more.className = 'latm-progress-pill'
        more.textContent = `+${task.labels.length - 2}`
        right.appendChild(more)
      }
    }

    if (!opts.hideProjectPill) {
      right.appendChild(createProjectCellContent())
    }

    const dateBtn = doc.createElement('button')
    dateBtn.type = 'button'
    dateBtn.className = dateText
      ? 'latm-row-date-btn forbid-edit'
      : 'latm-row-ghost-btn latm-hover-reveal forbid-edit'
    if (dueOverdue) dateBtn.classList.add('latm-text-danger')
    dateBtn.title = task.due
      ? `Due: ${task.due}`
      : task.scheduled
        ? `Scheduled: ${task.scheduled}`
        : 'Set due date'
    dateBtn.appendChild(createUiIcon(doc, 'calendar', 11))
    if (dateText) {
      const dateLbl = doc.createElement('span')
      dateLbl.className = 'latm-tabular-nums'
      dateLbl.textContent = formatShortDateDisplay(dateText, undefined, store.dateFormat)
      dateBtn.appendChild(dateLbl)
    }
    dateBtn.setAttribute('data-latm-row-action', 'date')
    right.appendChild(dateBtn)

    if (rawTs) {
      const tsBadge = doc.createElement('span')
      tsBadge.className = 'latm-row-timestamp latm-tabular-nums'
      tsBadge.setAttribute('data-latm-row-timestamp', opts.activeSortBy!)
      const labelPrefix = getTimestampLabel(opts.activeSortBy)
      tsBadge.title = `${labelPrefix}: ${rawTs}`
      tsBadge.textContent = formatShortTimestampDisplay(rawTs, undefined, store.dateFormat)
      right.appendChild(tsBadge)
    }

    row.append(left, right)
    parentEl.appendChild(row)
  }

  if (isContext) {
    for (const ctl of Array.from(row.querySelectorAll<HTMLButtonElement>('button'))) {
      if (ctl.closest('.latm-row-title-area')) continue
      ctl.disabled = true
      ctl.tabIndex = -1
    }
  }

  if (opts.showSubtasks && isExpanded && !opts.rowOnly) {
    const childDepth = opts.depth + 1
    for (const child of directChildren) {
      renderTaskRowAndSubtasks(parentEl, ctx, child, {
        ...opts,
        parentOriginalName: task.originalName,
        depth: childDepth,
      })
    }

    if (isContext) return

    const addSubRow = doc.createElement('div')
    addSubRow.className = 'latm-quick-add-row latm-subtask-quick-add-row forbid-edit'
    addSubRow.setAttribute('data-latm-add-subtask-for', task.ticketId)
    addSubRow.setAttribute('data-latm-subtask-depth', String(childDepth))
    addSubRow.style.paddingLeft = isTable ? `${16 + childDepth * 24}px` : `${37 + childDepth * LIST_SUBTASK_INDENT_PX}px`

    const plusBtn = doc.createElement('button')
    plusBtn.type = 'button'
    plusBtn.className = 'latm-icon-btn latm-quick-add-icon forbid-edit'
    plusBtn.setAttribute('data-latm-add-subtask-modal-btn', task.ticketId)
    plusBtn.title = `Open New Subtask dialog for ${task.ticketId}`
    plusBtn.setAttribute('aria-label', plusBtn.title)
    plusBtn.appendChild(createUiIcon(doc, 'plus', 12))
    plusBtn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    plusBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      // The parent row may have been patched in place since: read its latest record.
      const parent = store.getTask(task.lowerName) ?? task
      ctx.openCreateTaskModal({
        parentTask: parent.originalName,
        project: parent.project ?? opts.lockedProjectName ?? null,
        status: opts.defaultStatusForQuickAdd,
      })
    })

    const addSubInput = doc.createElement('input')
    addSubInput.type = 'text'
    addSubInput.className = 'latm-quick-add-input forbid-edit'
    addSubInput.placeholder = 'Add subtask...'
    addSubInput.setAttribute('data-latm-add-subtask-input', task.ticketId)

    const addSubAc = ctx.searchPages
      ? new PageAutocompleteController({
        doc,
        input: addSubInput,
        searchPages: ctx.searchPages,
      })
      : null
    if (addSubAc) opts.activeControllers.push(addSubAc)

    addSubInput.addEventListener('mousedown', (e) => e.stopPropagation())
    addSubInput.addEventListener('click', (e) => e.stopPropagation())
    const onAddSubtaskKeydown = async (e: KeyboardEvent) => {
      e.stopPropagation()
      if (addSubAc?.handleKeyDown(e)) return
      if (e.key === 'Escape') {
        e.preventDefault()
        addSubInput.blur()
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const rawTitle = addSubInput.value.trim()
        if (!rawTitle) return
        try {
          addSubInput.disabled = true
          const parent = store.getTask(task.lowerName) ?? task
          const res = await mutations.createTask({
            title: rawTitle,
            parentTask: parent.originalName,
            project: parent.project ?? opts.lockedProjectName ?? null,
            status: opts.defaultStatusForQuickAdd,
          })
          addSubInput.value = ''
          if (res.titleChanged) {
            ctx.showToast(`Title adjusted to "${res.task.title}"`, 'info')
          }
        } catch (err) {
          ctx.showToast((err as Error).message, 'warning')
        } finally {
          addSubInput.disabled = false
        }
      }
    }
    addSubInput.addEventListener('keydown', (e) => void onAddSubtaskKeydown(e))

    addSubRow.append(plusBtn, addSubInput)
    parentEl.appendChild(addSubRow)
    entry.addSubtaskRowEl = addSubRow
  }
}

function getTimestampLabel(sortBy: TaskSortBy | undefined): string {
  if (sortBy === 'created') return 'Created'
  if (sortBy === 'statusChanged') return 'Status changed'
  return 'Edited'
}
