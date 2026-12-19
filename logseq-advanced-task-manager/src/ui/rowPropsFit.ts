/**
 * Responsive property fit of Tasks List view rows (RED-14), for lists 460px wide or more (below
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
 * 1. compress the rightmost slot, then the next one to its left, … until every slot that has a
 *    compact form is compact;
 * 2. then hide the rightmost slot, then the next one, … until the rest fit (or none is left).
 *
 * The first state in that sequence that fits is applied. Slots know nothing of property types,
 * so a future user-chosen order or set of properties needs no change here.
 *
 * Measuring (`bindRowPropsFit`): each row is measured once, the first time it is fitted, and
 * cached by element (rows are rebuilt, never mutated, when their task changes):
 *
 * - its fixed offset: the list width minus the room for title + properties (left controls,
 *   paddings, gaps, the subtask progress pill), read from the live layout;
 * - every slot's full and compact width (both drawn at once under `.latm-row-props-measuring`,
 *   the compact variant built on demand) and the title's natural width (`scrollWidth`).
 *
 * Re-fits after that (list resize) are arithmetic plus attribute writes: `room = list width -
 * offset`, with no per-row layout reads. Only rows near the viewport are fitted (an
 * `IntersectionObserver` per list; rows rendered in view are fitted in the same frame, before
 * paint). One `ResizeObserver` per list re-fits visible rows when its width changes. Without
 * `ResizeObserver` / `IntersectionObserver` (jsdom) nothing binds and rows keep every property.
 */

import {
  ensureCompactVariant,
  hasCompactVariant,
  rowPropertySlotsOf,
  rowPropFitState,
  setRowPropFitState,
  type RowPropFitState,
} from './rowProps'

/** Room the title always keeps before properties give way, px (less for a shorter title). */
export const ROW_TITLE_FLOOR_PX = 200
/** Lists narrower than this use the narrow layout (no properties); kept in step with styles.ts. */
export const TASK_LIST_NARROW_MAX_PX = 460
/** On a list whose rows are fitted: rows never wrap (styles.ts). */
export const ROW_PROPS_FIT_CLASS = 'latm-row-props-fit'
/** On a row while its variants are measured: every variant is drawn (styles.ts). */
export const ROW_PROPS_MEASURING_CLASS = 'latm-row-props-measuring'

/** Kept free of the measured room so sub-pixel rounding never pushes the row over. */
const ROOM_SLACK = 1
/** Rows this far outside the viewport are fitted ahead of being scrolled into view. */
const VIEWPORT_MARGIN_PX = 400

