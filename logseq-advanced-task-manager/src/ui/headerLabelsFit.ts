/**
 * Task/Project header Labels pill (F1.6, U-69): one `createMetaPill` button holding the tag icon
 * and the colored label chips (`<tag> +` when there are none), and the fit of the single-line
 * pills row it ends.
 *
 * The pill is the last built-in pill of the header's single-line pills row (RED-3: `Status →
 * Priority → Project (Tasks) → Dates → Labels`, `.latm-meta-bar-single`, which never wraps). When
 * the row is short, space is given up in a fixed order (`planHeaderRow`, RED-9), so no pill is
 * ever squeezed below a readable minimum:
 * 1. Labels down to one label: `planHeaderLabels` shows as many labels as fit the room the row
 *    leaves it (`fitLabelPills`, the same rule as the Tables' Labels column: whole pills in order,
 *    the next one cut short with `…` when at least `MIN_VISIBLE_CHARS` fit, the rest counted in
 *    the shared `+N` badge), down to the first label cut short plus `+N`
 *    (`headerLabelsOneChipWidth`).
 * 2. Dates (fit stage 1, `markHeaderDatesFit`): the first date is cut with `…`, then hidden with
 *    the arrow, leaving the icon and the second date. With only the first date set (`Dec 1 → —`)
 *    the arrow and the `—` are hidden instead, leaving the icon and the first date.
 * 3. Labels down to `<tag> +N` (every label in the badge, `headerLabelsMinWidth`), never cut
 *    further.
 * 4. Project (Tasks, fit stage 2, `markHeaderProjectFit`): the title is cut with `…`, then
 *    hidden, leaving the icon and the ticket ID. An unset `No Project` pill
 *    (`markHeaderNoProjectFit`) goes straight to its icon.
 * 5. Priority (`markHeaderTextFit`, `late`): its text is hidden, leaving the icon (name kept in
 *    `aria-label`, and in the tooltip while compact).
 * 6. Dates (`vanish`, `markHeaderDatesFit`): cut further with `…` from its smallest form down to
 *    its icon and a character (`data-latm-fit-vanishing`), then hidden altogether
 *    (`data-latm-fit-hidden`, its row gap freed too).
 * 7. Status (`late`, the row's first late pill): icon only, always the very last step.
 * Once any step past 2 is taken, the labels stay at `<tag> +N` even when a step frees more room
 * than was short (it is never handed back to the labels), and never go below it.
 * A shrinking pill gets an inline `width` (or `data-latm-fit-compact`). A step that does not apply (no labels, one label, no second date, no
 * project) frees nothing and the next one follows. Only past every step does the row clip at its
 * edge.
 *
 * Everything is read from the live DOM, so the CSS stays the one source of truth: the row's
 * content box and gap, each earlier pill's full width (any width a previous fit gave it is
 * cleared first) and `min-width`, the pill's padding/border/icon/gap, and a rendered chip's (and,
 * once shown, the `+N` badge's) padding, border and font size; label widths come from
 * `getLabelTextMeasurer` at that font size. The `HEADER_*` constants are only fallbacks for a
 * value the DOM cannot give (no badge rendered yet, no stylesheet as in jsdom). The chip and badge
 * metrics are read once, from the first ones rendered, and kept (`HeaderChipMetrics`): with every
 * label in `+N` there is no chip left to read, and falling back to the constants then would make
 * successive fits disagree. They are read again only once fonts finish loading.
 *
 * A `ResizeObserver` on the row alone re-fits when its width changes (window, sidebar); the pills
 * are not observed, since the fit itself resizes them, and property edits re-render the whole
 * header, which fits afresh. An unchanged width, or none (hidden row), touches no DOM. Known limit:
 * a theme or custom CSS change that alters the pills' padding or font size without loading a font
 * or resizing the row is only picked up by the next re-render (which reads the metrics again); the
 * plugin's own pill sizes are fixed px, the same in light and dark. Because the
 * earlier pills are always measured at full width, the result depends only on the row's width,
 * never on the previous fit. The pill also gets an inline `max-width` of the room it was fitted to, and
 * the last shown chip is CSS-shrinkable (`.latm-label-pill-shrink`), so a small measuring error
 * only moves the `…` instead of pushing the pill past the row's edge.
 */
