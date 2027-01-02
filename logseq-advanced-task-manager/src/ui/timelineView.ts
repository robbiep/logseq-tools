/**
 * The Timeline layout (T-21312) of the Tasks Hub's Tasks and Projects panes and of the Tasks / Subtasks
 * section of the detail pages, which replaces their list with the same filtered entities.
 *
 * - Toolbar and Unscheduled drawer: those of the Calendar (`scheduleFrame.ts`), as are the items
 *   (`scheduleItem.ts`). `<` / `>` scroll by what is shown.
 * - Tasks: one swimlane per group of the list's `Group by`, collapsed together with the list's group.
 *   Tasks that overlap are stacked in it.
 * - Projects: one row per project, under collapsible headers when grouped.
 * - A collapsed group has one bar over the dates of all its items, which expands it.
 *
 * Everything is in one scroll element: the names stay at its left edge and the dates at its top
 * (`position: sticky`), so they can't get out of step with the bars. Its canvas ends somewhere, but is
 * drawn again around the days shown when one of its ends comes near (`model/timelineRange.ts`).
 *
 * Dragging items and selecting slots is `scheduleDrag.ts`, over the places of `createTimelineSurface`.
 *
 * `renderTimelineView` rebuilds everything and is called again for every change of the store, the
 * filters or the zoom. What survives that is the host's `TimelineViewState`, kept for the session and
 * never stored. Call `clearScheduleView(container)` before discarding a timeline; rendering into the
 * same container does so by itself.
 */
import { dayRangeTitle, formatMinutes, timedItemLabel } from '../model/calendarRange'
import { buildProjectProgressMap, getProgressFromMap, type ProgressStats } from '../model/hierarchy'
import { groupProjects, groupTasks } from '../model/query'
import { MINUTES_PER_DAY, toDayNumber } from '../model/scheduleSpan'
import {
  buildTimelineHeader,
  compositeBar,
  createTimelineScale,
  dayToOffset,
  layoutTimelineLane,
  offsetToDay,
  timelineBar,
  visibleDays,
  type DayRange,
  type TimelineScale,
  type TimelineTick,
} from '../model/timelineLayout'
import { timelineWindow } from '../model/timelineRange'
import type {
  ProjectCreationDefaults,
  ProjectGroup,
  ProjectGroupBy,
  ProjectRecord,
  TaskGroup,
  TimelineZoom,
} from '../model/types'
import { sameRef } from '../model/taskLinks'
import { getPrimaryStatusForGroup, resolveStatusDefinition } from '../model/workflows'
import type { UiContext } from './context'
import { asHostElement } from './dom'
import { closeEntityContextMenuIn } from './entityContextMenu'
import { observeElementResize } from './fitDom'
import {
  getGroupTaskDefaults,
  getListTaskDefaults,
  matchingTasks,
  taskGroupPatch,
  type GroupedListOptions,
} from './groupedList'
import {
  createGroupAddButton,
  createGroupIcon,
  createGroupToggle,
  createProgressBar,
  createProjectHeading,
} from './groupHeader'
import { getLabelTextMeasurer, onLabelFontsLoaded } from './labelFit'
import { captureElementAnchor, restoreElementAnchor } from './rowLayout'
import { bindScheduleDrag, boxOf, isIn, RANGE_ATTR, type ScheduleSurface } from './scheduleDrag'
import {
  ACTION_ATTR,
  captureFocus,
  clearScheduleView,
  createScheduleScroller,
  createScheduleToolbar,
  createUnscheduledDrawer,
  onceAttached,
  onScheduleClear,
  startClock,
  type ScheduleViewState,
} from './scheduleFrame'
import {
  addHoverCard,
  bindItemEvents,
  createItem,
  createItemTooltip,
  el,
  placeItems,
  plainTitle,
  type PlacedItem,
} from './scheduleItem'
import {
  FLAG_ICON_SIZE,
  ITEM_FONT_SIZE,
  ITEM_LINE_GAP,
  ITEM_TIME_FONT_SIZE,
  MIN_ITEM_WIDTH,
  OPEN_END_GAP,
  OPEN_FADE,
  OPEN_INSET,
  OPEN_MAX_TITLE,
  OPEN_START_GAP,
  STATUS_ICON_SIZE,
} from './timelineMetrics'

