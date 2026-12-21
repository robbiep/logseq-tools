/**
 * Responsive single-row fit of the Properties table's multi-item rows (`Labels`, `select`,
 * `multi-select`, `page-link`; `ui/entityPropertiesTable.ts`) in every detail page layout.
 *
 * Each row is one line that never wraps and fills its value cell. The rule is `fitLabelPills`
 * (`ui/labelFit.ts`) with `minChars = PROPS_FIT_MIN_CHARS`: items are shown whole, in order, while
 * they fit; the first that doesn't is cut with `…` when enough of it fits, else it and the rest go
 * into `+M`. The first item is always shown, so a row is never `+M` alone.
 *
 * DOM contract (`createPropsFitRow`): the container carries `PROPS_FIT_ATTR` and `latm-props-fit`,
 * every item `PROPS_FIT_ITEM_ATTR`, and a row of 2+ items ends with the `+M` badge
 * (`PROPS_FIT_MORE_ATTR`, `display: none` while nothing is hidden). A single-item row has no badge
 * and is not measured: CSS alone cuts it. The fit only hides items and marks the last shown one
 * `PROPS_FIT_SHRINK_CLASS`, so a small measuring error only moves the `…`. Before the first fit
 * (detached, jsdom) every item is shown and the row clips.
 *
 * Sizes are read from the live DOM, so the CSS stays the one source of truth: the room is the value
 * cell's content width, which its row's grid sets, never its content.
 *
 * Lifecycle: `bindPropsTableFit(table)`, called on each (re-)render, watches the first fitted row's
 * value cell with ONE `ResizeObserver`, standing for all of them. The cells share a width only
 * because every row has the same `--latm-props-label-width`, gap and padding: a row variant that
 * changes one of those needs its own observed cell. Hosts call `destroyPropsTableFitsIn(root)`
 * before re-rendering or unmounting the DOM holding a table; as a backstop the observer disconnects
 * itself when it fires after its table left the document.
 */

import { chromeOf, describeMoreBadge, measurerForStyle, observeElementResize, px, type MoreBadgeSpec } from './fitDom'
import { fitLabelPills, onLabelFontsLoaded, type LabelFit, type LabelTextMeasurer } from './labelFit'

/** Fewest characters of a cut-short item worth showing in a Properties table row. */
export const PROPS_FIT_MIN_CHARS = 10

/** On a fitted row container; its value names the row kind (`labels`, `select`, `page-link`...). */
export const PROPS_FIT_ATTR = 'data-latm-props-fit'
/** On every item of a fitted row. */
export const PROPS_FIT_ITEM_ATTR = 'data-latm-props-fit-item'
/** On the `+M` badge of a fitted row. */
export const PROPS_FIT_MORE_ATTR = 'data-latm-props-fit-more'
/** On the last shown item: CSS lets it shrink with an ellipsis. */
export const PROPS_FIT_SHRINK_CLASS = 'latm-props-fit-shrink'
/** Class of a fitted row container (single line, clipped; see `styles.ts`). */
export const PROPS_FIT_CLASS = 'latm-props-fit'

/** Gap between items when the container's `column-gap` can't be read, px (`.latm-props-fit`). */
const FALLBACK_GAP = 4
/** Font size used when the computed style gives none (e.g. jsdom), px. */
const FALLBACK_FONT_SIZE = 12
/** Kept free of the measured room so sub-pixel rounding never clips the badge. */
const ROOM_SLACK = 1

/** Live layout a row is fitted to, px. */
export interface PropsRowLayout {
  /** Content width of the row's value cell. */
  available: number
  /** Gap between items and before `+M`. */
  gap: number
  /** An item's horizontal padding + border. */
  itemChrome: number
  /** The `+M` badge's horizontal padding + border. */
  badgeChrome: number
}

/**
 * Decides how many of `texts` a row shows (see the module comment). `measure` measures the
 * items' text, `measureBadge` (default `measure`) the badge's.
 */
