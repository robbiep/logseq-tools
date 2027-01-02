/**
 * The Calendar layout (T-21311) of the Tasks Hub's Tasks and Projects panes and of the Tasks /
 * Subtasks section of the detail pages, which replaces their list with the same filtered entities.
 *
 * - Toolbar: `Today` / `<` / `>`, the range shown, `Day | Week | Month` and the `Unscheduled (N)`
 *   drawer (items without a readable date), which slides in and out.
 * - Day / Week: day headers (Week only: the toolbar names a single day) and the All-day strip, pinned
 *   over 24 hours. What has times and is shorter than 24 hours is a block on the hours, in two parts
 *   when it goes over midnight. The strip holds everything else; past `ALL_DAY_TRACKS` lines it
 *   collapses, with a chevron bar under it.
 * - Month: one row per week with up to `MONTH_TRACKS` lines; `+N more` opens the day's full list.
 *
 * What goes where is computed by `model/scheduleSpan.ts`, `model/calendarLayout.ts` and
 * `model/calendarRange.ts`; this module draws it.
 *
 * `renderCalendarView` rebuilds everything and is called again for every change of the store, the
 * filters or the range. What survives that is the host's `CalendarViewState`, kept for the session and
 * never stored. The open day list is tied to that state as well: the next render fills it again, and
 * it closes when no calendar shows the state any more.
 *
 * Dragging items and selecting slots is `scheduleDrag.ts`, over the places of `createCalendarSurface`.
 *
 * Items are `scheduleItem.ts`; toolbar, drawer, clock and clean-up are `scheduleFrame.ts`, both shared
 * with the Timeline. Call `clearScheduleView(container)` before discarding a calendar; rendering into
 * the same container does so by itself.
 */
import { formatLogseqDate } from '../model/dates'
import {
  getMonthWeekStarts,
  layoutDayColumn,
  layoutWeekRow,
  minutesToOffset,
  offsetToMinutes,
  type DayBlock,
  type WeekSegment,
} from '../model/calendarLayout'
import {
  calendarDayTitle,
  calendarTitle,
  formatMinutes,
  initialScrollMinutes,
  stepCalendarAnchor,
  timedItemLabel,
  visibleDays,
  type CalendarMode,
} from '../model/calendarRange'
import { fromDayNumber, MINUTES_PER_DAY, spanDays, toDayNumber } from '../model/scheduleSpan'
import type { EntityRecord, EntityType, ProjectCreationDefaults, TaskCreationDefaults } from '../model/types'
import type { UiContext } from './context'
import { asHostElement, isPointerClick } from './dom'
import { closeEntityContextMenuIn } from './entityContextMenu'
import { createUiIcon } from './icons'
import { createBasePopover } from './pickers'
import { POPOVER_KEYS } from './popoverManager'
import { toAnchorRect } from './popoverPosition'
import {
  ACTION_ATTR,
  actionButton,
  captureFocus,
  clearScheduleView,
  createScheduleScroller,
  createScheduleToolbar,
  createUnscheduledDrawer,
  keepScroll,
  onceAttached,
  onScheduleClear,
  startClock,
  type ScheduleViewState,
} from './scheduleFrame'
import {
  bindScheduleDrag,
  boxOf,
  isIn,
  RANGE_ATTR,
  type ScheduleDrag,
  type ScheduleRange,
  type ScheduleSurface,
} from './scheduleDrag'
import { bindItemEvents, createItem, createItemTooltip, el, placeItems, type PlacedItem } from './scheduleItem'

/** Height of one hour, px (mirrored in `styles.ts`). */
const HOUR_HEIGHT = 48
/** Shorter blocks are drawn this long, so their line of text fits. */
const MIN_BLOCK_MINUTES = 25
/** From this length a block has its title and its time on separate lines. */
const TALL_BLOCK_MINUTES = 45
/** From this length a block also names its priority and project. */
const DETAILED_BLOCK_MINUTES = 75
const ALL_DAY_TRACKS = 3
const MONTH_TRACKS = 4

