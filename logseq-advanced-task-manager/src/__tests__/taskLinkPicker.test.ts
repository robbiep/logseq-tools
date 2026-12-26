// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { getTaskLinkChoices, matchLinkableTasks } from '../model/query'
import { planTaskLinks } from '../model/taskLinks'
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
import { clearConfirmation, confirmClearBtn } from './helpers/optionPicker'

const alpha = createProjectRecord({ numericId: 1, title: 'Alpha' })
const beta = createProjectRecord({ numericId: 2, title: 'Beta' })

const viewState = (): ProjectViewState => ({
  search: '',
  collapsedGroups: new Set(),
  expandedSubtasks: new Set(),
})

const picker = () => document.querySelector<HTMLElement>('[data-latm-mount="task-link-picker"]')
/** The unselected list's task rows. */
const rows = () => Array.from(picker()!.querySelectorAll<HTMLElement>('.latm-popover-list [data-latm-link-task]'))
const rowIds = () => rows().map((r) => r.dataset.latmLinkTask)
const row = (id: string) => rows().find((r) => r.dataset.latmLinkTask === id)!
const selectedRows = () =>
  Array.from(picker()!.querySelectorAll<HTMLElement>('[data-latm-labels-selected] [data-latm-link-task]'))
const selectedIds = () => selectedRows().map((r) => r.dataset.latmLinkTask)
const removeBtn = (id: string) => picker()!.querySelector<HTMLElement>(`[data-latm-label-remove="${id}"]`)!
const clearBtn = () => picker()!.querySelector<HTMLElement>('[data-latm-labels-clear]')!
const createRow = () => picker()!.querySelector<HTMLElement>('[data-latm-create-task]')!
const searchInput = () => picker()!.querySelector<HTMLInputElement>('.latm-popover-search')!
const chevron = () => document.querySelector<HTMLElement>('[data-latm-link-task-btn]')!
const type = (text: string) => {
  searchInput().value = text
  searchInput().dispatchEvent(new Event('input', { bubbles: true }))
}
const press = (key: string, init: KeyboardEventInit = {}) =>
  searchInput().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
const undo = () => press('z', { metaKey: true })
const redo = () => press('Z', { metaKey: true, shiftKey: true })
/** Makes the mocked link writes land in the store, like the real ones. */
const landLinkWrites = (ctx: UiContext) =>
  vi.mocked(ctx.mutations.updateTaskLinks).mockImplementation(async (updates) => {
    ctx.store.upsertLocalEntities(updates.map(({ task, links }) => ({ ...ctx.store.getTask(task.originalName)!, ...links })))
  })
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

describe('linkable task helpers (U-25)', () => {
  const ids = (tasks: TaskRecord[]) => tasks.map((t) => t.ticketId)

  it('lists every task for a project, its own ones as linked, also under a stale name; open tasks lead, newest first', () => {
    const tasks = [
      createTaskRecord({ numericId: 1, status: 'Done' }),
      createTaskRecord({ numericId: 2 }),
      createTaskRecord({ numericId: 3, project: alpha.originalName }),
      createTaskRecord({ numericId: 4, project: 'Projects/(P-1) Old name' }),
      createTaskRecord({ numericId: 5, project: beta.originalName }),
    ]
    const byLower = new Map([alpha, beta].map((p) => [p.lowerName, p]))
    const { options, linked } = getTaskLinkChoices(tasks, alpha, DEFAULT_SETTINGS, byLower)
    expect(ids(options)).toEqual(['T-5', 'T-4', 'T-3', 'T-2', 'T-1'])
    expect(ids(linked)).toEqual(['T-4', 'T-3'])
  })

  it('for a parent task: excludes itself and its ancestors (also under stale names); direct subtasks are linked', () => {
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
    const { options, linked } = getTaskLinkChoices(tasks, parent, DEFAULT_SETTINGS)
    expect(ids(options)).toEqual(['T-8', 'T-6', 'T-5', 'T-4', 'T-7'])
    expect(ids(linked)).toEqual(['T-4'])
  })

  it('for a parent task in a hand-edited parent loop: terminates and excludes the loop', () => {
    const a = createTaskRecord({ numericId: 1, title: 'A', parentTask: 'Tasks/(T-2) B' })
    const b = createTaskRecord({ numericId: 2, title: 'B', parentTask: 'Tasks/(T-1) A' })
    expect(getTaskLinkChoices([a, b], a, DEFAULT_SETTINGS)).toEqual({ options: [], linked: [] })
  })

  it('matches ticket ID or title case-insensitively, exact ticket ID first', () => {
    const tasks = [
      createTaskRecord({ numericId: 12, title: 'Write docs' }),
      createTaskRecord({ numericId: 1, title: 'Fix login' }),
    ]
    expect(ids(matchLinkableTasks(tasks, ''))).toEqual(['T-12', 'T-1'])
    expect(ids(matchLinkableTasks(tasks, 't-1'))).toEqual(['T-1', 'T-12'])
    expect(ids(matchLinkableTasks(tasks, ' DOCS '))).toEqual(['T-12'])
    // In brackets, as in page names and picker rows.
    expect(ids(matchLinkableTasks(tasks, '(T-1)'))).toEqual(['T-1'])
    expect(ids(matchLinkableTasks(tasks, '(t-1) fix'))).toEqual(['T-1'])
    expect(ids(matchLinkableTasks(tasks, '[T-12] Write'))).toEqual(['T-12'])
    expect(matchLinkableTasks(tasks, 'nope')).toEqual([])
  })
})

