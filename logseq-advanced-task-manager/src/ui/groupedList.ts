import { labelEditHandlers } from './optionEditActions'
import { labelColorSaver } from './labelColorPalette'
import { formatShortTimestampDateDisplay, formatShortTimestampDisplay, isDateOverdue } from '../model/dates'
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
import { reportFailure, showFailureToast } from '../reportFailure'
import type { TaskUpdatedChange } from '../data/store'
import type { UiContext } from './context'
import { openDateRangePicker } from './datePicker'
import {
  createDateRangeContent,
  createRowDateCompactButton,
  createRowDateRangeButton,
  dateRangeFieldsFor,
  applyDateRangeTitle,
  dateRangeTitle,
  dateSideFromEvent,
  trackDateRangeHover,
  isDateRangeEmpty,
} from './dateRange'
import {
  openEntityDatesDialog,
  openEntityLabelsDialog,
  openEntityPriorityDialog,
  openEntityStatusDialog,
  openTaskProjectDialog,
} from './entityPropertyDialogs'
import { asHostElement } from './dom'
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
import { createLabelsMoreButton, createRowLabelPill, createRowLabelsCompactButton } from './metaPill'
import { appendRowPropertySlots, type RowPropertySlot } from './rowProps'
import { bindRowPropsFit } from './rowPropsFit'
import { openConfirmDeleteModal } from './modals'
import { PageAutocompleteController } from './pageAutocomplete'
import {
  createProjectInline,
  openLabelsPicker,
  openPriorityPicker,
  openProjectPicker,
} from './pickers'
import { stopEvents, toAnchorRect } from './popoverPosition'
import { SelectionController } from './selectionController'
import {
  applyRowHeights,
  captureElementAnchor,
  captureRowLayout,
  copyRowIntrinsicSize,
  restoreElementAnchor,
  restoreScrollAnchor,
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
  /**
   * Omit the quick-add footer rows: each group's `+ Add task to <Group>...` row and the
   * `Add subtask...` row under expanded subtasks (RED-5: embedded Project/Task detail lists, whose
   * header carries the Add control). Group header `+` buttons stay and open the New Task dialog.
   * Default `false` (Tasks Hub).
   */
  hideQuickAddRows?: boolean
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
  const taskTableLayout = taskTableLayoutId(hideProjectColumn)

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
          onSelect: (side, formatted) => {
            reportFailure(ctx, mutations.bulkUpdateTaskFields(selectedNames, { [fields[side]]: formatted }))
          },
          onClear: (side) => {
            reportFailure(ctx, mutations.bulkUpdateTaskFields(selectedNames, { [fields[side]]: null }))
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
    hideQuickAddRows: Boolean(opts.hideQuickAddRows),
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
    let quickInputRef: HTMLInputElement | null = null
    let groupCountEl: HTMLElement | null = null
    let groupProgressEls: RenderedGroupEntry['progressEls'] = null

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

      // Inline Quick-Add Hairline Row (not in embedded detail lists, RED-5)
      if (!opts.hideQuickAddRows) {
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
            // Invalid input is a warning, not a failed create (`createTask` would throw for it).
            if (!sanitizeTitleForPageName(rawTitle).sanitized) {
              ctx.showToast('Please enter a valid task title.', 'warning')
              return
            }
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
              showFailureToast(ctx, err, 'Could not create task')
            } finally {
              quickInput.disabled = false
            }
          }
        }
        quickInput.addEventListener('keydown', (e) => void onQuickAddKeydown(e))
        quickRow.append(plusBtn, quickInput)
        body.appendChild(quickRow)
      }

      groupEl.appendChild(body)
    }

    container.appendChild(groupEl)
  }

  // Prune selections that are no longer visible in the rendered tree, then sync the DOM.
  selection.endRender()

  applyRowHeights(container, rowLayout)
  // A group toggle pins the clicked header (U-76); every other re-render keeps the top visible row.
  const toggledHeader = groupToggleAnchor
    ? Array.from(container.children).find(
        (el) => el.getAttribute('data-latm-group-key') === groupToggleAnchor.groupKey
      )?.querySelector<HTMLElement>(':scope > .latm-group-header')
    : null
  const cancelScrollAnchor =
    toggledHeader && groupToggleAnchor
      ? restoreElementAnchor(toggledHeader, groupToggleAnchor.anchor)
      : restoreScrollAnchor(container, rowLayout)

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
    if ((change.prev.parentTask ?? '').toLowerCase() !== (change.next.parentTask ?? '').toLowerCase()) {
      return false
    }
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
  }
}

