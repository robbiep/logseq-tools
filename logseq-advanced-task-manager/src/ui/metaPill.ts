/**
 * Metadata pill of the Task/Project header meta bar: one button that opens the property's
 * dialog (`onEdit`, anchored on the pill). Navigation lives in the dialogs' filter/arrow
 * buttons (`PropertyDialogActions`, F1.6), not on the pill.
 */
export interface MetaPillOptions {
  /** Extra classes on the pill (e.g. `latm-meta-pill-muted`, `latm-meta-pill-overdue`). */
  modifierClass?: string
  /** Pill content (icon + label). */
  content: Node[]
  onEdit: (anchor: HTMLElement) => void
}

export function createMetaPill(doc: Document, opts: MetaPillOptions): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `latm-meta-pill ${opts.modifierClass ?? ''} forbid-edit`.replace(/\s+/g, ' ')
  btn.append(...opts.content)
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onEdit(btn)
  })
  return btn
}

/** Max characters of a project name shown in a header pill before it is cut off. */
export const HEADER_PILL_TEXT_MAX = 20
/** Max characters of a label chip in the header labels pill before it is cut off. */
export const HEADER_LABEL_TEXT_MAX = 15
/** How many label chips the header labels pill shows before a `N more` chip. */
export const HEADER_MAX_LABEL_CHIPS = 3

/** `text` cut to `max` characters plus `…` when longer; the full text belongs in a tooltip. */
export function truncateHeaderText(text: string, max = HEADER_PILL_TEXT_MAX): string {
  const chars = Array.from(text)
  return chars.length > max ? `${chars.slice(0, max).join('').trimEnd()}…` : text
}

/**
 * Colored label chips for the header labels pill: the first `HEADER_MAX_LABEL_CHIPS` labels
 * (each truncated to `HEADER_LABEL_TEXT_MAX`, full name in `title`), then one muted
 * `N more` chip naming the hidden labels in its tooltip.
 */
export function createHeaderLabelChips(
  doc: Document,
  labels: readonly string[],
  colorOf: (label: string) => string
): HTMLSpanElement[] {
  const chips = labels.slice(0, HEADER_MAX_LABEL_CHIPS).map((label) => {
    const color = colorOf(label)
    const chip = doc.createElement('span')
    chip.className = 'latm-label-chip'
    chip.style.backgroundColor = `${color}20`
    chip.style.color = color
    chip.textContent = truncateHeaderText(label, HEADER_LABEL_TEXT_MAX)
    chip.title = label
    return chip
  })
  const hidden = labels.slice(HEADER_MAX_LABEL_CHIPS)
  if (hidden.length > 0) {
    const more = doc.createElement('span')
    more.className = 'latm-label-chip latm-label-chip-more'
    more.textContent = `${hidden.length} more`
    more.title = hidden.join(', ')
    more.setAttribute('data-latm-labels-more', String(hidden.length))
    chips.push(more)
  }
  return chips
}