/** Between two items of a sub-row, px. */
const ITEM_GAP = 4
/** The shortest bar that can still be seen, px. */
const MIN_BAR_WIDTH = 4
/** Below this, an item's text comes after its bar instead of starting on it, px. */
const TINY_BAR_WIDTH = 24
/** Room for the text of a collapsed group's bar, px: on a shorter bar, the text comes after it. */
const COMPOSITE_TEXT_WIDTH = 220
/** Used until the view is laid out, px. */
const FALLBACK_VIEWPORT_WIDTH = 800
/** Where now is on Today, as a part of the width: near the left, so that most of the view is what comes next. */
const TODAY_POSITION = 0.2

/** Session-only state of one timeline, owned by its host and edited in place. */
export interface TimelineViewState extends ScheduleViewState {
  /** The day in the middle, with a fraction for the time; `null` is Today, with now at `TODAY_POSITION`. */
  centerDay: number | null
}

export function createTimelineViewState(): TimelineViewState {
  return { centerDay: null, unscheduledOpen: false, scroll: {} }
}

export type TimelineSource =
  /** The options the list would be rendered with. */
  | { entityType: 'task'; list: GroupedListOptions }
  /** The filtered projects in list order; `emptyMessage` is shown when there are none. */
  | {
      entityType: 'project'
      projects: ProjectRecord[]
      groupBy: ProjectGroupBy
      emptyMessage: string
      /** What a project created on an empty slot is pre-filled with besides its dates and group. */
      creationDefaults: () => ProjectCreationDefaults
    }

export interface TimelineViewOptions {
  source: TimelineSource
  zoom: TimelineZoom
  state: TimelineViewState
  /** Keys of the collapsed groups, as the list keeps them; edited in place. */
  collapsedGroups: Set<string>
  /** Another zoom level was picked: store it and render again. */
  onZoomChange: (zoom: TimelineZoom) => void
  /** A group was collapsed or expanded, which is drawn in place: the lanes' height changed. */
  onGroupToggle?: () => void
}

/** On each swimlane, project row and group header: its group key or project. */
const LANE_ATTR = 'data-latm-tl-lane'

/** One line of the grid: what is at its left, and its items. */
interface Lane {
  key: string
  /** Its accessible name; `''` for the only lane of a list without group headers. */
  label: string
  kind: 'swimlane' | 'project' | 'header'
  createSide: () => Node[]
  items: readonly PlacedItem[]
  /** A collapsed group, whose items are drawn as one bar; a click on it calls `expand`. */
  collapsed?: { expand: () => void } | null
  /** The project its name stands for, which shows that project's hover card. */
  project?: ProjectRecord | null
  /** Of a project row, drawn on its bar. */
  progress?: ProgressStats
  /** The group it stands for or is in: what is dropped or created in the lane joins it. */
  group: TaskGroup | ProjectGroup
}

