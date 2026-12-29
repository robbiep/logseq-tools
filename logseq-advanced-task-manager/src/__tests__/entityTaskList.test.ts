// @vitest-environment jsdom
/** T-21283: the Tasks / Subtasks section of a Project / Task page as a small Tasks Hub. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEntityListView, saveEntityListView } from '../data/entityListViews'
import { PageViewsManager } from '../host/pageViews'
import { createDefaultEntityListView } from '../model/entityListView'
import type { FilterState, TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { closeActiveModal } from '../ui/modals'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { projectViewState, taskViewState } from './helpers/headerHarness'

const GRAPH = 'graph-a'
const ROW_PX = 40
type Kind = 'project' | 'task'
const KINDS = ['project', 'task'] as const

const project = createProjectRecord({ numericId: 1, title: 'Alpha', tasksExpanded: true })
const parent = createTaskRecord({
  numericId: 10,
  title: 'Root',
  tasksExpanded: true,
  project: project.originalName,
})

let container: HTMLElement
let ctx: UiContext
let render: () => void

const all = (sel: string, root: ParentNode = container) => Array.from(root.querySelectorAll<HTMLElement>(sel))
const q = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = container) =>
  root.querySelector<T>(sel)
const tickets = () => all('.latm-task-row').map((r) => r.getAttribute('data-latm-task-ticket'))
const popover = (kind: 'filter' | 'display') => q(`[data-latm-mount="tasks-${kind}-popover"]`, document)
const open = (kind: 'filter' | 'display') => {
  if (!popover(kind)) q(`[data-latm-tasks-${kind}-btn]`)!.click()
  return popover(kind)!
}
const pick = (kind: 'filter' | 'display', sel: string) => q(sel, open(kind))!.click()
const badge = () => q('[data-latm-tasks-filter-count]')!.textContent
/** The status groups the Filter popover marks as chosen; leaves it closed. */
const filteredGroups = () => {
  const names = all('[data-latm-filter-group].latm-pop-pill-active', open('filter')).map((b) => b.textContent)
  closeAllPopovers()
  return names.sort()
}
const clearFilters = () =>
  all('button', open('filter'))
    .find((b) => b.textContent === 'Clear all')!
    .click()
const groupBy = (value: string) => pick('display', `[data-latm-group-opt="${value}"]`)
const savedView = (kind: Kind) =>
  readEntityListView(document, GRAPH, kind === 'project' ? project.ticketId : parent.ticketId, kind)
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A row of the page of `kind`: a task of the Project, or a subtask of the Task. */
const row = (kind: Kind, numericId: number, over: Partial<TaskRecord> = {}) =>
  createTaskRecord({
    numericId,
    title: `Row ${numericId}`,
    status: 'TODO',
    project: project.originalName,
    parentTask: kind === 'task' ? parent.originalName : null,
    ...over,
  })

/** The page of `kind`, rendered again on every store change like in the app. */
function mount(kind: Kind, rows: TaskRecord[]): void {
  const store = createMockStore({ tasks: kind === 'task' ? [parent, ...rows] : rows, projects: [project] })
  store.lastHydratedGraphUrl = GRAPH
  ctx = createMockUiContext({ store })
  const pState = projectViewState()
  const tState = taskViewState()
  render = () => {
    if (kind === 'project') renderProjectHeader(container, ctx, store.getProject(project.lowerName)!, pState)
    else renderTaskHeader(container, ctx, store.getTask(parent.lowerName)!, tState)
  }
  store.subscribe(() => render())
  render()
}

/** Like leaving the page and opening it again: a new container and session state. */
function remount(kind: Kind): void {
  clearEntityHeaderControllers(container)
  container.remove()
  container = document.createElement('div')
  document.body.appendChild(container)
  const { store } = ctx
  if (kind === 'project') renderProjectHeader(container, ctx, store.getAllProjects()[0], projectViewState())
  else renderTaskHeader(container, ctx, store.getTask(parent.lowerName)!, taskViewState())
}

