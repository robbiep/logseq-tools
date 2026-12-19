// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import type { EntityRecord } from '../model/types'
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

/**
 * Wires the Tasks toggle like the app: `updateEntityTasksExpanded`'s optimistic store update
 * (RED-12) re-renders the header via `render`.
 */
function wireTasksToggle(ctx: UiContext, render: () => void) {
  const spy = vi.fn(async (entity: EntityRecord, expanded: boolean) => {
    ctx.store.upsertLocalEntity({ ...entity, tasksExpanded: expanded })
    render()
  })
  ctx.mutations.updateEntityTasksExpanded = spy
  return spy
}

describe('project page task list toggle (U-2-1, RED-5, RED-12)', () => {
  it('starts collapsed, expands the controls and list together and collapses them again', () => {
    const project = createProjectRecord()
    const ctx = createMockUiContext({ store: createMockStore({ projects: [project] }) })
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
    const write = wireTasksToggle(ctx, () =>
      renderProjectHeader(container, ctx, ctx.store.getProject(project.lowerName)!, state)
    )
    renderProjectHeader(container, ctx, project, state)
    const toggle = () => container.querySelector<HTMLElement>('[data-latm-tasks-toggle="project"]')!
    const expectExpanded = (expanded: boolean) => {
      expect(toggle().getAttribute('aria-expanded')).toBe(String(expanded))
      expect(toggle().querySelector('.latm-tasks-toggle-label')!.textContent).toBe('Tasks')
      expect(container.querySelector('[data-latm-tasks-search-btn]') !== null).toBe(expanded)
      expect(container.querySelector('[data-latm-tasks-display-btn]') !== null).toBe(expanded)
      expect(container.querySelector('[data-latm-grouped-list="true"]') !== null).toBe(expanded)
    }
    // No saved state: collapsed (RED-12).
    expect(project.tasksExpanded).toBe(false)
    expectExpanded(false)

    toggle().click()
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ lowerName: project.lowerName }), true)
    expectExpanded(true)

    toggle().click()
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ lowerName: project.lowerName, tasksExpanded: true }), false)
    expectExpanded(false)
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
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(progressCount()).toBe(count)
    expect(container.querySelector('[data-latm-grouped-list="true"]')).toBeNull()
  }

  it.each([false, true])(
    'keeps both halves in the header, working without toggling (collapsed: %s)',
    (collapsed) => {
      const saved = { ...project, tasksExpanded: !collapsed }
      const ctx = createMockUiContext({ store: createMockStore({ projects: [saved] }) })
      const write = wireTasksToggle(ctx, () => {})
      renderProjectHeader(container, ctx, saved, state)
      const header = container.querySelector('.latm-tasks-section-header')!
      expect(container.querySelectorAll('.latm-split-btn')).toHaveLength(1)
      // The Add control is the last control on the row.
      expect(header.querySelector('.latm-tasks-controls')!.lastElementChild!.className).toBe('latm-split-btn')
      expect(toggle().contains(addBtn())).toBe(false)

      addBtn().click()
      expect(ctx.openCreateTaskModal).toHaveBeenCalledExactlyOnceWith(inProject)
      chevron().click()
      expect(picker()).not.toBeNull()
      expect(write).not.toHaveBeenCalled()
      expect(toggle().getAttribute('aria-expanded')).toBe(String(!collapsed))

      toggle().click()
      expect(write).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lowerName: project.lowerName }), collapsed)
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
    const saved = { ...project, tasksExpanded: true }
    const ctx = createMockUiContext({ store: createMockStore({ tasks, projects: [saved] }) })
    wireTasksToggle(ctx, () => renderProjectHeader(container, ctx, ctx.store.getProject(project.lowerName)!, state))
    renderProjectHeader(container, ctx, saved, state)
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
      // No saved toggle state: collapsed (RED-12).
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
