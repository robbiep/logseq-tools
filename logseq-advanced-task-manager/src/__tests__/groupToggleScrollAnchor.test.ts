// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { Priority } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { renderGroupedList, type GroupedListOptions } from '../ui/groupedList'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

/**
 * U-76: expanding or collapsing a group keeps the clicked group header still, so its rows
 * open and close below it, in the Tasks grouped list (Tasks Hub pane and Project page tasks
 * subsection, both `renderGroupedList`) and in the Tasks Hub's Projects pane.
 *
 * jsdom has no layout, so the content is laid out by hand: every group header and row stacks
 * below the previous one inside a fake scroller whose `scrollTop` shifts them all and, like a
 * browser, is clamped to the scroll range of the current content.
 */
const LAID_OUT = '.latm-group-header, .latm-task-row, .latm-proj-list-row'
const HEADER_H = 30
const ROW_H = 44
const VIEWPORT_H = 400

let scroller: HTMLElement
let root: HTMLElement
let rawScrollTop = 0

function heightOf(el: Element): number {
  return el.classList.contains('latm-group-header') ? HEADER_H : ROW_H
}

function contentHeight(): number {
  let h = 0
  for (const el of Array.from(root.querySelectorAll(LAID_OUT))) h += heightOf(el)
  return h
}

const maxScrollTop = () => Math.max(0, contentHeight() - VIEWPORT_H)
const clampScroll = (v: number) => Math.min(Math.max(0, v), maxScrollTop())

function topOf(el: Element): number {
  let y = 0
  for (const other of Array.from(root.querySelectorAll(LAID_OUT))) {
    if (other === el) break
    y += heightOf(other)
  }
  return y - scroller.scrollTop
}

/** The group header labelled `label`, looked up afresh (re-renders replace it). */
function headerOf(label: string): HTMLElement {
  const header = Array.from(root.querySelectorAll<HTMLElement>('.latm-group-header')).find(
    (h) => h.querySelector('.latm-group-label')?.textContent === label
  )
  if (!header) throw new Error(`no group header "${label}"`)
  return header
}

function toggle(label: string): void {
  headerOf(label).querySelector<HTMLButtonElement>('.latm-group-toggle')!.click()
}

/** Scrolls so the `label` header sits `offset` px below the scroller's top. */
function scrollHeaderTo(label: string, offset: number): void {
  scroller.scrollTop = 0
  scroller.scrollTop = topOf(headerOf(label)) - offset
  expect(topOf(headerOf(label))).toBe(offset)
}

beforeEach(() => {
  scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  root = document.createElement('div')
  scroller.appendChild(root)
  document.body.appendChild(scroller)

  rawScrollTop = 0
  Object.defineProperty(scroller, 'scrollTop', {
    // Reading scrollTop after the content shrank yields (and keeps) the clamped value.
    get: () => (rawScrollTop = clampScroll(rawScrollTop)),
    set: (v: number) => {
      rawScrollTop = clampScroll(v)
    },
    configurable: true,
  })
  Object.defineProperty(scroller, 'scrollHeight', { get: () => 100000, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { get: () => VIEWPORT_H, configurable: true })
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 0 } as DOMRect)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const laidOut = this.isConnected && root.contains(this) && this.matches(LAID_OUT)
    const top = laidOut ? topOf(this) : 0
    const height = laidOut ? heightOf(this) : 0
    return { top, bottom: top + height, height } as DOMRect
  })
})

