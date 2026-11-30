/**
 * `[[Projects]]` is only the namespace parent of `Projects/(P-N) ...` pages, so loading it in the
 * main view lands on the `[[Tasks]]` Hub instead. Uses `replaceState` so that Back doesn't return
 * to `[[Projects]]` and immediately redirect again.
 */
export async function redirectProjectsPageToTasksHub(
  ensureTasksHubPage: () => Promise<void>
): Promise<boolean> {
  const page = (await logseq.Editor.getCurrentPage()) as {
    originalName?: string
    name?: string
  } | null
  const pageName = page?.originalName ?? page?.name
  if (typeof pageName !== 'string' || pageName.trim().toLowerCase() !== 'projects') return false
  await ensureTasksHubPage()
  logseq.App.replaceState('page', { name: 'Tasks' })
  return true
}
