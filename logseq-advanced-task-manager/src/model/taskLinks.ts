import { getDescendantTasks } from './hierarchy'
import { formatPageDisplayName, parseEntityPageName } from './naming'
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

/** What a project reference is shown and compared by: its ID, which survives a rename, else its name. */
const projectIdOf = (ref: string) => parseEntityPageName(ref)?.ticketId ?? formatPageDisplayName(ref)

/**
 * The warning to show before `parent` becomes the parent of `tasks` (T-21226): those in a project
 * other than the parent's leave it. `null` when none does; a task without a project leaves nothing.
 * Projects are compared by ID, so a stale name left by a rename is not taken for another project.
 */
export function parentOutsideProjectWarning(tasks: readonly TaskRecord[], parent: TaskRecord): string | null {
  const parentProject = parent.project && projectIdOf(parent.project)
  const leaving = tasks.filter((t) => t.project && !sameRef(projectIdOf(t.project), parentProject))
  if (leaving.length === 0) return null
  const projects = Array.from(new Set(leaving.map((t) => projectIdOf(t.project!))))
  const one = projects.length === 1
  const who = tasks.length === 1 ? 'this task' : `${leaving.length} of the ${tasks.length} selected tasks`
  return (
    `Parent task not in Project${one ? '' : 's'} ${projects.join(', ')}. ` +
    `Setting new parent will remove ${who} from ${one ? 'the project' : 'their projects'}.`
  )
}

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