import { DATE_HOVER_SIDE_ATTR } from './dateRange'
import { createUiIcon } from './icons'
import {
  fitLabelPills,
  fontWeightOf,
  getLabelTextMeasurer,
  minLabelPillWidth,
  onLabelFontsLoaded,
  type LabelTextMeasurer,
} from './labelFit'
import { createHeaderLabelChips, createMetaPill } from './metaPill'

/** Fallback gap between the chips and before `+N` (`.latm-meta-pill-labels` gap), px. */
export const HEADER_CHIP_GAP = 5
/** Fallback chip padding + border (`.latm-label-chip`: 8px + 1px a side), px. */
export const HEADER_CHIP_CHROME = 18
/** Fallback `+N` badge padding + border (`.latm-progress-pill`: 7px a side, no border), px. */
export const HEADER_BADGE_CHROME = 14
/** Fallback chip font size (`.latm-label-chip`), px. */
export const HEADER_LABEL_FONT_SIZE = 11.5
/** Fallback chip font weight (`.latm-label-chip`). */
const HEADER_LABEL_FONT_WEIGHT = 600
/** Kept free of the measured room so sub-pixel rounding never wraps the pill. */
const ROOM_SLACK = 1

/** Live layout the header labels pill is fitted to, px. */
export interface HeaderLabelsLayout {
  /**
   * Room the row leaves the labels pill (`planHeaderRow`'s `labelsRoom`: the row content width
   * minus the other pills, as wide as the row lets them be, and the row gaps).
   */
  rowRoom: number
  /** The pill's own horizontal padding + border + tag icon + the gap after the icon. */
  pillChrome: number
  /** Gap between chips and before `+N` (the pill's flex gap). */
  gap: number
  /** A chip's horizontal padding + border. */
  chipChrome: number
  /** The `+N` badge's horizontal padding + border. */
  badgeChrome: number
}

export interface HeaderLabelsPlan {
  /** Labels shown as chips (the first `shown`); the rest go in the `+N` badge. */
  shown: number
  /** Outer width the pill is capped at (its inline `max-width`); never below `<tag> +N`. */
  maxWidth: number
}

/**
 * Width of the smallest form of the pill, `<tag> +N` with every label in the badge, px. Nothing
 * on the row ever makes the pill narrower than this (`planHeaderRow` shrinks the other pills).
 */
export function headerLabelsMinWidth(
  labels: readonly string[],
  measure: LabelTextMeasurer,
  layout: Pick<HeaderLabelsLayout, 'pillChrome' | 'badgeChrome'>
): number {
  return Math.ceil(layout.pillChrome + measure(`+${labels.length}`) + layout.badgeChrome)
}

/**
 * Width of the pill showing one label (the first, cut short with `…` if need be) plus `+N` for
 * the others, px: the labels' floor before any other pill shrinks (step 1 of the module comment).
 * Below it `planHeaderLabels` shows `<tag> +N`. With no labels, the `<tag> +N` width.
 */
export function headerLabelsOneChipWidth(
  labels: readonly string[],
  measure: LabelTextMeasurer,
  layout: Pick<HeaderLabelsLayout, 'pillChrome' | 'gap' | 'chipChrome' | 'badgeChrome'>
): number {
  const n = labels.length
  if (n === 0) return headerLabelsMinWidth(labels, measure, layout)
  // `+${n - 1}` is the widest the badge can get, so this threshold errs toward eliding, never
  // toward clipping.
  const badge = n > 1 ? layout.gap + measure(`+${n - 1}`) + layout.badgeChrome : 0
  return layout.pillChrome + minLabelPillWidth(labels[0]!, measure, layout.chipChrome) + badge
}

/** Decides how the header labels pill fits `layout` (see the module comment); it never wraps. */
export function planHeaderLabels(
  labels: readonly string[],
  measure: LabelTextMeasurer,
  layout: HeaderLabelsLayout
): HeaderLabelsPlan {
  const { rowRoom, pillChrome, gap, badgeChrome } = layout
  const room = Math.max(0, Math.floor(rowRoom) - ROOM_SLACK)
  if (labels.length === 0) return { shown: 0, maxWidth: room }
  // `<tag> +N` is never cut: past the row's edge it is clipped with the row instead of crushed.
  const maxWidth = Math.max(room, headerLabelsMinWidth(labels, measure, layout))
  // Too little room even for the first label cut short plus `+N`: `<tag> +N` (every label in the
  // badge), never a second line.
  if (rowRoom < headerLabelsOneChipWidth(labels, measure, layout)) return { shown: 0, maxWidth }
  const { shown } = fitLabelPills(labels, measure, {
    available: room - pillChrome,
    gap,
    pillChrome: layout.chipChrome,
    badgeChrome,
  })
  return { shown, maxWidth }
}

