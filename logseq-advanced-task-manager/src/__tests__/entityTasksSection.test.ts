// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EntityRecord, ProjectRecord, TaskRecord } from '../model/types'
import {
  ENTITY_COMPACT_HEADER_QUERY,
  ENTITY_COMPACT_HEADER_RULES,
  STYLES,
  TASKS_SECTION_NARROW_QUERY,
  TASKS_SECTION_NARROW_RULES,
} from '../styles'
import type { UiContext } from '../ui/context'
import { TASKS_SECTION_MAX_HEIGHT_PX } from '../ui/entityTasksSection'
import { renderGroupedList } from '../ui/groupedList'
import { closeAllPopovers, hasAnyActivePopover, isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import {
  clearProjectHeaderControllers,
  renderProjectHeader,
  type ProjectViewState,
} from '../ui/projectHeader'
import { clearTaskHeaderControllers, renderTaskHeader, type TaskViewState } from '../ui/taskHeader'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

/**
 * RED-5: the redesigned Tasks (Project) / Subtasks (Task) section of the detail header. Most
 * fixtures are saved expanded (RED-12 `tasksExpanded`; collapsed is the default).
 */

const project = createProjectRecord({ numericId: 1, title: 'Alpha', tasksExpanded: true })
const inProject = { project: project.originalName }

function projectState(overrides: Partial<ProjectViewState> = {}): ProjectViewState {
  return {
    search: '',
    groupBy: 'status',
    sortBy: 'custom',
    sortDir: 'asc',
    showCompleted: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    ...overrides,
  }
}

function taskState(overrides: Partial<TaskViewState> = {}): TaskViewState {
  return { expandedSubtasks: new Set(), ...overrides }
}

/**
 * Wires the section toggle like the app: `updateEntityTasksExpanded`'s optimistic store update
 * re-renders the header (here `render`, with the record as cached now).
 */
function wireTasksToggle(ctx: UiContext, render: () => void) {
  const spy = vi.fn(async (entity: EntityRecord, expanded: boolean) => {
    ctx.store.upsertLocalEntity({ ...entity, tasksExpanded: expanded })
    render()
  })
  ctx.mutations.updateEntityTasksExpanded = spy
  return spy
}

function ctxWith(tasks: TaskRecord[], projects: ProjectRecord[] = [project]): UiContext {
  return createMockUiContext({ store: createMockStore({ tasks, projects }) })
}

let container: HTMLElement

beforeEach(() => {
  document.body.innerHTML = ''
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  closeAllPopovers()
  vi.unstubAllGlobals()
})

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = container) =>
  root.querySelector<T>(sel)
const sectionHeader = () => q('.latm-tasks-section-header')!
const rowTickets = () =>
  Array.from(container.querySelectorAll('.latm-task-row')).map((r) => r.getAttribute('data-latm-task-ticket'))
const displayPopover = () => document.querySelector<HTMLElement>('[data-latm-mount="tasks-display-popover"]')
const typeSearch = (value: string) => {
  const input = q<HTMLInputElement>('[data-latm-tasks-search-input]')!
  input.value = value
  input.dispatchEvent(new Event('input'))
}

describe('toggle header: label, progress and count (RED-5)', () => {
  const projectTasks = [
    createTaskRecord({ numericId: 1, ...inProject, status: 'TODO' }),
    createTaskRecord({ numericId: 2, ...inProject, status: 'Complete' }),
    createTaskRecord({ numericId: 3, ...inProject, status: 'In Progress' }),
    createTaskRecord({ numericId: 4, ...inProject, status: 'Complete' }),
  ]

  it('moves the Project progress bar from the identity row to the Tasks toggle', () => {
    renderProjectHeader(container, ctxWith(projectTasks), project, projectState())
    const identity = q('.latm-identity-row')!
    expect(identity.querySelector('.latm-progress-track, .latm-progress-bar-wrap')).toBeNull()
    expect(identity.textContent).not.toContain('completed')

    const toggle = q('[data-latm-tasks-toggle="project"]')!
    expect(toggle.querySelector('.latm-tasks-toggle-label')!.textContent).toBe('Tasks')
    const progress = toggle.querySelector('[data-latm-tasks-progress]')!
    expect(progress.querySelector<HTMLElement>('.latm-progress-fill')!.style.width).toBe('50%')
    expect(progress.querySelector('.latm-tasks-progress-count')!.textContent).toBe('2 / 4')
    // Label, then the bar, then the count to its right.
    expect(Array.from(progress.children).map((el) => el.className)).toEqual([
      'latm-progress-track latm-tasks-progress-track',
      'latm-tasks-progress-count latm-tabular-nums',
    ])
  })

  it('has no task count, Show/Hide verb, "tasks completed" / "done" text or Hub link', () => {
    for (const collapsed of [false, true]) {
      renderProjectHeader(container, ctxWith(projectTasks), { ...project, tasksExpanded: !collapsed }, projectState())
      const text = sectionHeader().textContent!
      expect(text).not.toMatch(/\(\d+\)|Show|Hide|tasks completed|done|Hub/i)
      expect(q('[data-latm-tasks-toggle]')!.textContent).toBe('Tasks2 / 4')
      expect(sectionHeader().querySelector('a')).toBeNull()
    }
  })

  it('renders `▾ Subtasks` + bar + `completed / total` on Task pages, hidden without subtasks', () => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10, ...inProject })
    const subs = [
      createTaskRecord({ numericId: 11, parentTask: parent.originalName, status: 'Complete' }),
      createTaskRecord({ numericId: 12, parentTask: parent.originalName }),
      createTaskRecord({ numericId: 13, parentTask: parent.originalName, status: 'Canceled' }),
    ]
    renderTaskHeader(container, ctxWith([parent, ...subs]), parent, taskState())
    const toggle = q('[data-latm-tasks-toggle="task"]')!
    expect(toggle.textContent).toBe('Subtasks1 / 2')
    expect(sectionHeader().textContent).not.toMatch(/done|Hub|\(\d+\)/i)

    const lonely = createTaskRecord({ numericId: 20 })
    renderTaskHeader(container, ctxWith([lonely]), lonely, taskState())
    expect(q('[data-latm-tasks-toggle="task"]')!.textContent).toBe('Subtasks')
    expect(q('[data-latm-tasks-progress]')).toBeNull()
  })
})

