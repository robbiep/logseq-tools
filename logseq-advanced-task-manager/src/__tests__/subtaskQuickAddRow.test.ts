// @vitest-environment jsdom
/**
 * T-21222: the inline add-subtask row names its immediate parent and puts its `+` under the
 * subtasks' drag handles. jsdom has no layout, so the offsets are summed from the real `STYLES`
 * cascade; `TASK_LIST_NARROW_RULES` is attached directly because jsdom ignores `@container`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TaskViewMode } from '../model/types'
import { STYLES, TASK_LIST_NARROW_RULES } from '../styles'
import { renderGroupedList } from '../ui/groupedList'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import { isShown } from './helpers/headerHarness'

const root = createTaskRecord({ numericId: 42, title: 'Root', status: 'TODO' })
const child = createTaskRecord({ numericId: 43, title: 'Child', status: 'TODO', parentTask: root.originalName })
const grandchild = createTaskRecord({
  numericId: 44,
  title: 'Grandchild',
  status: 'TODO',
  parentTask: child.originalName,
})
const tasks = [root, child, grandchild]

function addStyle(css: string): void {
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
}

beforeEach(() => addStyle(STYLES))

afterEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

function render(viewMode: TaskViewMode, compact = false): HTMLElement {
  const hub = document.createElement('div')
  hub.className = compact ? 'latm-hub latm-hub-compact' : 'latm-hub'
  const list = document.createElement('div')
  hub.appendChild(list)
  document.body.appendChild(hub)
  renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks }) }), {
    groupBy: 'status',
    tasks,
    projects: [],
    showCompleted: true,
    showSubtasks: true,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(tasks.map((t) => t.lowerName)),
    viewMode,
  })
  return list
}

/** Px sum of a length, `var()` or a `calc()` of `+` terms, with custom properties read from `el`. */
function resolvePx(el: Element, value: string): number {
  const resolved = value.replace(
    /var\((--[\w-]+)(?:,\s*([^)]+))?\)/g,
    (_, name: string, fallback?: string) => getComputedStyle(el).getPropertyValue(name).trim() || (fallback ?? '')
  )
  const terms = resolved.replace(/calc|[()]/g, '').split('+').map((t) => t.trim())
  for (const term of terms) expect(term).toMatch(/^\d+(\.\d+)?px$/)
  return terms.reduce((sum, term) => sum + parseFloat(term), 0)
}

function handleX(list: HTMLElement, ticket: string, isTable: boolean): number {
  const row = list.querySelector<HTMLElement>(`.latm-task-row[data-latm-task-ticket="${ticket}"]`)!
  const checkbox = row.querySelector('.latm-row-select')!
  const lead = checkbox.parentElement!
  expect(checkbox.nextElementSibling?.hasAttribute('data-latm-drag-handle')).toBe(true)
  const checkboxSpace = isShown(checkbox)
    ? resolvePx(checkbox, getComputedStyle(checkbox).inlineSize || '14px') +
      resolvePx(lead, getComputedStyle(lead).gap)
    : 0
  const rowPad = isTable ? resolvePx(row, 'var(--latm-table-pad-inline, 16px)') : resolvePx(row, getComputedStyle(row).paddingLeft)
  return rowPad + (isTable ? resolvePx(lead, getComputedStyle(lead).paddingLeft || '0px') : 0) + checkboxSpace
}

function plusX(list: HTMLElement, ticket: string): number {
  const row = list.querySelector<HTMLElement>(`[data-latm-add-subtask-for="${ticket}"]`)!
  return resolvePx(row, row.style.paddingLeft)
}

describe('inline add-subtask row (T-21222)', () => {
  it.each(['list', 'table'] as const)('names the immediate parent at every depth (%s)', (viewMode) => {
    const list = render(viewMode)
    for (const { ticketId } of tasks) {
      const input = list.querySelector<HTMLInputElement>(`[data-latm-add-subtask-input="${ticketId}"]`)!
      expect(input.placeholder).toBe(`Add subtask to ${ticketId}...`)
    }
  })

  it.each([
    ['list', false],
    ['list', true],
    ['table', false],
    ['table', true],
  ] as const)('aligns + with the subtask drag handles (%s, compact: %s)', (viewMode, compact) => {
    const list = render(viewMode, compact)
    const isTable = viewMode === 'table'
    expect(plusX(list, root.ticketId)).toBe(handleX(list, child.ticketId, isTable))
    expect(plusX(list, child.ticketId)).toBe(handleX(list, grandchild.ticketId, isTable))
    expect(plusX(list, root.ticketId)).toBeGreaterThan(handleX(list, root.ticketId, isTable))
  })

  it.each([false, true])('follows the handles in narrow lists, with and without checkboxes (compact: %s)', (compact) => {
    addStyle(TASK_LIST_NARROW_RULES)
    const list = render('list', compact)
    const unselected = plusX(list, root.ticketId)
    expect(unselected).toBe(handleX(list, child.ticketId, false))

    list.classList.add('latm-has-selection')
    expect(plusX(list, root.ticketId)).toBe(handleX(list, child.ticketId, false))
    expect(plusX(list, root.ticketId)).toBeGreaterThan(unselected)
  })
})