/** A pill before the labels pill on the header row, as `planHeaderRow` sees it, px. */
export interface HeaderRowPill {
  /** Its full width (all of its text, up to its CSS `max-width`). */
  natural: number
  /**
   * The narrowest its `[data-latm-fit-shrink]` part may be cut to with `…` (a few characters
   * left); `natural` for a pill that never shrinks.
   */
  min: number
  /**
   * Its width with its `[data-latm-fit-drop]` parts hidden (`data-latm-fit-compact`), the step
   * after `min`; `min` for a pill with no such form.
   */
  compact: number
  /**
   * When it gives way (`data-latm-fit-stage`): `1` (Dates) right after the labels reach one
   * label, `2` (Project) only once the labels are down to `<tag> +N`. Irrelevant for a pill that
   * never shrinks; defaults to `1`.
   */
  stage?: HeaderFitStage
  /**
   * Gives way only after every staged pill (`markHeaderTextFit`: Status, Priority), switched to
   * its compact form; late pills give way in reverse row order. Its `stage` is ignored.
   */
  late?: boolean
  /**
   * Narrowest it may be cut to (from its smallest form) before it vanishes, past every other
   * step (Dates only); undefined for a pill that never vanishes.
   */
  vanish?: number
}

/** Fit stage of a shrinkable header pill (see `HeaderRowPill.stage`). */
export type HeaderFitStage = 1 | 2

/** The two floors of the labels pill on the row, px (see the module comment). */
export interface HeaderRowLabels {
  /** One label (cut short if need be) plus `+N`: `headerLabelsOneChipWidth`. */
  oneChip: number
  /** `<tag> +N`: `headerLabelsMinWidth` (the rendered pill's width when it holds no labels). */
  min: number
}

export interface HeaderRowPlan {
  /** Width of each pill in `pills`, in order (`natural` unless it had to give way). */
  widths: number[]
  /** Which pills take their compact form (their width is then `compact`). */
  compact: boolean[]
  /** Room left for the labels pill (below `labels.min` only when even that could not be found). */
  labelsRoom: number
  /** Which pills vanished (`vanish`), their row gap freed too; present only when one did. */
  hidden?: boolean[]
}

/**
 * Splits the header row between the pills before the labels pill and the labels pill (see the
 * module comment): the labels pill gives way first, down to `labels.oneChip`; then each stage-1
 * pill (Dates) in row order; then the labels, down to `labels.min` (`<tag> +N`); then each stage-2
 * pill (Project). A pill is first cut down to its `min`, then, if that is still not enough,
 * switched to its `compact` form (any room that frees beyond the shortfall goes to the labels).
 * Then the non-Status `late` pills (Priority), then Dates is cut until it vanishes (`vanish`),
 * and last Status. Once a step past 1 shrinks a pill, `labelsRoom` is capped at `labels.min`. A
 * pill with `min === compact === natural` never shrinks. `gap` is the row's gap, one after each
 * of `pills`. The plan depends only on `lineWidth`, so widening undoes it in reverse.
 */
