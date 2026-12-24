/**
 * Keeps the scroll position stable when a task list is rebuilt, now that
 * `.latm-task-row` uses `content-visibility: auto`.
 *
 * The Hub (`renderTasksHub`) and grouped lists (`renderGroupedList`, e.g. on a
 * subtask toggle) clear their container and rebuild every row. Off-screen rows
 * with `content-visibility: auto` are laid out at their
 * `contain-intrinsic-size`: the size they last rendered at (`auto`), or the
 * stylesheet placeholder for a row that has never rendered. A new row element
 * has no remembered size, so rows above the viewport would fall back to the
 * placeholder and the visible rows would jump.
 *
 * `captureRowLayout` runs on the old rows just before they are removed, and
 * records two things:
 * - every row's current content-box height (border-box height minus vertical
 *   padding and border, since `contain-intrinsic-size` sizes the content box),
 *   which `applyRowHeights` copies onto the new row as an inline
 *   `contain-intrinsic-size`, so the content keeps the same height and the
 *   scrollbar doesn't jump;
 * - the rows at the top of the visible area and their offsets from the scroll
 *   container's top. After the new rows are in the document, `restoreScrollAnchor`
 *   finds one that stayed in place (still followed by the same row), else the
 *   first that still exists, and adjusts the container's `scrollTop` by however
 *   far it moved, before the browser paints.
 *
 * Rows are keyed by ticket ID plus occurrence index, since one task can appear
 * more than once in a list. Without layout (detached containers, jsdom) both
 * steps do nothing.
 */

const ROW_SELECTOR = '.latm-task-row[data-latm-task-ticket]'
/** Rows tried, in order, when the top visible row is gone after the rebuild (deleted, moved, or collapsed). */
const ANCHOR_CANDIDATES = 5

export interface RowLayoutSnapshot {
  heights: Map<string, number>
  anchor: {
    scroller: HTMLElement
    candidates: Array<{ key: string; offset: number }>
  } | null
}

function keyedRows(root: ParentNode): Array<{ key: string; row: HTMLElement }> {
  const seen = new Map<string, number>()
  const out: Array<{ key: string; row: HTMLElement }> = []
  const rows = root.querySelectorAll<HTMLElement>(ROW_SELECTOR)
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    const ticket = row.getAttribute('data-latm-task-ticket')!
    const n = seen.get(ticket) ?? 0
    seen.set(ticket, n + 1)
    out.push({ key: `${ticket}#${n}`, row })
  }
  return out
}

/** Nearest scrollable ancestor of `el`, else the document's scrolling element. */
function findScroller(el: Element): HTMLElement | null {
  const doc = el.ownerDocument
  const win = doc.defaultView
  let cur = el.parentElement
  while (win && cur && cur !== doc.body && cur !== doc.documentElement) {
    const oy = win.getComputedStyle(cur).overflowY
    if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight + 1) {
      return cur
    }
    cur = cur.parentElement
  }
  return (doc.scrollingElement as HTMLElement | null) ?? null
}

function scrollerTop(scroller: HTMLElement): number {
  const doc = scroller.ownerDocument
  return scroller === doc.scrollingElement ? 0 : scroller.getBoundingClientRect().top
}

function captureAnchor(
  root: HTMLElement,
  rows: Array<{ key: string; row: HTMLElement }>
): RowLayoutSnapshot['anchor'] {
  if (rows.length === 0 || !root.isConnected) return null
  const scroller = findScroller(root)
  if (!scroller) return null
  const top = scrollerTop(scroller)

  // Rows run top to bottom, so binary-search the first one whose bottom is below
  // the scroller's top edge: ~log2(N) layout reads instead of one per row.
  let lo = 0
  let hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid]!.row.getBoundingClientRect().bottom > top) hi = mid
    else lo = mid + 1
  }
  if (lo >= rows.length) return null

  const candidates: Array<{ key: string; offset: number }> = []
  for (let i = lo; i < rows.length && candidates.length < ANCHOR_CANDIDATES; i++) {
    const rect = rows[i]!.row.getBoundingClientRect()
    if (rect.height === 0) continue
    candidates.push({ key: rows[i]!.key, offset: rect.top - top })
  }
  return candidates.length > 0 ? { scroller, candidates } : null
}

