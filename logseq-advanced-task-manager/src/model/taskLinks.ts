import { getDescendantTasks } from './hierarchy'
import type { ProjectRecord, TaskRecord } from './types'

/** New `project::` / `parent-task::` values of one task; omitted ones stay as they are. */
export interface TaskLinks {
  project?: string | null
  parentTask?: string | null
}

export interface TaskLinkUpdate {
  task: TaskRecord
  links: TaskLinks
}

/** The writes of one linking step, and those that put every task's own links back. */
export interface TaskLinkPlan {
  apply: TaskLinkUpdate[]
  revert: TaskLinkUpdate[]
}

/** Whether two `project::` / `parent-task::` references name the same page (or are both unset). */
export const sameRef = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase()

/**
 * Plans linking `added` to and unlinking `removed` from the Project or Task `target`
 * (T-21262), one update per task so undo can restore links that differed before.
 *
 * - Project: `project::` is set / cleared on exactly the given tasks; the caller includes the
 *   subtasks that move along.
 * - Task: an added task becomes a direct subtask. When its project differs from the target's, it
 *   takes that project together with its descendants (which keep their parents). A removed one only
 *   loses its `parent-task::`.
 */
export function planTaskLinks(
  tasks: readonly TaskRecord[],
  target: ProjectRecord | TaskRecord,
  added: readonly TaskRecord[],
  removed: readonly TaskRecord[]
): TaskLinkPlan {
  const plan: TaskLinkPlan = { apply: [], revert: [] }
  const add = (task: TaskRecord, links: TaskLinks) => {
    plan.apply.push({ task, links })
    plan.revert.push({
      task,
      links: {
        ...(links.project !== undefined ? { project: task.project } : {}),
        ...(links.parentTask !== undefined ? { parentTask: task.parentTask } : {}),
      },
    })
  }
  if (target.entityType === 'project') {
    for (const task of removed) add(task, { project: null })
    for (const task of added) add(task, { project: target.originalName })
    return plan
  }
  for (const task of removed) add(task, { parentTask: null })
  for (const task of added) {
    const parentTask = target.originalName
    if (sameRef(task.project, target.project)) {
      add(task, { parentTask })
      continue
    }
    add(task, { parentTask, project: target.project })
    for (const sub of getDescendantTasks(task.lowerName, tasks)) {
      if (sub.lowerName !== task.lowerName && !sameRef(sub.project, target.project)) add(sub, { project: target.project })
    }
  }
  return plan
}