export function planHeaderRow(
  lineWidth: number,
  gap: number,
  pills: readonly HeaderRowPill[],
  labels: HeaderRowLabels
): HeaderRowPlan {
  const widths = pills.map((p) => p.natural)
  const compact = pills.map(() => false)
  const hidden = pills.map(() => false)
  const roomLeft = () => lineWidth - widths.reduce((sum, w, i) => (hidden[i] ? sum : sum + w + gap), 0)
  const late = pills.map((_, i) => i).filter((i) => pills[i]!.late)
  // Status: the row's first late pill, always the very last to give way.
  const status = late[0]
  /** Set once a step past 2 (Dates' compact form) shrinks a pill: the labels then stay `<tag> +N`. */
  let pinned = false
  const shrinkStage = (stage: HeaderFitStage | 'late' | 'status', floor: number) => {
    // Whole pixels, rounded up: a fractional floor (measured text) must never leave the labels a
    // float-noise hair short of it (they would drop to `<tag> +N` after a pill already gave way).
    let deficit = Math.ceil(floor - roomLeft() - 1e-6)
    if (deficit > 0 && stage !== 1) pinned = true
    const indices = pills.map((_, i) => i)
    const order =
      stage === 'status'
        ? late.slice(0, 1)
        : stage === 'late'
          ? late.filter((i) => i !== status).reverse()
          : indices.filter((i) => !pills[i]!.late && (pills[i]!.stage ?? 1) === stage)
    for (const i of order) {
      if (deficit <= 0) break
      const { natural, min, compact: compactWidth } = pills[i]!
      const cut = Math.max(0, natural - min)
      if (deficit <= cut) {
        widths[i] = natural - deficit
        deficit = 0
      } else if (compactWidth < min) {
        widths[i] = compactWidth
        compact[i] = true
        deficit -= natural - compactWidth
      } else {
        widths[i] = min
        deficit -= cut
      }
    }
  }
  shrinkStage(1, Math.max(labels.oneChip, labels.min))
  // Stage-1 pills are now at their smallest unless the labels still have one label; either way
  // the labels may now go down to `<tag> +N` before the stage-2 pills give way.
  shrinkStage(2, labels.min)
  // Past every staged pill: Priority goes icon only.
  shrinkStage('late', labels.min)
  // Then Dates is cut with `…` until it vanishes.
  let deficit = Math.ceil(labels.min - roomLeft() - 1e-6)
  if (deficit > 0) pinned = true
  pills.forEach(({ vanish }, i) => {
    if (deficit <= 0 || vanish === undefined) return
    const cut = Math.max(0, widths[i]! - vanish)
    if (deficit <= cut) {
      widths[i] = widths[i]! - deficit
      deficit = 0
    } else {
      deficit -= widths[i]! + gap
      widths[i] = 0
      hidden[i] = true
    }
  })
  // Last of all, Status goes icon only.
  shrinkStage('status', labels.min)
  // Room a step freed beyond the shortfall is not handed back to the labels once pinned.
  const labelsRoom = pinned ? Math.min(roomLeft(), labels.min) : roomLeft()
  return { widths, compact, labelsRoom, ...(hidden.some(Boolean) ? { hidden } : {}) }
}

/** Marks the part of a header pill cut with `…` first, keeping at least `keepChars` characters. */
const FIT_SHRINK_ATTR = 'data-latm-fit-shrink'
/** Marks the parts of a header pill hidden in its compact form. */
const FIT_DROP_ATTR = 'data-latm-fit-drop'
/** On a part of a shrinkable header pill: the pill's `HeaderFitStage` (`planHeaderRow`). */
const FIT_STAGE_ATTR = 'data-latm-fit-stage'
/** Set on a header pill shown in its compact form (CSS hides its `FIT_DROP_ATTR` parts). */
export const FIT_COMPACT_ATTR = 'data-latm-fit-compact'
/** Marks a header pill that is cut down and then hidden as the last step (`HeaderRowPill.vanish`). */
const FIT_VANISH_ATTR = 'data-latm-fit-vanish'
/** Set while such a pill is cut below its smallest form (CSS ellipsizes its text). */
export const FIT_VANISHING_ATTR = 'data-latm-fit-vanishing'
/** Set once such a pill has vanished (CSS hides it). */
export const FIT_HIDDEN_ATTR = 'data-latm-fit-hidden'
/** Marks a header pill that gives way after all the others (`HeaderRowPill.late`). */
const FIT_LATE_ATTR = 'data-latm-fit-late'
/** A header pill's tooltip while it is in its compact form (its text is hidden then). */
const FIT_COMPACT_TITLE_ATTR = 'data-latm-fit-compact-title'

/**
 * Header Status / Priority pill: the last to give way (`late`, Priority before Status); its text
 * is then hidden, leaving its icon, never cut with `…`. Its name (`<name>: <text>`) is its
 * `aria-label`, and its tooltip while compact.
 */
export function markHeaderTextFit(pill: HTMLElement, text: HTMLElement, name: string): void {
  text.setAttribute(FIT_DROP_ATTR, '')
  pill.setAttribute(FIT_LATE_ATTR, '')
  const label = `${name}: ${text.textContent ?? ''}`
  pill.setAttribute('aria-label', label)
  pill.setAttribute(FIT_COMPACT_TITLE_ATTR, label)
}

/**
 * Header Project pill (Tasks): when the row is short, and only once the labels are down to
 * `<tag> +N` (fit stage 2, the last step), the title is cut with `…` down to one character, then
 * hidden, leaving the icon and the ticket ID, which is never cut.
 */