/** Draws the timeline into `container`, replacing what `renderTimelineView` drew there before. */
export function renderTimelineView(container: HTMLElement, ctx: UiContext, opts: TimelineViewOptions): void {
  const { doc } = ctx
  const { state, zoom, source } = opts
  const restoreFocus = captureFocus(container)
  clearScheduleView(container)

  const today = toDayNumber(new Date())
  const { entityType } = source
  const items = placeItems(ctx, entityType === 'task' ? matchingTasks(source.list) : source.projects, new Date())
  const getLanes = createLaneSource(ctx, opts, items, (key) => {
    if (!opts.collapsedGroups.delete(key)) opts.collapsedGroups.add(key)
    redraw(key)
  })
  const tooltip = createItemTooltip(doc)

  const root = el(doc, 'div', 'latm-cal latm-tl')
  root.setAttribute('data-latm-tl-zoom', zoom)
  root.toggleAttribute('data-latm-tl-nameless', isNameless(source))
  bindItemEvents(root, ctx, tooltip)

  const unscheduled = items.filter((item) => item.span.kind === 'unscheduled')
  const toolbar = createScheduleToolbar(doc, {
    title: '',
    prevLabel: 'Earlier',
    nextLabel: 'Later',
    modesLabel: 'Timeline zoom',
    mode: zoom,
    unscheduledCount: unscheduled.length,
    unscheduledOpen: state.unscheduledOpen,
  })
  const main = el(doc, 'div', 'latm-cal-main')
  const scroller = createScheduleScroller(doc, () => show())
  main.appendChild(scroller)
  root.append(toolbar.el, main)
  const drawer = createUnscheduledDrawer(ctx, {
    items: unscheduled,
    entityType,
    state,
    main,
    button: toolbar.drawerButton,
    tooltip,
  })

  // What is on the canvas, and the part of it that shows
  let range: DayRange | null = null
  let scale = createTimelineScale(zoom, today)
  let grid: HTMLElement | null = null
  let lanes: readonly Lane[] = []
  const drag = bindScheduleDrag(
    root,
    ctx,
    state,
    createTimelineSurface(ctx, scroller, source, () => ({ scale, lanes }), (day) => {
      const shown = visibleDays(scale, leftOffset(), viewportWidth())
      if (day >= shown.startDay && day <= shown.endDay) return
      // Where now is on Today.
      state.centerDay = day + ((0.5 - TODAY_POSITION) * viewportWidth()) / scale.dayWidth
      show()
    })
  )
  const viewportWidth = () => {
    const names = scroller.querySelector<HTMLElement>('.latm-tl-corner')?.offsetWidth ?? 0
    const width = scroller.clientWidth - names
    return width > 0 ? width : FALLBACK_VIEWPORT_WIDTH
  }
  const centerDay = () =>
    state.centerDay ?? dayAndTime(new Date()) + ((0.5 - TODAY_POSITION) * viewportWidth()) / scale.dayWidth
  const leftOffset = () => dayToOffset(scale, centerDay()) - viewportWidth() / 2
  const syncTitle = () => {
    const { startDay, endDay } = visibleDays(scale, leftOffset(), viewportWidth())
    const text = dayRangeTitle(startDay, endDay)
    if (toolbar.title.textContent !== text) toolbar.title.textContent = text
  }
  const syncNow = (now: Date) => {
    grid?.style.setProperty('--latm-tl-now', `${dayToOffset(scale, dayAndTime(now))}px`)
  }
  const draw = (days: DayRange) => {
    const restore = captureFocus(scroller)
    tooltip.hide()
    closeEntityContextMenuIn(scroller)
    range = days
    scale = createTimelineScale(zoom, days.startDay)
    lanes = getLanes()
    grid = renderGrid(ctx, lanes, { range, scale, today, emptyMessage: emptyMessageOf(source) })
    syncNow(new Date())
    scroller.replaceChildren(grid)
    restore?.()
  }
  /** Draws the canvas further on if one of its ends is near; `true` if it did. */
  const follow = (): boolean => {
    const next = timelineWindow(zoom, visibleDays(scale, leftOffset(), viewportWidth()), range)
    if (range && next.startDay === range.startDay) return false
    draw(next)
    return true
  }
  /** Where the canvas is scrolled to for `state.centerDay`, as the browser rounds it. */
  let shownLeft: number | null = null
  const scrollToCenter = () => {
    scroller.scrollLeft = leftOffset()
    shownLeft = scroller.scrollLeft
  }
  /** Scrolls to where `state` says. */
  const show = () => {
    follow()
    scrollToCenter()
    scroller.scrollTop = state.scroll.lanes?.top ?? 0
    drawer.restoreScroll()
    syncTitle()
    drag.refresh()
  }
  /** Not in a direction it does not scroll in, as at full height: it reads 0 there, which must not replace the position. */
  const saveTop = () => {
    if (scroller.scrollHeight > scroller.clientHeight) state.scroll.lanes = { top: scroller.scrollTop, left: null }
  }
  /** After the group `key` was collapsed or expanded: its name stays where it is (U-76). */
  const redraw = (key: string) => {
    const findLane = () =>
      Array.from(scroller.querySelectorAll<HTMLElement>(`[${LANE_ATTR}]`)).find(
        (lane) => lane.getAttribute(LANE_ATTR) === key
      )
    // The name, which is below the top of a lane that is partly scrolled away.
    const name = findLane()?.querySelector<HTMLElement>('.latm-tl-names')
    const anchor = name ? captureElementAnchor(name) : null
    const { scrollTop } = scroller
    draw(range!)
    show()
    // The position in `state` is an old one if everything fitted until now. The anchor can't undo that:
    // it is then one of the page, which scrolls instead.
    scroller.scrollTop = scrollTop
    const lane = findLane()
    if (anchor && lane) restoreElementAnchor(lane, anchor)
    saveTop()
    opts.onGroupToggle?.()
  }
  scroller.addEventListener(
    'scroll',
    () => {
      if (!scroller.isConnected) return
      tooltip.hide()
      saveTop()
      if (scroller.scrollWidth <= scroller.clientWidth) return
      // Scrolled by `show` or only up or down: `null` must stay Today.
      if (scroller.scrollLeft === shownLeft) return
      state.centerDay = scale.originDay + (scroller.scrollLeft + viewportWidth() / 2) / scale.dayWidth
      if (follow()) {
        scrollToCenter()
        drag.refresh()
      } else shownLeft = scroller.scrollLeft
      syncTitle()
    },
    { passive: true }
  )

  const step = (direction: 1 | -1) => {
    state.centerDay = centerDay() + (direction * viewportWidth()) / scale.dayWidth
    show()
  }
  const setZoom = (next: TimelineZoom) => {
    if (next !== zoom) opts.onZoomChange(next)
  }
  /** Per action, what a click on its button does. The buttons of the lanes have their own handlers. */
  const actions = new Map<string | null, () => void>([
    ['prev', () => step(-1)],
    ['next', () => step(1)],
    [
      'today',
      () => {
        state.centerDay = null
        show()
      },
    ],
    ['unscheduled', drawer.toggle],
    ['mode-day', () => setZoom('day')],
    ['mode-week', () => setZoom('week')],
    ['mode-month', () => setZoom('month')],
  ])
  toolbar.el.addEventListener('click', (e) => {
    const btn = asHostElement(e.target)?.closest<HTMLElement>(`[${ACTION_ATTR}]`)
    if (!btn) return
    e.preventDefault()
    actions.get(btn.getAttribute(ACTION_ATTR))?.()
  })

  follow()
  syncTitle()
  // In one step, so the page never gets shorter in between and keeps its scroll position.
  container.replaceChildren(root)
  onceAttached(scroller, show)
  restoreFocus?.()
  // Its width decides what is in the middle.
  const observer = observeElementResize(scroller, show)
  // Their widths decide how items are stacked.
  const stopFonts = onLabelFontsLoaded(doc, () => {
    if (!scroller.isConnected || !range) return
    draw(range)
    show()
  })
  const stopClock = startClock(root, today, syncNow, () => renderTimelineView(container, ctx, opts))

  onScheduleClear(container, () => {
    drag.destroy()
    stopClock()
    stopFonts()
    observer?.disconnect()
    tooltip.hide()
    drawer.destroy()
    closeEntityContextMenuIn(root)
  })
}

