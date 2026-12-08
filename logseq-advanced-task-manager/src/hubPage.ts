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