/** Session-only state of one calendar, owned by its host and edited in place. */
export interface CalendarViewState extends ScheduleViewState {
  /** The day navigated to; `null` is today, also after midnight. */
  anchorDay: number | null
  allDayExpanded: boolean
}

export function createCalendarViewState(): CalendarViewState {
  return {
    anchorDay: null,
    unscheduledOpen: false,
    allDayExpanded: false,
    scroll: {},
  }
}

export interface CalendarViewOptions {
  entityType: EntityType
  /** The filtered entities in list order, which decides between items of the same time. */
  entities: readonly EntityRecord[]
  mode: CalendarMode
  state: CalendarViewState
  /** Another sub-view was picked: store it and render again. */
  onModeChange: (mode: CalendarMode) => void
  /** What something created on an empty slot is pre-filled with besides its dates. */
  creationDefaults: () => TaskCreationDefaults | ProjectCreationDefaults
}

/** On a `+N more` button of Month view: its day. */
const DAY_ATTR = 'data-latm-cal-day'
/** On the `+N more` button whose day list is open (its second click closes it). */
const DAY_OPEN_ATTR = 'data-latm-cal-day-open'
/** The container each state is shown in now. */
const shownIn = new WeakMap<CalendarViewState, HTMLElement>()

let dayPopover: {
  state: CalendarViewState
  day: number
  close: () => void
  /** Fills it from `items` and moves it to `anchor`, if given. */
  update: (items: readonly PlacedItem[], anchor: HTMLElement | null, drag: ScheduleDrag) => void
} | null = null

/** A bar or line of a week row, in its grid cells; `firstRow` is the grid row of track 0. */
function createSegment(ctx: UiContext, item: PlacedItem, seg: WeekSegment, firstRow: number): HTMLElement {
  const { span } = item
  const isOverDays = span.kind !== 'unscheduled' && spanDays(span).endDay > spanDays(span).startDay
  let time = timedItemLabel(item.pair, span)
  // Only a line's start fits: the end is in Day and Week view, and in the title's accessible name.
  if (span.kind === 'timed') time = seg.continuesBefore ? '' : time.split('–')[0]
  else if (span.kind === 'allDay' && span.startMinutes !== null && !seg.continuesBefore) {
    time = formatMinutes(span.startMinutes)
  }
  const node = createItem(ctx, item, span.kind === 'timed' && !isOverDays ? 'entry' : 'bar', {
    time,
    edges: { start: !seg.continuesBefore, end: !seg.continuesAfter },
  })
  node.style.gridColumn = `${seg.startCol + 1} / ${seg.endCol + 2}`
  node.style.gridRow = String(seg.track + firstRow)
  node.toggleAttribute('data-latm-cal-continues-before', seg.continuesBefore)
  node.toggleAttribute('data-latm-cal-continues-after', seg.continuesAfter)
  return node
}

/** The items shown on `day`, as Month view orders them. */
function itemsOfDay(items: readonly PlacedItem[], day: number): PlacedItem[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  return layoutWeekRow(items, day, { dayCount: 1 }).segments.map((seg) => byId.get(seg.id)!)
}