describe('persisted toggle (RED-12)', () => {
  it.each(['project', 'task'] as const)('%s: renders collapsed without a saved state', (kind) => {
    const fresh = createTaskRecord({ numericId: 30 })
    const freshProject = createProjectRecord({ numericId: 2, title: 'Beta' })
    if (kind === 'project') renderProjectHeader(container, ctxWith([], [freshProject]), freshProject, projectState())
    else renderTaskHeader(container, ctxWith([fresh]), fresh, taskState())
    const toggle = q(`[data-latm-tasks-toggle="${kind}"]`)!
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(q('[data-latm-tasks-scroll]')).toBeNull()
    // Add stays visible while collapsed.
    expect(q('.latm-tasks-controls')!.lastElementChild).not.toBeNull()
  })

  it.each(['project', 'task'] as const)('%s: a failed write reports an error toast', async (kind) => {
    const parent = createTaskRecord({ numericId: 31 })
    const store = createMockStore({ tasks: [parent], projects: [project] })
    const ctx = createMockUiContext({
      store,
      mutations: createMockMutations(
        { updateEntityTasksExpanded: async () => Promise.reject(new Error('boom')) },
        { store }
      ),
    })
    if (kind === 'project') renderProjectHeader(container, ctx, project, projectState())
    else renderTaskHeader(container, ctx, parent, taskState())
    q('[data-latm-tasks-toggle]')!.click()
    const noun = kind === 'project' ? 'Tasks' : 'Subtasks'
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining(`Could not save the ${noun} toggle`), 'error')
    )
  })
})

describe('header controls (RED-5)', () => {
  it.each([false, true])('keeps `+ Add Subtask` on Task pages (collapsed: %s)', (collapsed) => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10, ...inProject })
    const ctx = ctxWith([parent])
    renderTaskHeader(container, ctx, { ...parent, tasksExpanded: !collapsed }, taskState())
    const add = q('[data-latm-add-subtask-btn]')!
    expect(add.textContent).toBe('Add Subtask')
    expect(q('.latm-tasks-controls')!.lastElementChild).toBe(add)
    add.click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledExactlyOnceWith({
      parentTask: parent.originalName,
      project: project.originalName,
    })
    // Search and Display only while expanded.
    expect(q('[data-latm-tasks-search-btn]') === null).toBe(collapsed)
    expect(q('[data-latm-tasks-display-btn]') === null).toBe(collapsed)
  })

  it('shows Search, Display, then Add on the Project row while expanded', () => {
    renderProjectHeader(container, ctxWith([]), project, projectState())
    const controls = Array.from(q('.latm-tasks-controls')!.children)
    expect(controls.map((el) => el.matches('[data-latm-tasks-search-btn]'))).toEqual([true, false, false])
    expect(controls[1].matches('[data-latm-tasks-display-btn]')).toBe(true)
    expect(controls[1].textContent).toBe('Display')
    expect(controls[2].className).toBe('latm-split-btn')
    expect(controls[2].textContent).toBe('Add Task')
  })
})

