// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TaskViewMode } from '../model/types'
import {
  ENTITY_COMPACT_HEADER_QUERY,
  STYLES,
  TASK_LIST_CONTAINER_SELECTOR,
  TASK_LIST_NARROW_GHOST_HIDDEN_SELECTORS,
  TASK_LIST_NARROW_GHOST_RULES,
  TASK_LIST_NARROW_HIDDEN_SELECTORS,
  TASK_LIST_NARROW_MAX_WIDTH_PX,
  TASK_LIST_NARROW_QUERY,
  TASK_LIST_NARROW_RULES,
} from '../styles'
import { renderGroupedList } from '../ui/groupedList'
import { ROW_PROPS_FIT_CLASS } from '../ui/rowPropsFit'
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
  vi.restoreAllMocks()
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
    expect(rule(`${TASK_LIST_CONTAINER_SELECTOR} .latm-task-row`, TASK_LIST_NARROW_RULES)).toContain('flex-wrap: nowrap;')
    const left = rule(`${TASK_LIST_CONTAINER_SELECTOR} .latm-task-row-left`, TASK_LIST_NARROW_RULES)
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

  it('scopes every narrow selector to List view lists, so none matches in Table view', () => {
    render('table')
    expect(list.querySelectorAll('.latm-row-select').length).toBeGreaterThan(0)
    expect(list.querySelectorAll(hiddenSelector)).toHaveLength(0)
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

  it('keeps checkboxes visible while .latm-has-selection is active so narrow lists never trap selection', () => {
    render('list')
    const chk = rowOf(parent.ticketId).querySelector<HTMLInputElement>('.latm-row-select')!
    expect(isHidden(chk)).toBe(true)

    chk.click()
    expect(list.classList.contains('latm-has-selection')).toBe(true)
    const checkboxes = Array.from(list.querySelectorAll('input[type="checkbox"]'))
    for (const box of checkboxes) expect(isHidden(box), box.outerHTML).toBe(false)
    // Progress pill and right cluster stay hidden below 460px during selection.
    expect(isHidden(rowOf(parent.ticketId).querySelector('.latm-progress-pill')!)).toBe(true)
    expect(isHidden(rowOf(parent.ticketId).querySelector('.latm-task-row-right')!)).toBe(true)

    // Clearing selection returns checkboxes to hidden narrow-row rest state.
    chk.click()
    expect(list.classList.contains('latm-has-selection')).toBe(false)
    for (const box of checkboxes) expect(isHidden(box), box.outerHTML).toBe(true)
  })
})

