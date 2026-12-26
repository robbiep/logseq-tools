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
  store: StaleNameStore & Pick<TaskManagerStore, 'hasHydratedGraph' | 'graphEpoch'>
  /** `EntityMutations.isRenaming`: the route/store disagree by design while a rename runs. */
  isRenaming: (ticketId: string) => boolean
}

type StaleNameStore = Pick<TaskManagerStore, 'getConvertedPage' | 'getLiveEntity'>

/** The different page a Task/Project name stands for now; `uuid` is set only for a converted one. */
function staleNameTarget(
  pageName: string,
  store: StaleNameStore
): { pageName: string; uuid?: string } | null {
  const parsed = parseEntityPageName(pageName)
  if (!parsed) return null
  const converted = store.getConvertedPage(pageName)
  if (converted) return converted
  const live = store.getLiveEntity(pageName)
  return live && live.lowerName !== parsed.lowerName ? { pageName: live.originalName } : null
}

/**
 * Whether `pageName` is a Task/Project name that the store resolves to a different, live page
 * (`store.getConvertedPage`, `store.getLiveEntity`). Synchronous pre-check: `false` means open
 * `pageName` as is.
 */
export function isPossiblyStaleEntityName(pageName: string, store: StaleNameStore): boolean {
  return staleNameTarget(pageName, store) !== null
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
  const live = staleNameTarget(pageName, deps.store)
  if (!live) return null
  if (deps.isRenaming(parsed.ticketId)) return null
  const epoch = deps.store.graphEpoch
  let targetName = live.pageName

  try {
    const stale = await logseq.Editor.getPage(pageName)
    if (stale && !(await isPageConfirmedEmpty(stale.uuid, parsed.lowerName))) return null
    // By name when Logseq re-indexed the page under a new uuid (T-21294).
    const target =
      (live.uuid ? await logseq.Editor.getPage(live.uuid) : null) ??
      (await logseq.Editor.getPage(live.pageName))
    if (!target) return null
    if (live.uuid) targetName = target.originalName || target.name || targetName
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
