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
