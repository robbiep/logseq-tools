import { parseEntityPageName } from './naming'
import type { PluginSettings, TaskRecord } from './types'
import { resolveStatusDefinition } from './workflows'

export interface SubtaskIndex {
  childrenByParent: Map<string, TaskRecord[]>
  topLevelTasks: TaskRecord[]
  parentMap: Map<string, string | null>
}

/**
 * Build a cycle-safe subtask tree index.
 * If hand-edited Markdown creates a cycle (A -> B -> A), break the back-edge
 * deterministically so traversal never infinite-loops and no tasks vanish.
 */
export function buildSubtaskIndex(
  tasks: Iterable<TaskRecord>,
  opts?: { preserveOrder?: boolean }
): SubtaskIndex {
  const byLower = new Map<string, TaskRecord>()
  for (const t of tasks) {
    byLower.set(t.lowerName, t)
  }

  const childrenByParent = new Map<string, TaskRecord[]>()
  const parentMap = new Map<string, string | null>()
  const topLevelTasks: TaskRecord[] = []

  for (const t of byLower.values()) {
    const rawParentLower = t.parentTask?.toLowerCase() ?? null
    if (!rawParentLower || rawParentLower === t.lowerName || !byLower.has(rawParentLower)) {
      parentMap.set(t.lowerName, null)
      topLevelTasks.push(t)
      continue
    }

    // Walk up from rawParentLower to detect if linking t -> rawParentLower forms a cycle
    let cur: string | null = rawParentLower
    const seen = new Set<string>([t.lowerName])
    let cyclic = false
    while (cur) {
      if (seen.has(cur)) {
        cyclic = true
        break
      }
      seen.add(cur)
      const parentTask = byLower.get(cur)
      const nextParent = parentTask?.parentTask?.toLowerCase() ?? null
      cur = nextParent && byLower.has(nextParent) ? nextParent : null
    }

    if (cyclic) {
      // Break cycle at the lexicographically smallest lowerName or current node if not yet placed
      parentMap.set(t.lowerName, null)
      topLevelTasks.push(t)
    } else {
      parentMap.set(t.lowerName, rawParentLower)
      const list = childrenByParent.get(rawParentLower) ?? []
      list.push(t)
      childrenByParent.set(rawParentLower, list)
    }
  }

  if (!opts?.preserveOrder) {
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => a.numericId - b.numericId)
    }
    topLevelTasks.sort((a, b) => a.numericId - b.numericId)
  }

  return { childrenByParent, topLevelTasks, parentMap }
}

export function collectForbiddenDropTargets(
  draggedLowerNames: Iterable<string>,
  tasks: Iterable<TaskRecord>
): Set<string> {
  const forbidden = new Set<string>()
  const taskList = Array.from(tasks)
  for (const raw of draggedLowerNames) {
    const lower = raw.trim().toLowerCase()
    if (!lower) continue
    forbidden.add(lower)
    for (const desc of getDescendantTasks(lower, taskList)) {
      forbidden.add(desc.lowerName)
    }
  }
  return forbidden
}

export function filterEffectiveMovedTasks(
  draggedOriginalNames: readonly string[],
  tasksByLower: ReadonlyMap<string, TaskRecord>
): string[] {
  const cleanNames: string[] = []
  const draggedLowerSet = new Set<string>()
  const seen = new Set<string>()

  for (const raw of draggedOriginalNames) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const lower = trimmed.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    draggedLowerSet.add(lower)
    cleanNames.push(trimmed)
  }

  return cleanNames.filter((name) => {
    const lower = name.toLowerCase()
    const visited = new Set<string>([lower])
    let cur = tasksByLower.get(lower)?.parentTask?.toLowerCase() ?? null
    while (cur) {
      if (draggedLowerSet.has(cur)) return false
      if (visited.has(cur)) break
      visited.add(cur)
      cur = tasksByLower.get(cur)?.parentTask?.toLowerCase() ?? null
    }
    return true
  })
}

export function getDescendantTasks(
  taskLowerName: string,
  tasks: Iterable<TaskRecord>
): TaskRecord[] {
  const index = buildSubtaskIndex(tasks)
  const descendants: TaskRecord[] = []
  const visited = new Set<string>([taskLowerName.toLowerCase()])
  const queue: string[] = [taskLowerName.toLowerCase()]

  while (queue.length > 0) {
    const cur = queue.shift()!
    const children = index.childrenByParent.get(cur) ?? []
    for (const child of children) {
      if (visited.has(child.lowerName)) continue
      visited.add(child.lowerName)
      descendants.push(child)
      queue.push(child.lowerName)
    }
  }

  return descendants
}

export type SubtaskLinkBlock = 'self' | 'ancestor' | 'subtask'

