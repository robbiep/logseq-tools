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
 * `clearCalendarView(container)` stops the clock and the hover card. Call it before discarding a
 * calendar; rendering into the same container does so by itself.
 */
import { formatLogseqDate, isDateOverdue } from '../model/dates'
import {
  getMonthWeekStarts,
  layoutDayColumn,
  layoutWeekRow,
  minutesToOffset,
  offsetToMinutes,
  type CalendarItem,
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
import { parseTitleSegments } from '../model/pageIndex'
import {
  classifySchedule,
  fromDayNumber,
  readSchedulePair,
  spanDays,
  toDayNumber,
  type SchedulePair,
} from '../model/scheduleSpan'
import type { EntityRecord, EntityType, ProjectRecord, StatusDefinition } from '../model/types'
import { PRIORITY_COLORS, isStatusClosed, resolveStatusDefinition } from '../model/workflows'
import type { UiContext } from './context'
import { dateRangeFieldsFor, dateRangeTitle, entityDateRangeValues } from './dateRange'
import { asHostElement, isPointerClick } from './dom'
import { closeEntityContextMenuIn, openEntityContextMenu } from './entityContextMenu'
import { renderEntityPillContent } from './entityPill'
import { latestEntity, openEntityStatusDialog } from './entityPropertyDialogs'
import { EntityTooltip, type TooltipLine } from './entityTooltip'
import { createPriorityIcon, createStatusIcon, createUiIcon, type UiIconName } from './icons'
import { createBasePopover } from './pickers'
import { POPOVER_KEYS } from './popoverManager'
import { toAnchorRect } from './popoverPosition'
import { bindScrollShadows, type ScrollShadowsHandle } from './scrollShadows'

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

/** What scrolls: the hours or the month, the Unscheduled drawer and the expanded All-day strip. */
type ScrollKind = 'hours' | 'month' | 'drawer' | 'allDay'

/** Session-only state of one calendar, owned by its host and edited in place. */
export interface CalendarViewState {
  /** The day navigated to; `null` is today, also after midnight. */
  anchorDay: number | null
  unscheduledOpen: boolean
  allDayExpanded: boolean
  /** Scroll positions; one that is missing or `null` is where that part starts out. */
  scroll: Partial<Record<ScrollKind, { top: number | null; left: number | null }>>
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
}

interface PlacedItem extends CalendarItem {
  entity: EntityRecord
  pair: SchedulePair
}

/** Marks the container of a rendered calendar. */
const CALENDAR_ATTR = 'data-latm-calendar'
/** On every control of the toolbar and grid; also what keeps the focus on it across a render. */
const ACTION_ATTR = 'data-latm-cal-action'
/** On a `+N more` button of Month view: its day. */
const DAY_ATTR = 'data-latm-cal-day'
/** On the `+N more` button whose day list is open (its second click closes it). */
const DAY_OPEN_ATTR = 'data-latm-cal-day-open'
/** On the Unscheduled drawer while it slides `in` or `out`. */
const SLIDE_ATTR = 'data-latm-cal-slide'

const cleanups = new WeakMap<HTMLElement, () => void>()
/** Per scroll element: puts back its saved position. */
const scrollers = new WeakMap<HTMLElement, () => void>()
/** The item each element was drawn for. Not found by ticket ID, which two pages can share. */
const itemOf = new WeakMap<Element, PlacedItem>()
/** The container each state is shown in now. */
const shownIn = new WeakMap<CalendarViewState, HTMLElement>()

let dayPopover: {
  state: CalendarViewState
  day: number
  close: () => void
  /** Fills it from `items` and moves it to `anchor`, if given. */
  update: (items: readonly PlacedItem[], anchor: HTMLElement | null) => void
} | null = null

/** Releases the calendar rendered into `container`, if any. */
export function clearCalendarView(container: HTMLElement): void {
  cleanups.get(container)?.()
  cleanups.delete(container)
}

/** `clearCalendarView` for every calendar in `root`. */
export function clearCalendarViewsIn(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(`[${CALENDAR_ATTR}]`).forEach(clearCalendarView)
}

/** Scrolls the calendar in `container` back to where it was, once its height is capped again. */
export function restoreCalendarScroll(container: HTMLElement): void {
  const scroller = container.querySelector<HTMLElement>('[data-latm-cal-scroll]')
  if (scroller) scrollers.get(scroller)?.()
}

/** A title as one line of text: `[[Page]]` links are named, not followed. */
function plainTitle(title: string): string {
  return parseTitleSegments(title)
    .map((seg) => (seg.type === 'text' ? seg.text : plainTitle(seg.pageName)))
    .join('')
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function actionButton(
  doc: Document,
  action: string,
  className: string,
  content: string | UiIconName[],
  label?: string
): HTMLButtonElement {
  const btn = el(doc, 'button', `${className} forbid-edit`)
  btn.type = 'button'
  btn.setAttribute(ACTION_ATTR, action)
  if (typeof content === 'string') btn.textContent = content
  else btn.append(...content.map((name) => createUiIcon(doc, name, 14)))
  if (label) {
    btn.title = label
    btn.setAttribute('aria-label', label)
  }
  return btn
}

function placeItems(ctx: UiContext, entities: readonly EntityRecord[], now: Date): PlacedItem[] {
  const { dateFormat } = ctx.store
  return entities.map((entity) => {
    const { first, second } = entityDateRangeValues(entity)
    const pair = readSchedulePair(first, second, now, dateFormat)
    return { id: entity.lowerName, entity, pair, span: classifySchedule(pair) }
  })
}

function statusOf(ctx: UiContext, entity: EntityRecord): { def: StatusDefinition; closed: boolean } {
  const { settings } = ctx.store
  const def = resolveStatusDefinition(entity.entityType, entity.status, settings)
  return { def, closed: isStatusClosed(entity.entityType, def, settings) }
}

function projectLabel(ctx: UiContext, entity: EntityRecord): string | null {
  if (entity.entityType !== 'task' || !entity.project) return null
  const project = ctx.store.getProject(entity.project)
  return project ? `${project.ticketId} ${plainTitle(project.title)}` : entity.project
}

/** The hover card. Not the dates: the item's place in the calendar shows those. */
function tooltipLines(ctx: UiContext, entity: EntityRecord): TooltipLine[] {
  const { doc, store } = ctx
  const { def } = statusOf(ctx, entity)
  const heading = el(doc, 'div', 'latm-cal-tip-heading')
  heading.append(
    el(doc, 'span', 'latm-ticket-pill', entity.ticketId),
    el(doc, 'span', 'latm-truncate', plainTitle(entity.title))
  )
  const withIcon = (icon: SVGSVGElement, text: string) => {
    const value = el(doc, 'span', 'latm-cal-tip-value')
    value.append(icon, el(doc, 'span', 'latm-truncate', text))
    return value
  }
  const lines: TooltipLine[] = [heading, ['Status', withIcon(createStatusIcon(doc, def.icon, def.color, 13), def.name)]]
  if (entity.priority) {
    const value = withIcon(createPriorityIcon(doc, entity.priority, 13), entity.priority)
    value.style.color = PRIORITY_COLORS[entity.priority]
    lines.push(['Priority', value])
  }
  if (entity.entityType === 'task' && entity.project) {
    const project = store.getProject(entity.project)
    lines.push(['Project', project ? createProjectPill(ctx, project) : entity.project])
  }
  return lines
}

/** The inline pill of a project, only to look at: the hover card can't be reached with the pointer. */
function createProjectPill(ctx: UiContext, project: ProjectRecord): HTMLElement {
  const pill = el(ctx.doc, 'span', 'latm-pill')
  pill.setAttribute('inert', '')
  renderEntityPillContent(pill, {
    doc: ctx.doc,
    entity: project,
    fallback: project,
    getSettings: () => ctx.store.settings,
    onUpdateStatus: () => {},
    onOpenPage: () => {},
  })
  return pill
}

type ItemVariant = 'bar' | 'entry' | 'block' | 'row'

/**
 * One item. The status indicator and the title are buttons for the keyboard; a click anywhere else on
 * the item counts as one on the title (`bindItemEvents`).
 */
function createItem(
  ctx: UiContext,
  item: PlacedItem,
  variant: ItemVariant,
  opts: { time?: string; showTicket?: boolean; showDetails?: boolean } = {}
): HTMLElement {
  const { doc, store } = ctx
  const { entity, span } = item
  const { def, closed } = statusOf(ctx, entity)
  const values = entityDateRangeValues(entity)
  const root = el(doc, 'div', `latm-cal-item latm-cal-item-${variant}`)
  itemOf.set(root, item)
  root.setAttribute(entity.entityType === 'task' ? 'data-latm-task-ticket' : 'data-latm-project-ticket', entity.ticketId)
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', `${entity.ticketId} ${plainTitle(entity.title)}`)
  // Focused again when the context menu is left with the keyboard.
  root.tabIndex = -1
  root.classList.toggle('latm-cal-item-closed', closed)
  root.style.setProperty('--latm-cal-color', def.color)

  const status = el(doc, 'button', 'latm-cal-status forbid-edit')
  status.type = 'button'
  status.setAttribute('data-latm-picker', 'status')
  status.setAttribute('aria-label', `Status: ${def.name}`)
  status.appendChild(createStatusIcon(doc, def.icon, def.color, 13))

  const line = el(doc, 'div', 'latm-cal-item-line')
  if (span.kind === 'milestone') {
    root.setAttribute('data-latm-cal-milestone', span.milestone)
    if (span.milestone === 'deadline') {
      const flag = el(doc, 'span', 'latm-cal-flag')
      flag.title = dateRangeFieldsFor(entity.entityType).secondLabel
      flag.appendChild(createUiIcon(doc, 'flag', 11))
      line.appendChild(flag)
    }
  }
  const overdue = isDateOverdue(values.second, closed, undefined, store.dateFormat)
  const time = opts.time ? el(doc, 'span', 'latm-cal-time latm-tabular-nums', opts.time) : null
  if (time && overdue) time.classList.add('latm-text-danger')
  // Month's single lines start with the time; elsewhere it follows the title.
  const timeFirst = variant === 'entry' || variant === 'bar'
  if (time && timeFirst) line.appendChild(time)
  line.appendChild(status)
  if (opts.showTicket) line.appendChild(el(doc, 'span', 'latm-cal-ticket latm-tabular-nums', entity.ticketId))

  const title = el(doc, 'button', 'latm-cal-title forbid-edit', plainTitle(entity.title))
  title.type = 'button'
  const when = span.kind === 'unscheduled' ? '' : `, ${dateRangeTitle(dateRangeFieldsFor(entity.entityType), values, store.dateFormat)}`
  title.setAttribute('aria-label', `Open ${entity.ticketId} ${plainTitle(entity.title)}${when}`)
  line.appendChild(title)

  root.appendChild(line)
  if (time && !timeFirst) (opts.showDetails === undefined ? line : root).appendChild(time)
  if (opts.showDetails) {
    const details = el(doc, 'div', 'latm-cal-details')
    if (entity.priority) {
      details.append(createPriorityIcon(doc, entity.priority, 11), el(doc, 'span', 'latm-cal-detail', entity.priority))
    }
    const project = projectLabel(ctx, entity)
    if (project) details.appendChild(el(doc, 'span', 'latm-cal-detail latm-cal-project', project))
    if (details.childElementCount > 0) root.appendChild(details)
  }
  return root
}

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
  const node = createItem(ctx, item, span.kind === 'timed' && !isOverDays ? 'entry' : 'bar', { time })
  node.style.gridColumn = `${seg.startCol + 1} / ${seg.endCol + 2}`
  node.style.gridRow = String(seg.track + firstRow)
  node.toggleAttribute('data-latm-cal-continues-before', seg.continuesBefore)
  node.toggleAttribute('data-latm-cal-continues-after', seg.continuesAfter)
  return node
}

/** Item interactions, shared by the calendar and its day list. `beforeOpen`: the page is about to change. */
function bindItemEvents(
  root: HTMLElement,
  ctx: UiContext,
  tooltip: EntityTooltip,
  beforeOpen: () => void = () => {}
): void {
  const find = (target: EventTarget | null) => {
    const node = asHostElement(target)?.closest<HTMLElement>('.latm-cal-item') ?? null
    const item = node && itemOf.get(node)
    return node && item ? { node, entity: latestEntity(ctx, item.entity) } : null
  }
  root.addEventListener('mousedown', (e) => {
    // Neither Logseq's block editing nor a text selection starts here; the scroll bars still work.
    e.stopPropagation()
    if (asHostElement(e.target)?.closest('button, .latm-cal-item')) e.preventDefault()
  })
  root.addEventListener('click', (e) => {
    e.stopPropagation()
    const found = find(e.target)
    if (!found) return
    e.preventDefault()
    tooltip.hide()
    const status = asHostElement(e.target)!.closest<HTMLElement>('.latm-cal-status')
    if (status) {
      openEntityStatusDialog(ctx, found.entity, status)
      return
    }
    if (!e.shiftKey) beforeOpen()
    ctx.openPage(found.entity.originalName, e.shiftKey)
  })
  root.addEventListener('contextmenu', (e) => {
    const found = find(e.target)
    if (!found) return
    e.preventDefault()
    e.stopPropagation()
    tooltip.hide()
    // The menu key reports a position in some browsers, but never the right button.
    const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : undefined
    openEntityContextMenu(ctx, found.entity, found.node, { at, fromPointer: e.button === 2 || e.ctrlKey })
  })
  root.addEventListener('mouseover', (e) => {
    const found = find(e.target)
    // Moves within an item keep its card.
    if (!found || found.node.contains(asHostElement(e.relatedTarget))) return
    tooltip.schedule(found.node, () => tooltipLines(ctx, latestEntity(ctx, found.entity)), {
      x: e.clientX,
      y: e.clientY,
    })
  })
  root.addEventListener('mouseout', (e) => {
    const node = asHostElement(e.target)?.closest('.latm-cal-item')
    if (node && !node.contains(asHostElement(e.relatedTarget))) tooltip.hide()
  })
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
  fromPointer: boolean
): void {
  const { doc } = ctx
  const title = calendarDayTitle(day)
  let trigger = anchor
  let current = items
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
  const tooltip = new EntityTooltip(doc, 'calendar-tooltip')
  const list = el(doc, 'div', 'latm-cal-day-list')
  pop.appendChild(list)
  bindItemEvents(list, ctx, tooltip, close)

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
    update: (nextItems, nextAnchor) => {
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
function syncDayPopover(state: CalendarViewState, items: readonly PlacedItem[], root: HTMLElement): void {
  if (dayPopover?.state !== state) return
  const { day, close, update } = dayPopover
  const cell = root.querySelector<HTMLElement>(`[data-latm-cal-cell="${day}"]`)
  if (!cell || itemsOfDay(items, day).length === 0) {
    close()
    return
  }
  update(items, root.querySelector<HTMLElement>(`[${DAY_ATTR}="${day}"]`) ?? cell)
}

/** Runs `fn` now, or once the pane being built around `node` is in the document. */
function onceAttached(node: HTMLElement, fn: () => void): void {
  if (node.isConnected) fn()
  else
    queueMicrotask(() => {
      if (node.isConnected) fn()
    })
}

/** What has keyboard focus in `container`; the returned function focuses its successor after a render. */
function captureFocus(container: HTMLElement): (() => void) | null {
  const active = asHostElement(container.ownerDocument.activeElement)
  if (!active || !container.contains(active)) return null
  const focus = (node: HTMLElement | null | undefined) => node?.focus({ preventScroll: true })
  const action = active.getAttribute(ACTION_ATTR)
  // The first one: the All-day strip's chevron comes before its `+N more` buttons, which expanding removes.
  if (action) return () => focus(container.querySelector<HTMLElement>(`[${ACTION_ATTR}="${action}"]`))
  const node = active.closest('.latm-cal-item')
  const id = node && itemOf.get(node)?.id
  if (!id) return null
  const control = active.classList.contains('latm-cal-status') ? '.latm-cal-status' : '.latm-cal-title'
  return () => {
    const next = Array.from(container.querySelectorAll('.latm-cal-item')).find((el) => itemOf.get(el)?.id === id)
    focus(next?.querySelector<HTMLElement>(control))
  }
}

/** Draws the calendar into `container`, replacing what `renderCalendarView` drew there before. */
export function renderCalendarView(container: HTMLElement, ctx: UiContext, opts: CalendarViewOptions): void {
  const { doc, store } = ctx
  const { state, mode, entityType } = opts
  const restoreFocus = captureFocus(container)
  clearCalendarView(container)

  const now = new Date()
  const today = toDayNumber(now)
  if (state.anchorDay === today) state.anchorDay = null
  const anchor = state.anchorDay ?? today
  const { startOfWeek } = store
  const items = placeItems(ctx, opts.entities, now)
  const byId = new Map(items.map((item) => [item.id, item]))
  const rerender = () => renderCalendarView(container, ctx, opts)
  const tooltip = new EntityTooltip(doc, 'calendar-tooltip')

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
    unscheduled: () => {
      state.unscheduledOpen = !state.unscheduledOpen
      delete state.scroll.drawer
      drawerBtn.setAttribute('aria-expanded', String(state.unscheduledOpen))
      // In place, so that it can slide.
      if (state.unscheduledOpen) openDrawer().setAttribute(SLIDE_ATTR, 'in')
      else slideDrawerOut()
    },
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
    else openDayPopover(ctx, state, Number(day), items, btn, isPointerClick(e))
  })

  // Toolbar
  const unscheduled = items.filter((item) => item.span.kind === 'unscheduled')
  const toolbar = el(doc, 'div', 'latm-cal-toolbar')
  const nav = el(doc, 'div', 'latm-cal-nav')
  nav.append(
    actionButton(doc, 'today', 'latm-btn latm-btn-sm', 'Today'),
    actionButton(doc, 'prev', 'latm-btn latm-btn-sm', ['chevronLeft'], `Previous ${mode}`),
    actionButton(doc, 'next', 'latm-btn latm-btn-sm', ['chevronRight'], `Next ${mode}`)
  )
  const title = el(doc, 'div', 'latm-cal-range latm-tabular-nums', calendarTitle(mode, anchor, startOfWeek))
  title.setAttribute('data-latm-cal-title', '')
  title.setAttribute('aria-live', 'polite')
  const modes = el(doc, 'div', 'latm-segmented latm-cal-modes')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', 'Calendar range')
  for (const [value, label] of [
    ['day', 'Day'],
    ['week', 'Week'],
    ['month', 'Month'],
  ] as const) {
    const btn = actionButton(doc, `mode-${value}`, 'latm-seg-btn', label)
    btn.classList.toggle('latm-seg-btn-active', value === mode)
    btn.setAttribute('aria-pressed', String(value === mode))
    modes.appendChild(btn)
  }
  const drawerBtn = actionButton(doc, 'unscheduled', 'latm-btn latm-btn-sm', `Unscheduled (${unscheduled.length})`)
  drawerBtn.setAttribute('aria-expanded', String(state.unscheduledOpen))
  toolbar.append(nav, title, modes, drawerBtn)

  // Grid
  const main = el(doc, 'div', 'latm-cal-main')
  const scroller = el(doc, 'div', 'latm-cal-scroll')
  scroller.setAttribute('data-latm-cal-scroll', '')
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
  root.append(toolbar, main)

  container.setAttribute(CALENDAR_ATTR, '')
  // In one step, so the page never gets shorter in between and keeps its scroll position.
  container.replaceChildren(root)
  shownIn.set(state, container)

  /** Remembers where `node` is scrolled to; the returned function scrolls it back there. */
  const keepScroll = (node: HTMLElement, kind: ScrollKind, start: { top: () => number; left: () => number }) => {
    node.addEventListener(
      'scroll',
      () => {
        tooltip.hide()
        const saved = (state.scroll[kind] ??= { top: null, left: null })
        // A direction it does not scroll in, as at full height, reads 0: that must not replace the position.
        if (node.scrollHeight > node.clientHeight) saved.top = node.scrollTop
        if (node.scrollWidth > node.clientWidth) saved.left = node.scrollLeft
      },
      { passive: true }
    )
    return () => {
      node.scrollTop = state.scroll[kind]?.top ?? start.top()
      node.scrollLeft = state.scroll[kind]?.left ?? start.left()
    }
  }
  const atStart = { top: () => 0, left: () => 0 }

  let drawer: { el: HTMLElement; shadows: ScrollShadowsHandle; restoreScroll: () => void } | null = null
  const removeDrawer = () => {
    drawer?.shadows.destroy()
    drawer?.el.remove()
    drawer = null
  }
  const openDrawer = (): HTMLElement => {
    // One that is still sliding out.
    removeDrawer()
    const node = renderDrawer(ctx, unscheduled, entityType)
    main.appendChild(node)
    const shadows = bindScrollShadows(node)
    const restore = keepScroll(node, 'drawer', atStart)
    const restoreScroll = () => {
      restore()
      // Not only with the scroll event, or they would fade in after every render.
      shadows.update()
    }
    drawer = { el: node, shadows, restoreScroll }
    return node
  }
  const slideDrawerOut = () => {
    if (!drawer) return
    const { el: node } = drawer
    tooltip.hide()
    closeEntityContextMenuIn(node)
    node.inert = true
    node.setAttribute(SLIDE_ATTR, 'out')
    // None with reduced motion.
    const animations = node.getAnimations?.() ?? []
    if (animations.length === 0) removeDrawer()
    else
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        if (drawer?.el === node) removeDrawer()
      })
  }
  if (state.unscheduledOpen) openDrawer()

  const allDayGrid = scroller.querySelector<HTMLElement>('.latm-cal-all-day-grid')
  const restores = [
    keepScroll(scroller, mode === 'month' ? 'month' : 'hours', { top: defaultScroll, left: () => leftOfToday(scroller) }),
    () => drawer?.restoreScroll(),
    ...(allDayGrid ? [keepScroll(allDayGrid, 'allDay', atStart)] : []),
  ]
  const applyScroll = () => restores.forEach((restore) => restore())
  scrollers.set(scroller, applyScroll)
  onceAttached(scroller, () => {
    applyScroll()
    syncDayPopover(state, items, root)
  })
  restoreFocus?.()

  // Clock: the current-time line, and today itself at midnight.
  let timer: ReturnType<typeof setTimeout> | undefined
  const syncNow = (date: Date) => {
    if (!nowMarks) return
    const minutes = date.getHours() * 60 + date.getMinutes()
    const top = `${minutesToOffset(minutes, HOUR_HEIGHT)}px`
    nowMarks.line.style.top = top
    nowMarks.badge.style.top = top
    nowMarks.badge.textContent = formatMinutes(minutes)
  }
  const tick = () => {
    if (!root.isConnected) return
    const date = new Date()
    if (toDayNumber(date) !== today) {
      rerender()
      return
    }
    syncNow(date)
    scheduleTick()
  }
  const scheduleTick = () => {
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000))
  }
  syncNow(now)
  scheduleTick()

  cleanups.set(container, () => {
    clearTimeout(timer)
    tooltip.hide()
    drawer?.shadows.destroy()
    closeEntityContextMenuIn(root)
    container.removeAttribute(CALENDAR_ATTR)
    if (shownIn.get(state) === container) shownIn.delete(state)
    if (dayPopover?.state !== state) return
    // A render that shows the state again follows right away, if there is one.
    queueMicrotask(() => {
      if (dayPopover?.state === state && !shownIn.has(state)) dayPopover.close()
    })
  })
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

function renderDrawer(ctx: UiContext, items: readonly PlacedItem[], entityType: EntityType): HTMLElement {
  const { doc } = ctx
  const drawer = el(doc, 'aside', 'latm-cal-drawer')
  drawer.setAttribute('data-latm-cal-unscheduled', '')
  drawer.setAttribute('aria-label', 'Unscheduled')
  if (items.length === 0) {
    drawer.appendChild(
      el(doc, 'div', 'latm-cal-drawer-empty', `No unscheduled ${entityType === 'task' ? 'tasks' : 'projects'}.`)
    )
  }
  for (const item of items) drawer.appendChild(createItem(ctx, item, 'row', { showTicket: true }))
  return drawer
}