function openDayPopover(
  ctx: UiContext,
  state: CalendarViewState,
  day: number,
  items: readonly PlacedItem[],
  anchor: HTMLElement,
  fromPointer: boolean,
  drag: ScheduleDrag
): void {
  const { doc } = ctx
  const title = calendarDayTitle(day)
  let trigger = anchor
  let current = items
  /** Of the calendar as last rendered. */
  let currentDrag = drag
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    toAnchorRect(anchor),
    title,
    'latm-cal-day-popover',
    {
      key: POPOVER_KEYS.calendarDay,
      mount: 'calendar-day-popover',
      header: title,
      keepOpenOnSelector: `[${DAY_OPEN_ATTR}]`,
      findTrigger: () => trigger,
    }
  )
  const tooltip = createItemTooltip(doc)
  const list = el(doc, 'div', 'latm-cal-day-list')
  pop.appendChild(list)
  bindItemEvents(list, ctx, tooltip, { beforeOpen: close })
  // Out of the way of the days it is dragged to.
  list.addEventListener('pointerdown', (e) => currentDrag.pressIn(e, { day, onStart: close }))

  const fill = () => {
    tooltip.hide()
    closeEntityContextMenuIn(list)
    list.replaceChildren(
      ...itemsOfDay(current, day).map((item) => createItem(ctx, item, 'row', { time: timedItemLabel(item.pair, item.span) }))
    )
  }
  const markTrigger = (open: boolean) => {
    // A day whose `+N more` is gone only positions the list: a click there is one outside it.
    if (!trigger.hasAttribute(DAY_ATTR)) return
    trigger.toggleAttribute(DAY_OPEN_ATTR, open)
    if (trigger.hasAttribute('aria-expanded')) trigger.setAttribute('aria-expanded', String(open))
  }
  fill()
  markTrigger(true)
  reposition()
  dayPopover = {
    state,
    day,
    close,
    update: (nextItems, nextAnchor, nextDrag) => {
      currentDrag = nextDrag
      current = nextItems
      fill()
      if (!nextAnchor) return
      trigger = nextAnchor
      markTrigger(true)
      reposition(toAnchorRect(trigger))
    },
  }
  onClose(() => {
    tooltip.hide()
    markTrigger(false)
    dayPopover = null
  })
  attachGlobalListeners(() => {
    if (!fromPointer) trigger.focus({ preventScroll: true })
  })
  if (!fromPointer) list.querySelector('button')?.focus({ preventScroll: true })
}

/** After a render of `state` into `root`: the open day list follows, or closes with its day. */
function syncDayPopover(
  state: CalendarViewState,
  items: readonly PlacedItem[],
  root: HTMLElement,
  drag: ScheduleDrag
): void {
  if (dayPopover?.state !== state) return
  const { day, close, update } = dayPopover
  const cell = root.querySelector<HTMLElement>(`[data-latm-cal-cell="${day}"]`)
  if (!cell || itemsOfDay(items, day).length === 0) {
    close()
    return
  }
  update(items, root.querySelector<HTMLElement>(`[${DAY_ATTR}="${day}"]`) ?? cell, drag)
}

