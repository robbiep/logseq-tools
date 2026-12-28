import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { extractGraphStateFromSettings, parseGraphStateComment, serializeGraphStateComment } from '../model/graphState'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { SavedView } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockTodoSync, createMockUiContext } from './helpers/factories'

/** T-21299: dragging saved views on the Hub's tabs and in the "N more..." picker. */

const TAB_W = 100
const ROW_H = 30
const TAB = 'data-latm-saved-view'
const ROW = 'data-latm-view-row'

function pointer(type: string, x: number, y: number): Event {
  const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
  return new Ctor(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
}

describe('saved views reordering', () => {
  let container: HTMLElement
  let ctx: UiContext
  let state: TasksHubState
  /** Width of the tab bar; 0 (no layout) shows every tab. */
  let barWidth: number

  const viewOf = (id: string): SavedView => ({
    id,
    name: `View ${id}`,
    preset: 'active',
    viewMode: 'list',
    showSubtasks: true,
    showClosedSubtasks: false,
    filter: createDefaultFilterState(DEFAULT_SETTINGS),
  })
  const el = (attr: string, id: string) => document.querySelector<HTMLElement>(`[${attr}="${id}"]`)!
  const shown = (attr: string) =>
    Array.from(document.querySelectorAll(`[${attr}]`)).map((e) => e.getAttribute(attr)).join('')
  const saved = () => ctx.store.settings.savedViews.map((v) => v.id).join('')
  const savedProjects = () => ctx.store.settings.projectSavedViews.map((v) => v.id).join('')
  const picker = () => document.querySelector<HTMLElement>('.latm-hub-views-popover')
  const openPicker = () => {
    container.querySelector<HTMLElement>('[data-latm-views-more="true"]')!.click()
    // Escape and outside-click listeners attach a tick later.
    vi.advanceTimersByTime(1)
  }

  const press = (target: HTMLElement) => target.dispatchEvent(pointer('pointerdown', 0, 0))
  const move = (x: number, y: number) => document.dispatchEvent(pointer('pointermove', x, y))
  const release = (x: number, y: number) => document.dispatchEvent(pointer('pointerup', x, y))
  const escape = () =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  const dragTab = (id: string, x: number) => {
    press(el(TAB, id))
    move(x, 10)
    release(x, 10)
  }
  const dragRow = (id: string, y: number) => {
    press(el(ROW, id).querySelector<HTMLElement>('[data-latm-select-view]')!)
    move(10, y)
    release(10, y)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    barWidth = 0

    // jsdom has no layout: tabs are laid out left to right, picker rows top to bottom.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const attr = [TAB, ROW].find((a) => this.hasAttribute(a))
      const i = attr ? Array.from(document.querySelectorAll(`[${attr}]`)).indexOf(this) : 0
      const [left, top, width, height] =
        attr === TAB ? [i * TAB_W, 0, TAB_W, 20] : attr === ROW ? [0, i * ROW_H, 200, ROW_H] : [0, 0, 0, 0]
      return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('latm-custom-views-shell') ? barWidth : 0
    })

    const store = createMockStore()
    ctx = createMockUiContext({ store, todoSync: createMockTodoSync({}, store) })
    ctx.store.updateGraphState({
      savedViews: ['a', 'b', 'c', 'd', 'e', 'f'].map(viewOf),
      projectSavedViews: ['x', 'y', 'z'].map((id) => ({
        id,
        name: `Project view ${id}`,
        preset: 'active' as const,
        viewMode: 'list' as const,
        filter: createDefaultProjectFilterState(),
      })),
    })
    state = {
      activePane: 'tasks',
      preset: 'active',
      activeViewId: null,
      activeProjectViewId: null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: 'active',
      projectViewMode: 'list',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: false,
      showSubtasks: true,
      filter: createDefaultFilterState(DEFAULT_SETTINGS),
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
    closeActiveHubPopover()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('reorders tabs by dragging and stores the order in latm-state', () => {
    renderTasksHub(container, ctx, state)
    dragTab('a', 290)
    expect(shown(TAB)).toBe('bcadef')
    expect(saved()).toBe('bcadef')
    expect(savedProjects()).toBe('xyz')

    dragTab('f', 10)
    expect(saved()).toBe('fbcade')

    const comment = serializeGraphStateComment(extractGraphStateFromSettings(ctx.store.settings))
    const stored = parseGraphStateComment(comment).parsed?.savedViews as SavedView[]
    expect(stored.map((v) => v.id).join('')).toBe('fbcade')
  })

  it('reorders the Projects pane views on their own', () => {
    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    dragTab('z', 10)
    expect(shown(TAB)).toBe('zxy')
    expect(savedProjects()).toBe('zxy')
    expect(saved()).toBe('abcdef')
  })

  it('keeps the active view, its unsaved changes and every view as they were', () => {
    state.activeViewId = 'b'
    state.filter.priorities = ['High']
    renderTasksHub(container, ctx, state)
    const before = structuredClone(ctx.store.settings.savedViews)

    dragTab('b', 10)
    expect(saved()).toBe('bacdef')
    expect(state.activeViewId).toBe('b')
    expect(state.filter.priorities).toEqual(['High'])
    expect(el(TAB, 'b').classList.contains('latm-view-tab-dirty')).toBe(true)
    expect(ctx.store.settings.savedViews).toEqual([before[1], before[0], ...before.slice(2)])
  })

  it('still selects a view on a plain click', () => {
    renderTasksHub(container, ctx, state)
    press(el(TAB, 'c'))
    release(1, 1)
    el(TAB, 'c').click()
    expect(state.activeViewId).toBe('c')
    expect(saved()).toBe('abcdef')
  })

  it('changes nothing when a drag is canceled or dropped in place, and never clicks the view', () => {
    renderTasksHub(container, ctx, state)
    const update = vi.spyOn(ctx.store, 'updateGraphState').mockClear()

    press(el(TAB, 'a'))
    move(290, 10)
    escape()
    vi.advanceTimersByTime(50)
    release(290, 10)
    el(TAB, 'a').click()

    press(el(TAB, 'b'))
    move(160, 10)
    release(160, 10)
    el(TAB, 'b').click()

    expect(update).not.toHaveBeenCalled()
    expect(saved()).toBe('abcdef')
    expect(state.activeViewId ?? null).toBeNull()
  })

  it("closes the view's own menu when its tab is dragged, but not on a plain press", () => {
    state.activeViewId = 'a'
    renderTasksHub(container, ctx, state)
    el(TAB, 'a').click()
    vi.advanceTimersByTime(1)
    const menu = () => document.querySelector('.latm-view-context-menu')
    expect(menu()).toBeTruthy()

    press(el(TAB, 'a'))
    release(1, 1)
    expect(menu()).toBeTruthy()

    press(el(TAB, 'a'))
    move(290, 10)
    expect(menu()).toBeNull()
    release(290, 10)
    expect(menu()).toBeNull()
    expect(saved()).toBe('bcadef')
  })

  it('does not save the promoted slot of an active overflowed view', () => {
    barWidth = 520
    state.activeViewId = 'f'
    renderTasksHub(container, ctx, state)
    const visible = shown(TAB)
    expect(visible.endsWith('f')).toBe(true)
    expect(visible.length).toBeGreaterThan(2)
    expect(visible.length).toBeLessThan(6)
    expect(saved()).toBe('abcdef')

    // Dropped past the promoted tab: goes after the last tab that is at its saved place.
    dragTab('a', 1000)
    const others = visible.slice(1, -1)
    expect(saved()).toBe(`${others}a${'bcdef'.slice(others.length)}`)
  })

  describe('in the "N more..." picker', () => {
    beforeEach(() => {
      barWidth = 420
      renderTasksHub(container, ctx, state)
      openPicker()
    })

    it('reorders rows, updates the bar and stays open', () => {
      dragRow('f', 5)
      expect(shown(ROW)).toBe('fabcde')
      expect(saved()).toBe('fabcde')
      expect(shown(TAB).startsWith('fa')).toBe(true)

      dragRow('a', 1000)
      expect(shown(ROW)).toBe('fbcdea')
      expect(saved()).toBe('fbcdea')
      expect(picker()).toBeTruthy()
    })

    it('cancels only the drag on Escape, then closes on the next one', () => {
      press(el(ROW, 'f'))
      move(10, 5)
      escape()
      expect(picker()).toBeTruthy()
      release(10, 5)
      expect(saved()).toBe('abcdef')
      escape()
      expect(picker()).toBeNull()
    })

    it("closes a row's own menu when the row is dragged and keeps the picker open", () => {
      el(ROW, 'f').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      vi.advanceTimersByTime(1)
      const menu = () => document.querySelector('.latm-view-context-menu')
      expect(menu()).toBeTruthy()

      dragRow('f', 5)
      expect(menu()).toBeNull()
      expect(picker()).toBeTruthy()
      expect(saved()).toBe('fabcde')
    })

    it('does not drag while searching or from the row menu button', () => {
      press(el('data-latm-view-row-menu', 'f'))
      move(10, 5)
      release(10, 5)
      expect(saved()).toBe('abcdef')

      const search = picker()!.querySelector<HTMLInputElement>('[data-latm-view-search-input="true"]')!
      search.value = 'View'
      search.dispatchEvent(new Event('input'))
      dragRow('f', 5)
      expect(saved()).toBe('abcdef')

      search.value = ''
      search.dispatchEvent(new Event('input'))
      dragRow('f', 5)
      expect(saved()).toBe('fabcde')
    })
  })
})
