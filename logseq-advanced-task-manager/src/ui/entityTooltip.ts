/**
 * The delayed hover card of an inline pill or a Calendar item: `key  value` rows below the hovered
 * element. One per owner, which hides it when the element goes away.
 */
import { keepInViewport } from './popoverPosition'

/** `warn`: the value is shown in red (an overdue date). */
export type TooltipRow = [key: string, value: string | HTMLElement, warn?: boolean]
/** A row, or an element as wide as the card. */
export type TooltipLine = TooltipRow | HTMLElement

const SHOW_DELAY_MS = 350
/** How far below the pointer, and at most right of the card's left edge the pointer may be. */
const POINTER_GAP_PX = 20
const POINTER_INSET_PX = 160

/**
 * Where the card goes: below the element, at its left edge. An element can be much larger than the
 * card (a long Calendar item, partly scrolled away), so with `pointer` it stays near that.
 */
export function tooltipPosition(
  rect: { left: number; bottom: number },
  pointer?: { x: number; y: number }
): { left: number; top: number } {
  const top = rect.bottom + 6
  if (!pointer) return { left: rect.left, top }
  return { left: Math.max(rect.left, pointer.x - POINTER_INSET_PX), top: Math.min(top, pointer.y + POINTER_GAP_PX) }
}

export class EntityTooltip {
  private timer: ReturnType<typeof setTimeout> | null = null
  private el: HTMLElement | null = null

  /** `mount`: its `data-latm-mount`. */
  constructor(
    private readonly doc: Document,
    private readonly mount: string
  ) {}

  /** Shows `getLines()`, read once the delay is over; `null` shows nothing. `pointer`: see `tooltipPosition`. */
  schedule(
    anchor: HTMLElement,
    getLines: () => TooltipLine[] | null,
    pointer?: { x: number; y: number }
  ): void {
    this.hide()
    this.timer = setTimeout(() => {
      this.timer = null
      const lines = getLines()
      if (lines && anchor.isConnected) this.show(anchor, lines, pointer)
    }, SHOW_DELAY_MS)
  }

  hide(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.el?.remove()
    this.el = null
  }

  private show(anchor: HTMLElement, lines: TooltipLine[], pointer?: { x: number; y: number }): void {
    const tip = this.doc.createElement('div')
    tip.className = 'latm-tooltip forbid-edit'
    tip.setAttribute('data-latm-mount', this.mount)
    tip.setAttribute('role', 'tooltip')
    for (const line of lines) {
      if (!Array.isArray(line)) {
        tip.appendChild(line)
        continue
      }
      const [key, value, warn] = line
      const row = this.doc.createElement('div')
      row.className = 'latm-tooltip-row'
      const label = this.doc.createElement('span')
      label.className = 'latm-tooltip-key'
      label.textContent = key
      const val = this.doc.createElement('span')
      val.className = warn ? 'latm-tooltip-val latm-text-danger' : 'latm-tooltip-val'
      val.append(value)
      row.append(label, val)
      tip.appendChild(row)
    }
    const { left, top } = tooltipPosition(anchor.getBoundingClientRect(), pointer)
    tip.style.left = `${left}px`
    tip.style.top = `${top}px`
    this.doc.body.appendChild(tip)
    keepInViewport(this.doc, tip)
    this.el = tip
  }
}
