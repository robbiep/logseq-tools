/**
 * Page names Logseq OG gives its own meaning to, in one list shared by every feature that must
 * treat them differently from user pages: conversions refuse them and the page `...` menu offers
 * none on them (`isReservedPageName`, `hubPage.ts`, U-38), and page-search recents leave them out
 * (`rankPageMatches`, U-42). Typed page searches still match them. Add new names here, never as a
 * local list.
 */

/**
 * Lowercased. Two kinds, treated alike:
 * - Logseq OG's built-in pages (`frontend.db.default/built-in-pages-names`): `Contents`, `card`,
 *   the task markers and priorities. Logseq creates and touches them itself (`Contents` even has
 *   a file in every graph).
 * - Names of Logseq's built-in views and sidebar sections. They aren't pages in OG, but a page by
 *   that name can exist (e.g. created by a link), and would read as the view.
 */
export const LOGSEQ_RESERVED_PAGE_NAMES: ReadonlySet<string> = new Set([
  // Built-in pages
  'contents',
  'card',
  'now',
  'later',
  'todo',
  'doing',
  'done',
  'canceled',
  'cancelled',
  'in-progress',
  'wait',
  'waiting',
  'a',
  'b',
  'c',
  // View and sidebar section names
  'journals',
  'journal',
  'favorites',
  'cards',
  'flashcards',
  'recent',
  'all pages',
  'all-pages',
  'graph view',
  'whiteboards',
  'settings',
  'plugins',
  'search',
  'help',
])

/** `pageName` (any case, surrounding spaces ignored) is in `LOGSEQ_RESERVED_PAGE_NAMES`. */
export function isLogseqReservedPageName(pageName: string): boolean {
  return LOGSEQ_RESERVED_PAGE_NAMES.has(pageName.trim().toLowerCase())
}
