/**
 * What the date layouts (Calendar T-21311, Timeline T-21312) have around their grids: the toolbar, the
 * Unscheduled drawer, the clock, and the life of a rendered view.
 *
 * A view is drawn into a container of its host, which draws it again for every change. The host calls
 * `clearScheduleView(container)` before discarding it: that runs what the view left with
 * `onScheduleClear` (its clock, hover card and listeners).
 */
import { toDayNumber, type SchedulePair } from '../model/scheduleSpan'
import type { EntityType } from '../model/types'
import type { UiContext } from './context'
import { asHostElement } from './dom'
import { closeEntityContextMenuIn } from './entityContextMenu'
import type { EntityTooltip } from './entityTooltip'
import { createUiIcon, type UiIconName } from './icons'
import { createItem, el, itemAt, type PlacedItem } from './scheduleItem'
import { bindScrollShadows, type ScrollShadowsHandle } from './scrollShadows'

/** What scrolls: the hours, the month or the Timeline's lanes, the drawer and the expanded All-day strip. */
export type ScrollKind = 'hours' | 'month' | 'lanes' | 'drawer' | 'allDay'

/** Session-only state of one view, owned by its host and edited in place. */
export interface ScheduleViewState {
  unscheduledOpen: boolean
  /** What is being created in the dialog opened from an empty slot, shown there until that closes. */
  draft?: { pair: SchedulePair; lane: string | null } | null
  /** Scroll positions; one that is missing or `null` is where that part starts out. */
  scroll: Partial<Record<ScrollKind, { top: number | null; left: number | null }>>
}

/** Marks the container of a rendered view. */
const VIEW_ATTR = 'data-latm-schedule-view'
/** On every control of the toolbar and grid; also what keeps the focus on it across a render. */
export const ACTION_ATTR = 'data-latm-cal-action'
/** On the element a view scrolls in. */
const SCROLLER_ATTR = 'data-latm-cal-scroll'
/** On the Unscheduled drawer while it slides `in` or `out`. */
const SLIDE_ATTR = 'data-latm-cal-slide'

const cleanups = new WeakMap<HTMLElement, () => void>()
/** Per scroll element: puts back its saved position. */
const scrollers = new WeakMap<HTMLElement, () => void>()

/** `cleanup` runs once, when the view just rendered into `container` is cleared. */
export function onScheduleClear(container: HTMLElement, cleanup: () => void): void {
  container.setAttribute(VIEW_ATTR, '')
  cleanups.set(container, cleanup)
}

/** Releases the date layout rendered into `container`, if any. */
export function clearScheduleView(container: HTMLElement): void {
  const cleanup = cleanups.get(container)
  if (!cleanup) return
  cleanups.delete(container)
  container.removeAttribute(VIEW_ATTR)
  cleanup()
}

/** `clearScheduleView` for every date layout in `root`. */
export function clearScheduleViewsIn(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>(`[${VIEW_ATTR}]`).forEach(clearScheduleView)
}

/** The element a view scrolls in; `restore` puts it, and what else scrolls, back where it was. */
export function createScheduleScroller(doc: Document, restore: () => void): HTMLElement {
  const scroller = el(doc, 'div', 'latm-cal-scroll')
  scroller.setAttribute(SCROLLER_ATTR, '')
  scrollers.set(scroller, restore)
  return scroller
}