function expectNoGraphWrites(): void {
  for (const [name, fn] of Object.entries(ctx.mutations)) {
    if (vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled()
  }
}

beforeEach(() => {
  window.localStorage.clear()
  document.body.innerHTML = ''
  container = document.createElement('div')
  document.body.appendChild(container)
})

afterEach(() => {
  closeAllPopovers()
  closeActiveModal()
  clearEntityHeaderControllers(container)
  vi.restoreAllMocks()
  window.localStorage.clear()
  document.body.innerHTML = ''
})

describe.each(KINDS)('filters on a %s page', (kind) => {
  const rows = () => [
    row(kind, 1, { status: 'TODO', priority: 'High' }),
    row(kind, 2, { status: 'In Progress', priority: 'Low' }),
    row(kind, 3, { status: 'Complete', priority: 'High' }),
  ]

  it('starts with Backlog and Active, counted on the button without a row of chips', () => {
    mount(kind, rows())
    expect(tickets().sort()).toEqual(['T-1', 'T-2'])
    expect(badge()).toBe('2')
    expect(q('.latm-filter-chip')).toBeNull()
    expect(filteredGroups()).toEqual(['Active', 'Backlog'])
  })

  it('offers the Hub filters except Project, and applies them without closing', () => {
    mount(kind, rows())
    const pop = open('filter')
    expect(pop.textContent).toContain('Priority')
    expect(pop.textContent).toContain('Due Date')
    expect(pop.textContent).not.toMatch(/Project/)
    pick('filter', '[data-latm-filter-group="closed"]')
    expect(tickets().sort()).toEqual(['T-1', 'T-2', 'T-3'])
    expect(badge()).toBe('3')
    expect(popover('filter')).toBe(pop)
    expectNoGraphWrites()
  })

  it('removes one filter, or all with Clear all, in the popover', () => {
    mount(kind, rows())
    pick('filter', '[data-latm-filter-group="active"]')
    expect(badge()).toBe('1')
    expect(tickets()).not.toContain('T-2')
    clearFilters()
    expect(popover('filter')).toBeNull()
    expect(badge()).toBe('')
    expect(tickets().sort()).toEqual(['T-1', 'T-2', 'T-3'])
  })

  it('closes the Filter popover when Display opens', () => {
    mount(kind, rows())
    open('filter')
    open('display')
    expect(popover('filter')).toBeNull()
    expect(q('[data-latm-tasks-filter-btn]')!.getAttribute('aria-expanded')).toBe('false')
    expect(q('[data-latm-tasks-display-btn]')!.getAttribute('aria-expanded')).toBe('true')
  })
})

describe.each(KINDS)('display on a %s page', (kind) => {
  const rows = () => [
    row(kind, 1, { title: 'Beta', status: 'TODO' }),
    row(kind, 2, { title: 'Alpha', status: 'In Progress' }),
  ]

  it('groups and shows the Table layout', () => {
    mount(kind, rows())
    groupBy('status')
    pick('display', '[data-latm-task-layout-opt="table"]')
    expect(all('.latm-group').map((g) => g.getAttribute('data-latm-group-key'))).toEqual(
      expect.arrayContaining(['status:TODO', 'status:In Progress'])
    )
    expect(all('.latm-table-row')).toHaveLength(2)
    expect(all('[data-latm-group-opt]', popover('display')!).map((b) => b.textContent)).not.toContain('Project')
  })

  it('scrolls the grouped tables together and stays there after a store update', async () => {
    mount(kind, rows())
    groupBy('status')
    pick('display', '[data-latm-task-layout-opt="table"]')
    const lefts = () => all('.latm-table-scroll-wrap').map((w) => w.scrollLeft)
    const first = q('.latm-table-scroll-wrap')!
    first.scrollLeft = 120
    first.dispatchEvent(new Event('scroll'))
    expect(new Set(lefts())).toEqual(new Set([120]))
    ctx.store.upsertLocalEntity({ ...ctx.store.getAllTasks().at(-1)!, priority: 'High' })
    // The next render's tables get the position once it is in the document.
    await settle()
    expect(new Set(lefts())).toEqual(new Set([120]))
  })

  it('sorts, and removes the sort by clicking it again', () => {
    mount(kind, rows())
    groupBy('none')
    pick('display', '[data-latm-sort-opt="name"]')
    expect(tickets()).toEqual(['T-2', 'T-1'])
    expect(savedView(kind).filter.sortBy).toBe('name')
    pick('display', '[data-latm-sort-opt="name"]')
    expect(savedView(kind).filter.sortBy).toBe('custom')
  })
})

describe.each(KINDS)('what a %s page remembers', (kind) => {
  const rows = () => [row(kind, 1, { priority: 'High' }), row(kind, 2, { status: 'Complete', priority: 'High' })]

  it('survives re-renders, collapsing and reopening the page, writing nothing to the graph', () => {
    mount(kind, rows())
    groupBy('priority')
    pick('display', '[data-latm-task-layout-opt="table"]')
    pick('filter', '[data-latm-filter-group="closed"]')
    closeAllPopovers()
    const expectKept = () => {
      expect(all('.latm-table-row')).toHaveLength(2)
      expect(all('.latm-group').every((g) => g.getAttribute('data-latm-group-key')!.startsWith('priority:'))).toBe(true)
      expect(filteredGroups()).toContain('Closed')
    }
    expectKept()
    render()
    expectKept()
    remount(kind)
    expectKept()
    expectNoGraphWrites()
  })

  it('is read again when the graph changes', () => {
    mount(kind, rows())
    clearFilters()
    ctx.store.lastHydratedGraphUrl = 'graph-b'
    render()
    expect(filteredGroups()).toEqual(['Active', 'Backlog'])
    ctx.store.lastHydratedGraphUrl = GRAPH
    render()
    expect(filteredGroups()).toEqual([])
  })
})

it('keeps a renamed Project’s view', () => {
  mount('project', [row('project', 1)])
  groupBy('none')
  closeAllPopovers()
  ctx.store.renameLocalEntity(project.originalName, 'Projects/(P-1) Renamed')
  remount('project')
  expect(all('.latm-group').map((g) => g.getAttribute('data-latm-group-key'))).toEqual(['all'])
})

describe('quick-add rows', () => {
  const add = (input: HTMLInputElement, title: string) => {
    input.value = title
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  }
  const inputs = () => all('.latm-quick-add-input') as HTMLInputElement[]
  const created = () => vi.mocked(ctx.mutations.createTask).mock.calls.at(-1)![0]

  it('adds to the Project with its group’s status', async () => {
    mount('project', [row('project', 1, { status: 'In Progress' })])
    const input = inputs().find((i) => i.placeholder === 'Add task to In Progress...')!
    add(input, 'New one')
    await settle()
    expect(created()).toMatchObject({ title: 'New one', project: project.originalName, status: 'In Progress' })
  })

  it('adds a subtask of the page’s task in its project, keeping the default status', async () => {
    mount('task', [row('task', 1)])
    expect(inputs().map((i) => i.placeholder)).toEqual(['Add subtask...'])
    pick('filter', '[data-latm-filter-group="backlog"]')
    pick('filter', '[data-latm-filter-group="backlog"]')
    closeAllPopovers()
    add(inputs()[0], 'Child')
    await settle()
    expect(created()).toMatchObject({
      title: 'Child',
      project: project.originalName,
      parentTask: parent.originalName,
    })
    expect(created().status ?? 'TODO').toBe('TODO')
  })

  it('opens the New Task dialog with the same scope from `+`', () => {
    mount('task', [])
    q('[data-latm-quick-add-modal-btn]')!.click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledWith(
      expect.objectContaining({ project: project.originalName, parentTask: parent.originalName })
    )
  })

  it('names the parent below an expanded subtask', () => {
    const sub = row('task', 1)
    mount('task', [sub, row('task', 2, { parentTask: sub.originalName })])
    q('[data-latm-subtask-toggle="T-1"]')!.click()
    expect(q<HTMLInputElement>('[data-latm-add-subtask-input="T-1"]')!.placeholder).toBe('Add subtask to T-1...')
  })
})

describe.each(KINDS)('a quick-add title on a %s page', (kind) => {
  const input = () => q<HTMLInputElement>('.latm-group-body > .latm-quick-add-row .latm-quick-add-input')!
  const enter = () =>
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  /** `createTask`, settled by the test, with the store change that renders the header again. */
  const deferCreate = () => {
    let settleCreate!: (ok: boolean) => void
    vi.mocked(ctx.mutations.createTask).mockImplementation(
      ({ title }) =>
        new Promise((resolve, reject) => {
          settleCreate = (ok) =>
            ok ? resolve({ task: row(kind, 9, { title }), titleChanged: false }) : reject(new Error('no'))
        })
    )
    return (ok: boolean) => settleCreate(ok)
  }

  it('survives a store update with its cursor', () => {
    mount(kind, [row(kind, 1)])
    const before = input()
    before.focus()
    before.value = 'Half typed'
    before.setSelectionRange(4, 6)
    ctx.store.upsertLocalEntity({ ...ctx.store.getAllTasks().at(-1)!, title: 'Renamed' })
    render()
    expect(input()).not.toBe(before)
    expect(input().value).toBe('Half typed')
    expect(document.activeElement).toBe(input())
    expect([input().selectionStart, input().selectionEnd]).toEqual([4, 6])
  })

  it('is ready for the next one after Enter, without repeating the first', async () => {
    mount(kind, [row(kind, 1)])
    const finish = deferCreate()
    input().focus()
    input().value = 'First'
    enter()
    // The new task's store update comes before `createTask` is done; jsdom keeps a disabled
    // input focused, unlike browsers.
    ;(document.activeElement as HTMLElement).blur()
    render()
    expect(input().value).toBe('')
    finish(true)
    await settle()
    expect(input().value).toBe('')
    expect(document.activeElement).toBe(input())
  })

  it('comes back when creating the task fails', async () => {
    mount(kind, [row(kind, 1)])
    const finish = deferCreate()
    input().value = 'First'
    enter()
    render()
    finish(false)
    await settle()
    expect(input().value).toBe('First')
  })
})

describe.each(KINDS)('Subtasks display option on a %s page (T-21325)', (kind) => {
  const top = row(kind, 1)
  const child = row(kind, 2, { parentTask: top.originalName })
  const grandchild = row(kind, 3, { parentTask: child.originalName })
  const pressed = () =>
    all('[data-latm-subtasks-opt][aria-pressed="true"]', open('display')).map((b) => b.textContent)
  const parentOf = (ticket: string) =>
    q(`.latm-task-row[data-latm-task-ticket="${ticket}"] [data-latm-row-parent]`)?.getAttribute('data-latm-row-parent') ??
    null
  /** The top row's parent: the page's own task on a Task page. */
  const topParent = kind === 'task' ? parent.ticketId : null

  it('starts Nested, with subtask toggles and no parent shown', () => {
    mount(kind, [top, child, grandchild])
    expect(pressed()).toEqual(['Nested'])
    expect(tickets()).toEqual(['T-1'])
    expect(all('[data-latm-subtask-toggle]')).toHaveLength(1)
    expect(q('[data-latm-row-parent]')).toBeNull()
    pick('display', '[data-latm-task-layout-opt="table"]')
    expect(q('[data-latm-column="parent"]')).toBeNull()
  })

  it.each(['list', 'table'])('Flat puts every task on one level with its parent (%s), and is remembered', (layout) => {
    mount(kind, [top, child, grandchild])
    pick('display', `[data-latm-task-layout-opt="${layout}"]`)
    pick('display', '[data-latm-subtasks-opt="flat"]')
    expect(pressed()).toEqual(['Flat'])

    const check = () => {
      expect(tickets().sort()).toEqual(['T-1', 'T-2', 'T-3'])
      expect(q('[data-latm-subtask-toggle]')).toBeNull()
      expect(q('[data-latm-subtask-depth]')).toBeNull()
      expect([parentOf('T-1'), parentOf('T-2'), parentOf('T-3')]).toEqual([topParent, 'T-1', 'T-2'])
      expect(q('[data-latm-column="parent"]') !== null).toBe(layout === 'table')
    }
    check()
    groupBy('priority')
    check()
    expect(savedView(kind).showSubtasks).toBe(false)
    closeAllPopovers()
    remount(kind)
    check()

    pick('display', '[data-latm-subtasks-opt="nested"]')
    expect(tickets()).toEqual(['T-1'])
    expect(q('[data-latm-row-parent]')).toBeNull()
    expectNoGraphWrites()
  })

  it('keeps keyboard focus on the picked option', () => {
    mount(kind, [top, child, grandchild])
    const flat = q('[data-latm-subtasks-opt="flat"]', open('display'))!
    flat.focus()
    flat.click()
    expect(flat.isConnected).toBe(true)
    expect(document.activeElement).toBe(flat)
    expect(pressed()).toEqual(['Flat'])
  })

  it.each(['list', 'table'])('the parent pill opens the parent picker, which changes and removes it (%s)', (layout) => {
    mount(kind, [top, child, grandchild])
    pick('display', `[data-latm-task-layout-opt="${layout}"]`)
    pick('display', '[data-latm-subtasks-opt="flat"]')
    closeAllPopovers()
    const pickers = () => all('.latm-parent-task-picker', document)
    const click = (ticket: string) =>
      q(`.latm-task-row[data-latm-task-ticket="${ticket}"] [data-latm-row-action="parent-pick"]`)!.click()
    const choose = (ticket: string) => q(`[data-latm-parent-task="${ticket}"]`, pickers()[0])!.click()

    click('T-3')
    expect(q('[data-latm-parent-task][aria-current="true"]', pickers()[0])!.getAttribute('data-latm-parent-task')).toBe('T-2')
    // The task itself is not offered.
    expect(q('[data-latm-parent-task="T-3"]', pickers()[0])).toBeNull()
    click('T-3')
    expect(pickers()).toHaveLength(0)

    click('T-3')
    choose('T-1')
    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith(grandchild.originalName, {
      parentTask: top.originalName,
    })
    click('T-2')
    choose('')
    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith(child.originalName, { parentTask: null })
  })

  it('shows a changed or renamed parent', () => {
    mount(kind, [top, child, grandchild])
    pick('display', '[data-latm-subtasks-opt="flat"]')
    ctx.store.upsertLocalEntity({ ...ctx.store.getTask(grandchild.originalName)!, parentTask: top.originalName })
    expect(parentOf('T-3')).toBe('T-1')
    // Like `renameEntityTitle`: the page moves, then its subtasks' `parent-task::` follows.
    const renamed = 'Tasks/(T-1) Renamed'
    ctx.store.renameLocalEntity(top.originalName, renamed)
    ctx.store.upsertLocalEntity({ ...ctx.store.getTask(grandchild.originalName)!, parentTask: renamed })
    expect(q('.latm-task-row[data-latm-task-ticket="T-3"] [data-latm-row-parent]')!.textContent).toBe('T-1 Renamed')
  })
})

it('sets a first parent from the empty Parent cell of a flat Table (T-21325)', () => {
  mount('project', [row('project', 1), row('project', 2)])
  pick('display', '[data-latm-task-layout-opt="table"]')
  pick('display', '[data-latm-subtasks-opt="flat"]')
  closeAllPopovers()
  q('.latm-task-row[data-latm-task-ticket="T-2"] [data-latm-row-action="parent-pick"]')!.click()
  q('.latm-parent-task-picker [data-latm-parent-task="T-1"]', document)!.click()
  expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(row('project', 2).originalName, {
    parentTask: row('project', 1).originalName,
  })
})

describe('dragging', () => {
  const pointer = (type: string, y: number) => {
    const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
    return new Ctor(type, { bubbles: true, cancelable: true, clientX: 200, clientY: y, button: 0 })
  }
  /** Lays groups and rows out one below the other, as jsdom has no layout. */
  function layOut(): void {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const list = all('.latm-task-row')
      if (this.matches('.latm-task-row')) return new DOMRect(0, list.indexOf(this) * ROW_PX, 500, ROW_PX)
      if (this.matches('.latm-group')) {
        const own = all('.latm-task-row', this)
        return new DOMRect(0, Math.max(0, list.indexOf(own[0])) * ROW_PX, 500, own.length * ROW_PX)
      }
      return new DOMRect(0, 0, 0, 0)
    })
  }
  async function drag(ticket: string, toY: number): Promise<void> {
    const handle = q(`[data-latm-drag-handle="${ticket}"]`)!
    const fromY = (tickets().indexOf(ticket) + 0.5) * ROW_PX
    handle.dispatchEvent(pointer('pointerdown', fromY))
    document.dispatchEvent(pointer('pointermove', toY))
    document.dispatchEvent(pointer('pointerup', toY))
    await settle()
  }

  it('into another status group of a Task page changes the status and keeps the parent', async () => {
    mount('task', [row('task', 1, { status: 'In Progress' }), row('task', 2, { status: 'TODO' })])
    groupBy('status')
    closeAllPopovers()
    layOut()
    const [first, last] = tickets()
    await drag(last!, 2)
    const target = ctx.store.getAllTasks().find((t) => t.ticketId === first)!
    const moved = ctx.store.getAllTasks().find((t) => t.ticketId === last)!
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(moved.originalName, { status: target.status })
  })

  const flatten = () => {
    pick('display', '[data-latm-subtasks-opt="flat"]')
    closeAllPopovers()
  }

  it.each(KINDS)('in a flat list on a %s page keeps every parent', async (kind) => {
    const top = row(kind, 1)
    const child = row(kind, 2, { parentTask: top.originalName })
    mount(kind, [top, child, row(kind, 3, { status: 'In Progress' })])
    groupBy('status')
    flatten()
    layOut()
    // Reordered within its group, next to its own parent.
    const mates = tickets().filter((t) => t !== 'T-3')
    const [first, last] = mates
    await drag(last!, tickets().indexOf(first) * ROW_PX + 2)
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
    expect(ctx.mutations.updateTaskOrders).toHaveBeenCalled()

    // Into another group: only the group's value changes.
    await drag('T-2', tickets().indexOf('T-3') * ROW_PX + 2)
    expect(vi.mocked(ctx.mutations.updateTaskFields).mock.calls).toEqual([
      [child.originalName, { status: 'In Progress' }],
    ])
  })

  it('in a sorted list asks first, then removes the saved sort', async () => {
    mount('task', [row('task', 1, { title: 'A' }), row('task', 2, { title: 'B' }), row('task', 3, { title: 'C' })])
    pick('display', '[data-latm-sort-opt="name"]')
    closeAllPopovers()
    layOut()
    await drag('T-3', 2)
    expect(savedView('task').filter.sortBy).toBe('name')
    q('[data-latm-remove-sort-confirm="true"]', document)!.click()
    await settle()
    expect(savedView('task').filter.sortBy).toBe('custom')
  })
})

