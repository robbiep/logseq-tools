// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { readTasksUnfurled, saveTasksUnfurled } from '../data/tasksUnfurl'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { STYLES } from '../styles'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import type { UiContext } from '../ui/context'
import { TASKS_SECTION_MAX_HEIGHT_PX } from '../ui/entityTasksSection'
import { renderGroupedList } from '../ui/groupedList'
import { closeActivePicker } from '../ui/pickers'
import { closeAllPopovers, hasAnyActivePopover, isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { projectViewState as projectState, taskViewState as taskState, wireTasksToggle } from './helpers/headerHarness'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'
import { FakeResizeObserver } from './helpers/resizeObserver'

/**
 * RED-5: the redesigned Tasks (Project) / Subtasks (Task) section of the detail header. Most
 * fixtures are saved expanded (RED-12 `tasksExpanded`; collapsed is the default).
 */

const project = createProjectRecord({ numericId: 1, title: 'Alpha', tasksExpanded: true })
const inProject = { project: project.originalName }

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
  closeActivePicker()
  document.head.innerHTML = ''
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
    expect(q('.latm-tasks-controls')!.lastElementChild!.contains(add)).toBe(true)
    expect(q('.latm-tasks-controls button[aria-label="Add existing task"]')).not.toBeNull()
    add.click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledExactlyOnceWith({
      parentTask: parent.originalName,
      project: project.originalName,
    })
    // Search and Display only while expanded.
    expect(q('[data-latm-tasks-search-btn]') === null).toBe(collapsed)
    expect(q('[data-latm-tasks-display-btn]') === null).toBe(collapsed)
  })

  it.each(['project', 'task'] as const)('shows Search, Filter, Display, then Add on the %s row while expanded', (kind) => {
    const parent = createTaskRecord({ numericId: 10, tasksExpanded: true })
    if (kind === 'project') renderProjectHeader(container, ctxWith([]), project, projectState())
    else renderTaskHeader(container, ctxWith([parent]), parent, taskState())
    const noun = kind === 'project' ? 'tasks' : 'subtasks'
    const buttons = Array.from(q('.latm-tasks-controls')!.querySelectorAll('button'))
    expect(buttons.slice(0, 3).map((b) => b.getAttribute('aria-label'))).toEqual([
      `Search ${noun}`,
      expect.stringContaining(`Filter ${noun}`),
      expect.stringContaining('Display options'),
    ])
    expect(buttons[3].textContent).toBe(kind === 'project' ? 'Add Task' : 'Add Subtask')
  })

  it.each([false, true])(
    'Project split Add Task and link-task chevron work without toggling (collapsed: %s)',
    (collapsed) => {
      const saved = { ...project, tasksExpanded: !collapsed }
      const ctx = ctxWith([], [saved])
      const write = wireTasksToggle(ctx, () => {})
      renderProjectHeader(container, ctx, saved, projectState())
      const addBtn = q<HTMLElement>('.latm-split-btn > .latm-btn')!
      const chevron = q<HTMLElement>('[data-latm-link-task-btn]')!
      const toggle = q<HTMLElement>('[data-latm-tasks-toggle="project"]')!
      expect(container.querySelectorAll('.latm-split-btn')).toHaveLength(1)
      expect(toggle.contains(addBtn)).toBe(false)

      addBtn.click()
      expect(ctx.openCreateTaskModal).toHaveBeenCalledExactlyOnceWith(inProject)
      chevron.click()
      expect(document.querySelector('[data-latm-mount="task-link-picker"]')).not.toBeNull()
      expect(write).not.toHaveBeenCalled()
      expect(toggle.getAttribute('aria-expanded')).toBe(String(!collapsed))

      toggle.click()
      expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lowerName: project.lowerName }), collapsed)
    }
  )

  it('Project progress excludes Canceled tasks and ignores search filters', () => {
    const parent = createTaskRecord({ numericId: 1, ...inProject })
    const tasks = [
      parent,
      createTaskRecord({ numericId: 2, ...inProject, parentTask: parent.originalName }),
      createTaskRecord({ numericId: 3, ...inProject, status: 'Complete' }),
      createTaskRecord({ numericId: 4, ...inProject, status: 'Canceled' }),
      createTaskRecord({ numericId: 6, project: 'Projects/(P-2) Beta' }),
      createTaskRecord({ numericId: 7 }),
    ]
    const state = projectState({ search: 'matches nothing' })
    const ctx = ctxWith(tasks)
    wireTasksToggle(ctx, () => renderProjectHeader(container, ctx, ctx.store.getProject(project.lowerName)!, state))
    renderProjectHeader(container, ctx, project, state)
    expect(q('.latm-tasks-progress-count')?.textContent).toBe('1 / 3')
    expect(q('.latm-tasks-progress')!.getAttribute('title')).toBe('33% completed')
    q('[data-latm-tasks-toggle="project"]')!.click()
    expect(q('[data-latm-tasks-toggle="project"]')!.getAttribute('aria-expanded')).toBe('false')
    expect(q('.latm-tasks-progress-count')?.textContent).toBe('1 / 3')
    expect(q('[data-latm-grouped-list="true"]')).toBeNull()
  })

  it('collapsed Project stays collapsed and updates progress on link, inline create, modal create, and unassign', async () => {
    const fake = createFakeLogseq({
      pages: [
        { name: project.originalName, uuid: 'p1', blocks: ['status:: Backlog'] },
        { name: 'Tasks/(T-1) Ship', uuid: 't1', blocks: ['status:: Todo'] },
        {
          name: 'Tasks/(T-2) Ship sub',
          uuid: 't2',
          blocks: ['status:: Todo\nparent-task:: [[Tasks/(T-1) Ship]]'],
        },
      ],
    })
    const restore = installFakeLogseq(fake)
    try {
      const store = new TaskManagerStore()
      await store.hydrate()
      await store.refreshPages(['Tasks/(T-2) Ship sub'])
      const todoSync = new TodoSyncManager(store)
      const mutations = new EntityMutations(store, todoSync)
      const ctx: UiContext = createMockUiContext({ store, todoSync, mutations })
      const state = projectState()
      const render = () => renderProjectHeader(container, ctx, store.getProject(project.lowerName)!, state)
      store.subscribe(render)
      render()

      const chevron = () => q<HTMLElement>('[data-latm-link-task-btn]')!
      const picker = () => document.querySelector<HTMLElement>('[data-latm-mount="task-link-picker"]')!
      const expectCollapsed = (count: string) => {
        expect(q('[data-latm-tasks-toggle="project"]')!.getAttribute('aria-expanded')).toBe('false')
        expect(q('.latm-tasks-progress-count')?.textContent).toBe(count)
        expect(q('[data-latm-grouped-list="true"]')).toBeNull()
      }
      expectCollapsed('0 / 0')

      chevron().click()
      picker().querySelector<HTMLElement>('[data-latm-link-task="T-1"]')!.click()
      await vi.waitFor(() => expectCollapsed('0 / 2'))

      // The picker stays open for the next change.
      const input = picker().querySelector<HTMLInputElement>('.latm-popover-search')!
      input.value = 'Brand new'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      picker().querySelector<HTMLElement>('[data-latm-create-task]')!.click()
      await vi.waitFor(() => expectCollapsed('0 / 3'))

      const { task: created } = await mutations.createTask({ title: 'From modal', ...inProject })
      expectCollapsed('0 / 4')

      await mutations.updateTaskFields(created.originalName, { project: null })
      expectCollapsed('0 / 3')
    } finally {
      restore()
    }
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

  it('offers Layout, Group, Sort and the subtask toggles on Project pages and applies them live', () => {
    renderProjectHeader(container, ctxWith(tasks), project, projectState())
    expect(rowTickets().sort()).toEqual(['T-1', 'T-3'])

    displayBtn().click()
    const pop = displayPopover()!
    expect(hasAnyActivePopover()).toBe(true)
    expect(displayBtn().getAttribute('aria-expanded')).toBe('true')
    expect(
      Array.from(pop.querySelectorAll('[data-latm-group-opt]')).map((b) => b.textContent)
    ).toEqual(['Status', 'Status Group', 'Priority', 'None'])
    expect(pop.querySelector('[data-latm-sort-opt="name"]')).not.toBeNull()
    expect(pop.querySelector<HTMLInputElement>('[data-latm-show-closed-subtasks]')!.checked).toBe(false)

    pop.querySelector<HTMLElement>('[data-latm-group-opt="priority"]')!.click()
    expect(groupKeys().every((k) => k?.startsWith('priority:'))).toBe(true)
    // Still open, the new choice marked.
    expect(displayPopover()!.querySelector('[data-latm-group-opt].latm-pop-grid-btn-active')!.textContent).toBe(
      'Priority'
    )

    displayPopover()!.querySelector<HTMLElement>('[data-latm-task-layout-opt="table"]')!.click()
    expect(container.querySelectorAll('.latm-table-row')).toHaveLength(2)
    expect(displayPopover()).not.toBeNull()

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
    displayPopover()!.querySelector<HTMLElement>('[data-latm-group-opt="none"]')!.click()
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
    clearEntityHeaderControllers(container)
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

      // The window is resized: it follows the new button (T-21302).
      btnTop = 250
      window.dispatchEvent(new Event('resize'))
      expect(parseFloat(pop.style.top) - firstTop).toBe(150)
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

  it('renders the list once per sort click, without re-rendering the header (RED-CLEAN-4)', () => {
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
    renderProjectHeader(container, ctx, project, state)
    const perRender = listRenders.mock.calls.length
    const header = sectionHeader()
    displayBtn().click()
    for (const sort of ['priority', 'name', 'name']) {
      listRenders.mockClear()
      displayPopover()!.querySelector<HTMLElement>(`[data-latm-sort-opt="${sort}"]`)!.click()
      expect(listRenders).toHaveBeenCalledTimes(perRender)
    }
    expect(sectionHeader()).toBe(header)
    expect(displayPopover()).not.toBeNull()
  })

  it('lists tasks added since the header rendered when only the list refreshes (RED-CLEAN-4)', () => {
    const ctx = ctxWith(tasks)
    renderProjectHeader(container, ctx, project, projectState())
    ctx.store.upsertLocalEntity(createTaskRecord({ numericId: 9, ...inProject, status: 'TODO' }))
    displayBtn().click()
    displayPopover()!.querySelector<HTMLElement>('[data-latm-group-opt="priority"]')!.click()
    expect(rowTickets()).toContain('T-9')
  })

  it('hides closed subtasks on Task pages until Show Closed, keeping the hierarchy and manual order', () => {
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
    // The completed leaf is left out; the completed parent stays as a read-only context row for
    // its open child.
    expect(rowTickets()).toEqual(['T-15', 'T-11', 'T-12', 'T-14'])
    expect(q('[data-latm-task-ticket="T-11"]')!.getAttribute('data-latm-context-row')).toBe('true')
    expect(q('[data-latm-task-ticket="T-12"]')!.hasAttribute('data-latm-context-row')).toBe(false)

    displayBtn().click()
    const chk = displayPopover()!.querySelector<HTMLInputElement>('[data-latm-show-closed-subtasks]')!
    chk.checked = true
    chk.dispatchEvent(new Event('change'))
    expect(rowTickets()).toEqual(['T-15', 'T-11', 'T-12', 'T-13', 'T-14'])
    expect(q('[data-latm-context-row]')).toBeNull()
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
    expect(q<HTMLInputElement>('[data-latm-tasks-search-input]')!.placeholder).toBe('Search tasks...')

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
    expect(q<HTMLInputElement>('[data-latm-tasks-search-input]')!.placeholder).toBe('Search subtasks...')
    typeSearch('beta')
    expect(rowTickets().sort()).toEqual(['T-2', 'T-3'])

    q('[data-latm-tasks-search-input]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(q('[data-latm-tasks-search-row]')).toBeNull()
    expect(state.search).toBe('')
    expect(rowTickets()).toHaveLength(3)
  })
})

describe('quick-add rows (RED-5)', () => {
  it('adds from the group header `+` of a Project list', () => {
    const ctx = ctxWith([createTaskRecord({ numericId: 1, ...inProject, status: 'TODO' })])
    renderProjectHeader(container, ctx, project, projectState())
    q<HTMLButtonElement>('.latm-group-header .latm-icon-btn[title="Add task to TODO"]')!.click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledWith(
      expect.objectContaining({ project: project.originalName, status: 'TODO' })
    )
  })

  it('shows one per group (Tasks Hub)', () => {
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
  const observerOf = (el: Element) => FakeResizeObserver.all.find((o) => o.targets.includes(el))!
  const scrollBox = () => q('[data-latm-tasks-scroll]')!
  const setMetrics = (el: HTMLElement, clientHeight: number, scrollHeight: number) => {
    Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  }

  beforeEach(() => {
    FakeResizeObserver.install()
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
    clearEntityHeaderControllers(container)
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
    clearEntityHeaderControllers(container)
    expect(reopened.disconnected).toBe(true)
  })
})

describe('section CSS (RED-5)', () => {
  it('caps the scroll box, keeps header non-wrapping and bulk bar in-flow, and gates narrow labels before compact', () => {
    const style = document.createElement('style')
    style.textContent = STYLES
    document.head.appendChild(style)
    renderProjectHeader(container, ctxWith([createTaskRecord({ numericId: 1, ...inProject })]), project, projectState())

    const scrollCs = getComputedStyle(q('[data-latm-tasks-scroll]')!)
    expect(scrollCs.overflowY).toBe('auto')
    expect(scrollCs.maxHeight).toBe(`${TASKS_SECTION_MAX_HEIGHT_PX}px`)
    expect(getComputedStyle(sectionHeader()).flexWrap).toBe('nowrap')
    const bulkCs = getComputedStyle(q('.latm-tasks-section > .latm-bulk-bar-host.latm-tasks-bulk-bar-host')!)
    expect(bulkCs.position).toBe('static')
    expect(bulkCs.height).toBe('auto')

    // One container-query ordering check: narrow < 560px hides labels and sits before compact < 350px.
    const narrowAt = STYLES.indexOf('@container latm-entity (width < 560px) {')
    const compactAt = STYLES.indexOf('@container latm-entity (width < 350px) {')
    expect(narrowAt).toBeGreaterThan(STYLES.indexOf('\n.latm-tasks-controls .latm-btn {'))
    expect(narrowAt).toBeLessThan(compactAt)
    expect(STYLES.slice(narrowAt, compactAt)).toMatch(/\.latm-tasks-btn-label\s*\{\s*display:\s*none;/)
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

  it('Select all skips context rows and collapsed subtasks, and only affects its own list (T-21291)', () => {
    const done = createTaskRecord({ numericId: 1, ...inProject, status: 'Complete' })
    const open = createTaskRecord({ numericId: 2, ...inProject, parentTask: done.originalName })
    const parent = createTaskRecord({ numericId: 3, ...inProject })
    const hidden = createTaskRecord({ numericId: 4, ...inProject, parentTask: parent.originalName })
    const ctx = ctxWith([done, open, parent, hidden])
    const state = projectState()
    renderProjectHeader(container, ctx, project, state)
    const other = document.createElement('div')
    document.body.appendChild(other)
    const otherState = projectState()
    renderProjectHeader(other, ctx, project, otherState)
    expect(q('[data-latm-task-ticket="T-1"]')!.hasAttribute('data-latm-context-row')).toBe(true)
    expect(rowTickets()).not.toContain('T-4')

    q<HTMLInputElement>('[data-latm-row-select="T-3"]')!.click()
    q<HTMLButtonElement>('[data-latm-bulk-select-all]')!.click()

    expect([...state.selectedTasks!].sort()).toEqual([open.lowerName, parent.lowerName].sort())
    expect(q('[data-latm-bulk-bar="true"]')?.textContent).toContain('2 selected')
    expect(otherState.selectedTasks?.size ?? 0).toBe(0)
    expect(q('[data-latm-bulk-bar="true"]', other)).toBeNull()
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

    clearEntityHeaderControllers(container)
    move()
    expect(dates.hasAttribute('data-latm-hover-side')).toBe(false)
  })
})

describe('Show all / Show less (T-21242)', () => {
  const GRAPH = 'graph-a'
  const ROW_PX = 40
  const button = (root: ParentNode = container) => q<HTMLButtonElement>('[data-latm-tasks-unfurl]', root)
  const label = (root: ParentNode = container) => button(root)?.textContent ?? null
  const toggle = () => q('[data-latm-tasks-toggle]')!
  const isExpanded = () => q('[data-latm-tasks-scroll]') !== null

  /** A page of `kind` with `count` rows, wired like the app: a section toggle re-renders its header. */
  function setup(kind: 'project' | 'task', { count = 12, tasksExpanded = true } = {}) {
    const parent = createTaskRecord({ numericId: 10, tasksExpanded })
    const proj = createProjectRecord({ numericId: 1, title: 'Alpha', tasksExpanded })
    const rows = Array.from({ length: count }, (_, i) =>
      createTaskRecord({
        numericId: 101 + i,
        title: `Row ${i + 1}`,
        ...(kind === 'project' ? inProject : { parentTask: parent.originalName }),
      })
    )
    const ctx = ctxWith([parent, ...rows], [proj])
    ctx.store.lastHydratedGraphUrl = GRAPH
    const renders = new WeakMap<HTMLElement, () => void>()
    const render = (el: HTMLElement = container) => {
      if (!renders.has(el)) {
        const pState = projectState()
        const tState = taskState()
        renders.set(el, () => {
          if (kind === 'project') renderProjectHeader(el, ctx, ctx.store.getProject(proj.lowerName)!, pState)
          else renderTaskHeader(el, ctx, ctx.store.getTask(parent.lowerName)!, tState)
        })
      }
      renders.get(el)!()
      // The browser reports the new list's first layout.
      FakeResizeObserver.fireAll()
    }
    const write = wireTasksToggle(ctx, render)
    render()
    return { ctx, render, write, ticketId: kind === 'project' ? proj.ticketId : parent.ticketId }
  }

  beforeEach(() => {
    window.localStorage.clear()
    FakeResizeObserver.install()
    // jsdom has no layout: rows are `ROW_PX` high and the scroll box is capped until unfurled.
    const heightOf = (el: Element) =>
      el.isConnected && el.matches('[data-latm-tasks-scroll]') ? el.querySelectorAll('.latm-task-row').length * ROW_PX : 0
    const boxOf = (el: Element) =>
      el.closest('[data-latm-tasks-unfurled]') ? heightOf(el) : Math.min(heightOf(el), TASKS_SECTION_MAX_HEIGHT_PX)
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return heightOf(this)
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return boxOf(this)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return boxOf(this)
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it.each(['project', 'task'] as const)('%s: toggles a long list in place, without writing to the page', (kind) => {
    const { write, ticketId } = setup(kind)
    const row = q('.latm-task-row')
    expect(label()).toBe('Show all 12')

    button()!.focus()
    button()!.click()
    expect(label()).toBe('Show less')
    expect(document.activeElement).toBe(button())
    expect(readTasksUnfurled(document, GRAPH, ticketId)).toBe(true)

    button()!.click()
    expect(label()).toBe('Show all 12')
    expect(readTasksUnfurled(document, GRAPH, ticketId)).toBe(false)
    expect(q('.latm-task-row')).toBe(row)
    expect(write).not.toHaveBeenCalled()
  })

  it.each(['project', 'task'] as const)('%s: has no button when every task fits or while collapsed', (kind) => {
    setup(kind, { count: 5 })
    expect(rowTickets()).toHaveLength(5)
    expect(button()).toBeNull()
    container.textContent = ''
    setup(kind, { tasksExpanded: false })
    expect(button()).toBeNull()
  })

  it('counts and follows the filtered tasks', () => {
    setup('project')
    q('[data-latm-tasks-search-btn]')!.click()
    typeSearch('Row')
    expect(label()).toBe('Show all 12')
    typeSearch('Row 1')
    // Rows 1, 10, 11 and 12 fit the box.
    expect(rowTickets()).toHaveLength(4)
    expect(button()).toBeNull()
    typeSearch('')
    button()!.click()
    typeSearch('Row 1')
    expect(button()).toBeNull()
    typeSearch('')
    expect(label()).toBe('Show less')
  })

  it('counts neither a collapsed group nor context rows', () => {
    const { ctx, render } = setup('project')
    const done = ctx.store.getAllTasks().find((t) => t.ticketId === 'T-101')!
    ctx.store.upsertLocalEntity({ ...done, status: 'Complete' })
    for (let n = 201; n <= 203; n++) {
      ctx.store.upsertLocalEntity(createTaskRecord({ numericId: n, ...inProject, parentTask: done.originalName }))
    }
    render()
    expect(q('[data-latm-task-ticket="T-101"]')!.hasAttribute('data-latm-context-row')).toBe(true)
    // 11 open tasks + 3 subtasks of the completed one.
    expect(label()).toBe('Show all 14')

    q('.latm-group-toggle')!.click()
    FakeResizeObserver.fireAll()
    expect(button()).toBeNull()
  })

  it.each(['project', 'task'] as const)('%s: keeps the state while the section is collapsed', (kind) => {
    setup(kind)
    for (const expected of ['Show less', 'Show all 12']) {
      button()!.click()
      expect(label()).toBe(expected)
      toggle().click()
      expect(isExpanded()).toBe(false)
      expect(button()).toBeNull()
      toggle().click()
      expect(label()).toBe(expected)
    }
  })

  it('is remembered per page and graph, and survives re-renders and remounts', () => {
    const { ctx, render, ticketId } = setup('project')
    button()!.click()
    render()
    expect(label()).toBe('Show less')

    const remount = () => {
      clearEntityHeaderControllers(container)
      container.remove()
      container = document.createElement('div')
      document.body.appendChild(container)
      render(container)
    }
    remount()
    expect(label()).toBe('Show less')
    ctx.store.lastHydratedGraphUrl = 'graph-b'
    remount()
    expect(label()).toBe('Show all 12')
    expect(readTasksUnfurled(document, GRAPH, ticketId)).toBe(true)
  })

  it('reads the saved state of another page rendered into the same container', () => {
    const { ctx } = setup('project')
    button()!.click()
    const isUnfurled = () => q('[data-latm-tasks-section]')!.hasAttribute('data-latm-tasks-unfurled')
    renderTaskHeader(container, ctx, createTaskRecord({ numericId: 11, tasksExpanded: true }), taskState())
    expect(isUnfurled()).toBe(false)
    saveTasksUnfurled(document, GRAPH, 'T-12', true)
    renderTaskHeader(container, ctx, createTaskRecord({ numericId: 12, tasksExpanded: true }), taskState())
    expect(isUnfurled()).toBe(true)
  })

  it('is per view while the page is open twice, also across store updates', () => {
    const { render } = setup('task')
    const sidebar = document.createElement('div')
    document.body.appendChild(sidebar)
    render(sidebar)
    button(sidebar)!.click()
    render()
    render(sidebar)
    expect([label(), label(sidebar)]).toEqual(['Show all 12', 'Show less'])
  })

  it('still works when the state cannot be saved', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const { render } = setup('project')
    button()!.click()
    render()
    expect(label()).toBe('Show less')
  })

  it.each(['project', 'task'] as const)('%s: only Show less brings the section header into view', (kind) => {
    const scrolledTo: Element[] = []
    // jsdom has no `scrollIntoView`.
    const proto = Element.prototype as { scrollIntoView?: () => void }
    proto.scrollIntoView = function (this: Element) {
      scrolledTo.push(this)
    }
    try {
      setup(kind)
      button()!.click()
      expect(label()).toBe('Show less')
      expect(scrolledTo).toEqual([])
      button()!.click()
      expect(scrolledTo).toEqual([sectionHeader()])
    } finally {
      delete proto.scrollIntoView
    }
  })

  it.each(['project', 'task'] as const)('%s: also shows Show less in the header row from 25 tasks', (kind) => {
    const topButton = () => q<HTMLButtonElement>('[data-latm-tasks-unfurl-top]', sectionHeader())
    setup(kind, { count: 24 })
    button()!.click()
    expect(label()).toBe('Show less')
    expect(topButton()).toBeNull()
    button()!.click()

    container.textContent = ''
    const { render, ticketId } = setup(kind, { count: 25 })
    // Compact, there is nothing to show less of.
    expect(topButton()).toBeNull()
    button()!.click()
    expect(topButton()!.textContent).toBe('Show less')
    render()
    expect(topButton()).not.toBeNull()

    // It follows the filtered tasks.
    q('[data-latm-tasks-search-btn]')!.click()
    typeSearch('Row 1')
    expect(topButton()).toBeNull()
    typeSearch('')
    expect(topButton()).not.toBeNull()

    topButton()!.focus()
    topButton()!.click()
    expect(topButton()).toBeNull()
    expect(label()).toBe('Show all 25')
    expect(document.activeElement).toBe(button())
    expect(readTasksUnfurled(document, GRAPH, ticketId)).toBe(false)
  })

  it('keeps the page scroll position when an unfurled list or its header re-renders', () => {
    const page = document.createElement('div')
    page.style.overflowY = 'auto'
    document.body.appendChild(page)
    page.appendChild(container)
    Object.defineProperty(page, 'clientHeight', { value: 400 })
    Object.defineProperty(page, 'scrollHeight', { value: 5000 })
    let scrollTop = 0
    Object.defineProperty(page, 'scrollTop', {
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = v
      },
    })
    const { render } = setup('project')
    q('[data-latm-tasks-search-btn]')!.click()
    button()!.click()
    // The browser clamps the position when the page is measured while its rows are gone.
    const { set } = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!
    vi.spyOn(Node.prototype, 'textContent', 'set').mockImplementation(function (this: Node, value) {
      if (value === '' && this.contains(q('.latm-task-row'))) scrollTop = 0
      set!.call(this, value)
    })

    page.scrollTop = 700
    render()
    expect(page.scrollTop).toBe(700)
    typeSearch('Row 1')
    expect(page.scrollTop).toBe(700)
  })
})