/**
 * Vertical padding + border of `row`, cached by class list: rows sharing classes
 * share these (only horizontal padding is set inline, for subtask indents), so
 * this is one `getComputedStyle` per row variant rather than per row.
 */
function verticalChrome(row: HTMLElement, cache: Map<string, number>): number {
  const cached = cache.get(row.className)
  if (cached !== undefined) return cached
  const cs = row.ownerDocument.defaultView?.getComputedStyle(row)
  const px = (v: string | undefined) => parseFloat(v ?? '') || 0
  const chrome = cs
    ? px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth)
    : 0
  cache.set(row.className, chrome)
  return chrome
}

/** Reads row heights and the top visible rows from `root`'s current rows. Call before clearing `root`. */
export function captureRowLayout(root: HTMLElement): RowLayoutSnapshot {
  const rows = keyedRows(root)
  const heights = new Map<string, number>()
  const chromeCache = new Map<string, number>()
  for (const { key, row } of rows) {
    // Fractional height, not the rounded `offsetHeight`: a rounding error of up to
    // 0.5px per row adds up over every off-screen row above the viewport.
    const h = row.getBoundingClientRect().height
    if (h > 0) heights.set(key, Math.max(0, h - verticalChrome(row, chromeCache)))
  }
  return { heights, anchor: heights.size > 0 ? captureAnchor(root, rows) : null }
}

/** Sets each new row's `contain-intrinsic-size` to its height before the rebuild. Works on detached trees. */
export function applyRowHeights(root: ParentNode, snapshot: RowLayoutSnapshot): void {
  if (snapshot.heights.size === 0) return
  for (const { key, row } of keyedRows(root)) {
    const h = snapshot.heights.get(key)
    if (h !== undefined) row.style.setProperty('contain-intrinsic-size', `auto ${h}px`)
  }
}

/**
 * Gives `newRow`, built to replace `oldRow` in place (an S6.7 row patch), the old row's
 * placeholder height: its inline `contain-intrinsic-size` if a re-render set one, else its
 * measured content height (one layout read). Keeps an off-screen replacement from
 * collapsing to the default intrinsic size and shifting the scroll position.
 */
export function copyRowIntrinsicSize(oldRow: HTMLElement, newRow: HTMLElement): void {
  const inline = oldRow.style.getPropertyValue('contain-intrinsic-size')
  if (inline) {
    newRow.style.setProperty('contain-intrinsic-size', inline)
    return
  }
  const h = oldRow.getBoundingClientRect().height
  if (h > 0) {
    const chrome = verticalChrome(oldRow, new Map())
    newRow.style.setProperty('contain-intrinsic-size', `auto ${Math.max(0, h - chrome)}px`)
  }
}

const NO_OP = (): void => {}

/**
 * Scrolls so the first surviving anchor row is back at its old offset. Call once
 * the rebuilt rows are in the document.
 *
 * The correction runs twice: now (a forced layout, so nothing paints at the wrong
 * position), and again from a `ResizeObserver` callback in the next rendering
 * update. That callback runs after the browser has decided which new
 * `content-visibility: auto` rows are near the viewport and laid them out at
 * their real heights, but before paint, so any remaining offset is fixed in the
 * same frame instead of showing as a jitter.
 *
 * Returns a cancel function for that second pass: call it before scrolling on
 * purpose after a re-render (e.g. `scrollIntoView` after a keyboard move), or
 * the pass would scroll back to the anchor.
 */
