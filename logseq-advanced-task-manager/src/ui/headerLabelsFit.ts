/**
 * Task/Project header Labels pill (tag icon + colored chips, `<tag> +` when empty) and the fit of
 * the single-line pills row it ends (`.latm-meta-bar-single`: `Status → Priority → Project (Tasks)
 * → Dates → Labels`, never wraps).
 *
 * When the row is short, space is given up in one fixed order (`planHeaderRow`):
 * 1. Labels, down to the first label (cut short with `…` if need be) plus `+N`.
 * 2. Dates (`HEADER_FIT_RANK.dates`): the first date is cut, then hidden with the arrow. With only
 *    the first date set, the arrow and the `—` are hidden instead. A second date condensed to its
 *    time (`Dec 28, 09:00 → 10:30`) shows its day again once the first is hidden.
 * 3. Labels, down to `<tag> +N`, never cut further.
 * 4. Project: the title is cut, then hidden (icon + ticket ID left); `No Project` goes to its icon.
 * 5. Priority: icon only.
 * 6. Dates again: cut from its smallest form down to its icon and a character, then hidden
 *    altogether, its row gap freed too.
 * 7. Status: icon only.
 * From step 4 on the labels stay at `<tag> +N`: room a step frees beyond the shortfall is not
 * handed back. A step that does not apply frees nothing. Past every step the row clips.
 *
 * Sizes are read from the live DOM, so the CSS stays the one source of truth; the `HEADER_*`
 * constants are fallbacks for what it cannot give (no badge rendered yet, jsdom). Earlier pills are
 * always measured at full width (a previous fit is cleared first), so the result depends only on
 * the row's width. Chip and badge metrics are read once and kept until fonts load
 * (`HeaderChipMetrics`): with every label in `+N` there is no chip left to read, and switching to
 * the constants then would make successive fits disagree.
 *
 * Only the row is observed, since the fit itself resizes the pills; an unchanged or zero width
 * touches no DOM. Known limit: custom CSS that changes the pills' padding or font size without
 * loading a font or resizing the row is picked up by the next re-render. The pill's inline
 * `max-width` and the shrinkable last chip (`.latm-label-pill-shrink`) absorb small measuring
 * errors: only the `…` moves.
 */
import { DATE_DAY_ATTR, DATE_HOVER_SIDE_ATTR } from './dateRange'
import { chromeOf, measurerForStyle, observeRowOf, px } from './fitDom'
import { createUiIcon } from './icons'
import {
  fitLabelPills,
  fontWeightOf,
  getLabelTextMeasurer,
  minLabelPillWidth,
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
 * Width of the pill showing the first label (cut short with `…` if need be) plus `+N`, px: the
 * labels' floor before any other pill shrinks. With no labels, the `<tag> +N` width.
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

/**
 * The order in which the pills before the labels pill give way (see the module comment), lowest
 * first; pills of equal rank go in row order. `datesVanish` is Dates' second turn.
 */
export const HEADER_FIT_RANK = { dates: 1, project: 2, priority: 3, datesVanish: 4, status: 5 } as const
export type HeaderFitRank = (typeof HEADER_FIT_RANK)[keyof typeof HEADER_FIT_RANK]

/** A pill before the labels pill on the header row, as `planHeaderRow` sees it, px. */
export interface HeaderRowPill {
  /** Its full width (all of its text, up to its CSS `max-width`). */
  natural: number
  /** Narrowest its `[data-latm-fit-shrink]` part may be cut to with `…`; `natural` if never cut. */
  min: number
  /** Width with its `[data-latm-fit-drop]` parts hidden, the step after `min`; `min` if none. */
  compact: number
  /** When it is cut, then made compact (`HEADER_FIT_RANK`; default `dates`, the first). */
  rank?: HeaderFitRank
  /** Narrowest it is cut to at `datesVanish` before it is hidden; undefined: never hidden. */
  vanish?: number
}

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
 * Splits the header row between the pills before the labels pill and the labels pill, giving room
 * up in `HEADER_FIT_RANK` order (see the module comment). Each turn a pill is cut down to its `min`
 * or, if that is not enough, switched to its `compact` form; at `datesVanish` it is cut down to
 * `vanish`, then hidden. `gap` is the row's gap, one after each of `pills`. The plan depends only
 * on `lineWidth`, so widening undoes it in reverse.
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
  const turns = pills.flatMap((pill, i) => [
    { i, rank: pill.rank ?? HEADER_FIT_RANK.dates },
    ...(pill.vanish === undefined ? [] : [{ i, rank: HEADER_FIT_RANK.datesVanish }]),
  ])
  turns.sort((a, b) => a.rank - b.rank)
  /** Set once a turn past the first rank is needed: the labels then stay at `<tag> +N`. */
  let pinned = false
  for (const { i, rank } of turns) {
    const first = rank === HEADER_FIT_RANK.dates
    // Whole pixels, rounded up: a fractional floor (measured text) must never leave the labels a
    // float-noise hair short of it (they would drop to `<tag> +N` after a pill already gave way).
    const floor = first ? Math.max(labels.oneChip, labels.min) : labels.min
    const deficit = Math.ceil(floor - roomLeft() - 1e-6)
    if (deficit <= 0) continue
    if (!first) pinned = true
    const pill = pills[i]!
    const vanishing = rank === HEADER_FIT_RANK.datesVanish
    const width = widths[i]!
    const least = vanishing ? pill.vanish! : pill.min
    if (deficit <= width - least) widths[i] = width - deficit
    else if (vanishing) {
      widths[i] = 0
      hidden[i] = true
    } else {
      compact[i] = pill.compact < pill.min
      widths[i] = Math.min(pill.compact, pill.min)
    }
  }
  const labelsRoom = pinned ? Math.min(roomLeft(), labels.min) : roomLeft()
  return { widths, compact, labelsRoom, ...(hidden.some(Boolean) ? { hidden } : {}) }
}

