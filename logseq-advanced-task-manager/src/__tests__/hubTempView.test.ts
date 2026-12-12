import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveDatePicker } from '../ui/datePicker'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import {
  applyHubTempView,
  closeActiveHubPopover,
  dismissHubTempView,
  dismissHubTempViewIfUnfiltered,
  releaseHubTempViewForPane,
  renderTasksHub,
  type HubTempViewRequest,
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

describe('removing a temp view\'s filters', () => {
  let ctx: UiContext
  let container: HTMLElement

  const chipRemove = (text: string) =>
    Array.from(container.querySelectorAll<HTMLElement>('.latm-filter-chip'))
      .find((c) => c.textContent?.includes(text))!
      .querySelector<HTMLElement>('.latm-filter-chip-remove')!

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    const store = createMockStore({
      tasks: [
        createTaskRecord({ numericId: 1, status: 'In Progress', priority: 'High' }),
        createTaskRecord({ numericId: 2, status: 'Todo', priority: 'High' }),
      ],
      projects: [createProjectRecord({ numericId: 1, priority: 'High' })],
    })
    ctx = createMockUiContext({ store })
  })

  afterEach(() => closeActiveHubPopover())

  it('removing the only filter chip dismisses the temp view like its ×', () => {
    const state = makeState()
    const persist = vi.spyOn(ctx.store, 'updateGraphState')
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'In Progress' })
    renderTasksHub(container, ctx, state)

    chipRemove('Status: In Progress').click()
    expect(state.tempView).toBeNull()
    expect(container.querySelector('[data-latm-temp-view]')).toBeNull()
    expect(state.preset).toBe('active')
    expect(state.filter.labels).toEqual(['keep'])
    expect(persist).not.toHaveBeenCalled()
  })

  it('keeps the temp view while another filter remains, dismisses after the last', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'status', value: 'In Progress' })
    state.filter.priorities = ['High']
    renderTasksHub(container, ctx, state)

    chipRemove('Status: In Progress').click()
    expect(state.tempView).not.toBeNull()
    expect(container.querySelector('[data-latm-temp-view]')).not.toBeNull()
    expect(state.filter.statuses).toEqual([])
    expect(state.filter.priorities).toEqual(['High'])

    chipRemove('Priority: High').click()
    expect(state.tempView).toBeNull()
    expect(state.filter.labels).toEqual(['keep'])
    expect(state.filter.priorities).toEqual([])
  })

  it('the chip row Clear dismisses it; search text keeps it', () => {
    const cleared = makeState()
    applyHubTempView(cleared, { pane: 'tasks', property: 'label', value: 'QA' })
    cleared.filter.priorities = ['High']
    renderTasksHub(container, ctx, cleared)
    container.querySelector<HTMLElement>('.latm-clear-filters-btn')!.click()
    expect(cleared.tempView).toBeNull()
    expect(cleared.filter.labels).toEqual(['keep'])

    const searching = makeState()
    applyHubTempView(searching, { pane: 'tasks', property: 'label', value: 'QA' })
    searching.filter.search = 'ship'
    expect(dismissHubTempViewIfUnfiltered(searching, 'tasks', [])).toBe(false)
    searching.filter.labels = []
    expect(dismissHubTempViewIfUnfiltered(searching, 'tasks', [])).toBe(false)
    searching.filter.search = ''
    expect(dismissHubTempViewIfUnfiltered(searching, 'tasks', [])).toBe(true)
    expect(searching.filter.labels).toEqual(['keep'])
  })

  it('only acts on the temp view\'s own pane', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'projects', property: 'priority', value: 'High' })
    expect(dismissHubTempViewIfUnfiltered(state, 'tasks', [])).toBe(false)
    expect(state.tempView).not.toBeNull()
  })

  const openFilterPopover = () =>
    container.querySelector<HTMLElement>('[data-latm-open-filter="true"]')!.click()
  const filterPopover = () => document.querySelector<HTMLElement>('.latm-hub-filter-popover')
  const popPill = (text: string) =>
    Array.from(filterPopover()!.querySelectorAll<HTMLElement>('.latm-pop-pill')).find(
      (b) => b.textContent === text
    )!

  it('Filter popover: unchecking a filter keeps the temp view while another remains', () => {
    const state = makeState()
    applyHubTempView(state, { pane: 'tasks', property: 'priority', value: 'High' })
    state.filter.labels = ['QA']
    renderTasksHub(container, ctx, state)
    openFilterPopover()
    popPill('High').click()
    expect(state.tempView).not.toBeNull()
    expect(filterPopover()).not.toBeNull()
    expect(state.filter.priorities).toEqual([])
    expect(state.filter.labels).toEqual(['QA'])
  })

  it('Filter popover: unchecking the last filter dismisses the temp view and closes the popover', () => {
    const state = makeState()
    const persist = vi.spyOn(ctx.store, 'updateGraphState')
    applyHubTempView(state, { pane: 'tasks', property: 'priority', value: 'High' })
    renderTasksHub(container, ctx, state)
    openFilterPopover()
    popPill('High').click()
    expect(state.tempView).toBeNull()
    expect(filterPopover()).toBeNull()
    expect(container.querySelector('[data-latm-temp-view]')).toBeNull()
    expect(state.filter.labels).toEqual(['keep'])
    expect(persist).not.toHaveBeenCalled()
  })

  it('Filter popover: Clear all dismisses the temp view (both panes)', () => {
    const tasks = makeState()
    applyHubTempView(tasks, { pane: 'tasks', property: 'priority', value: 'High' })
    tasks.filter.labels = ['QA']
    renderTasksHub(container, ctx, tasks)
    openFilterPopover()
    Array.from(filterPopover()!.querySelectorAll<HTMLElement>('.latm-link-btn'))
      .find((b) => b.textContent === 'Clear all')!
      .click()
    expect(tasks.tempView).toBeNull()
    expect(filterPopover()).toBeNull()
    expect(tasks.filter.labels).toEqual(['keep'])

    const projects = makeState()
    projects.projectFilter.labels = ['p']
    applyHubTempView(projects, { pane: 'projects', property: 'priority', value: 'High' })
    renderTasksHub(container, ctx, projects)
    openFilterPopover()
    popPill('High').click()
    expect(projects.tempView).toBeNull()
    expect(filterPopover()).toBeNull()
    expect(projects.projectFilter.labels).toEqual(['p'])
  })

  it('projects pane: removing the only chip dismisses the temp view', () => {
    const state = makeState()
    state.projectFilter.labels = ['p']
    applyHubTempView(state, { pane: 'projects', property: 'priority', value: 'High' })
    renderTasksHub(container, ctx, state)
    chipRemove('Priority: High').click()
    expect(state.tempView).toBeNull()
    expect(state.activePane).toBe('tasks')
    expect(state.projectFilter.labels).toEqual(['p'])
  })
})

