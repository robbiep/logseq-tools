import { labelEditHandlers } from './optionEditActions'
import { labelColorSaver } from './labelColorPalette'
import { isDateOverdue } from '../model/dates'
import { formatTableBadgeLabel } from '../model/views'
import {
  buildFilteredTaskTree,
  buildProjectProgressMap,
  buildSubtaskIndex,
  buildSubtaskProgressMap,
  filterEffectiveMovedTasks,
  getProgressFromMap,
  type ProgressStats,
  wouldCreateCycle,
} from '../model/hierarchy'
import { countMatchingGroupTasks, getParentTaskCandidates, groupFilteredTaskTree } from '../model/query'
import { parentOutsideProjectWarning, sameRef } from '../model/taskLinks'
import type {
  HubGroupBy,
  Priority,
  ProjectRecord,
  TaskCreationDefaults,
  TaskGroup,
  TaskRecord,
  TaskSortBy,
  TaskViewMode,
} from '../model/types'
import {
  getPrimaryStatusForGroup,
  isStatusClosed,
  PRIORITY_COLORS,
  resolveStatusDefinition,
  resolveStatusGroup,
} from '../model/workflows'
import { reportFailure, showFailureToast } from '../reportFailure'
import type { CreateTaskInput } from '../data/mutations'
import { isCommentsOnlyChange, type TaskUpdatedChange } from '../data/store'
import { createBulkSelectAllButton } from './bulkSelectAll'
import type { UiContext } from './context'
import { openDateRangePicker } from './datePicker'
import {
  createDateRangeContent,
  entityDatesPatch,
  dateRangeFieldsFor,
  applyDateRangeTitle,
  dateRangeTitle,
  dateSideFromEvent,
  trackDateRangeHover,
  isDateRangeEmpty,
} from './dateRange'
import {
  assignParentTask,
  latestEntity,
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
  openTaskParentDialog,
  openTaskProjectDialog,
} from './entityPropertyDialogs'
import { createCommentsTrigger, openCommentsPopover, updateCommentsTriggers } from './commentsPopover'
import { asHostElement, isPointerClick } from './dom'
import {
  bindDragReorder,
  clearKeyboardGrab,
  createDragHandle,
  type DragReorderBinding,
} from './dragReorder'
import { closeEntityContextMenuIn, openEntityContextMenu } from './entityContextMenu'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import { createTaskDragAdapter, LIST_SUBTASK_INDENT_PX } from './taskDragAdapter'
import { createInlineTitleArea } from './inlineTitleCell'
import { onDiscardInput } from './inputDiscard'
import { appendRowPropertySlots, type RowPropertySlot } from './rowProps'
import { bindRowPropsFit } from './rowPropsFit'
import {
  createDatesSlot,
  createEmptyLabelsSlot,
  createLabelsSlot,
  createSortTimestampBadge,
  createTimestampSlot,
  sortTimestampOf,
} from './rowSlots'
import { openConfirmDeleteModal } from './modals'
import { PageAutocompleteController } from './pageAutocomplete'
import {
  createProjectInline,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
} from './pickers'
import { openParentTaskPicker } from './parentTaskPicker'
import { togglePicker } from './pickerToggle'
import { stopEvents, toAnchorRect } from './popoverPosition'
import { SelectionController } from './selectionController'
import {
  applyRowHeights,
  captureElementAnchor,
  captureRowLayout,
  captureScrollPosition,
  copyRowIntrinsicSize,
  restoreElementAnchor,
  restoreScrollAnchor,
  restoreScrollPosition,
  type ElementAnchor,
  type RowLayoutSnapshot,
} from './rowLayout'
import { createTicketColumn, syncTicketColumnWidth } from './ticketColumn'
import {
  createTableCell,
  createTableDateCell,
  createTableHeaderRow,
  createTableLabelsCell,
  createTableNameCell,
  createTablePriorityCell,
  createTableScrollWrap,
  createTableStatusCell,
  tableRowClassName,
  type TableHeaderLead,
  type TableLayoutId,
} from './table'
import { appendRichTitle } from './richTitle'
import { openStatusPopover } from './statusPopover'
import { sanitizeTitleForPageName } from '../model/naming'

const groupedListControllers = new WeakMap<HTMLElement, PageAutocompleteController[]>()
const groupedListCleanups = new WeakMap<HTMLElement, Array<() => void>>()
/**
 * U-76: set by a group's collapse toggle just before it re-renders its list, read (and cleared)
 * by that render, which then keeps the clicked group's header where it was instead of the top
 * visible row, so the group's rows open and close below the header.
 */
const pendingGroupToggleAnchors = new WeakMap<HTMLElement, { groupKey: string; anchor: ElementAnchor }>()
const fallbackSelectionState = new WeakMap<
  HTMLElement,
  { selected: Set<string>; anchor: { current: string | null } }
>()
/** In-place patchers of rendered lists (S6.7), registered by `renderGroupedList`. */
const groupedListPatchers = new WeakMap<
  HTMLElement,
  (nextOpts: GroupedListOptions, change: TaskUpdatedChange) => boolean
>()

/** Keyboard grab scope of task lists (`bindDragReorder`). */
const TASK_DRAG_SCOPE = 'task'
/** A row drag may start on the row body, except over these (they keep their own clicks). */
const INTERACTIVE_DESCENDANT_SELECTOR =
  'button, input, a, select, textarea, [role="button"], .latm-row-select, .latm-drag-handle, .latm-title-page-link'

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
  closeEntityContextMenuIn(container)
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

/** Takes the list out of `container`, which another layout replaces, with every trace of a selection. */
export function emptyGroupedList(container: HTMLElement): void {
  clearGroupedListResources(container)
  // Left on, it would keep `Esc` from the search (`isEscapeClaimed`).
  container.classList.remove('latm-has-selection', 'latm-selection-row-click')
  container.replaceChildren()
}

export interface ReorderTasksRequest {
  draggedTaskNames: string[]
  targetTaskName: string | null
  position: 'before' | 'after' | 'inside'
  targetGroup: TaskGroup
  targetParentName: string | null
  isCrossGroup: boolean
  isParentChange: boolean
  /**
   * Keyboard moves only: expand the new parent so the grabbed row stays rendered and focused for
   * the next key. Pointer drops leave the parent's expanded / collapsed state as it was.
   */
  expandTargetParent?: boolean
  /**
   * The list is flat (Display → Subtasks → Flat), so a row's place says nothing about its parent:
   * the drop changes the order and the group's value only.
   */
  keepParents?: boolean
}

