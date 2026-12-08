import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import {
  applyHubTempView,
  closeActiveHubPopover,
  dismissHubTempView,
  releaseHubTempViewForPane,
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

  it('a Projects tab click with a Tasks temp view open restores only the Tasks fields and keeps project filters', () => {
    const state = makeState()
    state.projectFilter.labels = ['keep-p']
    state.projectFilter.sortBy = 'priority'
    const persist = vi.spyOn(ctx.store, 'updateGraphState')
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'In Progress' })
    renderTasksHub(container, ctx, state)

    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    container.querySelector<HTMLElement>('[data-latm-project-preset="backlog"]')!.click()

    expect(state.tempView).toBeNull()
    expect(state.activePane).toBe('projects')
    expect(state.projectPreset).toBe('backlog')
    // The projects pane had no temp view: its filters and sort are untouched.
    expect(state.projectFilter.labels).toEqual(['keep-p'])
    expect(state.projectFilter.sortBy).toBe('priority')
    // The tasks pane is back to its pre-temp view, and that is what gets persisted.
    expect(state.preset).toBe('active')
    expect(state.filter.statuses).toEqual([])
    expect(state.filter.labels).toEqual(['keep'])
    const written = persist.mock.calls.map((c) => c[0].hubViewState).filter(Boolean)
    expect(written.length).toBeGreaterThan(0)
    for (const hv of written) {
      expect(hv!.tasks.filter.statuses).toEqual([])
      expect(hv!.tasks.preset).toBe('active')
    }
  })

  it('releaseHubTempViewForPane: same pane leaves it, other pane restores that pane only', () => {
    const same = makeState()
    applyHubTempView(same, { pane: 'tasks', property: 'label', value: 'QA' })
    expect(releaseHubTempViewForPane(same, 'tasks')).toBe(true)
    expect(same.filter.labels).toEqual(['QA'])

    const other = makeState()
    other.projectFilter.labels = ['p']
    applyHubTempView(other, { pane: 'tasks', property: 'label', value: 'QA' })
    other.projectFilter.priorities = ['High']
    expect(releaseHubTempViewForPane(other, 'projects')).toBe(false)
    expect(other.tempView).toBeNull()
    expect(other.filter.labels).toEqual(['keep'])
    expect(other.preset).toBe('active')
    // Changes the user made in the projects pane meanwhile survive.
    expect(other.projectFilter.priorities).toEqual(['High'])
    expect(releaseHubTempViewForPane(other, 'tasks')).toBe(false)
  })

  it('replacing a temp view of the other pane puts that pane back first', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'Todo' })
    applyHubTempView(state, { pane: 'projects', property: 'priority', value: 'Low' })
    expect(state.filter.statuses).toEqual([])
    expect(state.preset).toBe('active')
    expect(state.projectFilter.priorities).toEqual(['Low'])
  })
})