export function restoreScrollAnchor(root: HTMLElement, snapshot: RowLayoutSnapshot): () => void {
  const anchor = snapshot.anchor
  if (!anchor || !root.isConnected || !anchor.scroller.isConnected) return NO_OP
  const { candidates } = anchor
  const rows = keyedRows(root)
  const indexByKey = new Map<string, number>()
  rows.forEach(({ key }, i) => indexByKey.set(key, i))

  // Prefer a row that stayed in place, i.e. still directly followed by the row that
  // followed it before. The edited row may have moved (e.g. a status change into
  // another group), and following it would scroll the list away from the user.
  let chosen = candidates.find((c, i) => {
    const idx = indexByKey.get(c.key)
    if (idx === undefined) return false
    const next = candidates[i + 1]
    return !next || indexByKey.get(next.key) === idx + 1
  })
  chosen ??= candidates.find((c) => indexByKey.has(c.key))
  if (!chosen) return NO_OP

  return pinAtOffset(rows[indexByKey.get(chosen.key)!]!.row, anchor.scroller, chosen.offset)
}

/**
 * Scrolls `scroller` so `el`'s top sits `offset` px below the scroller's top: now, and
 * again in a `ResizeObserver` pass before paint (see `restoreScrollAnchor`). Setting
 * `scrollTop` clamps to the scroll range, so a list that got shorter than the target
 * position simply ends at its natural bound. Returns a cancel function for the second pass.
 */
function pinAtOffset(el: HTMLElement, scroller: HTMLElement, offset: number): () => void {
  const correct = () => {
    if (!el.isConnected || !scroller.isConnected) return
    const delta = el.getBoundingClientRect().top - scrollerTop(scroller) - offset
    if (Math.abs(delta) >= 0.5) scroller.scrollTop += delta
  }
  correct()

  const RO = el.ownerDocument.defaultView?.ResizeObserver
  if (!RO) return NO_OP
  // The first observation of an element is always delivered, after layout and before paint.
  const observer = new RO(() => {
    observer.disconnect()
    correct()
  })
  observer.observe(el)
  return () => observer.disconnect()
}

/** How far an element's nearest scroll container was scrolled, for `restoreScrollPosition`. */
export interface ScrollPosition {
  scroller: HTMLElement
  top: number
}

/** Records the scroll position of `el`'s nearest scroll container. `null` for a detached element. */
export function captureScrollPosition(el: HTMLElement): ScrollPosition | null {
  const scroller = el.isConnected ? findScroller(el) : null
  return scroller && { scroller, top: scroller.scrollTop }
}

/**
 * Scrolls back to a captured position, which a rebuild loses when the page is measured while its
 * content is gone. Call once the rebuilt content is in the document.
 */
export function restoreScrollPosition({ scroller, top }: ScrollPosition): void {
  if (scroller.isConnected && scroller.scrollTop !== top) scroller.scrollTop = top
}

/** Where an element sat in its scroll container, for `restoreElementAnchor`. */
export interface ElementAnchor {
  scroller: HTMLElement
  offset: number
}

/**
 * U-76: records `el`'s offset from the top of its scroll container, so a rebuilt copy of it
 * can be put back there. Group collapse toggles use it for the clicked group header: the
 * top-visible-row anchor of `restoreScrollAnchor` would instead keep a row of a later group
 * still, so expanding a group above it pushed the clicked header up out of view. Returns
 * null for a detached element.
 */
export function captureElementAnchor(el: HTMLElement): ElementAnchor | null {
  if (!el.isConnected) return null
  const scroller = findScroller(el)
  if (!scroller) return null
  return { scroller, offset: el.getBoundingClientRect().top - scrollerTop(scroller) }
}

/**
 * Scrolls so `el` (the rebuilt counterpart of the captured element) is back at the
 * captured offset, within the scroll range. Call once `el` is in the document; returns a
 * cancel function for the second, pre-paint pass.
 */
export function restoreElementAnchor(el: HTMLElement, anchor: ElementAnchor): () => void {
  if (!el.isConnected || !anchor.scroller.isConnected) return NO_OP
  return pinAtOffset(el, anchor.scroller, anchor.offset)
}
