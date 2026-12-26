// @vitest-environment jsdom
/** T-21223: a pointer drop onto a task keeps its subtask toggle as it was; keyboard nesting opens it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveEntityListView } from '../data/entityListViews'
import { createDefaultEntityListView } from '../model/entityListView'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { TaskRecord, TaskSortBy } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { clearKeyboardGrab } from '../ui/dragReorder'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { closeActiveModal } from '../ui/modals'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { projectViewState, taskViewState } from './helpers/headerHarness'

const ROW_HEIGHT = 40

type Surface = 'hub' | 'project' | 'task'
const CASES: Array<[Surface, TaskSortBy]> = [
  ['hub', 'custom'],
  ['hub', 'name'],
  ['project', 'custom'],
  ['project', 'name'],
  ['task', 'custom'],
  ['task', 'name'],
]

function pointer(type: string, y: number): Event {
  const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
  return new Ctor(type, { bubbles: true, cancelable: true, clientX: 200, clientY: y, button: 0 })
}
const press = (target: EventTarget, key: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('subtask toggle after a nesting drop (T-21223)', () => {
  let container: HTMLDivElement
  let ctx: UiContext
  let expandedSubtasks: Set<string>
  let selectedTasks: Set<string>
  let unsubscribe: () => void

  const project = createProjectRecord({ numericId: 1, title: 'Project', tasksExpanded: true })
  const root = createTaskRecord({ numericId: 10, title: 'Root', status: 'TODO', tasksExpanded: true })

  const rows = () => Array.from(container.querySelectorAll<HTMLElement>('.latm-task-row'))
  const tickets = () => rows().map((r) => r.getAttribute('data-latm-task-ticket'))
  const row = (id: string) => rows().find((r) => r.getAttribute('data-latm-task-ticket') === id)!
  const handle = (id: string) => container.querySelector<HTMLElement>(`[data-latm-drag-handle="${id}"]`)!
  const toggle = (id: string) => container.querySelector<HTMLElement>(`[data-latm-subtask-toggle="${id}"]`)!
  const middleOf = (id: string) => (tickets().indexOf(id) + 0.5) * ROW_HEIGHT
  const parentOf = (task: TaskRecord) => ctx.store.getTask(task.originalName)!.parentTask

  /** Renders `surface` over T-1..T-4 (siblings) plus `children`, re-rendering on store changes. */
  function mount(surface: Surface, sortBy: TaskSortBy, children: TaskRecord[] = []): TaskRecord[] {
    const siblings = [1, 2, 3, 4].map((numericId) =>
      createTaskRecord({
        numericId,
        title: `Task ${numericId}`,
        status: 'TODO',
        project: surface === 'project' ? project.originalName : null,
        parentTask: surface === 'task' ? root.originalName : null,
      })
    )
    const store = createMockStore({
      tasks: [...(surface === 'task' ? [root] : []), ...siblings, ...children],
      projects: [project],
    })
    ctx = createMockUiContext({ store })
    // Apply writes in memory, like the real optimistic path.
    vi.mocked(ctx.mutations.updateTaskFields).mockImplementation(async (name, patch) => {
      store.upsertLocalEntity({ ...store.getTask(name)!, ...patch } as TaskRecord)
    })
    vi.mocked(ctx.mutations.updateTaskOrders).mockImplementation(async (updates) => {
      for (const { ticketId, order } of updates) {
        const task = store.getAllTasks().find((t) => t.ticketId === ticketId)!
        store.upsertLocalEntity({ ...task, order })
      }
    })

    const selectionAnchor = { current: null }
    const hubState: TasksHubState = {
      activePane: 'tasks',
      preset: 'all',
      projectPreset: 'active',
      projectViewMode: 'table',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: false,
      showSubtasks: true,
      filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'none', sortBy, sortDir: 'asc' },
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: [],
      legacyLoading: false,
      legacyCount: 0,
      collapsedGroups: new Set(),
      expandedSubtasks,
      selectedTasks,
      selectionAnchor,
    }
    // The headers' lists: ungrouped and sorted like the Hub's.
    store.lastHydratedGraphUrl = 'graph'
    for (const { ticketId, entityType } of [project, root]) {
      const view = createDefaultEntityListView(entityType)
      view.filter = { ...view.filter, groupBy: 'none', sortBy }
      saveEntityListView(document, 'graph', ticketId, entityType, view)
    }
    const projectState = projectViewState({ expandedSubtasks, selectedTasks, selectionAnchor })
    const taskState = taskViewState({ expandedSubtasks, selectedTasks, selectionAnchor })
    const render = () => {
      if (surface === 'hub') renderTasksHub(container, ctx, hubState)
      else if (surface === 'project') renderProjectHeader(container, ctx, project, projectState)
      else renderTaskHeader(container, ctx, root, taskState)
    }
    unsubscribe = store.subscribe(render)
    render()
    return siblings
  }

  async function dragOnto(source: string, target: string): Promise<void> {
    const from = middleOf(source)
    const to = middleOf(target)
    handle(source).dispatchEvent(pointer('pointerdown', from))
    document.dispatchEvent(pointer('pointermove', to))
    expect(row(target).classList.contains('latm-drop-inside')).toBe(true)
    document.dispatchEvent(pointer('pointerup', to))
    await settle()
  }

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    expandedSubtasks = new Set()
    selectedTasks = new Set()
    unsubscribe = () => {}
    // jsdom has no layout: stack the rendered rows (and add-subtask rows) vertically.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const all = rows()
      const idx = all.indexOf(this)
      const isGroup = this.classList.contains('latm-group')
      const top = idx === -1 ? 0 : idx * ROW_HEIGHT
      const height = idx !== -1 ? ROW_HEIGHT : isGroup ? all.length * ROW_HEIGHT : 0
      return { top, bottom: top + height, height, left: 0, right: 500, width: 500, x: 0, y: top } as DOMRect
    })
  })

  afterEach(() => {
    unsubscribe()
    clearKeyboardGrab(document, 'task')
    clearEntityHeaderControllers(container)
    closeActiveModal()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it.each(CASES)('keeps a collapsed task without subtasks collapsed (%s, %s sort)', async (surface, sortBy) => {
    const [t1, t2, t3] = mount(surface, sortBy)
    expect(toggle('T-1').classList.contains('latm-subtask-toggle-empty')).toBe(true)

    await dragOnto('T-3', 'T-1')

    expect(parentOf(t3)).toBe(t1.originalName)
    expect(parentOf(t2)).toBe(surface === 'task' ? root.originalName : null)
    expect(tickets()).toEqual(['T-1', 'T-2', 'T-4'])
    expect(toggle('T-1').getAttribute('aria-expanded')).toBe('false')
    // The toggle and progress still show the new subtask.
    expect(toggle('T-1').classList.contains('latm-subtask-toggle-empty')).toBe(false)
    expect(row('T-1').querySelector('.latm-progress-pill')?.textContent).toBe('0/1')
  })

  it.each(CASES)('keeps a collapsed task collapsed on a multi-select drop (%s, %s sort)', async (surface, sortBy) => {
    const child = createTaskRecord({
      numericId: 5,
      title: 'Task 5',
      status: 'TODO',
      project: surface === 'project' ? project.originalName : null,
      parentTask: 'Tasks/(T-1) Task 1',
    })
    selectedTasks.add('tasks/(t-3) task 3').add('tasks/(t-4) task 4')
    const [t1, , t3, t4] = mount(surface, sortBy, [child])

    await dragOnto('T-3', 'T-1')

    expect([parentOf(t3), parentOf(t4)]).toEqual([t1.originalName, t1.originalName])
    expect(tickets()).toEqual(['T-1', 'T-2'])
    expect(toggle('T-1').getAttribute('aria-expanded')).toBe('false')
    expect(row('T-1').querySelector('.latm-progress-pill')?.textContent).toBe('0/3')
    // Rows no longer shown leave the selection.
    expect(selectedTasks.size).toBe(0)
  })

  it.each(CASES)('keeps an expanded task expanded (%s, %s sort)', async (surface, sortBy) => {
    expandedSubtasks.add('tasks/(t-1) task 1')
    const [t1, , t3] = mount(surface, sortBy)

    await dragOnto('T-3', 'T-1')

    expect(parentOf(t3)).toBe(t1.originalName)
    expect(tickets()).toEqual(['T-1', 'T-3', 'T-2', 'T-4'])
    expect(toggle('T-1').getAttribute('aria-expanded')).toBe('true')
  })

  it.each(CASES)('keyboard nesting opens the parent and keeps focus (%s, %s sort)', async (surface, sortBy) => {
    const [, t2, t3] = mount(surface, sortBy)
    handle('T-3').focus()
    press(handle('T-3'), ' ')
    press(handle('T-3'), 'ArrowRight')
    await settle()

    expect(parentOf(t3)).toBe(t2.originalName)
    expect(toggle('T-2').getAttribute('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(handle('T-3'))

    press(document.activeElement!, 'ArrowLeft')
    await settle()
    expect(parentOf(t3)).toBe(surface === 'task' ? root.originalName : null)
    expect(document.activeElement).toBe(handle('T-3'))
  })
})
