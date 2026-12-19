// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import type { TaskViewMode } from '../model/types'
import {
  ENTITY_COMPACT_HEADER_QUERY,
  STYLES,
  TASK_LIST_CONTAINER_SELECTOR,
  TASK_LIST_NARROW_HIDDEN_SELECTORS,
  TASK_LIST_NARROW_QUERY,
  TASK_LIST_NARROW_RULES,
} from '../styles'
import { renderGroupedList } from '../ui/groupedList'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

/**
 * RED-14: below 460px a List view task row keeps only the drag handle, subtask chevron, priority,
 * task ID, status and title; checkboxes, the subtask progress pill and the right cluster go.
 *
 * jsdom evaluates no container queries, so the tests check the stylesheet's query and rules, and
 * that the rows `renderGroupedList` builds are what those rules target (`Element.matches`).
 */

const project = createProjectRecord({ numericId: 1, title: 'Alpha' })
const parent = createTaskRecord({
  numericId: 1,
  title: 'Parent with a long title that has to truncate',
  project: project.originalName,
  priority: 'High',
  labels: ['backend', 'ui', 'urgent'],
  due: '2026-12-20',
  createdAt: '2026-12-01T10:00:00.000Z',
})
const child = createTaskRecord({ numericId: 2, title: 'Child', parentTask: parent.originalName })
const plain = createTaskRecord({ numericId: 3, title: 'Plain' })
const tasks = [parent, child, plain]

let list: HTMLElement

afterEach(() => {
  document.body.innerHTML = ''
})

function render(viewMode: TaskViewMode, showSubtasks = true): HTMLElement {
  list = document.createElement('div')
  document.body.appendChild(list)
  const ctx = createMockUiContext({ store: createMockStore({ tasks, projects: [project] }) })
  renderGroupedList(list, ctx, {
    groupBy: 'status',
    tasks,
    projects: [project],
    showCompleted: true,
    showSubtasks,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set([parent.lowerName]),
    activeSortBy: 'created',
    viewMode,
  })
  return list
}

const hiddenSelector = TASK_LIST_NARROW_HIDDEN_SELECTORS.join(', ')
/** Hidden below 460px: matches a hidden selector itself, or sits inside an element that does. */
const isHidden = (el: Element) => el.matches(hiddenSelector) || el.parentElement?.closest(hiddenSelector) != null
const rowOf = (ticket: string) =>
  list.querySelector<HTMLElement>(`.latm-task-row[data-latm-task-ticket="${ticket}"]`)!

describe('RED-14 narrow List view rows: stylesheet', () => {
  const rule = (selector: string, css = STYLES) => {
    const start = css.indexOf(`\n${selector} {`)
    expect(start, selector).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf('}', start))
  }

  it('measures the List view grouped list below 460px, never a Table view list', () => {
    expect(TASK_LIST_NARROW_QUERY).toBe('@container latm-task-list (max-width: 459.98px)')
    expect(TASK_LIST_CONTAINER_SELECTOR).toBe('.latm-grouped-list:not(.latm-grouped-list-table)')
    expect(rule(TASK_LIST_CONTAINER_SELECTOR)).toContain('container: latm-task-list / inline-size;')
    // Nothing else declares the container name, so only List view lists answer the query.
    expect(STYLES.match(/container:\s*latm-task-list\b/g)).toHaveLength(1)
  })

  it('hides checkboxes, the progress pill and the right cluster with display: none', () => {
    expect(rule(hiddenSelector.replace(/, /g, ',\n'), TASK_LIST_NARROW_RULES)).toContain('display: none;')
  })

  it('keeps rows on one line and lets the left cluster shrink so the title truncates', () => {
    expect(rule('.latm-grouped-list .latm-task-row', TASK_LIST_NARROW_RULES)).toContain('flex-wrap: nowrap;')
    const left = rule('.latm-grouped-list .latm-task-row-left', TASK_LIST_NARROW_RULES)
    expect(left).toContain('min-width: 0;')
    expect(left).toContain('flex: 1 1 0%;')
    const title = rule('.latm-task-row-title')
    expect(title).toContain('white-space: nowrap;')
    expect(title).toContain('text-overflow: ellipsis;')
  })

  it('is emitted after the compact row rules it overrides', () => {
    const at = STYLES.indexOf(`${TASK_LIST_NARROW_QUERY} {`)
    expect(at).toBeGreaterThan(
      STYLES.indexOf(':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-left {')
    )
    expect(at).toBeGreaterThan(STYLES.indexOf(':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row {'))
    expect(at).toBeLessThan(STYLES.indexOf(`${ENTITY_COMPACT_HEADER_QUERY} {`))
  })
})

describe('RED-14 narrow List view rows: rendered list', () => {
  it('makes a List view list the container, and a Table view list not', () => {
    expect(render('list').matches(TASK_LIST_CONTAINER_SELECTOR)).toBe(true)
    expect(render('table').matches(TASK_LIST_CONTAINER_SELECTOR)).toBe(false)
  })

  it('hides every row and group select checkbox', () => {
    render('list')
    const checkboxes = Array.from(list.querySelectorAll('input[type="checkbox"]'))
    expect(list.querySelector('.latm-group-select')).not.toBeNull()
    expect(checkboxes.length).toBeGreaterThanOrEqual(tasks.length + 1)
    for (const chk of checkboxes) expect(isHidden(chk), chk.outerHTML).toBe(true)
  })

  it('hides the progress pill, labels, project, dates and timestamp', () => {
    render('list')
    const row = rowOf(parent.ticketId)
    for (const sel of [
      '.latm-progress-pill',
      '.latm-row-label-chip',
      '.latm-row-proj-pill',
      '[data-latm-row-action="date"]',
      '.latm-row-timestamp',
    ]) {
      const el = row.querySelector(sel)
      expect(el, sel).not.toBeNull()
      expect(isHidden(el!), sel).toBe(true)
    }
    // The ghost `+ Project` / `Dates` of a row with neither set are hidden too.
    const plainRow = rowOf(plain.ticketId)
    for (const ghost of Array.from(plainRow.querySelectorAll('.latm-task-row-right *'))) {
      expect(isHidden(ghost)).toBe(true)
    }
  })

  it('keeps drag handle, subtask chevron, priority, task ID, status and title visible', () => {
    render('list')
    for (const ticket of [parent.ticketId, child.ticketId, plain.ticketId]) {
      const left = rowOf(ticket).querySelector('.latm-task-row-left')!
      const visible = Array.from(left.children).filter((el) => !isHidden(el))
      const kinds = visible.map((el) => {
        if (el.hasAttribute('data-latm-drag-handle')) return 'handle'
        if (el.hasAttribute('data-latm-subtask-toggle')) return 'subtasks'
        const action = el.getAttribute('data-latm-row-action')
        if (action === 'priority' || action === 'status') return action
        if (el.classList.contains('latm-row-title-area')) return 'title'
        return el.textContent === ticket ? 'id' : el.className
      })
      expect(kinds, ticket).toEqual(['handle', 'subtasks', 'priority', 'id', 'status', 'title'])
    }
    // The chevron of a task with no subtasks stays (dimmed), as at full width.
    expect(rowOf(plain.ticketId).querySelector('.latm-subtask-toggle-empty')).not.toBeNull()
  })

  it('omits the subtask chevron when subtasks are off', () => {
    render('list', false)
    expect(list.querySelector('[data-latm-subtask-toggle]')).toBeNull()
  })
})
