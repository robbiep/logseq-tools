// @vitest-environment jsdom
/** T-21310: Calendar / Timeline layouts and their sub-modes in every stored view. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readEntityListView, saveEntityListView } from '../data/entityListViews'
import { createDefaultEntityListView, sanitizeEntityListView } from '../model/entityListView'
import { parseHubViewStateComment, serializeHubViewStateComment } from '../model/hubViewState'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { HubViewState, ProjectSavedView, SavedView, ViewSubModes } from '../model/types'
import {
  applyProjectSavedViewToState,
  applySavedViewToState,
  duplicateSavedView,
  isProjectSavedViewModified,
  isSavedViewModified,
  sanitizeHubViewState,
  sanitizeProjectSavedViews,
  sanitizeSavedViews,
  upsertProjectSavedView,
  upsertSavedView,
} from '../model/views'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

const taskView = (extra: Partial<SavedView> = {}): SavedView => ({
  id: 'v1',
  name: 'Timeblocks',
  preset: 'active',
  viewMode: 'calendar',
  filter: createDefaultFilterState(DEFAULT_SETTINGS),
  showSubtasks: true,
  showClosedSubtasks: false,
  ...extra,
})
const projectView = (extra: Partial<ProjectSavedView> = {}): ProjectSavedView => ({
  id: 'p1',
  name: 'Roadmap',
  preset: 'active',
  viewMode: 'timeline',
  filter: createDefaultProjectFilterState(),
  ...extra,
})
const hubView = (tasks: ViewSubModes, projects: ViewSubModes): HubViewState => ({
  activePane: 'tasks',
  tasks: { ...taskView(), activeViewId: null, ...tasks },
  projects: { ...projectView(), activeViewId: null, ...projects },
})
const roundTrip = (state: HubViewState) =>
  sanitizeHubViewState(parseHubViewStateComment(serializeHubViewStateComment(state)).parsed, 'project')!

describe('stored date layouts', () => {
  it('round-trip through the Hub view comment', () => {
    const state = roundTrip(hubView({ calendarMode: 'day', timelineZoom: 'month' }, { calendarMode: 'week' }))
    expect(state.tasks).toMatchObject({ viewMode: 'calendar', calendarMode: 'day', timelineZoom: 'month' })
    expect(state.projects).toMatchObject({ viewMode: 'timeline', calendarMode: 'week' })
    expect(state.projects).not.toHaveProperty('timelineZoom')
  })

  it('leave out defaults, which differ between Tasks and Projects', () => {
    const state = roundTrip(
      hubView({ calendarMode: 'week', timelineZoom: 'week' }, { calendarMode: 'month', timelineZoom: 'month' })
    )
    for (const pane of [state.tasks, state.projects]) {
      expect(pane).not.toHaveProperty('calendarMode')
      expect(pane).not.toHaveProperty('timelineZoom')
    }
  })

  it('replace unknown values by the defaults', () => {
    const bad = { preset: 'active', viewMode: 'gantt', calendarMode: 'year', timelineZoom: 5 }
    const [task] = sanitizeSavedViews([{ ...bad, name: 'A' }], 'none')
    const [project] = sanitizeProjectSavedViews([{ ...bad, name: 'A' }])
    expect([task.viewMode, project.viewMode]).toEqual(['list', 'table'])
    for (const view of [task, project]) {
      expect(view).not.toHaveProperty('calendarMode')
      expect(view).not.toHaveProperty('timelineZoom')
    }
  })

  it('are kept when a saved view is read, applied, saved and duplicated', () => {
    const [task] = sanitizeSavedViews([taskView({ calendarMode: 'day' })], 'none')
    expect(applySavedViewToState(task, DEFAULT_SETTINGS)).toMatchObject({ viewMode: 'calendar', calendarMode: 'day' })
    expect(duplicateSavedView([task], 'v1').duplicated).toMatchObject({ viewMode: 'calendar', calendarMode: 'day' })
    expect(upsertSavedView([], { ...task, calendarMode: 'week' })[0]).not.toHaveProperty('calendarMode')

    const [project] = sanitizeProjectSavedViews([projectView({ timelineZoom: 'week' })])
    expect(applyProjectSavedViewToState(project)).toMatchObject({ viewMode: 'timeline', timelineZoom: 'week' })
    expect(upsertProjectSavedView([], { ...project, timelineZoom: 'month' })[0]).not.toHaveProperty('timelineZoom')
  })

  it('mark a saved view as modified, but not for a default written out', () => {
    const view = taskView()
    const task = (change: Partial<SavedView>) => isSavedViewModified(view, { ...view, ...change }, DEFAULT_SETTINGS)
    expect(task({ calendarMode: 'week', timelineZoom: 'week' })).toBe(false)
    expect(task({ calendarMode: 'month' })).toBe(true)
    expect(task({ timelineZoom: 'day' })).toBe(true)
    expect(task({ viewMode: 'timeline' })).toBe(true)

    const roadmap = projectView()
    const project = (change: Partial<ProjectSavedView>) => isProjectSavedViewModified(roadmap, { ...roadmap, ...change })
    expect(project({ calendarMode: 'month', timelineZoom: 'month' })).toBe(false)
    expect(project({ calendarMode: 'week' })).toBe(true)
    expect(project({ timelineZoom: 'week' })).toBe(true)
    expect(project({ viewMode: 'calendar' })).toBe(true)
  })

  it('are saved per Project / Task page, with the Tasks defaults on both', () => {
    window.localStorage.clear()
    const view = {
      ...createDefaultEntityListView('project'),
      taskViewMode: 'timeline' as const,
      calendarMode: 'week' as const,
      timelineZoom: 'month' as const,
    }
    saveEntityListView(document, 'graph', 'P-1', 'project', view)
    const read = readEntityListView(document, 'graph', 'P-1', 'project')
    expect(read).toMatchObject({ taskViewMode: 'timeline', timelineZoom: 'month' })
    expect(read).not.toHaveProperty('calendarMode')
    expect(sanitizeEntityListView({ calendarMode: 'x', timelineZoom: null }, 'task')).toEqual(
      createDefaultEntityListView('task')
    )

    // Back at the default, nothing is stored.
    saveEntityListView(document, 'graph', 'P-1', 'project', {
      ...createDefaultEntityListView('project'),
      calendarMode: 'week',
    })
    expect(window.localStorage).toHaveLength(0)
  })
})

describe('date layouts in the Hub', () => {
  let ctx: UiContext
  let container: HTMLElement
  let state: TasksHubState

  const button = (name: string) => container.querySelector<HTMLButtonElement>(`[data-latm-${name}-view-btn="true"]`)

  beforeEach(() => {
    document.body.innerHTML = '<div></div>'
    container = document.body.firstElementChild as HTMLElement
    ctx = createMockUiContext({
      store: createMockStore({
        tasks: [createTaskRecord({ numericId: 1, status: 'In Progress' })],
        projects: [createProjectRecord({ numericId: 1, status: 'In Progress' })],
        settings: {
          savedViews: [taskView({ calendarMode: 'day' })],
          projectSavedViews: [projectView({ timelineZoom: 'week' })],
        },
      }),
    })
    state = {
      activePane: 'tasks',
      preset: 'active',
      taskViewMode: 'calendar',
      calendarMode: 'day',
      activeViewId: 'v1',
      activeProjectViewId: 'p1',
      projectPreset: 'active',
      projectViewMode: 'timeline',
      projectSubModes: { timelineZoom: 'week' },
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
  })
  afterEach(() => closeActiveHubPopover())

  it('resets and updates the sub-mode of the active Tasks view', () => {
    renderTasksHub(container, ctx, state)
    expect(button('update')).toBeNull()

    state.calendarMode = 'month'
    renderTasksHub(container, ctx, state)
    button('reset')!.click()
    expect(state).toMatchObject({ taskViewMode: 'calendar', calendarMode: 'day' })
    expect(button('update')).toBeNull()

    state.calendarMode = 'month'
    renderTasksHub(container, ctx, state)
    button('update')!.click()
    expect(ctx.store.settings.savedViews[0]).toMatchObject({ viewMode: 'calendar', calendarMode: 'month' })
    expect(ctx.store.settings.hubViewState?.tasks).toMatchObject({ viewMode: 'calendar', calendarMode: 'month' })
  })

  it('resets and updates the sub-mode of the active Projects view', () => {
    state.activePane = 'projects'
    state.projectSubModes = { timelineZoom: 'day' }
    renderTasksHub(container, ctx, state)
    button('reset')!.click()
    expect(state.projectSubModes).toEqual({ timelineZoom: 'week' })
    expect(button('update')).toBeNull()

    state.projectSubModes = { timelineZoom: 'day' }
    renderTasksHub(container, ctx, state)
    button('update')!.click()
    expect(ctx.store.settings.projectSavedViews[0]).toMatchObject({ viewMode: 'timeline', timelineZoom: 'day' })
    expect(ctx.store.settings.hubViewState?.projects).toMatchObject({ viewMode: 'timeline', timelineZoom: 'day' })
  })

  it('draws a Timeline as List without changing the stored layout', () => {
    state.taskViewMode = 'timeline'
    renderTasksHub(container, ctx, state)
    expect(container.querySelector('[data-latm-task-ticket="T-1"].latm-task-row')).toBeTruthy()
    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    expect(container.querySelector('.latm-proj-list-row')).toBeTruthy()
    expect(state).toMatchObject({ taskViewMode: 'timeline', projectViewMode: 'timeline' })
  })

  it('keeps a Timeline when List, the layout shown, is chosen again', () => {
    const choose = (selector: string) => document.querySelector<HTMLButtonElement>(selector)!.click()
    state.taskViewMode = 'timeline'
    renderTasksHub(container, ctx, state)
    choose('[data-latm-task-view="list"]')
    choose('[data-latm-open-display]')
    choose('[data-latm-task-layout-opt="list"]')
    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    choose('[data-latm-proj-view="list"]')
    choose('[data-latm-open-display]')
    choose('[data-latm-proj-layout-opt="list"]')
    expect(state).toMatchObject({ taskViewMode: 'timeline', projectViewMode: 'timeline' })
    expect(button('update')).toBeNull()

    choose('[data-latm-open-display]')
    choose('[data-latm-proj-layout-opt="table"]')
    expect(state.projectViewMode).toBe('table')
  })
})