/** `date` as a day number, with the time of day as its fraction. */
function dayAndTime(date: Date): number {
  return toDayNumber(date) + (date.getHours() * 60 + date.getMinutes()) / MINUTES_PER_DAY
}

function emptyMessageOf(source: TimelineSource): string {
  return source.entityType === 'project'
    ? source.emptyMessage
    : source.list.emptyMessage ?? 'No tasks match the current view and filters.'
}

/** The list has no group headers, so there is nothing to name, collapse or add to at the left. */
const isNameless = (source: TimelineSource) => source.entityType === 'task' && Boolean(source.list.hideGroupHeader)

/** `defaults` of a new project with what makes it part of `group`, as `getGroupTaskDefaults` for tasks. */
function groupProjectDefaults(
  group: ProjectGroup,
  defaults: ProjectCreationDefaults,
  settings: UiContext['store']['settings']
): ProjectCreationDefaults {
  if (group.kind === 'status' && group.statusDef) return { ...defaults, status: group.statusDef.name }
  if (group.kind === 'priority') return { ...defaults, priority: group.priority ?? null }
  if (group.kind === 'statusGroup' && group.statusGroupDef) {
    const { id } = group.statusGroupDef
    const isInGroup = defaults.status && resolveStatusDefinition('project', defaults.status, settings).group === id
    return isInGroup ? defaults : { ...defaults, status: getPrimaryStatusForGroup('project', id, settings) }
  }
  return defaults
}

/**
 * Where things are on the timeline in `scroller`, for dragging. `current` returns what is drawn, which
 * changes as the canvas moves along. Everything moves by days here, also at Day zoom.
 */