/** Draws the calendar into `container`, replacing what `renderCalendarView` drew there before. */
export function renderCalendarView(container: HTMLElement, ctx: UiContext, opts: CalendarViewOptions): void {
  const { doc, store } = ctx
  const { state, mode, entityType } = opts
  const restoreFocus = captureFocus(container)
  clearScheduleView(container)

  const now = new Date()
  const today = toDayNumber(now)
  if (state.anchorDay === today) state.anchorDay = null
  const anchor = state.anchorDay ?? today
  const { startOfWeek } = store
  const items = placeItems(ctx, opts.entities, now)
  const byId = new Map(items.map((item) => [item.id, item]))
  const rerender = () => renderCalendarView(container, ctx, opts)
  const tooltip = createItemTooltip(doc)

  const root = el(doc, 'div', 'latm-cal')
  root.setAttribute('data-latm-cal-mode', mode)
  bindItemEvents(root, ctx, tooltip)

  /** Per action, what a click on its button does. */
  const actions: Record<string, () => void> = {
    prev: () => goTo(stepCalendarAnchor(anchor, mode, -1)),
    next: () => goTo(stepCalendarAnchor(anchor, mode, 1)),
    today: () => {
      // Also scrolls the hours back to now.
      delete state.scroll.hours
      goTo(null)
    },
    unscheduled: () => drawer.toggle(),
    'all-day': () => {
      state.allDayExpanded = !state.allDayExpanded
      delete state.scroll.allDay
      rerender()
    },
    'mode-day': () => setMode('day'),
    'mode-week': () => setMode('week'),
    'mode-month': () => setMode('month'),
  }
  const goTo = (day: number | null) => {
    state.anchorDay = day
    delete state.scroll.allDay
    rerender()
  }
  const setMode = (next: CalendarMode) => {
    if (next === mode) return
    // Day and Week share the time of day, but not the columns.
    if (state.scroll.hours) state.scroll.hours.left = null
    delete state.scroll.allDay
    opts.onModeChange(next)
  }
  root.addEventListener('click', (e) => {
    const btn = asHostElement(e.target)?.closest<HTMLElement>(`[${ACTION_ATTR}]`)
    if (!btn) return
    e.preventDefault()
    const day = btn.getAttribute(DAY_ATTR)
    if (day === null) actions[btn.getAttribute(ACTION_ATTR)!]?.()
    else if (btn.hasAttribute(DAY_OPEN_ATTR)) dayPopover?.close()
    else openDayPopover(ctx, state, Number(day), items, btn, isPointerClick(e), drag)
  })

  // Toolbar
  const unscheduled = items.filter((item) => item.span.kind === 'unscheduled')
  const toolbar = createScheduleToolbar(doc, {
    title: calendarTitle(mode, anchor, startOfWeek),
    prevLabel: `Previous ${mode}`,
    nextLabel: `Next ${mode}`,
    modesLabel: 'Calendar range',
    mode,
    unscheduledCount: unscheduled.length,
    unscheduledOpen: state.unscheduledOpen,
  })
  toolbar.title.setAttribute('aria-live', 'polite')

  // Grid
  const main = el(doc, 'div', 'latm-cal-main')
  const scroller = createScheduleScroller(doc, () => applyScroll())
  let nowMarks: { line: HTMLElement; badge: HTMLElement } | null = null
  let defaultScroll = () => 0
  if (mode === 'month') {
    scroller.appendChild(renderMonth(ctx, items, byId, { anchor, today, startOfWeek }))
  } else {
    const range = visibleDays(mode, anchor, startOfWeek)
    const days = renderDays(ctx, items, byId, { ...range, today, allDayExpanded: state.allDayExpanded })
    scroller.appendChild(days.el)
    nowMarks = days.nowMarks
    const minutes = initialScrollMinutes(items.map((item) => item.span), range, now)
    defaultScroll = () => minutesToOffset(minutes, HOUR_HEIGHT)
  }
  main.appendChild(scroller)
  root.append(toolbar.el, main)

  const drag = bindScheduleDrag(root, ctx, state, createCalendarSurface(scroller, mode, opts, goTo))
  drag.refresh()

  // In one step, so the page never gets shorter in between and keeps its scroll position.
  container.replaceChildren(root)
  shownIn.set(state, container)

  const drawer = createUnscheduledDrawer(ctx, {
    items: unscheduled,
    entityType,
    state,
    main,
    button: toolbar.drawerButton,
    tooltip,
  })

  const allDayGrid = scroller.querySelector<HTMLElement>('.latm-cal-all-day-grid')
  const restores = [
    keepScroll(scroller, state, mode === 'month' ? 'month' : 'hours', tooltip, {
      top: defaultScroll,
      left: () => leftOfToday(scroller),
    }),
    drawer.restoreScroll,
    ...(allDayGrid ? [keepScroll(allDayGrid, state, 'allDay', tooltip)] : []),
  ]
  const applyScroll = () => restores.forEach((restore) => restore())
  onceAttached(scroller, () => {
    applyScroll()
    syncDayPopover(state, items, root, drag)
  })
  restoreFocus?.()

  // The current-time line, and today itself at midnight.
  const stopClock = startClock(
    root,
    today,
    (date) => {
      if (!nowMarks) return
      const minutes = date.getHours() * 60 + date.getMinutes()
      const top = `${minutesToOffset(minutes, HOUR_HEIGHT)}px`
      nowMarks.line.style.top = top
      nowMarks.badge.style.top = top
      nowMarks.badge.textContent = formatMinutes(minutes)
    },
    rerender
  )

  onScheduleClear(container, () => {
    drag.destroy()
    stopClock()
    tooltip.hide()
    drawer.destroy()
    closeEntityContextMenuIn(root)
    if (shownIn.get(state) === container) shownIn.delete(state)
    if (dayPopover?.state !== state) return
    // A render that shows the state again follows right away, if there is one.
    queueMicrotask(() => {
      if (dayPopover?.state === state && !shownIn.has(state)) dayPopover.close()
    })
  })
}