describe('planTaskLinks (T-21262)', () => {
  const parent = createTaskRecord({ numericId: 1, title: 'Parent', project: alpha.originalName })
  const moved = createTaskRecord({
    numericId: 2,
    title: 'Moved',
    project: beta.originalName,
    parentTask: 'Tasks/(T-9) Old parent',
  })
  const sub = createTaskRecord({ numericId: 3, title: 'Sub', parentTask: moved.originalName })
  const tasks = [parent, moved, sub]

  it('project: sets only project::, and reverts each task to its own previous one', () => {
    expect(planTaskLinks(tasks, alpha, [moved, sub], [parent])).toEqual({
      apply: [
        { task: parent, links: { project: null } },
        { task: moved, links: { project: alpha.originalName } },
        { task: sub, links: { project: alpha.originalName } },
      ],
      revert: [
        { task: parent, links: { project: alpha.originalName } },
        { task: moved, links: { project: beta.originalName } },
        { task: sub, links: { project: null } },
      ],
    })
  })

  it("task: takes the parent's project with the whole subtree; removing only unlinks the parent", () => {
    expect(planTaskLinks(tasks, parent, [moved], [])).toEqual({
      apply: [
        { task: moved, links: { parentTask: parent.originalName, project: alpha.originalName } },
        { task: sub, links: { project: alpha.originalName } },
      ],
      revert: [
        { task: moved, links: { parentTask: 'Tasks/(T-9) Old parent', project: beta.originalName } },
        { task: sub, links: { project: null } },
      ],
    })
    expect(planTaskLinks(tasks, parent, [], [moved]).apply).toEqual([{ task: moved, links: { parentTask: null } }])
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
    landLinkWrites(ctx)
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

  it('the chevron lists own tasks as Selected, then the others with their current project', async () => {
    const ctx = mount(sample())
    chevron().click()
    expect(ctx.openCreateTaskModal).not.toHaveBeenCalled()
    expect(selectedIds()).toEqual(['T-1'])
    expect(selectedRows()[0].querySelector('svg')).not.toBeNull()
    expect(selectedRows()[0].querySelector('.latm-task-link-project')).toBeNull()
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

  it('is labelled by its title', () => {
    mount(sample())
    chevron().click()
    expect(picker()!.getAttribute('aria-label')).toBe('Link to existing task')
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

  it('filters both sections and always offers the create row', () => {
    mount(sample())
    chevron().click()
    expect(createRow().textContent).toBe('New Task...')
    type('BETA')
    expect(rowIds()).toEqual(['T-3'])
    expect(selectedIds()).toEqual([])
    expect(createRow().textContent).toBe('Create "BETA"')
    type('free TASK')
    expect(rowIds()).toEqual(['T-2'])
    for (const query of ['t-1', '(T-1)', 'own task']) {
      type(query)
      expect(selectedIds()).toEqual(['T-1'])
      expect(rowIds()).toEqual([])
      expect(picker()!.textContent).toContain('No other matching tasks')
    }
    type('zzz')
    expect(picker()!.textContent).toContain('No matching tasks')
    type('')
    expect(selectedIds()).toEqual(['T-1'])
    expect(rowIds()).toEqual(['T-3', 'T-2'])
  })

  it('Enter never creates a duplicate of an already linked task unless the create row is picked', async () => {
    const ctx = mount(sample())
    chevron().click()
    for (const query of ['T-1', '[T-1]', '[T-1] own task', 'own task', '(T-1)']) {
      type(query)
      press('Enter')
      expect(searchInput().value).toBe(query)
    }
    expect(ctx.mutations.createTask).not.toHaveBeenCalled()
    press('ArrowDown')
    press('Enter')
    await tick()
    expect(ctx.mutations.createTask).toHaveBeenCalledExactlyOnceWith({ title: '(T-1)', project: alpha.originalName })
  })

  it('Enter on an exact name of a linked task does not link a longer match', async () => {
    const ctx = mount([...sample(), createTaskRecord({ numericId: 10, title: 'Ten' })])
    chevron().click()
    type('T-1')
    expect(rowIds()).toEqual(['T-10'])
    press('Enter')
    expect(selectedIds()).toEqual(['T-1'])
    type('T-10')
    press('Enter')
    await tick()
    expect(ctx.store.getAllTasks().find((t) => t.ticketId === 'T-10')!.project).toBe(alpha.originalName)
  })

  it('refuses a task deleted meanwhile, and shows the full list again once Enter cleared the search', () => {
    const ctx = mount(sample())
    chevron().click()
    type('T-2')
    // Not notified (yet), so its row is still there.
    vi.spyOn(ctx.store, 'getTask').mockReturnValue(null)
    press('Enter')
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('no longer exists'), 'warning')
    expect(ctx.mutations.updateTaskLinks).not.toHaveBeenCalled()
    expect(searchInput().value).toBe('')
    expect(selectedIds()).toEqual(['T-1'])
    expect(rowIds()).toEqual(['T-3', 'T-2'])
  })

  it('writes one change after another, and drops queued ones when the graph is switched', async () => {
    const ctx = mount(sample())
    const write = vi.mocked(ctx.mutations.updateTaskLinks)
    const finish: Array<() => void> = []
    write.mockImplementation(() => new Promise<void>((resolve) => finish.push(resolve)))
    chevron().click()
    row('T-2').click()
    row('T-3').click()
    removeBtn('T-1').click()
    await tick()
    expect(write).toHaveBeenCalledTimes(1)
    finish[0]()
    await tick()
    expect(write).toHaveBeenCalledTimes(2)
    vi.spyOn(ctx.store, 'graphEpoch', 'get').mockReturnValue(ctx.store.graphEpoch + 1)
    finish[1]()
    await tick()
    expect(write).toHaveBeenCalledTimes(2)
  })

  it('links and unlinks several tasks in one session; undo and redo restore each previous project', async () => {
    const ctx = mount(sample())
    const projectOf = (id: string) => ctx.store.getAllTasks().find((t) => t.ticketId === id)!.project
    chevron().click()
    row('T-3').click()
    row('T-2').click()
    removeBtn('T-1').click()
    expect(picker()).not.toBeNull()
    expect(selectedIds()).toEqual(['T-3', 'T-2'])
    await tick()
    expect(['T-1', 'T-2', 'T-3'].map(projectOf)).toEqual([null, alpha.originalName, alpha.originalName])

    undo()
    undo()
    undo()
    expect(selectedIds()).toEqual(['T-1'])
    await tick()
    expect(['T-1', 'T-2', 'T-3'].map(projectOf)).toEqual([alpha.originalName, null, beta.originalName])

    redo()
    await tick()
    expect(projectOf('T-3')).toBe(alpha.originalName)
    expect(selectedIds()).toEqual(['T-3', 'T-1'])

    // Undone while the write before it is still running: still back to Beta, not to Alpha.
    removeBtn('T-3').click()
    undo()
    undo()
    await tick()
    expect(projectOf('T-3')).toBe(beta.originalName)
  })

  it('Clear unlinks every task, also those the search hides; one undo restores all', async () => {
    const tasks = Array.from({ length: 6 }, (_, i) =>
      createTaskRecord({ numericId: i + 1, title: `Task ${i + 1}`, project: alpha.originalName })
    )
    const ctx = mount(tasks)
    const linked = () => ctx.store.getAllTasks().filter((t) => t.project).length
    chevron().click()
    type('Task 1')
    expect(selectedIds()).toEqual(['T-1'])
    expect(picker()!.querySelector('.latm-labels-selected-count')!.textContent).toBe('Tasks · 1 of 6 selected')
    clearBtn().click()
    // T-21280: asks first, counting the hidden tasks too.
    expect(clearConfirmation()!.textContent).toContain('all 6 tasks from this project')
    expect(clearConfirmation()!.textContent).toContain('5 hidden by the search')
    await tick()
    expect(linked()).toBe(6)
    confirmClearBtn().click()
    expect(document.activeElement).toBe(searchInput())
    await tick()
    expect(linked()).toBe(0)
    undo()
    await tick()
    expect(linked()).toBe(6)
    type('')
    expect(selectedIds()).toHaveLength(6)
    redo() // The typing is newer, so there is nothing left to redo.
    await tick()
    expect(linked()).toBe(6)
  })

  it('a creation or unlink landing while Clear is being confirmed dismisses the confirmation', async () => {
    const own = createTaskRecord({ numericId: 5, title: 'Also own', project: alpha.originalName })
    const ctx = mount([...sample(), own])
    const created = createTaskRecord({ numericId: 9, title: 'New', project: alpha.originalName })
    let finish = () => {}
    vi.mocked(ctx.mutations.createTask).mockReturnValue(
      new Promise((resolve) => {
        finish = () => {
          ctx.store.upsertLocalEntity(created)
          resolve({ task: created, titleChanged: false } as never)
        }
      })
    )
    chevron().click()
    type('New')
    createRow().click()
    clearBtn().click()
    finish()
    await tick()
    expect(clearConfirmation()).toBeNull()
    expect(selectedIds()).toEqual(['T-9', 'T-5', 'T-1'])

    clearBtn().click()
    ctx.store.upsertLocalEntity({ ...created, project: null })
    expect(clearConfirmation()).toBeNull()
    expect(selectedIds()).toEqual(['T-5', 'T-1'])
    expect(ctx.mutations.updateTaskLinks).not.toHaveBeenCalled()
  })

  it("a task's subtasks join and leave the project with it", async () => {
    const ctx = mount([
      ...sample(),
      createTaskRecord({ numericId: 4, title: 'Sub', project: beta.originalName, parentTask: 'Tasks/(T-3) Beta task' }),
    ])
    chevron().click()
    row('T-3').click()
    expect(selectedIds()).toEqual(['T-4', 'T-3', 'T-1'])
    await tick()
    removeBtn('T-3').click()
    expect(selectedIds()).toEqual(['T-1'])
    undo()
    undo()
    await tick()
    expect(ctx.store.getAllTasks().filter((t) => t.project === beta.originalName)).toHaveLength(2)
    expect(selectedIds()).toEqual(['T-1'])
  })

  it('links the live record of a task renamed while the popover was open', async () => {
    const ctx = mount(sample())
    chevron().click()
    ctx.store.renameLocalEntity('Tasks/(T-2) Free task', 'Tasks/(T-2) Renamed')
    expect(row('T-2').textContent).toBe('[T-2] Renamed')
    row('T-2').click()
    await tick()
    expect(ctx.mutations.updateTaskLinks).toHaveBeenCalledExactlyOnceWith([
      { task: expect.objectContaining({ originalName: 'Tasks/(T-2) Renamed' }), links: { project: alpha.originalName } },
    ])
  })

  it('follows changes made elsewhere and closes when the project is gone', () => {
    const ctx = mount(sample())
    chevron().click()
    ctx.store.upsertLocalEntity({ ...ctx.store.getTask('Tasks/(T-2) Free task')!, project: alpha.originalName })
    expect(selectedIds()).toEqual(['T-2', 'T-1'])
    ctx.store.removeLocalEntity(alpha.originalName)
    expect(picker()).toBeNull()
  })

  it('shows an error toast when linking or creating fails, and goes back to the stored links', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const ctx = mount(sample())
    vi.mocked(ctx.mutations.updateTaskLinks).mockRejectedValue(new Error('disk full'))
    vi.mocked(ctx.mutations.createTask).mockRejectedValue(new Error('no page'))
    chevron().click()
    row('T-2').click()
    expect(selectedIds()).toEqual(['T-2', 'T-1'])
    await tick()
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('disk full'), 'error')
    expect(selectedIds()).toEqual(['T-1'])
    type('New one')
    createRow().click()
    await tick()
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('no page'), 'error')
    expect(searchInput().value).toBe('New one')
    vi.restoreAllMocks()
  })

  it('creates a task in the project and selects it; undo unlinks it. An empty title only prompts', async () => {
    const ctx = mount(sample())
    vi.mocked(ctx.mutations.createTask).mockImplementation(async (input) => {
      const task = createTaskRecord({ numericId: 9, title: input.title, project: input.project })
      ctx.store.upsertLocalEntity(task)
      return { task, titleChanged: false }
    })
    chevron().click()
    createRow().click()
    expect(picker()).not.toBeNull()
    expect(ctx.mutations.createTask).not.toHaveBeenCalled()
    type('  Brand new ')
    createRow().click()
    await tick()
    expect(ctx.mutations.createTask).toHaveBeenCalledExactlyOnceWith({
      title: 'Brand new',
      project: alpha.originalName,
    })
    expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('Brand new'), 'success')
    expect(searchInput().value).toBe('')
    expect(selectedIds()).toEqual(['T-9', 'T-1'])
    expect(ctx.mutations.updateTaskLinks).not.toHaveBeenCalled()

    undo()
    await tick()
    expect(ctx.store.getTask('Tasks/(T-9) Brand new')!.project).toBeNull()
    expect(rowIds()).toContain('T-9')
    redo()
    await tick()
    expect(ctx.store.getTask('Tasks/(T-9) Brand new')!.project).toBe(alpha.originalName)
  })

  it('renders long lists in chunks while scrolling', () => {
    const total = TASK_LINK_PICKER_CHUNK + 5
    const tasks = (project: string | null, from: number) =>
      Array.from({ length: total }, (_, i) => createTaskRecord({ numericId: from + i, title: `Task ${from + i}`, project }))
    mount([...tasks(null, 1), ...tasks(alpha.originalName, 1000)])
    chevron().click()
    expect(selectedRows()).toHaveLength(TASK_LINK_PICKER_CHUNK)
    picker()!.querySelector('.latm-labels-selected-body')!.dispatchEvent(new Event('scroll'))
    expect(selectedRows()).toHaveLength(total)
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
      await store.refreshPages([alpha.originalName, 'Tasks/(T-1) Ship'])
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

      // The page rendered again, but the session is still open: undo puts Beta back.
      expect(selectedIds()).toEqual(['T-1'])
      undo()
      await tick(20)
      expect(fake.inspect.contents('Tasks/(T-1) Ship')[0]).toContain(`project:: [[${beta.originalName}]]`)
      expect(selectedIds()).toEqual([])
      expect(ctx.showToast).not.toHaveBeenCalled()
    } finally {
      restore()
    }
  })
})

