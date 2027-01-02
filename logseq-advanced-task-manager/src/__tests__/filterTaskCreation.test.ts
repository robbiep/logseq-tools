import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDefaultFilterState,
  createDefaultProjectFilterState,
  deriveProjectDefaultsFromFilter,
  deriveTaskDefaultsFromFilter,
  filterTasks,
} from '../model/query'
import type { CustomPropertyDef, ProjectRecord, StatusGroupTab, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS, getPrimaryStatusForGroup } from '../model/workflows'
import { closeActiveDatePicker } from '../ui/datePicker'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal } from '../ui/modals'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const CUSTOM_DEFS: CustomPropertyDef[] = [
  { key: 'team', label: 'Team', type: 'select', appliesTo: 'task', options: [{ value: 'Core' }, { value: 'Growth' }] },
  {
    key: 'areas',
    label: 'Areas',
    type: 'multi-select',
    appliesTo: 'task',
    options: [{ value: 'API' }, { value: 'UI' }],
  },
  { key: 'notes', label: 'Notes', type: 'text', appliesTo: 'task' },
  { key: 'points', label: 'Points', type: 'number', appliesTo: 'task' },
  { key: 'blocked', label: 'Blocked', type: 'checkbox', appliesTo: 'task' },
  { key: 'review-date', label: 'Review Date', type: 'date', appliesTo: 'task' },
  { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'task' },
  { key: 'refs', label: 'Refs', type: 'page-link', appliesTo: 'task', multiple: true },
  { key: 'spec', label: 'Spec', type: 'link', appliesTo: 'task' },
]

function makeSettings() {
  return {
    ...DEFAULT_SETTINGS,
    customProperties: CUSTOM_DEFS,
  }
}

function makeProjects(): ProjectRecord[] {
  return [
    createProjectRecord({ numericId: 1, title: 'Project 1', status: 'Active' }),
    createProjectRecord({ numericId: 2, title: 'Project 2', status: 'Active' }),
  ]
}

