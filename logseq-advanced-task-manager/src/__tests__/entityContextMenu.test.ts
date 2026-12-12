import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { clearKeyboardGrab } from '../ui/dragReorder'
import { closeAllPopovers, hasAnyActivePopover } from '../ui/popoverManager'
import { clearProjectHeaderControllers, renderProjectHeader } from '../ui/projectHeader'
import { clearTaskHeaderControllers, renderTaskHeader } from '../ui/taskHeader'
import { renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

/** U-21: the shared Task / Project context action menu and its two triggers. */

const DEFS: CustomPropertyDef[] = [
  { key: 'estimate', label: 'Estimate', type: 'number', appliesTo: 'task' },
  { key: 'billable', label: 'Billable', type: 'checkbox', appliesTo: 'task' },
  { key: 'sponsor', label: 'Sponsor', type: 'text', appliesTo: 'project' },
]

function pointer(type: string, x: number, y: number): Event {
  const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
  return new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
}
const key = (target: EventTarget, k: string) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
const nextTick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('entity context menu (U-21)', () => {
  let container: HTMLDivElement
  let ctx: UiContext
  let task: TaskRecord
  let project: ProjectRecord
  let state: TasksHubState

  const menus = () => document.querySelectorAll<HTMLElement>('[data-latm-mount="entity-context-menu"]')
  const item = (id: string) => menus()[0].querySelector<HTMLButtonElement>(`[data-latm-menu-item="${id}"]`)!
  const itemIds = () =>
    Array.from(menus()[0].querySelectorAll('[data-latm-menu-item]')).map((el) => el.getAttribute('data-latm-menu-item'))
  const mounted = (mount: string) => document.querySelector(`[data-latm-mount="${mount}"]`)
  const taskHandle = (id: string) =>
    container.querySelector<HTMLButtonElement>(`[data-latm-drag-handle="${id}"]`)!
  const projectHandle = (id: string) =>
    container.querySelector<HTMLButtonElement>(`[data-latm-project-drag-handle="${id}"]`)!
  const headerButton = () => container.querySelector<HTMLButtonElement>('.latm-entity-menu-btn')!

  /** A real click: press, optional travel, release, then the browser's `click`. */
  const press = (handle: HTMLElement, travel = 0) => {
    handle.dispatchEvent(pointer('pointerdown', 10, 10))
    if (travel) document.dispatchEvent(pointer('pointermove', 10, 10 + travel))
    document.dispatchEvent(pointer('pointerup', 10, 10 + travel))
    if (handle.isConnected) handle.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  }

  const openProperties = () => item('edit-properties').click()

  const renderHub = (pane: 'tasks' | 'projects') => {
    state.activePane = pane
    renderTasksHub(container, ctx, state)
  }
  const renderTask = () =>
    renderTaskHeader(container, ctx, task, { subtasksCollapsed: false, expandedSubtasks: new Set() })
  const renderProject = () =>
    renderProjectHeader(container, ctx, project, {
      search: '',
      groupBy: 'none',
      sortBy: 'custom',
      sortDir: 'asc',
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    })

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    project = createProjectRecord({ numericId: 1, title: 'Launch', status: 'Active' })
    task = createTaskRecord({ numericId: 1, title: 'Alpha', status: 'Todo', project: project.originalName })
    ctx = createMockUiContext({
      store: createMockStore({
        tasks: [
          task,
          createTaskRecord({ numericId: 2, title: 'Beta', status: 'Todo' }),
          createTaskRecord({ numericId: 3, title: 'Child', status: 'Todo', parentTask: task.originalName }),
        ],
        projects: [project, createProjectRecord({ numericId: 2, title: 'Second', status: 'Active' })],
        settings: { customProperties: DEFS },
      }),
    })
    state = {
      activePane: 'tasks',
      preset: 'all',
      activeViewId: null,
      activeProjectViewId: null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: 'all',
      projectViewMode: 'list',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: false,
      showSubtasks: false,
      filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'none' },
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      legacyCount: 0,
    }
  })

  afterEach(() => {
    closeAllPopovers()
    clearKeyboardGrab(document, 'task')
    clearKeyboardGrab(document, 'project')
    document.body.innerHTML = ''
  })

  describe('drag handles', () => {
    it('opens the task menu on a click, without the page-only raw properties toggle', () => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      expect(menus()).toHaveLength(1)
      expect(menus()[0].getAttribute('aria-label')).toBe('T-1 actions')
      expect(itemIds()).toEqual(['edit-properties', 'copy-reference', 'clone', 'delete'])
      openProperties()
      expect(itemIds()).toEqual([
        'back', 'status', 'priority', 'project', 'scheduled', 'due', 'labels',
        'prop:estimate', 'prop:billable',
      ])
    })

    it.each(['list', 'table', 'grid'] as const)('opens the project menu on a click in the %s layout', (mode) => {
      state.projectViewMode = mode
      renderHub('projects')
      press(projectHandle('P-1'))
      expect(itemIds()).toEqual(['edit-properties', 'copy-reference', 'clone', 'delete'])
      openProperties()
      expect(itemIds()).toEqual([
        'back', 'status', 'priority', 'startDate', 'targetDate', 'labels', 'prop:sponsor',
      ])
    })

    it('opens from the task lists of Task and Project pages', () => {
      renderTask()
      press(taskHandle('T-3'))
      expect(menus()[0].getAttribute('aria-label')).toBe('T-3 actions')
      renderProject()
      expect(menus()).toHaveLength(0)
      press(taskHandle('T-1'))
      expect(menus()[0].getAttribute('aria-label')).toBe('T-1 actions')
    })

    it('does not open after a drag or for a keyboard grab', () => {
      renderHub('tasks')
      press(taskHandle('T-1'), 40)
      expect(menus()).toHaveLength(0)
      key(taskHandle('T-1'), 'Enter')
      expect(taskHandle('T-1').getAttribute('aria-pressed')).toBe('true')
      key(taskHandle('T-1'), 'Enter')
      expect(taskHandle('T-1').getAttribute('aria-pressed')).toBe('false')

      renderHub('projects')
      press(projectHandle('P-1'), 40)
      expect(menus()).toHaveLength(0)
    })

    it('keeps one menu open, and a second click on its handle closes it', () => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      press(taskHandle('T-2'))
      expect(menus()).toHaveLength(1)
      expect(menus()[0].getAttribute('aria-label')).toBe('T-2 actions')
      expect(taskHandle('T-1').hasAttribute('data-latm-menu-open')).toBe(false)
      press(taskHandle('T-2'))
      expect(menus()).toHaveLength(0)
    })

    it('sits beside its handle when it is too tall to fit above or below', () => {
      renderHub('tasks')
      const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const menu = this.matches('.latm-context-menu')
        const left = parseFloat(this.style.left) || 50
        const top = parseFloat(this.style.top) || 400
        return menu ? new DOMRect(left, top, 210, 600) : new DOMRect(50, 400, 18, 22)
      })
      press(taskHandle('T-1'))
      spy.mockRestore()
      expect(menus()[0].style.left).toBe('72px')
    })

    it('keeps the open page when deleting from a list', () => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      item('delete').click()
      expect(ctx.openConfirmDeleteTask).toHaveBeenCalledWith(task, { keepRoute: true })
      renderHub('projects')
      press(projectHandle('P-1'))
      item('delete').click()
      expect(ctx.openConfirmDeleteProject).toHaveBeenCalledWith(project, { keepRoute: true })
    })
  })

  describe('actions', () => {
    it.each([
      ['status', 'status-popover'],
      ['priority', 'picker-popover'],
      ['project', 'picker-popover'],
      ['scheduled', 'date-popover'],
      ['due', 'date-popover'],
      ['labels', 'picker-popover'],
      ['prop:estimate', 'custom-property-popover'],
    ])('replaces the menu with the %s dialog', (id, mount) => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      openProperties()
      item(id).click()
      expect(menus()).toHaveLength(0)
      expect(mounted(mount)).not.toBeNull()
    })

    it.each([
      ['startDate', 'date-popover'],
      ['targetDate', 'date-popover'],
      ['prop:sponsor', 'custom-property-popover'],
    ])('replaces the project menu with the %s dialog', (id, mount) => {
      renderHub('projects')
      press(projectHandle('P-1'))
      openProperties()
      item(id).click()
      expect(menus()).toHaveLength(0)
      expect(mounted(mount)).not.toBeNull()
    })

    it('writes the chosen value through the standard mutation', () => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      openProperties()
      item('status').click()
      document.querySelector<HTMLButtonElement>('[data-status-name="In Progress"]')!.click()
      expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(task.originalName, { status: 'In Progress' })
    })

    it('toggles a checkbox property directly, from its current value', () => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      openProperties()
      expect(item('prop:billable').getAttribute('aria-checked')).toBe('false')
      // Changed elsewhere without a re-render: the entry must act on the stored record.
      const stored = { ...task, customProperties: { billable: 'true' } }
      ctx.store.upsertLocalEntities([stored])
      item('prop:billable').click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(
        expect.objectContaining({ originalName: task.originalName }), 'billable', false
      )
      expect(hasAnyActivePopover()).toBe(false)

      press(taskHandle('T-1'))
      openProperties()
      expect(item('prop:billable').getAttribute('aria-checked')).toBe('true')
    })

    it('clones one task or project with the bulk clone logic', async () => {
      const copy = createTaskRecord({ numericId: 9, title: 'Clone of Alpha', status: 'Todo' })
      vi.mocked(ctx.mutations.bulkCloneTasks).mockResolvedValue([copy])
      renderHub('tasks')
      press(taskHandle('T-1'))
      item('clone').click()
      expect(ctx.mutations.bulkCloneTasks).toHaveBeenCalledWith([task.originalName])
      await nextTick()
      expect(ctx.showToast).toHaveBeenCalledWith('Cloned T-1 as T-9', 'info')

      renderProject()
      headerButton().click()
      item('clone').click()
      expect(ctx.mutations.bulkCloneProjects).toHaveBeenCalledWith([project.originalName])
    })

    it('offers no property editing on page headers, which show every property as a pill', () => {
      const ids = ['raw-props', 'copy-reference', 'clone', 'delete']
      renderTask()
      headerButton().click()
      expect(itemIds()).toEqual(ids)
      renderProject()
      headerButton().click()
      expect(itemIds()).toEqual(ids)
    })

    it('copies the page reference under its current name, from both triggers', () => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      item('copy-reference').click()
      expect(ctx.copyToClipboard).toHaveBeenLastCalledWith('[[Tasks/(T-1) Alpha]]')
      expect(menus()).toHaveLength(0)
      renderProject()
      headerButton().click()
      item('copy-reference').click()
      expect(ctx.copyToClipboard).toHaveBeenLastCalledWith('[[Projects/(P-1) Launch]]')
    })

    it('switches between the actions and the property submenu, by click or arrow keys', () => {
      renderHub('tasks')
      press(taskHandle('T-1'))
      expect(document.activeElement).toBe(item('edit-properties'))
      key(document.activeElement!, 'ArrowRight')
      expect(menus()).toHaveLength(1)
      expect(document.activeElement).toBe(item('status'))
      key(document.activeElement!, 'ArrowLeft')
      expect(document.activeElement).toBe(item('edit-properties'))
      openProperties()
      item('back').click()
      expect(itemIds()).toContain('clone')
    })

    it('hides the raw properties toggle when raw properties always show', () => {
      ctx.store.settings = { ...ctx.store.settings, hideRawPropertiesOnEntityPages: false }
      renderTask()
      headerButton().click()
      expect(itemIds()).not.toContain('raw-props')
    })
  })

  describe('dismissal and focus', () => {
    it('closes on Escape (returning focus) and on an outside press, not on one inside', async () => {
      renderTask()
      headerButton().click()
      expect(headerButton().getAttribute('aria-expanded')).toBe('true')
      expect(document.activeElement).toBe(item('raw-props'))
      await nextTick()
      key(document.activeElement!, 'Escape')
      expect(menus()).toHaveLength(0)
      expect(document.activeElement).toBe(headerButton())
      expect(headerButton().getAttribute('aria-expanded')).toBe('false')

      headerButton().click()
      await nextTick()
      item('clone').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      expect(menus()).toHaveLength(1)
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      expect(menus()).toHaveLength(0)
      expect(hasAnyActivePopover()).toBe(false)
    })

    it('toggles closed on a full mouse click of the header button', async () => {
      renderTask()
      headerButton().click()
      await nextTick()
      headerButton().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      headerButton().click()
      expect(menus()).toHaveLength(0)
    })

    it('moves focus with the arrow keys, wrapping around', () => {
      renderTask()
      headerButton().click()
      key(document.activeElement!, 'ArrowUp')
      expect(document.activeElement).toBe(item('delete'))
      key(document.activeElement!, 'ArrowDown')
      key(document.activeElement!, 'ArrowDown')
      expect(document.activeElement).toBe(item('copy-reference'))
    })

    it('closes when its trigger is re-rendered or unmounted', () => {
      for (const pane of ['tasks', 'projects'] as const) {
        renderHub(pane)
        press(pane === 'tasks' ? taskHandle('T-1') : projectHandle('P-1'))
        expect(menus()).toHaveLength(1)
        renderHub(pane)
        expect(menus()).toHaveLength(0)
      }
      renderTask()
      headerButton().click()
      clearTaskHeaderControllers(container)
      expect(menus()).toHaveLength(0)
      renderProject()
      headerButton().click()
      clearProjectHeaderControllers(container)
      expect(menus()).toHaveLength(0)
      expect(hasAnyActivePopover()).toBe(false)
    })

    it('closes with every other popover on unload', () => {
      renderTask()
      headerButton().click()
      closeAllPopovers()
      expect(menus()).toHaveLength(0)
    })
  })
})
