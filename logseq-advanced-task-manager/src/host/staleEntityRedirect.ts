import type { TaskManagerStore } from '../data/store'
import { isPageConfirmedEmpty } from '../data/pageEmptiness'
import { parseEntityPageName } from '../model/naming'

/**
 * Stale Task/Project name redirect (DT-4).
 *
 * Navigating to a page name Logseq OG doesn't know makes it create that page on the fly, so
 * opening a pre-rename name (`Tasks/(T-1) Alpha` after a rename to `Beta`) from a stale pill,
 * breadcrumb, title link or Back-history entry would resurrect the old page. Both `openPage`
 * (before navigating) and the route-change handler (after Back/Forward or a native link) ask this
 * for the live name to go to instead.
 */
export interface StaleEntityRedirectDeps {
  store: Pick<TaskManagerStore, 'getEntityByPageName' | 'getLiveEntity' | 'hasHydratedGraph'>
  /** `EntityMutations.isRenaming`: the route/store disagree by design while a rename runs. */
  isRenaming: (ticketId: string) => boolean
}

export interface StaleEntityRedirectOptions {
  /**
   * The route already shows `pageName`, so Logseq may have created an empty stub for it: treat a
   * page that is confirmed empty (`isPageConfirmedEmpty`) as gone. Without this, any existing page
   * under `pageName` is opened as is.
   */
  allowEmptyStub?: boolean
}

/**
 * The live page name to open instead of `pageName`, or `null` to open `pageName` unchanged.
 *
 * Redirects only when every check passes: `pageName` parses as a Task/Project name the hydrated
 * store doesn't hold; exactly one entity of that type holds its ticket ID (`getLiveEntity`); no
 * rename of that ticket is in flight; `pageName` doesn't exist in Logseq (or is an empty stub,
 * with `allowEmptyStub`); and the live page does. The Logseq checks guard the store lagging a
 * native rename, where the new name is real and the store still holds the old one.
 */
export async function resolveStaleEntityTarget(
  pageName: string,
  deps: StaleEntityRedirectDeps,
  opts: StaleEntityRedirectOptions = {}
): Promise<string | null> {
  const parsed = parseEntityPageName(pageName)
  if (!parsed || !deps.store.hasHydratedGraph) return null
  if (deps.store.getEntityByPageName(pageName)) return null
  const live = deps.store.getLiveEntity(pageName)
  if (!live || live.lowerName === parsed.lowerName) return null
  if (deps.isRenaming(parsed.ticketId)) return null

  try {
    const stale = await logseq.Editor.getPage(pageName)
    if (stale) {
      if (!opts.allowEmptyStub) return null
      if (!(await isPageConfirmedEmpty(stale.uuid, parsed.lowerName))) return null
    }
    const target = await logseq.Editor.getPage(live.originalName)
    if (!target) return null
  } catch {
    return null
  }
  // A rename may have started while the lookups ran.
  if (deps.isRenaming(parsed.ticketId)) return null
  return live.originalName
}
