/**
 * Table Labels column fit (U-48; shared by the Tasks and Projects tables since U-53, and by the
 * Task/Project header Labels pill since U-69, see `ui/headerLabelsFit.ts`): which label pills fit
 * in the column's fixed width (or the room left on the header's first row).
 *
 * Pills are placed in order, each at its full width while it fits. The first pill that doesn't
 * fit is still shown, cut short with `…`, when at least `MIN_VISIBLE_CHARS` of its name (plus the
 * ellipsis) fit; otherwise it is hidden. Every label after the last shown pill is counted in a
 * `+N` badge, whose width is reserved while placing pills. The first pill is always shown (cut
 * short when it alone is wider than the column), so `Short`, `Long label name`, `QA` renders as
 * `(Short) (Long…) (+1)` (where the `…` falls depends on the font).
 *
 * The Task/Project Properties table (RED-8, `ui/propsRowFit.ts`) uses the same rule for its
 * Labels, select, multi-select and Page link rows, with a stricter `minChars` of
 * `PROPS_FIT_MIN_CHARS` (10) and the room read from the live row instead of a fixed width.
 *
 * Widths are computed from the label text (`LabelTextMeasurer`), not read from the DOM, so a
 * table of thousands of rows (built detached, `content-visibility: auto`) needs no layout pass.
 * The CSS still truncates the last shown pill (`.latm-label-pill-shrink`), so a small measuring
 * error only changes where its `…` falls.
 */

/** Width of `text` in px at the table pill font. */
export type LabelTextMeasurer = (text: string) => number

/** Fewest characters of a cut-short pill's name worth showing (U-48). */
export const MIN_VISIBLE_CHARS = 3

export interface LabelFitMetrics {
  /** Content width of the labels cell, px. */
  available: number
  /** Gap between pills and before the `+N` badge, px. */
  gap: number
  /** A pill's horizontal padding + border, px. */
  pillChrome: number
  /** The `+N` badge's horizontal padding + border, px. */
  badgeChrome: number
  /**
   * Fewest characters of a cut-short pill's name worth showing (default `MIN_VISIBLE_CHARS`);
   * a pill whose name has no more than this many characters is shown whole or not at all.
   */
  minChars?: number
  /** Measures the `+N` badge's text when its font differs from the pills' (default: `measure`). */
  measureBadge?: LabelTextMeasurer
}

export interface LabelFit {
  /** Labels shown as pills (the first `shown` labels); the rest go in the `+N` badge. */
  shown: number
  /** Whether the last shown pill is expected to be cut short. */
  truncated: boolean
}

/**
 * Narrowest a pill for `label` is worth showing: its full width when the name has at most
 * `minChars` characters, else those characters plus `…`.
 */
export function minLabelPillWidth(
  label: string,
  measure: LabelTextMeasurer,
  pillChrome: number,
  minChars: number = MIN_VISIBLE_CHARS
): number {
  const chars = Array.from(label)
  return chars.length <= minChars
    ? measure(label) + pillChrome
    : measure(`${chars.slice(0, minChars).join('')}…`) + pillChrome
}

/** Decides how many of `labels` fit as pills (see the module comment). */
export function fitLabelPills(
  labels: readonly string[],
  measure: LabelTextMeasurer,
  metrics: LabelFitMetrics
): LabelFit {
  const n = labels.length
  if (n === 0) return { shown: 0, truncated: false }
  const { available, gap, pillChrome, badgeChrome, minChars = MIN_VISIBLE_CHARS } = metrics
  const measureBadge = metrics.measureBadge ?? measure
  const badge = (hidden: number) => (hidden > 0 ? gap + measureBadge(`+${hidden}`) + badgeChrome : 0)
  let used = 0
  for (let i = 0; i < n; i++) {
    const label = labels[i]!
    const lead = i === 0 ? 0 : gap
    const room = available - used - lead - badge(n - i - 1)
    const full = measure(label) + pillChrome
    if (full <= room) {
      used += lead + full
      continue
    }
    if (i === 0) return { shown: 1, truncated: true }
    return minLabelPillWidth(label, measure, pillChrome, minChars) <= room
      ? { shown: i + 1, truncated: true }
      : { shown: i, truncated: false }
  }
  return { shown: n, truncated: false }
}

/** Pill font of `.latm-row-label-chip` (weight 600, 11px), family taken from the page. */
const PILL_FONT_WEIGHT = 600
const PILL_FONT_SIZE = 11
/** Average glyph width (em) used when no canvas is available (e.g. jsdom). */
const FALLBACK_EM_PER_CHAR = 0.6
const CACHE_LIMIT = 4000

/** Per document, keyed by `<weight> <size>`. */
const measurers = new WeakMap<Document, Map<string, LabelTextMeasurer>>()

type MeasureContext = Pick<OffscreenCanvasRenderingContext2D, 'font' | 'measureText'>

/**
 * A cached text measurer for `doc` at `fontWeight` (default 600) and `fontSize` px (default: the
 * Hub row/table pill font; the header Labels pill and the Properties table fit pass their items'
 * computed font): canvas `measureText` (`OffscreenCanvas`,
 * present in Logseq's Electron), else an average-glyph estimate (e.g. jsdom). The font family
 * is read from `doc.body`. Widths are cached per text; the cache is dropped and the family
 * re-read whenever `doc.fonts` finishes loading fonts (`loadingdone`), so widths measured with
 * a fallback font before a web/theme font arrived are not reused.
 */
export function getLabelTextMeasurer(
  doc: Document,
  fontSize: number = PILL_FONT_SIZE,
  fontWeight: number = PILL_FONT_WEIGHT
): LabelTextMeasurer {
  let byFont = measurers.get(doc)
  if (!byFont) {
    byFont = new Map()
    measurers.set(doc, byFont)
  }
  const key = `${fontWeight} ${fontSize}`
  const existing = byFont.get(key)
  if (existing) return existing
  const win = doc.defaultView as (Window & { OffscreenCanvas?: typeof OffscreenCanvas }) | null
  const Offscreen = win?.OffscreenCanvas ?? (globalThis as { OffscreenCanvas?: typeof OffscreenCanvas }).OffscreenCanvas
  let ctx: MeasureContext | null = null
  if (typeof Offscreen === 'function') {
    try {
      ctx = new Offscreen(1, 1).getContext('2d')
    } catch {
      ctx = null
    }
  }
  const cache = new Map<string, number>()
  const applyFont = () => {
    cache.clear()
    if (!ctx) return
    const family = (doc.body && win?.getComputedStyle(doc.body).fontFamily) || 'sans-serif'
    ctx.font = `${fontWeight} ${fontSize}px ${family}`
  }
  applyFont()
  if (ctx) doc.fonts?.addEventListener?.('loadingdone', applyFont)
  const measure: LabelTextMeasurer = (text) => {
    const hit = cache.get(text)
    if (hit !== undefined) return hit
    const width = ctx
      ? ctx.measureText(text).width
      : Array.from(text).length * fontSize * FALLBACK_EM_PER_CHAR
    if (cache.size >= CACHE_LIMIT) cache.clear()
    cache.set(text, width)
    return width
  }
  byFont.set(key, measure)
  return measure
}
