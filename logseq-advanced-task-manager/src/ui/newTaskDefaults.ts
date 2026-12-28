/**
 * What a view pre-fills in the New Task dialog: shared by its create button and the New Task
 * shortcut (T-21306), so both always open the same dialog.
 */
import { deriveTaskDefaultsFromFilter } from '../model/query'
import type { EntityRecord, TaskCreationDefaults } from '../model/types'
import { normalizeStatusGroupTab } from '../model/workflows'
import type { UiContext } from './context'
import { latestEntity } from './entityPropertyDialogs'
import type { TasksHubState } from './tasksHub'

/** The Hub's active filters and tab; `undefined` when they set nothing, and on the other panes. */
export function getHubNewTaskDefaults(
  { store }: UiContext,
  state: TasksHubState
): TaskCreationDefaults | undefined {
  if (state.activePane !== 'tasks') return undefined
  const defaults = deriveTaskDefaultsFromFilter(state.filter, store.settings, {
    preset: normalizeStatusGroupTab('task', state.preset, store.settings),
    projects: store.getAllProjects(),
    dateFormat: store.dateFormat,
  })
  return Object.keys(defaults).length > 0 ? defaults : undefined
}

/** A Project page's project, or a Task page's task as parent with its project. */
export function getEntityNewTaskDefaults(ctx: UiContext, entity: EntityRecord): TaskCreationDefaults {
  // The view's record may predate a rename or field edit: use the one cached now.
  const latest = latestEntity(ctx, entity)
  return latest.entityType === 'task'
    ? { parentTask: latest.originalName, project: latest.project }
    : { project: latest.originalName }
}
