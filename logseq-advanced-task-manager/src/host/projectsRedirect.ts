import { NAMESPACE_PAGE_PANES, type RedirectHubPane, TASKS_HUB_PAGE_NAME } from '../hubPage'

/**
 * Loading `[[Tasks]]` or `[[Projects]]` in the main view lands on the `[[Tasks Hub]]` page instead:
 * they are the parents of every `Tasks/(T-N) ...` / `Projects/(P-N) ...` page, so Logseq's own
 * renderer would load their whole hierarchy and linked references.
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
    typeof pageName === 'string' ? NAMESPACE_PAGE_PANES.get(pageName.trim().toLowerCase()) : undefined
  if (!pane) return null
  await ensureTasksHubPage()
  onPane?.(pane)
  logseq.App.replaceState('page', { name: TASKS_HUB_PAGE_NAME })
  return pane
}