/** Marks the part of a header pill cut with `…` first, keeping at least `keepChars` characters. */
const FIT_SHRINK_ATTR = 'data-latm-fit-shrink'
/** Marks the parts of a header pill hidden in its compact form. */
const FIT_DROP_ATTR = 'data-latm-fit-drop'
/** On a part of a header pill: the pill's `HEADER_FIT_RANK`; unmarked pills go first. */
const FIT_RANK_ATTR = 'data-latm-fit-rank'
/** Set on a header pill shown in its compact form (CSS hides its `FIT_DROP_ATTR` parts). */
export const FIT_COMPACT_ATTR = 'data-latm-fit-compact'
/** Marks a header pill that is cut down and then hidden as the last step (`HeaderRowPill.vanish`). */
const FIT_VANISH_ATTR = 'data-latm-fit-vanish'
/** Set while such a pill is cut below its smallest form (CSS ellipsizes its text). */
export const FIT_VANISHING_ATTR = 'data-latm-fit-vanishing'
/** Set once such a pill has vanished (CSS hides it). */
export const FIT_HIDDEN_ATTR = 'data-latm-fit-hidden'
/** A header pill's tooltip while it is in its compact form (its text is hidden then). */
const FIT_COMPACT_TITLE_ATTR = 'data-latm-fit-compact-title'

/** Marks `text` as hidden at `rank`, `label` then naming the icon-only pill in its tooltip. */
function markIconOnly(pill: HTMLElement, text: HTMLElement, rank: HeaderFitRank, label: string): void {
  text.setAttribute(FIT_RANK_ATTR, String(rank))
  text.setAttribute(FIT_DROP_ATTR, '')
  pill.setAttribute('aria-label', label)
  pill.setAttribute(FIT_COMPACT_TITLE_ATTR, label)
}

/** Header Status / Priority pill: its text is hidden, leaving its icon; it is never cut. */
export function markHeaderTextFit(pill: HTMLElement, text: HTMLElement, name: 'Status' | 'Priority'): void {
  const rank = name === 'Status' ? HEADER_FIT_RANK.status : HEADER_FIT_RANK.priority
  markIconOnly(pill, text, rank, `${name}: ${text.textContent ?? ''}`)
}

/** Header Project pill: the title is cut down to one character, then hidden; the ticket ID stays. */
export function markHeaderProjectFit(title: HTMLElement): void {
  title.setAttribute(FIT_SHRINK_ATTR, '1')
  title.setAttribute(FIT_RANK_ATTR, String(HEADER_FIT_RANK.project))
  title.setAttribute(FIT_DROP_ATTR, '')
}

/** Header `No Project` pill: its text is hidden, leaving the project icon; it is never cut. */
export function markHeaderNoProjectFit(pill: HTMLElement, text: HTMLElement): void {
  markIconOnly(pill, text, HEADER_FIT_RANK.project, 'Project: None')
}