/** Where things are on the calendar in `scroller`, for dragging. Positions are read from the elements, as they show. */
function createCalendarSurface(
  scroller: HTMLElement,
  mode: CalendarMode,
  { entityType, creationDefaults }: CalendarViewOptions,
  goTo: (day: number) => void
): ScheduleSurface {
  const { ownerDocument: doc } = scroller
  const all = (selector: string) => Array.from(scroller.querySelectorAll<HTMLElement>(selector))
  const dayOf = (node: HTMLElement, attr: string) => Number(node.getAttribute(attr))
  const rangeEl = (className: string, time: string) => {
    const node = el(doc, 'div', `latm-cal-range-box ${className}`, time)
    node.setAttribute(RANGE_ATTR, 'range')
    return node
  }
  const base = {
    entityType,
    scroller,
    creationDefaults,
    showDay: (day: number) => {
      if (!scroller.querySelector(`[data-latm-cal-cell="${day}"], [data-latm-cal-column="${day}"]`)) goTo(day)
    },
  }
  /** Scrolls until `node` is between `top` and `bottom`, or starts there if it is higher than that. */
  const scrollTo = (node: Element | null, { top, bottom }: { top: number; bottom: number }) => {
    if (!node) return
    const box = boxOf(node)
    if (box.top < top) scroller.scrollTop += box.top - top
    else if (box.bottom > bottom) scroller.scrollTop += Math.min(box.bottom - bottom, box.top - top)
  }

  if (mode === 'month') {
    const cells = () => all('[data-latm-cal-cell]')
    return {
      ...base,
      viewport: () => boxOf(scroller),
      pointAt: (x, y) => {
        if (!isIn(boxOf(scroller), x, y)) return null
        const cell = cells().find((node) => isIn(boxOf(node), x, y))
        return cell ? { at: { grid: 'days', day: dayOf(cell, 'data-latm-cal-cell') } } : null
      },
      isSlot: (target) => target.closest('[data-latm-cal-cell]') !== null,
      showRange: ({ span }) => {
        const { startDay, endDay } = spanDays(span)
        for (const cell of cells()) {
          const day = dayOf(cell, 'data-latm-cal-cell')
          if (day >= startDay && day <= endDay) cell.setAttribute(RANGE_ATTR, 'cell')
        }
      },
      scrollToRange: () => scrollTo(scroller.querySelector(`[${RANGE_ATTR}]`), boxOf(scroller)),
    }
  }

  const columns = () => all('[data-latm-cal-column]')
  const headBox = () => boxOf(scroller.querySelector('.latm-cal-head')!)
  const viewport = () => {
    const box = boxOf(scroller)
    return {
      left: boxOf(scroller.querySelector('.latm-cal-hour-labels')!).right,
      top: headBox().bottom,
      right: box.right,
      bottom: box.bottom,
    }
  }
  const showTimed = (range: ScheduleRange) => {
    for (const column of columns()) {
      const day = dayOf(column, 'data-latm-cal-column')
      for (const { top, height, continuesBefore } of layoutDayColumn([{ id: 'range', span: range.span }], day, {
        hourHeight: HOUR_HEIGHT,
      })) {
        const node = rangeEl('latm-cal-range-hours latm-tabular-nums', continuesBefore ? '' : range.time)
        node.style.top = `${top}px`
        node.style.height = `${height}px`
        column.appendChild(node)
      }
    }
  }
  const showAllDay = ({ span }: ScheduleRange) => {
    const days = columns().map((column) => dayOf(column, 'data-latm-cal-column'))
    const { startDay, endDay } = spanDays(span)
    const first = Math.max(startDay, days[0])
    const last = Math.min(endDay, days[days.length - 1])
    if (first > last) return
    const node = rangeEl('latm-cal-range-all-day', '')
    node.style.left = `${((first - days[0]) / days.length) * 100}%`
    node.style.width = `${((last - first + 1) / days.length) * 100}%`
    scroller.querySelector('.latm-cal-all-day-grid')!.appendChild(node)
  }
  return {
    ...base,
    viewport,
    pointAt: (x, y) => {
      const { left } = viewport()
      if (x < left || !isIn(boxOf(scroller), x, y)) return null
      const column = columns().find((node) => x >= boxOf(node).left && x < boxOf(node).right)
      if (!column) return null
      const day = dayOf(column, 'data-latm-cal-column')
      // The day names above the strip count as part of it.
      if (y < headBox().bottom) return { at: { grid: 'allDay', day } }
      const { top, bottom } = boxOf(column)
      const minutes = ((y - top) / (bottom - top)) * MINUTES_PER_DAY
      return { at: { grid: 'hours', day, minutes: Math.min(MINUTES_PER_DAY, Math.max(0, minutes)) } }
    },
    isSlot: (target) => target.closest('[data-latm-cal-column], .latm-cal-all-day-grid') !== null,
    showRange: (range) => (range.span.kind === 'timed' ? showTimed(range) : showAllDay(range)),
    // The All-day strip is always in view.
    scrollToRange: () => scrollTo(scroller.querySelector(`[data-latm-cal-column] > [${RANGE_ATTR}]`), viewport()),
  }
}

