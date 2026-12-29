// @vitest-environment jsdom
/** T-21226: a task's parent, set from the Properties table, the drag handle menu and the bulk bar. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { countPopulatedEntityProperties } from '../model/customProperties'
import { getParentTaskCandidates } from '../model/query'
import { parentOutsideProjectWarning } from '../model/taskLinks'
import type { TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { openEntityContextMenu } from '../ui/entityContextMenu'
import { renderEntityPropertiesTable } from '../ui/entityPropertiesTable'
import { assignParentTask } from '../ui/entityPropertyDialogs'
import { renderGroupedList } from '../ui/groupedList'
import { openParentTaskPicker, PARENT_TASK_PICKER_CHUNK } from '../ui/parentTaskPicker'
import { closeAllPopovers, closePopoversAnchoredIn } from '../ui/popoverManager'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const picker = () => document.querySelector<HTMLElement>('.latm-parent-task-picker')
const options = () =>
  Array.from(picker()!.querySelectorAll('[data-latm-parent-task]')).map((r) => r.getAttribute('data-latm-parent-task'))
const option = (id: string) => picker()!.querySelector<HTMLButtonElement>(`[data-latm-parent-task="${id}"]`)!
const warning = () => document.querySelector('[data-latm-picker-clear-confirmation] .latm-option-edit-message')?.textContent
const confirmWarning = () => document.querySelector<HTMLElement>('[data-latm-picker-clear-confirm]')!.click()
const search = (query: string) => {
  const input = picker()!.querySelector('input')!
  input.value = query
  input.dispatchEvent(new Event('input'))
  return input
}

afterEach(() => {
  closeAllPopovers()
  document.body.innerHTML = ''
})

describe('getParentTaskCandidates', () => {
  const a = createTaskRecord({ numericId: 1 })
  const b = createTaskRecord({ numericId: 2, parentTask: a.originalName })
  // The link still has the name `b` had before a rename.
  const c = createTaskRecord({ numericId: 3, parentTask: 'Tasks/(T-2) Old name' })
  const done = createTaskRecord({ numericId: 9, status: 'Complete' })
  const free = createTaskRecord({ numericId: 4 })
  const ids = (edited: TaskRecord[], tasks = [a, b, c, done, free]) =>
    getParentTaskCandidates(tasks, edited, DEFAULT_SETTINGS).map((t) => t.ticketId)

  it('leaves out the edited tasks and all their descendants, open tasks first', () => {
    expect(ids([a])).toEqual(['T-4', 'T-9'])
    expect(ids([b])).toEqual(['T-4', 'T-1', 'T-9'])
    expect(ids([c, free])).toEqual(['T-2', 'T-1', 'T-9'])
  })

  it('ends on a hand-made cycle', () => {
    expect(ids([a], [{ ...a, parentTask: b.originalName }, b, free])).toEqual(['T-4'])
  })
})

describe('parentOutsideProjectWarning', () => {
  const inProject = (numericId: number, project: string | null) => createTaskRecord({ numericId, project })
  const parent = inProject(1, 'Projects/(P-1) Launch')

  it('is null when no task leaves a project', () => {
    expect(parentOutsideProjectWarning([inProject(2, 'projects/(p-1) launch'), inProject(3, null)], parent)).toBeNull()
    // The same project under the name it had before a rename.
    expect(parentOutsideProjectWarning([inProject(2, 'Projects/(P-1) Old name')], parent)).toBeNull()
  })

  it('counts only the selected tasks that leave, and names their projects', () => {
    const tasks = [inProject(2, parent.project), inProject(3, 'Projects/(P-2) Site'), inProject(4, 'Projects/(P-3) App')]
    expect(parentOutsideProjectWarning(tasks.slice(0, 2), parent)).toBe(
      'Parent task not in Project P-2. Setting new parent will remove 1 of the 2 selected tasks from the project.'
    )
    expect(parentOutsideProjectWarning(tasks, parent)).toBe(
      'Parent task not in Projects P-2, P-3. Setting new parent will remove 2 of the 3 selected tasks from their projects.'
    )
  })
})

describe('picker', () => {
  const tasks = [
    createTaskRecord({ numericId: 12, title: 'Login' }),
    createTaskRecord({ numericId: 1, title: 'Release' }),
  ]
  const open = (currentParent: string | null, list = tasks) => {
    const onSelect = vi.fn()
    openParentTaskPicker(document, { left: 0, top: 0, bottom: 0, right: 0 }, {
      tasks: list,
      currentParent,
      settings: DEFAULT_SETTINGS,
      onSelect,
    })
    return onSelect
  }

  it('marks the current parent, or No Parent', () => {
    const marked = () => Array.from(picker()!.querySelectorAll('[aria-current]')).map((r) => r.getAttribute('data-latm-parent-task'))
    open(tasks[1].originalName)
    expect(options()).toEqual(['', 'T-1', 'T-12'])
    expect(marked()).toEqual(['T-1'])
    open(null)
    expect(marked()).toEqual([''])
  })

  it('searches by ticket ID and title and picks with the keyboard', () => {
    const onSelect = open(null)
    search('t-1')
    expect(options()).toEqual(['T-1', 'T-12'])
    search('nothing')
    expect(options()).toEqual([])
    expect(picker()!.textContent).toContain('No matching tasks')
    search('log').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(tasks[0])
    expect(picker()).toBeNull()
  })

  it('reaches tasks past the first chunk with the arrow keys', () => {
    open(null, Array.from({ length: PARENT_TASK_PICKER_CHUNK + 5 }, (_, i) => createTaskRecord({ numericId: i + 1 })))
    expect(options()).toHaveLength(PARENT_TASK_PICKER_CHUNK + 1)
    const input = picker()!.querySelector('input')!
    for (let i = 0; i < PARENT_TASK_PICKER_CHUNK + 2; i++) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    }
    expect(options()).toHaveLength(PARENT_TASK_PICKER_CHUNK + 6)
    expect(option(`T-${PARENT_TASK_PICKER_CHUNK + 1}`).classList.contains('latm-popover-item-active')).toBe(true)
  })
})

describe('entry points', () => {
  const project = createProjectRecord({ numericId: 1 })
  const parent = createTaskRecord({ numericId: 1, title: 'Release', project: project.originalName })
  const child = createTaskRecord({ numericId: 2, title: 'Login', parentTask: parent.originalName, project: project.originalName })
  const grandchild = createTaskRecord({ numericId: 3, parentTask: child.originalName, project: project.originalName })
  const other = createTaskRecord({ numericId: 4 })
  let ctx: UiContext
  let container: HTMLElement

  beforeEach(() => {
    ctx = createMockUiContext({
      store: createMockStore({ tasks: [parent, child, grandchild, other], projects: [project] }),
    })
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  const parentRow = () => container.querySelector<HTMLElement>('[data-latm-prop-row="parent"]')

  it('Properties table: shows, changes and removes the parent', () => {
    container.appendChild(renderEntityPropertiesTable(ctx, child))
    expect(parentRow()!.querySelector('.latm-props-value')!.textContent).toBe('T-1 Release')
    parentRow()!.click()
    expect(options()).toEqual(['', 'T-1', 'T-4'])
    option('T-4').click()
    // T-4 has no project, so the task leaves its own.
    expect(warning()).toBe(
      'Parent task not in Project P-1. Setting new parent will remove this task from the project.'
    )
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
    confirmWarning()
    expect(picker()).toBeNull()
    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith(child.originalName, {
      parentTask: other.originalName,
      project: null,
    })
    parentRow()!.click()
    option('').click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith(child.originalName, { parentTask: null })
  })

  it('Properties table: picking the current parent writes nothing, and its page can be opened', () => {
    container.appendChild(renderEntityPropertiesTable(ctx, child))
    parentRow()!.click()
    option('T-1').click()
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
    parentRow()!.click()
    picker()!.querySelector<HTMLButtonElement>('[data-latm-prop-action="open"]')!.click()
    expect(ctx.openPage).toHaveBeenCalledWith(parent.originalName, false)
  })

  it('cancelling the warning saves nothing and returns to the picker', () => {
    container.appendChild(renderEntityPropertiesTable(ctx, child))
    parentRow()!.click()
    option('T-4').click()
    document.querySelector<HTMLElement>('[data-latm-picker-clear-cancel]')!.click()
    expect(warning()).toBeUndefined()
    expect(document.activeElement).toBe(picker()!.querySelector('input'))
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
  })

  it('closes the warning with the picker, e.g. when its page is left, so it can no longer save', () => {
    container.appendChild(renderEntityPropertiesTable(ctx, child))
    parentRow()!.click()
    option('T-4').click()
    const confirm = document.querySelector<HTMLElement>('[data-latm-picker-clear-confirm]')!
    closePopoversAnchoredIn(container)
    expect(picker()).toBeNull()
    expect(warning()).toBeUndefined()
    confirm.click()
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
  })

  it('Properties table: Empty without a parent, no row on Projects', () => {
    container.appendChild(renderEntityPropertiesTable(ctx, other))
    expect(parentRow()!.querySelector('.latm-props-value')!.textContent).toBe('Empty')
    container.replaceChildren(renderEntityPropertiesTable(ctx, project))
    expect(parentRow()).toBeNull()
  })

  it('counts a set parent as a populated property', () => {
    const count = (task: TaskRecord) => countPopulatedEntityProperties([], task)
    expect(count(child)).toBe(count({ ...child, parentTask: null }) + 1)
  })

  it('drag handle menu: Edit properties › Parent', () => {
    openEntityContextMenu(ctx, other, container)
    const item = (id: string) => document.querySelector<HTMLElement>(`[data-latm-menu-item="${id}"]`)!
    item('edit-properties').click()
    item('parent').click()
    // T-4 has no project to leave: no warning.
    option('T-1').click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(other.originalName, {
      parentTask: parent.originalName,
      project: project.originalName,
    })
  })

  it('does not write when the chosen task was deleted meanwhile', async () => {
    await assignParentTask(ctx, [other.originalName], createTaskRecord({ numericId: 99 }))
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
    expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('no longer exists'), 'warning')
  })
})

describe('writes', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let ctx: UiContext
  const P1 = 'Projects/(P-1) Launch'
  const P2 = 'Projects/(P-2) Site'
  const name = (id: string) => store.getAllTasks().find((t) => t.ticketId === id)!.originalName
  const task = (id: string) => store.getTask(name(id))!
  const links = (id: string) => [task(id).parentTask, task(id).project]

  beforeEach(async () => {
    fake = createFakeLogseq({ pages: [] })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    await mutations.createProject({ title: 'Launch' })
    await mutations.createProject({ title: 'Site' })
    const a = await mutations.createTask({ title: 'A', project: P1, priority: 'High' })
    const b = await mutations.createTask({ title: 'B', project: P1, parentTask: a.task.originalName })
    await mutations.createTask({ title: 'C', project: P1, parentTask: b.task.originalName })
    await mutations.createTask({ title: 'Target', project: P2 })
    ctx = createMockUiContext({ store, mutations })
  })

  afterEach(() => restore())

  it('moves the subtree to the new parent’s project; removing the parent keeps it', async () => {
    await assignParentTask(ctx, [name('T-1')], task('T-4'))
    expect(links('T-1')).toEqual([name('T-4'), P2])
    expect(links('T-2')).toEqual([name('T-1'), P2])
    expect(links('T-3')).toEqual([name('T-2'), P2])
    const block1 = fake.inspect.contents(name('T-1'))[0]
    expect(block1).toContain(`parent-task:: [[${name('T-4')}]]`)
    expect(block1).toContain('priority:: High')

    await assignParentTask(ctx, [name('T-1')], null)
    expect(links('T-1')).toEqual([null, P2])
    expect(fake.inspect.contents(name('T-1'))[0]).not.toContain('parent-task::')
  })

  it('bulk bar: every selected task gets the parent, nested ones too', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderGroupedList(container, ctx, {
      tasks: store.getAllTasks(),
      projects: store.getAllProjects(),
      groupBy: 'none',
      showCompleted: true,
      viewMode: 'list',
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(['T-1', 'T-2'].map((id) => name(id).toLowerCase())),
    })
    for (const id of ['T-1', 'T-2']) container.querySelector<HTMLInputElement>(`[data-latm-row-select="${id}"]`)!.click()
    container.querySelector<HTMLElement>('[data-latm-bulk-action="parent"]')!.click()
    // T-3 is below a selected task.
    expect(options()).toEqual(['', 'T-4'])
    option('T-4').click()
    expect(warning()).toContain('Project P-1. Setting new parent will remove 2 of the 2 selected tasks')
    expect(links('T-1')).toEqual([null, P1])
    confirmWarning()
    await vi.waitFor(() => expect(links('T-2')).toEqual([name('T-4'), P2]))
    expect(links('T-1')).toEqual([name('T-4'), P2])
    expect(links('T-3')).toEqual([name('T-2'), P2])

    await assignParentTask(ctx, [name('T-1'), name('T-2')], null)
    expect(links('T-1')).toEqual([null, P2])
    expect(links('T-2')).toEqual([null, P2])
  })
})