/**
 * Why a task can't be moved directly under `parent` (`null` = it can): it is `parent` itself, one
 * of its ancestors (a cycle), or already its direct subtask. Ancestors are matched by ticket ID, so
 * a stale name left by a rename can't hide a cycle. Direct subtasks are matched by page name, like
 * the Subtasks list: one with a stale name is missing there, and moving it again repairs its link.
 */
export function createSubtaskLinkCheck(
  parent: TaskRecord,
  tasks: Iterable<TaskRecord>
): (task: TaskRecord) => SubtaskLinkBlock | null {
  const parentIdOf = (task: TaskRecord): string | null => {
    const ref = parseEntityPageName(task.parentTask)
    return ref?.entityType === 'task' ? ref.ticketId : null
  }
  const byTicketId = new Map<string, TaskRecord>()
  for (const task of tasks) byTicketId.set(task.ticketId, task)

  const ancestorIds = new Set<string>()
  let cur = parentIdOf(parent)
  while (cur && !ancestorIds.has(cur)) {
    ancestorIds.add(cur)
    const ancestor = byTicketId.get(cur)
    cur = ancestor ? parentIdOf(ancestor) : null
  }

  return (task) => {
    if (task.ticketId === parent.ticketId) return 'self'
    if (ancestorIds.has(task.ticketId)) return 'ancestor'
    return task.parentTask?.toLowerCase() === parent.lowerName ? 'subtask' : null
  }
}

/**
 * Ticket IDs of the tasks in `edited` and of all their descendants: none of them can become the
 * parent of every task in `edited` without a cycle. Links are followed by ticket ID, so a stale
 * name left by a rename can't hide a descendant.
 */
export function getSubtreeTicketIds(edited: Iterable<TaskRecord>, tasks: Iterable<TaskRecord>): Set<string> {
  const childIds = new Map<string, string[]>()
  for (const task of tasks) {
    const ref = parseEntityPageName(task.parentTask)
    if (ref?.entityType !== 'task') continue
    const siblings = childIds.get(ref.ticketId)
    if (siblings) siblings.push(task.ticketId)
    else childIds.set(ref.ticketId, [task.ticketId])
  }
  const ids = new Set(Array.from(edited, (t) => t.ticketId))
  // A Set also iterates the entries added on the way, and visits each once (hand-made cycles end).
  for (const id of ids) for (const child of childIds.get(id) ?? []) ids.add(child)
  return ids
}

export function wouldCreateCycle(
  taskLowerName: string,
  candidateParentLowerName: string | null,
  tasksByLower: ReadonlyMap<string, TaskRecord>
): boolean {
  if (!candidateParentLowerName) return false
  const taskLower = taskLowerName.toLowerCase()
  const candLower = candidateParentLowerName.toLowerCase()
  if (taskLower === candLower) return true

  const descendants = getDescendantTasks(taskLower, tasksByLower.values())
  if (descendants.some((d) => d.lowerName === candLower)) return true

  // Also walk upward from candidate to guard against pre-existing hand-edited cycles
  let cur: string | null = candLower
  const visited = new Set<string>()
  while (cur) {
    if (cur === taskLower) return true
    if (visited.has(cur)) break
    visited.add(cur)
    const rec = tasksByLower.get(cur)
    cur = rec?.parentTask?.toLowerCase() ?? null
  }
  return false
}

export interface ProgressStats {
  completed: number
  total: number
  allCount: number
  percent: number
}

export function getSubtaskProgress(
  taskLowerName: string,
  tasks: Iterable<TaskRecord>,
  settings: PluginSettings
): ProgressStats {
  const descendants = getDescendantTasks(taskLowerName, tasks)
  let completed = 0
  let total = 0
  for (const sub of descendants) {
    const def = resolveStatusDefinition('task', sub.status, settings)
    if (def.category === 'canceled') continue
    total++
    if (def.category === 'completed' || def.group === 'closed') completed++
  }
  return {
    completed,
    total,
    allCount: descendants.length,
    percent: total > 0 ? Math.round((completed / total) * 100) : 0,
  }
}

export function getProjectProgress(
  projectLowerName: string,
  tasks: Iterable<TaskRecord>,
  settings: PluginSettings
): ProgressStats {
  const target = projectLowerName.toLowerCase()
  let completed = 0
  let total = 0
  let allCount = 0
  for (const task of tasks) {
    if ((task.project ?? '').toLowerCase() !== target) continue
    allCount++
    const def = resolveStatusDefinition('task', task.status, settings)
    if (def.category === 'canceled') continue
    total++
    if (def.category === 'completed' || def.group === 'closed') completed++
  }
  return {
    completed,
    total,
    allCount,
    percent: total > 0 ? Math.round((completed / total) * 100) : 0,
  }
}

