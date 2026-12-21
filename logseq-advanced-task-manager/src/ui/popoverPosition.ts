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

export function positionAnchoredElement(
  doc: Document,
  el: HTMLElement,
  anchor: AnchorRect,
  margin = 10
): void {
  const win = doc.defaultView || window
  const rect = el.getBoundingClientRect()
  const vw = win.innerWidth || doc.documentElement.clientWidth || 1024
  const vh = win.innerHeight || doc.documentElement.clientHeight || 768

  let left = anchor.left
  let top = anchor.bottom !== undefined ? anchor.bottom + 4 : anchor.top + 4

  if (left + rect.width > vw - margin) {
    left = Math.max(8, vw - rect.width - margin)
  }

  if (top + rect.height > vh - margin) {
    const aboveTop = anchor.top - rect.height - 4
    if (aboveTop >= 8) {
      top = aboveTop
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