/** How far to scroll a calendar too wide for its place so that today comes first; 0 without today. */
function leftOfToday(scroller: HTMLElement): number {
  const column = scroller.querySelector<HTMLElement>('.latm-cal-column.latm-cal-today')
  const first = column?.parentElement?.querySelector<HTMLElement>('.latm-cal-column')
  return column && first ? column.getBoundingClientRect().left - first.getBoundingClientRect().left : 0
}

/** Day headers (not for a single day), All-day strip and hours of `dayCount` days. */
function renderDays(
  ctx: UiContext,
  items: readonly PlacedItem[],
  byId: ReadonlyMap<string, PlacedItem>,
  opts: { firstDay: number; dayCount: number; today: number; allDayExpanded: boolean }
): { el: HTMLElement; nowMarks: { line: HTMLElement; badge: HTMLElement } | null } {
  const { doc } = ctx
  const { firstDay, dayCount, today } = opts
  const grid = el(doc, 'div', 'latm-cal-days')
  grid.style.setProperty('--latm-cal-cols', String(dayCount))

  const head = el(doc, 'div', 'latm-cal-head')
  const names = dayCount > 1 ? el(doc, 'div', 'latm-cal-day-names') : null
  const allDay = el(doc, 'div', 'latm-cal-all-day')
  allDay.setAttribute('data-latm-cal-all-day', '')
  const strip = layoutWeekRow(
    items.filter((item) => item.span.kind !== 'timed'),
    firstDay,
    { dayCount, maxTracks: opts.allDayExpanded ? Infinity : ALL_DAY_TRACKS }
  )
  const isDeep = strip.trackCount > ALL_DAY_TRACKS || strip.overflow.some((n) => n > 0)
  const allDayGrid = el(doc, 'div', 'latm-cal-all-day-grid')
  for (const seg of strip.segments) allDayGrid.appendChild(createSegment(ctx, byId.get(seg.id)!, seg, 1))
  strip.overflow.forEach((count, col) => {
    if (count === 0) return
    const more = actionButton(doc, 'all-day', 'latm-cal-more', `+${count} more`)
    more.setAttribute('aria-label', `${count} more all-day on ${calendarDayTitle(firstDay + col)}`)
    more.style.gridColumn = String(col + 1)
    more.style.gridRow = String(ALL_DAY_TRACKS + 1)
    allDayGrid.appendChild(more)
  })
  const allDayLabel = el(doc, 'div', 'latm-cal-gutter latm-cal-all-day-label', 'All-day')
  allDay.append(allDayLabel, allDayGrid)
  if (isDeep) {
    const label = opts.allDayExpanded ? 'Show fewer all-day items' : 'Show every all-day item'
    const toggle = actionButton(doc, 'all-day', 'latm-cal-all-day-toggle', [], label)
    toggle.setAttribute('aria-expanded', String(opts.allDayExpanded))
    toggle.appendChild(createUiIcon(doc, opts.allDayExpanded ? 'chevronUp' : 'chevronDown', 18))
    allDayLabel.appendChild(toggle)
  }
  if (names) head.appendChild(names)
  head.appendChild(allDay)

  const hours = el(doc, 'div', 'latm-cal-hours')
  const gutter = el(doc, 'div', 'latm-cal-gutter latm-cal-hour-labels latm-tabular-nums')
  for (let hour = 1; hour < 24; hour++) {
    const label = el(doc, 'span', 'latm-cal-hour-label', formatMinutes(hour * 60))
    label.style.top = `${minutesToOffset(hour * 60, HOUR_HEIGHT)}px`
    gutter.appendChild(label)
  }
  names?.appendChild(el(doc, 'div', 'latm-cal-gutter'))
  hours.appendChild(gutter)

  let nowMarks: { line: HTMLElement; badge: HTMLElement } | null = null
  for (let day = firstDay; day < firstDay + dayCount; day++) {
    const isToday = day === today
    names?.appendChild(createDayName(doc, day, isToday))
    const column = el(doc, 'div', 'latm-cal-column')
    column.setAttribute('data-latm-cal-column', String(day))
    column.setAttribute('role', 'group')
    column.setAttribute('aria-label', calendarDayTitle(day))
    for (const block of layoutDayColumn(items, day, { hourHeight: HOUR_HEIGHT, minBlockMinutes: MIN_BLOCK_MINUTES })) {
      column.appendChild(createBlock(ctx, byId.get(block.id)!, block))
    }
    if (isToday) {
      column.classList.add('latm-cal-today')
      nowMarks = {
        line: el(doc, 'div', 'latm-cal-now-line'),
        badge: el(doc, 'span', 'latm-cal-now-badge latm-tabular-nums'),
      }
      nowMarks.line.setAttribute('data-latm-cal-now', '')
      nowMarks.badge.setAttribute('data-latm-cal-now-time', '')
      column.appendChild(nowMarks.line)
      gutter.appendChild(nowMarks.badge)
    }
    hours.appendChild(column)
  }
  grid.append(head, hours)
  return { el: grid, nowMarks }
}