/**
 * F1.6.1: Hub rows open the same property dialogs as the Task/Project page headers
 * (`entityPropertyDialogs.ts`), with the filter (temp view) and open-page buttons.
 */
describe('Hub row property dialogs (F1.6.1)', () => {
  let ctx: UiContext
  let container: HTMLElement
  let openHubTempView: ReturnType<typeof vi.fn<(req: HubTempViewRequest) => void>>

  const action = (kind: 'filter' | 'open', root: ParentNode = document) =>
    root.querySelector<HTMLElement>(`[data-latm-prop-action="${kind}"]`)
  const current = () => document.querySelector<HTMLElement>('[data-latm-prop-current]')

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    const project = createProjectRecord({
      numericId: 2,
      title: 'Alpha',
      status: 'Active',
      priority: 'High',
      targetDate: '[[Dec 4th, 2025]]',
      labels: ['Ops'],
    })
    const store = createMockStore({
      tasks: [
        createTaskRecord({
          numericId: 1,
          status: 'In Progress',
          priority: 'High',
          due: '[[Dec 4th, 2025]]',
          labels: ['QA'],
          project: project.originalName,
        }),
      ],
      projects: [project],
      dateFormat: 'MMM do, yyyy',
    })
    openHubTempView = vi.fn<(req: HubTempViewRequest) => void>()
    ctx = createMockUiContext({ store, openHubTempView })
  })

  afterEach(() => {
    closeActiveHubPopover()
    closeActivePicker()
    closeActiveStatusPopover()
    closeActiveDatePicker()
  })

  function renderTasksPane(groupBy: TasksHubState['filter']['groupBy'] = 'status') {
    const state = makeState()
    state.filter = { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy }
    state.preset = 'all'
    renderTasksHub(container, ctx, state)
    const row = container.querySelector<HTMLElement>('.latm-task-row[data-latm-task-ticket="T-1"]')!
    return (kind: string) => row.querySelector<HTMLElement>(`[data-latm-row-action="${kind}"]`)!
  }

  it('task row status, priority and project dialogs filter the tasks pane and open pages', () => {
    const rowAction = renderTasksPane()

    rowAction('status').click()
    expect(current()!.textContent).toBe('In Progress')
    action('filter', current()!)!.click()
    expect(openHubTempView).toHaveBeenLastCalledWith({
      pane: 'tasks',
      property: 'status',
      value: 'In Progress',
    })

    rowAction('priority').click()
    action('open', current()!)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('High', false)

    rowAction('project-pick').click()
    expect(current()!.textContent).toBe('P-2 Alpha')
    action('filter', current()!)!.click()
    expect(openHubTempView).toHaveBeenLastCalledWith({
      pane: 'tasks',
      property: 'project',
      value: 'P-2',
      display: 'P-2 Alpha',
    })
  })

  it('task row date and labels dialogs carry the same actions as the Task header', () => {
    const rowAction = renderTasksPane()

    rowAction('date').click()
    action('open', document.querySelector('.latm-dp-preview-row')!)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Dec 4th, 2025', false)

    rowAction('labels').click()
    const row = document.querySelector<HTMLElement>('.latm-popover-item-row')!
    expect(row.textContent).toContain('QA')
    action('filter', row)!.click()
    expect(openHubTempView).toHaveBeenLastCalledWith({ pane: 'tasks', property: 'label', value: 'QA' })
  })

  it('project group header status dialog filters the projects pane', () => {
    renderTasksPane('project')
    container.querySelector<HTMLElement>('.latm-group-header .latm-pill-status-btn')!.click()
    expect(current()!.textContent).toBe('Active')
    action('filter', current()!)!.click()
    expect(openHubTempView).toHaveBeenLastCalledWith({
      pane: 'projects',
      property: 'status',
      value: 'Active',
    })
  })

  it.each(['table', 'list', 'grid'] as const)(
    'projects %s: status, priority and label dialogs filter the projects pane',
    (viewMode) => {
      const state = makeState()
      state.activePane = 'projects'
      state.projectPreset = 'all'
      state.projectViewMode = viewMode
      renderTasksHub(container, ctx, state)
      const rowEl = container.querySelector<HTMLElement>(
        '.latm-proj-row, .latm-proj-list-row, .latm-proj-card'
      )!

      const statusBtn = rowEl.querySelector<HTMLElement>(
        viewMode === 'table' ? '.latm-proj-col-status button' : '.latm-pill-status-btn'
      )!
      statusBtn.click()
      expect(current()!.textContent).toBe('Active')
      action('filter', current()!)!.click()
      expect(openHubTempView).toHaveBeenLastCalledWith({
        pane: 'projects',
        property: 'status',
        value: 'Active',
      })

      const prioBtn = rowEl.querySelector<HTMLElement>(
        viewMode === 'table' ? '.latm-proj-col-prio button' : '.latm-row-icon-btn'
      )!
      prioBtn.click()
      action('filter', current()!)!.click()
      expect(openHubTempView).toHaveBeenLastCalledWith({
        pane: 'projects',
        property: 'priority',
        value: 'High',
      })

      const labelsBtn = rowEl.querySelector<HTMLElement>(
        viewMode === 'table' ? '.latm-proj-labels-btn' : '.latm-row-label-chip'
      )!
      labelsBtn.click()
      action('open', document.querySelector('.latm-popover-item-row')!)!.click()
      expect(ctx.openPage).toHaveBeenLastCalledWith('Ops', false)
    }
  )

  it('projects table target date dialog opens the journal page', () => {
    const state = makeState()
    state.activePane = 'projects'
    state.projectPreset = 'all'
    state.projectViewMode = 'table'
    renderTasksHub(container, ctx, state)
    container.querySelector<HTMLElement>('.latm-proj-col-target button')!.click()
    action('open', document.querySelector('.latm-dp-preview-row')!)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Dec 4th, 2025', false)
  })
})
