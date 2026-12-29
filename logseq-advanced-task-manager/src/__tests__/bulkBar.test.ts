import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { BULK_BAR_STEP, pickBulkBarStep } from '../ui/bulkBar'
import type { UiContext } from '../ui/context'
import { destroyLabelTextMeasurers } from '../ui/labelFit'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { clearTasksHubResources, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { projectViewState } from './helpers/headerHarness'
import { FakeResizeObserver } from './helpers/resizeObserver'

describe('pickBulkBarStep (T-21324)', () => {
  it('collapses only as far as the room requires', () => {
    const widths = (step: number) => [600, 400, 300, 200][step]
    expect(pickBulkBarStep(widths, 600)).toBe(BULK_BAR_STEP.full)
    expect(pickBulkBarStep(widths, 599)).toBe(BULK_BAR_STEP.propertyIcons)
    expect(pickBulkBarStep(widths, 399)).toBe(BULK_BAR_STEP.noSelectAll)
    expect(pickBulkBarStep(widths, 299)).toBe(BULK_BAR_STEP.minimal)
    expect(pickBulkBarStep(widths, 100)).toBe(BULK_BAR_STEP.minimal)
  })
})

describe('Bulk action bar on one line (T-21324)', () => {
  let container: HTMLElement
  let ctx: UiContext
  let state: TasksHubState
  /** Width of the bar's host. */
  let room: number

  const project = createProjectRecord({ numericId: 1, title: 'Launch', status: 'Active', tasksExpanded: true })
  const tasks = [1, 2].map((numericId) =>
    createTaskRecord({ numericId, status: 'TODO', project: project.originalName })
  )

  const bar = () => container.querySelector<HTMLElement>('[data-latm-bulk-bar]')
  const isShown = (el: Element) => !el.closest('[hidden]')
  /** Each shown button of the bar: its text, or its accessible name in brackets when only an icon. */
  const shownButtons = () =>
    Array.from(bar()!.querySelectorAll('button'))
      .filter(isShown)
      .map((btn) => {
        const text = Array.from(btn.querySelectorAll('span')).filter(isShown).map((s) => s.textContent).join('')
        return text || `[${btn.getAttribute('aria-label')}]`
      })
  const more = () => bar()!.querySelector<HTMLButtonElement>('[data-latm-bulk-more]')!
  const menu = () => document.querySelector<HTMLElement>('[role="menu"]')
  const menuItems = () => Array.from(menu()!.querySelectorAll<HTMLElement>('[data-latm-menu-item]'))
  const menuItem = (id: string) => menuItems().find((el) => el.getAttribute('data-latm-menu-item') === id)!
  const menuIds = () => menuItems().map((el) => el.getAttribute('data-latm-menu-item'))
  const resizeTo = (width: number) => {
    room = width
    FakeResizeObserver.fireAll()
  }
  const pressEscape = () =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  const selectAllIn = (pane: 'tasks' | 'projects') => {
    state.activePane = pane
    renderTasksHub(container, ctx, state)
    const selector = pane === 'tasks' ? '[data-latm-row-select]' : '[data-latm-project-select]'
    for (const box of container.querySelectorAll<HTMLInputElement>(selector)) box.click()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    FakeResizeObserver.install()
    room = 1000
    // jsdom has no layout: 10px a shown text character, 20px an icon.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      let width = 0
      if (this.matches('.latm-bulk-bar-host')) width = room
      else if (this.matches('.latm-bulk-bar')) {
        const shown = Array.from(this.querySelectorAll('span, svg')).filter(isShown)
        width = shown.reduce((sum, el) => sum + (el.matches('svg') ? 20 : el.textContent!.length * 10), 0)
      }
      return { width, height: 0, left: 0, top: 0, right: width, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    })
    container = document.createElement('div')
    document.body.appendChild(container)
    ctx = createMockUiContext({
      store: createMockStore({
        tasks,
        projects: [project, createProjectRecord({ numericId: 2, title: 'Second', status: 'Active' })],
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
      showSubtasks: true,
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
    clearTasksHubResources(container)
    document.body.innerHTML = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('collapses in order as the room shrinks, keeping button names, and expands again', () => {
    selectAllIn('tasks')
    const icons = ['[Status]', '[Priority]', '[Project]', '[Parent]', '[Dates]', '[Labels]']
    const full = [
      'Select all', 'Status', 'Priority', 'Project', 'Parent', 'Dates', 'Labels', 'Clone', 'Delete',
      '[Clear selection]',
    ]
    expect(shownButtons()).toEqual(full)

    resizeTo(600)
    expect(shownButtons()).toEqual(['Select all', ...icons, 'Clone', 'Delete', '[Clear selection]'])
    resizeTo(400)
    expect(shownButtons()).toEqual([...icons, 'Clone', 'Delete', '[Clear selection]'])
    resizeTo(200)
    expect(shownButtons()).toEqual(['[More actions]', '[Delete]', '[Clear selection]'])
    expect(bar()!.textContent).toContain('2 selected')

    resizeTo(1000)
    expect(shownButtons()).toEqual(full)
  })

  it('fits the bar as soon as it is shown, and stops following its host once it is gone', () => {
    room = 200
    selectAllIn('tasks')
    expect(more().hidden).toBe(false)
    const observers = () => FakeResizeObserver.live().length
    const shown = observers()
    bar()!.querySelector<HTMLButtonElement>('[data-latm-bulk-clear]')!.click()
    expect(bar()).toBeNull()
    expect(observers()).toBe(shown - 1)
  })

  it.each([
    ['tasks', ['status', 'priority', 'project', 'parent', 'dates', 'labels']],
    ['projects', ['status', 'priority', 'dates', 'labels']],
  ] as const)('offers the %s bar\'s properties and Clone in the menu, for the whole selection', async (pane, keys) => {
    room = 200
    selectAllIn(pane)
    const { bulkUpdateTaskFields, bulkUpdateProjectFields, bulkCloneTasks, bulkCloneProjects } = ctx.mutations
    const names = pane === 'tasks'
      ? tasks.map((t) => t.originalName)
      : ctx.store.getAllProjects().map((p) => p.originalName)
    const sameNames = expect.toSatisfy((v: string[]) => [...v].sort().join() === [...names].sort().join())

    more().click()
    expect(menuIds()).toEqual(['edit-properties', 'clone'])
    menuItem('edit-properties').click()
    expect(menuIds()).toEqual(['back', ...keys])
    menuItem('back').click()
    menuItem('edit-properties').click()
    menuItem('priority').click()
    expect(menu()).toBeNull()
    const high = Array.from(document.querySelectorAll<HTMLElement>('.latm-popover .latm-popover-item')).find(
      (el) => el.textContent === 'High'
    )!
    high.click()
    expect(pane === 'tasks' ? bulkUpdateTaskFields : bulkUpdateProjectFields).toHaveBeenCalledWith(
      sameNames,
      { priority: 'High' }
    )
    expect(bar()).not.toBeNull()

    more().click()
    menuItem('clone').click()
    expect(pane === 'tasks' ? bulkCloneTasks : bulkCloneProjects).toHaveBeenCalledWith(sameNames)
  })

  it('sets the Parent of the whole selection from the menu (T-21226)', async () => {
    room = 200
    const target = createTaskRecord({ numericId: 3, status: 'TODO', project: project.originalName })
    ctx = createMockUiContext({ store: createMockStore({ tasks: [...tasks, target], projects: [project] }) })
    renderTasksHub(container, ctx, state)
    for (const { ticketId } of tasks) {
      container.querySelector<HTMLInputElement>(`[data-latm-row-select="${ticketId}"]`)!.click()
    }
    more().click()
    menuItem('edit-properties').click()
    menuItem('parent').click()
    expect(menu()).toBeNull()
    const options = Array.from(document.querySelectorAll<HTMLElement>('[data-latm-parent-task]'))
    // The selected tasks cannot be their own parent.
    expect(options.map((el) => el.getAttribute('data-latm-parent-task')).filter(Boolean)).toEqual([target.ticketId])
    options.at(-1)!.click()
    await vi.runAllTimersAsync()
    const [names, patchFor] = vi.mocked(ctx.mutations.bulkUpdateTaskFields).mock.calls[0]
    expect([...names].sort()).toEqual(tasks.map((t) => t.originalName).sort())
    expect(tasks.map((t) => (typeof patchFor === 'function' ? patchFor(t) : patchFor))).toEqual(
      tasks.map(() => ({ parentTask: target.originalName }))
    )
  })

  it('fits the bar again when fonts finish loading, and stops with the bar', () => {
    const fonts = new EventTarget()
    Object.defineProperty(document, 'fonts', { value: fonts, configurable: true })
    try {
      selectAllIn('tasks')
      const full = shownButtons()
      room = 200
      // No resize fires: only the font load can notice that the bar no longer fits.
      expect(shownButtons()).toEqual(full)
      fonts.dispatchEvent(new Event('loadingdone'))
      expect(isShown(more())).toBe(true)

      const old = bar()!
      old.querySelector<HTMLButtonElement>('[data-latm-bulk-clear]')!.click()
      room = 1000
      fonts.dispatchEvent(new Event('loadingdone'))
      expect(isShown(old.querySelector('[data-latm-bulk-more]')!)).toBe(true)
    } finally {
      destroyLabelTextMeasurers(document)
      Reflect.deleteProperty(document, 'fonts')
    }
  })

  it('leaves Project out where the bar does', () => {
    room = 200
    renderProjectHeader(container, ctx, project, projectViewState())
    container.querySelector<HTMLInputElement>('[data-latm-row-select]')!.click()
    more().click()
    menuItem('edit-properties').click()
    expect(menuIds()).toEqual(['back', 'status', 'priority', 'parent', 'dates', 'labels'])
  })

  it.each(['tasks', 'projects'] as const)('Esc or an outside press closes only the menu first (%s)', (pane) => {
    room = 200
    selectAllIn(pane)
    more().click()
    vi.runAllTimers()
    expect(more().getAttribute('aria-expanded')).toBe('true')
    pressEscape()
    expect(menu()).toBeNull()
    expect(bar()!.textContent).toContain('2 selected')
    expect(document.activeElement).toBe(more())

    more().click()
    vi.runAllTimers()
    const pressOutside = () => {
      for (const type of ['pointerdown', 'mousedown']) {
        document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
      }
    }
    pressOutside()
    expect(menu()).toBeNull()
    expect(bar()!.textContent).toContain('2 selected')

    pressEscape()
    expect(bar()).toBeNull()
  })

  it('closes the menu on a second click, and when the bar gets room for its buttons', () => {
    room = 200
    selectAllIn('tasks')
    more().click()
    expect(menu()).not.toBeNull()
    more().click()
    expect(menu()).toBeNull()

    more().click()
    resizeTo(150)
    expect(menu()).not.toBeNull()
    resizeTo(1000)
    expect(menu()).toBeNull()
    expect(bar()).not.toBeNull()
  })

  it('moves keyboard focus to `...` when Select all makes the bar collapse', () => {
    selectAllIn('tasks')
    const boxes = container.querySelectorAll<HTMLInputElement>('[data-latm-row-select]')
    boxes[1].click()
    const selectAll = bar()!.querySelector<HTMLButtonElement>('[data-latm-bulk-select-all]')!
    selectAll.focus()
    room = 200
    selectAll.click()
    expect(document.activeElement).toBe(more())
  })
})
