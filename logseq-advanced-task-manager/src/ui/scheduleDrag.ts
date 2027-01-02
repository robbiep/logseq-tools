/**
 * Scheduling with the pointer on the Calendar and Timeline (T-21313): drag an item to move it, drag one
 * of its edges to resize it, drag it out of the Unscheduled drawer, and click or drag across empty
 * slots to create something there.
 *
 * `bindScheduleDrag(root, ctx, surface)` owns the gestures: threshold, `Escape` / `Cmd+K` /
 * `pointercancel`, edge auto-scroll, the tag at the pointer, and the click that follows a drag. The view
 * is its `ScheduleSurface`: it says which place is at the pointer and draws the range there. What dates
 * come out of it is `model/schedulePlan.ts`.
 *
 * A drop is one `updateTaskFields` / `updateProjectFields` call with the dates and, on a Timeline of
 * tasks, the swimlane's property: one Block 1 write, so one `Cmd+Z`. Only moving a task to another
 * project also writes its subtasks (`updateTaskFields` cascades).
 *
 * Selected slots stay marked behind the Create dialog and follow the dates picked in it, with the view
 * going to where they are. They are the `draft` of the view's session state, so a render shows them again.
 *
 * A render of the view ends the gesture (`destroy`). The Timeline also draws its canvas again while it
 * scrolls; the gesture goes on over that, so nothing here holds on to elements of the grid.
 */
import { dayRangeTitle, timedItemLabel } from '../model/calendarRange'
import {
  moveTargetAt,
  planScheduleMove,
  planScheduleResize,
  planSlotRange,
  resizeTargetAt,
  toProjectSchedulePatch,
  toTaskSchedulePatch,
  type MoveTarget,
} from '../model/schedulePlan'
import {
  classifySchedule,
  readSchedulePair,
  spanDays,
  type ScheduledSpan,
  type SchedulePair,
} from '../model/scheduleSpan'
import type {
  EntityRecord,
  EntityType,
  ProjectCreationDefaults,
  TaskCreationDefaults,
  TaskRecord,
} from '../model/types'
import { reportFailure } from '../reportFailure'
import type { CreateDialogHooks, UiContext } from './context'
import { entityDateRangeValues } from './dateRange'
import { asHostElement } from './dom'
import {
  DRAG_THRESHOLD_PX,
  findScrollContainer,
  isReorderActive,
  setDraggingActive,
  setPointerSession,
} from './dragReorder'
import { latestEntity } from './entityPropertyDialogs'
import { isSearchShortcut } from './hubSearchShortcut'
import { hasAnyActivePopover } from './popoverManager'
import type { Box } from './popoverPosition'
import type { ScheduleViewState } from './scheduleFrame'
import { el, itemAt, plainTitle, RESIZE_ATTR, type PlacedItem } from './scheduleItem'
import { escapeKeyTargets } from './selectionController'

/** On what `ScheduleSurface.showRange` adds to the grid, and on the cells it marks. */
export const RANGE_ATTR = 'data-latm-cal-drop'
/** On the root while dragging: `move`, `resize-hours`, `resize-days` or `slot`. */
const GESTURE_ATTR = 'data-latm-cal-dragging'
/** On the items being dragged, in every row they have a part in. */
const SOURCE_ATTR = 'data-latm-cal-drag-source'

/** Between the pointer and its tag, px (mirrored in `styles.ts`). */
const TAG_GAP_PX = 14

/** Auto-scroll zone at the edges of the grid, px, and its fastest speed, px per ms. */
const EDGE_PX = 40
const EDGE_SPEED = 0.6

/** A place on the grid: `at` with the pointer's own minutes, and the Timeline's lane there. */
export interface SchedulePoint {
  at: MoveTarget
  lane?: string | null
}

/** A range to show on the grid. */
export interface ScheduleRange {
  span: ScheduledSpan
  /** `09:15–10:15`; `''` for whole days. */
  time: string
  lane: string | null
  /** The dragged item, or `null` for selected slots. */
  item: PlacedItem | null
}

