// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskViewMode } from '../model/types'
import { renderGroupedList } from '../ui/groupedList'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

/**
 * U-58: switching the Tasks pane between List and Table must not scroll the list.
 *
 * jsdom has no layout, so the list is laid out by hand: every group header, table header
 * and task row stacks below the previous one inside a fake scroller whose `scrollTop`
 * shifts them all. As in the real stylesheet, the two layouts differ: Table rows are
 * shorter than List rows, and the Table header row is taller than the List's group
 * header, so no row sits at the same offset in both.
 */
const LAID_OUT = '.latm-group-header, .latm-table-header, .latm-task-row'
const isTable = () => list.classList.contains('latm-grouped-list-table')

let scroller: HTMLElement
let list: HTMLElement

function heightOf(el: Element): number {
  if (el.classList.contains('latm-task-row')) return isTable() ? 32 : 44
  if (el.classList.contains('latm-table-header')) return 40
  return 30
}

function topOf(el: Element): number {
  let y = 0
  for (const other of Array.from(list.querySelectorAll(LAID_OUT))) {
    if (other === el) break
    y += heightOf(other)
  }
  return y - scroller.scrollTop
}

beforeEach(() => {
  scroller = document.createElement('div')
  scroller.style.overflowY = 'auto'
  list = document.createElement('div')
  scroller.appendChild(list)
  document.body.appendChild(scroller)

  let scrollTop = 0
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => scrollTop,
    set: (v: number) => {
      scrollTop = Math.max(0, v)
    },
    configurable: true,
  })
  Object.defineProperty(scroller, 'scrollHeight', { get: () => 100000, configurable: true })
  Object.defineProperty(scroller, 'clientHeight', { get: () => 400, configurable: true })
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ top: 0 } as DOMRect)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const laidOut = this.isConnected && this.matches(LAID_OUT)
    const top = laidOut ? topOf(this) : 0
    const height = laidOut ? heightOf(this) : 0
    return { top, bottom: top + height, height } as DOMRect
  })
})

afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const tasks = Array.from({ length: 30 }, (_, i) => createTaskRecord({ numericId: i + 1 }))
const createCtx = () => createMockUiContext({ store: createMockStore({ tasks }) })

function render(ctx: ReturnType<typeof createCtx>, viewMode: TaskViewMode, listTasks = tasks): void {
  renderGroupedList(list, ctx, {
    groupBy: 'none',
    tasks: listTasks,
    projects: [],
    showCompleted: true,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    viewMode,
  })
}

describe('Tasks List <-> Table toggle (U-58)', () => {
  it.each<[TaskViewMode, TaskViewMode]>([
    ['list', 'table'],
    ['table', 'list'],
  ])('keeps the list at its top when switching from %s to %s', (from, to) => {
    const ctx = createCtx()
    render(ctx, from)
    expect(scroller.scrollTop).toBe(0)

    render(ctx, to)
    expect(isTable()).toBe(to === 'table')
    expect(scroller.scrollTop).toBe(0)
  })

  it('leaves the scroll position as is when switching while scrolled, like the Projects pane', () => {
    const ctx = createCtx()
    render(ctx, 'list')
    scroller.scrollTop = 200

    render(ctx, 'table')
    expect(scroller.scrollTop).toBe(200)
  })

  it('still keeps the top visible row in place on a re-render in the same layout', () => {
    const ctx = createCtx()
    render(ctx, 'list')
    scroller.scrollTop = 200
    const anchor = Array.from(list.querySelectorAll<HTMLElement>('.latm-task-row')).find(
      (r) => r.getBoundingClientRect().bottom > 0
    )!
    const ticket = anchor.getAttribute('data-latm-task-ticket')!
    const offset = anchor.getBoundingClientRect().top

    // One row fewer above the anchor: without the anchor the list would shift up by a row.
    render(ctx, 'list', tasks.slice(1))
    const after = list.querySelector<HTMLElement>(`.latm-task-row[data-latm-task-ticket="${ticket}"]`)!
    expect(after.getBoundingClientRect().top).toBe(offset)
    expect(scroller.scrollTop).toBe(200 - 44)
  })
})
