import { createUiIcon } from './icons'

/**
 * Drag-to-reorder primitives shared by the Tasks list (`groupedList.ts`) and the Projects pane
 * (`projectReorder.ts`): the grip handle, the single drop line on `doc.body`, and the
 * document-wide "dragging" cursor state.
 */

/** Grip button tagged `<attr>="<ticketId>"`, styled by `.latm-drag-handle`. */
export function createDragHandle(
  doc: Document,
  opts: { attr: string; ticketId: string; label: string; title: string; className?: string }
): HTMLButtonElement {
  const handle = doc.createElement('button')
  handle.type = 'button'
  handle.className = `latm-drag-handle forbid-edit${opts.className ? ` ${opts.className}` : ''}`
  handle.setAttribute(opts.attr, opts.ticketId)
  handle.setAttribute('aria-label', `Drag to reorder ${opts.ticketId} ${opts.label}`)
  handle.title = opts.title
  handle.appendChild(createUiIcon(doc, 'grip', 11))
  return handle
}

/** Mounts the (hidden) drop line, replacing any left over from an earlier drag. */
export function mountDropIndicator(doc: Document, vertical = false): HTMLElement {
  for (const old of Array.from(doc.querySelectorAll('[data-latm-mount="drag-drop-indicator"]'))) {
    old.remove()
  }
  const indicator = doc.createElement('div')
  indicator.className = `latm-drop-indicator forbid-edit${vertical ? ' latm-drop-indicator-vertical' : ''}`
  indicator.setAttribute('data-latm-mount', 'drag-drop-indicator')
  indicator.setAttribute('aria-hidden', 'true')
  indicator.hidden = true
  doc.body.appendChild(indicator)
  return indicator
}

/** Toggles the grabbing cursor / no text selection on the host document during a drag. */
export function setDraggingActive(doc: Document, active: boolean): void {
  doc.documentElement?.classList.toggle('latm-dragging-active', active)
  doc.body?.classList.toggle('latm-dragging-active', active)
}
