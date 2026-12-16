/**
 * Header Page link pill fit (U-62): which pages of a Page link (`page-link`) custom property are
 * shown as links in the Task/Project header pill, within a fixed budget of
 * `PAGE_LINKS_MAX_CHARS` characters, modeled on the Tasks Hub table Labels column
 * (`fitLabelPills`, U-48):
 *
 * - each link's text (`formatPageDisplayName`) is first cut to `PAGE_LINK_TEXT_MAX` characters
 *   with `…` (`truncateHeaderText`);
 * - links are placed in order, one space apart, while they fit; room for the `+N` indicator is
 *   reserved for the pages after each one;
 * - the first link that doesn't fit is still shown, cut short to the room left, when at least
 *   `MIN_VISIBLE_CHARS` of it (plus `…`) fit; otherwise it is hidden with the rest;
 * - the first link is always shown (cut short when it alone exceeds the budget).
 *
 * Widths are counted in characters (code points) rather than measured, so the result is
 * deterministic; the CSS (`.latm-cprop-page-links`, `max-width` in `ch` plus room for the links'
 * tinted padding) clips anything a wide glyph pushes past the budget.
 */

import { formatPageDisplayName } from '../model/naming'
import { fitLabelPills, MIN_VISIBLE_CHARS, type LabelFitMetrics } from './labelFit'
import { HEADER_PILL_TEXT_MAX, truncateHeaderText } from './metaPill'

/** Character budget of a header Page link pill's links and `+N` indicator (U-62). */
export const PAGE_LINKS_MAX_CHARS = 50

/** Longest text of one page link before it is cut with `…` (same as other header pill values). */
export const PAGE_LINK_TEXT_MAX = HEADER_PILL_TEXT_MAX

export interface PageLinkFitItem {
  /** Canonical page name (opened on click, shown in the tooltip). */
  name: string
  /** Text shown for the link (display name, possibly cut with `…`). */
  text: string
}

export interface PageLinkFit {
  /** The links to show, in order. */
  shown: PageLinkFitItem[]
  /** Canonical names of the pages counted in the `+N` indicator. */
  hidden: string[]
}

const charCount = (text: string) => Array.from(text).length

/** Character-based metrics: one space between links and before `+N`, no pill chrome. */
const METRICS: LabelFitMetrics = { available: PAGE_LINKS_MAX_CHARS, gap: 1, pillChrome: 0, badgeChrome: 0 }

/** Decides which of `pages` (canonical names, in value order) are shown (see the module comment). */
export function fitPageLinks(pages: readonly string[]): PageLinkFit {
  if (pages.length === 0) return { shown: [], hidden: [] }
  const texts = pages.map((p) => truncateHeaderText(formatPageDisplayName(p), PAGE_LINK_TEXT_MAX))
  const { shown, truncated } = fitLabelPills(texts, charCount, METRICS)
  const items = pages.slice(0, shown).map((name, i) => ({ name, text: texts[i]! }))
  const hidden = pages.slice(shown)
  if (truncated) {
    // Room left for the last shown link: the budget less the links before it (each followed by
    // a space) and the `+N` indicator (preceded by a space) when pages are hidden.
    const before = texts.slice(0, shown - 1).reduce((sum, t) => sum + charCount(t) + 1, 0)
    const badge = hidden.length > 0 ? 1 + charCount(`+${hidden.length}`) : 0
    const room = PAGE_LINKS_MAX_CHARS - before - badge
    const last = items[shown - 1]!
    // `truncateHeaderText(_, max)` keeps `max` characters and adds `…`.
    const display = formatPageDisplayName(last.name)
    last.text = truncateHeaderText(display, Math.max(MIN_VISIBLE_CHARS, Math.min(PAGE_LINK_TEXT_MAX, room - 1)))
  }
  return { shown: items, hidden }
}
