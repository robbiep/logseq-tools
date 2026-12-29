import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { createHubBulkBarDock } from '../ui/hubBulkBar'
import { clearTasksHubResources, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import {
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { FakeResizeObserver } from './helpers/resizeObserver'

describe('Hub bulk bar dock (T-21297)', () => {
  beforeEach(() => FakeResizeObserver.install())
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('keeps the stuck offset in step with the height of the bar, e.g. when fonts load', () => {
    const dock = createHubBulkBarDock(document)
    let height = 38
    Object.defineProperty(dock.host, 'offsetHeight', { get: () => height })

    FakeResizeObserver.fireAll()
    expect(dock.el.style.getPropertyValue('--latm-hub-bulk-bar-height')).toBe('38px')
    height = 69
    FakeResizeObserver.fireAll()
    expect(dock.el.style.getPropertyValue('--latm-hub-bulk-bar-height')).toBe('69px')

    dock.destroy()
    expect(FakeResizeObserver.live()).toHaveLength(0)
  })

  it.each(['tasks', 'projects'] as const)(
    'shows the %s bar outside the list, one at a time across re-renders, and stops observing on cleanup',
    (pane) => {
      const container = document.createElement('div')
      document.body.appendChild(container)
      const store = createMockStore({
        tasks: [createTaskRecord({ numericId: 1, title: 'A task', status: 'TODO' })],
        projects: [createProjectRecord({ numericId: 1, title: 'A project', status: 'Active' })],
      })
      const ctx = createMockUiContext({ store, todoSync: createMockTodoSync({}, store) })
      const state: TasksHubState = {
        activePane: pane,
        preset: 'active',
        activeViewId: null,
        activeProjectViewId: null,
        searchExpanded: false,
        viewsScrollLeft: 0,
        projectPreset: 'active',
        projectViewMode: 'table',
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
      }
      const bars = () => container.querySelectorAll('[data-latm-bulk-bar]')

      renderTasksHub(container, ctx, state)
      const selector = pane === 'tasks' ? '[data-latm-row-select]' : '[data-latm-project-select]'
      container.querySelector<HTMLInputElement>(selector)!.click()
      expect(bars()).toHaveLength(1)
      expect(container.querySelector('.latm-hub-body [data-latm-bulk-bar]')).toBeNull()

      renderTasksHub(container, ctx, state)
      expect(bars()).toHaveLength(1)
      const observed = () =>
        FakeResizeObserver.live().filter((o) => o.targets.some((t) => t.matches('.latm-bulk-bar-host')))
      // The dock's height and the bar's fit (T-21324).
      expect(observed()).toHaveLength(2)

      // The Calendar has no selection, so the bar, which is not part of the list, must go with it.
      const viewAttr = pane === 'tasks' ? 'data-latm-task-view' : 'data-latm-proj-view'
      container.querySelector<HTMLButtonElement>(`[${viewAttr}="calendar"]`)!.click()
      expect(bars()).toHaveLength(0)

      clearTasksHubResources(container)
      expect(observed()).toHaveLength(0)
    }
  )
})