export interface ScheduleSurface {
  entityType: EntityType
  scroller: HTMLElement
  /** The place at a viewport position; `null` outside the grid, also under its pinned names. */
  pointAt(x: number, y: number): SchedulePoint | null
  /** The part of the scroller in which the grid shows, for auto-scroll. */
  viewport(): Box
  /** Whether a press on `target`, which is in no item or button, is one on an empty slot. */
  isSlot(target: HTMLElement): boolean
  /** Draws `range`; the last one is gone already. */
  showRange(range: ScheduleRange): void
  /** Goes to `day` if it isn't shown, which may render the view again. */
  showDay(day: number): void
  /** Scrolls to the range shown, where it isn't in view on its day. */
  scrollToRange?(range: ScheduleRange): void
  /** What a task takes over from the lane it is dropped in, besides its dates. */
  lanePatch?(task: TaskRecord, lane: string): Partial<Pick<TaskRecord, 'project' | 'status' | 'priority' | 'parentTask'>>
  /** What the Create dialog is pre-filled with besides the dates. */
  creationDefaults(lane: string | null): TaskCreationDefaults | ProjectCreationDefaults
}

export interface ScheduleDrag {
  /** Starts a gesture from a `pointerdown` in a list outside the root, showing the items of `day`. */
  pressIn(e: PointerEvent, opts: { day: number; onStart: () => void }): void
  /** The grid was drawn, again or scrolled: shows the gesture, or what is being created, on it. */
  refresh(): void
  destroy(): void
}

export const boxOf = (node: Element): Box => node.getBoundingClientRect()
export const isIn = (box: Box, x: number, y: number) =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom

type Gesture =
  | { kind: 'move'; item: PlacedItem }
  | { kind: 'resize'; item: PlacedItem; edge: 'start' | 'end' }
  | { kind: 'slot'; press: MoveTarget; lane: string | null }

const activeDrags = new WeakMap<Document, () => void>()

/** Per session state, the view that shows it now: a Create dialog outlives the render it was opened from. */
const draftViews = new WeakMap<
  ScheduleViewState,
  { show: () => void; goToDay: () => void; scroll: () => void; box: () => Box | null }
>()

/** Ends a gesture in progress in `doc` without writing anything. */
export function cancelScheduleDrag(doc: Document): void {
  activeDrags.get(doc)?.()
}

/** `Ctrl+Click` is a right-click on macOS. */
const isMainPress = (e: PointerEvent) => e.button === 0 && !e.ctrlKey

/** Keeps the click that ends a gesture from opening the item, whenever the button is released. */
function swallowNextClick(doc: Document, isReleased: boolean): void {
  const target = doc.defaultView ?? doc
  const onClick = (e: Event) => {
    e.preventDefault()
    e.stopPropagation()
    stop()
  }
  const stop = () => {
    target.removeEventListener('click', onClick, true)
    target.removeEventListener('pointerup', onRelease, true)
    target.removeEventListener('pointerdown', stop, true)
  }
  // The click comes right after the release, if at all.
  const onRelease = () => void setTimeout(stop, 0)
  target.addEventListener('click', onClick, true)
  target.addEventListener('pointerdown', stop, true)
  if (isReleased) onRelease()
  else target.addEventListener('pointerup', onRelease, true)
}

function rangeTitle(span: ScheduledSpan, time: string): string {
  const { startDay, endDay } = spanDays(span)
  const days = span.kind === 'timed' ? dayRangeTitle(startDay, startDay) : dayRangeTitle(startDay, endDay)
  return time ? `${days}, ${time}` : days
}

/** How fast to scroll at `pos` between `start` and `end`: -1 to 1, 0 away from the edges. */
function edgePull(pos: number, start: number, end: number): number {
  const zone = Math.min(EDGE_PX, (end - start) / 4)
  if (zone <= 0 || pos < start || pos > end) return 0
  if (pos < start + zone) return -(start + zone - pos) / zone
  return pos > end - zone ? (pos - (end - zone)) / zone : 0
}

