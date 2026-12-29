/**
 * The Timeline layout (T-21312) of the Tasks Hub's Tasks and Projects panes and of the Tasks / Subtasks
 * section of the detail pages, which replaces their list with the same filtered entities.
 *
 * - Toolbar and Unscheduled drawer: those of the Calendar (`scheduleFrame.ts`), as are the items
 *   (`scheduleItem.ts`). `<` / `>` scroll by what is shown.
 * - Tasks: one swimlane per group of the list's `Group by`, collapsed together with the list's group.
 *   Tasks that overlap are stacked in it.
 * - Projects: one row per project, under collapsible headers when grouped.
 *
 * Everything is in one scroll element: the names stay at its left edge and the dates at its top
 * (`position: sticky`), so they can't get out of step with the bars. Its canvas ends somewhere, but is
 * drawn again around the days shown when one of its ends comes near (`model/timelineRange.ts`).
 *
 * `renderTimelineView` rebuilds everything and is called again for every change of the store, the
 * filters or the zoom. What survives that is the host's `TimelineViewState`, kept for the session and
 * never stored. Call `clearScheduleView(container)` before discarding a timeline; rendering into the
 * same container does so by itself.
 */
import { dayRangeTitle, timedItemLabel } from '../model/calendarRange'
import { buildProjectProgressMap, getProgressFromMap, type ProgressStats } from '../model/hierarchy'
import { groupProjects, groupTasks } from '../model/query'
import { MINUTES_PER_DAY, toDayNumber } from '../model/scheduleSpan'
import {
  buildTimelineHeader,
  createTimelineScale,
  dayToOffset,
  layoutTimelineLane,
  timelineBar,
  visibleDays,
  type DayRange,
  type TimelineScale,
  type TimelineTick,
} from '../model/timelineLayout'
import { timelineWindow } from '../model/timelineRange'
import type { ProjectGroupBy, ProjectRecord, TimelineZoom } from '../model/types'
import type { UiContext } from './context'
import { asHostElement } from './dom'
import { closeEntityContextMenuIn } from './entityContextMenu'
import { observeElementResize } from './fitDom'
import { getGroupTaskDefaults, matchingTasks, type GroupedListOptions } from './groupedList'
import {
  createGroupAddButton,
  createGroupIcon,
  createGroupToggle,
  createProgressBar,
  createProjectHeading,
} from './groupHeader'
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
  type PlacedItem,
} from './scheduleItem'

/** Height of a sub-row and the space above and below them, px. */
const TRACK_HEIGHT = 23
const LANE_PADDING = 4
/** Room each item gets, px: one that takes less time has its text go on after its bar. */
const MIN_ITEM_WIDTH: Readonly<Record<TimelineZoom, number>> = { day: 150, week: 110, month: 110 }
/** Between two items of a sub-row, px. */
const ITEM_GAP = 4
/** The shortest bar that can still be seen, px. */
const MIN_BAR_WIDTH = 4
/** Below this, an item's text comes after its bar instead of starting on it, px. */
const TINY_BAR_WIDTH = 24
/** Used until the view is laid out, px. */
const FALLBACK_VIEWPORT_WIDTH = 800

/** Session-only state of one timeline, owned by its host and edited in place. */
export interface TimelineViewState extends ScheduleViewState {
  /** The day in the middle, with a fraction for the time; `null` is now. */
  centerDay: number | null
}

export function createTimelineViewState(): TimelineViewState {
  return { centerDay: null, unscheduledOpen: false, scroll: {} }
}

export type TimelineSource =
  /** The options the list would be rendered with. */
  | { entityType: 'task'; list: GroupedListOptions }
  /** The filtered projects in list order; `emptyMessage` is shown when there are none. */
  | { entityType: 'project'; projects: ProjectRecord[]; groupBy: ProjectGroupBy; emptyMessage: string }

export interface TimelineViewOptions {
  source: TimelineSource
  zoom: TimelineZoom
  state: TimelineViewState
  /** Keys of the collapsed groups, as the list keeps them; edited in place. */
  collapsedGroups: Set<string>
  /** Another zoom level was picked: store it and render again. */
  onZoomChange: (zoom: TimelineZoom) => void
}

/** On each swimlane, project row and group header: its group key or project. */
const LANE_ATTR = 'data-latm-tl-lane'

