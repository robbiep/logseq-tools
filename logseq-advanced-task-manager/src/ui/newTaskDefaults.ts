/**
 * What a view pre-fills in the create dialogs: shared by all that open them from it (its create button,
 * the New Task shortcut T-21306, empty Calendar and Timeline slots T-21313), so they open the same dialog.
 */
import { deriveProjectDefaultsFromFilter, deriveTaskDefaultsFromFilter } from '../model/query'
import type { EntityRecord, ProjectCreationDefaults, TaskCreationDefaults } from '../model/types'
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

/** The same for New Project on the Projects pane. */
export function getHubNewProjectDefaults({ store }: UiContext, state: TasksHubState): ProjectCreationDefaults {
  return deriveProjectDefaultsFromFilter(state.projectFilter, store.settings, {
    preset: normalizeStatusGroupTab('project', state.projectPreset, store.settings),
    dateFormat: store.dateFormat,
  })
}

/** A Project page's project, or a Task page's task as parent with its project. */
export function getEntityNewTaskDefaults(ctx: UiContext, entity: EntityRecord): TaskCreationDefaults {
  // The view's record may predate a rename or field edit: use the one cached now.
  const latest = latestEntity(ctx, entity)
  return latest.entityType === 'task'
    ? { parentTask: latest.originalName, project: latest.project }
    : { project: latest.originalName }
}