describe('renamed and deleted filter values', () => {
  it('synced from another computer are dropped when the page opens', () => {
    const team = {
      key: 'team',
      label: 'Team',
      type: 'select' as const,
      appliesTo: 'task' as const,
      options: [{ value: 'Core' }],
    }
    const view = createDefaultEntityListView('project')
    saveEntityListView(document, GRAPH, 'P-1', 'project', {
      ...view,
      filter: {
        ...view.filter,
        statuses: ['TODO', 'Renamed'],
        labels: ['bug', 'gone'],
        customFilters: { team: ['Core', 'Old'] },
      },
    })
    const store = createMockStore({
      tasks: [row('project', 1, { labels: ['bug'] })],
      projects: [project],
      settings: { customProperties: [team] },
    })
    store.lastHydratedGraphUrl = GRAPH
    ctx = createMockUiContext({ store })
    const count = () => {
      container.remove()
      container = document.createElement('div')
      document.body.appendChild(container)
      renderProjectHeader(container, ctx, project, projectViewState())
      return badge()
    }
    // Until the graph's settings and tasks are read, nothing is known to be gone.
    store.hasHydratedGraph = false
    expect(count()).toBe('8')
    vi.spyOn(store, 'hasSettledGraphState', 'get').mockReturnValue(true)
    expect(count()).toBe('8')
    store.hasHydratedGraph = true
    expect(count()).toBe('5')
  })

  it('are rewritten in the open page and in saved views', async () => {
    const store = createMockStore({ tasks: [parent], projects: [project], version: 1 })
    store.lastHydratedGraphUrl = GRAPH
    ctx = createMockUiContext({ store })
    const filter = (f: Partial<FilterState>) => {
      const view = createDefaultEntityListView('project')
      return { ...view, filter: { ...view.filter, statusGroups: [], ...f } }
    }
    saveEntityListView(document, GRAPH, 'P-1', 'project', filter({ statuses: ['TODO', 'Gone'], labels: ['old'] }))
    saveEntityListView(document, GRAPH, 'P-2', 'project', filter({ statuses: ['TODO'], labels: ['old'] }))
    const page = { originalName: project.originalName, name: project.lowerName }
    vi.stubGlobal('logseq', {
      Editor: { getCurrentPage: vi.fn(async () => page), exitEditingMode: vi.fn() },
    })
    document.body.innerHTML = `
      <div id="main-content-container"><div class="page"><div class="relative">
        <div class="ls-page-title"><span class="title">${project.originalName}</span></div>
        <div class="page-blocks-inner"></div>
      </div></div></div>
      <div id="right-sidebar"></div>`
    const manager = new PageViewsManager(ctx)
    try {
      await manager.sync()
      container = q('[data-latm-mount="project-header"]', document)!
      expect(badge()).toBe('3')

      const none = { renamedMap: new Map<string, string>(), deletedLower: new Set<string>() }
      manager.rewriteHubStatusFilters(
        { renamedMap: new Map([['todo', 'To Do']]), deletedLower: new Set(['gone']) },
        none
      )
      manager.rewriteHubFilters(
        (f) => ({ ...f, labels: f.labels.map((l) => (l === 'old' ? 'new' : l)) }),
        (f) => f
      )
      store.updateSettings({ ...store.settings })
      manager.refreshMounted()
      container = q('[data-latm-mount="project-header"]', document)!
      expect(badge()).toBe('2')
      // Any change saves the open page's own copy.
      pick('display', '[data-latm-sort-opt="name"]')
      expect(savedView('project').filter).toMatchObject({ sortBy: 'name', statuses: ['To Do'], labels: ['new'] })
      expect(readEntityListView(document, GRAPH, 'P-2', 'project').filter).toMatchObject({
        statuses: ['To Do'],
        labels: ['new'],
      })
    } finally {
      manager.destroy()
      vi.unstubAllGlobals()
    }
  })
})