export function markHeaderProjectFit(title: HTMLElement): void {
  title.setAttribute(FIT_SHRINK_ATTR, '1')
  title.setAttribute(FIT_STAGE_ATTR, '2')
  title.setAttribute(FIT_DROP_ATTR, '')
}

/**
 * Header `No Project` pill (Tasks): at the Project step (fit stage 2) its text is hidden, leaving
 * the project icon; it is never cut with `…`. Named `Project: None` in its `aria-label`, and in its
 * tooltip while compact.
 */
export function markHeaderNoProjectFit(pill: HTMLElement, text: HTMLElement): void {
  text.setAttribute(FIT_STAGE_ATTR, '2')
  text.setAttribute(FIT_DROP_ATTR, '')
  const label = 'Project: None'
  pill.setAttribute('aria-label', label)
  pill.setAttribute(FIT_COMPACT_TITLE_ATTR, label)
}

/**
 * Header Dates pill: when the row is short, right after the labels are down to one label (fit
 * stage 1), the first date (Scheduled / Start) is cut with `…`
 * down to 3 characters, then hidden with the arrow, leaving the icon and the second date (Due /
 * Target), which is never cut by that step. With the second date unset (`Dec 1 → —`) that step hides
 * the arrow and the `—` instead, leaving the icon and the first date, so the arrow is never cut.
 * An empty pill (`Dates`) keeps its width. Every
 * Dates pill is also the last to go (`vanish`): past every other step it is cut with `…`, then
 * hidden.
 */
export function markHeaderDatesFit(pill: HTMLElement): void {
  pill.setAttribute(FIT_VANISH_ATTR, '')
  const first = pill.querySelector<HTMLElement>(':scope > [data-latm-date-side="first"]')
  const arrow = pill.querySelector<HTMLElement>(':scope > .latm-date-range-arrow')
  const second = pill.querySelector<HTMLElement>(':scope > [data-latm-date-side="second"]')
  if (!first || !arrow || !second) return
  if (second.classList.contains('latm-date-range-unset')) {
    arrow.setAttribute(FIT_DROP_ATTR, '')
    second.setAttribute(FIT_DROP_ATTR, '')
    return
  }
  first.setAttribute(FIT_SHRINK_ATTR, '3')
  first.setAttribute(FIT_STAGE_ATTR, '1')
  first.setAttribute(FIT_DROP_ATTR, '')
  arrow.setAttribute(FIT_DROP_ATTR, '')
}

const px = (v: string | null | undefined) => {
  const n = parseFloat(v ?? '')
  return Number.isFinite(n) ? n : 0
}

/** Horizontal padding + border of a computed style, px. */
const chromeOf = (style: CSSStyleDeclaration) =>
  px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth)

/** What the fit reads from a rendered chip and `+N` badge (see the module comment). */
export interface HeaderChipMetrics {
  chipChrome: number
  fontSize: number
  fontWeight: number
  /** Undefined until a `+N` badge was rendered. */
  badgeChrome?: number
}

/** The rendered `+N` badge's padding + border; undefined with no badge. */
function readBadgeChrome(pill: HTMLElement): number | undefined {
  const badge = pill.querySelector<HTMLElement>('[data-latm-labels-more]')
  const win = pill.ownerDocument.defaultView
  if (!badge || !win) return undefined
  return chromeOf(win.getComputedStyle(badge)) || HEADER_BADGE_CHROME
}

/** Metrics of `pill`'s first rendered chip (and badge, if any); null with no chip. */
function readChipMetrics(pill: HTMLElement): HeaderChipMetrics | null {
  const chip = pill.querySelector<HTMLElement>('.latm-label-chip')
  const win = pill.ownerDocument.defaultView
  if (!chip || !win) return null
  const style = win.getComputedStyle(chip)
  return {
    chipChrome: chromeOf(style) || HEADER_CHIP_CHROME,
    fontSize: px(style.fontSize) || HEADER_LABEL_FONT_SIZE,
    fontWeight: fontWeightOf(style, HEADER_LABEL_FONT_WEIGHT),
    badgeChrome: readBadgeChrome(pill),
  }
}

/** Content-box width of the pills row; 0 or less while it is hidden or not laid out. */
function readLineWidth(bar: HTMLElement, win: Window): number {
  const width = bar.getBoundingClientRect().width
  return width > 0 ? width - chromeOf(win.getComputedStyle(bar)) : 0
}