describe('deriveTaskDefaultsFromFilter (T-21212)', () => {
  const today = new Date(2026, 11, 21, 10, 0, 0) // Dec 21, 2026
  const dateFormat = 'yyyy-MM-dd'

  it('returns an empty object when no filters are active', () => {
    const settings = makeSettings()
    const filter = createDefaultFilterState(settings)
    expect(
      deriveTaskDefaultsFromFilter(filter, settings, {
        projects: makeProjects(),
        today,
        dateFormat,
      })
    ).toEqual({})
  })

  it('T-21328: keeps tasks created on the Active tab Active although the default is Backlog', () => {
    const settings = makeSettings()
    const filter = createDefaultFilterState(settings)
    expect(deriveTaskDefaultsFromFilter(filter, settings, { preset: 'active', today, dateFormat })).toEqual({
      status: 'TODO',
    })
    expect(deriveTaskDefaultsFromFilter(filter, settings, { preset: 'all', today, dateFormat })).toEqual({})

    // A flagged default that already belongs to the tab is used.
    const flagged = {
      ...settings,
      taskStatuses: settings.taskStatuses.map((s) => (s.name === 'In Progress' ? { ...s, isDefault: true } : s)),
    }
    expect(deriveTaskDefaultsFromFilter(filter, flagged, { preset: 'active', today, dateFormat })).toEqual({
      status: 'In Progress',
    })
  })

  it('applies single and OR project filters using the first matching project (Notion approach)', () => {
    const settings = makeSettings()
    const projects = makeProjects()

    const single = { ...createDefaultFilterState(settings), projects: ['P-1'] }
    expect(deriveTaskDefaultsFromFilter(single, settings, { projects, today, dateFormat })).toEqual({
      project: 'Projects/(P-1) Project 1',
    })

    const orProjects = { ...createDefaultFilterState(settings), projects: ['P-1', 'P-2'] }
    expect(deriveTaskDefaultsFromFilter(orProjects, settings, { projects, today, dateFormat })).toEqual({
      project: 'Projects/(P-1) Project 1',
    })

    const unassignedFirst = { ...createDefaultFilterState(settings), projects: ['__unassigned__', 'P-1'] }
    expect(deriveTaskDefaultsFromFilter(unassignedFirst, settings, { projects, today, dateFormat })).toEqual({
      project: null,
    })

    // Skips an unknown/deleted ticket ID to find the next resolvable project.
    const missingFirst = { ...createDefaultFilterState(settings), projects: ['P-99', 'P-2'] }
    expect(deriveTaskDefaultsFromFilter(missingFirst, settings, { projects, today, dateFormat })).toEqual({
      project: 'Projects/(P-2) Project 2',
    })
  })

  it('applies status, statusGroup, preset, priority, label, and due state filters', () => {
    const settings = makeSettings()
    const filter = {
      ...createDefaultFilterState(settings),
      statuses: ['In Progress', 'Todo'],
      priorities: ['High', 'Low'] as Array<'High' | 'Low'>,
      labels: ['backend', 'frontend'],
      dueStates: ['today', 'upcoming'] as Array<'today' | 'upcoming'>,
    }

    expect(
      deriveTaskDefaultsFromFilter(filter, settings, {
        projects: makeProjects(),
        today,
        dateFormat,
      })
    ).toEqual({
      status: 'In Progress',
      priority: 'High',
      labels: ['backend'],
      due: '[[2026-12-21]]',
    })
  })

  it('prefers a filtered status that also matches statusGroups and preset', () => {
    const settings = makeSettings()
    const filter = {
      ...createDefaultFilterState(settings),
      statuses: ['Backlog', 'In Progress'],
      statusGroups: ['active' as const],
    }
    const defaults = deriveTaskDefaultsFromFilter(filter, settings, {
      preset: 'active',
      today,
      dateFormat,
    })
    expect(defaults.status).toBe('In Progress')
  })

  it('maps due state filters (upcoming, overdue, none) and priority None', () => {
    const settings = makeSettings()
    expect(
      deriveTaskDefaultsFromFilter(
        { ...createDefaultFilterState(settings), dueStates: ['upcoming'], priorities: ['None'] },
        settings,
        { today, dateFormat }
      )
    ).toEqual({
      due: '[[2026-12-22]]',
      priority: null,
    })

    expect(
      deriveTaskDefaultsFromFilter(
        { ...createDefaultFilterState(settings), dueStates: ['overdue'] },
        settings,
        { today, dateFormat }
      )
    ).toEqual({
      due: '[[2026-12-20]]',
    })

    expect(
      deriveTaskDefaultsFromFilter(
        { ...createDefaultFilterState(settings), dueStates: ['none'] },
        settings,
        { today, dateFormat }
      )
    ).toEqual({
      due: null,
    })
  })

  it('maps custom property filters and skips empty/unchecked/unconstructable tokens', () => {
    const settings = makeSettings()
    const filter = {
      ...createDefaultFilterState(settings),
      customFilters: {
        team: ['Core', 'Growth'],
        areas: ['API', 'UI'],
        notes: ['__any__', 'alpha'],
        points: ['5', '8'],
        blocked: ['true'],
        'review-date': ['upcoming'],
        owner: ['Alice', 'Bob'],
        refs: ['Spec A', 'Spec B'],
        spec: ['https://example.com/spec'],
      },
    }

    const defaults = deriveTaskDefaultsFromFilter(filter, settings, { today, dateFormat })
    expect(defaults.extraProperties).toEqual({
      team: 'Core',
      areas: 'API',
      notes: 'alpha',
      points: '5',
      blocked: 'true',
      'review-date': '[[2026-12-22]]',
      owner: '[[Alice]]',
      refs: '[[Spec A]]',
      spec: 'https://example.com/spec',
    })

    const nonWritable = {
      ...createDefaultFilterState(settings),
      customFilters: {
        team: ['__empty__'],
        notes: ['__any__'],
        blocked: ['false'],
        spec: ['Not A Url Title'],
      },
    }
    expect(deriveTaskDefaultsFromFilter(nonWritable, settings, { today, dateFormat }).extraProperties).toBeUndefined()
  })

  it('T-21276: keeps page names with commas or nested links whole', () => {
    for (const key of ['owner', 'refs']) {
      for (const name of ['Dec 28th, 2026', 'Page [[Nested Page]]']) {
        const settings = makeSettings()
        const filter = { ...createDefaultFilterState(settings), customFilters: { [key]: [name] } }
        const defaults = deriveTaskDefaultsFromFilter(filter, settings, { today, dateFormat })
        expect(defaults.extraProperties).toEqual({ [key]: `[[${name}]]` })
      }
    }
  })

  it('produces defaults that satisfy filterTasks for combined OR filters', () => {
    const settings = makeSettings()
    const projects = makeProjects()
    const projectsByLower = new Map(projects.map((p) => [p.lowerName, p]))
    const filter = {
      ...createDefaultFilterState(settings),
      projects: ['P-1', 'P-2'],
      statuses: ['In Progress', 'Todo'],
      priorities: ['High', 'Urgent'] as Array<'High' | 'Urgent'>,
      labels: ['backend', 'frontend'],
      dueStates: ['today', 'upcoming'] as Array<'today' | 'upcoming'>,
      customFilters: {
        team: ['Core', 'Growth'],
        blocked: ['true'],
      },
    }

    const defaults = deriveTaskDefaultsFromFilter(filter, settings, { projects, today, dateFormat })
    const created: TaskRecord = createTaskRecord({
      numericId: 10,
      title: 'Created in filter',
      status: defaults.status ?? 'Todo',
      project: defaults.project ?? null,
      priority: defaults.priority ?? null,
      due: defaults.due ?? null,
      labels: defaults.labels ?? [],
      customProperties: defaults.extraProperties ?? {},
    })

    const visible = filterTasks([created], filter, settings, projectsByLower, today, dateFormat)
    expect(visible.map((t) => t.ticketId)).toEqual(['T-10'])
  })
})

