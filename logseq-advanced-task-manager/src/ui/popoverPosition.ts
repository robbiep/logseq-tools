/** An area of the window. */
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

export const boxOf = (node: Element): Box => node.getBoundingClientRect()
export const isIn = (box: Box, x: number, y: number) =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom
export const overlaps = (a: Box, b: Box) =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

export interface AnchorRect {
  left: number
  top: number
  right?: number
  bottom?: number
  /** The element the rect was read from (`toAnchorRect`): the popover registry's `anchor`. */
  el?: HTMLElement
}

export function toAnchorRect(el: HTMLElement): AnchorRect {
  const rect = el.getBoundingClientRect()
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    el,
  }
}

/** `toAnchorRect` of an element that has a box now; `null` when it is missing, detached or hidden. */
export function visibleAnchorRect(el: HTMLElement | null | undefined): AnchorRect | null {
  if (!el?.isConnected) return null
  const rect = el.getBoundingClientRect()
  return rect.width === 0 && rect.height === 0 ? null : toAnchorRect(el)
}

export function stopEvents(el: HTMLElement, events: readonly string[]): void {
  const stop = (e: Event) => {
    e.stopPropagation()
  }
  for (const evt of events) {
    el.addEventListener(evt, stop)
  }
}

/**
 * Logseq's back / forward shortcut (`Cmd`/`Ctrl` + `[` / `]`), unless a plugin dialog is open (the
 * page must not change behind it).
 */
export function isHistoryShortcut(e: KeyboardEvent): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return false
  if (e.key !== '[' && e.key !== ']') return false
  const doc = (e.target as Node | null)?.ownerDocument
  return !doc?.querySelector('.latm-modal-backdrop, .latm-drawer-backdrop')
}

/**
 * Keeps a picker's typing (`keydown`, `keyup`, `input`) from Logseq's shortcuts, except back /
 * forward: Logseq then navigates and the unmounted page closes the picker (`closePopoversAnchoredIn`).
 */
export function stopTypingEvents(el: HTMLElement): void {
  stopEvents(el, ['input'])
  for (const type of ['keydown', 'keyup'] as const) {
    el.addEventListener(type, (e) => {
      if (!isHistoryShortcut(e)) e.stopPropagation()
    })
  }
}

/** Space kept between a popover or placed dialog and the window's right and bottom edges. */
export const VIEWPORT_MARGIN_PX = 10
/** The same at the left and top edges, which win when the popover doesn't fit. */
const VIEWPORT_START_MARGIN_PX = 8

export function viewportSize(doc: Document): { vw: number; vh: number } {
  const win = doc.defaultView || window
  return {
    vw: win.innerWidth || doc.documentElement.clientWidth || 1024,
    vh: win.innerHeight || doc.documentElement.clientHeight || 768,
  }
}

/** `el`'s own size: near the right edge, a box without a set width is squeezed into the room left there. */
function naturalSize(el: HTMLElement): { width: number; height: number } {
  el.style.left = '0px'
  el.style.top = '0px'
  const { width, height } = el.getBoundingClientRect()
  return { width, height }
}

export function isInViewport(doc: Document, el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect()
  const { vw, vh } = viewportSize(doc)
  return rect.left >= 0 && rect.top >= 0 && rect.right <= vw - VIEWPORT_MARGIN_PX && rect.bottom <= vh - VIEWPORT_MARGIN_PX
}

/** Moves `el` only as far as needed to be inside the window. */
export function keepInViewport(doc: Document, el: HTMLElement, margin = VIEWPORT_MARGIN_PX): void {
  const { left, top } = el.getBoundingClientRect()
  const { width, height } = naturalSize(el)
  const { vw, vh } = viewportSize(doc)
  el.style.left = `${Math.max(VIEWPORT_START_MARGIN_PX, Math.min(left, vw - width - margin))}px`
  el.style.top = `${Math.max(VIEWPORT_START_MARGIN_PX, Math.min(top, vh - height - margin))}px`
}

/** Places `el` under `anchor`, or above it when there is no room, always inside the window. */
export function positionAnchoredElement(
  doc: Document,
  el: HTMLElement,
  anchor: AnchorRect,
  margin = VIEWPORT_MARGIN_PX
): void {
  const rect = naturalSize(el)
  const { vw, vh } = viewportSize(doc)

  let left = anchor.left
  let top = anchor.bottom !== undefined ? anchor.bottom + 4 : anchor.top + 4

  if (left + rect.width > vw - margin) {
    left = Math.max(8, vw - rect.width - margin)
  }

  if (top + rect.height > vh - margin) {
    const aboveTop = anchor.top - rect.height - 4
    if (aboveTop >= 8) {
      // A shrunk window can leave the anchor itself below its bottom edge.
      top = Math.min(aboveTop, vh - rect.height - margin)
    } else {
      top = Math.max(8, vh - rect.height - margin)
    }
  }

  el.style.left = `${Math.max(8, left)}px`
  el.style.top = `${Math.max(8, top)}px`
}

/** Scrolling body of the Hub Filter / Display popovers and the project-page Sort popover. */
export const POPOVER_SCROLL_BODY_SELECTOR = '.latm-hub-pop-body'

/**
 * Keeps a popover's scroll offset across a full content rebuild. Popovers that re-render on every
 * option toggle (`pop.textContent = ''` + new body) replace their scrolling body, which would jump
 * back to the top. Call before clearing `pop`; call the returned function once the new body is
 * appended to `pop`.
 */
export function keepPopoverScroll(
  pop: HTMLElement,
  selector: string = POPOVER_SCROLL_BODY_SELECTOR
): () => void {
  const previous = (pop.querySelector(selector) as HTMLElement | null)?.scrollTop ?? 0
  return () => {
    if (previous <= 0) return
    const next = pop.querySelector(selector) as HTMLElement | null
    if (next) next.scrollTop = previous
  }
}