/** What a live read adds to the labels layout: the chip font and the row's pills. */
export interface MeasuredHeaderLabelsLayout extends Omit<HeaderLabelsLayout, 'rowRoom'> {
  fontSize: number
  fontWeight: number
  /** The row's content-box width. */
  lineWidth: number
  /** The row's gap between pills. */
  rowGap: number
  /** The pills before the labels pill, with the elements they were read from. */
  pills: Array<HeaderRowPill & { el: HTMLElement }>
  /** The labels pill's own width as rendered (its `natural` when it holds no labels). */
  pillWidth: number
}

/**
 * Reads `pill`'s row from the live DOM, or null while it is detached or not laid out (e.g. a
 * hidden header, or jsdom), when nothing in the DOM is touched. Each earlier pill is read at its
 * full width: a width an earlier fit gave it is cleared first (same task, so nothing is painted
 * in between). A pill is shrinkable when its CSS `min-width` is a length below that width.
 * `metrics` are the chip and badge metrics to use (default: read from the rendered ones, else the
 * `HEADER_*` fallbacks).
 */
export function readHeaderLabelsLayout(
  pill: HTMLElement,
  metrics: HeaderChipMetrics | null = readChipMetrics(pill)
): MeasuredHeaderLabelsLayout | null {
  const bar = pill.parentElement
  const win = pill.ownerDocument.defaultView
  if (!bar || !win || !pill.isConnected) return null
  // Read before the resets below: the row's width never depends on its pills.
  const lineWidth = readLineWidth(bar, win)
  if (lineWidth <= 0) return null
  const before: HTMLElement[] = []
  for (let el = bar.firstElementChild; el && el !== pill; el = el.nextElementSibling) {
    if (el instanceof win.HTMLElement) before.push(el)
  }
  for (const el of before) {
    if (el.style.width) el.style.width = ''
    el.removeAttribute(FIT_VANISHING_ATTR)
    el.removeAttribute(FIT_HIDDEN_ATTR)
    if (el.hasAttribute(FIT_COMPACT_ATTR)) {
      el.removeAttribute(FIT_COMPACT_ATTR)
      if (el.hasAttribute(FIT_COMPACT_TITLE_ATTR)) el.removeAttribute('title')
    }
  }
  const pills = before.map((el) => {
    const natural = Math.ceil(el.getBoundingClientRect().width)
    let min = natural
    const shrink = el.querySelector<HTMLElement>(`:scope > [${FIT_SHRINK_ATTR}]`)
    const stage: HeaderFitStage = el.querySelector(`:scope > [${FIT_STAGE_ATTR}="2"]`) ? 2 : 1
    if (shrink) {
      const style = win.getComputedStyle(shrink)
      const chars = Array.from(shrink.textContent ?? '')
      const keep = Number(shrink.getAttribute(FIT_SHRINK_ATTR)) || 1
      const width = shrink.getBoundingClientRect().width
      if (chars.length > keep) {
        const measure = getLabelTextMeasurer(
          el.ownerDocument,
          px(style.fontSize) || HEADER_LABEL_FONT_SIZE,
          fontWeightOf(style)
        )
        const least = chromeOf(style) + measure(`${chars.slice(0, keep).join('')}…`)
        if (least < width) min = Math.ceil(natural - width + least)
      }
    }
    const drops = Array.from(el.querySelectorAll<HTMLElement>(`:scope > [${FIT_DROP_ATTR}]`))
    let compact = min
    if (drops.length > 0) {
      const gap = px(win.getComputedStyle(el).columnGap)
      compact = Math.ceil(natural - drops.reduce((sum, d) => sum + d.getBoundingClientRect().width + gap, 0))
    }
    let vanish: number | undefined
    if (el.hasAttribute(FIT_VANISH_ATTR)) {
      // Its icon and one character plus `…`, in the padded date side left at that point
      // (`Dates` has none): below that it is hidden instead.
      const style = win.getComputedStyle(el)
      const iconEl = el.firstElementChild
      const icon = iconEl && !(iconEl instanceof win.HTMLSpanElement) ? iconEl.getBoundingClientRect().width : 0
      const side = el.querySelector<HTMLElement>(`:scope > .latm-date-range-side:not([${FIT_DROP_ATTR}])`)
      const sideChrome = side ? chromeOf(win.getComputedStyle(side)) : 0
      const measure = getLabelTextMeasurer(
        el.ownerDocument,
        px(style.fontSize) || HEADER_LABEL_FONT_SIZE,
        fontWeightOf(style)
      )
      vanish = Math.ceil(chromeOf(style) + icon + px(style.columnGap) + sideChrome + measure('0…'))
    }
    return { el, natural, min, compact: Math.min(compact, min), stage, late: el.hasAttribute(FIT_LATE_ATTR), vanish }
  })
  const pillStyle = win.getComputedStyle(pill)
  const gap = px(pillStyle.columnGap) || HEADER_CHIP_GAP
  const icon = pill.firstElementChild
  const pillChrome = chromeOf(pillStyle) + (icon ? icon.getBoundingClientRect().width + gap : 0)
  return {
    lineWidth,
    rowGap: px(win.getComputedStyle(bar).columnGap),
    pills,
    pillWidth: Math.ceil(pill.getBoundingClientRect().width),
    pillChrome,
    gap,
    chipChrome: metrics?.chipChrome ?? HEADER_CHIP_CHROME,
    badgeChrome: metrics?.badgeChrome ?? readBadgeChrome(pill) ?? HEADER_BADGE_CHROME,
    fontSize: metrics?.fontSize ?? HEADER_LABEL_FONT_SIZE,
    fontWeight: metrics?.fontWeight ?? HEADER_LABEL_FONT_WEIGHT,
  }
}

