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
 * The `+N` label overflow badge shared by the Tasks/Projects List rows, the Table Labels cell
 * (U-48, U-53) and the Task/Project header Labels pill (U-69): a `.latm-labels-more-btn` pill
 * counting the `hidden` labels, which it names in its tooltip and `aria-label`, tagged
 * `data-latm-labels-more` (also used to restore focus after a row re-render). Like the label
 * pills it opens the Labels dialog: the caller adds the click handler or `data-latm-row-action`.
 * `tag` is `button` where the badge is its own control and `span` inside a control that already
 * opens the dialog (the header Labels pill is a `<button>`, which may not nest another).
 */
export function createLabelsMoreBadge<K extends 'button' | 'span'>(
  doc: Document,
  tag: K,
  hidden: readonly string[]
): HTMLElementTagNameMap[K] {
  const more = doc.createElement(tag)
  // Compare the tag, not `instanceof`: `doc` may be the host document (another realm).
  if (tag === 'button') (more as HTMLButtonElement).type = 'button'
  more.className = 'latm-progress-pill latm-labels-more-btn forbid-edit'
  more.textContent = `+${hidden.length}`
  more.title = hidden.join(', ')
  more.setAttribute('aria-label', `${hidden.length} more labels: ${hidden.join(', ')}`)
  more.setAttribute('data-latm-labels-more', String(hidden.length))
  return more
}

/** The `+N` badge as its own button (Hub List rows, Table Labels cell); see `createLabelsMoreBadge`. */
export function createLabelsMoreButton(doc: Document, hidden: readonly string[]): HTMLButtonElement {
  return createLabelsMoreBadge(doc, 'button', hidden)
}

/**
 * Colored label chips for the header labels pill (U-69): the first `shown` labels (default: all),
 * each holding its name in a `.latm-truncate` span with the full name as tooltip, the last one
 * tagged `latm-label-pill-shrink` so CSS cuts it short with `…` when the pill runs out of room,
 * then the shared `+N` badge (a `<span>`, see `createLabelsMoreBadge`) for the rest. How many
 * fit is decided by `ui/headerLabelsFit.ts`.
 */
export function createHeaderLabelChips(
  doc: Document,
  labels: readonly string[],
  colorOf: (label: string) => string,
  shown: number = labels.length
): HTMLSpanElement[] {
  const count = Math.max(0, Math.min(shown, labels.length))
  const chips = labels.slice(0, count).map((label, i) => {
    const chip = doc.createElement('span')
    chip.className = 'latm-label-chip latm-header-label-chip'
    if (i === count - 1) chip.classList.add('latm-label-pill-shrink')
    chip.setAttribute('data-latm-label-pill', label)
    applyLabelPillColor(chip, colorOf(label))
    chip.title = label
    const txt = doc.createElement('span')
    txt.className = 'latm-truncate'
    txt.textContent = label
    chip.appendChild(txt)
    return chip
  })
  const hidden = labels.slice(count)
  if (hidden.length > 0) chips.push(createLabelsMoreBadge(doc, 'span', hidden))
  return chips
}