afterEach(() => {
  closeActiveHubPopover()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

/** `perGroup` tasks (or projects) in each of Urgent, High, Medium and Low. */
function byPriority<T>(perGroup: number, make: (numericId: number, priority: Priority) => T): T[] {
  const out: T[] = []
  let id = 1
  for (const priority of ['Urgent', 'High', 'Medium', 'Low'] as Priority[]) {
    for (let i = 0; i < perGroup; i++) out.push(make(id++, priority))
  }
  return out
}

describe('Tasks grouped list group toggle (Tasks Hub pane, Project page tasks)', () => {
  const tasks = byPriority(5, (numericId, priority) => createTaskRecord({ numericId, priority }))

  function renderList(collapsed: string[]): GroupedListOptions {
    const ctx = createMockUiContext({ store: createMockStore({ tasks }) })
    const opts: GroupedListOptions = {
      groupBy: 'priority',
      tasks,
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
    }
    renderGroupedList(root, ctx, opts)
    // Collapse through the UI so the groups' real keys are used.
    for (const label of collapsed) {
      toggle(label)
    }
    return opts
  }

  it('expands a collapsed first group below its header instead of keeping the next group still', () => {
    renderList(['Urgent'])
    expect(topOf(headerOf('Urgent'))).toBe(0)
    expect(topOf(headerOf('High'))).toBe(HEADER_H)

    toggle('Urgent')

    expect(root.querySelectorAll('.latm-group-collapsed')).toHaveLength(0)
    expect(topOf(headerOf('Urgent'))).toBe(0)
    expect(scroller.scrollTop).toBe(0)
    // The opened rows push the next group down.
    expect(topOf(headerOf('High'))).toBe(HEADER_H + 5 * ROW_H)
  })

  it('keeps a clicked header still when the rows above the viewport belong to another group', () => {
    renderList(['High'])
    // High's header at the very top: the first visible row is Medium's.
    scrollHeaderTo('High', 0)
    const before = scroller.scrollTop

    toggle('High')

    expect(topOf(headerOf('High'))).toBe(0)
    expect(scroller.scrollTop).toBe(before)
    expect(topOf(headerOf('Medium'))).toBe(HEADER_H + 5 * ROW_H)
  })

  it('keeps the clicked header still when collapsing a group', () => {
    renderList([])
    scrollHeaderTo('High', 20)

    toggle('High')

    expect(headerOf('High').closest('.latm-group')!.classList.contains('latm-group-collapsed')).toBe(true)
    expect(topOf(headerOf('High'))).toBe(20)
    expect(topOf(headerOf('Medium'))).toBe(20 + HEADER_H)
  })

  it('stops at the natural scroll bound when collapsing near the end of the list', () => {
    renderList([])
    scroller.scrollTop = 100000
    const bottom = scroller.scrollTop
    const lowOffset = topOf(headerOf('Low'))
    expect(lowOffset).toBeGreaterThan(0)

    toggle('Low')

    // The list lost Low's rows: it can only scroll to its new maximum, so Low moves down.
    expect(scroller.scrollTop).toBe(maxScrollTop())
    expect(scroller.scrollTop).toBe(bottom - 5 * ROW_H)
    expect(topOf(headerOf('Low'))).toBe(lowOffset + 5 * ROW_H)
  })

  it('still keeps the top visible row in place on other re-renders', () => {
    const opts = renderList([])
    scroller.scrollTop = 200
    const firstVisible = Array.from(root.querySelectorAll<HTMLElement>('.latm-task-row')).find(
      (r) => topOf(r) + ROW_H > 0
    )!
    const ticket = firstVisible.getAttribute('data-latm-task-ticket')!
    const offset = topOf(firstVisible)

    // A re-render that is not a group toggle, with one row fewer above the visible one.
    renderGroupedList(root, createMockUiContext({ store: createMockStore({ tasks }) }), {
      ...opts,
      tasks: tasks.slice(1),
    })
    const after = root.querySelector<HTMLElement>(`.latm-task-row[data-latm-task-ticket="${ticket}"]`)!
    expect(topOf(after)).toBe(offset)
  })
})

describe('Tasks Hub group toggles', () => {
  function hubState(overrides: Partial<TasksHubState>): TasksHubState {
    return {
      activePane: 'tasks',
      preset: 'all',
      activeViewId: null,
      activeProjectViewId: null,
      projectPreset: 'all',
      projectViewMode: 'list',
      projectFilter: { ...createDefaultProjectFilterState(), groupBy: 'priority' },
      showCompletedProjects: true,
      showSubtasks: true,
      filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'priority' },
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      legacyCount: 0,
      ...overrides,
    }
  }

  it('Tasks pane: expanding a collapsed group keeps its header still', () => {
    const tasks = byPriority(5, (numericId, priority) => createTaskRecord({ numericId, priority }))
    const ctx = createMockUiContext({ store: createMockStore({ tasks }) })
    renderTasksHub(root, ctx, hubState({ activePane: 'tasks' }))
    toggle('High')
    scrollHeaderTo('High', 10)
    const before = scroller.scrollTop

    toggle('High')

    expect(topOf(headerOf('High'))).toBe(10)
    expect(scroller.scrollTop).toBe(before)
  })

  it('Projects pane: expanding and collapsing a group keeps its header still', () => {
    const projects = byPriority(5, (numericId, priority) => createProjectRecord({ numericId, priority }))
    const ctx = createMockUiContext({ store: createMockStore({ projects }) })
    const state = hubState({ activePane: 'projects' })
    renderTasksHub(root, ctx, state)
    expect(root.querySelectorAll('.latm-proj-list-row')).toHaveLength(20)

    toggle('High')
    scrollHeaderTo('High', 0)
    const before = scroller.scrollTop

    toggle('High')
    expect(root.querySelectorAll('.latm-proj-list-row')).toHaveLength(20)
    expect(topOf(headerOf('High'))).toBe(0)
    expect(scroller.scrollTop).toBe(before)
    expect(topOf(headerOf('Medium'))).toBe(HEADER_H + 5 * ROW_H)

    scrollHeaderTo('High', 15)
    toggle('High')
    expect(topOf(headerOf('High'))).toBe(15)
    expect(topOf(headerOf('Medium'))).toBe(15 + HEADER_H)
  })
})