export interface HeaderLabelsPillOptions {
  labels: readonly string[]
  /** The label's resolved `#rrggbb` color (`getLabelColor`). */
  colorOf: (label: string) => string
  /** Opens the Labels dialog anchored on the pill (any click on it, chips and `+N` included). */
  onEdit: (anchor: HTMLElement) => void
}

export interface HeaderLabelsPill {
  pill: HTMLButtonElement
  /** Stops re-fitting (disconnects the `ResizeObserver`); the header's teardown calls it. */
  destroy: () => void
}

/**
 * Builds the header Labels pill: `<tag> +` (muted, `Add labels`) with no labels, else the tag icon
 * and the chips, fitted whenever the pill is laid out (see the module comment). Its `aria-label`
 * names every label; the `+N` badge's tooltip and `aria-label` name the hidden ones. The caller
 * registers `destroy` with the header's controllers so a re-render or unmount stops the observer.
 */
export function createHeaderLabelsPill(doc: Document, opts: HeaderLabelsPillOptions): HeaderLabelsPill {
  const { labels, colorOf } = opts
  const icon = createUiIcon(doc, 'tag', 12)
  if (labels.length === 0) {
    const plus = doc.createElement('span')
    plus.textContent = '+'
    const pill = createMetaPill(doc, { modifierClass: 'latm-meta-pill-muted', content: [icon, plus], onEdit: opts.onEdit })
    pill.title = 'Labels'
    pill.setAttribute('aria-label', 'Add labels')
    // No chips to fit, but the row still has to make room for the pill.
    const { destroy } = bindHeaderLabelsFit(pill, [], colorOf)
    return { pill, destroy }
  }
  const pill = createMetaPill(doc, {
    modifierClass: 'latm-meta-pill-labels',
    content: [icon, ...createHeaderLabelChips(doc, labels, colorOf)],
    onEdit: opts.onEdit,
  })
  pill.title = 'Labels'
  pill.setAttribute('aria-label', `Labels: ${labels.join(', ')}`)
  const { destroy } = bindHeaderLabelsFit(pill, labels, colorOf)
  return { pill, destroy }
}

/** Drops the hover state of a first date the fit just hid (no `mouseleave` tells it so). */
function clearHiddenDateHover(el: HTMLElement): void {
  const side = el.getAttribute(DATE_HOVER_SIDE_ATTR)
  if (!side || !el.querySelector(`:scope > [data-latm-date-side="${side}"][${FIT_DROP_ATTR}]`)) return
  el.removeAttribute(DATE_HOVER_SIDE_ATTR)
  el.removeAttribute('title')
}

/**
 * Re-fits the row (see the module comment) whenever the row's width changes and once fonts finish
 * loading; `refit` does so now, whatever the width.
 * `destroy` stops both (the header's teardown); as a backstop they also stop when either fires
 * after the pill left the document.
 */
