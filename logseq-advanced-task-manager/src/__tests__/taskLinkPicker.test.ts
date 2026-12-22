// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { getLinkableSubtasks, getLinkableTasks, matchLinkableTasks } from '../model/query'
import type { TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { TASK_LINK_PICKER_CHUNK } from '../ui/taskLinkPicker'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const alpha = createProjectRecord({ numericId: 1, title: 'Alpha' })
const beta = createProjectRecord({ numericId: 2, title: 'Beta' })

const viewState = (): ProjectViewState => ({
  search: '',
  groupBy: 'status',
  sortBy: 'custom',
  sortDir: 'asc',
  showCompleted: false,
  collapsedGroups: new Set(),
  expandedSubtasks: new Set(),
})

const picker = () => document.querySelector<HTMLElement>('[data-latm-mount="task-link-picker"]')
const rows = () => Array.from(picker()!.querySelectorAll<HTMLElement>('[data-latm-link-task]'))
const rowIds = () => rows().map((r) => r.dataset.latmLinkTask)
const createRow = () => picker()!.querySelector<HTMLElement>('[data-latm-create-task]')!
const createRowHidden = () => createRow().parentElement!.hidden
const searchInput = () => picker()!.querySelector<HTMLInputElement>('.latm-popover-search')!
const chevron = () => document.querySelector<HTMLElement>('[data-latm-link-task-btn]')!
const type = (text: string) => {
  searchInput().value = text
  searchInput().dispatchEvent(new Event('input', { bubbles: true }))
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

describe('linkable task helpers (U-25)', () => {
  const ids = (tasks: TaskRecord[]) => tasks.map((t) => t.ticketId)

  it('excludes the project\'s own tasks, also under a stale name; open tasks lead, newest first', () => {
    const tasks = [
      createTaskRecord({ numericId: 1, status: 'Done' }),
      createTaskRecord({ numericId: 2 }),
      createTaskRecord({ numericId: 3, project: alpha.originalName }),
      createTaskRecord({ numericId: 4, project: 'Projects/(P-1) Old name' }),
      createTaskRecord({ numericId: 5, project: beta.originalName }),
    ]
    const byLower = new Map([alpha, beta].map((p) => [p.lowerName, p]))
    expect(ids(getLinkableTasks(tasks, 'P-1', DEFAULT_SETTINGS, byLower))).toEqual(['T-5', 'T-2', 'T-1'])
  })

  it('for a parent task: excludes itself, its ancestors (also under stale names) and direct subtasks', () => {
    const parent = createTaskRecord({ numericId: 3, title: 'Parent', parentTask: 'Tasks/(T-2) Old name' })
    const tasks = [
      createTaskRecord({ numericId: 1, title: 'Grandparent' }),
      createTaskRecord({ numericId: 2, title: 'Middle', parentTask: 'Tasks/(T-1) Grandparent' }),
      parent,
      createTaskRecord({ numericId: 4, title: 'Child', parentTask: 'tasks/(t-3) parent' }),
      createTaskRecord({ numericId: 5, title: 'Grandchild', parentTask: 'Tasks/(T-4) Child' }),
      createTaskRecord({ numericId: 6, title: 'Sibling', parentTask: 'Tasks/(T-2) Middle' }),
      createTaskRecord({ numericId: 7, title: 'Closed', status: 'Complete' }),
      // Missing from the Subtasks list, so it is offered again: picking it repairs its link.
      createTaskRecord({ numericId: 8, title: 'Stale child', parentTask: 'Tasks/(T-3) Old name' }),
    ]
    expect(ids(getLinkableSubtasks(tasks, parent, DEFAULT_SETTINGS))).toEqual(['T-8', 'T-6', 'T-5', 'T-7'])
  })

  it('for a parent task in a hand-edited parent loop: terminates and excludes the loop', () => {
    const a = createTaskRecord({ numericId: 1, title: 'A', parentTask: 'Tasks/(T-2) B' })
    const b = createTaskRecord({ numericId: 2, title: 'B', parentTask: 'Tasks/(T-1) A' })
    expect(getLinkableSubtasks([a, b], a, DEFAULT_SETTINGS)).toEqual([])
  })

  it('matches ticket ID or title case-insensitively, exact ticket ID first', () => {
    const tasks = [
      createTaskRecord({ numericId: 12, title: 'Write docs' }),
      createTaskRecord({ numericId: 1, title: 'Fix login' }),
    ]
    expect(ids(matchLinkableTasks(tasks, ''))).toEqual(['T-12', 'T-1'])
    expect(ids(matchLinkableTasks(tasks, 't-1'))).toEqual(['T-1', 'T-12'])
    expect(ids(matchLinkableTasks(tasks, ' DOCS '))).toEqual(['T-12'])
    expect(matchLinkableTasks(tasks, 'nope')).toEqual([])
  })
})

describe('Project page Add Task split button (U-25)', () => {
  let container: HTMLElement

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => closeActivePicker())

  function mount(tasks: TaskRecord[], overrides: Partial<UiContext> = {}): UiContext {
    const store = createMockStore({ tasks, projects: [alpha, beta] })
    const ctx = createMockUiContext({ store, ...overrides })
    renderProjectHeader(container, ctx, alpha, viewState())
    return ctx
  }

  const sample = () => [
    createTaskRecord({ numericId: 1, title: 'Own task', project: alpha.originalName }),
    createTaskRecord({ numericId: 2, title: 'Free task', uuid: 'uuid-t2' }),
    createTaskRecord({ numericId: 3, title: 'Beta task', project: beta.originalName }),
  ]

  it('the primary half still opens the Create Task modal for the project', () => {
    const ctx = mount(sample())
    const primary = container.querySelector<HTMLElement>('.latm-split-btn > .latm-btn')!
    expect(primary.textContent).toBe('Add Task')
    primary.click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledWith({ project: alpha.originalName })
    expect(picker()).toBeNull()
  })

  it('the chevron lists other tasks with status icons and their current project', async () => {
    const ctx = mount(sample())
    chevron().click()
    expect(ctx.openCreateTaskModal).not.toHaveBeenCalled()
    expect(rowIds()).toEqual(['T-3', 'T-2'])
    expect(rows().map((r) => r.querySelector('.latm-popover-item-label')!.textContent)).toEqual([
      '[T-3] Beta task',
      '[T-2] Free task',
    ])
    expect(rows().every((r) => r.querySelector('svg'))).toBe(true)
    expect(rows()[0].querySelector('.latm-task-link-project')?.textContent).toBe('P-2 Beta')
    expect(rows()[1].querySelector('.latm-task-link-project')).toBeNull()
    expect(picker()!.textContent).not.toContain('No Project')
    expect(picker()!.querySelector('[data-latm-prop-action]')).toBeNull()
    await tick()
    expect(document.activeElement).toBe(searchInput())
  })

  it('closes on Escape, outside mousedown and a second chevron click', async () => {
    mount(sample())
    chevron().click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(picker()).toBeNull()

    chevron().click()
    await tick()
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(picker()).toBeNull()

    chevron().click()
    await tick()
    chevron().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    chevron().click()
    expect(picker()).toBeNull()
  })

  it('filters rows and offers the create row only without an exact match', () => {
    mount(sample())
    chevron().click()
    expect(createRow().textContent).toBe('New Task...')
    type('BETA')
    expect(rowIds()).toEqual(['T-3'])
    expect(createRow().textContent).toBe('Create "BETA"')
    expect(createRowHidden()).toBe(false)
    type('free TASK')
    expect(rowIds()).toEqual(['T-2'])
    expect(createRowHidden()).toBe(true)
    type('t-1')
    expect(rowIds()).toEqual([])
    expect(picker()!.textContent).toContain('Already in this project')
    expect(createRowHidden()).toBe(true)
    type('zzz')
    expect(picker()!.textContent).toContain('No matching tasks')
    expect(createRowHidden()).toBe(false)
  })

  it('links the live record of a task renamed while the popover was open', () => {
    const ctx = mount(sample())
    chevron().click()
    ctx.store.renameLocalEntity('Tasks/(T-2) Free task', 'Tasks/(T-2) Renamed')
    rows()[1].click()
    expect(picker()).toBeNull()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledExactlyOnceWith('Tasks/(T-2) Renamed', {
      project: alpha.originalName,
    })
  })

  it('shows an error toast when linking or creating fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const ctx = mount(sample())
    vi.mocked(ctx.mutations.updateTaskFields).mockRejectedValue(new Error('disk full'))
    vi.mocked(ctx.mutations.createTask).mockRejectedValue(new Error('no page'))
    chevron().click()
    rows()[0].click()
    await tick()
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('disk full'), 'error')
    chevron().click()
    type('New one')
    createRow().click()
    await tick()
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('no page'), 'error')
    vi.restoreAllMocks()
  })

  it('creates a task in the project from the typed title; an empty one only prompts', async () => {
    const ctx = mount(sample())
    chevron().click()
    createRow().click()
    expect(picker()).not.toBeNull()
    expect(ctx.mutations.createTask).not.toHaveBeenCalled()
    type('  Brand new ')
    createRow().click()
    expect(picker()).toBeNull()
    expect(ctx.mutations.createTask).toHaveBeenCalledExactlyOnceWith({
      title: 'Brand new',
      project: alpha.originalName,
    })
    await tick()
    expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('Brand new'), 'success')
  })

  it('renders long lists in chunks while scrolling', () => {
    const total = TASK_LINK_PICKER_CHUNK + 5
    mount(Array.from({ length: total }, (_, i) => createTaskRecord({ numericId: i + 1, title: `Task ${i + 1}` })))
    chevron().click()
    expect(rows()).toHaveLength(TASK_LINK_PICKER_CHUNK)
    picker()!.querySelector('.latm-popover-list')!.dispatchEvent(new Event('scroll'))
    expect(rows()).toHaveLength(total)
  })
})

