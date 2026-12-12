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
 * for the live name to go to instead; `main.ts` then deletes the empty old-name page Logseq may
 * have created (`EntityMutations.deleteEmptyStalePage`) once the route has moved off it. The name
 * of a Task/Project converted this session (U-22) redirects the same way, to the page it became.
 */
export interface StaleEntityRedirectDeps {
  store: Pick<
    TaskManagerStore,
    'getConvertedPage' | 'getLiveEntity' | 'hasHydratedGraph' | 'graphEpoch'
  >
  /** `EntityMutations.isRenaming`: the route/store disagree by design while a rename runs. */
  isRenaming: (ticketId: string) => boolean
}

/**
 * Whether `pageName` is a Task/Project name that the store resolves to a different, live page
 * (`store.getConvertedPage`, `store.getLiveEntity`). Synchronous pre-check: `false` means open
 * `pageName` as is.
 */
export function isPossiblyStaleEntityName(
  pageName: string,
  store: Pick<TaskManagerStore, 'getConvertedPage' | 'getLiveEntity'>
): boolean {
  const parsed = parseEntityPageName(pageName)
  if (!parsed) return false
  if (store.getConvertedPage(pageName)) return true
  const live = store.getLiveEntity(pageName)
  return Boolean(live && live.lowerName !== parsed.lowerName)
}

/**
 * The live page name to open instead of `pageName`, or `null` to open `pageName` unchanged.
 *
 * Redirects only when every check passes: the store is hydrated and resolves `pageName` to a
 * different live page (`isPossiblyStaleEntityName`); no rename of that ticket is in flight;
 * `pageName` doesn't exist in Logseq or is a confirmed-empty page (`isPageConfirmedEmpty`, e.g.
 * the stub Logseq created when the old name was visited); and the live page exists. The Logseq
 * checks guard the store lagging a native rename, where the new name is a real page with content
 * and the store still holds the old one. A graph switch during the lookups (`store.graphEpoch`)
 * also returns `null`: the answer was about the previous graph (M-19).
 */
export async function resolveStaleEntityTarget(
  pageName: string,
  deps: StaleEntityRedirectDeps
): Promise<string | null> {
  const parsed = parseEntityPageName(pageName)
  if (!parsed || !deps.store.hasHydratedGraph) return null
  if (!isPossiblyStaleEntityName(pageName, deps.store)) return null
  const converted = deps.store.getConvertedPage(pageName)
  const liveName = converted?.pageName ?? deps.store.getLiveEntity(pageName)!.originalName
  let targetName = liveName
  if (deps.isRenaming(parsed.ticketId)) return null
  const epoch = deps.store.graphEpoch

  try {
    const stale = await logseq.Editor.getPage(pageName)
    if (stale && !(await isPageConfirmedEmpty(stale.uuid, parsed.lowerName))) return null
    const target = await logseq.Editor.getPage(converted?.uuid ?? liveName)
    if (!target) return null
    if (converted) targetName = target.originalName || target.name || liveName
  } catch {
    return null
  }
  // A rename may have started, or the graph changed, while the lookups ran.
  if (deps.store.graphEpoch !== epoch || deps.isRenaming(parsed.ticketId)) return null
  return targetName
}

/**
 * Route-change half of the redirect: replaces the current route (`pageName`) with the live page
 * when `resolveStaleEntityTarget` finds one. `isCurrent` is checked after the lookups, so a newer
 * route that arrived meanwhile (e.g. a second quick `Cmd+[`) is never replaced. Returns whether
 * the route was replaced.
 */
export async function redirectStaleRoute(
  pageName: string,
  deps: StaleEntityRedirectDeps,
  isCurrent: () => boolean
): Promise<boolean> {
  const live = await resolveStaleEntityTarget(pageName, deps)
  if (!live || !isCurrent()) return false
  logseq.App.replaceState('page', { name: live })
  return true
}
