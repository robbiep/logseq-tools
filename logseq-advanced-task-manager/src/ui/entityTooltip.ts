/**
 * The delayed hover card of an inline pill or a Calendar item: `key  value` rows below the hovered
 * element. One per owner, which hides it when the element goes away.
 */
import { keepInViewport } from './popoverPosition'

/** `warn`: the value is shown in red (an overdue date). */
export type TooltipRow = [key: string, value: string, warn?: boolean]

const SHOW_DELAY_MS = 350

export class EntityTooltip {
  private timer: ReturnType<typeof setTimeout> | null = null
  private el: HTMLElement | null = null

  /** `mount`: its `data-latm-mount`. */
  constructor(
    private readonly doc: Document,
    private readonly mount: string
  ) {}

  /** Shows `getRows()`, read once the delay is over; `null` shows nothing. */
  schedule(anchor: HTMLElement, getRows: () => TooltipRow[] | null): void {
    this.hide()
    this.timer = setTimeout(() => {
      this.timer = null
      const rows = getRows()
      if (rows && anchor.isConnected) this.show(anchor, rows)
    }, SHOW_DELAY_MS)
  }

  hide(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.el?.remove()
    this.el = null
  }

  private show(anchor: HTMLElement, rows: TooltipRow[]): void {
    const tip = this.doc.createElement('div')
    tip.className = 'latm-tooltip forbid-edit'
    tip.setAttribute('data-latm-mount', this.mount)
    tip.setAttribute('role', 'tooltip')
    for (const [key, value, warn] of rows) {
      const row = this.doc.createElement('div')
      row.className = 'latm-tooltip-row'
      const label = this.doc.createElement('span')
      label.className = 'latm-tooltip-key'
      label.textContent = key
      const val = this.doc.createElement('span')
      val.className = warn ? 'latm-tooltip-val latm-text-danger' : 'latm-tooltip-val'
      val.textContent = value
      row.append(label, val)
      tip.appendChild(row)
    }
    const rect = anchor.getBoundingClientRect()
    tip.style.left = `${rect.left}px`
    tip.style.top = `${rect.bottom + 6}px`
    this.doc.body.appendChild(tip)
    keepInViewport(this.doc, tip)
    this.el = tip
  }
}
