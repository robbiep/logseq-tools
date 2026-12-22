/**
 * Responsive property fit of Tasks and Projects List view rows (RED-14), for lists 460px wide or more (below
 * that the narrow layout hides every property, `TASK_LIST_NARROW_QUERY` in `styles.ts`).
 *
 * Rule (`planRowPropsFit`): the title and the row's property slots (`ui/rowProps.ts`) share the
 * room right of the status icon. The title is guaranteed `min(its natural width, 200px)`
 * (`ROW_TITLE_FLOOR_PX`): a short title only claims what it needs. Above that floor properties
 * win: they are drawn in full as long as the title keeps its floor, and whatever room is left
 * goes to the title, which ellipsizes. So a title is never given more than its floor at the
 * expense of a property, and with properties showing it gets more only when the row has room
 * to spare. When the floor would be violated, the properties give way strictly by position:
 *
 * 1. compress the rightmost slot, then the next one to its left, … : a slot whose full form can
 *    be cut short (`RowPropWidths.min`, e.g. the project name down to 10 characters) is first
 *    cut, only as far as needed (`shrunk`, an inline `max-width`), down to that width; if that
 *    is not enough it switches to its compact form; then the next slot to the left;
 * 2. then hide the rightmost slot, then the next one, … until the rest fit (or none is left).
 *
 * The first state in that sequence that fits is applied. Slots know nothing of property types,
 * so a future user-chosen order or set of properties needs no change here.
 *
 * Measuring (`bindRowPropsFit`): each row is measured once, the first time it is fitted, and
 * cached by element (rows are rebuilt, never mutated, when their task changes):
 *
 * - its fixed offset: the list width minus the room for title + properties (left controls,
 *   paddings, gaps, the progress pill, the comments button), read from the live layout;
 * - every slot's full, narrowest-cut and compact width (all drawn at once under
 *   `.latm-row-props-measuring`, the lazy variants built on demand) and the title's natural
 *   width (`scrollWidth`).
 *
 * Re-fits after that (list resize) are arithmetic plus attribute writes: `room = list width -
 * offset`, with no per-row layout reads. Only rows near the viewport are fitted (an
 * `IntersectionObserver` per list; rows rendered in view are fitted in the same frame, before
 * paint). One `ResizeObserver` per list re-fits visible rows when its width changes. Without
 * `ResizeObserver` / `IntersectionObserver` (jsdom) nothing binds and rows keep every property.
 */

import { TASK_LIST_NARROW_WIDTH_PX } from '../styles'
import { px } from './fitDom'
import {
  ensureCompactVariant,
  ensureShrinkVariant,
  hasCompactVariant,
  hasShrinkVariant,
  ROW_PROP_OPTIONAL_ATTR,
  rowPropertySlotsOf,
  rowPropFitState,
  setRowPropFitState,
  type RowPropFitState,
} from './rowProps'

/** Room the title always keeps before properties give way, px (less for a shorter title). */
export const ROW_TITLE_FLOOR_PX = 200
/** On a list whose rows are fitted: rows never wrap (styles.ts). */
export const ROW_PROPS_FIT_CLASS = 'latm-row-props-fit'
/** On a row while its variants are measured: every variant is drawn (styles.ts). */
export const ROW_PROPS_MEASURING_CLASS = 'latm-row-props-measuring'

/** Kept free of the measured room so sub-pixel rounding never pushes the row over. */
const ROOM_SLACK = 1
/** Rows this far outside the viewport are fitted ahead of being scrolled into view. */
const VIEWPORT_MARGIN_PX = 400

/**
 * Widths of one slot's renderings, px: `min` is the narrowest cut of the full form (`null` when it
 * cannot be cut short), `compact` the compact form (`null` when there is none).
 */
export interface RowPropWidths {
  full: number
  min?: number | null
  compact: number | null
  /** Hover-only placeholder: hidden before visible properties are compressed or hidden. */
  optional?: boolean
}

export interface RowPropsFitInput {
  /** Slots in display order (leftmost first). */
  items: readonly RowPropWidths[]
  /** Room for the title and the property cluster together, px. */
  available: number
  /** Gap between slots, px. */
  gap: number
  /** The title's natural (unclipped) width, px. */
  titleNatural: number
}

/** A slot's planned state and drawn width, px (0 when hidden). */
export interface RowPropPlan {
  state: RowPropFitState
  width: number
}