export function planPropsRowFit(
  texts: readonly string[],
  measure: LabelTextMeasurer,
  layout: PropsRowLayout,
  measureBadge: LabelTextMeasurer = measure
): LabelFit {
  return fitLabelPills(texts, measure, {
    available: Math.max(0, layout.available - ROOM_SLACK),
    gap: layout.gap,
    pillChrome: layout.itemChrome,
    badgeChrome: layout.badgeChrome,
    minChars: PROPS_FIT_MIN_CHARS,
    measureBadge,
  })
}

/** What a fitted row needs to re-fit itself, kept per row container. */
interface PropsFitRowState {
  items: HTMLElement[]
  /** Text shown by each item (what is measured). */
  texts: string[]
  /** What each item stands for in the `+M` badge's tooltip / `aria-label`. */
  names: string[]
  badge: HTMLElement
  badgeSpec: PropsMoreBadgeSpec
  /** Last applied `shown` (skips DOM writes when a resize changes nothing). */
  applied: number | null
}

const rowStates = new WeakMap<HTMLElement, PropsFitRowState>()

/** How a row's `+M` badge (a `<span>`: clicks bubble to the row) describes the hidden items. */
export interface PropsMoreBadgeSpec extends MoreBadgeSpec {
  /** Classes besides `latm-progress-pill latm-labels-more-btn forbid-edit`. */
  extraClass?: string
}

export interface PropsFitRowOptions {
  /** Row kind, the value of `PROPS_FIT_ATTR`. */
  kind: string
  items: HTMLElement[]
  texts: string[]
  /** Defaults to `texts`. */
  names?: string[]
  /** The `+M` badge, built here (2+ items only) and kept in the row (hidden while nothing is hidden). */
  badge: PropsMoreBadgeSpec
}

/**
 * Turns `container` into a fitted row holding `items` then `badge` (see the module comment).
 * Every item is shown, the last one shrinkable, until the first fit; a row of one item stays so.
 */
export function createPropsFitRow<T extends HTMLElement>(container: T, opts: PropsFitRowOptions): T {
  const { items } = opts
  container.classList.add(PROPS_FIT_CLASS)
  container.setAttribute(PROPS_FIT_ATTR, opts.kind)
  for (const item of items) item.setAttribute(PROPS_FIT_ITEM_ATTR, '')
  items[items.length - 1]?.classList.add(PROPS_FIT_SHRINK_CLASS)
  container.append(...items)
  if (items.length <= 1) return container
  const badge = container.ownerDocument.createElement('span')
  badge.className = `latm-progress-pill latm-labels-more-btn${opts.badge.extraClass ? ` ${opts.badge.extraClass}` : ''} forbid-edit`
  badge.setAttribute(PROPS_FIT_MORE_ATTR, '')
  badge.style.display = 'none'
  container.append(badge)
  rowStates.set(container, {
    items,
    texts: opts.texts,
    names: opts.names ?? opts.texts,
    badge,
    badgeSpec: opts.badge,
    applied: null,
  })
  return container
}

/** The value cell a row is fitted to (its width comes from its row's grid, not its content). */
const cellOf = (container: HTMLElement): HTMLElement =>
  container.closest<HTMLElement>('.latm-props-value') ?? container

/**
 * How many items of a row fit its value cell now; only reads the DOM. `null` while the row is
 * detached, hidden or not laid out (zero width), or holds a single item (nothing to fit).
 */