/** Progress of an entity with no counted tasks (what `get*Progress` returns for an unknown key). */
export const EMPTY_PROGRESS_STATS: Readonly<ProgressStats> = Object.freeze({
  completed: 0,
  total: 0,
  allCount: 0,
  percent: 0,
})

/** `O(1)` lookup into a map from `buildProjectProgressMap` / `buildSubtaskProgressMap`. */
export function getProgressFromMap(
  map: ReadonlyMap<string, ProgressStats>,
  lowerName: string
): ProgressStats {
  return map.get(lowerName.toLowerCase()) ?? EMPTY_PROGRESS_STATS
}

interface ProgressCounter {
  completed: number
  total: number
  allCount: number
}

function toProgressStats(c: ProgressCounter): ProgressStats {
  return {
    completed: c.completed,
    total: c.total,
    allCount: c.allCount,
    percent: c.total > 0 ? Math.round((c.completed / c.total) * 100) : 0,
  }
}

/** Per-task contribution to a rollup, matching `getSubtaskProgress`/`getProjectProgress`. */
function classifyProgress(task: TaskRecord, settings: PluginSettings): { counted: boolean; done: boolean } {
  const def = resolveStatusDefinition('task', task.status, settings)
  if (def.category === 'canceled') return { counted: false, done: false }
  return { counted: true, done: def.category === 'completed' || def.group === 'closed' }
}

/**
 * Single-pass `O(N)` equivalent of calling `getProjectProgress` for every project:
 * keyed by lowercased `project::` reference (tasks without a project under `''`).
 * Lookups for a project with no tasks miss; use `getProgressFromMap` for the
 * zero fallback. Build once per render instead of rescanning `tasks` per row.
 */
export function buildProjectProgressMap(
  tasks: Iterable<TaskRecord>,
  settings: PluginSettings
): Map<string, ProgressStats> {
  const counters = new Map<string, ProgressCounter>()
  for (const task of tasks) {
    const key = (task.project ?? '').toLowerCase()
    let c = counters.get(key)
    if (!c) {
      c = { completed: 0, total: 0, allCount: 0 }
      counters.set(key, c)
    }
    c.allCount++
    const { counted, done } = classifyProgress(task, settings)
    if (!counted) continue
    c.total++
    if (done) c.completed++
  }
  const out = new Map<string, ProgressStats>()
  for (const [key, c] of counters) out.set(key, toProgressStats(c))
  return out
}

/**
 * Single-pass equivalent of calling `getSubtaskProgress` for every task: keyed by
 * lowercased parent task page name, aggregating all (transitive) descendants. Uses
 * the same cycle-broken `buildSubtaskIndex` forest as `getDescendantTasks`, then
 * rolls counts up bottom-up (iteratively, so deep chains can't overflow the stack).
 * Only tasks with at least one descendant get an entry.
 */
export function buildSubtaskProgressMap(
  tasks: Iterable<TaskRecord>,
  settings: PluginSettings
): Map<string, ProgressStats> {
  const index = buildSubtaskIndex(tasks, { preserveOrder: true })
  const counters = new Map<string, ProgressCounter>()

  // Iterative post-order over the forest: children are finished before their parent.
  const order: TaskRecord[] = []
  const stack: TaskRecord[] = [...index.topLevelTasks]
  while (stack.length > 0) {
    const t = stack.pop()!
    order.push(t)
    for (const child of index.childrenByParent.get(t.lowerName) ?? []) stack.push(child)
  }

  for (let i = order.length - 1; i >= 0; i--) {
    const task = order[i]
    const parentLower = index.parentMap.get(task.lowerName) ?? null
    if (!parentLower) continue
    let parent = counters.get(parentLower)
    if (!parent) {
      parent = { completed: 0, total: 0, allCount: 0 }
      counters.set(parentLower, parent)
    }
    const own = counters.get(task.lowerName)
    if (own) {
      parent.completed += own.completed
      parent.total += own.total
      parent.allCount += own.allCount
    }
    parent.allCount++
    const { counted, done } = classifyProgress(task, settings)
    if (!counted) continue
    parent.total++
    if (done) parent.completed++
  }

  const out = new Map<string, ProgressStats>()
  for (const [key, c] of counters) out.set(key, toProgressStats(c))
  return out
}

export interface FilteredTaskTree {
  /** Visible tasks plus context ancestors, in display order (context ancestors precede their first visible descendant). */
  tasks: TaskRecord[]
  /** Ancestors that fail the explicit filters, kept read-only only to preserve hierarchy. */
  contextLowerNames: Set<string>
  /** Tasks that directly match the view (others are shown only to preserve hierarchy). */
  primaryLowerNames: Set<string>
  /** Rows rendered expanded regardless of user toggles: non-primary ancestors of primary matches. */
  forcedExpandedLowerNames: Set<string>
  /** Top-level rows of the filtered tree (may include context or hierarchy-only ancestors). */
  rootTasks: TaskRecord[]
  subtaskIndex: SubtaskIndex
  /** For each non-primary root, the first primary descendant in display order (used for group placement). */
  anchorByRoot: Map<string, TaskRecord>
  /** For each root, how many top-most primary matches it stands for (group counts). */
  matchCountByRoot: Map<string, number>
}

