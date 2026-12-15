import type { HubPane } from './model/types'

/**
 * The Tasks Hub UI is mounted on this dedicated leaf page, not on `[[Tasks]]`.
 *
 * `[[Tasks]]` is the namespace parent of every `Tasks/(T-N) ...` page and the target of
 * `[[Tasks]]` links in notes, so Logseq's own page renderer would query and render all its
 * hierarchy children and linked references before the plugin could hide them. `[[Tasks Hub]]`
 * has neither. `[[Tasks]]` still owns the persisted graph state (`latm-state`, `latm-hub-view`);
 * navigating to `[[Tasks]]` or `[[Projects]]` in the main view redirects here.
 */
export const TASKS_HUB_PAGE_NAME = 'Tasks Hub'
/** Lowercased form, compared against `page.name` / trimmed lowercased `originalName`. */
export const TASKS_HUB_PAGE_LOWER = 'tasks hub'

/** The Hub panes a namespace page redirects to. */
export type RedirectHubPane = Extract<HubPane, 'tasks' | 'projects'>

/**
 * Lowercased names of the namespace parent pages, each with the Hub pane it redirects to
 * (`host/projectsRedirect.ts`). The single place to change if the namespace page names change.
 */
export const NAMESPACE_PAGE_PANES: ReadonlyMap<string, RedirectHubPane> = new Map([
  ['tasks', 'tasks'],
  ['projects', 'projects'],
])

/**
 * Lowercased names of Logseq OG's built-in pages (`frontend.db.default/built-in-pages-names`:
 * `Contents`, `card`, the task markers and priorities), plus names of its built-in views
 * (Journals, Favorites, Flashcards, ...). Some views aren't pages a user can normally open, but a
 * page by that name can still exist (e.g. created by a link), and converting it would clash with
 * Logseq's own meaning, so it is reserved too (U-38).
 */
export const LOGSEQ_BUILT_IN_PAGE_NAMES: ReadonlySet<string> = new Set([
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
  // Built-in views and sidebar sections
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

/**
 * Whether the plugin owns or redirects `pageName`, or Logseq itself has a built-in meaning for it
 * (`LOGSEQ_BUILT_IN_PAGE_NAMES`). Such pages are never converted, nor used as a conversion target.
 */
export function isReservedPageName(pageName: string): boolean {
  const lower = pageName.trim().toLowerCase()
  return lower === TASKS_HUB_PAGE_LOWER || NAMESPACE_PAGE_PANES.has(lower) || LOGSEQ_BUILT_IN_PAGE_NAMES.has(lower)
}