function createTimelineSurface(
  { store }: UiContext,
  scroller: HTMLElement,
  source: TimelineSource,
  current: () => { scale: TimelineScale; lanes: readonly Lane[] },
  showDay: (day: number) => void
): ScheduleSurface {
  const { ownerDocument: doc } = scroller
  const laneEls = () => Array.from(scroller.querySelectorAll<HTMLElement>(`[${LANE_ATTR}]`))
  const findLane = (key: string | null) => current().lanes.find((lane) => lane.key === key)
  const viewport = () => {
    const { left, right, bottom } = boxOf(scroller)
    const corner = scroller.querySelector('.latm-tl-corner')
    const head = scroller.querySelector('.latm-tl-head')
    return {
      left: Math.max(left, corner ? boxOf(corner).right : left),
      top: head ? boxOf(head).bottom : boxOf(scroller).top,
      right,
      bottom,
    }
  }
  return {
    entityType: source.entityType,
    scroller,
    viewport,
    showDay,
    pointAt: (x, y) => {
      const dates = scroller.querySelector('.latm-tl-dates')
      if (!dates || !isIn(viewport(), x, y)) return null
      const { day } = offsetToDay(current().scale, x - boxOf(dates).left)
      const lane = laneEls().find((node) => y >= boxOf(node).top && y < boxOf(node).bottom)
      return { at: { grid: 'days', day }, lane: lane?.getAttribute(LANE_ATTR) ?? null }
    },
    isSlot: (target) => target.closest('.latm-tl-items') !== null,
    showRange: ({ span, lane, item }) => {
      const { lanes, scale } = current()
      const own = item && lanes.find(({ items }) => items.some(({ id }) => id === item.id))
      // A project stays on its row, wherever the pointer is; so does a task below the last lane.
      const target = item && (source.entityType === 'project' || lane === null) ? own?.key ?? lane : lane
      const laneEl = laneEls().find((node) => node.getAttribute(LANE_ATTR) === target)
      if (!laneEl) return
      const node = el(doc, 'div', 'latm-cal-range-box latm-tl-range')
      node.setAttribute(RANGE_ATTR, 'range')
      const { left, width } = timelineBar(scale, span)
      setBar(node, left, width)
      laneEl.querySelector('.latm-tl-items')!.appendChild(node)
      if (item && target !== own?.key) laneEl.setAttribute(RANGE_ATTR, 'lane')
    },
    lanePatch: (task, key) => {
      const group = findLane(key)?.group
      if (source.entityType !== 'task' || !group || !('tasks' in group)) return {}
      const patch = taskGroupPatch(task, group, source.list.groupBy, store.settings)
      if (patch.project === undefined || !task.parentTask) return patch
      // A subtask always has its parent's project, so in another one it is no subtask any more.
      const parent = store.getTask(task.parentTask)
      return parent && sameRef(parent.project, patch.project) ? patch : { ...patch, parentTask: null }
    },
    creationDefaults: (key) => {
      const group = findLane(key)?.group
      if (source.entityType === 'task') {
        return group && 'tasks' in group
          ? getGroupTaskDefaults(group, source.list, store.settings)
          : getListTaskDefaults(source.list, store.settings)
      }
      const defaults = source.creationDefaults()
      return group && 'projects' in group ? groupProjectDefaults(group, defaults, store.settings) : defaults
    },
  }
}