function createDayName(doc: Document, day: number, isToday: boolean): HTMLElement {
  const date = fromDayNumber(day)
  const name = el(doc, 'div', 'latm-cal-day-name')
  const number = el(doc, 'span', 'latm-cal-day-number latm-tabular-nums', String(date.getDate()))
  if (isToday) markToday(name, number)
  name.append(el(doc, 'span', '', formatLogseqDate(date, 'E')), number)
  return name
}

function markToday(cell: HTMLElement, number: HTMLElement): void {
  cell.setAttribute('aria-current', 'date')
  number.classList.add('latm-cal-day-number-today')
}

function createBlock(
  ctx: UiContext,
  item: PlacedItem,
  { top, height, colIndex, colCount, continuesBefore, continuesAfter }: DayBlock
): HTMLElement {
  // Of the part on this day.
  const minutes = offsetToMinutes(height, HOUR_HEIGHT)
  const isTall = minutes >= TALL_BLOCK_MINUTES
  const time = timedItemLabel(item.pair, item.span)
  const [start, end] = time.split('–')
  const node = createItem(ctx, item, 'block', {
    time: isTall ? time : continuesBefore ? `–${end}` : start,
    showTicket: isTall,
    // Undefined keeps the time on the title's line.
    showDetails: isTall ? minutes >= DETAILED_BLOCK_MINUTES : undefined,
    edges: { start: !continuesBefore, end: !continuesAfter },
  })
  if (item.span.kind === 'timed') node.setAttribute('data-latm-cal-anchor', item.span.anchor)
  node.setAttribute('data-latm-cal-density', isTall ? 'tall' : 'short')
  node.toggleAttribute('data-latm-cal-continues-before', continuesBefore)
  node.toggleAttribute('data-latm-cal-continues-after', continuesAfter)
  node.style.top = `${top}px`
  node.style.height = `${height}px`
  node.style.left = `${(colIndex / colCount) * 100}%`
  node.style.width = `${100 / colCount}%`
  return node
}