function measurePropsRow(container: HTMLElement): number | null {
  const state = rowStates.get(container)
  const win = container.ownerDocument.defaultView
  if (!state || !win || !container.isConnected) return null
  const cell = cellOf(container)
  const available = cell.getBoundingClientRect().width - chromeOf(win.getComputedStyle(cell))
  if (available <= 0) return null
  const doc = container.ownerDocument
  const itemStyle = win.getComputedStyle(state.items[0]!)
  const badgeStyle = win.getComputedStyle(state.badge)
  const gapValue = win.getComputedStyle(container).columnGap
  const layout: PropsRowLayout = {
    available,
    gap: gapValue && gapValue !== 'normal' ? px(gapValue) : FALLBACK_GAP,
    itemChrome: chromeOf(itemStyle),
    badgeChrome: chromeOf(badgeStyle),
  }
  return planPropsRowFit(
    state.texts,
    measurerForStyle(doc, itemStyle, FALLBACK_FONT_SIZE),
    layout,
    measurerForStyle(doc, badgeStyle, FALLBACK_FONT_SIZE)
  ).shown
}

/**
 * Fits `rows` to their value cells now (see the module comment): every row is measured before any
 * is changed, so the whole pass costs one reflow. Rows that can't be measured stay as they are.
 */
export function fitPropsRows(rows: readonly HTMLElement[]): void {
  const shown = rows.map(measurePropsRow)
  rows.forEach((row, i) => {
    const count = shown[i]
    if (count !== null && count !== undefined) applyPropsRowFit(row, count)
  })
}

/** Fits one row (`fitPropsRows`). */
export function fitPropsRow(container: HTMLElement): void {
  fitPropsRows([container])
}

/** Shows the first `shown` items of a fitted row and counts the rest in its `+M` badge. */
export function applyPropsRowFit(container: HTMLElement, shown: number): void {
  const state = rowStates.get(container)
  if (!state || state.applied === shown) return
  state.applied = shown
  state.items.forEach((item, i) => {
    item.style.display = i < shown ? '' : 'none'
    item.classList.toggle(PROPS_FIT_SHRINK_CLASS, i === shown - 1)
  })
  const hidden = state.names.slice(shown)
  state.badge.style.display = hidden.length > 0 ? '' : 'none'
  if (hidden.length > 0) describeMoreBadge(state.badge, hidden, state.badgeSpec)
}

/** Disconnects each table's fit observer (see `bindPropsTableFit`). */
const tableFits = new WeakMap<HTMLElement, () => void>()

/**
 * Fits the 2+ item rows of `table` whenever its value cells resize (see the module comment).
 * Replaces any observer an earlier call set up for `table`.
 */
export function bindPropsTableFit(table: HTMLElement): void {
  destroyPropsTableFit(table)
  const rows = Array.from(table.querySelectorAll<HTMLElement>(`[${PROPS_FIT_ATTR}]`)).filter((row) =>
    rowStates.has(row)
  )
  if (rows.length === 0) return
  // The table is built detached: only a table that was in the document can have left it.
  let connectedOnce = false
  // The cells all have the same width, so one target covers every row; a row whose fit didn't
  // change touches no DOM (`applyPropsRowFit`).
  const refit = () => {
    if (!table.isConnected) {
      if (connectedOnce) destroyPropsTableFit(table)
      return
    }
    connectedOnce = true
    fitPropsRows(rows)
  }
  const observer = observeElementResize(cellOf(rows[0]!), refit)
  if (!observer) return
  const offFonts = onLabelFontsLoaded(table.ownerDocument, refit)
  tableFits.set(table, () => {
    observer.disconnect()
    offFonts()
  })
}

/** Stops re-fitting `table`'s rows (disconnects its observer); safe to call more than once. */
export function destroyPropsTableFit(table: HTMLElement): void {
  const destroy = tableFits.get(table)
  if (!destroy) return
  tableFits.delete(table)
  destroy()
}

/**
 * Stops re-fitting every Properties table in `root` (and `root` itself when it is one). Hosts
 * call it before re-rendering or removing DOM that may hold a table.
 */
export function destroyPropsTableFitsIn(root: Element): void {
  if (root.matches('[data-latm-props-table]')) destroyPropsTableFit(root as HTMLElement)
  root.querySelectorAll<HTMLElement>('[data-latm-props-table]').forEach(destroyPropsTableFit)
}