describe('Display popover (RED-5)', () => {
  const tasks = [
    createTaskRecord({ numericId: 1, ...inProject, status: 'TODO', priority: 'High' }),
    createTaskRecord({ numericId: 2, ...inProject, status: 'Complete', priority: 'Low' }),
    createTaskRecord({ numericId: 3, ...inProject, status: 'In Progress', priority: 'High' }),
  ]
  const displayBtn = () => q<HTMLButtonElement>('[data-latm-tasks-display-btn]')!
  const groupKeys = () =>
    Array.from(container.querySelectorAll('.latm-group')).map((g) => g.getAttribute('data-latm-group-key'))

  it('offers Group, Sort and Show Completed on Project pages and applies them live', () => {
    const state = projectState()
    renderProjectHeader(container, ctxWith(tasks), project, state)
    expect(rowTickets().sort()).toEqual(['T-1', 'T-3'])

    displayBtn().click()
    const pop = displayPopover()!
    expect(hasAnyActivePopover()).toBe(true)
    expect(displayBtn().getAttribute('aria-expanded')).toBe('true')
    expect(
      Array.from(pop.querySelectorAll('[data-latm-tasks-group-opt]')).map((b) => b.textContent)
    ).toEqual(['Status', 'Status Group', 'Priority', 'None'])
    expect(pop.querySelector('[data-latm-sort-opt="name"]')).not.toBeNull()
    const showCompleted = pop.querySelector<HTMLInputElement>('[data-latm-tasks-show-completed]')!
    expect(showCompleted.checked).toBe(false)

    pop.querySelector<HTMLElement>('[data-latm-tasks-group-opt="priority"]')!.click()
    expect(state.groupBy).toBe('priority')
    expect(groupKeys().every((k) => k?.startsWith('priority:'))).toBe(true)
    // Still open, the new choice marked.
    expect(displayPopover()!.querySelector('.latm-pop-grid-btn-active')!.textContent).toBe('Priority')

    const chk = displayPopover()!.querySelector<HTMLInputElement>('[data-latm-tasks-show-completed]')!
    chk.checked = true
    chk.dispatchEvent(new Event('change'))
    expect(state.showCompleted).toBe(true)
    expect(rowTickets().sort()).toEqual(['T-1', 'T-2', 'T-3'])

    // A second click on Display closes it.
    displayBtn().click()
    expect(displayPopover()).toBeNull()
    expect(displayBtn().getAttribute('aria-expanded')).toBe('false')
  })

  it('is registered with the popover manager (closeAllPopovers / Esc close it)', () => {
    renderProjectHeader(container, ctxWith(tasks), project, projectState())
    displayBtn().click()
    expect(displayPopover()).not.toBeNull()
    closeAllPopovers()
    expect(displayPopover()).toBeNull()

    displayBtn().click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(displayPopover()).toBeNull()

  })

  it('survives a header re-render, re-anchored, and closes on collapse or unmount', () => {
    const ctx = ctxWith(tasks)
    const state = projectState()
    const toggleWrite = wireTasksToggle(ctx, () =>
      renderProjectHeader(container, ctx, ctx.store.getProject(project.lowerName)!, state)
    )
    renderProjectHeader(container, ctx, project, state)
    displayBtn().click()
    const pop = displayPopover()

    // e.g. a store notify after a sort change re-renders the whole header.
    renderProjectHeader(container, ctx, project, state)
    expect(displayPopover()).toBe(pop)
    expect(displayBtn().getAttribute('aria-expanded')).toBe('true')
    // Its controls drive the re-rendered list.
    displayPopover()!.querySelector<HTMLElement>('[data-latm-tasks-group-opt="none"]')!.click()
    expect(state.groupBy).toBe('none')
    expect(container.querySelector('[data-latm-group-key="all"]')).not.toBeNull()
    displayBtn().click()
    expect(displayPopover()).toBeNull()

    displayBtn().click()
    q('[data-latm-tasks-toggle]')!.click()
    expect(toggleWrite).toHaveBeenLastCalledWith(expect.objectContaining({ lowerName: project.lowerName }), false)
    expect(q('[data-latm-tasks-toggle]')!.getAttribute('aria-expanded')).toBe('false')
    expect(displayPopover()).toBeNull()

    q('[data-latm-tasks-toggle]')!.click()
    displayBtn().click()
    clearProjectHeaderControllers(container)
    expect(displayPopover()).toBeNull()
  })

  /**
   * Like a browser: the Display button has a rect only while it is in the document (a re-rendered
   * header is built detached and attached when its render finishes); everything else is 0×0.
   */
  const mockDisplayBtnRect = (top: () => number) =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.isConnected && this.matches('[data-latm-tasks-display-btn]')
        ? new DOMRect(200, top(), 60, 26)
        : new DOMRect(0, 0, 0, 0)
    })

  it('repositions an open Display popover against the moved button after a re-render', async () => {
    const ctx = ctxWith(tasks)
    const state = projectState()
    let btnTop = 100
    const rect = mockDisplayBtnRect(() => btnTop)
    try {
      renderProjectHeader(container, ctx, project, state)
      displayBtn().click()
      const pop = displayPopover()!
      const firstTop = parseFloat(pop.style.top)

      // e.g. the Properties table expands above the section and pushes the button down.
      btnTop = 400
      renderProjectHeader(container, ctx, project, state)
      await Promise.resolve()
      expect(displayPopover()).toBe(pop)
      expect(parseFloat(pop.style.top) - firstTop).toBe(300)
    } finally {
      rect.mockRestore()
    }
  })

  it('keeps the popover in place on a sort change and marks the sort with the Hub dot', async () => {
    const ctx = ctxWith(tasks)
    const state = projectState()
    const rect = mockDisplayBtnRect(() => 300)
    try {
      renderProjectHeader(container, ctx, project, state)
      const dot = () => displayBtn().querySelector<HTMLElement>('[data-latm-tasks-display-sort-indicator]')!
      expect(dot().style.display).toBe('none')
      expect(displayBtn().classList.contains('latm-hub-icon-action-active')).toBe(false)

      displayBtn().click()
      const pop = displayPopover()!
      const { left, top } = pop.style
      pop.querySelector<HTMLElement>('[data-latm-sort-opt="priority"]')!.click()
      // The dot shows at once, before the store notify re-renders the header.
      expect(dot().style.display).toBe('inline-block')
      expect(displayBtn().getAttribute('aria-label')).toContain('Sort: ')

      // The graph write's store notify re-renders the whole header (detached, then attached).
      renderProjectHeader(container, ctx, project, state)
      await Promise.resolve()
      expect(displayPopover()).toBe(pop)
      expect([pop.style.left, pop.style.top]).toEqual([left, top])
      expect(dot().style.display).toBe('inline-block')
      expect(displayBtn().classList.contains('latm-hub-icon-action-active')).toBe(true)

      pop.querySelector<HTMLElement>('[data-latm-sort-opt="priority"]')!.click()
      expect(dot().style.display).toBe('none')
      expect(displayBtn().classList.contains('latm-hub-icon-action-active')).toBe(false)
    } finally {
      rect.mockRestore()
    }
  })

  it('closes when any other popover opens, even from the keyboard (RED-CLEAN-4)', () => {
    renderProjectHeader(container, ctxWith(tasks), project, projectState())
    displayBtn().click()
    q('[data-latm-header-pill="priority"]')!.click()
    expect(displayPopover()).toBeNull()
    expect(isPopoverOpen(POPOVER_KEYS.picker)).toBe(true)
  })

  it('renders the list once per sort click, whether or not the store re-renders the header (RED-CLEAN-4)', () => {
    const ctx = ctxWith(tasks)
    const state = projectState()
    // Only the list renderer reads `collapsedGroups`, a fixed number of times per render.
    const listRenders = vi.fn()
    const collapsedGroups = state.collapsedGroups
    Object.defineProperty(state, 'collapsedGroups', {
      get: () => {
        listRenders()
        return collapsedGroups
      },
    })
    const render = () => renderProjectHeader(container, ctx, ctx.store.getProject(project.lowerName)!, state)
    render()
    const perRender = listRenders.mock.calls.length
    displayBtn().click()
    const clickSort = (sel: string) => {
      listRenders.mockClear()
      displayPopover()!.querySelector<HTMLElement>(sel)!.click()
      expect(listRenders).toHaveBeenCalledTimes(perRender)
    }

    // No subscriber: the handler refreshes the list itself.
    clickSort('[data-latm-sort-opt="priority"]')
    // Like the app: the graph-state notify re-renders the header, which is the only list render.
    ctx.store.subscribe(render)
    clickSort('[data-latm-sort-opt="name"]')
    expect(state.sortBy).toBe('name')
    clickSort('[data-latm-sort-opt="name"]')
    expect(state.sortBy).toBe('custom')
    expect(displayPopover()).not.toBeNull()
  })

  it('lists tasks added since the header rendered when only the list refreshes (RED-CLEAN-4)', () => {
    const ctx = ctxWith(tasks)
    renderProjectHeader(container, ctx, project, projectState())
    ctx.store.upsertLocalEntity(createTaskRecord({ numericId: 9, ...inProject, status: 'TODO' }))
    displayBtn().click()
    displayPopover()!.querySelector<HTMLElement>('[data-latm-tasks-group-opt="priority"]')!.click()
    expect(rowTickets()).toContain('T-9')
  })

  it('shows no sort dot on Task pages (Display has no sort there)', () => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10 })
    const child = createTaskRecord({ numericId: 11, parentTask: parent.originalName })
    renderTaskHeader(container, ctxWith([parent, child]), parent, taskState())
    expect(displayBtn().querySelector<HTMLElement>('[data-latm-tasks-display-sort-indicator]')!.style.display).toBe(
      'none'
    )
  })

  it('offers only Show Completed on Task pages, keeping the hierarchy and manual order', () => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10 })
    const doneParent = createTaskRecord({
      numericId: 11,
      parentTask: parent.originalName,
      status: 'Complete',
      order: 'a0',
    })
    const openChild = createTaskRecord({ numericId: 12, parentTask: doneParent.originalName, order: 'a0' })
    const doneLeaf = createTaskRecord({
      numericId: 13,
      parentTask: parent.originalName,
      status: 'Complete',
      order: 'a1',
    })
    const last = createTaskRecord({ numericId: 14, parentTask: parent.originalName, order: 'a2' })
    const first = createTaskRecord({ numericId: 15, parentTask: parent.originalName, order: 'Zz' })
    const state = taskState({ expandedSubtasks: new Set([doneParent.lowerName]) })
    renderTaskHeader(
      container,
      ctxWith([parent, last, doneLeaf, openChild, doneParent, first]),
      parent,
      state
    )
    // Shown by default (as before RED-5), in manual order, nested.
    expect(rowTickets()).toEqual(['T-15', 'T-11', 'T-12', 'T-13', 'T-14'])

    displayBtn().click()
    const pop = displayPopover()!
    expect(pop.querySelector('[data-latm-tasks-group-opt]')).toBeNull()
    expect(pop.querySelector('[data-latm-sort-opt]')).toBeNull()
    const chk = pop.querySelector<HTMLInputElement>('[data-latm-tasks-show-completed]')!
    expect(chk.checked).toBe(true)
    chk.checked = false
    chk.dispatchEvent(new Event('change'))

    expect(state.showCompleted).toBe(false)
    // The completed leaf goes; the completed parent stays as a read-only context row for its
    // open child.
    expect(rowTickets()).toEqual(['T-15', 'T-11', 'T-12', 'T-14'])
    expect(q('[data-latm-task-ticket="T-11"]')!.getAttribute('data-latm-context-row')).toBe('true')
    expect(q('[data-latm-task-ticket="T-12"]')!.hasAttribute('data-latm-context-row')).toBe(false)
  })
})

