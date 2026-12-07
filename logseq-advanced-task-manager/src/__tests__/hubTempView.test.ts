import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { HubViewState } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import {
  applyHubTempView,
  closeActiveHubPopover,
  dismissHubTempView,
  leaveHubTempViewForPane,
  renderTasksHub,
  type TasksHubState,
} from '../ui/tasksHub'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

function makeState(): TasksHubState {
  return {
    activePane: 'tasks',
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
    filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), labels: ['keep'] },
    legacySearch: '',
    legacyMarkerFilter: null,
    legacyItems: null,
    legacyLoading: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    legacyCount: 0,
  }
}

const rowTickets = (root: ParentNode) =>
  Array.from(root.querySelectorAll('.latm-task-row')).map((r) =>
    r.getAttribute('data-latm-task-ticket')
  )

describe('Hub temporary view (F1.6)', () => {
  let ctx: UiContext
  let container: HTMLElement

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    const store = createMockStore({
      tasks: [
        createTaskRecord({ numericId: 1, status: 'In Progress', priority: 'High' }),
        createTaskRecord({ numericId: 2, status: 'Todo', priority: 'High' }),
        createTaskRecord({ numericId: 3, status: 'Done', priority: 'High' }),
        createTaskRecord({ numericId: 4, status: 'In Progress', priority: 'Low' }),
      ],
      projects: [createProjectRecord({ numericId: 1 })],
    })
    ctx = createMockUiContext({ store })
  })

  afterEach(() => {
    closeActiveHubPopover()
    closeActivePicker()
    closeActiveStatusPopover()
  })

  it('shows every status for a priority, as an unsaved closable tab, and restores on close', () => {
    const state = makeState()
    const persist = vi.spyOn(ctx.store, 'updateGraphState')
    applyHubTempView(state, { pane: 'tasks', property: 'priority', value: 'High' })
    renderTasksHub(container, ctx, state)

    expect(rowTickets(container).sort()).toEqual(['T-1', 'T-2', 'T-3'])
    const tab = container.querySelector<HTMLElement>('[data-latm-temp-view]')!
    expect(tab.textContent).toContain('Priority: High')
    expect(tab.textContent).toContain('3')
    expect(container.querySelector('.latm-preset-tab-active[data-latm-preset]')).toBeNull()

    tab.querySelector<HTMLElement>('.latm-temp-view-close')!.click()
    expect(container.querySelector('[data-latm-temp-view]')).toBeNull()
    expect(state.preset).toBe('active')
    expect(state.filter.labels).toEqual(['keep'])
    expect(state.filter.priorities).toEqual([])
    expect(persist).not.toHaveBeenCalled()
  })

  it('filters by status and is dropped (not restored) when a status-group tab is picked', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'In Progress' })
    renderTasksHub(container, ctx, state)
    expect(rowTickets(container).sort()).toEqual(['T-1', 'T-4'])

    container.querySelector<HTMLElement>('[data-latm-preset="backlog"]')!.click()
    expect(state.tempView).toBeNull()
    expect(state.preset).toBe('backlog')
    expect(state.filter.statuses).toEqual([])
  })

  it('a second temp view still restores the state from before the first', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'Todo' })
    applyHubTempView(state, { pane: 'projects', property: 'priority', value: 'Low' })
    expect(state.activePane).toBe('projects')
    expect(dismissHubTempView(state)).toBe(true)
    expect(state.activePane).toBe('tasks')
    expect(state.filter.statuses).toEqual([])
    expect(dismissHubTempView(state)).toBe(false)
  })

  it('filters tasks by label and by project ticket ID', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'label', value: 'QA' })
    expect(state.filter.labels).toEqual(['QA'])
    expect(state.tempView?.label).toBe('Label: QA')
    applyHubTempView(state, { pane: 'tasks', property: 'project', value: 'P-1', display: 'P-1 Alpha' })
    expect(state.filter.projects).toEqual(['P-1'])
    expect(state.filter.labels).toEqual([])
    expect(state.tempView?.label).toBe('Project: P-1 Alpha')
  })

  it('filters by a custom property value token and labels the tab with its name', () => {
    const state = makeState()
    applyHubTempView(state, {
      pane: 'projects',
      property: 'custom',
      key: 'phase',
      propertyLabel: 'Phase',
      value: 'Beta',
    })
    expect(state.projectFilter.customFilters).toEqual({ phase: ['Beta'] })
    expect(state.tempView?.label).toBe('Phase: Beta')
    expect(dismissHubTempView(state)).toBe(true)
    expect(state.projectFilter.customFilters).toBeUndefined()
  })

  /** The `hubViewState` of the last `latm-hub-view` write. */
  const lastPersistedHubView = (persist: { mock: { calls: unknown[][] } }) => {
    const patches = persist.mock.calls.map((c) => c[0] as { hubViewState?: HubViewState })
    const last = patches.filter((p) => p.hubViewState).at(-1)
    return last!.hubViewState!
  }

  describe('dropped from the other pane', () => {
    it('a Projects status-group tab restores the Tasks pane and keeps project filters', () => {
      const state = makeState()
      state.projectFilter.labels = ['proj-keep']
      applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'Todo' })
      state.activePane = 'projects'
      renderTasksHub(container, ctx, state)
      const persist = vi.spyOn(ctx.store, 'updateGraphState')

      container.querySelector<HTMLElement>('[data-latm-project-preset="backlog"]')!.click()

      expect(state.tempView).toBeNull()
      expect(state.projectPreset).toBe('backlog')
      // Not "leaving" a projects temp view: project filters stay.
      expect(state.projectFilter.labels).toEqual(['proj-keep'])
      // The tasks pane is back to its pre-temp state, and that is what gets persisted.
      expect(state.preset).toBe('active')
      expect(state.filter.statuses).toEqual([])
      expect(state.filter.labels).toEqual(['keep'])
      const persisted = lastPersistedHubView(persist)
      expect(persisted.tasks.filter.statuses).toEqual([])
      expect(persisted.tasks.filter.labels).toEqual(['keep'])
      expect(persisted.tasks.preset).toBe('active')
      expect(persisted.projects.preset).toBe('backlog')
    })

    it('a Tasks status-group tab restores the Projects pane and keeps task filters', () => {
      const state = makeState()
      state.projectFilter.labels = ['proj-keep']
      applyHubTempView(state, { pane: 'projects', property: 'priority', value: 'High' })
      state.activePane = 'tasks'
      renderTasksHub(container, ctx, state)
      const persist = vi.spyOn(ctx.store, 'updateGraphState')

      container.querySelector<HTMLElement>('[data-latm-preset="backlog"]')!.click()

      expect(state.tempView).toBeNull()
      expect(state.preset).toBe('backlog')
      expect(state.filter.labels).toEqual(['keep'])
      expect(state.projectPreset).toBe('active')
      expect(state.projectFilter.priorities).toEqual([])
      expect(state.projectFilter.labels).toEqual(['proj-keep'])
      const persisted = lastPersistedHubView(persist)
      expect(persisted.projects.filter.priorities).toEqual([])
      expect(persisted.tasks.filter.labels).toEqual(['keep'])
    })

    it('selecting a project saved view restores the Tasks pane', () => {
      ctx.store.updateGraphState({
        projectSavedViews: [
          {
            id: 'pv-1',
            name: 'Backlog projects',
            preset: 'backlog',
            viewMode: 'table',
            filter: createDefaultProjectFilterState(),
          },
        ],
      })
      const state = makeState()
      applyHubTempView(state, { pane: 'tasks', property: 'priority', value: 'High' })
      state.activePane = 'projects'
      renderTasksHub(container, ctx, state)
      const persist = vi.spyOn(ctx.store, 'updateGraphState')

      container.querySelector<HTMLElement>('[data-latm-saved-view="pv-1"]')!.click()

      expect(state.tempView).toBeNull()
      expect(state.activeProjectViewId).toBe('pv-1')
      expect(state.filter.priorities).toEqual([])
      expect(state.filter.labels).toEqual(['keep'])
      expect(lastPersistedHubView(persist).tasks.filter.priorities).toEqual([])
    })

    it('selecting a task saved view restores the Projects pane', () => {
      ctx.store.updateGraphState({
        savedViews: [
          {
            id: 'tv-1',
            name: 'All tasks',
            preset: 'all',
            viewMode: 'list',
            showSubtasks: true,
            showClosedSubtasks: false,
            filter: createDefaultFilterState(DEFAULT_SETTINGS),
          },
        ],
      })
      const state = makeState()
      applyHubTempView(state, { pane: 'projects', property: 'status', value: 'Backlog' })
      state.activePane = 'tasks'
      renderTasksHub(container, ctx, state)

      container.querySelector<HTMLElement>('[data-latm-saved-view="tv-1"]')!.click()

      expect(state.tempView).toBeNull()
      expect(state.activeViewId).toBe('tv-1')
      expect(state.projectPreset).toBe('active')
      expect(state.projectFilter.statuses).toEqual([])
    })
  })

  it('leaveHubTempViewForPane reports leaving only for the temp view own pane', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'Todo' })
    expect(leaveHubTempViewForPane(state, 'tasks')).toBe(true)
    expect(state.tempView).toBeNull()
    // Own pane: the caller resets the filters, so they are left as is here.
    expect(state.filter.statuses).toEqual(['Todo'])

    const other = makeState()
    other.selectedTasks = new Set(['T-1'])
    applyHubTempView(other, { pane: 'tasks', property: 'status', value: 'Todo' })
    other.activePane = 'projects'
    expect(leaveHubTempViewForPane(other, 'projects')).toBe(false)
    expect(other.tempView).toBeNull()
    expect(other.activePane).toBe('projects')
    expect(other.filter.statuses).toEqual([])
    expect(other.filter.labels).toEqual(['keep'])
    expect(other.selectedTasks.size).toBe(0)

    expect(leaveHubTempViewForPane(makeState(), 'tasks')).toBe(false)
  })

  it('a temp view on the other pane restores the first pane, so only one pane holds temp state', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'Todo' })
    applyHubTempView(state, { pane: 'projects', property: 'priority', value: 'Low' })
    expect(state.filter.statuses).toEqual([])
    expect(state.filter.labels).toEqual(['keep'])
    expect(state.projectFilter.priorities).toEqual(['Low'])
    // Leaving it from the Tasks pane now leaves no task temp filter behind.
    state.activePane = 'tasks'
    expect(leaveHubTempViewForPane(state, 'tasks')).toBe(false)
    expect(state.projectFilter.priorities).toEqual([])
  })
})