describe('RED-CLEAN-2 narrow drag ghosts and reconciled compact rules', () => {
  const ghostHiddenSelector = TASK_LIST_NARROW_GHOST_HIDDEN_SELECTORS.join(', ')
  const isGhostHidden = (el: Element) =>
    el.matches(ghostHiddenSelector) || el.parentElement?.closest(ghostHiddenSelector) != null

  function pointer(type: string, clientX: number, clientY: number): Event {
    const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })
    Object.defineProperty(ev, 'pointerId', { value: 1, configurable: true })
    return ev
  }

  function startDragInList(opts: {
    viewMode: TaskViewMode
    listWidth: number
    wrapperClass?: string
    selectFirst?: boolean
    /** Marks the list as fitted (`bindRowPropsFit` binds nothing in jsdom). */
    fitted?: boolean
  }) {
    const host = document.createElement('div')
    if (opts.wrapperClass) host.className = opts.wrapperClass
    list = document.createElement('div')
    host.appendChild(list)
    document.body.appendChild(host)

    const ctx = createMockUiContext({ store: createMockStore({ tasks, projects: [project] }) })
    renderGroupedList(list, ctx, {
      groupBy: 'status',
      tasks,
      projects: [project],
      showCompleted: true,
      showSubtasks: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set([parent.lowerName]),
      activeSortBy: 'created',
      viewMode: opts.viewMode,
    })

    if (opts.selectFirst) {
      rowOf(parent.ticketId).querySelector<HTMLInputElement>('.latm-row-select')!.click()
    }

    if (opts.fitted) list.classList.add(ROW_PROPS_FIT_CLASS)
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, opts.listWidth, 240))
    const row = rowOf(parent.ticketId)
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, opts.listWidth, 35))
    const handle = row.querySelector<HTMLElement>('[data-latm-drag-handle]')!
    handle.dispatchEvent(pointer('pointerdown', 10, 10))
    document.dispatchEvent(pointer('pointermove', 10, 40))

    const overlay = document.querySelector<HTMLElement>('[data-latm-mount="drag-overlay"]')!
    return {
      overlay,
      finish: () => document.dispatchEvent(pointer('pointerup', 10, 40)),
    }
  }

  it('derives the ghost selectors by swapping the whole List-only scope for the narrow overlay', () => {
    expect(TASK_LIST_NARROW_HIDDEN_SELECTORS[0]).toBe(
      `${TASK_LIST_CONTAINER_SELECTOR}:not(.latm-has-selection) .latm-row-select`
    )
    expect(TASK_LIST_NARROW_GHOST_HIDDEN_SELECTORS).toEqual([
      '.latm-drag-overlay.latm-task-list-narrow:not(.latm-has-selection) .latm-row-select',
      '.latm-drag-overlay.latm-task-list-narrow .latm-task-row-left > .latm-progress-pill',
      '.latm-drag-overlay.latm-task-list-narrow .latm-task-row-right',
    ])
  })

  it('copies the fitted-rows class onto the overlay of a fitted (>= 460px) list only', () => {
    const fitted = startDragInList({ viewMode: 'list', listWidth: 700, fitted: true })
    try {
      expect(fitted.overlay.classList.contains(ROW_PROPS_FIT_CLASS)).toBe(true)
      expect(fitted.overlay.classList.contains('latm-task-list-narrow')).toBe(false)
    } finally {
      fitted.finish()
    }
    const plain = startDragInList({ viewMode: 'list', listWidth: 700 })
    try {
      expect(plain.overlay.classList.contains(ROW_PROPS_FIT_CLASS)).toBe(false)
    } finally {
      plain.finish()
    }
  })

  it('reconciles compact task-row rules with single-line narrow rows without breaking Projects List', () => {
    const rule = (selector: string, css = STYLES) => {
      const start = css.indexOf(`\n${selector} {`)
      expect(start, selector).toBeGreaterThanOrEqual(0)
      return css.slice(start, css.indexOf('}', start))
    }
    const compactRow = rule(':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row')
    const compactLeft = rule(':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-left')
    const compactRight = rule(':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-right')
    expect(compactRow).not.toContain('flex-wrap: wrap;')
    expect(compactLeft).not.toContain('min-width: 150px;')
    expect(compactRight).not.toContain('flex-wrap: wrap;')
    // Projects List compact rows keep their existing wrapping behavior.
    expect(rule('.latm-hub-compact .latm-proj-list-row')).toContain('flex-wrap: wrap;')
  })

  it('emits narrow drag-ghost rules after TASK_LIST_NARROW_QUERY and before compact header query', () => {
    const ghostAt = STYLES.indexOf(TASK_LIST_NARROW_GHOST_RULES.trim())
    expect(ghostAt).toBeGreaterThan(STYLES.indexOf(`${TASK_LIST_NARROW_QUERY} {`))
    expect(ghostAt).toBeLessThan(STYLES.indexOf(`${ENTITY_COMPACT_HEADER_QUERY} {`))
    expect(TASK_LIST_NARROW_GHOST_RULES).toContain('overflow: hidden;')
    expect(TASK_LIST_NARROW_GHOST_RULES).toContain('flex-wrap: nowrap;')
    expect(TASK_LIST_NARROW_MAX_WIDTH_PX).toBe(459.98)
  })

  it('propagates narrow and compact classes onto drag overlay in < 460px Right Sidebar lists', () => {
    const { overlay, finish } = startDragInList({
      viewMode: 'list',
      listWidth: 320,
      wrapperClass: 'latm-hub latm-hub-compact',
    })
    try {
      expect(overlay.classList.contains('latm-task-list-narrow')).toBe(true)
      expect(overlay.classList.contains('latm-hub-compact')).toBe(true)
      expect(overlay.classList.contains('latm-has-selection')).toBe(false)
      const ghost = overlay.querySelector('.latm-drag-ghost')!
      expect(isGhostHidden(ghost.querySelector('.latm-row-select')!)).toBe(true)
      expect(isGhostHidden(ghost.querySelector('.latm-progress-pill')!)).toBe(true)
      expect(isGhostHidden(ghost.querySelector('.latm-task-row-right')!)).toBe(true)
    } finally {
      finish()
    }
  })

  it('propagates narrow + entity-compact + selection state onto drag overlay when dragging selected narrow rows', () => {
    const { overlay, finish } = startDragInList({
      viewMode: 'list',
      listWidth: 360,
      wrapperClass: 'latm-entity-compact',
      selectFirst: true,
    })
    try {
      expect(overlay.classList.contains('latm-task-list-narrow')).toBe(true)
      expect(overlay.classList.contains('latm-entity-compact')).toBe(true)
      expect(overlay.classList.contains('latm-has-selection')).toBe(true)
      const ghost = overlay.querySelector('.latm-drag-ghost')!
      // Selection active: checkbox stays visible in the ghost while progress pill & right cluster stay hidden.
      expect(isGhostHidden(ghost.querySelector('.latm-row-select')!)).toBe(false)
      expect(isGhostHidden(ghost.querySelector('.latm-progress-pill')!)).toBe(true)
      expect(isGhostHidden(ghost.querySelector('.latm-task-row-right')!)).toBe(true)
    } finally {
      finish()
    }
  })

  it('propagates narrow state without compact class in narrow main-view lists, and omits narrow in wide or table views', () => {
    const narrowMain = startDragInList({ viewMode: 'list', listWidth: 420 })
    try {
      expect(narrowMain.overlay.classList.contains('latm-task-list-narrow')).toBe(true)
      expect(narrowMain.overlay.classList.contains('latm-hub-compact')).toBe(false)
    } finally {
      narrowMain.finish()
    }

    const wide = startDragInList({ viewMode: 'list', listWidth: 500 })
    try {
      expect(wide.overlay.classList.contains('latm-task-list-narrow')).toBe(false)
    } finally {
      wide.finish()
    }

    const narrowTable = startDragInList({
      viewMode: 'table',
      listWidth: 320,
      wrapperClass: 'latm-hub latm-hub-compact',
    })
    try {
      expect(narrowTable.overlay.classList.contains('latm-task-list-narrow')).toBe(false)
      expect(narrowTable.overlay.classList.contains('latm-hub-compact')).toBe(true)
    } finally {
      narrowTable.finish()
    }
  })
})