/** Returns what computes the lanes; again after `onToggle` collapsed or expanded one. */
function createLaneSource(
  ctx: UiContext,
  { source, collapsedGroups }: TimelineViewOptions,
  items: readonly PlacedItem[],
  onToggle: (key: string) => void
): () => Lane[] {
  const { doc, store } = ctx
  const { settings } = store
  const byId = new Map(items.map((item) => [item.id, item]))
  const placed = (entities: ReadonlyArray<{ lowerName: string }>) => entities.map((e) => byId.get(e.lowerName)!)
  let progressMap: Map<string, ProgressStats> | null = null
  const progressOf = (project: ProjectRecord) =>
    getProgressFromMap((progressMap ??= buildProjectProgressMap(store.getAllTasks(), settings)), project.lowerName)
  /** Keeps the focus on a control when the lanes are drawn again. */
  const named = <T extends HTMLElement>(node: T, action: string): T => {
    node.setAttribute(ACTION_ATTR, action)
    return node
  }
  const line = (...nodes: Node[]) => {
    const node = el(doc, 'div', 'latm-tl-side-line')
    node.append(...nodes)
    return node
  }
  const toggle = (key: string) => {
    const isCollapsed = collapsedGroups.has(key)
    const btn = named(createGroupToggle(doc, isCollapsed, () => onToggle(key)), `toggle ${key}`)
    btn.setAttribute('aria-expanded', String(!isCollapsed))
    return btn
  }
  const collapsed = (key: string) => (collapsedGroups.has(key) ? { expand: () => onToggle(key) } : null)
  const heading = (project: ProjectRecord): HTMLElement[] => {
    const { status, ticket, title } = createProjectHeading(ctx, project)
    // The hover card tells the status and the whole title.
    status.setAttribute('aria-label', status.title)
    status.removeAttribute('title')
    return [named(status, `status ${project.lowerName}`), ticket, named(title, `open ${project.lowerName}`)]
  }
  const labelWithCount = (label: string, count: number) => [
    el(doc, 'span', 'latm-group-label latm-truncate', label),
    el(doc, 'span', 'latm-group-count', String(count)),
  ]

  if (source.entityType === 'task') {
    const { list } = source
    const groups = groupTasks({
      groupBy: list.groupBy,
      tasks: matchingTasks(list),
      projects: list.projects,
      settings,
      search: list.search,
      hideUnassignedIfEmpty: list.hideUnassignedIfEmpty,
    }).filter((group) => group.kind !== 'all' || group.tasks.length > 0)
    if (isNameless(source)) {
      return () =>
        groups.map((group) => ({
          key: group.key,
          label: '',
          kind: 'swimlane',
          group,
          items: placed(group.tasks),
          createSide: () => [],
        }))
    }
    return () =>
      groups.map((group) => ({
        key: group.key,
        label: plainTitle(group.label),
        kind: 'swimlane',
        group,
        project: group.project,
        items: placed(group.tasks),
        collapsed: collapsed(group.key),
        createSide: () => {
          const add = createGroupAddButton(ctx, plainTitle(group.label), () => getGroupTaskDefaults(group, list, settings))
          named(add, `add ${group.key}`)
          const { project } = group
          if (!project) {
            const icon = createGroupIcon(doc, 'task', group, settings)
            return [line(toggle(group.key), icon, ...labelWithCount(group.label, group.tasks.length), add)]
          }
          const count = el(doc, 'span', 'latm-group-count', String(group.tasks.length))
          return [
            line(toggle(group.key), ...heading(project), count, add),
            ...(collapsedGroups.has(group.key) ? [] : [line(createProgressBar(doc, progressOf(project)).el)]),
          ]
        },
      }))
  }

  const groups = source.projects.length > 0 ? groupProjects(source.projects, source.groupBy, settings) : []
  return () =>
    groups.flatMap((group): Lane[] => {
      // The key the pane's other layouts use.
      const key = `project-group:${group.key}`
      const header: Lane = {
        key,
        label: group.label,
        kind: 'header',
        group,
        items: collapsedGroups.has(key) ? placed(group.projects) : [],
        collapsed: collapsed(key),
        createSide: () => [
          line(
            toggle(key),
            createGroupIcon(doc, 'project', group, settings),
            ...labelWithCount(group.label, group.projects.length)
          ),
        ],
      }
      const rows = group.projects.map(
        (project): Lane => ({
          key: project.lowerName,
          label: `${project.ticketId} ${plainTitle(project.title)}`,
          kind: 'project',
          group,
          project,
          items: placed([project]),
          progress: progressOf(project),
          createSide: () => [line(...heading(project))],
        })
      )
      if (group.kind === 'all') return rows
      return collapsedGroups.has(key) ? [header] : [header, ...rows]
    })
}

/** The dates, and below them the lanes in front of the weekends and the lines between dates. The
 * line at the current time is at `--latm-tl-now`, set on the returned element. */
