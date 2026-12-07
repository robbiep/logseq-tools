import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import { renderTaskHeader } from '../ui/taskHeader'
import {
  applyHubTempView,
  closeActiveHubPopover,
  dismissHubTempView,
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

  it('header Status/Priority pills open the temp view; the pencil edits', () => {
    const openHubTempView = vi.fn()
    const task = createTaskRecord({ numericId: 9, status: 'In Progress', priority: 'High' })
    const store = createMockStore({ tasks: [task] })
    const headerCtx = createMockUiContext({ store, openHubTempView })
    renderTaskHeader(container, headerCtx, task, {
      subtasksCollapsed: true,
      expandedSubtasks: new Set(),
    })
    const pills = Array.from(container.querySelectorAll<HTMLElement>('.latm-meta-pill-nav'))
    const status = pills.find((p) => p.textContent?.includes('In Progress'))!
    const prio = pills.find((p) => p.textContent?.includes('High'))!

    status.querySelector<HTMLElement>('.latm-meta-pill-link')!.click()
    expect(openHubTempView).toHaveBeenLastCalledWith({
      pane: 'tasks',
      property: 'status',
      value: 'In Progress',
    })
    prio.querySelector<HTMLElement>('.latm-meta-pill-link')!.click()
    expect(openHubTempView).toHaveBeenLastCalledWith({
      pane: 'tasks',
      property: 'priority',
      value: 'High',
    })
    status.querySelector<HTMLElement>('.latm-meta-pill-edit-btn')!.click()
    expect(openHubTempView).toHaveBeenCalledTimes(2)
    expect(document.querySelector('[data-status-name]')).not.toBeNull()
  })
})