describe('Search filter row (RED-5)', () => {
  const tasks = [
    createTaskRecord({ numericId: 1, ...inProject, title: 'Write docs' }),
    createTaskRecord({ numericId: 2, ...inProject, title: 'Ship beta' }),
    createTaskRecord({ numericId: 3, ...inProject, title: 'Beta feedback' }),
  ]
  const searchBtn = () => q<HTMLButtonElement>('[data-latm-tasks-search-btn]')!

  it('filters Project tasks live; Clear and closing reset the search', () => {
    const state = projectState()
    renderProjectHeader(container, ctxWith(tasks), project, state)
    expect(q('[data-latm-tasks-search-row]')).toBeNull()

    searchBtn().click()
    const row = q('[data-latm-tasks-search-row]')!
    // Directly below the header, above the list.
    expect(row.previousElementSibling).toBe(sectionHeader())
    expect(document.activeElement).toBe(q('[data-latm-tasks-search-input]'))
    expect(searchBtn().getAttribute('aria-pressed')).toBe('true')
    expect(q<HTMLInputElement>('[data-latm-tasks-search-input]')!.placeholder).toBe('Filter tasks...')

    typeSearch('beta')
    expect(state.search).toBe('beta')
    expect(rowTickets().sort()).toEqual(['T-2', 'T-3'])
    const clear = q<HTMLButtonElement>('[data-latm-tasks-search-clear]')!
    expect(clear.hidden).toBe(false)
    clear.click()
    expect(state.search).toBe('')
    expect(rowTickets()).toHaveLength(3)
    expect(clear.hidden).toBe(true)

    typeSearch('docs')
    expect(rowTickets()).toEqual(['T-1'])
    // A re-render keeps the open row and its query.
    renderProjectHeader(container, ctxWith(tasks), project, state)
    expect(q<HTMLInputElement>('[data-latm-tasks-search-input]')!.value).toBe('docs')
    expect(rowTickets()).toEqual(['T-1'])

    searchBtn().click()
    expect(q('[data-latm-tasks-search-row]')).toBeNull()
    expect(state.search).toBe('')
    expect(state.searchOpen).toBe(false)
    expect(rowTickets()).toHaveLength(3)
  })

  it('filters Task subtasks live and closes on Escape', () => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10 })
    const subs = tasks.map((t) => ({ ...t, project: null, parentTask: parent.originalName }))
    const state = taskState()
    renderTaskHeader(container, ctxWith([parent, ...subs]), parent, state)
    searchBtn().click()
    expect(q<HTMLInputElement>('[data-latm-tasks-search-input]')!.placeholder).toBe('Filter subtasks...')
    typeSearch('beta')
    expect(rowTickets().sort()).toEqual(['T-2', 'T-3'])

    q('[data-latm-tasks-search-input]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(q('[data-latm-tasks-search-row]')).toBeNull()
    expect(state.search).toBe('')
    expect(rowTickets()).toHaveLength(3)
  })
})