/** The scroll element of the view rendered in `root`, if any. */
export function findScheduleScroller(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[${SCROLLER_ATTR}]`)
}

/** Scrolls the view in `container` back to where it was, once its height is capped again. */
export function restoreScheduleScroll(container: HTMLElement): void {
  const scroller = findScheduleScroller(container)
  if (scroller) scrollers.get(scroller)?.()
}

/** Remembers in `state` where `node` is scrolled to; the returned function scrolls it back there. */
export function keepScroll(
  node: HTMLElement,
  state: ScheduleViewState,
  kind: ScrollKind,
  tooltip: EntityTooltip,
  start: { top: () => number; left: () => number } = { top: () => 0, left: () => 0 }
): () => void {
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

export function actionButton(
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

/**
 * `Today` / `<` / `>`, the range shown, `Day | Week | Month` and `Unscheduled (N)`: buttons of the
 * actions `today`, `prev`, `next`, `mode-<mode>` and `unscheduled`.
 */
export function createScheduleToolbar(
  doc: Document,
  opts: {
    title: string
    /** Accessible names of `<`, `>` and the group of modes. */
    prevLabel: string
    nextLabel: string
    modesLabel: string
    mode: 'day' | 'week' | 'month'
    unscheduledCount: number
    unscheduledOpen: boolean
  }
): { el: HTMLElement; title: HTMLElement; drawerButton: HTMLButtonElement } {
  const toolbar = el(doc, 'div', 'latm-cal-toolbar')
  const nav = el(doc, 'div', 'latm-cal-nav')
  nav.append(
    actionButton(doc, 'today', 'latm-btn latm-btn-sm', 'Today'),
    actionButton(doc, 'prev', 'latm-btn latm-btn-sm', ['chevronLeft'], opts.prevLabel),
    actionButton(doc, 'next', 'latm-btn latm-btn-sm', ['chevronRight'], opts.nextLabel)
  )
  const title = el(doc, 'div', 'latm-cal-range latm-tabular-nums', opts.title)
  title.setAttribute('data-latm-cal-title', '')
  const modes = el(doc, 'div', 'latm-segmented latm-cal-modes')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', opts.modesLabel)
  for (const [value, label] of [
    ['day', 'Day'],
    ['week', 'Week'],
    ['month', 'Month'],
  ] as const) {
    const btn = actionButton(doc, `mode-${value}`, 'latm-seg-btn', label)
    btn.classList.toggle('latm-seg-btn-active', value === opts.mode)
    btn.setAttribute('aria-pressed', String(value === opts.mode))
    modes.appendChild(btn)
  }
  const drawerButton = actionButton(doc, 'unscheduled', 'latm-btn latm-btn-sm', `Unscheduled (${opts.unscheduledCount})`)
  drawerButton.setAttribute('aria-expanded', String(opts.unscheduledOpen))
  toolbar.append(nav, title, modes, drawerButton)
  return { el: toolbar, title, drawerButton }
}

export interface UnscheduledDrawer {
  /** Opens or closes it in place, so that it can slide. */
  toggle: () => void
  restoreScroll: () => void
  destroy: () => void
}

/** The drawer of `items` at the end of `main`, open if `state` says so. */
export function createUnscheduledDrawer(
  ctx: UiContext,
  opts: {
    items: readonly PlacedItem[]
    entityType: EntityType
    state: ScheduleViewState
    main: HTMLElement
    /** Its button in the toolbar. */
    button: HTMLElement
    tooltip: EntityTooltip
  }
): UnscheduledDrawer {
  const { state, tooltip } = opts
  let drawer: { el: HTMLElement; shadows: ScrollShadowsHandle; restoreScroll: () => void } | null = null
  const remove = () => {
    drawer?.shadows.destroy()
    drawer?.el.remove()
    drawer = null
  }
  const open = (): HTMLElement => {
    // One that is still sliding out.
    remove()
    const node = renderDrawer(ctx, opts.items, opts.entityType)
    opts.main.appendChild(node)
    const shadows = bindScrollShadows(node)
    const restore = keepScroll(node, state, 'drawer', tooltip)
    const restoreScroll = () => {
      restore()
      // Not only with the scroll event, or they would fade in after every render.
      shadows.update()
    }
    drawer = { el: node, shadows, restoreScroll }
    return node
  }
  const slideOut = () => {
    if (!drawer) return
    const { el: node } = drawer
    tooltip.hide()
    closeEntityContextMenuIn(node)
    node.inert = true
    node.setAttribute(SLIDE_ATTR, 'out')
    // None with reduced motion.
    const animations = node.getAnimations?.() ?? []
    if (animations.length === 0) remove()
    else
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        if (drawer?.el === node) remove()
      })
  }
  if (state.unscheduledOpen) open()
  return {
    toggle: () => {
      state.unscheduledOpen = !state.unscheduledOpen
      delete state.scroll.drawer
      opts.button.setAttribute('aria-expanded', String(state.unscheduledOpen))
      if (state.unscheduledOpen) open().setAttribute(SLIDE_ATTR, 'in')
      else slideOut()
    },
    restoreScroll: () => drawer?.restoreScroll(),
    destroy: () => drawer?.shadows.destroy(),
  }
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

/** Calls `onMinute` now and every minute while `root` is shown, and `onNewDay` instead once `today` is over. */
export function startClock(
  root: HTMLElement,
  today: number,
  onMinute: (now: Date) => void,
  onNewDay: () => void
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const schedule = () => {
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000))
  }
  const tick = () => {
    if (!root.isConnected) return
    const now = new Date()
    if (toDayNumber(now) !== today) {
      onNewDay()
      return
    }
    onMinute(now)
    schedule()
  }
  onMinute(new Date())
  schedule()
  return () => clearTimeout(timer)
}

/** Runs `fn` now, or once the pane being built around `node` is in the document. */
export function onceAttached(node: HTMLElement, fn: () => void): void {
  if (node.isConnected) fn()
  else
    queueMicrotask(() => {
      if (node.isConnected) fn()
    })
}

/** What has keyboard focus in `container`; the returned function focuses its successor after a render. */
export function captureFocus(container: HTMLElement): (() => void) | null {
  const active = asHostElement(container.ownerDocument.activeElement)
  if (!active || !container.contains(active)) return null
  const focusFirst = (selector: string, isSuccessor: (node: HTMLElement) => boolean, control?: string) => {
    const next = Array.from(container.querySelectorAll<HTMLElement>(selector)).find(isSuccessor)
    const target = control ? next?.querySelector<HTMLElement>(control) : next
    target?.focus({ preventScroll: true })
  }
  const action = active.getAttribute(ACTION_ATTR)
  // The first one: the All-day strip's chevron comes before its `+N more` buttons, which expanding removes.
  if (action) return () => focusFirst(`[${ACTION_ATTR}]`, (node) => node.getAttribute(ACTION_ATTR) === action)
  const id = itemAt(active)?.item.id
  if (!id) return null
  const control = active.classList.contains('latm-cal-status') ? '.latm-cal-status' : '.latm-cal-title'
  return () => focusFirst('.latm-cal-item', (node) => itemAt(node)?.item.id === id, control)
}
