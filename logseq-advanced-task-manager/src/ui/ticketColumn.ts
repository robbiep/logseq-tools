/**
 * Creates a fixed-width column wrapper around a `.latm-task-row-ticket` pill.
 * The pill itself keeps its natural padding/border/width, while the column
 * expands to match the widest pill in the surrounding list/table container via
 * `--latm-ticket-col-width`.
 */
export function createTicketColumn(doc: Document, ticketId: string): HTMLElement {
  const col = doc.createElement('span')
  col.className = 'latm-task-row-ticket-col'

  const ticket = doc.createElement('span')
  ticket.className = 'latm-task-row-ticket'
  ticket.textContent = ticketId

  col.appendChild(ticket)
  return col
}

function measureMaxTicketWidth(container: HTMLElement): { maxWidth: number; maxChars: number } {
  const pills = container.querySelectorAll<HTMLElement>('.latm-task-row-ticket')
  let maxWidth = 0
  let maxChars = 0

  for (let i = 0; i < pills.length; i++) {
    const pill = pills[i]!
    const len = (pill.textContent ?? '').length
    if (len > maxChars) maxChars = len
    const rectWidth = pill.getBoundingClientRect().width
    const width = rectWidth > 0 ? Math.ceil(rectWidth) : pill.offsetWidth
    if (width > maxWidth) maxWidth = width
  }

  return { maxWidth, maxChars }
}

/**
 * Measures all `.latm-task-row-ticket` pills in `container` and sets
 * `--latm-ticket-col-width` to the widest pill's width so that text following
 * the ticket column aligns vertically across rows.
 */
export function syncTicketColumnWidth(container: HTMLElement): void {
  const { maxWidth, maxChars } = measureMaxTicketWidth(container)
  if (maxChars === 0 && maxWidth === 0) {
    container.style.removeProperty('--latm-ticket-col-width')
    return
  }

  if (maxWidth > 0) {
    container.style.setProperty('--latm-ticket-col-width', `${maxWidth}px`)
    return
  }

  // Fallback for detached containers (measured on next frame) or layout-less environments (e.g. jsdom).
  container.style.setProperty('--latm-ticket-col-width', `max(34px, calc(${maxChars}ch + 12px))`)

  if (!container.isConnected) {
    const raf =
      container.ownerDocument?.defaultView?.requestAnimationFrame ??
      (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null)
    if (raf) {
      raf(() => {
        if (!container.isConnected) return
        const next = measureMaxTicketWidth(container)
        if (next.maxWidth > 0) {
          container.style.setProperty('--latm-ticket-col-width', `${next.maxWidth}px`)
        }
      })
    }
  }
}
