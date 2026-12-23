import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { HubPane } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { createCommentThread } from '../ui/commentThread'
import type { UiContext } from '../ui/context'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal } from '../ui/modals'
import { closeAllPopovers, hasAnyActivePopover } from '../ui/popoverManager'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { clearTasksHubResources, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { comment, commentsBox } from './helpers/commentHarness'
import {
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const PANES: Array<{ pane: HubPane; query: string; row: string }> = [
  { pane: 'tasks', query: 'alpha', row: '.latm-task-row' },
  { pane: 'projects', query: 'alpha', row: '[data-latm-project-select]' },
  { pane: 'legacy', query: 'alpha', row: '.latm-legacy-row' },
]

describe('Tasks Hub search Escape (T-21236)', () => {
  let container: HTMLDivElement
  let state: TasksHubState
  let ctx: UiContext

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    const store = createMockStore({
      tasks: [
        createTaskRecord({ numericId: 1, title: 'Alpha task', status: 'TODO' }),
        createTaskRecord({ numericId: 2, title: 'Beta task', status: 'TODO' }),
      ],
      projects: [
        createProjectRecord({ numericId: 1, title: 'Alpha project', status: 'Active' }),
        createProjectRecord({ numericId: 2, title: 'Beta project', status: 'Active' }),
      ],
    })
    ctx = createMockUiContext({ store, todoSync: createMockTodoSync({}, store) })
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
      filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'none' },
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: ['Alpha todo', 'Beta todo'].map((content, i) => ({
        uuid: `blk-${i}`,
        marker: 'TODO',
        content,
        pageOriginalName: 'Notes',
        pageLowerName: 'notes',
      })),
      legacyLoading: false,
      legacyCount: 2,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
    }
  })

  afterEach(() => {
    clearTasksHubResources(container)
    closeAllPopovers()
    closeActiveSettingsDrawer()
    closeActiveModal()
    document.body.innerHTML = ''
  })

  const searchInput = () => container.querySelector<HTMLInputElement>('.latm-search-input')
  const rowCount = (selector: string) => container.querySelectorAll(selector).length
  const taskRows = () => rowCount('.latm-task-row')

  function search(query: string): void {
    container.querySelector<HTMLButtonElement>('[data-latm-open-search="true"]')!.click()
    const input = searchInput()!
    input.value = query
    input.dispatchEvent(new Event('input'))
  }

  /** Dispatches Escape where a real key press goes: the focused element. */
  function pressEscape(init: KeyboardEventInit = {}): KeyboardEvent {
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init })
    ;(document.activeElement ?? document.body).dispatchEvent(e)
    return e
  }

  function renderWithFocusedSearch(): void {
    renderTasksHub(container, ctx, state)
    search('alpha')
    expect(document.activeElement).toBe(searchInput())
    expect(taskRows()).toBe(1)
  }

  function renderWithUnfocusedSearch(): void {
    renderWithFocusedSearch()
    searchInput()!.blur()
  }

  /** The next Escape after another layer took one clears the search. */
  function expectSearchKeptThenCleared(): void {
    expect(searchInput()?.value).toBe('alpha')
    expect(state.filter.search).toBe('alpha')
    pressEscape()
    expect(searchInput()).toBeNull()
    expect(state.filter.search).toBe('')
    expect(taskRows()).toBe(2)
  }

  describe.each(PANES)('$pane pane', ({ pane, query, row }) => {
    it.each([true, false])('clears and collapses the search (input focused: %s)', (focused) => {
      state.activePane = pane
      renderTasksHub(container, ctx, state)
      expect(rowCount(row)).toBe(2)
      search(query)
      expect(rowCount(row)).toBe(1)
      if (!focused) searchInput()!.blur()

      expect(pressEscape().defaultPrevented).toBe(true)
      expect(searchInput()).toBeNull()
      expect(container.querySelector('[data-latm-open-search="true"]')).toBeTruthy()
      expect(state.searchExpanded).toBe(false)
      expect(rowCount(row)).toBe(2)
    })
  })

  it('still clears the search after a full re-render, and leaves Escape alone without one', () => {
    renderWithUnfocusedSearch()
    renderTasksHub(container, ctx, state)
    expectSearchKeptThenCleared()
    expect(pressEscape().defaultPrevented).toBe(false)
  })

  it('does nothing once the Hub is unmounted', () => {
    renderWithUnfocusedSearch()
    clearTasksHubResources(container)
    expect(pressEscape().defaultPrevented).toBe(false)
    expect(state.filter.search).toBe('alpha')
  })

  it('ignores the key repeats of a held Escape', () => {
    renderWithUnfocusedSearch()
    pressEscape({ repeat: true })
    expectSearchKeptThenCleared()
  })

  const openRowStatusPicker = () => {
    container.querySelector<HTMLElement>('[data-latm-row-action="status"]')!.click()
    expect(hasAnyActivePopover()).toBe(true)
  }

  it('closes an open picker first', () => {
    renderWithUnfocusedSearch()
    openRowStatusPicker()
    pressEscape()
    expect(hasAnyActivePopover()).toBe(false)
    expectSearchKeptThenCleared()
  })

  it('clears the search after a property was picked', () => {
    renderWithUnfocusedSearch()
    openRowStatusPicker()
    document
      .querySelector<HTMLElement>('[data-latm-mount="status-popover"] .latm-popover-item')!
      .click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledOnce()
    expect(hasAnyActivePopover()).toBe(false)
    expectSearchKeptThenCleared()
  })

  it('closes an open row context menu first', () => {
    renderWithUnfocusedSearch()
    container.querySelector<HTMLElement>('[data-latm-drag-handle="T-1"]')!.click()
    expect(document.querySelector('[data-latm-mount="entity-context-menu"]')).toBeTruthy()
    pressEscape()
    expect(document.querySelector('[data-latm-mount="entity-context-menu"]')).toBeNull()
    expectSearchKeptThenCleared()
  })

  it('closes an open Hub popover first', async () => {
    renderWithUnfocusedSearch()
    container.querySelector<HTMLButtonElement>('[data-latm-open-filter="true"]')!.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    pressEscape()
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
    expectSearchKeptThenCleared()
  })

  it('closes an open modal first', () => {
    renderWithUnfocusedSearch()
    openCreateTaskModal(ctx, {})
    pressEscape()
    expect(document.querySelector('[data-latm-mount="modal"]')).toBeNull()
    expectSearchKeptThenCleared()
  })

  it('closes the settings drawer first', () => {
    renderWithUnfocusedSearch()
    openSettingsDrawer(ctx)
    pressEscape()
    expect(document.querySelector('[data-latm-mount="settings-drawer"]')).toBeNull()
    expectSearchKeptThenCleared()
  })

  it('cancels an inline title edit first', () => {
    renderWithUnfocusedSearch()
    container.querySelector<HTMLElement>('.latm-row-title-area')!.click()
    expect(container.querySelector('.latm-row-title-area input')).toBe(document.activeElement)
    pressEscape()
    expect(container.querySelector('.latm-row-title-area input')).toBeNull()
    expectSearchKeptThenCleared()
  })

  it('leaves the quick-add input first', () => {
    renderWithUnfocusedSearch()
    const quickAdd = container.querySelector<HTMLInputElement>('.latm-quick-add-input')!
    quickAdd.focus()
    pressEscape()
    expect(document.activeElement).not.toBe(quickAdd)
    expectSearchKeptThenCleared()
  })

  it('leaves Escape to a text field outside the Hub', () => {
    renderWithUnfocusedSearch()
    const editor = document.createElement('textarea')
    document.body.appendChild(editor)
    editor.focus()
    expect(pressEscape().defaultPrevented).toBe(false)
    editor.remove()
    expectSearchKeptThenCleared()
  })

  it.each([false, true])('clears a row selection first (after a re-render: %s)', (rerender) => {
    renderWithUnfocusedSearch()
    container.querySelector<HTMLInputElement>('[data-latm-row-select="T-1"]')!.click()
    expect(state.selectedTasks?.size).toBe(1)
    if (rerender) renderTasksHub(container, ctx, state)
    pressEscape()
    expect(state.selectedTasks?.size).toBe(0)
    expectSearchKeptThenCleared()
  })

  it.each([false, true])('cancels a comment delete confirmation outside the Hub first (with a row selection: %s)', (selecting) => {
    renderWithUnfocusedSearch()
    if (selecting) container.querySelector<HTMLInputElement>('[data-latm-row-select="T-1"]')!.click()
    const task = createTaskRecord({ numericId: 1, title: 'Alpha task', status: 'TODO', uuid: 'task-1' })
    const store = createMockStore({ tasks: [task] })
    store.setLocalComments('task-1', [commentsBox('box', [comment('c-1', 'Hello')])])
    const thread = createCommentThread(createMockUiContext({ store }), task)
    document.body.appendChild(thread.el)
    const confirm = thread.el.querySelector<HTMLElement>('.latm-comment-confirm')!
    thread.el.querySelector<HTMLButtonElement>('[aria-label^="Delete"]:not([role="group"])')!.click()
    expect(confirm.hidden).toBe(false)
    expect(confirm.contains(document.activeElement)).toBe(true)

    pressEscape()
    expect(confirm.hidden).toBe(true)
    ;(document.activeElement as HTMLElement).blur()
    if (selecting) {
      expect(state.selectedTasks?.size).toBe(1)
      pressEscape()
      expect(state.selectedTasks?.size).toBe(0)
    }
    expectSearchKeptThenCleared()
    thread.destroy()
  })

  it('clears a row selection first while the search input keeps focus', () => {
    renderWithFocusedSearch()
    container.querySelector<HTMLInputElement>('[data-latm-row-select="T-1"]')!.click()
    expect(state.selectedTasks?.size).toBe(1)
    expect(document.activeElement).toBe(searchInput())
    pressEscape()
    expect(state.selectedTasks?.size).toBe(0)
    expectSearchKeptThenCleared()
  })

  it('keeps the search while the Escape that closed a picker is held in the search input', () => {
    renderWithFocusedSearch()
    openRowStatusPicker()
    searchInput()!.focus()
    pressEscape()
    expect(hasAnyActivePopover()).toBe(false)
    pressEscape({ repeat: true })
    expectSearchKeptThenCleared()
  })

  it('collapses an expanded, empty search', () => {
    renderTasksHub(container, ctx, state)
    container.querySelector<HTMLButtonElement>('[data-latm-open-search="true"]')!.click()
    expect(document.activeElement).toBe(searchInput())
    pressEscape()
    expect(searchInput()).toBeNull()
  })

  it('cancels a pointer drag first', () => {
    renderWithUnfocusedSearch()
    const pointer = (type: string, clientY: number) =>
      new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 10, clientY })
    container.querySelector('[data-latm-drag-handle="T-1"]')!.dispatchEvent(pointer('pointerdown', 10))
    document.dispatchEvent(pointer('pointermove', 60))
    expect(document.body.classList.contains('latm-dragging-active')).toBe(true)
    pressEscape()
    expect(document.body.classList.contains('latm-dragging-active')).toBe(false)
    expectSearchKeptThenCleared()
  })

  it('cancels a keyboard reorder first', () => {
    renderWithUnfocusedSearch()
    const handle = container.querySelector<HTMLButtonElement>('[data-latm-drag-handle="T-1"]')!
    handle.focus()
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    expect(handle.getAttribute('aria-pressed')).toBe('true')
    pressEscape()
    expect(handle.getAttribute('aria-pressed')).toBe('false')
    expectSearchKeptThenCleared()
  })

  it('leaves Escape to a Logseq block selection', () => {
    renderWithUnfocusedSearch()
    const block = document.createElement('div')
    block.className = 'ls-block selected'
    document.body.appendChild(block)
    expect(pressEscape().defaultPrevented).toBe(false)
    block.classList.remove('selected')
    expectSearchKeptThenCleared()
  })

  it('clears only the focused search when two Hubs are searching', () => {
    renderWithUnfocusedSearch()
    const sidebar = document.createElement('div')
    document.body.appendChild(sidebar)
    renderTasksHub(sidebar, ctx, { ...state, filter: { ...state.filter } }, { compact: true })
    sidebar.querySelector<HTMLInputElement>('.latm-search-input')!.focus()
    pressEscape()
    expect(sidebar.querySelector('.latm-search-input')).toBeNull()
    clearTasksHubResources(sidebar)
    sidebar.remove()
    expectSearchKeptThenCleared()
  })

  it('yields to an open Logseq modal but not to its closed, still mounted root', () => {
    renderWithUnfocusedSearch()
    const modal = document.createElement('div')
    modal.className = 'ui__modal'
    modal.style.zIndex = '999'
    document.body.appendChild(modal)
    expect(pressEscape().defaultPrevented).toBe(false)
    modal.style.zIndex = '-1'
    expectSearchKeptThenCleared()
  })
})