describe('linking through the real mutations (U-25)', () => {
  it('reassigns project:: in one Block 1 write and updates the list and progress', async () => {
    const fake = createFakeLogseq({
      pages: [
        // Tasks section saved expanded (RED-12).
        { name: alpha.originalName, uuid: 'p1', blocks: ['status:: Backlog\n<!-- latm: {"v":1,"tasksExpanded":true} -->'] },
        { name: beta.originalName, uuid: 'p2', blocks: ['status:: Backlog'] },
        {
          name: 'Tasks/(T-1) Ship',
          uuid: 't1',
          blocks: [`status:: Todo\nproject:: [[${beta.originalName}]]\ncustom:: keep`, 'notes'],
        },
      ],
    })
    const restore = installFakeLogseq(fake)
    try {
      document.body.innerHTML = '<div id="root"></div>'
      const container = document.getElementById('root')!
      const store = new TaskManagerStore()
      await store.hydrate()
      // The fake's Datalog returns no pre-blocks: load the project's Block 1 `latm` from its tree.
      await store.refreshPages([alpha.originalName])
      expect(store.getProject(alpha.originalName)!.tasksExpanded).toBe(true)
      const todoSync = new TodoSyncManager(store)
      const mutations = new EntityMutations(store, todoSync)
      const ctx = createMockUiContext({ store, todoSync, mutations })
      const state = viewState()
      const render = () =>
        renderProjectHeader(container, ctx, store.getProject(alpha.originalName)!, state)
      store.subscribe(render)
      render()
      expect(container.textContent).not.toContain('Ship')
      fake.Editor.updateBlock.mockClear()

      chevron().click()
      rows()[0].click()
      await tick(20)

      expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
      const [block1, notes] = fake.inspect.contents('Tasks/(T-1) Ship')
      expect(block1).toContain(`project:: [[${alpha.originalName}]]`)
      expect(block1).toContain('custom:: keep')
      expect(block1).toMatch(/^edited:: \S/m)
      expect(notes).toBe('notes')
      expect(container.querySelector('[data-latm-grouped-list="true"]')!.textContent).toContain('Ship')
      expect(container.textContent).toMatch(/0\s*\/\s*1/)
      expect(ctx.showToast).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })
})

describe('Task page Add Subtask split button', () => {
  let container: HTMLElement
  const grand = createTaskRecord({ numericId: 1, title: 'Grand', uuid: 'u1', project: alpha.originalName })
  const parent = createTaskRecord({
    numericId: 2,
    title: 'Parent',
    uuid: 'u2',
    project: alpha.originalName,
    parentTask: grand.originalName,
  })
  const child = createTaskRecord({
    numericId: 3,
    title: 'Child',
    uuid: 'u3',
    project: alpha.originalName,
    parentTask: parent.originalName,
  })
  const other = createTaskRecord({ numericId: 4, title: 'Other', uuid: 'u4', project: beta.originalName })
  const same = createTaskRecord({ numericId: 5, title: 'Same project', uuid: 'u5', project: alpha.originalName })

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => closeActivePicker())

  function mount(target = parent): UiContext {
    const store = createMockStore({ tasks: [grand, parent, child, other, same], projects: [alpha, beta] })
    const ctx = createMockUiContext({ store })
    renderTaskHeader(container, ctx, target, { expandedSubtasks: new Set() })
    return ctx
  }

  it('the chevron toggles a picker of eligible tasks, tagged only with a project they would leave', () => {
    const ctx = mount()
    chevron().click()
    expect(ctx.openCreateTaskModal).not.toHaveBeenCalled()
    expect(rowIds()).toEqual(['T-5', 'T-4'])
    expect(rows()[0].textContent).not.toContain('Alpha')
    expect(rows()[1].textContent).toContain('P-2 Beta')
    chevron().click()
    expect(picker()).toBeNull()
  })

  it.each([
    ['t-2', 'This is the current task'],
    ['Grand', 'A parent of this task cannot be its subtask'],
    ['child', 'Already a subtask of this task'],
  ])('explains why "%s" is not listed and hides the create row', (query, message) => {
    mount()
    chevron().click()
    type(query)
    expect(rowIds()).toEqual([])
    expect(picker()!.textContent).toContain(message)
    expect(createRowHidden()).toBe(true)
  })

  it('moves the task under this one, setting its project only when it differs', () => {
    const ctx = mount()
    chevron().click()
    rows()[1].click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledExactlyOnceWith(other.originalName, {
      parentTask: parent.originalName,
      project: alpha.originalName,
    })
    vi.mocked(ctx.mutations.updateTaskFields).mockClear()
    chevron().click()
    rows()[0].click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledExactlyOnceWith(same.originalName, {
      parentTask: parent.originalName,
    })
  })

  it('leaves the project alone when it differs only in letter case', () => {
    const ctx = mount()
    ctx.store.upsertLocalEntity({ ...same, project: alpha.originalName.toUpperCase() })
    chevron().click()
    rows()[0].click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledExactlyOnceWith(same.originalName, {
      parentTask: parent.originalName,
    })
  })

  it('another header\'s chevron opens its own picker in one click; a re-rendered one still closes it', () => {
    const ctx = mount()
    const sidebar = document.createElement('div')
    document.body.appendChild(sidebar)
    const renderSidebar = () => renderTaskHeader(sidebar, ctx, other, { expandedSubtasks: new Set() })
    renderSidebar()
    const sidebarChevron = () => sidebar.querySelector<HTMLElement>('[data-latm-link-task-btn]')!

    chevron().click()
    expect(rowIds()).toEqual(['T-5', 'T-4'])
    sidebarChevron().click()
    expect(document.querySelectorAll('[data-latm-mount="task-link-picker"]')).toHaveLength(1)
    expect(rowIds()).toEqual(['T-5', 'T-3', 'T-2', 'T-1'])

    renderSidebar()
    sidebarChevron().click()
    expect(picker()).toBeNull()
  })

  it('uses the live names of tasks renamed while the popover was open', () => {
    const ctx = mount()
    chevron().click()
    ctx.store.renameLocalEntity(parent.originalName, 'Tasks/(T-2) New parent')
    ctx.store.renameLocalEntity(other.originalName, 'Tasks/(T-4) New other')
    rows()[1].click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledExactlyOnceWith('Tasks/(T-4) New other', {
      parentTask: 'Tasks/(T-2) New parent',
      project: alpha.originalName,
    })
  })

  it('refuses a task that became an ancestor, or was deleted, while the popover was open', () => {
    const ctx = mount()
    chevron().click()
    ctx.store.upsertLocalEntity({ ...grand, parentTask: other.originalName })
    rows()[1].click()
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('T-4 is now a parent of T-2'), 'warning')

    chevron().click()
    ctx.store.removeLocalEntity(same.originalName)
    rows()[0].click()
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('no longer exists'), 'warning')
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
  })

  it('the create row adds a subtask in the same project', () => {
    const ctx = mount()
    chevron().click()
    type('Brand new')
    createRow().click()
    expect(ctx.mutations.createTask).toHaveBeenCalledExactlyOnceWith({
      title: 'Brand new',
      parentTask: parent.originalName,
      project: alpha.originalName,
    })
  })
})