describe('quick-add rows (RED-5)', () => {
  it('omits footer rows in embedded Project lists but keeps the group header `+`', () => {
    const ctx = ctxWith([createTaskRecord({ numericId: 1, ...inProject, status: 'TODO' })])
    renderProjectHeader(container, ctx, project, projectState())
    expect(container.querySelector('.latm-group')).not.toBeNull()
    expect(container.querySelector('.latm-quick-add-row')).toBeNull()
    const plus = q<HTMLButtonElement>('.latm-group-header .latm-icon-btn[title="Add task to TODO"]')!
    plus.click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledWith(
      expect.objectContaining({ project: project.originalName, status: 'TODO' })
    )
  })

  it('omits the footer and expanded `Add subtask...` rows in embedded Task lists', () => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10 })
    const sub = createTaskRecord({ numericId: 11, parentTask: parent.originalName })
    const subSub = createTaskRecord({ numericId: 12, parentTask: sub.originalName })
    renderTaskHeader(
      container,
      ctxWith([parent, sub, subSub]),
      parent,
      taskState({ expandedSubtasks: new Set([sub.lowerName]) })
    )
    expect(rowTickets()).toEqual(['T-11', 'T-12'])
    expect(container.querySelector('.latm-quick-add-row')).toBeNull()
  })

  it('keeps them by default (Tasks Hub)', () => {
    const task = createTaskRecord({ numericId: 1 })
    const ctx = ctxWith([task])
    renderGroupedList(container, ctx, {
      groupBy: 'none',
      tasks: [task],
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    })
    expect(container.querySelectorAll('.latm-group-body > .latm-quick-add-row')).toHaveLength(1)
  })
})