function renderGrid(
  ctx: UiContext,
  lanes: readonly Lane[],
  opts: { range: DayRange; scale: TimelineScale; today: number; emptyMessage: string }
): HTMLElement {
  const { doc, store } = ctx
  const { range, scale, today } = opts
  const { major, minor, weekends } = buildTimelineHeader(range.startDay, range.endDay, scale.zoom, store.startOfWeek)
  const place = <T extends HTMLElement>(node: T, days: DayRange): T => {
    setBar(node, dayToOffset(scale, days.startDay), (days.endDay - days.startDay + 1) * scale.dayWidth)
    return node
  }

  const grid = el(doc, 'div', 'latm-tl-grid')
  grid.style.setProperty('--latm-tl-canvas', `${(range.endDay - range.startDay + 1) * scale.dayWidth}px`)

  const head = el(doc, 'div', 'latm-tl-head')
  const dates = el(doc, 'div', 'latm-tl-dates latm-tabular-nums')
  const createTier = (ticks: readonly TimelineTick[], tier: 'major' | 'minor') => {
    const row = el(doc, 'div', `latm-tl-tier latm-tl-tier-${tier}`)
    for (const tick of ticks) {
      const cell = place(el(doc, 'div', 'latm-tl-tick'), tick)
      cell.appendChild(el(doc, 'span', 'latm-tl-tick-label', tick.label))
      if (tier === 'minor' && today >= tick.startDay && today <= tick.endDay) cell.setAttribute('aria-current', 'date')
      row.appendChild(cell)
    }
    return row
  }
  dates.append(createTier(major, 'major'), createTier(minor, 'minor'))
  head.append(el(doc, 'div', 'latm-tl-side latm-tl-corner'), dates)

  const body = el(doc, 'div', 'latm-tl-body')
  const backdrop = el(doc, 'div', 'latm-tl-backdrop')
  backdrop.setAttribute('aria-hidden', 'true')
  for (const days of weekends) {
    const weekend = place(el(doc, 'div', 'latm-tl-weekend'), days)
    weekend.setAttribute('data-latm-tl-weekend', '')
    backdrop.appendChild(weekend)
  }
  for (const tick of minor) backdrop.appendChild(place(el(doc, 'div', 'latm-tl-line'), tick))
  body.appendChild(backdrop)
  for (const lane of lanes) body.appendChild(renderLane(ctx, lane, range, scale))
  if (lanes.length === 0) {
    body.appendChild(el(doc, 'div', 'latm-empty-state latm-tl-empty', opts.emptyMessage))
  } else {
    // The names' column goes on to the bottom.
    const rest = el(doc, 'div', 'latm-tl-rest')
    rest.appendChild(el(doc, 'div', 'latm-tl-side'))
    body.appendChild(rest)
  }

  if (today >= range.startDay && today <= range.endDay) {
    // Not over the empty message.
    if (lanes.length > 0) {
      const nowLine = el(doc, 'div', 'latm-tl-now')
      nowLine.setAttribute('data-latm-cal-now', '')
      body.appendChild(nowLine)
    }
    dates.appendChild(el(doc, 'div', 'latm-tl-now-dot'))
  }
  grid.append(head, body)
  return grid
}

function renderLane(ctx: UiContext, lane: Lane, range: DayRange, scale: TimelineScale): HTMLElement {
  const { doc } = ctx
  const row = el(doc, 'div', `latm-tl-lane latm-tl-lane-${lane.kind}`)
  row.setAttribute(LANE_ATTR, lane.key)
  if (lane.label) {
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', lane.label)
  }
  const side = el(doc, 'div', 'latm-tl-side')
  const names = el(doc, 'div', 'latm-tl-names')
  names.append(...lane.createSide())
  if (lane.project) addHoverCard(names, lane.project)
  side.appendChild(names)

  const track = el(doc, 'div', 'latm-tl-items')
  const byId = new Map(lane.items.map((item) => [item.id, item]))
  // Also of what is not on the canvas, so that a lane keeps its height when that moves.
  const laneItems = (lane.collapsed ? [] : lane.items).map((item) => {
    const side = openSideOf(item)
    return { ...item, open: side && { side, contentWidth: openContentWidth(doc, item, side, scale.zoom) } }
  })
  const { items, trackCount } = layoutTimelineLane(laneItems, scale, {
    minWidth: MIN_ITEM_WIDTH[scale.zoom],
    gap: ITEM_GAP,
    openLength: OPEN_FADE,
  })
  track.style.setProperty('--latm-tl-tracks', String(Math.max(1, trackCount)))
  const canvasEnd = dayToOffset(scale, range.endDay + 1)
  // Outside the canvas, a bar could still get the focus, and scroll there.
  const isOnCanvas = (left: number, width: number) => left + width > 0 && left < canvasEnd
  for (const { id, left, width, track: index } of items) {
    if (!isOnCanvas(left, width)) continue
    const node = createBar(ctx, byId.get(id)!, scale, lane.progress)
    node.style.setProperty('--latm-tl-track', String(index))
    track.appendChild(node)
  }
  const bar = lane.collapsed ? compositeBar(lane.items, scale) : null
  if (bar && isOnCanvas(bar.left, bar.width)) {
    track.appendChild(createCompositeBar(ctx, lane, bar, lane.collapsed!.expand))
  }
  row.append(side, track)
  return row
}