describe('moving a subtree through the real mutations', () => {
  it.each([
    ['another project', `project:: [[${alpha.originalName}]]`, alpha.originalName],
    ['no project', 'priority:: High', null],
  ])('to a task in %s: keeps the hierarchy, cascades project::, updates the page live', async (_, line, expected) => {
    const inBeta = `project:: [[${beta.originalName}]]`
    const names = {
      parent: 'Tasks/(T-1) Parent',
      moved: 'Tasks/(T-2) Moved',
      child: 'Tasks/(T-3) Child',
      deep: 'Tasks/(T-4) Deep',
    }
    const fake = createFakeLogseq({
      pages: [
        { name: alpha.originalName, uuid: 'p1', blocks: ['status:: Backlog'] },
        { name: beta.originalName, uuid: 'p2', blocks: ['status:: Backlog'] },
        { name: names.parent, uuid: 't1', blocks: [`status:: Todo\n${line}\n<!-- latm: {"v":1,"tasksExpanded":true} -->`] },
        { name: names.moved, uuid: 't2', blocks: [`status:: Todo\n${inBeta}\ncustom:: keep`] },
        { name: names.child, uuid: 't3', blocks: [`status:: Todo\n${inBeta}\nparent-task:: [[${names.moved}]]`] },
        { name: names.deep, uuid: 't4', blocks: [`status:: Todo\n${inBeta}\nparent-task:: [[${names.child}]]`] },
      ],
    })
    const restore = installFakeLogseq(fake)
    try {
      document.body.innerHTML = '<div id="root"></div>'
      const container = document.getElementById('root')!
      const store = new TaskManagerStore()
      await store.hydrate()
      await store.refreshPages(Object.values(names))
      const todoSync = new TodoSyncManager(store)
      const mutations = new EntityMutations(store, todoSync)
      const ctx = createMockUiContext({ store, todoSync, mutations })
      const state = { expandedSubtasks: new Set<string>() }
      const render = () => renderTaskHeader(container, ctx, store.getTask(names.parent)!, state)
      store.subscribe(render)
      render()
      fake.Editor.updateBlock.mockClear()

      chevron().click()
      rows().find((r) => r.dataset.latmLinkTask === 'T-2')!.click()
      await vi.waitFor(() => expect(container.textContent).toMatch(/0\s*\/\s*3/))

      // One Block 1 write per task of the subtree.
      expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(3)
      const block1 = (name: string) => fake.inspect.contents(name)[0]
      expect(block1(names.moved)).toContain(`parent-task:: [[${names.parent}]]`)
      expect(block1(names.moved)).toContain('custom:: keep')
      expect(block1(names.child)).toContain(`parent-task:: [[${names.moved}]]`)
      expect(block1(names.deep)).toContain(`parent-task:: [[${names.child}]]`)
      for (const name of [names.moved, names.child, names.deep]) {
        expect(store.getTask(name)!.project).toBe(expected)
        if (expected) expect(block1(name)).toContain(`project:: [[${expected}]]`)
        else expect(block1(name)).not.toContain('project::')
      }
      expect(container.querySelector('[data-latm-grouped-list="true"]')!.textContent).toContain('Moved')
      expect(ctx.showToast).not.toHaveBeenCalled()
    } finally {
      restore()
      closeActivePicker()
    }
  })
})