/**
 * Header Dates pill: the first date (Scheduled / Start) is cut down to 3 characters, then hidden
 * with the arrow, leaving the icon and the second date (Due / Target). With the second date unset
 * (`Dec 1 → —`) the arrow and the `—` are hidden instead. An empty pill (`Dates`) keeps its width
 * until it vanishes, as every Dates pill does at `HEADER_FIT_RANK.datesVanish`.
 */
export function markHeaderDatesFit(pill: HTMLElement): void {
  pill.setAttribute(FIT_VANISH_ATTR, '')
  const first = pill.querySelector<HTMLElement>(':scope > [data-latm-date-side="first"]')
  const arrow = pill.querySelector<HTMLElement>(':scope > .latm-date-range-arrow')
  const second = pill.querySelector<HTMLElement>(':scope > [data-latm-date-side="second"]')
  if (!first || !arrow || !second) return
  const onlyFirst = second.classList.contains('latm-date-range-unset')
  arrow.setAttribute(FIT_DROP_ATTR, '')
  ;(onlyFirst ? second : first).setAttribute(FIT_DROP_ATTR, '')
  if (!onlyFirst) first.setAttribute(FIT_SHRINK_ATTR, '3')
}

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
    // Written only by the `markHeader*Fit` functions; a pill without it goes first.
    const rankAttr = el.querySelector(`:scope > [${FIT_RANK_ATTR}]`)?.getAttribute(FIT_RANK_ATTR)
    const rank = rankAttr ? (Number(rankAttr) as HeaderFitRank) : HEADER_FIT_RANK.dates
    if (shrink) {
      const style = win.getComputedStyle(shrink)
      const chars = Array.from(shrink.textContent ?? '')
      const keep = Number(shrink.getAttribute(FIT_SHRINK_ATTR)) || 1
      const width = shrink.getBoundingClientRect().width
      if (chars.length > keep) {
        const measure = measurerForStyle(el.ownerDocument, style, HEADER_LABEL_FONT_SIZE)
        const least = chromeOf(style) + measure(`${chars.slice(0, keep).join('')}…`)
        if (least < width) min = Math.ceil(natural - width + least)
      }
    }
    const drops = Array.from(el.querySelectorAll<HTMLElement>(`:scope > [${FIT_DROP_ATTR}]`))
    let compact = min
    if (drops.length > 0) {
      const gap = px(win.getComputedStyle(el).columnGap)
      compact = Math.ceil(natural - drops.reduce((sum, d) => sum + d.getBoundingClientRect().width + gap, 0))
      const condensed = el.querySelector<HTMLElement>(`:scope > [${DATE_DAY_ATTR}]`)
      if (condensed) {
        const measure = measurerForStyle(el.ownerDocument, win.getComputedStyle(condensed), HEADER_LABEL_FONT_SIZE)
        compact += Math.ceil(measure(condensed.getAttribute(DATE_DAY_ATTR) ?? ''))
        // A long day (`Dec 31, 2027 `) can take more room than the first date gives up. Cut the first
        // date only while that is wider than the compact form, so the day never ends up hidden.
        min = Math.min(natural, Math.max(min, compact + 1))
      }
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
      const measure = measurerForStyle(el.ownerDocument, style, HEADER_LABEL_FONT_SIZE)
      vanish = Math.ceil(chromeOf(style) + icon + px(style.columnGap) + sideChrome + measure('0…'))
    }
    return { el, natural, min, compact: Math.min(compact, min), rank, vanish }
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
  /** Stops re-fitting; the header's teardown calls it. */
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
  const empty = labels.length === 0
  const plus = doc.createElement('span')
  plus.textContent = '+'
  const pill = createMetaPill(doc, {
    modifierClass: empty ? 'latm-meta-pill-muted' : 'latm-meta-pill-labels',
    content: [createUiIcon(doc, 'tag', 12), ...(empty ? [plus] : createHeaderLabelChips(doc, labels, colorOf))],
    onEdit: opts.onEdit,
  })
  pill.title = 'Labels'
  pill.setAttribute('aria-label', empty ? 'Add labels' : `Labels: ${labels.join(', ')}`)
  // Without labels there are no chips to fit, but the row still has to make room for the pill.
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

  const destroy = observeRowOf(pill, {
    onResize: (bar) => {
      const win = doc.defaultView
      if (win && readLineWidth(bar, win) !== lastLineWidth) refit()
    },
    // A row hidden right now re-fits when it is shown again.
    onFontsLoaded: () => {
      metrics = null
      lastLineWidth = -1
      refit()
    },
  })
  return { refit, destroy }
}
