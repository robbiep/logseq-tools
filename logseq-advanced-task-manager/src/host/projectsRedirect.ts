import { TASKS_HUB_PAGE_NAME } from '../hubPage'

/**
 * Lowercased names of the namespace parent pages that redirect to `[[Tasks Hub]]`.
 * `[[Tasks]]` and `[[Projects]]` are the parents of every `Tasks/(T-N) ...` / `Projects/(P-N) ...`
 * page, so Logseq's own renderer would load their whole hierarchy and linked references.
 */
const REDIRECTED_PAGES = new Set(['tasks', 'projects'])

/**
 * Loading `[[Tasks]]` or `[[Projects]]` in the main view lands on the `[[Tasks Hub]]` page instead.
 * `[[Tasks]]` keeps holding the persisted graph state; only the route changes. Uses `replaceState`
 * so that Back doesn't return to the namespace page and immediately redirect again.
 */
export async function redirectNamespacePagesToTasksHub(
  ensureTasksHubPage: () => Promise<void>
): Promise<boolean> {
  const page = (await logseq.Editor.getCurrentPage()) as {
    originalName?: string
    name?: string
  } | null
  const pageName = page?.originalName ?? page?.name
  if (typeof pageName !== 'string' || !REDIRECTED_PAGES.has(pageName.trim().toLowerCase())) {
    return false
  }
  await ensureTasksHubPage()
  logseq.App.replaceState('page', { name: TASKS_HUB_PAGE_NAME })
  return true
}
