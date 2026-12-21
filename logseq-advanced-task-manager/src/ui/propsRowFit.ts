/**
 * Responsive single-row fit of the Properties table's multi-item rows (RED-8): `Labels`,
 * `select`, `multi-select` and `page-link` values on a Task / Project detail page (Default
 * expanded, Compact `<350px` expanded and the Wide right rail; `ui/entityPropertiesTable.ts`).
 *
 * Each such row is one line that never wraps and fills its value cell up to the right edge. The
 * rule is `fitLabelPills` (`ui/labelFit.ts`) with `minChars = PROPS_FIT_MIN_CHARS`:
 *
 * - items are shown whole, in order, while they fit (no per-item width, count or character cap);
 * - room for the `+M` badge is reserved whenever items would be hidden after the one placed;
 * - the first item that doesn't fit whole is still shown, cut with `…`, when at least
 *   `PROPS_FIT_MIN_CHARS` of its characters (plus `…`) fit; otherwise it and the rest go into
 *   `+M` (an item of at most `PROPS_FIT_MIN_CHARS` characters is shown whole or not at all);
 * - the first item is always shown (cut to whatever room the row has), never `+M` alone;
 * - a single item is shown whole up to the row's edge and cut with `…` only past it.
 *
 * DOM contract (built by `createPropsFitRow`): the row container carries `PROPS_FIT_ATTR` (and
 * the `latm-props-fit` class: flex, `nowrap`, `overflow: hidden`); every item carries
 * `PROPS_FIT_ITEM_ATTR`; the `+M` badge carries `PROPS_FIT_MORE_ATTR` and is always present
 * (`display: none` while nothing is hidden) in a row of 2+ items. A single-item row never hides
 * anything, so it has no badge and is not measured: CSS alone cuts its item. Items keep their full text and tooltip; the fit only
 * hides items (`display: none`) and marks the last shown one `PROPS_FIT_SHRINK_CLASS`, which CSS
 * lets shrink with an ellipsis, so a small measuring error only moves the `…` and never pushes
 * the badge past the edge. Before the first fit (detached, or no layout as in jsdom) every item
 * is shown and the badge is hidden; the row just clips.
 *
 * Measurements come from the live DOM so the CSS stays the one source of truth: the room is the
 * value cell's (`.latm-props-value`, whose width its row's grid sets, never its content) content
 * width; the gap is the container's `column-gap`; item / badge padding + border and font are read
 * from their computed styles, and text widths come from `getLabelTextMeasurer` at those fonts.
 *
 * Lifecycle: `bindPropsTableFit(table)` watches the first 2+ item row's value cell, standing for
 * all of them, with ONE `ResizeObserver` (window / sidebar / compact / rail width changes re-fit;
 * none when no row has 2+ items). Each `.latm-props-row` is its own grid: the cells share a width
 * only because every row has the same `--latm-props-label-width`, gap and padding, so a row variant
 * that changes one of those needs its own observed cell. The table calls it on each (re-)render (it
 * also re-fits once fonts finish loading); calling it again disconnects the previous observer. A
 * re-fit reads the layout of every row before writing to any (`fitPropsRows`), so it costs one
 * reflow, not one per row.
 * Hosts drop a table's observer with `destroyPropsTableFitsIn(root)` before re-rendering or
 * unmounting the DOM holding it (task/project header release, rail re-render, main unmount, which
 * graph switch and plugin unload go through). As a backstop the observer disconnects itself when
 * it fires after its table left the document (a table is built detached, so only once it was in
 * the document).
 */

import {
  fitLabelPills,
  fontWeightOf,
  getLabelTextMeasurer,
  onLabelFontsLoaded,
  type LabelFit,
  type LabelTextMeasurer,
} from './labelFit'

/** Fewest characters of a cut-short item worth showing in a Properties table row (RED-8). */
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
export interface PropsMoreBadgeSpec {
  /** Classes besides `latm-progress-pill latm-labels-more-btn forbid-edit`. */
  extraClass?: string
  /** Noun in the `aria-label` (`<M> more <noun>: …`); none: `<M> more: …`. */
  noun?: string
  /** Attribute holding the hidden count (`data-latm-labels-more`, ...). */
  countAttr: string
  /** Joins the hidden items in the tooltip (default `, `). */
  titleSeparator?: string
}

/** Fills `badge` in for the `hidden` items (see `PropsMoreBadgeSpec`). */
function describeHidden(badge: HTMLElement, spec: PropsMoreBadgeSpec, hidden: string[]): void {
  badge.textContent = `+${hidden.length}`
  badge.title = hidden.join(spec.titleSeparator ?? ', ')
  badge.setAttribute('aria-label', `${hidden.length} more${spec.noun ? ` ${spec.noun}` : ''}: ${hidden.join(', ')}`)
  badge.setAttribute(spec.countAttr, String(hidden.length))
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

const px = (v: string | null | undefined) => {
  const n = parseFloat(v ?? '')
  return Number.isFinite(n) ? n : 0
}

const chromeOf = (style: CSSStyleDeclaration) =>
  px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth)

const measurerFor = (doc: Document, style: CSSStyleDeclaration) =>
  getLabelTextMeasurer(doc, px(style.fontSize) || FALLBACK_FONT_SIZE, fontWeightOf(style))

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
  return planPropsRowFit(state.texts, measurerFor(doc, itemStyle), layout, measurerFor(doc, badgeStyle)).shown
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
  if (hidden.length === 0) {
    state.badge.style.display = 'none'
    return
  }
  state.badge.style.display = ''
  describeHidden(state.badge, state.badgeSpec, hidden)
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
  // The plugin runs in an iframe but renders into the host document: use the table's realm.
  const Observer = table.ownerDocument.defaultView?.ResizeObserver
  if (!Observer) return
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
  const observer = new Observer(refit)
  observer.observe(cellOf(rows[0]!))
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