/** Width of the cluster drawn in `plans`. */
function clusterWidth(plans: readonly RowPropPlan[], gap: number): number {
  let width = 0
  let shown = 0
  for (const p of plans) {
    if (p.state === 'hidden') continue
    width += p.width
    shown += 1
  }
  return width + Math.max(0, shown - 1) * gap
}

/** Decides each slot's state and width (see the module comment). */
export function planRowPropsFit(input: RowPropsFitInput): RowPropPlan[] {
  const { items, gap } = input
  const budget = input.available - ROOM_SLACK - Math.min(Math.max(0, input.titleNatural), ROW_TITLE_FLOOR_PX)
  const plans: RowPropPlan[] = items.map((item) => ({ state: 'full', width: item.full }))
  const overflow = () => clusterWidth(plans, gap) - budget
  if (overflow() <= 0) return plans
  // 0. Hide hover-only placeholders first (rightmost first) so invisible controls never compress visible ones.
  for (let i = items.length - 1; i >= 0; i--) {
    if (!items[i].optional) continue
    plans[i] = { state: 'hidden', width: 0 }
    if (overflow() <= 0) return plans
  }
  // 1. Compress rightmost first: cut the full form down to its narrowest, then go compact.
  for (let i = items.length - 1; i >= 0; i--) {
    if (plans[i].state === 'hidden') continue
    const { full, compact } = items[i]
    const min = items[i].min ?? null
    if (min !== null && min < full) {
      plans[i] = { state: 'shrunk', width: Math.max(min, full - overflow()) }
      if (overflow() <= 0) return plans
    }
    if (compact !== null && compact < plans[i].width) {
      plans[i] = { state: 'compact', width: compact }
      if (overflow() <= 0) return plans
    }
  }
  // 2. Hide rightmost first.
  for (let i = items.length - 1; i >= 0; i--) {
    if (plans[i].state === 'hidden') continue
    plans[i] = { state: 'hidden', width: 0 }
    if (overflow() <= 0) return plans
  }
  return plans
}

/** What a measured row needs to re-fit, cached by row element. */
interface RowMetrics {
  /** List width minus the row's room for title + properties, px. */
  offset: number
  titleArea: HTMLElement
  /**
   * The title's natural width, px; `null` while it was being edited inline when measured (the
   * floor is assumed and the title is read again on later fits, e.g. after `Esc` restores it).
   */
  titleNatural: number | null
  slots: HTMLElement[]
  widths: RowPropWidths[]
}

export interface RowPropsFitter {
  /** Starts fitting a freshly rendered List row (fitted before paint when it is in view). */
  observe(row: HTMLElement): void
  /** Measures an observed row again after its left cluster was changed in place (comment count). */
  remeasure(row: HTMLElement): void
  /** Disconnects the observers and stops fitting. */
  destroy(): void
}

/** Natural width of the title in `titleArea`; `null` while an inline edit input replaces it. */
function titleNaturalOf(titleArea: HTMLElement): number | null {
  const titleEl = titleArea.querySelector<HTMLElement>(':scope > .latm-task-row-title')
  return titleEl ? titleEl.scrollWidth : null
}

/**
 * Applies `state` to `slot`, moving keyboard focus from a control the change hides to the same
 * control (`data-latm-row-action`) in the form now shown, so a re-fit (e.g. right after an
 * in-place row patch restored focus to the full form) never drops focus to `<body>`.
 */
function applySlotState(slot: HTMLElement, state: RowPropFitState, width: number): void {
  const active = slot.ownerDocument.activeElement as HTMLElement | null
  const focused = active && slot.contains(active) ? active : null
  setRowPropFitState(slot, state, state === 'shrunk' ? width : undefined)
  if (!focused || state === 'hidden') return
  const shown = slot.querySelector<HTMLElement>(
    `:scope > .latm-row-prop-${state === 'compact' ? 'compact' : 'full'}`
  )
  if (!shown || shown.contains(focused)) return
  const action = focused.getAttribute('data-latm-row-action')
  const target =
    (action ? shown.querySelector<HTMLElement>(`[data-latm-row-action="${action}"]`) : null) ??
    shown.querySelector<HTMLElement>('button:not([disabled])')
  target?.focus()
}

