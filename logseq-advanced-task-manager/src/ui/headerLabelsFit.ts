/**
 * Task/Project header Labels pill (F1.6, U-69): one `createMetaPill` button holding the tag icon
 * and the colored label chips (`<tag> +` when there are none), sized to the room left on its row.
 *
 * The pill follows the built-in pills (Status, Project on Tasks, Priority, Dates) in the meta
 * bar. Its width is not fixed: `planHeaderLabels` fits it into the space between the previous
 * pill and the bar's right edge, showing as many labels as fit (`fitLabelPills`, the same rule as
 * the Tables' Labels column: whole pills in order, the next one cut short with `…` when at least
 * `MIN_VISIBLE_CHARS` fit, the rest counted in the shared `+N` badge), so the pill stays on the
 * first row instead of wrapping below it. Only when that row cannot hold even the smallest useful
 * pill (icon, the first label cut to 3 characters, `+N`) does the pill wrap to its own line,
 * where it fits the bar's full width. Custom property pills (`customPropertiesLayout: "Wrap"`)
 * then flow after it on the next row.
 *
 * Layout is read from the live DOM (bar content box, previous pill's right edge, the pill's own
 * padding/border/icon), and label widths come from `getLabelTextMeasurer` at the header chip
 * font. A `ResizeObserver` on the bar and the previous pill re-fits on resize (window, sidebar,
 * fonts); property edits re-render the whole header, which fits afresh. The pill also gets an
 * inline `max-width` of the room it was fitted to, and the last shown chip is CSS-shrinkable
 * (`.latm-label-pill-shrink`), so a small measuring error only moves the `…` instead of pushing
 * the pill onto the next row or out of the header.
 */
import { createUiIcon } from './icons'
import {
  fitLabelPills,
  getLabelTextMeasurer,
  HEADER_LABEL_FONT_SIZE,
  minLabelPillWidth,
  type LabelTextMeasurer,
} from './labelFit'
import { createHeaderLabelChips, createMetaPill } from './metaPill'

/** Gap between the chips and before `+N` in the header pill (`.latm-meta-pill-labels` gap), px. */
export const HEADER_CHIP_GAP = 5
/** A header label chip's horizontal padding + border (`.latm-label-chip`: 8px + 1px a side), px. */
export const HEADER_CHIP_CHROME = 18
/** The `+N` badge's horizontal padding + border (`.latm-progress-pill`: 7px a side, no border), px. */
export const HEADER_BADGE_CHROME = 14
/** Kept free of the measured room so sub-pixel rounding never wraps the pill. */
const ROOM_SLACK = 1

/** Live layout the header labels pill is fitted to, px. */
export interface HeaderLabelsLayout {
  /** Room on the previous pill's row: bar content right edge − previous pill's right − bar gap. */
  rowRoom: number
  /** The bar's content width (the room on a line of its own). */
  lineWidth: number
  /** The pill's own horizontal padding + border + tag icon + the gap after the icon. */
  pillChrome: number
}

export interface HeaderLabelsPlan {
  /** Labels shown as chips (the first `shown`); the rest go in the `+N` badge. */
  shown: number
  /** Outer width the pill is capped at (its inline `max-width`). */
  maxWidth: number
  /** Whether the pill could not stay on the previous pill's row and wraps to its own line. */
  wrapped: boolean
}

/** Decides how the header labels pill fits `layout` (see the module comment). */
export function planHeaderLabels(
  labels: readonly string[],
  measure: LabelTextMeasurer,
  layout: HeaderLabelsLayout
): HeaderLabelsPlan {
  const n = labels.length
  const { rowRoom, lineWidth, pillChrome } = layout
  const badge = n > 1 ? HEADER_CHIP_GAP + measure(`+${n - 1}`) + HEADER_BADGE_CHROME : 0
  const minWidth = n > 0 ? pillChrome + minLabelPillWidth(labels[0]!, measure, HEADER_CHIP_CHROME) + badge : pillChrome
  const wrapped = rowRoom < minWidth
  const maxWidth = Math.max(0, Math.floor(wrapped ? lineWidth : rowRoom) - ROOM_SLACK)
  const { shown } = fitLabelPills(labels, measure, {
    available: maxWidth - pillChrome,
    gap: HEADER_CHIP_GAP,
    pillChrome: HEADER_CHIP_CHROME,
    badgeChrome: HEADER_BADGE_CHROME,
  })
  return { shown, maxWidth, wrapped }
}

const px = (v: string | null | undefined) => {
  const n = parseFloat(v ?? '')
  return Number.isFinite(n) ? n : 0
}

/**
 * Reads `pill`'s `HeaderLabelsLayout` from the live DOM, or null while it is detached or not laid
 * out (e.g. a hidden header, or jsdom), when the current chips are left as they are.
 */