describe('updateTaskLinks', () => {
  it('leaves the project of subtasks it was not given alone', async () => {
    const [main, sub] = ['Tasks/(T-1) Main', 'Tasks/(T-2) Sub']
    const subBlock = `status:: Todo\nproject:: [[${beta.originalName}]]\nparent-task:: [[${main}]]`
    const fake = createFakeLogseq({
      pages: [
        { name: main, uuid: 't1', blocks: [`status:: Todo\nproject:: [[${alpha.originalName}]]`] },
        { name: sub, uuid: 't2', blocks: [subBlock] },
      ],
    })
    const restore = installFakeLogseq(fake)
    try {
      const store = new TaskManagerStore()
      await store.hydrate()
      await store.refreshPages([main, sub])
      const mutations = new EntityMutations(store, new TodoSyncManager(store))
      await mutations.updateTaskLinks([{ task: store.getTask(main)!, links: { project: null } }])
      expect(fake.inspect.contents(main)[0]).not.toContain('project::')
      expect(fake.inspect.contents(sub)[0]).toBe(subBlock)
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
    landLinkWrites(ctx)
    renderTaskHeader(container, ctx, target, { expandedSubtasks: new Set() })
    return ctx
  }

  it('the chevron toggles a picker of eligible tasks, tagged only with a project they would leave', () => {
    const ctx = mount()
    chevron().click()
    expect(ctx.openCreateTaskModal).not.toHaveBeenCalled()
    expect(selectedIds()).toEqual(['T-3'])
    expect(rowIds()).toEqual(['T-5', 'T-4'])
    expect(rows()[0].textContent).not.toContain('Alpha')
    expect(rows()[1].textContent).toContain('P-2 Beta')
    chevron().click()
    expect(picker()).toBeNull()
  })

  it.each([
    ['t-2', 'This is the current task'],
    ['Grand', 'A parent of this task cannot be its subtask'],
  ])('explains why "%s" is not listed', (query, message) => {
    mount()
    chevron().click()
    type(query)
    expect(rowIds()).toEqual([])
    expect(selectedIds()).toEqual([])
    expect(picker()!.textContent).toContain(message)
  })

  it('moves tasks under this one, setting their project only when it differs; undo restores both links', async () => {
    const ctx = mount()
    chevron().click()
    row('T-4').click()
    row('T-5').click()
    await tick()
    expect(vi.mocked(ctx.mutations.updateTaskLinks).mock.calls.map(([u]) => u.map((x) => x.links))).toEqual([
      [{ parentTask: parent.originalName, project: alpha.originalName }],
      [{ parentTask: parent.originalName }],
    ])
    undo()
    undo()
    await tick()
    expect(ctx.store.getTask(other.originalName)).toMatchObject({ parentTask: null, project: beta.originalName })
    expect(ctx.store.getTask(same.originalName)).toMatchObject({ parentTask: null, project: alpha.originalName })
  })

  it('× and Clear only unlink the parent; undo links it again', async () => {
    const ctx = mount()
    chevron().click()
    for (const remove of [() => removeBtn('T-3'), clearBtn]) {
      remove().click()
      await tick()
      expect(ctx.store.getTask(child.originalName)).toMatchObject({ parentTask: null, project: alpha.originalName })
      undo()
      await tick()
      expect(ctx.store.getTask(child.originalName)!.parentTask).toBe(parent.originalName)
    }
  })

  it('leaves the project alone when it differs only in letter case', async () => {
    const ctx = mount()
    ctx.store.upsertLocalEntity({ ...same, project: alpha.originalName.toUpperCase() })
    chevron().click()
    row('T-5').click()
    await tick()
    expect(vi.mocked(ctx.mutations.updateTaskLinks).mock.calls[0][0][0].links).toEqual({ parentTask: parent.originalName })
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

  it('uses the live names of tasks renamed while the popover was open', async () => {
    const ctx = mount()
    chevron().click()
    ctx.store.renameLocalEntity(parent.originalName, 'Tasks/(T-2) New parent')
    ctx.store.renameLocalEntity(other.originalName, 'Tasks/(T-4) New other')
    row('T-4').click()
    await tick()
    expect(ctx.mutations.updateTaskLinks).toHaveBeenCalledExactlyOnceWith([
      {
        task: expect.objectContaining({ originalName: 'Tasks/(T-4) New other' }),
        links: { parentTask: 'Tasks/(T-2) New parent', project: alpha.originalName },
      },
    ])
  })

  it('retags rows when the project of the task itself changes', () => {
    const ctx = mount()
    chevron().click()
    ctx.store.upsertLocalEntity({ ...parent, project: beta.originalName })
    expect(row('T-5').textContent).toContain('P-1 Alpha')
    expect(row('T-4').textContent).not.toContain('Beta')
  })

  it('drops tasks that became an ancestor or were deleted, and re-checks on selection', () => {
    const ctx = mount()
    chevron().click()
    ctx.store.upsertLocalEntity({ ...grand, parentTask: other.originalName })
    expect(rowIds()).toEqual(['T-5'])
    ctx.store.removeLocalEntity(same.originalName)
    expect(rowIds()).toEqual([])
    closeActivePicker()

    // Not notified (yet): refused on selection.
    ctx.store.upsertLocalEntity(grand)
    chevron().click()
    ctx.store.upsertLocalEntity({ ...grand, parentTask: other.originalName }, false)
    row('T-4').click()
    expect(ctx.showToast).toHaveBeenLastCalledWith(expect.stringContaining('T-4 is now a parent of T-2'), 'warning')
    expect(ctx.mutations.updateTaskLinks).not.toHaveBeenCalled()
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
