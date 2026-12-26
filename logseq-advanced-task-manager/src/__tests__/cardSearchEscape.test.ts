// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { UiContext } from '../ui/context'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { getLiveEntityListView } from '../ui/entityTaskList'
import { bindHubSearchEscape } from '../ui/hubSearchEscape'
import { closeActiveModal } from '../ui/modals'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeAllPopovers, hasAnyActivePopover } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { projectViewState, taskViewState } from './helpers/headerHarness'

/** `Escape` layering itself is covered for the Hub in `hubSearchEscape.test.ts`. */
describe('Tasks / Subtasks card search Escape (T-21284)', () => {
  const project = createProjectRecord({ numericId: 1, title: 'Launch', tasksExpanded: true })
  const parent = createTaskRecord({ numericId: 10, title: 'Parent', tasksExpanded: true })
  let main: HTMLElement
  let sidebar: HTMLElement
  let ctx: UiContext

  beforeEach(() => {
    document.body.innerHTML = ''
    main = document.body.appendChild(document.createElement('div'))
    sidebar = document.body.appendChild(document.createElement('div'))
    const links = { project: project.originalName, parentTask: parent.originalName }
    ctx = createMockUiContext({
      store: createMockStore({
        projects: [project],
        tasks: [
          parent,
          createTaskRecord({ numericId: 1, title: 'Alpha task', status: 'TODO', ...links }),
          createTaskRecord({ numericId: 2, title: 'Beta task', status: 'TODO', ...links }),
        ],
      }),
    })
  })

  afterEach(() => {
    closeAllPopovers()
    closeActiveModal()
    clearEntityHeaderControllers(main)
    clearEntityHeaderControllers(sidebar)
    document.body.innerHTML = ''
  })

  const input = (root = main) => root.querySelector<HTMLInputElement>('[data-latm-tasks-search-input]')
  const searchButton = (root = main) => root.querySelector<HTMLButtonElement>('[data-latm-tasks-search-btn]')!
  const rowCount = (root = main) => root.querySelectorAll('.latm-task-row').length

  function pressEscape(init: KeyboardEventInit = {}): KeyboardEvent {
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init })
    ;(document.activeElement ?? document.body).dispatchEvent(e)
    return e
  }

  /** Renders the parent task's page into `root` and searches its subtasks; the input keeps focus. */
  function renderAndSearch(root = main, state = taskViewState()) {
    renderTaskHeader(root, ctx, parent, state)
    searchButton(root).click()
    const el = input(root)!
    el.value = 'alpha'
    el.dispatchEvent(new Event('input'))
    expect(rowCount(root)).toBe(1)
    return state
  }

  function expectSearchKeptThenCleared(): void {
    expect(input()?.value).toBe('alpha')
    expect(pressEscape().defaultPrevented).toBe(true)
    expect(input()).toBeNull()
    expect(rowCount()).toBe(2)
  }

  it('clears and closes an unfocused search without moving focus', () => {
    const state = renderAndSearch()
    input()!.blur()
    expectSearchKeptThenCleared()
    expect(state.search).toBe('')
    expect(state.searchOpen).toBe(false)
    expect(searchButton().getAttribute('aria-pressed')).toBe('false')
    expect(document.activeElement).toBe(document.body)
    expect(pressEscape().defaultPrevented).toBe(false)
  })

  it('returns focus to the Search button when the input was focused', () => {
    renderAndSearch()
    expect(document.activeElement).toBe(input())
    expectSearchKeptThenCleared()
    expect(document.activeElement).toBe(searchButton())
  })

  it('works on Project pages', () => {
    const state = projectViewState({ search: 'alpha' })
    const beta = () => main.querySelector('[data-latm-task-ticket="T-2"]')
    renderProjectHeader(main, ctx, project, state)
    expect(beta()).toBeNull()
    pressEscape()
    expect(input()).toBeNull()
    expect(state.search).toBe('')
    expect(beta()).not.toBeNull()
  })

  it('closes an open, empty search row', () => {
    renderTaskHeader(main, ctx, parent, taskViewState())
    searchButton().click()
    input()!.blur()
    pressEscape()
    expect(input()).toBeNull()
  })

  it.each([false, true])('clears the search after a status was picked (header re-rendered: %s)', (rerender) => {
    const state = renderAndSearch()
    input()!.blur()
    main.querySelector<HTMLElement>('[data-latm-row-action="status"]')!.click()
    document.querySelector<HTMLElement>('[data-latm-mount="status-popover"] .latm-popover-item')!.click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledOnce()
    if (rerender) renderTaskHeader(main, ctx, parent, state)
    expectSearchKeptThenCleared()
  })

  it.each([false, true])('closes an open picker first (search input focused: %s)', (focused) => {
    renderAndSearch()
    main.querySelector<HTMLElement>('[data-latm-row-action="status"]')!.click()
    expect(hasAnyActivePopover()).toBe(true)
    if (focused) input()!.focus()
    else input()!.blur()
    pressEscape()
    expect(hasAnyActivePopover()).toBe(false)
    pressEscape({ repeat: true })
    expectSearchKeptThenCleared()
  })

  it('closes an open modal first', () => {
    renderAndSearch()
    input()!.blur()
    openCreateTaskModal(ctx, {})
    pressEscape()
    expect(document.querySelector('[data-latm-mount="modal"]')).toBeNull()
    expectSearchKeptThenCleared()
  })

  it.each([false, true])('clears a row selection first (search input focused: %s)', (focused) => {
    renderAndSearch()
    main.querySelector<HTMLInputElement>('[data-latm-row-select="T-1"]')!.click()
    if (!focused) input()!.blur()
    expect(main.querySelector('.latm-has-selection')).not.toBeNull()
    pressEscape()
    expect(main.querySelector('.latm-has-selection')).toBeNull()
    expectSearchKeptThenCleared()
  })

  it('leaves Escape to an inline title edit and to other text fields', () => {
    renderAndSearch()
    main.querySelector<HTMLElement>('.latm-task-row .latm-row-title-area')!.click()
    expect(main.querySelector('.latm-row-title-area input')).toBe(document.activeElement)
    pressEscape()
    expect(main.querySelector('.latm-row-title-area input')).toBeNull()

    const editor = document.body.appendChild(document.createElement('textarea'))
    editor.focus()
    expect(pressEscape().defaultPrevented).toBe(false)
    editor.remove()
    expectSearchKeptThenCleared()
  })

  it('leaves Escape to a Logseq block selection', () => {
    renderAndSearch()
    input()!.blur()
    const block = document.body.appendChild(document.createElement('div'))
    block.className = 'ls-block selected'
    expect(pressEscape().defaultPrevented).toBe(false)
    block.remove()
    expectSearchKeptThenCleared()
  })

  it('clears a focused search even while a Logseq block is selected', () => {
    renderAndSearch()
    const block = document.body.appendChild(document.createElement('div'))
    block.className = 'ls-block selected'
    expect(document.activeElement).toBe(input())
    expectSearchKeptThenCleared()
  })

  it.each(['main', 'sidebar'])('clears the search of the view used last (%s), also after it re-rendered', (used) => {
    const [root, other] = used === 'main' ? [main, sidebar] : [sidebar, main]
    const states = new Map([main, sidebar].map((el) => [el, renderAndSearch(el)]))
    input(sidebar)!.blur()
    root
      .querySelector('[data-latm-row-action="status"]')!
      .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    renderTaskHeader(root, ctx, parent, states.get(root)!)
    pressEscape()
    expect(input(root)).toBeNull()
    expect(input(other)?.value).toBe('alpha')
    pressEscape()
    expect(input(other)).toBeNull()
  })

  it.each(['hub', 'card'])('with a searched Hub beside it, clears the one used last (%s)', (used) => {
    let hubActive = true
    const hub = document.body.appendChild(document.createElement('div'))
    const unbind = bindHubSearchEscape(document, {
      owner: hub,
      searchEl: hub,
      isActive: () => hubActive,
      clear: () => (hubActive = false),
    })
    renderAndSearch()
    input()!.blur()
    ;(used === 'hub' ? hub : main).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    pressEscape()
    expect({ hubActive, cardOpen: input() !== null }).toEqual({ hubActive: used !== 'hub', cardOpen: used === 'hub' })
    unbind()
  })

  it('clears one search per press, a focused one first', () => {
    renderAndSearch(main)
    renderAndSearch(sidebar)
    expect(document.activeElement).toBe(input(sidebar))
    pressEscape()
    expect(input(sidebar)).toBeNull()
    expect(input(main)?.value).toBe('alpha')

    renderAndSearch(sidebar)
    input(sidebar)!.blur()
    pressEscape()
    expect([input(main), input(sidebar)].filter(Boolean)).toHaveLength(1)
    pressEscape()
    expect([input(main), input(sidebar)].filter(Boolean)).toHaveLength(0)
  })

  it('keeps the filters and display options', () => {
    const { view } = getLiveEntityListView(ctx, main, parent)
    view.filter = { ...view.filter, statuses: ['TODO'] }
    view.taskViewMode = 'table'
    const before = structuredClone(view)
    renderAndSearch()
    input()!.blur()
    expectSearchKeptThenCleared()
    expect(getLiveEntityListView(ctx, main, parent).view).toEqual(before)
    expect(main.querySelectorAll('.latm-table-row')).toHaveLength(2)
  })

  it('does nothing once the header is unmounted', () => {
    const state = renderAndSearch()
    input()!.blur()
    clearEntityHeaderControllers(main)
    expect(pressEscape().defaultPrevented).toBe(false)
    expect(state.search).toBe('alpha')
  })
})
