/**
 * Page names Logseq OG gives its own meaning to, shared by every feature that must treat them
 * differently from user pages (U-38 page-menu conversions, U-42 page-search recents). All
 * lowercased; compare with `pageName.trim().toLowerCase()` (or `page.name`).
 */

/**
 * Logseq OG's built-in pages (`frontend.db.default/built-in-pages-names`: `Contents`, `card`, the
 * task markers and priorities). Logseq creates and touches them itself (`Contents` even has a
 * file in every graph). Converting one would clash with Logseq's own meaning for it
 * (`isReservedPageName`, `hubPage.ts`).
 */
export const LOGSEQ_BUILT_IN_PAGE_NAMES: ReadonlySet<string> = new Set([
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
])

/**
 * Names of Logseq's built-in views and sidebar sections. They aren't pages in OG, but a page by
 * that name can exist (e.g. created by a link). Unlike `LOGSEQ_BUILT_IN_PAGE_NAMES`, a conversion
 * still accepts these names; only the page `...` menu hides its conversions on them.
 */
export const LOGSEQ_VIEW_NAMES: ReadonlySet<string> = new Set([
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

function lower(pageName: string): string {
  return pageName.trim().toLowerCase()
}

/** `pageName` is one of Logseq's built-in pages (`LOGSEQ_BUILT_IN_PAGE_NAMES`). */
export function isLogseqBuiltInPageName(pageName: string): boolean {
  return LOGSEQ_BUILT_IN_PAGE_NAMES.has(lower(pageName))
}

/** `pageName` is a Logseq built-in page or view name (either set): never a user page in menus or recents. */
export function isLogseqReservedName(pageName: string): boolean {
  const name = lower(pageName)
  return LOGSEQ_BUILT_IN_PAGE_NAMES.has(name) || LOGSEQ_VIEW_NAMES.has(name)
}
