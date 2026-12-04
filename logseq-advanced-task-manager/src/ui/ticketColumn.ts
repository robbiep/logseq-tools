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

/**
 * Finds the widest ticket pill in `container` with at most one layout read.
 *
 * Pills use a monospace font, so the pill with the most characters is
 * the widest. The first pass reads only `textContent` (no layout), then only
 * that pill is measured, instead of forcing a `getBoundingClientRect()` on every
 * row (thousands of reads on large graphs).
 */
function measureMaxTicketWidth(container: HTMLElement): { maxWidth: number; maxChars: number } {
  const pills = container.querySelectorAll<HTMLElement>('.latm-task-row-ticket')
  let longestPill: HTMLElement | null = null
  let maxChars = 0

  for (let i = 0; i < pills.length; i++) {
    const pill = pills[i]!
    const len = (pill.textContent ?? '').length
    if (len > maxChars) {
      maxChars = len
      longestPill = pill
    }
  }

  if (!longestPill) return { maxWidth: 0, maxChars }
  const rectWidth = longestPill.getBoundingClientRect().width
  const maxWidth = rectWidth > 0 ? Math.ceil(rectWidth) : longestPill.offsetWidth
  return { maxWidth, maxChars }
}

/** Sets `--latm-ticket-col-width` only when it changes, to avoid restyling every row for nothing. */
function setTicketColWidth(container: HTMLElement, value: string): void {
  if (container.style.getPropertyValue('--latm-ticket-col-width') === value) return
  container.style.setProperty('--latm-ticket-col-width', value)
}

/**
 * Measures the widest `.latm-task-row-ticket` pill in `container` (one layout
 * read, see `measureMaxTicketWidth`) and sets `--latm-ticket-col-width` to its
 * width so that text following the ticket column aligns vertically across rows.
 */
export function syncTicketColumnWidth(container: HTMLElement): void {
  const { maxWidth, maxChars } = measureMaxTicketWidth(container)
  if (maxChars === 0 && maxWidth === 0) {
    container.style.removeProperty('--latm-ticket-col-width')
    return
  }

  if (maxWidth > 0) {
    setTicketColWidth(container, `${maxWidth}px`)
    return
  }

  // Fallback for detached containers (measured on next frame) or layout-less environments (e.g. jsdom).
  setTicketColWidth(container, `max(34px, calc(${maxChars}ch + 12px))`)

  if (!container.isConnected) {
    const raf =
      container.ownerDocument?.defaultView?.requestAnimationFrame ??
      (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : null)
    if (raf) {
      raf(() => {
        if (!container.isConnected) return
        const next = measureMaxTicketWidth(container)
        if (next.maxWidth > 0) {
          setTicketColWidth(container, `${next.maxWidth}px`)
        }
      })
    }
  }
}