/**
 * Notion-style filtered hierarchy: visible tasks keep their nested position instead
 * of being promoted to the top level. Ancestors missing from `visibleTasks` (they
 * fail the explicit filters) are added as read-only "context" rows. Ancestor walks
 * stop at `rootParentLowerName` (e.g., the task whose subtask list is rendered) and
 * are cycle-safe. `primaryLowerNames` (default: every visible task) marks the direct
 * matches; non-primary rows are hierarchy-only and grouped/counted by their matches.
 */
export function buildFilteredTaskTree(
  visibleTasks: readonly TaskRecord[],
  tasksByLower: ReadonlyMap<string, TaskRecord>,
  opts: {
    includeContext: boolean
    rootParentLowerName?: string | null
    primaryLowerNames?: ReadonlySet<string>
  }
): FilteredTaskTree {
  const rootParentLower = opts.rootParentLowerName ?? null
  const visibleSet = new Set(visibleTasks.map((t) => t.lowerName))
  const primaryLowerNames = new Set(
    visibleTasks
      .filter((t) => !opts.primaryLowerNames || opts.primaryLowerNames.has(t.lowerName))
      .map((t) => t.lowerName)
  )
  const contextLowerNames = new Set<string>()
  const combined: TaskRecord[] = []

  for (const task of visibleTasks) {
    if (opts.includeContext) {
      const chain: TaskRecord[] = []
      const visited = new Set<string>([task.lowerName])
      let cur = task.parentTask?.toLowerCase() ?? null
      while (
        cur &&
        cur !== rootParentLower &&
        !visibleSet.has(cur) &&
        !contextLowerNames.has(cur) &&
        !visited.has(cur)
      ) {
        const rec = tasksByLower.get(cur)
        if (!rec) break
        visited.add(cur)
        chain.unshift(rec)
        cur = rec.parentTask?.toLowerCase() ?? null
      }
      for (const anc of chain) {
        contextLowerNames.add(anc.lowerName)
        combined.push(anc)
      }
    }
    combined.push(task)
  }

  const subtaskIndex = buildSubtaskIndex(combined, { preserveOrder: true })
  // parentMap is cycle-safe: back-edges are already broken into roots
  const parentOf = (lower: string) =>
    opts.includeContext ? subtaskIndex.parentMap.get(lower) ?? null : null
  const rootTasks = opts.includeContext
    ? combined.filter((t) => parentOf(t.lowerName) === null)
    : [...visibleTasks]

  const forcedExpandedLowerNames = new Set<string>(contextLowerNames)
  const anchorByRoot = new Map<string, TaskRecord>()
  const matchCountByRoot = new Map<string, number>()
  const byLowerCombined = new Map(combined.map((t) => [t.lowerName, t] as const))

  // Walk primaries in display order so the first primary under a root becomes its anchor
  for (const task of combined) {
    if (!primaryLowerNames.has(task.lowerName)) continue
    let cur = task.lowerName
    let hasPrimaryAncestor = false
    for (let next = parentOf(cur); next !== null; next = parentOf(cur)) {
      cur = next
      if (primaryLowerNames.has(cur)) hasPrimaryAncestor = true
      else forcedExpandedLowerNames.add(cur)
    }
    if (!primaryLowerNames.has(cur) && !anchorByRoot.has(cur)) anchorByRoot.set(cur, task)
    if (!hasPrimaryAncestor) matchCountByRoot.set(cur, (matchCountByRoot.get(cur) ?? 0) + 1)
  }
  for (const lower of Array.from(forcedExpandedLowerNames)) {
    if (!byLowerCombined.has(lower)) forcedExpandedLowerNames.delete(lower)
  }

  return {
    tasks: combined,
    contextLowerNames,
    primaryLowerNames,
    forcedExpandedLowerNames,
    rootTasks,
    subtaskIndex,
    anchorByRoot,
    matchCountByRoot,
  }
}

/**
 * Returns a shallow copy of a context root carrying its anchor's grouping fields
 * so it lands in the same group as the matching descendant it provides context for.
 */
export function withAnchorGroupingFields(task: TaskRecord, anchor: TaskRecord | undefined): TaskRecord {
  if (!anchor) return task
  return { ...task, project: anchor.project, status: anchor.status, priority: anchor.priority }
}