/**
 * Fits the property slots of `list`'s List rows (see the module comment); `null` when the
 * environment has no `ResizeObserver` / `IntersectionObserver`. The list's render owns the
 * returned fitter: it calls `observe` for each List row and `destroy` before re-rendering.
 */
export function bindRowPropsFit(list: HTMLElement): RowPropsFitter | null {
  const win = list.ownerDocument.defaultView
  const RO = win?.ResizeObserver
  const IO = win?.IntersectionObserver
  if (!win || typeof RO !== 'function' || typeof IO !== 'function') return null

  // Replaced (not cleared) when every cached width goes stale: a WeakMap cannot be iterated.
  let metrics = new WeakMap<HTMLElement, RowMetrics>()
  const visible = new Set<HTMLElement>()
  const pending = new Set<HTMLElement>()
  let frame: number | null = null
  let destroyed = false
  let lastWidth = -1

  const schedule = () => {
    if (frame !== null || destroyed) return
    frame = win.requestAnimationFrame(() => {
      frame = null
      fit()
    })
  }

  const measure = (rows: HTMLElement[], listWidth: number) => {
    type Read = { row: HTMLElement; slots: HTMLElement[]; titleArea: HTMLElement; available: number }
    const reads: Read[] = []
    let rowGap: number | null = null
    let leftGap: number | null = null
    let padRight: number | null = null
    // Read A: the room for title + properties in the current layout (the left controls never
    // shrink in a fitted list, so where the title starts does not depend on the cluster).
    for (const row of rows) {
      const left = row.querySelector<HTMLElement>(':scope > .latm-task-row-left')
      const titleArea = left?.querySelector<HTMLElement>(':scope > .latm-row-title-area')
      const cluster = row.querySelector<HTMLElement>(':scope > .latm-task-row-right')
      if (!left || !titleArea || !cluster) continue
      const rowRect = row.getBoundingClientRect()
      if (rowRect.width === 0) continue
      if (rowGap === null) {
        const rowStyle = win.getComputedStyle(row)
        rowGap = px(rowStyle.columnGap)
        padRight = px(rowStyle.paddingRight)
        leftGap = px(win.getComputedStyle(left).columnGap)
      }
      // What follows the title in the left cluster. The comments button takes its room even while
      // it is an invisible placeholder.
      let trailing = 0
      for (const el of left.querySelectorAll(':scope > :is(.latm-progress-pill, .latm-row-comments-btn)')) {
        trailing += el.getBoundingClientRect().width + (leftGap ?? 0)
      }
      const available =
        rowRect.right - (padRight ?? 0) - titleArea.getBoundingClientRect().left - (rowGap ?? 0) - trailing
      reads.push({ row, slots: rowPropertySlotsOf(cluster), titleArea, available })
    }
    // Write: draw every variant (compact ones built on first use).
    for (const r of reads) {
      for (const slot of r.slots) {
        ensureCompactVariant(slot)
        ensureShrinkVariant(slot)
      }
      r.row.classList.add(ROW_PROPS_MEASURING_CLASS)
    }
    // Read B: variant widths and the title's natural width.
    for (const r of reads) {
      const widths = r.slots.map((slot) => {
        const full = slot.querySelector<HTMLElement>(':scope > .latm-row-prop-full')
        const compact = hasCompactVariant(slot)
          ? slot.querySelector<HTMLElement>(':scope > .latm-row-prop-compact')
          : null
        const min = hasShrinkVariant(slot) ? slot.querySelector<HTMLElement>(':scope > .latm-row-prop-min') : null
        return {
          full: full ? full.getBoundingClientRect().width : 0,
          min: min ? min.getBoundingClientRect().width : null,
          compact: compact ? compact.getBoundingClientRect().width : null,
          optional: slot.hasAttribute(ROW_PROP_OPTIONAL_ATTR) || undefined,
        }
      })
      metrics.set(r.row, {
        offset: listWidth - r.available,
        titleArea: r.titleArea,
        titleNatural: titleNaturalOf(r.titleArea),
        slots: r.slots,
        widths,
      })
    }
    for (const r of reads) r.row.classList.remove(ROW_PROPS_MEASURING_CLASS)
  }

  /**
   * The rows of `rows` (freshly rendered, in document order) within `VIEWPORT_MARGIN_PX` of the
   * viewport: a binary search for the first one, then a walk while they stay in range, so a
   * full render of thousands of rows reads only the rects it needs. Rows out of order (a
   * patched row) that the search skips are still fitted by the `IntersectionObserver`.
   */
  const rowsNearViewport = (rows: HTMLElement[]): HTMLElement[] => {
    const top = -VIEWPORT_MARGIN_PX
    const bottom = win.innerHeight + VIEWPORT_MARGIN_PX
    let lo = 0
    let hi = rows.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (rows[mid].getBoundingClientRect().bottom < top) lo = mid + 1
      else hi = mid
    }
    const near: HTMLElement[] = []
    for (let i = lo; i < rows.length; i++) {
      const r = rows[i].getBoundingClientRect()
      if (r.top > bottom) break
      if (r.bottom >= top) near.push(rows[i])
    }
    return near
  }

  const fit = () => {
    if (destroyed || !list.isConnected) return
    const listWidth = list.getBoundingClientRect().width
    lastWidth = listWidth
    // Narrow lists hide every property (CSS, `TASK_LIST_NARROW_QUERY`); their rows are fitted
    // once the list widens. Same threshold and comparison as the narrow drag ghosts (`beginDrag`).
    if (listWidth < TASK_LIST_NARROW_WIDTH_PX) return
    const rows = new Set<HTMLElement>()
    for (const row of visible) {
      if (row.isConnected) {
        rows.add(row)
      } else {
        // Replaced by an in-place patch or a re-render: stop tracking the old element.
        visible.delete(row)
        io.unobserve(row)
      }
    }
    if (pending.size > 0) {
      for (const row of rowsNearViewport(Array.from(pending).filter((r) => r.isConnected))) rows.add(row)
      pending.clear()
    }
    const unmeasured = Array.from(rows).filter((row) => !metrics.has(row))
    if (unmeasured.length > 0) measure(unmeasured, listWidth)
    for (const row of rows) {
      const m = metrics.get(row)
      if (!m || m.slots.length === 0) continue
      if (m.titleNatural === null) m.titleNatural = titleNaturalOf(m.titleArea)
      const plans = planRowPropsFit({
        items: m.widths,
        available: listWidth - m.offset,
        gap: gapOf(row),
        titleNatural: m.titleNatural ?? ROW_TITLE_FLOOR_PX,
      })
      plans.forEach(({ state, width }, i) => {
        const slot = m.slots[i]
        if (state === 'shrunk' || rowPropFitState(slot) !== state) applySlotState(slot, state, width)
      })
    }
  }

  // The cluster gap, read once per list (every row shares the list's row styles).
  let clusterGap: number | null = null
  const gapOf = (row: HTMLElement) => {
    if (clusterGap === null) {
      const cluster = row.querySelector<HTMLElement>(':scope > .latm-task-row-right')
      clusterGap = cluster ? px(win.getComputedStyle(cluster).columnGap) : 0
    }
    return clusterGap
  }

  const ro = new RO((entries) => {
    const width = entries[entries.length - 1]?.contentRect.width ?? -1
    if (width !== lastWidth) schedule()
  })
  const io = new IO(
    (entries) => {
      let entered = false
      for (const entry of entries) {
        const row = entry.target as HTMLElement
        if (entry.isIntersecting) {
          if (!visible.has(row)) entered = true
          visible.add(row)
        } else {
          visible.delete(row)
        }
      }
      if (entered) schedule()
    },
    { rootMargin: `${VIEWPORT_MARGIN_PX}px 0px` }
  )
  ro.observe(list)
  list.classList.add(ROW_PROPS_FIT_CLASS)

  // Widths measured before web fonts load are stale: measure again once they have.
  void list.ownerDocument.fonts?.ready.then(() => {
    if (destroyed) return
    metrics = new WeakMap()
    schedule()
  })

  return {
    observe(row) {
      if (destroyed) return
      io.observe(row)
      pending.add(row)
      schedule()
    },
    remeasure(row) {
      // Rows out of view are measured when they next come near it. `visible` can lag behind.
      if (!metrics.delete(row)) return
      if (!visible.has(row)) pending.add(row)
      schedule()
    },
    destroy() {
      destroyed = true
      if (frame !== null) win.cancelAnimationFrame(frame)
      frame = null
      ro.disconnect()
      io.disconnect()
      visible.clear()
      pending.clear()
      list.classList.remove(ROW_PROPS_FIT_CLASS)
    },
  }
}
