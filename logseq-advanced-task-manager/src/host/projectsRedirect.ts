import { TASKS_HUB_PAGE_NAME } from '../hubPage'
import type { HubPane } from '../model/types'

/** The Hub panes a namespace-page redirect can open. */
export type RedirectHubPane = Extract<HubPane, 'tasks' | 'projects'>

/**
 * Lowercased names of the namespace parent pages that redirect to `[[Tasks Hub]]`.
 * `[[Tasks]]` and `[[Projects]]` are the parents of every `Tasks/(T-N) ...` / `Projects/(P-N) ...`
 * page, so Logseq's own renderer would load their whole hierarchy and linked references.
 */
/**
 * Each redirected page maps to the Hub pane it opens. The single place to change if the
 * namespace page names ever change.
 */
const REDIRECTED_PAGE_PANES: ReadonlyMap<string, RedirectHubPane> = new Map([
  ['tasks', 'tasks'],
  ['projects', 'projects'],
])

/**
 * Loading `[[Tasks]]` or `[[Projects]]` in the main view lands on the `[[Tasks Hub]]` page instead.
 * `[[Tasks]]` keeps holding the persisted graph state; only the route changes. Uses `replaceState`
 * so that Back doesn't return to the namespace page and immediately redirect again.
 * Returns the target pane (`onPane` runs with it before the route changes), or `null` when the
 * current page isn't redirected.
 */
export async function redirectNamespacePagesToTasksHub(
  ensureTasksHubPage: () => Promise<void>,
  onPane?: (pane: RedirectHubPane) => void
): Promise<RedirectHubPane | null> {
  const page = (await logseq.Editor.getCurrentPage()) as {
    originalName?: string
    name?: string
  } | null
  const pageName = page?.originalName ?? page?.name
  const pane =
    typeof pageName === 'string' ? REDIRECTED_PAGE_PANES.get(pageName.trim().toLowerCase()) : undefined
  if (!pane) return null
  await ensureTasksHubPage()
  onPane?.(pane)
  logseq.App.replaceState('page', { name: TASKS_HUB_PAGE_NAME })
  return pane
}