export function readHeaderLabelsLayout(pill: HTMLElement): HeaderLabelsLayout | null {
  const bar = pill.parentElement
  const win = pill.ownerDocument.defaultView
  if (!bar || !win || !pill.isConnected) return null
  const barStyle = win.getComputedStyle(bar)
  const barRect = bar.getBoundingClientRect()
  const contentLeft = barRect.left + px(barStyle.paddingLeft) + px(barStyle.borderLeftWidth)
  const contentRight = barRect.right - px(barStyle.paddingRight) - px(barStyle.borderRightWidth)
  const lineWidth = contentRight - contentLeft
  if (lineWidth <= 0) return null
  const prev = pill.previousElementSibling
  const rowRoom = prev ? contentRight - prev.getBoundingClientRect().right - px(barStyle.columnGap) : lineWidth
  const pillStyle = win.getComputedStyle(pill)
  const icon = pill.firstElementChild
  const pillChrome =
    px(pillStyle.paddingLeft) +
    px(pillStyle.paddingRight) +
    px(pillStyle.borderLeftWidth) +
    px(pillStyle.borderRightWidth) +
    (icon ? icon.getBoundingClientRect().width + px(pillStyle.columnGap) : 0)
  return { rowRoom, lineWidth, pillChrome }
}

export interface HeaderLabelsPillOptions {
  labels: readonly string[]
  /** The label's resolved `#rrggbb` color (`getLabelColor`). */
  colorOf: (label: string) => string
  /** Opens the Labels dialog anchored on the pill (any click on it, chips and `+N` included). */
  onEdit: (anchor: HTMLElement) => void
}

/**
 * Builds the header Labels pill: `<tag> +` (muted, `Add labels`) with no labels, else the tag icon
 * and the chips, fitted whenever the pill is laid out (see the module comment). Its `aria-label`
 * names every label; the `+N` badge's tooltip and `aria-label` name the hidden ones.
 */
export function createHeaderLabelsPill(doc: Document, opts: HeaderLabelsPillOptions): HTMLButtonElement {
  const { labels, colorOf } = opts
  const icon = createUiIcon(doc, 'tag', 12)
  if (labels.length === 0) {
    const plus = doc.createElement('span')
    plus.textContent = '+'
    const pill = createMetaPill(doc, { modifierClass: 'latm-meta-pill-muted', content: [icon, plus], onEdit: opts.onEdit })
    pill.title = 'Labels'
    pill.setAttribute('aria-label', 'Add labels')
    return pill
  }
  const pill = createMetaPill(doc, {
    modifierClass: 'latm-meta-pill-labels',
    content: [icon, ...createHeaderLabelChips(doc, labels, colorOf)],
    onEdit: opts.onEdit,
  })
  pill.title = 'Labels'
  pill.setAttribute('aria-label', `Labels: ${labels.join(', ')}`)
  bindHeaderLabelsFit(pill, labels, colorOf)
  return pill
}

/**
 * Re-fits `pill`'s chips now and whenever the meta bar or the previous pill resizes. The observer
 * disconnects once the pill leaves the document (a header re-render replaces it). Returns the
 * re-fit function (for tests and callers that change the row without resizing it).
 */
export function bindHeaderLabelsFit(
  pill: HTMLElement,
  labels: readonly string[],
  colorOf: (label: string) => string
): () => void {
  const doc = pill.ownerDocument
  let applied = ''
  const refit = () => {
    const layout = readHeaderLabelsLayout(pill)
    if (!layout) return
    const plan = planHeaderLabels(labels, getLabelTextMeasurer(doc, HEADER_LABEL_FONT_SIZE), layout)
    const key = `${plan.shown}|${plan.maxWidth}`
    if (key === applied) return
    applied = key
    pill.style.maxWidth = `${plan.maxWidth}px`
    pill.toggleAttribute('data-latm-labels-wrapped', plan.wrapped)
    const icon = pill.firstElementChild
    while (icon?.nextSibling) icon.nextSibling.remove()
    pill.append(...createHeaderLabelChips(doc, labels, colorOf, plan.shown))
  }
  // The plugin runs in an iframe but renders into the host document: use the pill's realm.
  const Observer = doc.defaultView?.ResizeObserver
  if (Observer) {
    let observing = false
    const observer = new Observer(() => {
      if (!pill.isConnected) {
        // Fired as a replaced header leaves the document: stop watching its old bar.
        if (observing) observer.disconnect()
        return
      }
      if (!observing) {
        // The pill is built detached; watch its bar and previous pill once it is placed.
        observing = true
        if (pill.parentElement) observer.observe(pill.parentElement)
        if (pill.previousElementSibling) observer.observe(pill.previousElementSibling)
      }
      refit()
    })
    observer.observe(pill)
  }
  return refit
}