describe('deriveProjectDefaultsFromFilter (T-21313)', () => {
  const settings = makeSettings()
  const derive = (
    filters: Partial<ReturnType<typeof createDefaultProjectFilterState>>,
    preset?: StatusGroupTab
  ) => deriveProjectDefaultsFromFilter({ ...createDefaultProjectFilterState(), ...filters }, settings, { preset })

  it('takes status, priority and the first label from the filters', () => {
    expect(derive({ statuses: ['Active'], priorities: ['Low', 'High'], labels: [' web ', 'api'] })).toEqual({
      status: 'Active',
      priority: 'Low',
      labels: ['web'],
    })
    expect(derive({ priorities: ['None'] })).toEqual({ priority: null })
    expect(derive({}, 'all')).toEqual({})
  })

  it('takes custom properties of projects from the filters', () => {
    const team: CustomPropertyDef = { key: 'team', label: 'Team', type: 'select', appliesTo: 'both', options: [{ value: 'Core' }] }
    const own: CustomPropertyDef = { key: 'size', label: 'Size', type: 'number', appliesTo: 'task' }
    const filters = { ...createDefaultProjectFilterState(), customFilters: { team: ['Core'], size: ['5'] } }
    expect(deriveProjectDefaultsFromFilter(filters, { ...settings, customProperties: [team, own] })).toEqual({
      extraProperties: { team: 'Core' },
    })
  })

  it('takes the status from the tab, also from the default one (T-21328)', () => {
    expect(derive({}, 'closed')).toEqual({ status: getPrimaryStatusForGroup('project', 'closed', settings) })
    expect(derive({}, 'active')).toEqual({ status: 'Planned' })
  })
})