/** One line of the grid: what is at its left, and its items. */
interface Lane {
  key: string
  label: string
  kind: 'swimlane' | 'project' | 'header'
  createSide: () => Node[]
  items: readonly PlacedItem[]
  /** The project its name stands for, which shows that project's hover card. */
  project?: ProjectRecord | null
  /** Of a project row, drawn on its bar. */
  progress?: ProgressStats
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
    redraw()
  })
  const tooltip = createItemTooltip(doc)

  const root = el(doc, 'div', 'latm-cal latm-tl')
  root.setAttribute('data-latm-tl-zoom', zoom)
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
  const viewportWidth = () => {
    const names = scroller.querySelector<HTMLElement>('.latm-tl-corner')?.offsetWidth ?? 0
    const width = scroller.clientWidth - names
    return width > 0 ? width : FALLBACK_VIEWPORT_WIDTH
  }
  const centerDay = () => state.centerDay ?? dayAndTime(new Date())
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
    grid = renderGrid(ctx, getLanes(), { range, scale, today, emptyMessage: emptyMessageOf(source) })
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
  /** Scrolls to where `state` says. */
  const show = () => {
    follow()
    scroller.scrollLeft = leftOffset()
    scroller.scrollTop = state.scroll.lanes?.top ?? 0
    drawer.restoreScroll()
    syncTitle()
  }
  /** After a group was collapsed or expanded. */
  const redraw = () => {
    draw(range!)
    show()
  }
  scroller.addEventListener(
    'scroll',
    () => {
      if (!scroller.isConnected) return
      tooltip.hide()
      // A direction it does not scroll in, as at full height, reads 0: that must not replace the position.
      if (scroller.scrollHeight > scroller.clientHeight) state.scroll.lanes = { top: scroller.scrollTop, left: null }
      if (scroller.scrollWidth <= scroller.clientWidth) return
      state.centerDay = scale.originDay + (scroller.scrollLeft + viewportWidth() / 2) / scale.dayWidth
      if (follow()) scroller.scrollLeft = leftOffset()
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
  const stopClock = startClock(root, today, syncNow, () => renderTimelineView(container, ctx, opts))

  onScheduleClear(container, () => {
    stopClock()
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
    })
    return () =>
      groups.map((group) => ({
        key: group.key,
        label: group.label,
        kind: 'swimlane',
        project: group.project,
        items: collapsedGroups.has(group.key) ? [] : placed(group.tasks),
        createSide: () => {
          const add = createGroupAddButton(ctx, group.label, () => getGroupTaskDefaults(group, list, settings))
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
        items: [],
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
          label: `${project.ticketId} ${project.title}`,
          kind: 'project',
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
    node.style.left = `${dayToOffset(scale, days.startDay)}px`
    node.style.width = `${(days.endDay - days.startDay + 1) * scale.dayWidth}px`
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
    const nowLine = el(doc, 'div', 'latm-tl-now')
    nowLine.setAttribute('data-latm-cal-now', '')
    body.appendChild(nowLine)
    dates.appendChild(el(doc, 'div', 'latm-tl-now-dot'))
  }
  grid.append(head, body)
  return grid
}

function renderLane(ctx: UiContext, lane: Lane, range: DayRange, scale: TimelineScale): HTMLElement {
  const { doc } = ctx
  const row = el(doc, 'div', `latm-tl-lane latm-tl-lane-${lane.kind}`)
  row.setAttribute(LANE_ATTR, lane.key)
  row.setAttribute('role', 'group')
  row.setAttribute('aria-label', lane.label)
  const side = el(doc, 'div', 'latm-tl-side')
  const names = el(doc, 'div', 'latm-tl-names')
  names.append(...lane.createSide())
  if (lane.project) addHoverCard(names, lane.project)
  side.appendChild(names)

  const track = el(doc, 'div', 'latm-tl-items')
  const byId = new Map(lane.items.map((item) => [item.id, item]))
  // Also of what is not on the canvas, so that a lane keeps its height when that moves.
  const { items, trackCount } = layoutTimelineLane(lane.items, scale, {
    minWidth: MIN_ITEM_WIDTH[scale.zoom],
    gap: ITEM_GAP,
  })
  track.style.height = `${Math.max(1, trackCount) * TRACK_HEIGHT + 2 * LANE_PADDING}px`
  const canvasEnd = dayToOffset(scale, range.endDay + 1)
  for (const { id, left, width, track: index } of items) {
    if (left + width <= 0 || left >= canvasEnd) continue
    const node = createBar(ctx, byId.get(id)!, scale, lane.progress)
    node.style.left = `${left}px`
    node.style.width = `${width}px`
    node.style.top = `${LANE_PADDING + index * TRACK_HEIGHT}px`
    track.appendChild(node)
  }
  row.append(side, track)
  return row
}

/** A bar, or the pill of an item with only one date, which marks where it is set. */
function createBar(ctx: UiContext, item: PlacedItem, scale: TimelineScale, progress?: ProgressStats): HTMLElement {
  const { pair, span } = item
  const milestone = !pair.first ? 'deadline' : !pair.second ? 'start' : null
  // Where it ends shows by its length.
  const time = scale.zoom === 'day' ? timedItemLabel(pair, span).split('–')[0] : ''
  const node = createItem(ctx, item, 'bar', { time, milestone })
  if (milestone || span.kind === 'unscheduled') return node
  const width = Math.max(MIN_BAR_WIDTH, timelineBar(scale, span).width)
  node.style.setProperty('--latm-tl-bar', `${width}px`)
  if (width < MIN_ITEM_WIDTH[scale.zoom]) {
    node.setAttribute('data-latm-tl-short', width < TINY_BAR_WIDTH ? 'tiny' : '')
  }
  if (progress && progress.total > 0) {
    const done = el(ctx.doc, 'span', 'latm-tl-done')
    done.setAttribute('data-latm-tl-done', String(progress.percent))
    done.style.width = `${(width * progress.percent) / 100}px`
    node.appendChild(done)
  }
  return node
}