/** Widths of one slot's renderings, px; `compact` is `null` when the slot has no compact form. */
export interface RowPropWidths {
  full: number
  compact: number | null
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

/** Width of the cluster drawn in `states`. */
function clusterWidth(items: readonly RowPropWidths[], states: readonly RowPropFitState[], gap: number): number {
  let width = 0
  let shown = 0
  states.forEach((state, i) => {
    if (state === 'hidden') return
    const item = items[i]
    width += state === 'compact' && item.compact !== null ? item.compact : item.full
    shown += 1
  })
  return width + Math.max(0, shown - 1) * gap
}

/** Decides each slot's state (see the module comment). */
export function planRowPropsFit(input: RowPropsFitInput): RowPropFitState[] {
  const { items, gap } = input
  const budget = input.available - ROOM_SLACK - Math.min(Math.max(0, input.titleNatural), ROW_TITLE_FLOOR_PX)
  const states: RowPropFitState[] = items.map(() => 'full')
  const fits = () => clusterWidth(items, states, gap) <= budget
  if (fits()) return states
  for (let i = items.length - 1; i >= 0; i--) {
    const compact = items[i].compact
    if (compact === null || compact >= items[i].full) continue
    states[i] = 'compact'
    if (fits()) return states
  }
  for (let i = items.length - 1; i >= 0; i--) {
    states[i] = 'hidden'
    if (fits()) return states
  }
  return states
}

/** What a measured row needs to re-fit, cached by row element. */
interface RowMetrics {
  /** List width minus the row's room for title + properties, px. */
  offset: number
  titleNatural: number
  slots: HTMLElement[]
  widths: RowPropWidths[]
}

export interface RowPropsFitter {
  /** Starts fitting a freshly rendered List row (fitted before paint when it is in view). */
  observe(row: HTMLElement): void
  /** Disconnects the observers and stops fitting. */
  destroy(): void
}

const px = (v: string | null | undefined) => {
  const n = Number.parseFloat(v ?? '')
  return Number.isFinite(n) ? n : 0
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
    type Read = { row: HTMLElement; slots: HTMLElement[]; titleEl: HTMLElement; available: number }
    const reads: Read[] = []
    let rowGap: number | null = null
    let leftGap: number | null = null
    let padRight: number | null = null
    // Read A: the room for title + properties in the current layout (the left controls never
    // shrink in a fitted list, so where the title starts does not depend on the cluster).
    for (const row of rows) {
      const left = row.querySelector<HTMLElement>(':scope > .latm-task-row-left')
      const titleArea = left?.querySelector<HTMLElement>(':scope > .latm-row-title-area')
      const titleEl = titleArea?.querySelector<HTMLElement>(':scope > .latm-task-row-title')
      const cluster = row.querySelector<HTMLElement>(':scope > .latm-task-row-right')
      // No title while it is being edited inline: measured once the row is rebuilt.
      if (!left || !titleArea || !titleEl || !cluster) continue
      const rowRect = row.getBoundingClientRect()
      if (rowRect.width === 0) continue
      if (rowGap === null) {
        const rowStyle = win.getComputedStyle(row)
        rowGap = px(rowStyle.columnGap)
        padRight = px(rowStyle.paddingRight)
        leftGap = px(win.getComputedStyle(left).columnGap)
      }
      const prog = left.querySelector<HTMLElement>(':scope > .latm-progress-pill')
      const progExtra = prog ? prog.getBoundingClientRect().width + (leftGap ?? 0) : 0
      const available =
        rowRect.right - (padRight ?? 0) - titleArea.getBoundingClientRect().left - (rowGap ?? 0) - progExtra
      reads.push({ row, slots: rowPropertySlotsOf(cluster), titleEl, available })
    }
    // Write: draw every variant (compact ones built on first use).
    for (const r of reads) {
      for (const slot of r.slots) ensureCompactVariant(slot)
      r.row.classList.add(ROW_PROPS_MEASURING_CLASS)
    }
    // Read B: variant widths and the title's natural width.
    for (const r of reads) {
      const widths = r.slots.map((slot) => {
        const full = slot.querySelector<HTMLElement>(':scope > .latm-row-prop-full')
        const compact = hasCompactVariant(slot)
          ? slot.querySelector<HTMLElement>(':scope > .latm-row-prop-compact')
          : null
        return {
          full: full ? full.getBoundingClientRect().width : 0,
          compact: compact ? compact.getBoundingClientRect().width : null,
        }
      })
      metrics.set(r.row, {
        offset: listWidth - r.available,
        titleNatural: r.titleEl.scrollWidth,
        slots: r.slots,
        widths,
      })
    }
    for (const r of reads) r.row.classList.remove(ROW_PROPS_MEASURING_CLASS)
  }

  const fit = () => {
    if (destroyed || !list.isConnected) return
    const listWidth = list.getBoundingClientRect().width
    lastWidth = listWidth
    // Narrow lists hide every property (CSS); their rows are fitted once the list widens.
    if (listWidth < TASK_LIST_NARROW_MAX_PX) return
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
      const top = -VIEWPORT_MARGIN_PX
      const bottom = win.innerHeight + VIEWPORT_MARGIN_PX
      for (const row of pending) {
        if (!row.isConnected) continue
        const r = row.getBoundingClientRect()
        if (r.bottom >= top && r.top <= bottom) rows.add(row)
      }
      pending.clear()
    }
    const unmeasured = Array.from(rows).filter((row) => !metrics.has(row))
    if (unmeasured.length > 0) measure(unmeasured, listWidth)
    for (const row of rows) {
      const m = metrics.get(row)
      if (!m || m.slots.length === 0) continue
      const states = planRowPropsFit({
        items: m.widths,
        available: listWidth - m.offset,
        gap: gapOf(row),
        titleNatural: m.titleNatural,
      })
      states.forEach((state, i) => {
        if (rowPropFitState(m.slots[i]) !== state) setRowPropFitState(m.slots[i], state)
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