function renderMonth(
  ctx: UiContext,
  items: readonly PlacedItem[],
  byId: ReadonlyMap<string, PlacedItem>,
  opts: { anchor: number; today: number; startOfWeek: number }
): HTMLElement {
  const { doc } = ctx
  const { today } = opts
  const anchorDate = fromDayNumber(opts.anchor)
  const month = el(doc, 'div', 'latm-cal-month')
  const weekStarts = getMonthWeekStarts(anchorDate.getFullYear(), anchorDate.getMonth(), opts.startOfWeek)

  const names = el(doc, 'div', 'latm-cal-month-names')
  for (let col = 0; col < 7; col++) {
    names.appendChild(el(doc, 'span', '', formatLogseqDate(fromDayNumber(weekStarts[0] + col), 'E')))
  }
  month.appendChild(names)

  for (const firstDay of weekStarts) {
    const week = el(doc, 'div', 'latm-cal-week')
    week.setAttribute('data-latm-cal-week', String(firstDay))
    for (let col = 0; col < 7; col++) {
      const day = firstDay + col
      const date = fromDayNumber(day)
      const cell = el(doc, 'div', 'latm-cal-cell')
      cell.setAttribute('data-latm-cal-cell', String(day))
      cell.style.gridColumn = String(col + 1)
      cell.classList.toggle('latm-cal-cell-outside', date.getMonth() !== anchorDate.getMonth())
      const number = el(doc, 'span', 'latm-cal-day-number latm-tabular-nums', String(date.getDate()))
      if (day === today) markToday(cell, number)
      cell.appendChild(number)
      week.appendChild(cell)
    }
    const row = layoutWeekRow(items, firstDay, { maxTracks: MONTH_TRACKS })
    // Row 1 holds the day numbers.
    for (const seg of row.segments) week.appendChild(createSegment(ctx, byId.get(seg.id)!, seg, 2))
    row.overflow.forEach((count, col) => {
      if (count === 0) return
      const day = firstDay + col
      const more = actionButton(doc, `day-${day}`, 'latm-cal-more', `+${count} more`)
      more.setAttribute(DAY_ATTR, String(day))
      more.setAttribute('aria-label', `${count} more on ${calendarDayTitle(day)}`)
      more.setAttribute('aria-haspopup', 'dialog')
      more.setAttribute('aria-expanded', 'false')
      more.style.gridColumn = String(col + 1)
      more.style.gridRow = String(MONTH_TRACKS + 2)
      week.appendChild(more)
    })
    month.appendChild(week)
  }
  return month
}