export interface GroupedListOptions {
  groupBy: HubGroupBy
  viewMode?: TaskViewMode
  tasks: TaskRecord[]
  projects: ProjectRecord[]
  search?: string
  showCompleted: boolean
  /**
   * `false`: a flat list. Every task is on one level without a subtask toggle, and shows its parent
   * in a Parent column (Table) or indicator (List) instead (T-21325). Default: nested.
   */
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
  lockedProjectName?: string | null
  rootParentTaskName?: string | null
  quickAddPlaceholder?: string
  defaultStatusForQuickAdd?: string
  /**
   * Property defaults derived from the view's active filters (T-21212). Applied to tasks created
   * via group quick-add, group `+`, and subtask quick-add; group-specific properties override.
   */
  filterDefaults?: TaskCreationDefaults
  emptyMessage?: string
  collapsedGroups: Set<string>
  expandedSubtasks: Set<string>
  selectedTasks?: Set<string>
  selectionAnchor?: { current: string | null }
  /**
   * Optional external `.latm-bulk-bar-host` mounted outside the list (e.g., above
   * `.latm-tasks-scroll` in detail pages so short lists never clip the bulk bar or hide rows).
   */
  bulkBarHost?: HTMLElement
  dismissSelectionOnOutsideClick?: boolean
  selectRowsOnClickWhenSelecting?: boolean
  /**
   * Read on every re-render. `true`: leave the scroll container where it is instead of keeping the
   * top visible row in place. For a list that flows in a page with other content above it, where
   * following a row that a filter or sort moved would scroll the page away from the user.
   */
  keepScrollPosition?: () => boolean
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

export async function applyTaskDropMutations(
  ctx: UiContext,
  req: ReorderTasksRequest,
  groupBy: HubGroupBy,
  opts?: {
    expandedSubtasks?: Set<string>
    rootParentTaskName?: string | null
  }
): Promise<void> {
  // A subtask always has its parent's project, so only a move to another project may unparent it.
  const keepParents = Boolean(req.keepParents) && groupBy !== 'project'
  if (keepParents && !req.isCrossGroup) return
  const effectiveNames = keepParents
    ? req.draggedTaskNames
    : filterEffectiveMovedTasks(req.draggedTaskNames, ctx.store.tasksByLower)
  if (effectiveNames.length === 0) return
  // One batched store notification for the whole multi-task drop (not one re-render per task).
  await ctx.store.batch(() => applyTaskDropMutationsUnbatched(ctx, req, groupBy, effectiveNames, { ...opts, keepParents }))
}

async function applyTaskDropMutationsUnbatched(
  ctx: UiContext,
  req: ReorderTasksRequest,
  groupBy: HubGroupBy,
  effectiveNames: readonly string[],
  opts: {
    expandedSubtasks?: Set<string>
    rootParentTaskName?: string | null
    keepParents: boolean
  }
): Promise<void> {
  /** What a task dropped among `req.targetGroup`'s root rows takes over from that group. */
  const groupPatch = (task: TaskRecord): { project?: string | null; status?: string; priority?: Priority | null } => {
    if (groupBy === 'project') {
      const targetProject =
        req.targetGroup.kind === 'project' && req.targetGroup.project
          ? req.targetGroup.project.originalName
          : null
      if (!sameRef(task.project, targetProject)) {
        return { project: targetProject }
      }
    } else if (groupBy === 'statusGroup' && req.targetGroup.statusGroupDef) {
      const targetGroupId = req.targetGroup.statusGroupDef.id
      if (resolveStatusGroup('task', task.status, ctx.store.settings).id !== targetGroupId) {
        return { status: getPrimaryStatusForGroup('task', targetGroupId, ctx.store.settings) }
      }
    } else if (groupBy === 'status' && req.targetGroup.statusDef) {
      if (task.status.toLowerCase() !== req.targetGroup.statusDef.name.toLowerCase()) {
        return { status: req.targetGroup.statusDef.name }
      }
    } else if (groupBy === 'priority') {
      const targetPrio = req.targetGroup.priority ?? null
      if (task.priority !== targetPrio) return { priority: targetPrio }
    }
    return {}
  }

  if (opts.keepParents) {
    for (const name of effectiveNames) {
      const task = ctx.store.getTask(name)
      const patch = task ? groupPatch(task) : {}
      if (task && Object.keys(patch).length > 0) await ctx.mutations.updateTaskFields(task.originalName, patch)
    }
    return
  }

  if (req.targetParentName) {
    const targetParent = ctx.store.getTask(req.targetParentName)
    if (!targetParent) return
    // A Task page's root rows are its task's children: a drop there also joins the group.
    const isRootParent = (opts.rootParentTaskName ?? '').toLowerCase() === targetParent.lowerName
    if (req.expandTargetParent && opts.expandedSubtasks && !isRootParent) {
      opts.expandedSubtasks.add(targetParent.lowerName)
    }

    for (const name of effectiveNames) {
      const task = ctx.store.getTask(name)
      if (!task) continue
      if (wouldCreateCycle(task.lowerName, targetParent.originalName, ctx.store.tasksByLower)) {
        continue
      }
      const isNewParent = (task.parentTask ?? '').toLowerCase() !== targetParent.lowerName
      const patch: Parameters<UiContext['mutations']['updateTaskFields']>[1] = {
        ...(isRootParent && (req.isCrossGroup || isNewParent) ? groupPatch(task) : {}),
      }
      if (isNewParent) patch.parentTask = targetParent.originalName
      if (!sameRef(task.project, targetParent.project)) {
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
    const hasParent = task.parentTask !== null
    const patch = {
      ...(hasParent ? { parentTask: null } : {}),
      ...(req.isCrossGroup || hasParent ? groupPatch(task) : {}),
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
  // The layout the old rows were rendered in, read before the class below is updated.
  const previousViewMode: TaskViewMode = container.classList.contains('latm-grouped-list-table')
    ? 'table'
    : 'list'

  const activeControllers: PageAutocompleteController[] = []
  const activeCleanups: Array<() => void> = []
  groupedListControllers.set(container, activeControllers)
  groupedListCleanups.set(container, activeCleanups)
  container.classList.add('latm-grouped-list')
  container.classList.toggle('latm-grouped-list-table', viewMode === 'table')
  container.setAttribute('data-latm-grouped-list', 'true')
  container.removeAttribute('data-drop')
  // Read before the old rows go away; see ui/rowLayout.ts. Only for a re-render in the same
  // layout (U-58): List rows and Table rows differ in height, and Table adds a header row per
  // group, so restoring a List anchor onto Table rows (or back) scrolled the list down past its
  // top. A List <-> Table switch keeps the scroll position as is, like the Projects pane.
  const rowLayout: RowLayoutSnapshot =
    previousViewMode === viewMode ? captureRowLayout(container) : { heights: new Map(), anchor: null }
  const scrollPosition = opts.keepScrollPosition?.() ? captureScrollPosition(container) : null
  const groupToggleAnchor = pendingGroupToggleAnchors.get(container)
  pendingGroupToggleAnchors.delete(container)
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
    if (opts.bulkBarHost) {
      opts.bulkBarHost.textContent = ''
      opts.bulkBarHost.style.display = 'none'
    }
    clearKeyboardGrab(doc, TASK_DRAG_SCOPE)
    const empty = doc.createElement('div')
    empty.className = 'latm-empty-state'
    empty.textContent = opts.emptyMessage ?? 'No tasks match the current view and filters.'
    container.appendChild(empty)
    return
  }

  let bulkBarHost: HTMLElement
  if (opts.bulkBarHost) {
    bulkBarHost = opts.bulkBarHost
    const externalHost = opts.bulkBarHost
    activeCleanups.push(() => {
      externalHost.textContent = ''
      externalHost.style.display = 'none'
    })
  } else {
    bulkBarHost = doc.createElement('div')
    bulkBarHost.className = 'latm-bulk-bar-host'
    container.appendChild(bulkBarHost)
  }

  // U-46/U-53: Table view renders each expanded group as its own scroll region with its own
  // header row on the shared table layout (see ui/table.ts); group headers stay at the top level.
  const taskTableLayout = taskTableLayoutId(hideProjectColumn, !showSubtasks)

  const renderedEntries: RenderedTaskEntry[] = []
  const renderedGroups: RenderedGroupEntry[] = []
  let drag: DragReorderBinding | null = null

  /** Applies a task drop (pointer or keyboard): the caller's handler, else group/parent edits. */
  const commitTaskDrop = (req: ReorderTasksRequest) => {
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
  }

  const getTaskRecord = (lowerName: string, group: TaskGroup): TaskRecord | null => {
    return (
      store.getTask(lowerName) ??
      opts.tasks.find((t) => t.lowerName === lowerName) ??
      group.tasks.find((t) => t.lowerName === lowerName) ??
      null
    )
  }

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
    bar.appendChild(createBulkSelectAllButton(doc, selection, 'tasks'))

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
        togglePicker(btn, `bulk:task:${actionKey}`, () => onClick(btn))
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

    // T-21226: offers only tasks that can be the parent of the whole selection.
    bar.appendChild(
      makeActionBtn('parent', 'Parent', 'subtask', (btn) => {
        const selected = selectedNames.flatMap((name) => store.getTask(name) ?? [])
        openParentTaskPicker(doc, toAnchorRect(btn), {
          tasks: getParentTaskCandidates(store.getAllTasks(), selected, settings),
          currentParent: selected[0]?.parentTask ?? null,
          settings,
          warningFor: (parent) =>
            parentOutsideProjectWarning(
              selected.map((t) => latestEntity(ctx, t)),
              latestEntity(ctx, parent)
            ),
          onSelect: (parent) => reportFailure(ctx, assignParentTask(ctx, selectedNames, parent)),
        })
      })
    )

    // U-67: one Dates action, the dual picker on `Due`, seeded from the first selected task.
    bar.appendChild(
      makeActionBtn('dates', 'Dates', 'calendar', (btn) => {
        const firstTask = store.getTask(selectedNames[0])
        const fields = dateRangeFieldsFor('task')
        openDateRangePicker(doc, toAnchorRect(btn), {
          first: { label: fields.firstLabel, currentRaw: firstTask?.scheduled ?? null },
          second: { label: fields.secondLabel, currentRaw: firstTask?.due ?? null },
          initialSide: 'second',
          dateFormat: store.dateFormat,
          startOfWeek: store.startOfWeek,
          // Applied to each selected item's own dates, so all keep their times and durations.
          onChange: (_patch, edits) => {
            reportFailure(
              ctx,
              mutations.bulkUpdateTaskFields(selectedNames, (item) => entityDatesPatch(item, edits, store.dateFormat))
            )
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
          // A rename/delete already rewrote every task: only follow it here.
          edit: labelEditHandlers(ctx, {
            onSelectionEdited: (next) => {
              prevSelected = new Set(next.map((l) => l.toLowerCase()))
            },
          }),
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
      makeActionBtn('clone', 'Clone', 'copy', () => {
        const count = selectedNames.length
        const plural = count === 1 ? '' : 's'
        reportFailure(
          ctx,
          mutations.bulkCloneTasks(selectedNames).then(() => {
            selection.clear()
            ctx.showToast(`Cloned ${count} task${plural}`, 'info')
          })
        )
      })
    )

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
    shouldYieldEscape: () => drag?.isActive() ?? false,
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

  // RED-14: List rows compress / hide their property slots to fit the list's width
  // (ui/rowPropsFit.ts); every List row rendered below, in-place patches included, is observed.
  const propsFit = viewMode === 'list' ? bindRowPropsFit(container) : null
  if (propsFit) activeCleanups.push(() => propsFit.destroy())

  // Rendered rows by element (delegated events) and by task (in-place patches).
  let rowMetaByEl = new WeakMap<HTMLElement, RowMeta>()
  const rowMetaByLower = new Map<string, RowMeta>()
  const setRowMeta = (meta: RowMeta) => {
    rowMetaByEl.set(meta.rowEl, meta)
    rowMetaByLower.set(meta.lowerName, meta)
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
    filterDefaults: opts.filterDefaults,
    expandedSubtasks: opts.expandedSubtasks,
    canDrag: canDragRows,
    activeControllers,
    onRowRendered: (info) => {
      onRow(info, groupEntry)
      propsFit?.observe(info.rowEl)
    },
    rowOnly,
  })

  // -------------------------------------------------------------------------------------
  // Delegated row events (S6.7): one set of listeners on the list container instead of
  // ~10-15 per row. Row controls are found by `data-latm-row-action` and their row by
  // `rowMetaByEl`; the task is read from the store when the event fires. Drag handles are
  // handled by the drag engine's own delegated listeners (`bindDragReorder`, below).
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
  /** The row control (`data-latm-row-action`) an event targets, if any. */
  const rowControlFor = (target: HTMLElement | null): HTMLElement | null => {
    const el = target?.closest<HTMLElement>('[data-latm-row-action]')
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
    if (!action || !ROW_ACTIONS.has(action)) return
    if ((controlEl as HTMLButtonElement).disabled) return
    const meta = rowMetaFor(controlEl)
    if (!meta) return
    // Context rows are read-only, whatever control a click lands on (RED-14: lazily built forms).
    if (meta.rowEl.classList.contains('latm-task-row-context')) return
    if (action === 'subtask-toggle') {
      if (forcedExpandedLowerNames.has(meta.lowerName)) return
      if (opts.expandedSubtasks.has(meta.lowerName)) opts.expandedSubtasks.delete(meta.lowerName)
      else opts.expandedSubtasks.add(meta.lowerName)
      renderGroupedList(container, ctx, opts)
      return
    }
    const task = latestTask(meta)
    if (!task) return
    dispatchRowAction(ctx, action as Exclude<RowAction, 'subtask-toggle'>, task, controlEl, e)
  }

  container.addEventListener('mousedown', onListMouseDown)
  // U-67: per-half hover of the Dates controls (rows carry no listeners).
  container.addEventListener('mousemove', trackDateRangeHover)
  container.addEventListener('mouseout', trackDateRangeHover)
  container.addEventListener('click', onListClickCapture, true)
  container.addEventListener('click', onListClick)
  activeCleanups.push(() => {
    container.removeEventListener('mousedown', onListMouseDown)
    container.removeEventListener('mousemove', trackDateRangeHover)
    container.removeEventListener('mouseout', trackDateRangeHover)
    container.removeEventListener('click', onListClickCapture, true)
    container.removeEventListener('click', onListClick)
    rowMetaByEl = new WeakMap()
    rowMetaByLower.clear()
  })

  for (const group of groups) {
    const groupEl = doc.createElement('div')
    groupEl.className = 'latm-group forbid-edit'
    groupEl.setAttribute('data-latm-group-key', group.key)
    const hideHeader = isGroupHeaderHidden(opts, group)
    const isCollapsed = !hideHeader && opts.collapsedGroups.has(group.key)
    if (isCollapsed) groupEl.classList.add('latm-group-collapsed')

    const groupRootLowers: string[] = []
    const groupEntries: RenderedTaskEntry[] = []
    let groupChk: HTMLInputElement | null = null
    let groupCountEl: HTMLElement | null = null
    let groupProgressEls: RenderedGroupEntry['progressEls'] = null
    /** What a task added to this group starts with. */
    const getNewTaskDefaults = () => ({
      ...getGroupDefaults(
        group,
        opts.lockedProjectName ?? null,
        settings,
        opts.defaultStatusForQuickAdd,
        opts.filterDefaults
      ),
      ...(rootParentOriginalName ? { parentTask: rootParentOriginalName } : {}),
    })

    const createGroupCheckbox = (): HTMLInputElement => {
      const chk = doc.createElement('input')
      chk.type = 'checkbox'
      chk.className = 'latm-row-select latm-group-select forbid-edit'
      chk.setAttribute('data-latm-group-select', group.key)
      chk.title = `Select all tasks in ${group.label}`
      chk.setAttribute('aria-label', `Select all tasks in ${group.label}`)
      // Reads `groupRootLowers` live: it is filled as this group's rows register below.
      selection.registerGroup(groupRootLowers, chk)
      return chk
    }
    // U-46: Table view puts the select-all in each group's table header row (grouped or not);
    // List view keeps it in `.latm-group-header`.
    const selectAllInTableHeader = viewMode === 'table'
    if (selectAllInTableHeader && !isCollapsed) groupChk = createGroupCheckbox()

    if (!hideHeader) {
      // Flat Linear-style hairline section header
      const header = doc.createElement('div')
      header.className =
        viewMode === 'table' ? 'latm-group-header latm-group-header-table' : 'latm-group-header'

      const leftPart = doc.createElement('div')
      leftPart.className = 'latm-group-header-left'

      if (!selectAllInTableHeader) {
        groupChk = createGroupCheckbox()
        leftPart.appendChild(groupChk)
      }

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
        const anchor = captureElementAnchor(header)
        if (anchor) pendingGroupToggleAnchors.set(container, { groupKey: group.key, anchor })
        renderGroupedList(container, ctx, opts)
      })
      leftPart.appendChild(chevBtn)

      const meta = doc.createElement('div')
      meta.className = 'latm-group-meta'

      const countSpan = doc.createElement('span')
      countSpan.className = 'latm-group-count'
      countSpan.textContent = String(countMatchingGroupTasks(group, filteredTree))
      groupCountEl = countSpan

      if (group.kind === 'project' && group.project) {
        const proj = group.project
        const st = resolveStatusDefinition('project', proj.status, settings)

        const statusBtn = doc.createElement('button')
        statusBtn.type = 'button'
        statusBtn.className = 'latm-pill-status-btn forbid-edit'
        statusBtn.setAttribute('data-latm-picker', 'status')
        statusBtn.title = `Project Status: ${st.name}`
        statusBtn.appendChild(createStatusIcon(doc, st.icon, st.color, 14))
        statusBtn.addEventListener('mousedown', (e) => {
          e.preventDefault()
          e.stopPropagation()
        })
        statusBtn.addEventListener('click', (e) => {
          e.preventDefault()
          e.stopPropagation()
          openEntityStatusDialog(ctx, proj, statusBtn)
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

        // Start → Target (U-67), display only (the header toggles the group).
        const groupDates = { first: proj.startDate, second: proj.targetDate }
        if (!isDateRangeEmpty(groupDates)) {
          const dueBadge = doc.createElement('span')
          const overdue = isDateOverdue(
            proj.targetDate,
            isStatusClosed('project', st, settings),
            undefined,
            store.dateFormat
          )
          dueBadge.className = `latm-date-range latm-group-dates latm-tabular-nums ${overdue ? 'latm-text-danger' : ''}`
          dueBadge.title = dateRangeTitle(dateRangeFieldsFor('project'), groupDates, store.dateFormat)
          dueBadge.append(
            ...createDateRangeContent(doc, { ...groupDates, dateFormat: store.dateFormat, iconSize: 11, emptyMarker: true })
          )
          meta.appendChild(dueBadge)
        }
      } else {
        let icon: Element
        if (group.kind === 'statusGroup' && group.statusGroupDef) {
          const groupId = group.statusGroupDef.id.toLowerCase()
          const sample = settings.taskStatuses.find((s) => s.group.toLowerCase() === groupId)
          icon = sample ? createStatusIcon(doc, sample.icon, sample.color, 14) : createUiIcon(doc, 'layers', 13)
        } else if (group.kind === 'status' && group.statusDef) {
          icon = createStatusIcon(doc, group.statusDef.icon, group.statusDef.color, 14)
        } else if (group.kind === 'priority') icon = createPriorityIcon(doc, group.priority ?? null, 13)
        else icon = createUiIcon(doc, 'tasks', 13)
        const lbl = doc.createElement('span')
        lbl.className = 'latm-group-label'
        lbl.textContent = group.label
        leftPart.append(icon, lbl, countSpan)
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
        // Never focuses the group's quick-add input: that would scroll the list to its bottom.
        ctx.openCreateTaskModal(getNewTaskDefaults())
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
      let body: HTMLElement = doc.createElement('div')
      body.className = 'latm-group-body'
      if (viewMode === 'table') {
        // The group body is the table's scroll region; leading header items mirror a row's
        // checkbox, drag handle and subtask chevron so every column lines up.
        body = createTableScrollWrap(
          doc,
          hideHeader ? 'Tasks table' : `Tasks table: ${group.label}`,
          taskTableLayout
        )
        body.classList.add('latm-group-body')
        const lead: TableHeaderLead[] = [
          selectAllInTableHeader && groupChk ? groupChk : 'checkbox-spacer',
        ]
        if (canDragRows) lead.push('spacer')
        if (showSubtasks) lead.push('spacer')
        body.appendChild(
          createTableHeaderRow(doc, {
            layout: taskTableLayout,
            className: 'latm-task-table-header',
            labels: { name: 'Task', date: 'Dates' },
            lead,
          })
        )
      }

      for (const task of group.tasks) {
        renderTaskRowAndSubtasks(
          body,
          ctx,
          task,
          rowRenderOptions(groupEntry, 0, rootParentOriginalName, registerRow)
        )
      }

      const { row } = createQuickAddRow(ctx, {
        buttonAttr: ['data-latm-quick-add-modal-btn', group.key],
        buttonTitle: rootParentOriginalName
          ? 'Open New Subtask dialog'
          : `Open New Task dialog for ${group.label}`,
        placeholder:
          opts.quickAddPlaceholder ??
          (rootParentOriginalName ? 'Add subtask...' : `Add task to ${group.label}...`),
        getDefaults: getNewTaskDefaults,
        activeControllers,
      })
      body.appendChild(row)

      groupEl.appendChild(body)
    }

    container.appendChild(groupEl)
  }

  // Prune selections that are no longer visible in the rendered tree, then sync the DOM.
  selection.endRender()

  applyRowHeights(container, rowLayout)
  // A group toggle pins the clicked header (U-76); every other re-render keeps the top visible row,
  // or the scroll position (`keepScrollPosition`).
  const toggledHeader = groupToggleAnchor
    ? Array.from(container.children).find(
        (el) => el.getAttribute('data-latm-group-key') === groupToggleAnchor.groupKey
      )?.querySelector<HTMLElement>(':scope > .latm-group-header')
    : null
  let cancelScrollAnchor = () => {}
  if (toggledHeader && groupToggleAnchor) {
    cancelScrollAnchor = restoreElementAnchor(toggledHeader, groupToggleAnchor.anchor)
  } else if (scrollPosition) {
    restoreScrollPosition(scrollPosition)
  } else {
    cancelScrollAnchor = restoreScrollAnchor(container, rowLayout)
  }

  // Drag-to-reorder (pointer and keyboard) through the shared engine (F1.7); bound after the
  // rows exist so a keyboard grab survives this re-render (refocus + announcement).
  if (canDragRows) {
    drag = bindDragReorder(
      container,
      createTaskDragAdapter({
        container,
        showSubtasks,
        rootParentOriginalName,
        groups: () => renderedGroups,
        entries: () => renderedEntries,
        entry: (lowerName) => {
          const meta = rowMetaByLower.get(lowerName)
          return meta?.entry ? { entry: meta.entry, group: meta.groupEntry } : null
        },
        entryForTarget: (target) => rowMetaFor(target)?.entry ?? null,
        selected: selectedTasks,
        allTasks: () => allTasks,
        getTaskRecord,
        commit: commitTaskDrop,
      }),
      {
        scope: TASK_DRAG_SCOPE,
        keyboardHelp:
          'Use Up and Down arrow keys to move, Left and Right to nest or promote, Space or Enter to drop, Escape to cancel.',
        itemDragIgnoreSelector: INTERACTIVE_DESCENDANT_SELECTOR,
        ghostStripAttrs: [
          'id',
          'data-latm-task-ticket',
          'data-latm-drag-handle',
          'data-latm-row-select',
          'data-latm-subtask-toggle',
        ],
        onHandleClick: (key, handle) => {
          const meta = rowMetaByLower.get(key)
          const task = meta ? latestTask(meta) : null
          if (task) openEntityContextMenu(ctx, task, handle)
        },
        beforeRefocus: cancelScrollAnchor,
      }
    )
    activeCleanups.push(() => drag?.destroy())
  }

  syncTicketColumnWidth(container)

  // -------------------------------------------------------------------------------------
  // In-place single-task patch (S6.7); see `patchGroupedList` for the contract.
  // -------------------------------------------------------------------------------------
  const configKey = listConfigKey(opts)
  let signature = computeListSignature(groups, filteredTree, opts)

  /**
   * Where focus was inside `rowEl`, as selectors (most specific first) to find the same control
   * in its replacement. Several List controls share `data-latm-row-action="labels"` (each label
   * pill and the `+N` badge, U-48), so those are told apart by `data-latm-labels-more` /
   * `data-latm-label-pill`, falling back to the first labels control when that one is gone.
   */
  const describeRowFocus = (rowEl: HTMLElement): string[] | null => {
    const active = asHostElement(doc.activeElement)
    if (!active || !rowEl.contains(active)) return null
    const action = active.getAttribute('data-latm-row-action')
    if (action) {
      const byAction = `[data-latm-row-action="${action}"]`
      if (active.hasAttribute('data-latm-labels-more')) return [`${byAction}[data-latm-labels-more]`, byAction]
      const pill = active.getAttribute('data-latm-label-pill')
      if (pill !== null) return [`${byAction}[data-latm-label-pill="${pill.replace(/["\\]/g, '\\$&')}"]`, byAction]
      return [byAction]
    }
    if (active.matches('.latm-drag-handle')) return ['.latm-drag-handle']
    if (active.matches('.latm-row-select')) return ['.latm-row-select']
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
    const focusSelectors = describeRowFocus(oldRow)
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
      drag?.refreshItems([{ key: newEntry.lowerName, el: newEntry.rowEl, handle: newEntry.handleEl }])
    }

    closeEntityContextMenuIn(oldRow)
    // The old handle's focus loss must not release a keyboard grab.
    const swap = () => oldRow.replaceWith(next.rowEl)
    if (drag) drag.preservingGrab(swap)
    else swap()
    rowMetaByEl.delete(oldRow)
    setRowMeta({ ...meta, rowEl: next.rowEl, entry: newEntry })
    if (focusSelectors) {
      for (const sel of focusSelectors) {
        const target = next.rowEl.querySelector<HTMLElement>(sel)
        if (target) {
          target.focus({ preventScroll: true })
          break
        }
      }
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
    if (drag?.isActive() || !container.isConnected) return false
    // A new parent always moves the row (and changes both parents' subtask rows).
    if (!sameRef(change.prev.parentTask, change.next.parentTask)) {
      return false
    }
    // In a flat list any other row can show this task's title as its parent.
    if (!showSubtasks && change.prev.title !== change.next.title) return false
    if (
      listConfigKey(nextOpts) !== configKey ||
      nextOpts.collapsedGroups !== opts.collapsedGroups ||
      nextOpts.expandedSubtasks !== opts.expandedSubtasks ||
      nextOpts.selectedTasks !== opts.selectedTasks ||
      nextOpts.selectionAnchor !== opts.selectionAnchor ||
      nextOpts.bulkBarHost !== opts.bulkBarHost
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

    // A comment only changes the row's comment count, unless the row also shows when it was edited.
    // Read-only context rows have no button without comments, so theirs are built again.
    const changedMeta = rowMetaByLower.get(change.lowerName)
    if (
      isCommentsOnlyChange(change) &&
      opts.activeSortBy !== 'edited' &&
      !(changedMeta && contextLowerNames.has(change.lowerName))
    ) {
      if (changedMeta) {
        updateCommentsTriggers(changedMeta.rowEl, store.getTask(change.lowerName) ?? change.next)
        propsFit?.remeasure(changedMeta.rowEl)
      }
      return true
    }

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
  defaultStatusForQuickAdd?: string,
  filterDefaults?: TaskCreationDefaults
): TaskCreationDefaults {
  const defaults: TaskCreationDefaults = { ...filterDefaults }
  if (!defaults.status && defaultStatusForQuickAdd) {
    defaults.status = defaultStatusForQuickAdd
  }
  if (lockedProjectName) {
    defaults.project = lockedProjectName
  }
  if (group.kind === 'project' && group.project) {
    defaults.project = group.project.originalName
  } else if (group.kind === 'unassigned' && !lockedProjectName) {
    defaults.project = null
  } else if (group.kind === 'statusGroup' && group.statusGroupDef) {
    const filterStatusGroup = defaults.status
      ? resolveStatusDefinition('task', defaults.status, settings).group.toLowerCase()
      : null
    if (filterStatusGroup !== group.statusGroupDef.id.toLowerCase()) {
      defaults.status = getPrimaryStatusForGroup('task', group.statusGroupDef.id, settings)
    }
  } else if (group.kind === 'status' && group.statusDef) {
    defaults.status = group.statusDef.name
  } else if (group.kind === 'priority') {
    defaults.priority = group.priority ?? null
  }
  return defaults
}

/** Pixel indent per subtask depth in the Table view's Name column. */
const TABLE_SUBTASK_INDENT_PX = 24

interface QuickAddRowOptions {
  /** Class besides `latm-quick-add-row`. */
  rowClass?: string
  /** Hook attribute (name, value) and tooltip of the `+` button, which opens the create dialog. */
  buttonAttr: [name: string, value: string]
  buttonTitle: string
  placeholder: string
  /** Everything but the title, for both the dialog and `Enter`; read when used, never captured. */
  getDefaults: () => Omit<CreateTaskInput, 'title'>
  /** Receives the input's `[[Page]]` autocomplete. */
  activeControllers: PageAutocompleteController[]
}

/** What a quick-add input holds while its task is being created, and the input that replaced it. */
const submittingQuickAdds = new WeakSet<HTMLInputElement>()
const quickAddReplacements = new WeakMap<HTMLInputElement, HTMLInputElement>()

/** The input now shown for `input`'s row, after any re-renders. */
function latestQuickAddInput(input: HTMLInputElement): HTMLInputElement {
  let cur = input
  for (let next = quickAddReplacements.get(cur); next; next = quickAddReplacements.get(cur)) cur = next
  return cur
}

/** The row's identity across renders: its `+` button's hook attribute (group key or parent ticket). */
function quickAddRowKey(input: HTMLInputElement): string | null {
  const button = input.closest('.latm-quick-add-row')?.querySelector('.latm-quick-add-icon')
  for (const name of ['data-latm-quick-add-modal-btn', 'data-latm-add-subtask-modal-btn']) {
    const value = button?.getAttribute(name)
    if (value != null) return `${name} ${value}`
  }
  return null
}

const quickAddInputs = (root: ParentNode) =>
  Array.from(root.querySelectorAll<HTMLInputElement>('.latm-quick-add-input'))

/**
 * Reads the quick-add text and cursor in `root` before its lists are thrown away. Call the returned
 * function with the new, attached root to put them back in the same groups' / parents' rows.
 */
export function captureQuickAddInputs(root: HTMLElement): (nextRoot: HTMLElement) => void {
  const active = root.ownerDocument.activeElement
  const drafts = new Map<
    string,
    { input: HTMLInputElement; value: string; selection: [number | null, number | null] | null }
  >()
  for (const input of quickAddInputs(root)) {
    const key = quickAddRowKey(input)
    const submitting = submittingQuickAdds.has(input)
    // A submitted title is no draft: it would be added twice.
    const value = submitting ? '' : input.value
    const focused = input === active
    if (key && (value || focused || submitting)) {
      drafts.set(key, { input, value, selection: focused ? [input.selectionStart, input.selectionEnd] : null })
    }
  }
  return (nextRoot) => {
    if (drafts.size === 0) return
    for (const input of quickAddInputs(nextRoot)) {
      const draft = drafts.get(quickAddRowKey(input) ?? '')
      if (!draft) continue
      quickAddReplacements.set(draft.input, input)
      input.value = draft.value
      if (!draft.selection) continue
      input.focus({ preventScroll: true })
      const [start, end] = draft.selection
      input.setSelectionRange(start ?? input.value.length, end ?? input.value.length)
    }
  }
}

/** The inline "add a task" row of a group and of an expanded task's subtasks. */
function createQuickAddRow(ctx: UiContext, opts: QuickAddRowOptions): { row: HTMLElement; input: HTMLInputElement } {
  const { doc } = ctx
  const row = doc.createElement('div')
  row.className = `latm-quick-add-row ${opts.rowClass ? `${opts.rowClass} ` : ''}forbid-edit`

  const plusBtn = doc.createElement('button')
  plusBtn.type = 'button'
  plusBtn.className = 'latm-icon-btn latm-quick-add-icon forbid-edit'
  plusBtn.setAttribute(...opts.buttonAttr)
  plusBtn.title = opts.buttonTitle
  plusBtn.setAttribute('aria-label', opts.buttonTitle)
  plusBtn.appendChild(createUiIcon(doc, 'plus', 12))
  plusBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  plusBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openCreateTaskModal(opts.getDefaults())
  })

  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-quick-add-input forbid-edit'
  input.placeholder = opts.placeholder
  const autocomplete = ctx.searchPages
    ? new PageAutocompleteController({ doc, input, searchPages: ctx.searchPages })
    : null
  if (autocomplete) opts.activeControllers.push(autocomplete)
  input.addEventListener('mousedown', (e) => e.stopPropagation())
  input.addEventListener('click', (e) => e.stopPropagation())
  const onKeydown = async (e: KeyboardEvent) => {
    e.stopPropagation()
    if (autocomplete?.handleKeyDown(e)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      input.blur()
      return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    const title = input.value.trim()
    if (!title) return
    // Invalid input is a warning, not a failed create (`createTask` would throw for it).
    if (!sanitizeTitleForPageName(title).sanitized) {
      ctx.showToast('Please enter a valid task title.', 'warning')
      return
    }
    const hadFocus = doc.activeElement === input
    let failed = false
    try {
      submittingQuickAdds.add(input)
      input.disabled = true
      const res = await ctx.mutations.createTask({ title, ...opts.getDefaults() })
      input.value = ''
      if (res.titleChanged) ctx.showToast(`Title adjusted to "${res.task.title}"`, 'info')
    } catch (err) {
      failed = true
      showFailureToast(ctx, err, 'Could not create task')
    } finally {
      submittingQuickAdds.delete(input)
      input.disabled = false
      // The list may have been rendered again meanwhile: the row's next title goes in its new input.
      const latest = latestQuickAddInput(input)
      if (failed && !latest.value) latest.value = title
      // Disabling it dropped the focus. Leave it alone if the user has moved on.
      if (hadFocus && latest.isConnected && (!doc.activeElement || doc.activeElement === doc.body)) {
        latest.focus({ preventScroll: true })
      }
    }
  }
  input.addEventListener('keydown', (e) => void onKeydown(e))
  onDiscardInput(input, () => {
    input.value = ''
  })
  row.append(plusBtn, input)
  return { row, input }
}

/** Row control kinds handled by the list's delegated listeners (`data-latm-row-action`). */
type RowAction =
  | 'subtask-toggle'
  | 'status'
  | 'priority'
  | 'date'
  | 'labels'
  | 'project-pick'
  | 'parent-pick'
  | 'comments'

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
  event: MouseEvent
): void {
  // Same dialogs (and F1.6 filter/open buttons) as the Task page header.
  switch (action) {
    case 'status':
      openEntityStatusDialog(ctx, task, actionEl)
      return
    case 'priority':
      openEntityPriorityDialog(ctx, task, actionEl)
      return
    case 'date':
      // U-67: the dual picker, on the side clicked (else `Due`).
      openEntityDatesDialog(ctx, task, actionEl, dateSideFromEvent(event))
      return
    case 'labels':
      openEntityLabelsDialog(ctx, task, actionEl)
      return
    case 'project-pick':
      // The pill's edit button anchors on the whole pill, like the old per-row handler did.
      openTaskProjectDialog(ctx, task, actionEl.closest<HTMLElement>('.latm-row-proj-pill') ?? actionEl)
      return
    case 'parent-pick':
      openTaskParentDialog(ctx, task, actionEl.closest<HTMLElement>('.latm-row-proj-pill') ?? actionEl)
      return
    case 'comments':
      openCommentsPopover(ctx, task, actionEl, { fromPointer: isPointerClick(event) })
      return
  }
}

const ROW_ACTIONS: ReadonlySet<string> = new Set<RowAction>([
  'subtask-toggle',
  'status',
  'priority',
  'date',
  'labels',
  'project-pick',
  'parent-pick',
  'comments',
])

/**
 * Whether `group` renders without its collapsible `.latm-group-header`: always when the caller
 * passes `hideGroupHeader`, and (U-57) for the ungrouped "All Tasks" group in Table view, where
 * the table column header row (with its select-all) leads directly. A group without a header
 * can't be collapsed, so a collapse toggled in List view is ignored there, not left stuck.
 */
function isGroupHeaderHidden(
  opts: Pick<GroupedListOptions, 'hideGroupHeader' | 'viewMode'>,
  group: Pick<TaskGroup, 'kind'>
): boolean {
  return Boolean(opts.hideGroupHeader) || (opts.viewMode === 'table' && group.kind === 'all')
}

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
  opts: Pick<
    GroupedListOptions,
    'hideGroupHeader' | 'viewMode' | 'collapsedGroups' | 'expandedSubtasks' | 'showSubtasks'
  >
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
    const collapsed = !isGroupHeaderHidden(opts, group) && opts.collapsedGroups.has(group.key)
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
  filterDefaults?: TaskCreationDefaults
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

/** Shared table layout of the Tasks table: without its Project column (U-53), with Parent when flat. */
function taskTableLayoutId(hideProjectColumn: boolean, flat: boolean): TableLayoutId {
  if (flat) return hideProjectColumn ? 'task-flat-no-project' : 'task-flat'
  return hideProjectColumn ? 'task-no-project' : 'task'
}

/**
 * A flat list's parent task pill (T-21325), which opens the parent picker: `full` (ticket ID +
 * title), `min` (its narrowest cut, measured only) or `compact` (ticket ID alone). It is built like
 * the project pill and shares its classes, which `dispatchRowAction` and `pickerToggle.ts` anchor on.
 */
function createParentTaskPill(
  doc: Document,
  parent: TaskRecord,
  form: 'full' | 'min' | 'compact' = 'full'
): HTMLElement {
  const pill = doc.createElement('span')
  pill.className = 'latm-row-proj-pill forbid-edit'
  pill.setAttribute('data-latm-row-parent', parent.ticketId)
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-row-proj-link forbid-edit'
  btn.title = `Parent: ${parent.ticketId} ${parent.title}`
  btn.setAttribute('aria-label', btn.title)
  btn.setAttribute('data-latm-row-action', 'parent-pick')
  const txt = doc.createElement('span')
  txt.className = 'latm-truncate'
  const title = formatTableBadgeLabel(parent.title)
  txt.textContent =
    form === 'compact'
      ? parent.ticketId
      : `${parent.ticketId} ${form === 'min' ? `${title.slice(0, ROW_PROJECT_MIN_CHARS).trimEnd()}…` : title}`
  btn.append(createUiIcon(doc, 'subtask', 11), txt)
  pill.appendChild(btn)
  return pill
}

/** Fewest characters the List row project name is cut to before it becomes an icon (RED-14). */
export const ROW_PROJECT_MIN_CHARS = 10

/**
 * Builds one task row (plus, unless `rowOnly`, its expanded subtasks and add-subtask row)
 * into `parentEl`. Row controls carry no listeners of their own: they are tagged with
 * `data-latm-row-action` (and the drag handle with `data-latm-drag-handle`) and handled by
 * the list container's delegated listeners in `renderGroupedList` (the handle by its
 * `bindDragReorder` engine), which look the current task up when the event fires.
 */
function renderTaskRowAndSubtasks(
  parentEl: HTMLElement | DocumentFragment,
  ctx: UiContext,
  task: TaskRecord,
  opts: TaskRowRenderOptions
): void {
  const { doc, store } = ctx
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
  // Flat lists only: nested rows show their parent by their place.
  const flatParent = !opts.showSubtasks && task.parentTask ? store.getTask(task.parentTask) ?? null : null
  const isTable = opts.viewMode === 'table'

  const row = doc.createElement('div')
  row.className = isTable
    ? `${tableRowClassName(taskTableLayoutId(opts.hideProjectPill, !opts.showSubtasks))} latm-task-row latm-task-row-table forbid-edit`
    : 'latm-task-row forbid-edit'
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
    handleEl = createDragHandle(doc, {
      attr: 'data-latm-drag-handle',
      ticketId: task.ticketId,
      label: task.title,
      title: 'Click for actions, drag to reorder (or Space/Enter + Arrow keys)',
    })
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

  /**
   * The project pill, or the `+ Project` / `—` ghost. RED-14 List forms: `full` (status icon +
   * name), `min` (the narrowest the fit cuts `full` to: the name's first
   * `ROW_PROJECT_MIN_CHARS` characters + `…`, measured only) and `compact` (the project folder
   * icon of the Task page, no name).
   */
  const createProjectCellContent = (form: 'full' | 'min' | 'compact' = 'full'): HTMLElement => {
    const proj = task.project ? store.getProject(task.project) : null
    if (proj) {
      const projPill = doc.createElement('span')
      projPill.className = form === 'compact'
        ? 'latm-row-proj-pill latm-row-proj-pill-compact forbid-edit'
        : 'latm-row-proj-pill forbid-edit'

      // Like the Task page's project pill (F1.6.1): clicking anywhere opens the project dialog,
      // whose → opens the project page (no hover edit icon, no click-to-navigate).
      const projBtn = doc.createElement('button')
      projBtn.type = 'button'
      projBtn.className = 'latm-row-proj-link forbid-edit'
      projBtn.title = `Project: ${proj.ticketId} ${proj.title}`
      projBtn.setAttribute('aria-label', `Project: ${proj.ticketId} ${proj.title}`)
      if (form === 'compact') {
        projBtn.append(createUiIcon(doc, 'project', 12))
      } else {
        // The project's resolved status icon (shape + color), like status pills elsewhere.
        const pSt = resolveStatusDefinition('project', proj.status, settings)
        const icon = createStatusIcon(doc, pSt.icon, pSt.color, 12)
        icon.setAttribute('data-latm-project-status-icon', pSt.name)
        const txt = doc.createElement('span')
        txt.className = 'latm-truncate'
        const label = formatTableBadgeLabel(proj.title)
        txt.textContent = form === 'min' ? `${label.slice(0, ROW_PROJECT_MIN_CHARS).trimEnd()}…` : label
        projBtn.append(icon, txt)
      }
      // Anchored on the whole pill (`.latm-row-proj-pill`), see `dispatchRowAction`.
      projBtn.setAttribute('data-latm-row-action', 'project-pick')

      projPill.appendChild(projBtn)
      return projPill
    }

    const projBtn = doc.createElement('button')
    projBtn.type = 'button'
    projBtn.className = isTable
      ? 'latm-proj-cell-btn latm-table-cell-empty forbid-edit'
      : 'latm-row-ghost-btn latm-hover-reveal forbid-edit'
    projBtn.textContent = isTable ? '—' : '+ Project'
    projBtn.title = 'Assign project'
    projBtn.setAttribute('data-latm-row-action', 'project-pick')
    return projBtn
  }

  // Context rows are read-only: they show how many comments there are, but no `Add comment`.
  let commentsBtn: HTMLButtonElement | null = null
  if (!isContext || task.commentCount > 0) {
    commentsBtn = createCommentsTrigger(doc, task)
    commentsBtn.setAttribute('data-latm-row-action', 'comments')
  }

  const dateValues = { first: task.scheduled, second: task.due }
  const dueOverdue = isDateOverdue(task.due, doneOrCanceled, undefined, store.dateFormat)
  const sortTimestamp = sortTimestampOf(task, opts.activeSortBy)

  if (isTable) {
    // Cells follow TABLE_LAYOUTS (ui/table.ts): Name, Status, Priority, [Parent], [Project], Due, Labels.
    // Name: checkbox + drag handle + subtask chevron + ticket ID + title + subtask progress +
    // comments + timestamp.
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

    const trailing: HTMLElement[] = []
    if (directChildren.length > 0) {
      const subProg = opts.getSubtaskProgress(task.lowerName)
      const progPill = doc.createElement('span')
      progPill.className = 'latm-progress-pill latm-tabular-nums'
      progPill.appendChild(createUiIcon(doc, 'subtask', 11))
      const txt = doc.createElement('span')
      txt.textContent = `${subProg.completed}/${subProg.total}`
      progPill.appendChild(txt)
      trailing.push(progPill)
    }
    if (commentsBtn) trailing.push(commentsBtn)

    if (sortTimestamp) trailing.push(createSortTimestampBadge(doc, sortTimestamp, store.dateFormat))

    const nameCol = createTableNameCell(doc, {
      lead: [chkEl, handleEl, subChev],
      ticketId: task.ticketId,
      titleArea,
      trailing,
    })
    if (opts.depth > 0) {
      nameCol.style.paddingLeft = `${opts.depth * TABLE_SUBTASK_INDENT_PX}px`
    }
    row.appendChild(nameCol)

    // Controls are tagged for the list container's delegated listeners (`dispatchRowAction`).
    const status = createTableStatusCell(doc, statusDef)
    status.button.setAttribute('data-latm-row-action', 'status')
    const priority = createTablePriorityCell(doc, task.priority)
    priority.button.setAttribute('data-latm-row-action', 'priority')
    row.append(status.cell, priority.cell)

    // Parent (flat lists only)
    if (!opts.showSubtasks) {
      const parentCol = createTableCell(doc, 'parent')
      if (flatParent) {
        parentCol.appendChild(createParentTaskPill(doc, flatParent))
      } else {
        const setBtn = doc.createElement('button')
        setBtn.type = 'button'
        setBtn.className = 'latm-proj-cell-btn latm-table-cell-empty forbid-edit'
        setBtn.textContent = '—'
        setBtn.title = 'Set parent'
        setBtn.setAttribute('data-latm-row-action', 'parent-pick')
        parentCol.appendChild(setBtn)
      }
      row.appendChild(parentCol)
    }

    // Project (optional: hidden on Project pages and when grouped by project)
    if (!opts.hideProjectPill) {
      const projCol = createTableCell(doc, 'project')
      projCol.appendChild(createProjectCellContent())
      row.appendChild(projCol)
    }

    // Dates: Scheduled → Due (U-67)
    const date = createTableDateCell(doc, {
      content: createDateRangeContent(doc, {
        ...dateValues,
        dateFormat: store.dateFormat,
        iconSize: 12,
        emptyMarker: true,
        fields: dateRangeFieldsFor('task'),
      }),
      empty: isDateRangeEmpty(dateValues),
      title: '',
      overdue: dueOverdue,
    })
    applyDateRangeTitle(date.button, dateRangeFieldsFor('task'), dateValues, store.dateFormat)
    date.button.setAttribute('data-latm-row-action', 'date')

    const labels = createTableLabelsCell(doc, task.labels, settings.labelColors)
    for (const control of labels.controls) control.setAttribute('data-latm-row-action', 'labels')
    row.append(date.cell, labels.cell)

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
    if (commentsBtn) left.appendChild(commentsBtn)

    // Right cluster (RED-14): position-based property slots (ui/rowProps.ts), compressed and
    // then hidden rightmost first by the list's fit (ui/rowPropsFit.ts). The order lives only in
    // this array (labels, parent when flat, project, dates, timestamp), ready for a user-chosen one later.
    const right = doc.createElement('div')
    right.className = 'latm-task-row-right'
    const slots: RowPropertySlot[] = []

    // Controls are tagged for the list container's delegated listeners (`dispatchRowAction`).
    const tag = (action: RowAction) => (btn: HTMLButtonElement) => btn.setAttribute('data-latm-row-action', action)
    if (task.labels.length > 0) {
      slots.push(createLabelsSlot(doc, task.labels, settings.labelColors, tag('labels')))
    } else if (!isContext) {
      // Omitted on read-only context rows so they never reserve space for an inert trigger.
      slots.push(createEmptyLabelsSlot(doc, tag('labels')))
    }

    if (flatParent) {
      slots.push({
        key: 'parent',
        full: [createParentTaskPill(doc, flatParent)],
        shrinkTo:
          formatTableBadgeLabel(flatParent.title).length > ROW_PROJECT_MIN_CHARS
            ? () => [createParentTaskPill(doc, flatParent, 'min')]
            : undefined,
        compact: () => [createParentTaskPill(doc, flatParent, 'compact')],
      })
    }

    const rowProject = task.project ? store.getProject(task.project) : null
    if (!opts.hideProjectPill && rowProject) {
      // Project: status icon + name, cut down to ROW_PROJECT_MIN_CHARS characters as the row
      // narrows, then the folder icon alone. No slot without a project (RED-14: List rows show
      // no `+ Project` ghost; the handle menu, bulk bar, Table view and Task page still set it).
      const label = formatTableBadgeLabel(rowProject.title)
      slots.push({
        key: 'project',
        full: [createProjectCellContent()],
        shrinkTo: label.length > ROW_PROJECT_MIN_CHARS ? () => [createProjectCellContent('min')] : undefined,
        compact: () => [createProjectCellContent('compact')],
      })
    }

    // Dates: Scheduled → Due (U-67).
    const datesSlot = createDatesSlot(
      doc,
      { ...dateValues, fields: dateRangeFieldsFor('task'), dateFormat: store.dateFormat, overdue: dueOverdue },
      tag('date')
    )
    if (datesSlot) slots.push(datesSlot)

    if (sortTimestamp) slots.push(createTimestampSlot(doc, sortTimestamp, store.dateFormat))

    // Read-only context rows: the forms the fit builds later get the same disabled, untabbable
    // controls as the rest of the row (the pass after this branch only sees what exists now).
    const lockForContext = (build?: () => Node[]) =>
      build && isContext
        ? () => {
            const nodes = build()
            for (const node of nodes) {
              if (!(node instanceof doc.defaultView!.HTMLElement)) continue
              const buttons = node.matches('button') ? [node] : []
              for (const btn of [...buttons, ...Array.from(node.querySelectorAll('button'))]) {
                ;(btn as HTMLButtonElement).disabled = true
                btn.tabIndex = -1
              }
            }
            return nodes
          }
        : build
    appendRowPropertySlots(
      doc,
      right,
      slots.map((slot) => ({ ...slot, shrinkTo: lockForContext(slot.shrinkTo), compact: lockForContext(slot.compact) }))
    )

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

    const { row: addSubRow, input: addSubInput } = createQuickAddRow(ctx, {
      rowClass: 'latm-subtask-quick-add-row',
      buttonAttr: ['data-latm-add-subtask-modal-btn', task.ticketId],
      buttonTitle: `Open New Subtask dialog for ${task.ticketId}`,
      placeholder: `Add subtask to ${task.ticketId}...`,
      getDefaults: () => {
        // The parent row may have been patched in place since: read its latest record.
        const parent = store.getTask(task.lowerName) ?? task
        return {
          parentTask: parent.originalName,
          project: parent.project ?? opts.lockedProjectName ?? null,
          status: opts.filterDefaults?.status ?? opts.defaultStatusForQuickAdd,
        }
      },
      activeControllers: opts.activeControllers,
    })
    addSubRow.setAttribute('data-latm-add-subtask-for', task.ticketId)
    addSubRow.setAttribute('data-latm-subtask-depth', String(childDepth))
    // The `+` sits under the subtasks' drag handles: a child row's inline padding and indent, plus
    // the checkbox space before its handle (`--latm-row-select-space`, set per layout in styles.ts).
    const childIndent = isTable
      ? `var(--latm-table-pad-inline, 16px) + ${childDepth * TABLE_SUBTASK_INDENT_PX}px`
      : `${16 + childDepth * LIST_SUBTASK_INDENT_PX}px`
    addSubRow.style.paddingLeft = `calc(${childIndent} + var(--latm-row-select-space, 21px))`
    addSubInput.setAttribute('data-latm-add-subtask-input', task.ticketId)
    parentEl.appendChild(addSubRow)
    entry.addSubtaskRowEl = addSubRow
  }
}
