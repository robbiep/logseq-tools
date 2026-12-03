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

/**
 * Class set on the host `<html>` while the main-view route is `[[Tasks Hub]]`. CSS uses it to
 * hide Logseq's native page (title, empty block, references) from the first frame, before the
 * Hub mounts, so the native page never flashes.
 */
export const TASKS_HUB_ROUTE_CLASS = 'latm-tasks-hub-route'

/**
 * Whether a Logseq OG host URL hash (`#/page/<encoded name>`, hash-fragment routing) is the
 * `[[Tasks Hub]]` page. Read synchronously, unlike `Editor.getCurrentPage()` (an async IPC
 * round-trip), and already updated when Logseq starts rendering the new route. Matching is
 * case-insensitive; a query string after the name is ignored.
 */
export function isTasksHubRouteHash(hash: string | null | undefined): boolean {
  const match = /^#\/page\/([^?#]*)/.exec(hash ?? '')
  if (!match) return false
  let name: string
  try {
    name = decodeURIComponent(match[1])
  } catch {
    return false
  }
  return name.trim().toLowerCase() === TASKS_HUB_PAGE_LOWER
}
