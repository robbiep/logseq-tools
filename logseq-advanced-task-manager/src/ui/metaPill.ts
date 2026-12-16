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
  /** `e` is the click, e.g. to tell which part of the pill was hit (U-67 date range). */
  onEdit: (anchor: HTMLElement, e: MouseEvent) => void
}

export function createMetaPill(doc: Document, opts: MetaPillOptions): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `latm-meta-pill ${opts.modifierClass ?? ''} forbid-edit`.replace(/\s+/g, ' ')
  btn.append(...opts.content)
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onEdit(btn, e)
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
 * The label pill look shared by Task/Project headers and the Tasks Hub rows/cards (U-48): a
 * tinted background (`color` at ~12% alpha) with text in the label's resolved color. `color`
 * is a `#rrggbb` from `getLabelColor` (graph-level overrides included).
 */
export function applyLabelPillColor(el: HTMLElement, color: string): void {
  el.style.backgroundColor = `${color}20`
  el.style.color = color
}

/**
 * A label pill for Tasks Hub rows, table cells and project cards (U-48): the header pill look
 * (`latm-label-chip`, no color dot) plus `latm-row-label-chip` for the row/compact sizing. The
 * name sits in a `.latm-truncate` span so it ellipsizes in narrow containers; the full name is
 * the tooltip. `tag` is `button` when the pill itself opens the Labels dialog (Tasks/Projects
 * List, Projects Grid) and `span` inside a clickable labels cell (Tasks Table). The caller adds
 * click handlers and `data-latm-row-action`.
 */
export function createRowLabelPill<K extends 'button' | 'span'>(
  doc: Document,
  tag: K,
  label: string,
  color: string
): HTMLElementTagNameMap[K] {
  const pill = doc.createElement(tag)
  // Compare the tag, not `instanceof`: `doc` may be the host document (another realm).
  if (tag === 'button') (pill as HTMLButtonElement).type = 'button'
  pill.className = 'latm-label-chip latm-row-label-chip forbid-edit'
  pill.setAttribute('data-latm-label-pill', label)
  applyLabelPillColor(pill, color)
  pill.title = label
  const txt = doc.createElement('span')
  txt.className = 'latm-truncate'
  txt.textContent = label
  pill.appendChild(txt)
  return pill
}

/**
 * The `+N` label overflow pill shared by the Tasks/Projects List rows and the Table Labels cell
 * (U-48, U-53): a `.latm-labels-more-btn` button counting the `hidden` labels, which it names in
 * its tooltip and `aria-label`, tagged `data-latm-labels-more` (also used to restore focus after
 * a row re-render). Like the label pills it opens the Labels dialog: the caller adds the click
 * handler or `data-latm-row-action`.
 */
export function createLabelsMoreButton(doc: Document, hidden: readonly string[]): HTMLButtonElement {
  const more = doc.createElement('button')
  more.type = 'button'
  more.className = 'latm-progress-pill latm-labels-more-btn forbid-edit'
  more.textContent = `+${hidden.length}`
  more.title = hidden.join(', ')
  more.setAttribute('aria-label', `${hidden.length} more labels: ${hidden.join(', ')}`)
  more.setAttribute('data-latm-labels-more', String(hidden.length))
  return more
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
    const chip = doc.createElement('span')
    chip.className = 'latm-label-chip'
    applyLabelPillColor(chip, colorOf(label))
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
