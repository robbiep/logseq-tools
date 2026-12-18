// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

describe('project page task list toggle (U-2-1, RED-5)', () => {
  it('collapses the controls and list together and re-expands them', () => {
    const ctx = createMockUiContext()
    const project = createProjectRecord()
    const container = document.createElement('div')
    document.body.appendChild(container)
    const state: ProjectViewState = {
      search: '',
      groupBy: 'status',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    }
    renderProjectHeader(container, ctx, project, state)
    const toggle = () => container.querySelector<HTMLElement>('[data-latm-tasks-toggle="project"]')!
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(toggle().querySelector('.latm-tasks-toggle-label')!.textContent).toBe('Tasks')
    expect(container.querySelector('[data-latm-tasks-search-btn]')).not.toBeNull()
    expect(container.querySelector('[data-latm-tasks-display-btn]')).not.toBeNull()
    expect(container.querySelector('[data-latm-grouped-list="true"]')).not.toBeNull()

    toggle().click()
    expect(state.tasksCollapsed).toBe(true)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(toggle().querySelector('.latm-tasks-toggle-label')!.textContent).toBe('Tasks')
    expect(container.querySelector('[data-latm-tasks-search-btn]')).toBeNull()
    expect(container.querySelector('[data-latm-tasks-display-btn]')).toBeNull()
    expect(container.querySelector('[data-latm-grouped-list="true"]')).toBeNull()

    toggle().click()
    expect(container.querySelector('[data-latm-tasks-search-btn]')).not.toBeNull()
    expect(container.querySelector('[data-latm-grouped-list="true"]')).not.toBeNull()
    container.remove()
  })
})

describe('project page tasks header: Add Task and progress (U-27, RED-5)', () => {
  const project = createProjectRecord({ numericId: 1, title: 'Alpha' })
  const inProject = { project: project.originalName }
  let container: HTMLElement
  let state: ProjectViewState

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    state = {
      search: '',
      groupBy: 'status',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    }
  })
  afterEach(() => closeActivePicker())

  const toggle = () => container.querySelector<HTMLElement>('[data-latm-tasks-toggle="project"]')!
  const addBtn = () => container.querySelector<HTMLElement>('.latm-split-btn > .latm-btn')!
  const chevron = () => container.querySelector<HTMLElement>('[data-latm-link-task-btn]')!
  const picker = () => document.querySelector<HTMLElement>('[data-latm-mount="task-link-picker"]')
  const progressCount = () => container.querySelector('.latm-tasks-progress-count')?.textContent
  const expectCollapsed = (count: string) => {
    expect(state.tasksCollapsed).toBe(true)
    expect(progressCount()).toBe(count)
    expect(container.querySelector('[data-latm-grouped-list="true"]')).toBeNull()
  }

  it.each([false, true])(
    'keeps both halves in the header, working without toggling (collapsed: %s)',
    (collapsed) => {
      state.tasksCollapsed = collapsed
      const ctx = createMockUiContext({ store: createMockStore({ projects: [project] }) })
      renderProjectHeader(container, ctx, project, state)
      const header = container.querySelector('.latm-tasks-section-header')!
      expect(container.querySelectorAll('.latm-split-btn')).toHaveLength(1)
      // The Add control is the last control on the row.
      expect(header.querySelector('.latm-tasks-controls')!.lastElementChild!.className).toBe('latm-split-btn')
      expect(toggle().contains(addBtn())).toBe(false)

      addBtn().click()
      expect(ctx.openCreateTaskModal).toHaveBeenCalledExactlyOnceWith(inProject)
      chevron().click()
      expect(picker()).not.toBeNull()
      expect(state.tasksCollapsed).toBe(collapsed)
      expect(toggle().getAttribute('aria-expanded')).toBe(String(!collapsed))

      toggle().click()
      expect(state.tasksCollapsed).toBe(!collapsed)
    }
  )

  it('shows completed / total of the assigned tasks beside the label, whatever the filters hide', () => {
    const parent = createTaskRecord({ numericId: 1, ...inProject })
    const tasks = [
      parent,
      createTaskRecord({ numericId: 2, ...inProject, parentTask: parent.originalName }),
      createTaskRecord({ numericId: 3, ...inProject, status: 'Complete' }),
      createTaskRecord({ numericId: 4, ...inProject, status: 'Canceled' }),
      createTaskRecord({ numericId: 6, project: 'Projects/(P-2) Beta' }),
      createTaskRecord({ numericId: 7 }),
    ]
    state.search = 'matches nothing'
    const ctx = createMockUiContext({ store: createMockStore({ tasks, projects: [project] }) })
    renderProjectHeader(container, ctx, project, state)
    // Canceled tasks are left out of the total.
    expect(progressCount()).toBe('1 / 3')
    expect(container.querySelector('.latm-tasks-progress')!.getAttribute('title')).toBe('33% completed')
    toggle().click()
    expectCollapsed('1 / 3')
  })

  it('stays collapsed and updates its progress as tasks are linked, created and removed', async () => {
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
      // The fake's Datalog returns no pre-blocks, so load the subtask's `parent-task::` from its tree.
      await store.refreshPages(['Tasks/(T-2) Ship sub'])
      const todoSync = new TodoSyncManager(store)
      const mutations = new EntityMutations(store, todoSync)
      const ctx: UiContext = createMockUiContext({ store, todoSync, mutations })
      const render = () =>
        renderProjectHeader(container, ctx, store.getProject(project.originalName)!, state)
      store.subscribe(render)
      state.tasksCollapsed = true
      render()
      expectCollapsed('0 / 0')

      // Linking a task brings its subtask along.
      chevron().click()
      picker()!.querySelector<HTMLElement>('[data-latm-link-task="T-1"]')!.click()
      await vi.waitFor(() => expectCollapsed('0 / 2'))

      // Inline create from the picker.
      chevron().click()
      const input = picker()!.querySelector<HTMLInputElement>('.latm-popover-search')!
      input.value = 'Brand new'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      picker()!.querySelector<HTMLElement>('[data-latm-create-task]')!.click()
      await vi.waitFor(() => expectCollapsed('0 / 3'))

      // What the Create Task modal submits.
      const { task: created } = await mutations.createTask({ title: 'From modal', ...inProject })
      expectCollapsed('0 / 4')

      await mutations.updateTaskFields(created.originalName, { project: null })
      expectCollapsed('0 / 3')
    } finally {
      restore()
    }
  })
})