describe('height-capped list with scroll shadows (RED-5)', () => {
  /** Records every ResizeObserver so the scroll box's can be checked for observe / disconnect. */
  class FakeResizeObserver {
    static all: FakeResizeObserver[] = []
    targets: Element[] = []
    disconnected = false
    constructor(readonly cb: () => void) {
      FakeResizeObserver.all.push(this)
    }
    observe(el: Element) {
      this.targets.push(el)
    }
    unobserve() {}
    disconnect() {
      this.disconnected = true
    }
  }
  const observerOf = (el: Element) => FakeResizeObserver.all.find((o) => o.targets.includes(el))!
  const scrollBox = () => q('[data-latm-tasks-scroll]')!
  const setMetrics = (el: HTMLElement, clientHeight: number, scrollHeight: number) => {
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  }

  beforeEach(() => {
    FakeResizeObserver.all = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  })

  it.each(['project', 'task'] as const)('wraps the %s list in a scroll box with edge shadows', (kind) => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10 })
    const sub = createTaskRecord({ numericId: 11, parentTask: parent.originalName, ...inProject })
    const ctx = ctxWith([parent, sub])
    if (kind === 'project') renderProjectHeader(container, ctx, project, projectState())
    else renderTaskHeader(container, ctx, parent, taskState())

    const box = scrollBox()
    expect(box.classList.contains('latm-tasks-scroll')).toBe(true)
    expect(box.classList.contains('latm-scroll-shadows')).toBe(true)
    const list = box.querySelector('[data-latm-grouped-list="true"]')!
    expect(list.parentElement).toBe(box)
    // Observes the box and the list itself (its own re-renders change the scroll height).
    expect(observerOf(box).targets).toEqual([box, list])

    setMetrics(box, 300, 900)
    box.dispatchEvent(new Event('scroll'))
    expect(box.hasAttribute('data-latm-scroll-down')).toBe(true)
    expect(box.hasAttribute('data-latm-scroll-up')).toBe(false)
    box.scrollTop = 600
    box.dispatchEvent(new Event('scroll'))
    expect(box.hasAttribute('data-latm-scroll-up')).toBe(true)
    expect(box.hasAttribute('data-latm-scroll-down')).toBe(false)
  })

  it('unbinds the old shadows on re-render and the last ones on unmount', () => {
    const ctx = ctxWith([createTaskRecord({ numericId: 1, ...inProject })])
    const state = projectState()
    renderProjectHeader(container, ctx, project, state)
    const oldBox = scrollBox()
    const oldObserver = observerOf(oldBox)

    renderProjectHeader(container, ctx, project, state)
    const newBox = scrollBox()
    expect(newBox).not.toBe(oldBox)
    expect(oldObserver.disconnected).toBe(true)
    // The old box no longer listens to scrolls.
    setMetrics(oldBox, 100, 500)
    oldBox.dispatchEvent(new Event('scroll'))
    expect(oldBox.hasAttribute('data-latm-scroll-down')).toBe(false)

    const newObserver = observerOf(newBox)
    expect(newObserver.disconnected).toBe(false)
    clearProjectHeaderControllers(container)
    expect(newObserver.disconnected).toBe(true)
  })

  it('drops the scroll box while collapsed (Task page) and unbinds it on unmount', () => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10 })
    const ctx = ctxWith([parent, createTaskRecord({ numericId: 11, parentTask: parent.originalName })])
    const state = taskState()
    wireTasksToggle(ctx, () => renderTaskHeader(container, ctx, ctx.store.getTask(parent.lowerName)!, state))
    renderTaskHeader(container, ctx, parent, state)
    const observer = observerOf(scrollBox())
    q('[data-latm-tasks-toggle]')!.click()
    expect(ctx.store.getTask(parent.lowerName)!.tasksExpanded).toBe(false)
    expect(q('[data-latm-tasks-scroll]')).toBeNull()
    expect(observer.disconnected).toBe(true)

    q('[data-latm-tasks-toggle]')!.click()
    const reopened = observerOf(scrollBox())
    clearTaskHeaderControllers(container)
    expect(reopened.disconnected).toBe(true)
  })
})

