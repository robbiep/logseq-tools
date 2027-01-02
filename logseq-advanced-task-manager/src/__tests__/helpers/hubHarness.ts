import { createDefaultFilterState, createDefaultProjectFilterState } from '../../model/query'
import { DEFAULT_SETTINGS } from '../../model/workflows'
import type { TasksHubState } from '../../ui/tasksHub'

/** The Hub's Tasks pane in List view on the `All` tab, without filters. */
export function createHubState(overrides: Partial<TasksHubState> = {}): TasksHubState {
  return {
    activePane: 'tasks',
    preset: 'all',
    taskViewMode: 'list',
    projectPreset: 'all',
    projectViewMode: 'list',
    projectFilter: createDefaultProjectFilterState(),
    showCompletedProjects: false,
    showSubtasks: true,
    filter: createDefaultFilterState(DEFAULT_SETTINGS),
    legacySearch: '',
    legacyMarkerFilter: null,
    legacyItems: null,
    legacyLoading: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    legacyCount: 0,
    ...overrides,
  }
}