export function bindHeaderLabelsFit(
  pill: HTMLElement,
  labels: readonly string[],
  colorOf: (label: string) => string
): { refit: () => void; destroy: () => void } {
  const doc = pill.ownerDocument
  let applied = ''
  /** Row width of the last fit; -1 forces the next one. */
  let lastLineWidth = -1
  /** From the first rendered chip and badge, kept until fonts load (see the module comment). */
  let metrics: HeaderChipMetrics | null = null

  const renderChips = (shown: number) => {
    const icon = pill.firstElementChild
    while (icon?.nextSibling) icon.nextSibling.remove()
    pill.append(...createHeaderLabelChips(doc, labels, colorOf, shown))
  }

  const fit = () => {
    const layout = readHeaderLabelsLayout(pill, metrics)
    if (!layout) return
    lastLineWidth = layout.lineWidth
    const measure = getLabelTextMeasurer(doc, layout.fontSize, layout.fontWeight)
    const row = planHeaderRow(
      layout.lineWidth,
      layout.rowGap,
      layout.pills,
      labels.length > 0
        ? { oneChip: headerLabelsOneChipWidth(labels, measure, layout), min: headerLabelsMinWidth(labels, measure, layout) }
        : { oneChip: layout.pillWidth, min: layout.pillWidth }
    )
    // The earlier pills were read at full width; give the ones that must give way their width.
    layout.pills.forEach(({ el, natural, compact }, i) => {
      const width = row.widths[i]!
      if (row.hidden?.[i]) {
        el.setAttribute(FIT_HIDDEN_ATTR, '')
        return
      }
      if (row.compact[i]) {
        el.setAttribute(FIT_COMPACT_ATTR, '')
        clearHiddenDateHover(el)
        const title = el.getAttribute(FIT_COMPACT_TITLE_ATTR)
        if (title) el.title = title
      }
      const full = row.compact[i] ? compact : natural
      if (width < full) {
        el.style.width = `${width}px`
        // Below its smallest form (the vanish step): every text part may be cut with `…`.
        if (width < compact) el.setAttribute(FIT_VANISHING_ATTR, '')
      }
    })
    if (labels.length === 0) return
    const plan = planHeaderLabels(labels, measure, { ...layout, rowRoom: row.labelsRoom })
    const key = `${plan.shown}|${plan.maxWidth}`
    if (key === applied) return
    applied = key
    pill.style.maxWidth = `${plan.maxWidth}px`
    renderChips(plan.shown)
    // The first badge just rendered: if its chrome is not what this fit assumed, fit once more now
    // (the width guard would otherwise keep the wrong plan until the next resize).
    if (metrics && metrics.badgeChrome === undefined) {
      metrics.badgeChrome = readBadgeChrome(pill)
      if (metrics.badgeChrome !== undefined && metrics.badgeChrome !== layout.badgeChrome) fit()
    }
  }

  const refit = () => {
    const bar = pill.parentElement
    const win = doc.defaultView
    if (!bar || !win || !pill.isConnected || readLineWidth(bar, win) <= 0) return
    if (labels.length > 0 && !metrics) {
      // After a font load every label may be in `+N`: render a chip to read.
      if (!pill.querySelector('.latm-label-chip')) {
        renderChips(labels.length)
        applied = ''
      }
      metrics = readChipMetrics(pill)
    }
    fit()
  }

  // The plugin runs in an iframe but renders into the host document: use the pill's realm.
  const win = doc.defaultView
  const Observer = win?.ResizeObserver
  if (!win || !Observer) return { refit, destroy: () => {} }
  let observingRow = false
  const observer = new Observer(() => {
    const bar = pill.parentElement
    if (!pill.isConnected || !bar) {
      if (observingRow) destroy()
      return
    }
    if (!observingRow) {
      // The pill is built detached; once it is placed, follow its row alone.
      observingRow = true
      observer.unobserve(pill)
      observer.observe(bar)
    }
    if (readLineWidth(bar, win) !== lastLineWidth) refit()
  })
  const offFonts = onLabelFontsLoaded(doc, () => {
    if (!pill.isConnected) {
      if (observingRow) destroy()
      return
    }
    // A row hidden right now re-fits when it is shown again.
    metrics = null
    lastLineWidth = -1
    refit()
  })
  const destroy = () => {
    observer.disconnect()
    offFonts()
  }
  observer.observe(pill)
  return { refit, destroy }
}
