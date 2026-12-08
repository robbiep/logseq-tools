/**
 * Synchronous main-view route detection from the host URL hash.
 *
 * Logseq OG uses hash-fragment routing (`#/page/<encoded name>`). The hash is updated before
 * Logseq renders the new route and can be read synchronously, unlike `Editor.getCurrentPage()`
 * (an async IPC round-trip that resolves after the native page has painted). The no-flash
 * mounts of the Tasks Hub and the Task/Project detail views are driven by it.
 */

/**
 * The page name of a `#/page/<encoded name>` hash, decoded and trimmed (case kept), or `null`
 * for any other route, an empty name, or malformed percent-encoding. A query string after the
 * name is ignored.
 */
export function pageNameFromRouteHash(hash: string | null | undefined): string | null {
  const match = /^#\/page\/([^?#]*)/.exec(hash ?? '')
  if (!match) return null
  let name: string
  try {
    name = decodeURIComponent(match[1])
  } catch {
    return null
  }
  const trimmed = name.trim()
  return trimmed || null
}

/**
 * Class set on the host `<html>` while the main-view route is `[[Tasks Hub]]`. CSS uses it to
 * hide Logseq's native page (title, empty block, references) from the first frame, before the
 * Hub mounts, so the native page never flashes.
 */
export const TASKS_HUB_ROUTE_CLASS = 'latm-tasks-hub-route'

/**
 * Class set on the host `<html>` while the main-view route is a Task or Project page whose
 * detail view is not mounted yet. CSS hides Logseq's native page (title such as
 * `Projects/(P-1) ...`, Block 1 properties, blocks, references) from the first frame of the
 * route, so nothing renders until the plugin's view is ready. It is dropped as soon as the view
 * mounts, or when the plugin concludes the page has no Task/Project record (the native page is
 * then shown as a fallback, never left blank).
 */
export const ENTITY_ROUTE_PENDING_CLASS = 'latm-entity-route-pending'