const ROW_ACTIONS: ReadonlySet<string> = new Set<RowAction>([
  'subtask-toggle',
  'status',
  'priority',
  'date',
  'labels',
  'project-pick',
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
    Boolean(o.hideEmptyGroupMessage),
    o.lockedProjectName ?? null,
    o.rootParentTaskName ?? null,
    o.quickAddPlaceholder ?? null,
    o.defaultStatusForQuickAdd ?? null,
    Boolean(o.hideQuickAddRows),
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
  /** `GroupedListOptions.hideQuickAddRows`: no `Add subtask...` row under expanded subtasks. */
  hideQuickAddRows: boolean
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

/** Shared table layout of the Tasks table, with or without its Project column (U-53). */
function taskTableLayoutId(hideProjectColumn: boolean): TableLayoutId {
  return hideProjectColumn ? 'task-no-project' : 'task'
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
  row.className = isTable
    ? `${tableRowClassName(taskTableLayoutId(opts.hideProjectPill))} latm-task-row latm-task-row-table forbid-edit`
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

  const dateValues = { first: task.scheduled, second: task.due }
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
    // Cells follow TABLE_LAYOUTS (ui/table.ts): Name, Status, Priority, [Project], Due, Labels.
    // Name: checkbox + drag handle + subtask chevron + ticket ID + title + subtask progress + timestamp.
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

    if (rawTs) {
      const tsBadge = doc.createElement('span')
      tsBadge.className = 'latm-row-timestamp latm-tabular-nums'
      tsBadge.setAttribute('data-latm-row-timestamp', opts.activeSortBy!)
      const labelPrefix = getTimestampLabel(opts.activeSortBy)
      tsBadge.title = `${labelPrefix}: ${rawTs}`
      tsBadge.textContent = formatShortTimestampDisplay(rawTs, undefined, store.dateFormat)
      trailing.push(tsBadge)
    }

    const nameCol = createTableNameCell(doc, {
      lead: [chkEl, handleEl, subChev],
      ticketId: task.ticketId,
      titleArea,
      trailing,
    })
    if (opts.depth > 0) {
      nameCol.style.paddingLeft = `${opts.depth * 24}px`
    }
    row.appendChild(nameCol)

    // Controls are tagged for the list container's delegated listeners (`dispatchRowAction`).
    const status = createTableStatusCell(doc, statusDef)
    status.button.setAttribute('data-latm-row-action', 'status')
    const priority = createTablePriorityCell(doc, task.priority)
    priority.button.setAttribute('data-latm-row-action', 'priority')
    row.append(status.cell, priority.cell)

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

    // Right cluster (RED-14): position-based property slots (ui/rowProps.ts), compressed and
    // then hidden rightmost first by the list's fit (ui/rowPropsFit.ts). The order lives only in
    // this array (labels, project, dates, timestamp), ready for a user-chosen one later.
    const right = doc.createElement('div')
    right.className = 'latm-task-row-right'
    const slots: RowPropertySlot[] = []

    if (task.labels.length > 0) {
      // Labels: header-style pills (U-48), at most 2 plus `+N`; compact: tag icon + count.
      const full: Node[] = []
      for (const label of task.labels.slice(0, 2)) {
        const chip = createRowLabelPill(doc, 'button', label, getLabelColor(label, settings.labelColors))
        chip.setAttribute('data-latm-row-action', 'labels')
        full.push(chip)
      }
      if (task.labels.length > 2) {
        // U-48: the `+N` badge opens the Labels dialog too; its tooltip names the hidden labels.
        const more = createLabelsMoreButton(doc, task.labels.slice(2))
        more.setAttribute('data-latm-row-action', 'labels')
        full.push(more)
      }
      const labels = task.labels
      slots.push({
        key: 'labels',
        full,
        compact: () => {
          const btn = createRowLabelsCompactButton(doc, labels)
          btn.setAttribute('data-latm-row-action', 'labels')
          return [btn]
        },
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

    // Dates: Scheduled → Due (U-67); compact: the Due date only (else Scheduled). No slot while
    // both are unset (List rows show no empty-dates control).
    if (!isDateRangeEmpty(dateValues)) {
      const dateOpts = {
        ...dateValues,
        fields: dateRangeFieldsFor('task'),
        dateFormat: store.dateFormat,
        overdue: dueOverdue,
      }
      const dateBtn = createRowDateRangeButton(doc, dateOpts)
      dateBtn.setAttribute('data-latm-row-action', 'date')
      slots.push({
        key: 'dates',
        full: [dateBtn],
        compact: () => {
          const btn = createRowDateCompactButton(doc, dateOpts)!
          btn.setAttribute('data-latm-row-action', 'date')
          return [btn]
        },
      })
    }

    if (rawTs) {
      // Sort timestamp (created / edited / status changed); compact: the date without the time.
      const tsBadge = (compact: boolean) => {
        const badge = doc.createElement('span')
        badge.className = 'latm-row-timestamp latm-tabular-nums'
        badge.setAttribute('data-latm-row-timestamp', opts.activeSortBy!)
        badge.title = `${getTimestampLabel(opts.activeSortBy)}: ${rawTs}`
        badge.textContent = compact
          ? formatShortTimestampDateDisplay(rawTs, undefined, store.dateFormat)
          : formatShortTimestampDisplay(rawTs, undefined, store.dateFormat)
        return badge
      }
      slots.push({ key: 'timestamp', full: [tsBadge(false)], compact: () => [tsBadge(true)] })
    }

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

    if (isContext || opts.hideQuickAddRows) return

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
        if (!sanitizeTitleForPageName(rawTitle).sanitized) {
          ctx.showToast('Please enter a valid task title.', 'warning')
          return
        }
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
          showFailureToast(ctx, err, 'Could not create task')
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