describe('Tasks Hub & Create Modal filter defaults integration (T-21212)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    closeActiveModal()
    closeActivePicker()
    closeActiveStatusPopover()
    closeActiveDatePicker()
    closeActiveHubPopover()
  })

  function buildHubState(
    settings = makeSettings(),
    filterOverrides: Partial<TasksHubState['filter']> = {}
  ): TasksHubState {
    return {
      activePane: 'tasks',
      preset: 'all',
      projectPreset: 'all',
      taskViewMode: 'list',
      projectViewMode: 'list',
      activeViewId: null,
      activeProjectViewId: null,
      filter: {
        ...createDefaultFilterState(settings),
        groupBy: 'statusGroup',
        ...filterOverrides,
      },
      projectFilter: createDefaultProjectFilterState(),
      collapsedGroups: new Set<string>(),
      expandedSubtasks: new Set<string>(),
      selectedTasks: new Set<string>(),
      selectionAnchor: { current: null },
      selectedProjects: new Set<string>(),
      projectSelectionAnchor: { current: null },
      showCompletedProjects: true,
      showSubtasks: true,
      showClosedSubtasks: false,
      searchExpanded: false,
      legacySearch: '',
      legacyMarkerFilter: 'all',
      legacyItems: [],
      legacyLoading: false,
      legacyCount: 0,
    }
  }

  it('applies active project/priority/label filters when quick-adding a task in the In Progress group', async () => {
    const settings = makeSettings()
    const projects = makeProjects()
    const existing = createTaskRecord({
      numericId: 1,
      title: 'Existing task',
      status: 'In Progress',
      project: projects[0].originalName,
      priority: 'High',
      labels: ['backend'],
      customProperties: { team: 'Core' },
    })
    const store = createMockStore({ settings, projects, tasks: [existing] })
    const createTaskSpy = vi.fn(async (input) => ({
      task: createTaskRecord({
        numericId: 2,
        title: input.title,
        status: input.status ?? 'Todo',
        project: input.project ?? null,
        priority: input.priority ?? null,
        labels: input.labels ?? [],
      }),
      titleChanged: false,
    }))
    const ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ createTask: createTaskSpy }, { store }),
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const state = buildHubState(settings, {
      groupBy: 'statusGroup',
      projects: ['P-1', 'P-2'],
      priorities: ['High', 'Low'],
      labels: ['backend', 'frontend'],
      customFilters: { team: ['Core', 'Growth'] },
    })
    renderTasksHub(container, ctx, state)

    const activeGroup = container.querySelector('[data-latm-group-key="statusGroup:active"]') as HTMLElement
    expect(activeGroup).not.toBeNull()
    const quickInput = activeGroup.querySelector('.latm-quick-add-input') as HTMLInputElement
    expect(quickInput).not.toBeNull()

    quickInput.value = 'New filtered task'
    quickInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()

    expect(createTaskSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'New filtered task',
        status: 'TODO',
        project: 'Projects/(P-1) Project 1',
        priority: 'High',
        labels: ['backend'],
        extraProperties: { team: 'Core' },
      })
    )
  })

  it('lets a project group override an OR project filter when quick-adding in Project 2 or No Project', async () => {
    const settings = makeSettings()
    const projects = makeProjects()
    const tasks = [
      createTaskRecord({ numericId: 1, title: 'T1', status: 'Todo', project: projects[0].originalName }),
      createTaskRecord({ numericId: 2, title: 'T2', status: 'Todo', project: projects[1].originalName }),
      createTaskRecord({ numericId: 3, title: 'T3', status: 'Todo', project: null }),
    ]
    const store = createMockStore({ settings, projects, tasks })
    const createTaskSpy = vi.fn(async (input) => ({
      task: createTaskRecord({ numericId: 4, title: input.title, project: input.project ?? null }),
      titleChanged: false,
    }))
    const ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ createTask: createTaskSpy }, { store }),
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const state = buildHubState(settings, {
      groupBy: 'project',
      projects: ['P-1', 'P-2', '__unassigned__'],
    })
    renderTasksHub(container, ctx, state)

    const p2Group = container.querySelector(
      `[data-latm-group-key="${projects[1].lowerName}"]`
    ) as HTMLElement
    const p2Input = p2Group.querySelector('.latm-quick-add-input') as HTMLInputElement
    p2Input.value = 'In project two'
    p2Input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()

    expect(createTaskSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'In project two',
        project: 'Projects/(P-2) Project 2',
      })
    )

    const unassignedGroup = container.querySelector('[data-latm-group-key="__unassigned__"]') as HTMLElement
    const unassignedInput = unassignedGroup.querySelector('.latm-quick-add-input') as HTMLInputElement
    unassignedInput.value = 'No project task'
    unassignedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()

    expect(createTaskSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: 'No project task',
        project: null,
      })
    )
  })

  it('passes active filter defaults from the topbar New Task button and pre-populates the modal', async () => {
    const settings = makeSettings()
    const projects = makeProjects()
    const store = createMockStore({ settings, projects })
    const createTaskSpy = vi.fn(async (input) => ({
      task: createTaskRecord({ numericId: 1, title: input.title }),
      titleChanged: false,
    }))
    const openCreateModalSpy = vi.fn((defaults) => openCreateTaskModal(ctx, defaults))
    const ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ createTask: createTaskSpy }, { store }),
      openCreateTaskModal: openCreateModalSpy,
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const state = buildHubState(settings, {
      projects: ['P-1', 'P-2'],
      priorities: ['High'],
      labels: ['backend'],
      dueStates: ['today'],
      customFilters: {
        team: ['Core'],
        points: ['5'],
        blocked: ['true'],
        spec: ['https://example.com/spec'],
      },
    })
    renderTasksHub(container, ctx, state)

    const newTaskBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('New Task')
    ) as HTMLButtonElement
    expect(newTaskBtn).toBeDefined()
    newTaskBtn.click()

    expect(openCreateModalSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        project: 'Projects/(P-1) Project 1',
        priority: 'High',
        labels: ['backend'],
        extraProperties: {
          team: 'Core',
          points: '5',
          blocked: 'true',
          spec: 'https://example.com/spec',
        },
      })
    )

    // Submit the pre-populated modal without manually touching any property field.
    const titleInput = document.querySelector('.latm-modal input[type="text"]') as HTMLInputElement
    titleInput.value = 'Modal filtered task'
    const submitBtn = Array.from(document.querySelectorAll('.latm-modal button')).find(
      (b) => b.textContent === 'Create Task'
    ) as HTMLButtonElement
    submitBtn.click()
    await tick()

    expect(createTaskSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Modal filtered task',
        project: 'Projects/(P-1) Project 1',
        priority: 'High',
        labels: ['backend'],
        extraProperties: {
          team: 'Core',
          points: '5',
          blocked: 'true',
          spec: 'https://example.com/spec',
        },
      })
    )
  })

  it('keeps an unassigned parent subtask unassigned and does not leak filter project/due/labels onto subtasks', async () => {
    const settings = makeSettings()
    const projects = makeProjects()
    const parent = createTaskRecord({
      numericId: 1,
      title: 'Unassigned parent',
      status: 'In Progress',
      project: null,
      priority: 'High',
      labels: ['backend'],
    })
    const existingChild = createTaskRecord({
      numericId: 2,
      title: 'Existing child',
      status: 'Todo',
      project: null,
      parentTask: parent.originalName,
    })
    const store = createMockStore({ settings, projects, tasks: [parent, existingChild] })
    const createTaskSpy = vi.fn(async (input) => ({
      task: createTaskRecord({ numericId: 3, title: input.title, project: input.project ?? null }),
      titleChanged: false,
    }))
    const ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ createTask: createTaskSpy }, { store }),
    })

    const container = document.createElement('div')
    document.body.appendChild(container)
    const state = buildHubState(settings, {
      groupBy: 'none',
      projects: ['P-1', '__unassigned__'],
      priorities: ['High'],
      labels: ['backend'],
    })
    state.expandedSubtasks.add(parent.lowerName)
    renderTasksHub(container, ctx, state)

    const subInput = container.querySelector(`[data-latm-add-subtask-input="${parent.ticketId}"]`) as HTMLInputElement
    expect(subInput).not.toBeNull()
    subInput.value = 'New subtask'
    subInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()

    expect(createTaskSpy).toHaveBeenCalledWith({
      title: 'New subtask',
      parentTask: parent.originalName,
      project: null,
      status: undefined,
    })
  })

  describe('group header `+` (T-21167)', () => {
    const [project1] = makeProjects()
    const status = 'In Progress'
    const cases = [
      { groupBy: 'project', key: project1.lowerName, expected: { project: project1.originalName } },
      { groupBy: 'project', key: '__unassigned__', expected: { project: null } },
      { groupBy: 'status', key: `status:${status}`, expected: { status } },
      { groupBy: 'statusGroup', key: 'statusGroup:active', expected: { status: 'TODO' } },
      { groupBy: 'priority', key: 'priority:High', expected: { priority: 'High' } },
      { groupBy: 'priority', key: 'priority:None', expected: { priority: null } },
      { groupBy: 'none', key: 'all', expected: {} },
    ] as const
    const variants = cases.flatMap((c) =>
      (['list', 'table'] as const)
        // An ungrouped table has no group header.
        .filter((viewMode) => !(c.groupBy === 'none' && viewMode === 'table'))
        .flatMap((viewMode) => [false, true].map((collapsed) => ({ ...c, viewMode, collapsed })))
    )

    function setup(filter: Partial<TasksHubState['filter']>, patch: Partial<TasksHubState> = {}) {
      const settings = makeSettings()
      const tasks = [
        createTaskRecord({
          numericId: 1,
          title: 'In project',
          status,
          project: project1.originalName,
          priority: 'High',
          labels: ['backend'],
        }),
        createTaskRecord({ numericId: 2, title: 'Standalone', status, project: null, labels: ['backend'] }),
      ]
      const openModal = vi.fn()
      const ctx = createMockUiContext({
        store: createMockStore({ settings, projects: makeProjects(), tasks }),
        openCreateTaskModal: openModal,
      })
      const container = document.createElement('div')
      document.body.appendChild(container)
      renderTasksHub(container, ctx, { ...buildHubState(settings, filter), ...patch })
      const clickPlus = (key: string) => {
        const group = container.querySelector(`[data-latm-group-key="${key}"]`)!
        const plus = group.querySelector<HTMLButtonElement>('.latm-group-header button[title^="Add task to"]')!
        plus.click()
        return group
      }
      return { openModal, clickPlus }
    }

    it.each(variants)(
      'opens the dialog with group and filter defaults ($key, $viewMode, collapsed: $collapsed)',
      ({ groupBy, key, expected, viewMode, collapsed }) => {
        const { openModal, clickPlus } = setup(
          { groupBy, labels: ['backend'] },
          { taskViewMode: viewMode, collapsedGroups: new Set(collapsed ? [key] : []) }
        )
        const group = clickPlus(key)
        const quickInput = group.querySelector('.latm-quick-add-input')
        expect(quickInput === null).toBe(collapsed)

        expect(openModal).toHaveBeenCalledTimes(1)
        expect(openModal).toHaveBeenCalledWith(expect.objectContaining({ labels: ['backend'], ...expected }))
        expect(document.activeElement?.matches('.latm-quick-add-input')).toBe(false)
      }
    )

    it('keeps a filtered status that belongs to the status group', () => {
      const { openModal, clickPlus } = setup({ groupBy: 'statusGroup', statuses: [status] })
      clickPlus('statusGroup:active')
      expect(openModal).toHaveBeenCalledWith(expect.objectContaining({ status }))
    })
  })
})