/** The one bar for all items of a collapsed group, with their number and dates. */
function createCompositeBar(
  { doc }: UiContext,
  lane: Lane,
  bar: NonNullable<ReturnType<typeof compositeBar>>,
  expand: () => void
): HTMLElement {
  const count = lane.items.filter((item) => item.span.kind !== 'unscheduled').length
  const noun = lane.kind === 'header' ? 'project' : 'task'
  const label = `${count} ${noun}${count === 1 ? '' : 's'}`
  const dates = dayRangeTitle(bar.startDay, bar.endDay)

  const node = el(doc, 'button', 'latm-tl-composite forbid-edit')
  node.type = 'button'
  // The action of the group's toggle, which has the focus once this is gone.
  node.setAttribute(ACTION_ATTR, `toggle ${lane.key}`)
  node.setAttribute('aria-label', `Expand ${lane.label}: ${label}, ${dates}`)
  const line = el(doc, 'span', 'latm-cal-item-line')
  line.append(el(doc, 'span', '', label), el(doc, 'span', 'latm-cal-time latm-tabular-nums', dates))
  node.appendChild(line)

  const width = Math.max(MIN_BAR_WIDTH, bar.width)
  const isShort = width < COMPOSITE_TEXT_WIDTH
  node.toggleAttribute('data-latm-tl-short', isShort)
  setBar(node, bar.left, width)
  node.addEventListener('click', expand)
  return node
}

/** The side on which an item has no date. */
function openSideOf({ pair, span }: PlacedItem): 'start' | 'end' | null {
  if (span.kind === 'unscheduled') return null
  return !pair.first ? 'start' : !pair.second ? 'end' : null
}

/** Its time at Day zoom; where it ends shows by its length. */
function timeOf({ pair, span }: PlacedItem, zoom: TimelineZoom): string {
  if (zoom !== 'day') return ''
  // 24 hours or more, with times.
  if (span.kind === 'allDay' && span.startMinutes !== null) return formatMinutes(span.startMinutes)
  return timedItemLabel(pair, span).split('–')[0]
}

/**
 * How wide the bar of an item with only one date is with its text and icons. Measured rather than read
 * from the element, which is `max-content` wide, as the lane is laid out before it is on the page.
 */
function openContentWidth(doc: Document, item: PlacedItem, side: 'start' | 'end', zoom: TimelineZoom): number {
  const measure = getLabelTextMeasurer(doc, ITEM_FONT_SIZE, 400)
  const time = timeOf(item, zoom)
  const parts = [STATUS_ICON_SIZE, Math.min(OPEN_MAX_TITLE, measure(plainTitle(item.entity.title)))]
  if (time) parts.push(getLabelTextMeasurer(doc, ITEM_TIME_FONT_SIZE, 400)(time))
  if (side === 'start') parts.push(FLAG_ICON_SIZE)
  const padding = OPEN_INSET + (side === 'end' ? OPEN_END_GAP + OPEN_FADE : OPEN_START_GAP)
  return Math.ceil(padding + parts.reduce((sum, width) => sum + width, 0) + (parts.length - 1) * ITEM_LINE_GAP)
}

/** Where a bar is and how wide its dates make it; `styles.ts` draws it there. */
function setBar(node: HTMLElement, left: number, width: number): void {
  node.style.setProperty('--latm-tl-left', `${left}px`)
  node.style.setProperty('--latm-tl-bar', `${width}px`)
}

/** A bar; that of an item with only one date fades out on its other side. */
function createBar(ctx: UiContext, item: PlacedItem, scale: TimelineScale, progress?: ProgressStats): HTMLElement {
  const { span } = item
  const openSide = openSideOf(item)
  const milestone = openSide && (openSide === 'start' ? 'deadline' : 'start')
  const node = createItem(ctx, item, 'bar', {
    time: timeOf(item, scale.zoom),
    milestone,
    edges: { start: true, end: true },
  })
  if (span.kind === 'unscheduled') return node
  const { left, width: exactWidth } = timelineBar(scale, span)
  const width = Math.max(MIN_BAR_WIDTH, exactWidth)
  setBar(node, left, width)
  if (milestone) return node
  if (width < MIN_ITEM_WIDTH[scale.zoom]) {
    node.setAttribute('data-latm-tl-short', width < TINY_BAR_WIDTH ? 'tiny' : '')
  }
  if (progress && progress.total > 0) {
    const done = el(ctx.doc, 'span', 'latm-tl-done')
    done.setAttribute('data-latm-tl-done', String(progress.percent))
    done.style.setProperty('--latm-tl-percent', String(progress.percent))
    node.appendChild(done)
  }
  return node
}
