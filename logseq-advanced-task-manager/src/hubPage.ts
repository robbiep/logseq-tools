import { isLogseqBuiltInPageName } from './model/logseqPageNames'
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
 * Whether the plugin owns or redirects `pageName`, or it is one of Logseq's built-in pages
 * (`LOGSEQ_BUILT_IN_PAGE_NAMES`, `model/logseqPageNames.ts`). Names of Logseq's views
 * (`LOGSEQ_VIEW_NAMES`) are only hidden from the page menu (`host/pageMenuFilter.ts`), not refused
 * here (U-38). Such pages are never converted, nor used as a conversion target.
 */
export function isReservedPageName(pageName: string): boolean {
  const lower = pageName.trim().toLowerCase()
  return lower === TASKS_HUB_PAGE_LOWER || NAMESPACE_PAGE_PANES.has(lower) || isLogseqBuiltInPageName(lower)
}
