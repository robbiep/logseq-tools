export interface AnchorRect {
  left: number
  top: number
  right?: number
  bottom?: number
}

export function toAnchorRect(el: HTMLElement): AnchorRect {
  const rect = el.getBoundingClientRect()
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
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
