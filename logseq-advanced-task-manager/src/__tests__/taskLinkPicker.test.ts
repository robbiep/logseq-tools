// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { getLinkableTasks, matchLinkableTasks } from '../model/query'
import type { TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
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