/** Binds the gestures on `root`, the whole view with its Unscheduled drawer, for one render. */
export function bindScheduleDrag(
  root: HTMLElement,
  ctx: UiContext,
  state: ScheduleViewState,
  surface: ScheduleSurface
): ScheduleDrag {
  const { doc, store } = ctx
  const win = doc.defaultView ?? window
  /** The gesture in progress, from the press on. */
  let session: { itemId: string | null; update: () => void; cancel: () => void } | null = null
  /** Counts gestures, so that a finished write leaves the next one's range alone. */
  let gestures = 0

  const clearRange = () => {
    for (const node of Array.from(root.querySelectorAll<HTMLElement>(`[${RANGE_ATTR}]`))) {
      if (node.getAttribute(RANGE_ATTR) === 'range') node.remove()
      else node.removeAttribute(RANGE_ATTR)
    }
  }
  const draftRange = (): ScheduleRange | null => {
    const { draft } = state
    const span = draft && classifySchedule(draft.pair)
    if (!span || span.kind === 'unscheduled') return null
    return { span, time: timedItemLabel(draft.pair, span), lane: draft.lane, item: null }
  }
  /** Leaves only what is being created on the grid, if anything. */
  const showDraft = () => {
    clearRange()
    const range = draftRange()
    if (range) surface.showRange(range)
  }
  const draftView = {
    show: showDraft,
    goToDay: () => {
      const range = draftRange()
      if (range) surface.showDay(spanDays(range.span).startDay)
    },
    scroll: () => {
      const range = draftRange()
      if (range) surface.scrollToRange?.(range)
    },
    /** Where it shows, without what is scrolled away. */
    box: () => {
      const own = boxOf(surface.scroller)
      const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }
      for (const node of Array.from(root.querySelectorAll(`[${RANGE_ATTR}]`))) {
        const { left, top, right, bottom } = boxOf(node)
        if (right <= own.left || left >= own.right || bottom <= own.top || top >= own.bottom) continue
        box.left = Math.min(box.left, Math.max(left, own.left))
        box.top = Math.min(box.top, Math.max(top, own.top))
        box.right = Math.max(box.right, Math.min(right, own.right))
        box.bottom = Math.max(box.bottom, Math.min(bottom, own.bottom))
      }
      return box.right > box.left && box.bottom > box.top ? box : null
    },
  }
  draftViews.set(state, draftView)
  const markSource = (id: string | null) => {
    for (const node of Array.from(root.querySelectorAll<HTMLElement>('.latm-cal-item'))) {
      node.toggleAttribute(SOURCE_ATTR, id !== null && itemAt(node)?.item.id === id)
    }
  }

  const start = (
    e: PointerEvent,
    gesture: Gesture,
    press: MoveTarget | null,
    onStart?: () => void
  ) => {
    cancelScheduleDrag(doc)
    const token = ++gestures
    const epoch = store.graphEpoch
    const pointerId = typeof e.pointerId === 'number' ? e.pointerId : null
    const item = gesture.kind === 'slot' ? null : gesture.item
    let x = e.clientX
    let y = e.clientY
    let dragging = false
    let tag: HTMLElement | null = null
    let frame: number | null = null
    let lastFrame = 0
    let isStale = false
    // Coming from the drawer, the pointer crosses an edge that must not scroll the grid away.
    let canScroll = isIn(surface.viewport(), x, y)
    /** What a drop now would write or create; `null` when it would do nothing. */
    let result: { pair: SchedulePair; lane: string | null } | null = null

    /** The dates and lane at the pointer; `null` where nothing can be dropped, `undefined` to keep the last. */
    const resolve = (): { pair: SchedulePair; lane: string | null } | null | undefined => {
      const point = surface.pointAt(x, y)
      if (gesture.kind === 'move') {
        if (!point) return null
        const { pair } = gesture.item
        const plan = planScheduleMove(pair, moveTargetAt(pair, press, point.at))
        return { pair: plan ?? pair, lane: point.lane ?? null }
      }
      if (!point) return undefined
      if (gesture.kind === 'slot') {
        // Not on the hours, for a press there: keeps what is selected.
        if (gesture.press.grid === 'hours' && point.at.grid !== 'hours') return undefined
        return { pair: planSlotRange(gesture.press, point.at), lane: gesture.lane }
      }
      const { pair } = gesture.item
      const target = press && resizeTargetAt(pair, gesture.edge, press, point.at)
      if (!target) return undefined
      return { pair: planScheduleResize(pair, gesture.edge, target) ?? pair, lane: null }
    }

    const show = () => {
      clearRange()
      const span = result && classifySchedule(result.pair)
      const isShown = span && span.kind !== 'unscheduled'
      const time = isShown ? timedItemLabel(result!.pair, span) : ''
      if (isShown) surface.showRange({ span, time, lane: result!.lane, item })
      if (!tag) return
      tag.toggleAttribute('data-latm-cal-no-drop', !isShown)
      tag.lastElementChild!.textContent = isShown ? rangeTitle(span, time) : ''
      // Not out of the window at its right edge.
      tag.style.translate = `${Math.min(x, win.innerWidth - tag.offsetWidth - 2 * TAG_GAP_PX)}px ${y}px`
    }
    const update = () => {
      isStale = false
      const next = resolve()
      if (next !== undefined) result = next
      show()
    }

    const step = (now: number) => {
      frame = win.requestAnimationFrame(step)
      const elapsed = lastFrame ? Math.min(48, now - lastFrame) : 0
      lastFrame = now
      const box = surface.viewport()
      const { scroller } = surface
      // A view at its full height scrolls with the page.
      const vertical = findScrollContainer(doc, win, scroller.firstElementChild as HTMLElement | null ?? scroller)
      const isOwn = vertical === scroller
      const top = isOwn ? box.top : 0
      const bottom = isOwn ? box.bottom : win.innerHeight
      const inside = isIn(box, x, y)
      const pullY = inside ? edgePull(y, top, bottom) : 0
      const pullX = inside ? edgePull(x, box.left, box.right) : 0
      if (!canScroll) canScroll = inside && pullX === 0 && pullY === 0
      else {
        if (pullY && vertical) vertical.scrollTop += pullY * EDGE_SPEED * elapsed
        if (pullX) scroller.scrollLeft += pullX * EDGE_SPEED * elapsed
      }
      if (isStale) update()
    }
    const onScroll = () => {
      isStale = true
    }

    const begin = () => {
      dragging = true
      setDraggingActive(doc, true)
      root.setAttribute(
        GESTURE_ATTR,
        gesture.kind === 'resize' ? `resize-${press?.grid === 'hours' ? 'hours' : 'days'}` : gesture.kind
      )
      if (pointerId !== null) {
        try {
          root.setPointerCapture?.(pointerId)
        } catch {
          // The pointer is gone already, or a synthetic one.
        }
      }
      if (item) {
        markSource(item.id)
        tag = el(doc, 'div', 'latm-cal-drag-tag forbid-edit')
        tag.setAttribute('data-latm-mount', 'schedule-drag')
        tag.setAttribute('aria-hidden', 'true')
        tag.append(
          el(doc, 'span', 'latm-truncate', `${item.entity.ticketId} ${plainTitle(item.entity.title)}`),
          el(doc, 'span', 'latm-tabular-nums latm-cal-drag-when')
        )
        doc.body.appendChild(tag)
      }
      doc.addEventListener('scroll', onScroll, true)
      if (typeof win.requestAnimationFrame === 'function') frame = win.requestAnimationFrame(step)
      onStart?.()
    }

    const isOther = (ev: PointerEvent) =>
      pointerId !== null && typeof ev.pointerId === 'number' && ev.pointerId !== pointerId
    const onMove = (ev: PointerEvent) => {
      if (isOther(ev)) return
      const from = { x: e.clientX, y: e.clientY }
      if (!dragging && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_THRESHOLD_PX) return
      ev.preventDefault()
      x = ev.clientX
      y = ev.clientY
      if (!dragging) begin()
      update()
    }
    const onUp = (ev: PointerEvent) => {
      if (isOther(ev)) return
      if (dragging) {
        x = ev.clientX
        y = ev.clientY
        update()
      }
      const drop = result
      const wasDragging = dragging
      end()
      // A press without a drag on an item is a click on it.
      if (!wasDragging && item) return
      swallowNextClick(doc, true)
      if (drop) commit(drop)
      else finish()
    }
    const onCancel = (ev: PointerEvent) => {
      // No release follows a `pointercancel`.
      if (!isOther(ev)) cancel(ev.type === 'pointercancel')
    }
    const onKey = (ev: Event) => {
      const key = ev as KeyboardEvent
      if (key.key === 'Escape') {
        key.preventDefault()
        key.stopPropagation()
        cancel()
      } else if (isSearchShortcut(doc, key)) cancel()
    }
    const keyTargets = escapeKeyTargets(doc)

    const end = () => {
      if (session !== current) return
      session = null
      activeDrags.delete(doc)
      setPointerSession(doc, false)
      doc.removeEventListener('pointermove', onMove, true)
      doc.removeEventListener('pointerup', onUp, true)
      doc.removeEventListener('pointercancel', onCancel, true)
      doc.removeEventListener('scroll', onScroll, true)
      root.removeEventListener('lostpointercapture', onCancel)
      for (const target of keyTargets) target.removeEventListener('keydown', onKey, true)
      if (frame !== null) win.cancelAnimationFrame(frame)
      if (dragging) setDraggingActive(doc, false)
      root.removeAttribute(GESTURE_ATTR)
      tag?.remove()
      if (pointerId !== null && root.hasPointerCapture?.(pointerId)) root.releasePointerCapture(pointerId)
    }
    /** Takes the range off the grid, unless another gesture has one there by now. */
    const finish = () => {
      if (gestures !== token) return
      showDraft()
      markSource(null)
    }
    const cancel = (isReleased = false) => {
      const swallow = dragging || !item
      end()
      finish()
      if (swallow) swallowNextClick(doc, isReleased)
    }
    const commit = ({ pair, lane }: { pair: SchedulePair; lane: string | null }) => {
      if (store.graphEpoch !== epoch) {
        finish()
        return
      }
      if (gesture.kind === 'slot') {
        create(pair, lane)
        return
      }
      const work = write(gesture.item, pair, gesture.kind === 'move' ? lane : null)
      // Until the view shows the new dates, so that the item doesn't jump back in between.
      if (work) void work.then(finish)
      else finish()
    }

    const current = { itemId: item?.id ?? null, update, cancel }
    session = current
    activeDrags.set(doc, cancel)
    setPointerSession(doc, true)
    doc.addEventListener('pointermove', onMove, true)
    doc.addEventListener('pointerup', onUp, true)
    doc.addEventListener('pointercancel', onCancel, true)
    root.addEventListener('lostpointercapture', onCancel)
    for (const target of keyTargets) target.addEventListener('keydown', onKey, true)
    if (gesture.kind === 'slot') {
      // A press alone selects a slot already.
      result = { pair: planSlotRange(gesture.press, null), lane: gesture.lane }
      show()
    }
  }

  /** Writes the new dates and lane of `item`; `null` when nothing changed. Failures are reported. */
  const write = (item: PlacedItem, pair: SchedulePair, lane: string | null): Promise<void> | null => {
    const entity: EntityRecord = latestEntity(ctx, item.entity)
    const { first, second } = entityDateRangeValues(entity)
    // The dates as they are now decide what is left alone.
    const original = readSchedulePair(first, second, new Date(), store.dateFormat)
    const isMoved = pair !== item.pair
    let work: Promise<void>
    if (entity.entityType === 'task') {
      const patch = {
        ...(isMoved ? toTaskSchedulePatch(pair, original, store.dateFormat) : {}),
        ...(lane !== null ? surface.lanePatch?.(entity, lane) : {}),
      }
      if (Object.values(patch).every((value) => value === undefined)) return null
      work = ctx.mutations.updateTaskFields(entity.originalName, patch)
    } else {
      if (!isMoved) return null
      work = ctx.mutations.updateProjectFields(
        entity.originalName,
        toProjectSchedulePatch(pair, original, store.dateFormat)
      )
    }
    reportFailure(ctx, work)
    return work.catch(() => undefined)
  }

  /** Opens the Create dialog with the selected dates over the view's own defaults; they stay marked until it closes. */
  const create = (pair: SchedulePair, lane: string | null) => {
    const none: SchedulePair = { first: null, second: null }
    const draft = { pair, lane }
    state.draft = draft
    showDraft()
    const hooks: CreateDialogHooks = {
      slot: () => draftViews.get(state)?.box() ?? null,
      onDatesChange: ({ first, second }) => {
        // Of a dialog that another one replaced.
        if (state.draft !== draft) return
        draft.pair = readSchedulePair(first, second, new Date(), store.dateFormat)
        draftViews.get(state)?.show()
        draftViews.get(state)?.goToDay()
        // Looked up again: going to another day may have rendered the view.
        draftViews.get(state)?.scroll()
      },
      onClose: () => {
        if (state.draft !== draft) return
        state.draft = null
        draftViews.get(state)?.show()
      },
    }
    const defaults = surface.creationDefaults(lane)
    if (surface.entityType === 'task') {
      ctx.openCreateTaskModal({ ...defaults, ...toTaskSchedulePatch(pair, none, store.dateFormat), ...hooks })
    } else {
      ctx.openCreateProjectModal({ ...defaults, ...toProjectSchedulePatch(pair, none, store.dateFormat), ...hooks })
    }
  }

  /** The gesture a press starts, if any. */
  const press = (e: PointerEvent, from: MoveTarget | null, onStart?: () => void) => {
    if (!isMainPress(e) || isReorderActive(doc)) return
    const target = asHostElement(e.target)
    if (!target) return
    const found = itemAt(target)
    if (found) {
      const edge = target.closest(`[${RESIZE_ATTR}]`)?.getAttribute(RESIZE_ATTR) as 'start' | 'end' | undefined
      const { item } = found
      if (!edge) start(e, { kind: 'move', item }, from, onStart)
      else if (from) start(e, { kind: 'resize', item, edge }, from, onStart)
      return
    }
    // While a popover is open, a press next to it only closes it.
    if (target.closest('button') || !surface.isSlot(target) || hasAnyActivePopover()) return
    const point = surface.pointAt(e.clientX, e.clientY)
    if (point) start(e, { kind: 'slot', press: point.at, lane: point.lane ?? null }, null)
  }

  const onPointerDown = (e: PointerEvent) => {
    press(e, surface.pointAt(e.clientX, e.clientY)?.at ?? null)
  }
  // Dragging over empty slots must not select the text around them.
  const onMouseDown = (e: MouseEvent) => {
    if (session) e.preventDefault()
  }
  root.addEventListener('pointerdown', onPointerDown)
  root.addEventListener('mousedown', onMouseDown)

  return {
    pressIn: (e, { day, onStart }) => press(e, { grid: 'days', day }, onStart),
    refresh: () => {
      if (!session) {
        if (state.draft) showDraft()
        return
      }
      if (!root.hasAttribute(GESTURE_ATTR)) return
      markSource(session.itemId)
      session.update()
    },
    destroy: () => {
      session?.cancel()
      if (draftViews.get(state) === draftView) draftViews.delete(state)
      root.removeEventListener('pointerdown', onPointerDown)
      root.removeEventListener('mousedown', onMouseDown)
    },
  }
}