describe('section CSS (RED-5)', () => {
  const rule = (selector: string, css = STYLES) => {
    const start = css.indexOf(`\n${selector} {`)
    expect(start, selector).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf('}', start))
  }

  /** Selector specificity as [ids, classes/attributes/pseudo-classes, types] (no :is/:not here). */
  const specificity = (selector: string) => [
    (selector.match(/#[\w-]+/g) ?? []).length,
    (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length,
    (selector.match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length,
  ]
  const outranks = (a: string, b: string) => {
    const [sa, sb] = [specificity(a), specificity(b)]
    const i = sa.findIndex((n, k) => n !== sb[k])
    return i >= 0 ? sa[i] > sb[i] : STYLES.indexOf(`\n${a} {`) > STYLES.indexOf(`\n${b} {`)
  }

  it('caps the expanded list height and keeps it scrollable, also while dragging', () => {
    const scroll = '.latm-subtasks-list-shell.latm-tasks-scroll'
    expect(rule(scroll)).toContain(`max-height: ${TASKS_SECTION_MAX_HEIGHT_PX}px;`)
    expect(rule(scroll)).toContain('overflow-y: auto;')
    // No gray track column inside the rounded box (Logseq's :root track color is overridden).
    expect(rule(scroll)).toMatch(/scrollbar-color: .+ transparent;/)
    // The shell's own `overflow: clip` must not win over the scroll box (it once did: no scrollbar).
    expect(rule('.latm-subtasks-list-shell')).toContain('overflow: clip;')
    expect(outranks(scroll, '.latm-subtasks-list-shell')).toBe(true)
    expect(STYLES).not.toContain('\n.latm-tasks-scroll {')
    const dragging = '.latm-dragging-active .latm-subtasks-list-shell.latm-tasks-scroll'
    expect(rule(dragging)).toContain('overflow-y: auto;')
    expect(outranks(dragging, '.latm-dragging-active .latm-subtasks-list-shell')).toBe(true)
  })

  it('sizes the shared Hub / Tasks section sort dot at 5px', () => {
    const dot = rule('.latm-icon-action-dot')
    expect(dot).toContain('width: 5px;')
    expect(dot).toContain('height: 5px;')
  })

  it('uses the shared 12.5px control text size for Search/Display and a 11px count', () => {
    expect(rule('.latm-btn')).toContain('font-size: 12.5px;')
    expect(rule('.latm-tasks-ctl')).toContain('font-size: 12.5px;')
    expect(rule('.latm-tasks-progress-count')).toContain('font-size: 11px;')
  })

  it('shrinks the progress track, never the count, when the row runs out of room', () => {
    const track = rule('.latm-tasks-progress .latm-tasks-progress-track')
    expect(track).toContain('flex: 0 1 80px;')
    expect(track).toContain('min-width: 0;')
    const count = rule('.latm-tasks-progress-count')
    expect(count).toContain('flex-shrink: 0;')
    expect(count).toContain('white-space: nowrap;')
    expect(count).not.toContain('text-overflow')
  })

  it('never wraps the header row; below 560px drops button labels, compact narrows the track', () => {
    expect(rule('.latm-tasks-section-header')).toContain('flex-wrap: nowrap;')
    expect(rule('.latm-tasks-toggle')).toContain('white-space: nowrap;')
    expect(rule('.latm-tasks-controls')).toContain('flex-shrink: 0;')
    expect(TASKS_SECTION_NARROW_QUERY).toBe('@container latm-entity (max-width: 559.98px)')
    expect(rule('.latm-tasks-btn-label', TASKS_SECTION_NARROW_RULES)).toContain('display: none;')
    // The narrow track belongs to the compact header (below 350px), not the 560px query.
    expect(TASKS_SECTION_NARROW_RULES).not.toContain('latm-tasks-progress-track')
    expect(
      rule('.latm-tasks-progress .latm-tasks-progress-track', ENTITY_COMPACT_HEADER_RULES)
    ).toContain('flex-basis: 44px;')
    // Emitted after the base rules it overrides (same specificity) and before the compact query.
    const narrowAt = STYLES.indexOf(`${TASKS_SECTION_NARROW_QUERY} {`)
    expect(narrowAt).toBeGreaterThan(STYLES.indexOf('\n.latm-tasks-controls .latm-btn {'))
    expect(narrowAt).toBeLessThan(STYLES.indexOf(`${ENTITY_COMPACT_HEADER_QUERY} {`))
  })
})

describe('RED-CLEAN-2 selection parity, bulk bar clipping, and scroll/search preservation', () => {
  it('gives Project Tasks selection parity: row-click selection and outside-click dismissal', () => {
    const tasks = [
      createTaskRecord({ numericId: 1, ...inProject, title: 'One' }),
      createTaskRecord({ numericId: 2, ...inProject, title: 'Two' }),
    ]
    const state = projectState()
    renderProjectHeader(container, ctxWith(tasks), project, state)

    // Select T-1 via checkbox.
    const chk1 = q<HTMLInputElement>('[data-latm-row-select="T-1"]')!
    chk1.click()
    expect(state.selectedTasks?.has(tasks[0].lowerName)).toBe(true)
    expect(q('[data-latm-bulk-bar="true"]')?.textContent).toContain('1 selected')

    // While selecting, clicking row T-2's title adds T-2 instead of opening inline edit.
    const row2Title = q('[data-latm-task-ticket="T-2"] .latm-row-title-area')!
    row2Title.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(state.selectedTasks?.has(tasks[1].lowerName)).toBe(true)
    expect(q('[data-latm-bulk-bar="true"]')?.textContent).toContain('2 selected')

    // Clicking a bulk bar control (mounted outside the list) must keep selection alive.
    const statusBulkBtn = q<HTMLButtonElement>('[data-latm-bulk-action="status"]')!
    statusBulkBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    statusBulkBtn.click()
    expect(state.selectedTasks?.size).toBe(2)
    expect(q('[data-latm-bulk-bar="true"]')).not.toBeNull()
    closeAllPopovers()

    // Clicking outside the list dismisses selection (matches Task Subtasks & Tasks Hub).
    const outside = document.createElement('div')
    document.body.appendChild(outside)
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(state.selectedTasks?.size).toBe(0)
    expect(q('[data-latm-bulk-bar="true"]')).toBeNull()
  })

  it.each(['project', 'task'] as const)(
    '%s: mounts the bulk bar above .latm-tasks-scroll so a 1-row list never clips or obscures the row',
    (kind) => {
      const parent = createTaskRecord({ tasksExpanded: true, numericId: 10, ...inProject })
      const single = createTaskRecord({
        numericId: 11,
        title: 'Only row',
        ...(kind === 'project' ? inProject : { parentTask: parent.originalName }),
      })
      const ctx = ctxWith(kind === 'project' ? [single] : [parent, single])
      if (kind === 'project') renderProjectHeader(container, ctx, project, projectState())
      else renderTaskHeader(container, ctx, parent, taskState())

      const scrollBox = q('[data-latm-tasks-scroll]')!
      const bulkHost = q<HTMLElement>('.latm-tasks-section > .latm-bulk-bar-host.latm-tasks-bulk-bar-host')!
      expect(bulkHost).not.toBeNull()
      expect(scrollBox.contains(bulkHost)).toBe(false)
      expect(bulkHost.nextElementSibling).toBe(scrollBox)
      expect(bulkHost.style.display).toBe('none')

      q<HTMLInputElement>('[data-latm-row-select="T-11"]')!.click()
      expect(bulkHost.style.display).toBe('flex')
      expect(bulkHost.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('1 selected')
      // No zero-height floating bulk bar inside the scroll container covering the single row.
      expect(scrollBox.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()
      expect(scrollBox.querySelector('[data-latm-task-ticket="T-11"]')).not.toBeNull()

      // Filtering to 0 matches clears and hides the external bulk bar cleanly.
      q<HTMLButtonElement>('[data-latm-tasks-search-btn]')!.click()
      typeSearch('no-such-task')
      expect(bulkHost.style.display).toBe('none')
      expect(bulkHost.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()
    }
  )

  it('styles the detail-page bulk bar host in-flow (height: auto, position: static) above the scroll box', () => {
    const start = STYLES.indexOf('\n.latm-tasks-section > .latm-bulk-bar-host.latm-tasks-bulk-bar-host {')
    expect(start).toBeGreaterThanOrEqual(0)
    const rule = STYLES.slice(start, STYLES.indexOf('}', start))
    expect(rule).toContain('position: static;')
    expect(rule).toContain('height: auto;')
    expect(rule).toContain('block-size: auto;')
  })

  it.each(['project', 'task'] as const)(
    '%s: preserves [data-latm-tasks-scroll] scrollTop and edge shadows across header re-renders',
    (kind) => {
      const parent = createTaskRecord({ tasksExpanded: true, numericId: 10, ...inProject })
      const children = Array.from({ length: 12 }, (_, i) =>
        createTaskRecord({
          numericId: 20 + i,
          title: `Task ${i}`,
          ...(kind === 'project' ? inProject : { parentTask: parent.originalName }),
        })
      )
      const ctx = ctxWith(kind === 'project' ? children : [parent, ...children])
      const pState = projectState()
      const tState = taskState()
      const render = () => {
        if (kind === 'project') renderProjectHeader(container, ctx, project, pState)
        else renderTaskHeader(container, ctx, parent, tState)
      }

      render()
      const firstBox = q('[data-latm-tasks-scroll]')!
      firstBox.scrollTop = 145

      // Simulate a store-triggered header re-render after editing a task.
      render()
      const rebuiltBox = q('[data-latm-tasks-scroll]')!
      expect(rebuiltBox).not.toBe(firstBox)
      expect(rebuiltBox.scrollTop).toBe(145)
      expect(rebuiltBox.hasAttribute('data-latm-scroll-up')).toBe(true)
    }
  )

  it.each(['project', 'task'] as const)(
    '%s: preserves active search input focus and cursor selection across header re-renders',
    (kind) => {
      const parent = createTaskRecord({ tasksExpanded: true, numericId: 10, ...inProject })
      const child = createTaskRecord({
        numericId: 11,
        title: 'Beta docs',
        ...(kind === 'project' ? inProject : { parentTask: parent.originalName }),
      })
      const ctx = ctxWith(kind === 'project' ? [child] : [parent, child])
      const pState = projectState()
      const tState = taskState()
      const render = () => {
        if (kind === 'project') renderProjectHeader(container, ctx, project, pState)
        else renderTaskHeader(container, ctx, parent, tState)
      }

      render()
      q<HTMLButtonElement>('[data-latm-tasks-search-btn]')!.click()
      typeSearch('beta')
      const firstInput = q<HTMLInputElement>('[data-latm-tasks-search-input]')!
      firstInput.focus()
      firstInput.setSelectionRange(1, 3)

      // Store update re-renders the header while typing in the search input.
      render()
      const rebuiltInput = q<HTMLInputElement>('[data-latm-tasks-search-input]')!
      expect(rebuiltInput).not.toBe(firstInput)
      expect(document.activeElement).toBe(rebuiltInput)
      expect(rebuiltInput.value).toBe('beta')
      expect(rebuiltInput.selectionStart).toBe(1)
      expect(rebuiltInput.selectionEnd).toBe(3)

      // When search input is NOT focused, a re-render must not steal focus back to it.
      rebuiltInput.blur()
      expect(document.activeElement).not.toBe(rebuiltInput)
      render()
      expect(document.activeElement).not.toBe(q('[data-latm-tasks-search-input]'))
    }
  )

  it('does not leak scrollTop or search focus when rendering a different entity into the same container', () => {
    const otherProject = createProjectRecord({ numericId: 2, title: 'Beta', tasksExpanded: true })
    const tasks = [
      createTaskRecord({ numericId: 1, ...inProject, title: 'One' }),
      createTaskRecord({ numericId: 2, project: otherProject.originalName, title: 'Two' }),
    ]
    const ctx = ctxWith(tasks, [project, otherProject])
    const state1 = projectState()
    renderProjectHeader(container, ctx, project, state1)
    q('[data-latm-tasks-scroll]')!.scrollTop = 120
    q<HTMLButtonElement>('[data-latm-tasks-search-btn]')!.click()
    q<HTMLInputElement>('[data-latm-tasks-search-input]')!.focus()

    renderProjectHeader(container, ctx, otherProject, projectState({ searchOpen: true }))
    expect(q('[data-latm-tasks-scroll]')!.scrollTop).toBe(0)
    expect(document.activeElement).not.toBe(q('[data-latm-tasks-search-input]'))
  })
})

describe('list teardown (RED-CLEAN-5)', () => {
  it.each(['project', 'task'] as const)('%s: clearing the header releases the list and its hover tracking', (kind) => {
    const parent = createTaskRecord({ tasksExpanded: true, numericId: 10, ...inProject, due: '2026-01-04' })
    const sub = createTaskRecord({ numericId: 11, parentTask: parent.originalName, due: '2026-01-05' })
    const ctx = ctxWith([parent, sub])
    if (kind === 'project') renderProjectHeader(container, ctx, project, projectState())
    else renderTaskHeader(container, ctx, parent, taskState())
    const list = q('[data-latm-grouped-list="true"]')!
    const dates = q('button.latm-date-range [data-latm-date-side="second"]', list)!.closest<HTMLElement>('button')!
    dates.getBoundingClientRect = () => ({ left: 0, width: 100 }) as DOMRect
    const move = () => dates.dispatchEvent(new MouseEvent('mousemove', { clientX: 90, bubbles: true }))
    move()
    expect(dates.getAttribute('data-latm-hover-side')).toBe('second')
    dates.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    expect(dates.hasAttribute('data-latm-hover-side')).toBe(false)

    if (kind === 'project') clearProjectHeaderControllers(container)
    else clearTaskHeaderControllers(container)
    move()
    expect(dates.hasAttribute('data-latm-hover-side')).toBe(false)
  })
})
