// @vitest-environment jsdom
/**
 * RED-14 / RED-CLEAN-2: below 460px a List view task row keeps only the drag handle, subtask
 * chevron, priority, task ID, status and title; checkboxes (except while `.latm-has-selection` is
 * active), the subtask progress pill and the right cluster are hidden via real `STYLES` +
 * `TASK_LIST_NARROW_RULES` cascading in jsdom (`getComputedStyle`).
 *
 * jsdom ignores `@container` rules, so `TASK_LIST_NARROW_RULES` is attached as a plain stylesheet
 * to emulate `< 460px`, while one structural test verifies `STYLES` gates those rules inside
 * `@container latm-task-list (width < 460px)` after compact row rules.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskUpdatedChange } from '../data/store'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { TaskViewMode } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import {
  STYLES,
  TASK_LIST_CONTAINER_SELECTOR,
  TASK_LIST_NARROW_RULES,
  TASK_LIST_NARROW_WIDTH_PX,
} from '../styles'
import { renderGroupedList } from '../ui/groupedList'
import { ROW_PROPS_FIT_CLASS } from '../ui/rowPropsFit'
import { patchTasksHub, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { isShown } from './helpers/headerHarness'

const project = createProjectRecord({ numericId: 1, title: 'Alpha', status: 'Active' })
const parent = createTaskRecord({
  numericId: 1,
  title: 'Parent with a long title that has to truncate',
  status: 'TODO',
  project: project.originalName,
  priority: 'High',
  labels: ['backend', 'ui', 'urgent'],
  due: '2026-12-20',
  createdAt: '2026-12-01T10:00:00.000Z',
})
const child = createTaskRecord({ numericId: 2, title: 'Child', status: 'TODO', parentTask: parent.originalName })
const plain = createTaskRecord({ numericId: 3, title: 'Plain', status: 'TODO' })
const tasks = [parent, child, plain]

let list: HTMLElement
let narrowStyle: HTMLStyleElement

beforeEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  const baseStyle = document.createElement('style')
  baseStyle.textContent = STYLES
  document.head.appendChild(baseStyle)
  narrowStyle = document.createElement('style')
  narrowStyle.textContent = TASK_LIST_NARROW_RULES
  document.head.appendChild(narrowStyle)
})

afterEach(() => {
  vi.restoreAllMocks()
  document.head.innerHTML = ''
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

const rowOf = (ticket: string, root: ParentNode = list) =>
  root.querySelector<HTMLElement>(`.latm-task-row[data-latm-task-ticket="${ticket}"]`)!

function pointer(type: string, clientX: number, clientY: number): Event {
  const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })
  Object.defineProperty(ev, 'pointerId', { value: 1, configurable: true })
  return ev
}

function startDrag(
  listEl: HTMLElement,
  ticket: string,
  listWidth: number,
  opts: { selectFirst?: boolean; fitted?: boolean } = {}
) {
  if (opts.selectFirst) {
    rowOf(ticket, listEl).querySelector<HTMLInputElement>('.latm-row-select')!.click()
  }
  if (opts.fitted) listEl.classList.add(ROW_PROPS_FIT_CLASS)
  vi.spyOn(listEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, listWidth, 240))
  const row = rowOf(ticket, listEl)
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, listWidth, 35))
  row.querySelector<HTMLElement>('[data-latm-drag-handle]')!.dispatchEvent(pointer('pointerdown', 10, 10))
  document.dispatchEvent(pointer('pointermove', 10, 40))
  const overlay = document.querySelector<HTMLElement>('[data-latm-mount="drag-overlay"]')!
  return {
    overlay,
    finish: () => document.dispatchEvent(pointer('pointerup', 10, 40)),
  }
}

function makeHubState(overrides: Partial<TasksHubState> = {}): TasksHubState {
  return {
    activePane: 'tasks',
    preset: 'active',
    activeViewId: null,
    activeProjectViewId: null,
    searchExpanded: false,
    viewsScrollLeft: 0,
    taskViewMode: 'list',
    projectPreset: 'active',
    projectViewMode: 'list',
    projectFilter: createDefaultProjectFilterState(),
    showCompletedProjects: false,
    showSubtasks: true,
    filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'status' },
    legacySearch: '',
    legacyMarkerFilter: null,
    legacyItems: null,
    legacyLoading: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set([parent.lowerName]),
    legacyCount: 0,
    ...overrides,
  }
}

describe('RED-14 narrow List view rows: real computed styles', () => {
  it('gates TASK_LIST_NARROW_RULES inside @container latm-task-list (width < 460px) after compact row rules', () => {
    expect(TASK_LIST_NARROW_WIDTH_PX).toBe(460)
    expect(TASK_LIST_CONTAINER_SELECTOR).toBe('.latm-grouped-list:not(.latm-grouped-list-table)')
    expect(STYLES.match(/container:\s*latm-task-list\b/g)).toHaveLength(1)
    const queryAt = STYLES.indexOf(`@container latm-task-list (width < ${TASK_LIST_NARROW_WIDTH_PX}px) {`)
    expect(queryAt).toBeGreaterThan(STYLES.indexOf(':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-left {'))
    expect(queryAt).toBeLessThan(STYLES.indexOf('@container latm-entity (width < 350px) {'))
    expect(STYLES).toContain(
      `@container latm-task-list (width < ${TASK_LIST_NARROW_WIDTH_PX}px) {\n${TASK_LIST_NARROW_RULES}\n}`
    )
  })

  it('keeps rows single-line with shrinking left cluster and hides checkboxes, progress pill, and right cluster', () => {
    render('list')
    const row = rowOf(parent.ticketId)
    expect(getComputedStyle(row).flexWrap).toBe('nowrap')
    expect(getComputedStyle(row.querySelector('.latm-task-row-left')!).minWidth).toBe('0')

    // Every row/group checkbox hidden at rest.
    const checkboxes = Array.from(list.querySelectorAll('input[type="checkbox"]'))
    expect(list.querySelector('.latm-group-select')).not.toBeNull()
    expect(checkboxes.length).toBeGreaterThanOrEqual(tasks.length + 1)
    for (const chk of checkboxes) expect(isShown(chk), chk.outerHTML).toBe(false)

    // Progress pill and right cluster items (and ghost buttons on plain rows) hidden.
    for (const sel of [
      '.latm-progress-pill',
      '.latm-row-label-chip',
      '.latm-row-proj-pill',
      '[data-latm-row-action="date"]',
      '.latm-row-timestamp',
    ]) {
      const el = row.querySelector(sel)
      expect(el, sel).not.toBeNull()
      expect(isShown(el), sel).toBe(false)
    }
    expect(rowOf(plain.ticketId).querySelector('[data-latm-labels-empty]')).not.toBeNull()
    for (const ghost of Array.from(rowOf(plain.ticketId).querySelectorAll('.latm-task-row-right *'))) {
      expect(isShown(ghost)).toBe(false)
    }

    // Visible controls stay in exact order.
    for (const ticket of [parent.ticketId, child.ticketId, plain.ticketId]) {
      const left = rowOf(ticket).querySelector('.latm-task-row-left')!
      const kinds = Array.from(left.children)
        .filter((el) => isShown(el))
        .map((el) => {
          if (el.hasAttribute('data-latm-drag-handle')) return 'handle'
          if (el.hasAttribute('data-latm-subtask-toggle')) return 'subtasks'
          const action = el.getAttribute('data-latm-row-action')
          if (action === 'priority' || action === 'status') return action
          if (el.classList.contains('latm-row-title-area')) return 'title'
          return el.textContent === ticket ? 'id' : el.className
        })
      expect(kinds, ticket).toEqual(['handle', 'subtasks', 'priority', 'id', 'status', 'title'])
    }
    expect(rowOf(plain.ticketId).querySelector('.latm-subtask-toggle-empty')).not.toBeNull()

    // Subtask chevron omitted when subtasks are off.
    render('list', false)
    expect(list.querySelector('[data-latm-subtask-toggle]')).toBeNull()
  })

  it('keeps Table view unaffected and reveals checkboxes while .latm-has-selection is active', () => {
    render('table')
    const tableCheckboxes = Array.from(list.querySelectorAll<HTMLInputElement>('.latm-row-select'))
    expect(tableCheckboxes.length).toBeGreaterThan(0)
    for (const chk of tableCheckboxes) expect(isShown(chk)).toBe(true)

    render('list')
    const chk = rowOf(parent.ticketId).querySelector<HTMLInputElement>('.latm-row-select')!
    expect(isShown(chk)).toBe(false)
    chk.click()
    expect(list.classList.contains('latm-has-selection')).toBe(true)
    for (const box of Array.from(list.querySelectorAll('input[type="checkbox"]'))) {
      expect(isShown(box), box.outerHTML).toBe(true)
    }
    expect(isShown(rowOf(parent.ticketId).querySelector('.latm-progress-pill'))).toBe(false)
    expect(isShown(rowOf(parent.ticketId).querySelector('.latm-task-row-right'))).toBe(false)

    chk.click()
    expect(list.classList.contains('latm-has-selection')).toBe(false)
    expect(isShown(chk)).toBe(false)
  })

  it('keeps drag ghosts styled via top-level STYLES (no container query) across narrow/wide/table/selection', () => {
    // Drop the emulated container rules: drag ghosts mount on body and rely on STYLES alone.
    narrowStyle.remove()

    const fitted = startDrag(render('list'), parent.ticketId, 700, { fitted: true })
    try {
      expect(fitted.overlay.classList.contains(ROW_PROPS_FIT_CLASS)).toBe(true)
      expect(fitted.overlay.classList.contains('latm-task-list-narrow')).toBe(false)
    } finally {
      fitted.finish()
    }

    const narrowHost = document.createElement('div')
    narrowHost.className = 'latm-hub latm-hub-compact'
    const narrowList = render('list')
    narrowHost.appendChild(narrowList)
    document.body.appendChild(narrowHost)
    const narrowDrag = startDrag(narrowList, parent.ticketId, 320)
    try {
      expect(narrowDrag.overlay.classList.contains('latm-task-list-narrow')).toBe(true)
      expect(narrowDrag.overlay.classList.contains('latm-hub-compact')).toBe(true)
      const ghost = narrowDrag.overlay.querySelector('.latm-drag-ghost')!
      expect(isShown(ghost.querySelector('.latm-row-select'))).toBe(false)
      expect(isShown(ghost.querySelector('.latm-progress-pill'))).toBe(false)
      expect(isShown(ghost.querySelector('.latm-task-row-right'))).toBe(false)
    } finally {
      narrowDrag.finish()
    }

    const selectedDrag = startDrag(render('list'), parent.ticketId, 360, { selectFirst: true })
    try {
      expect(selectedDrag.overlay.classList.contains('latm-task-list-narrow')).toBe(true)
      expect(selectedDrag.overlay.classList.contains('latm-has-selection')).toBe(true)
      const ghost = selectedDrag.overlay.querySelector('.latm-drag-ghost')!
      expect(isShown(ghost.querySelector('.latm-row-select'))).toBe(true)
      expect(isShown(ghost.querySelector('.latm-progress-pill'))).toBe(false)
      expect(isShown(ghost.querySelector('.latm-task-row-right'))).toBe(false)
    } finally {
      selectedDrag.finish()
    }

    const narrowTable = startDrag(render('table'), parent.ticketId, 320)
    try {
      expect(narrowTable.overlay.classList.contains('latm-task-list-narrow')).toBe(false)
    } finally {
      narrowTable.finish()
    }
  })

  it('keeps Projects List compact rows wrapping', () => {
    const compact = document.createElement('div')
    compact.className = 'latm-hub-compact'
    const projRow = document.createElement('div')
    projRow.className = 'latm-proj-list-row'
    compact.appendChild(projRow)
    document.body.appendChild(compact)
    expect(getComputedStyle(projRow).flexWrap).toBe('wrap')
  })
})

describe('Tasks Hub narrow list smoke (RED-14)', () => {
  it('supports patchGroupedList, selection, drag ghosts below 460px, and leaves Table & Projects pane unaffected', () => {
    const store = createMockStore({ tasks, projects: [project] })
    const ctx = createMockUiContext({ store })
    const hub = document.createElement('div')
    document.body.appendChild(hub)

    // 1. Narrow Tasks List view.
    const state = makeHubState({ taskViewMode: 'list' })
    renderTasksHub(hub, ctx, state)
    const hubList = hub.querySelector<HTMLElement>('.latm-grouped-list')!
    const parentRow = rowOf(parent.ticketId, hub)
    expect(isShown(parentRow.querySelector('.latm-row-select'))).toBe(false)
    expect(isShown(parentRow.querySelector('.latm-progress-pill'))).toBe(false)
    expect(isShown(parentRow.querySelector('.latm-task-row-right'))).toBe(false)
    expect(isShown(parentRow.querySelector('.latm-task-row-title'))).toBe(true)

    // 2. Single-task patch via patchTasksHub -> patchGroupedList keeps narrow visibility rules intact.
    store.upsertLocalEntity({ ...parent, priority: 'Urgent' })
    const change = store.lastChange as TaskUpdatedChange
    expect(change.kind).toBe('task-updated')
    expect(patchTasksHub(hub, state, change)).toBe(true)
    const patchedRow = rowOf(parent.ticketId, hub)
    expect(isShown(patchedRow.querySelector('.latm-row-select'))).toBe(false)
    expect(isShown(patchedRow.querySelector('.latm-progress-pill'))).toBe(false)
    expect(isShown(patchedRow.querySelector('.latm-task-row-right'))).toBe(false)

    // 3. Active selection + drag ghost below 460px.
    const drag = startDrag(hubList, parent.ticketId, 360, { selectFirst: true })
    try {
      expect(hubList.classList.contains('latm-has-selection')).toBe(true)
      expect(isShown(patchedRow.querySelector('.latm-row-select'))).toBe(true)
      const ghost = drag.overlay.querySelector('.latm-drag-ghost')!
      expect(drag.overlay.classList.contains('latm-task-list-narrow')).toBe(true)
      expect(drag.overlay.classList.contains('latm-has-selection')).toBe(true)
      expect(isShown(ghost.querySelector('.latm-row-select'))).toBe(true)
      expect(isShown(ghost.querySelector('.latm-progress-pill'))).toBe(false)
      expect(isShown(ghost.querySelector('.latm-task-row-right'))).toBe(false)
    } finally {
      drag.finish()
    }

    // 4. Table view is unaffected.
    renderTasksHub(hub, ctx, makeHubState({ taskViewMode: 'table' }))
    const tableChecks = Array.from(hub.querySelectorAll<HTMLInputElement>('.latm-row-select'))
    expect(tableChecks.length).toBeGreaterThan(0)
    for (const chk of tableChecks) expect(isShown(chk)).toBe(true)

    // 5. Projects pane (both List and Table) is unaffected.
    for (const projectViewMode of ['list', 'table'] as const) {
      renderTasksHub(hub, ctx, makeHubState({ activePane: 'projects', projectViewMode }))
      const projChecks = Array.from(hub.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      expect(projChecks.length).toBeGreaterThan(0)
      for (const chk of projChecks) expect(isShown(chk)).toBe(true)
    }
  })
})
