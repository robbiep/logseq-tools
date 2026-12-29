// @vitest-environment jsdom
/** T-21311: the Calendar layout of the Hub panes and of the detail pages' Tasks section. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEntityListView } from '../data/entityListViews'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { PluginSettings, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { tooltipPosition } from '../ui/entityTooltip'
import { closeAllPopovers, closePopoversAnchoredIn } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { clearTasksHubResources, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { projectViewState, taskViewState } from './helpers/headerHarness'

/** Monday. */
const NOW = new Date(2026, 11, 28, 10, 20)

const project = createProjectRecord({
  numericId: 1,
  title: 'Alpha',
  status: 'Active',
  startDate: 'Dec 24th, 2026',
  targetDate: 'Dec 30th, 2026',
  tasksExpanded: true,
})
const undatedProject = createProjectRecord({ numericId: 2, title: 'Beta', status: 'Active' })

const task = (numericId: number, title: string, dates: Partial<TaskRecord> = {}) =>
  createTaskRecord({ numericId, title, status: 'TODO', project: project.originalName, ...dates })
const focus = task(1, 'Focus', { scheduled: 'Dec 28th, 2026 09:00', due: 'Dec 28th, 2026 10:30', priority: 'High' })
const sync = task(2, 'Sync', { scheduled: 'Dec 28th, 2026 09:30', due: 'Dec 28th, 2026 09:45' })
const trip = task(3, 'Trip', { scheduled: 'Dec 24th, 2026', due: 'Dec 29th, 2026' })
const invoice = task(4, 'Invoice', { due: 'Dec 30th, 2026' })
const someday = task(5, 'Someday')
const TASKS = [focus, sync, trip, invoice, someday]

let container: HTMLElement
let ctx: UiContext
let state: TasksHubState

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)
const click = (sel: string, init: MouseEventInit = {}) =>
  q(sel)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
const action = (name: string) => click(`[data-latm-cal-action="${name}"]`)
const title = () => q('[data-latm-cal-title]')?.textContent
const tickets = (root: ParentNode | null) =>
  Array.from(root?.querySelectorAll('.latm-cal-item') ?? [], (item) =>
    item.getAttribute('data-latm-task-ticket') ?? item.getAttribute('data-latm-project-ticket')
  )
const itemIn = (root: string, ticket: string) => q(`${root} .latm-cal-item[data-latm-task-ticket="${ticket}"]`)!
const popover = () => q('[data-latm-mount="calendar-day-popover"]')
const settled = () => new Promise<void>((resolve) => queueMicrotask(resolve))

function setup(
  tasks: TaskRecord[] = TASKS,
  opts: { projects?: ProjectRecord[]; settings?: Partial<PluginSettings>; startOfWeek?: number } = {}
): void {
  ctx = createMockUiContext({
    store: createMockStore({
      tasks: tasks.map((t) => ({ ...t })),
      projects: opts.projects ?? [project, undatedProject],
      settings: opts.settings,
      startOfWeek: opts.startOfWeek ?? 1,
    }),
  })
}

function renderHub(overrides: Partial<TasksHubState> = {}): void {
  state = {
    activePane: 'tasks',
    preset: 'all',
    taskViewMode: 'calendar',
    projectPreset: 'all',
    projectViewMode: 'calendar',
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
    ...overrides,
  }
  renderTasksHub(container, ctx, state)
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  window.localStorage.clear()
  document.body.innerHTML = '<div data-latm-mount="test"></div>'
  container = document.body.firstElementChild as HTMLElement
  setup()
})

afterEach(() => {
  closeAllPopovers()
  clearTasksHubResources(container)
  clearEntityHeaderControllers(container)
  vi.useRealTimers()
})

describe('choosing the Calendar', () => {
  it.each([
    ['tasks', 'task', '.latm-task-row'],
    ['projects', 'proj', '.latm-proj-list-row'],
  ] as const)('%s: the switcher and the Display popover change the layout both ways', (pane, attr, row) => {
    renderHub({ activePane: pane, taskViewMode: 'list', projectViewMode: 'list' })
    const saved = () => ctx.store.settings.hubViewState?.[pane].viewMode
    expect(q('.latm-cal')).toBeNull()
    expect(q(row)).not.toBeNull()

    click(`[data-latm-${attr}-view="calendar"]`)
    expect(q('.latm-cal')).not.toBeNull()
    expect(q(row)).toBeNull()
    expect(saved()).toBe('calendar')

    click(`[data-latm-${attr}-view="list"]`)
    expect(q('.latm-cal')).toBeNull()
    expect(q(row)).not.toBeNull()
    expect(saved()).toBe('list')

    click('[data-latm-open-display]')
    click(`[data-latm-${attr}-layout-opt="calendar"]`)
    expect(q('.latm-cal')).not.toBeNull()
    expect(saved()).toBe('calendar')
  })

  it('is not offered in the compact Hub, which draws a List', () => {
    for (const pane of ['tasks', 'projects'] as const) {
      renderHub({ activePane: pane, compact: true })
      expect(q('.latm-cal')).toBeNull()
      expect(q('[data-latm-task-view="calendar"], [data-latm-proj-view="calendar"]')).toBeNull()
      click('[data-latm-open-display]')
      expect(q('[data-latm-task-layout-opt="calendar"], [data-latm-proj-layout-opt="calendar"]')).toBeNull()
      closeAllPopovers()
    }
  })

  it('drops the selection of the list it replaces', () => {
    renderHub({ taskViewMode: 'list', selectedTasks: new Set([focus.lowerName]) })
    click('[data-latm-task-view="calendar"]')
    expect(state.selectedTasks?.size).toBe(0)
  })

  it('leaves Escape to the search once that selection is gone', () => {
    renderHub({ taskViewMode: 'list', selectedTasks: new Set([focus.lowerName]) })
    state.filter.search = 'focus'
    renderTasksHub(container, ctx, state)
    expect(q('.latm-has-selection')).not.toBeNull()
    click('[data-latm-task-view="calendar"]')
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(state.filter.search).toBe('')
  })
})

describe('sub-views and navigation', () => {
  it('stores the sub-view and names the range', () => {
    renderHub()
    expect(title()).toBe('Dec 28, 2026 – Jan 3, 2027')
    action('mode-month')
    expect(title()).toBe('December 2026')
    expect(ctx.store.settings.hubViewState?.tasks.calendarMode).toBe('month')
    action('mode-day')
    expect(title()).toBe('Mon, Dec 28, 2026')
    expect(q('[data-latm-cal-action="mode-day"]')!.getAttribute('aria-pressed')).toBe('true')

    renderHub({ activePane: 'projects' })
    expect(title()).toBe('December 2026')
    action('mode-week')
    expect(ctx.store.settings.hubViewState?.projects.calendarMode).toBe('week')
  })

  it('goes back, forward and to today, and keeps its place across panes', () => {
    renderHub()
    action('next')
    expect(title()).toBe('Jan 4 – 10, 2027')
    expect(tickets(q('.latm-cal'))).toEqual([])

    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    expect(title()).toBe('December 2026')
    state.activePane = 'tasks'
    renderTasksHub(container, ctx, state)
    expect(title()).toBe('Jan 4 – 10, 2027')

    action('today')
    action('prev')
    expect(title()).toBe('Dec 21 – 27, 2026')
  })

  it('starts weeks on the graph\'s first day', () => {
    setup(TASKS, { startOfWeek: 0 })
    renderHub()
    expect(title()).toBe('Dec 27, 2026 – Jan 2, 2027')
    expect(q('.latm-cal-column')!.getAttribute('aria-label')).toBe('Sun, Dec 27, 2026')
    action('mode-month')
    expect(q('.latm-cal-month-names')!.textContent).toBe('SunMonTueWedThuFriSat')
  })

  it('keeps keyboard focus on a control it draws again', () => {
    renderHub()
    q('[data-latm-cal-action="next"]')!.focus()
    action('next')
    expect(document.activeElement).toBe(q('[data-latm-cal-action="next"]'))
  })

  it('has Today first, then back and forward', () => {
    renderHub()
    const order = Array.from(document.querySelectorAll('.latm-cal-toolbar [data-latm-cal-action]'), (btn) =>
      btn.getAttribute('data-latm-cal-action')
    )
    expect(order.slice(0, 3)).toEqual(['today', 'prev', 'next'])
  })
})

describe('what is shown where', () => {
  const column = (label: string) => q(`.latm-cal-column[aria-label="${label}"]`)

  it('Week: timed items on their hours, the others in the All-day strip', () => {
    renderHub()
    expect(tickets(column('Mon, Dec 28, 2026'))).toEqual(['T-1', 'T-2'])
    expect(tickets(column('Tue, Dec 29, 2026'))).toEqual([])
    expect(tickets(q('[data-latm-cal-all-day]'))).toEqual(['T-3', 'T-4'])
    const [long, short] = [itemIn('.latm-cal-column', 'T-1'), itemIn('.latm-cal-column', 'T-2')]
    expect(long.textContent).toBe('T-1Focus09:00–10:30HighP-1 Alpha')
    expect(short.textContent).toBe('Sync09:30')
    // They overlap, so they share the column.
    expect([long.style.left, long.style.width]).toEqual(['0%', '50%'])
    expect([short.style.left, short.style.width]).toEqual(['50%', '50%'])
  })

  it('Day: only the items of that day', () => {
    renderHub({ calendarMode: 'day' })
    expect(tickets(q('.latm-cal-hours'))).toEqual(['T-1', 'T-2'])
    expect(tickets(q('[data-latm-cal-all-day]'))).toEqual(['T-3'])
    // Only the toolbar names the day.
    expect(q('.latm-cal-head')!.textContent).toBe('All-dayTrip')
  })

  it('puts what is shorter than 24 hours on the hours, also over midnight, and the rest in the strip', () => {
    const night = task(60, 'Night', { scheduled: 'Dec 28th, 2026 22:00', due: 'Dec 29th, 2026 06:00' })
    const late = task(61, 'Late', { scheduled: 'Dec 29th, 2026 21:00', due: 'Dec 30th, 2026 00:20' })
    const day = task(62, 'Day', { scheduled: 'Dec 28th, 2026 09:00', due: 'Dec 29th, 2026 09:00' })
    setup([night, late, day])
    renderHub()
    expect(tickets(q('[data-latm-cal-all-day]'))).toEqual(['T-62'])
    const parts = Array.from(document.querySelectorAll<HTMLElement>('.latm-cal-column'), (col) =>
      Array.from(col.querySelectorAll('.latm-cal-item'), (item) => item.textContent)
    )
    expect(parts.slice(0, 3)).toEqual([
      ['T-60Night22:00–06:00P-1 Alpha'],
      ['T-60Night22:00–06:00P-1 Alpha', 'T-61Late21:00–00:20P-1 Alpha'],
      // The end: the start is on the day before.
      ['Late–00:20'],
    ])

    action('mode-month')
    expect(itemIn('.latm-cal', 'T-60').textContent).toBe('22:00Night')
    expect(itemIn('.latm-cal', 'T-60').style.gridColumn).toBe('1 / 3')
  })

  it('collapses a deep All-day strip and expands it in place', () => {
    const allDay = Array.from({ length: 5 }, (_, i) => task(10 + i, `Item ${i}`, { due: 'Dec 28th, 2026' }))
    setup(allDay)
    renderHub()
    const strip = () => q('[data-latm-cal-all-day]')!
    const more = () => q('.latm-cal-more', strip())
    const toggle = () => q('.latm-cal-all-day-toggle', strip())
    expect(tickets(strip())).toHaveLength(3)
    expect(more()!.textContent).toBe('+2 more')
    more()!.focus()
    more()!.click()
    expect(tickets(strip())).toHaveLength(5)
    expect(more()).toBeNull()
    expect(document.activeElement).toBe(toggle())

    for (const [expanded, count] of [['false', 3], ['true', 5]] as const) {
      toggle()!.click()
      expect(tickets(strip())).toHaveLength(count)
      expect(toggle()!.getAttribute('aria-expanded')).toBe(expanded)
      expect(document.activeElement).toBe(toggle())
    }
  })

  it('has no All-day toggle while every item fits', () => {
    renderHub()
    expect(tickets(q('[data-latm-cal-all-day]'))).toEqual(['T-3', 'T-4'])
    expect(q('.latm-cal [data-latm-cal-action="all-day"]')).toBeNull()
  })

  it('Month: bars continue over weeks, deadlines are marked, timed items show their start', () => {
    renderHub({ calendarMode: 'month' })
    const parts = Array.from(document.querySelectorAll('.latm-cal-item[data-latm-task-ticket="T-3"]'))
    expect(
      parts.map((el) => ['before', 'after'].map((side) => el.hasAttribute(`data-latm-cal-continues-${side}`)))
    ).toEqual([
      [false, true],
      [true, false],
    ])
    expect(itemIn('.latm-cal', 'T-4').getAttribute('data-latm-cal-milestone')).toBe('deadline')
    expect(itemIn('.latm-cal', 'T-1').textContent).toBe('09:00Focus')
    expect(q('[aria-current="date"]')!.textContent).toBe('28')
  })

  it('shows Projects by their Start and Target dates', () => {
    renderHub({ activePane: 'projects' })
    expect(new Set(tickets(q('.latm-cal-month')))).toEqual(new Set(['P-1']))
    action('unscheduled')
    expect(tickets(q('[data-latm-cal-unscheduled]'))).toEqual(['P-2'])
  })

  it('lists undated items in the Unscheduled drawer, and follows the filters', () => {
    renderHub()
    const drawerButton = () => q('[data-latm-cal-action="unscheduled"]')!
    expect(q('[data-latm-cal-unscheduled]')).toBeNull()
    expect(drawerButton().textContent).toBe('Unscheduled (1)')
    action('unscheduled')
    expect(drawerButton().getAttribute('aria-expanded')).toBe('true')
    expect(tickets(q('[data-latm-cal-unscheduled]'))).toEqual(['T-5'])

    state.filter.search = 'focus'
    renderTasksHub(container, ctx, state)
    expect(drawerButton().textContent).toBe('Unscheduled (0)')
    expect(q('[data-latm-cal-unscheduled]')!.textContent).toBe('No unscheduled tasks.')
    expect(tickets(q('.latm-cal'))).toEqual(['T-1'])
  })

  it('slides the drawer out before removing it, and can open it again meanwhile', async () => {
    renderHub()
    const drawers = () => Array.from(document.querySelectorAll<HTMLElement>('[data-latm-cal-unscheduled]'))
    action('unscheduled')
    const grid = q('[data-latm-cal-scroll]')
    // jsdom runs no CSS animations.
    let finish = () => {}
    const finished = new Promise<void>((resolve) => (finish = resolve))
    const slide = (node: HTMLElement) => Object.assign(node, { getAnimations: () => [{ finished }] })
    const [first] = drawers().map(slide)
    action('unscheduled')
    expect(q('[data-latm-cal-action="unscheduled"]')!.getAttribute('aria-expanded')).toBe('false')
    expect(drawers()).toEqual([first])
    expect(first.inert).toBe(true)

    action('unscheduled')
    const [second] = drawers().map(slide)
    expect(drawers()).toHaveLength(1)
    expect(second).not.toBe(first)
    finish()
    await new Promise((resolve) => setImmediate(resolve))
    expect(drawers()).toEqual([second])

    action('unscheduled')
    await new Promise((resolve) => setImmediate(resolve))
    expect(drawers()).toEqual([])
    // The grid was never drawn again.
    expect(q('[data-latm-cal-scroll]')).toBe(grid)
  })

  it('leaves out tasks listed only as the parent of a match', () => {
    const parent = task(20, 'Umbrella', { due: 'Dec 28th, 2026' })
    const child = task(21, 'Needle', { due: 'Dec 28th, 2026', parentTask: parent.originalName })
    setup([parent, child])
    renderHub({ filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), search: 'needle' } })
    expect(tickets(q('.latm-cal'))).toEqual(['T-21'])
  })
})

describe('the list of a full day', () => {
  const full = Array.from({ length: 7 }, (_, i) => task(30 + i, `Item ${i}`, { due: 'Dec 28th, 2026' }))
  const openDay = () => click('[data-latm-cal-day]', { detail: 1 })

  beforeEach(() => {
    setup(full)
    renderHub({ calendarMode: 'month' })
  })

  it('opens from "+N more" with every item, and closes on Escape or a second click', () => {
    expect(q('[data-latm-cal-day]')!.textContent).toBe('+3 more')
    openDay()
    expect(popover()!.getAttribute('aria-label')).toBe('Mon, Dec 28, 2026')
    expect(tickets(popover())).toHaveLength(7)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(popover()).toBeNull()

    openDay()
    vi.advanceTimersByTime(1)
    q('[data-latm-cal-day]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    openDay()
    expect(popover()).toBeNull()
  })

  it('follows changes of its items, and closes with its last one or the calendar', async () => {
    openDay()
    ctx.store.upsertLocalEntity({ ...full[0], due: null })
    renderTasksHub(container, ctx, state)
    await settled()
    expect(tickets(popover())).toHaveLength(6)
    expect(q('[data-latm-cal-day]')!.getAttribute('aria-expanded')).toBe('true')

    action('mode-week')
    await settled()
    expect(popover()).toBeNull()

    action('mode-month')
    openDay()
    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    await settled()
    expect(popover()).toBeNull()
  })

  it('stays open under the menu and the status dialog of its items', () => {
    openDay()
    const item = itemIn('[data-latm-mount="calendar-day-popover"]', 'T-30')
    item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
    expect(q('[data-latm-mount="entity-context-menu"]')).not.toBeNull()
    expect(popover()).not.toBeNull()
    q('.latm-cal-status', item)!.click()
    expect(q('[data-latm-mount="status-popover"]')).not.toBeNull()
    expect(popover()).not.toBeNull()
  })

  it('closes before a dialog its items open, but not for their other menu entries', () => {
    const choose = (id: string) => {
      const item = itemIn('[data-latm-mount="calendar-day-popover"]', 'T-30')
      item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }))
      click(`[data-latm-menu-item="${id}"]`)
    }
    openDay()
    choose('clone')
    expect(popover()).not.toBeNull()
    choose('delete')
    expect(popover()).toBeNull()
    expect(ctx.openConfirmDeleteTask).toHaveBeenCalledTimes(1)
    openDay()
    choose('convert-page')
    expect(popover()).toBeNull()
    expect(q('.latm-modal-backdrop')).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(q('.latm-modal-backdrop')).toBeNull()
  })

  it('closes on a click on its own day once that shows no "+N more"', async () => {
    openDay()
    vi.advanceTimersByTime(1)
    for (const t of full.slice(0, 3)) ctx.store.upsertLocalEntity({ ...t, due: null })
    renderTasksHub(container, ctx, state)
    await settled()
    expect(q('[data-latm-cal-day]')).toBeNull()
    expect(tickets(popover())).toHaveLength(4)
    q('[data-latm-cal-cell][aria-current="date"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(popover()).toBeNull()
  })

  it('closes when the page it was opened from goes away', () => {
    openDay()
    closePopoversAnchoredIn(container)
    expect(popover()).toBeNull()
  })
})

describe('item interactions', () => {
  const extra = Array.from({ length: 5 }, (_, i) => task(40 + i, `Item ${i}`, { due: 'Dec 28th, 2026' }))
  const surfaces: Array<[string, string, string, () => void]> = [
    ['the hours', '.latm-cal-hours', 'T-1', () => {}],
    ['the All-day strip', '[data-latm-cal-all-day]', 'T-3', () => {}],
    ['Month', '.latm-cal-month', 'T-3', () => action('mode-month')],
    ['the Unscheduled drawer', '[data-latm-cal-unscheduled]', 'T-5', () => action('unscheduled')],
    [
      'the day list',
      '[data-latm-mount="calendar-day-popover"]',
      'T-3',
      () => {
        action('mode-month')
        click('[data-latm-cal-day]')
      },
    ],
  ]

  it.each(surfaces)('%s: status, open, menu and hover card', (_name, root, ticket, open) => {
    setup([...TASKS, ...extra])
    renderHub()
    open()
    const record = ctx.store.getAllTasks().find((t) => t.ticketId === ticket)!
    const item = itemIn(root, ticket)

    q('.latm-cal-status', item)!.click()
    q('[data-latm-mount="status-popover"] [data-status-name="In Progress"]')!.click()
    expect(ctx.openPage).not.toHaveBeenCalled()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(record.originalName, { status: 'In Progress' })

    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
    const card = () => q('[data-latm-mount="calendar-tooltip"]')
    expect(card()!.textContent).toContain(`${ticket}${record.title}`)
    item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    expect(card()).toBeNull()

    const menuEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })
    item.dispatchEvent(menuEvent)
    expect(menuEvent.defaultPrevented).toBe(true)
    expect(q('[data-latm-mount="entity-context-menu"]')!.getAttribute('aria-label')).toBe(`${ticket} actions`)

    q('.latm-cal-title', item)!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(record.originalName, true)
    item.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(record.originalName, false)
  })

  it('shows status, priority, the project pill and dates in the hover card', () => {
    renderHub()
    itemIn('.latm-cal', 'T-1').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
    const card = q('[data-latm-mount="calendar-tooltip"]')!
    const lines = Array.from(card.children, (line) => line.textContent)
    expect(lines.slice(0, 4)).toEqual(['T-1Focus', 'StatusTODO', 'PriorityHigh', 'ProjectP-1Alpha'])
    expect(lines).toHaveLength(5)
    expect(lines[4]).toMatch(/^Dates.*→/)
    const pill = q('[data-latm-page]', card)!
    expect(pill.getAttribute('data-latm-page')).toBe(project.lowerName)
    // Its status button is only drawn, so Tab must not reach it.
    expect(pill.hasAttribute('inert')).toBe(true)
  })

  it('acts on the item clicked when tasks share a ticket ID', () => {
    const [alpha, beta] = ['Alpha', 'Beta'].map((name) => task(7, name, { due: 'Dec 28th, 2026' }))
    setup([alpha, beta, ...extra])
    renderHub({ calendarMode: 'month' })
    click('[data-latm-cal-day]')
    for (const root of ['.latm-cal-month', '[data-latm-mount="calendar-day-popover"]']) {
      for (const record of [beta, alpha]) {
        const item = Array.from(document.querySelectorAll<HTMLElement>(`${root} .latm-cal-item`)).find((node) =>
          node.textContent.includes(record.title)
        )!
        item.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
        expect(ctx.openPage).toHaveBeenLastCalledWith(record.originalName, true)
      }
    }
    // Midnight draws the calendar again in place, which keeps the focus.
    const titleButton = Array.from(document.querySelectorAll<HTMLElement>('.latm-cal-month .latm-cal-title')).find(
      (node) => node.textContent === 'Beta'
    )!
    titleButton.focus()
    vi.advanceTimersByTime(14 * 3_600_000)
    expect(titleButton.isConnected).toBe(false)
    expect(document.activeElement!.textContent).toBe('Beta')
  })

  it('gives the focus back to an item whose menu was opened with the keyboard', () => {
    renderHub()
    const item = itemIn('.latm-cal', 'T-1')
    const leaveMenu = (button: number) => {
      // Chromium also reports a position for the menu key.
      item.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9, button }))
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      return document.activeElement
    }
    expect(leaveMenu(2)).not.toBe(item)
    expect(leaveMenu(0)).toBe(item)
  })

  it('names a project without a page in the hover card', () => {
    setup([task(6, 'Orphan', { due: 'Dec 28th, 2026', project: 'Projects/Gone' })])
    renderHub()
    itemIn('.latm-cal', 'T-6').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
    expect(q('[data-latm-mount="calendar-tooltip"]')!.textContent).toContain('ProjectProjects/Gone')
  })
})

describe('scroll positions', () => {
  /** jsdom has no layout: `node` overflows in the given directions. */
  const overflow = (node: HTMLElement, { y, x }: { y: boolean; x: boolean }) => {
    Object.defineProperties(node, {
      clientHeight: { value: 100, configurable: true },
      scrollHeight: { value: y ? 1000 : 100, configurable: true },
      clientWidth: { value: 100, configurable: true },
      scrollWidth: { value: x ? 1000 : 100, configurable: true },
    })
  }
  const scrollTo = (node: HTMLElement, top: number, left = 0) => {
    node.scrollTop = top
    node.scrollLeft = left
    node.dispatchEvent(new Event('scroll'))
  }
  const hours = () => q('[data-latm-cal-scroll]')!

  it('keeps the time of day while the calendar only scrolls sideways', async () => {
    renderHub()
    overflow(hours(), { y: true, x: true })
    scrollTo(hours(), 432, 20)
    overflow(hours(), { y: false, x: true })
    scrollTo(hours(), 0, 50)
    renderTasksHub(container, ctx, state)
    await settled()
    expect([hours().scrollTop, hours().scrollLeft]).toEqual([432, 50])
  })

  it('keeps the Unscheduled drawer and the expanded All-day strip where they are', async () => {
    setup([...TASKS, ...Array.from({ length: 5 }, (_, i) => task(50 + i, `Item ${i}`, { due: 'Dec 28th, 2026' }))])
    renderHub()
    action('unscheduled')
    action('all-day')
    const parts = () => [q('[data-latm-cal-unscheduled]')!, q('.latm-cal-all-day-grid')!]
    parts().forEach((node, i) => {
      overflow(node, { y: true, x: false })
      scrollTo(node, 60 + i)
    })
    renderTasksHub(container, ctx, state)
    await settled()
    expect(parts().map((node) => node.scrollTop)).toEqual([60, 61])
    expect(parts()[0].hasAttribute('data-latm-scroll-up')).toBe(true)
    // Other days have other items.
    action('next')
    action('prev')
    expect(parts().map((node) => node.scrollTop)).toEqual([60, 0])
  })
})

describe('tooltipPosition', () => {
  it('is below the item, but never far from the pointer', () => {
    expect(tooltipPosition({ left: 100, bottom: 200 })).toEqual({ left: 100, top: 206 })
    expect(tooltipPosition({ left: 100, bottom: 200 }, { x: 150, y: 195 })).toEqual({ left: 100, top: 206 })
    expect(tooltipPosition({ left: 100, bottom: 2000 }, { x: 900, y: 300 })).toEqual({ left: 740, top: 320 })
  })
})

describe('the clock', () => {
  const nowTime = () => q('[data-latm-cal-now-time]')?.textContent

  it('moves the current time every minute, on today only', () => {
    renderHub()
    expect(nowTime()).toBe('10:20')
    const top = q('[data-latm-cal-now]')!.style.top
    vi.advanceTimersByTime(60_000)
    expect(nowTime()).toBe('10:21')
    expect(q('[data-latm-cal-now]')!.style.top).not.toBe(top)
    action('next')
    expect(q('[data-latm-cal-now]')).toBeNull()
  })

  it('moves on to the next day at midnight', () => {
    renderHub({ calendarMode: 'day' })
    vi.advanceTimersByTime(14 * 3_600_000)
    expect(title()).toBe('Tue, Dec 29, 2026')
  })

  it.each(['day', 'week', 'month'] as const)('%s: leaves no timer or hover card behind', (calendarMode) => {
    renderHub({ calendarMode })
    // A render replaces the timer of the one before.
    renderTasksHub(container, ctx, state)
    itemIn('.latm-cal', 'T-3').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
    clearTasksHubResources(container)
    expect(q('[data-latm-mount="calendar-tooltip"]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('on detail pages', () => {
  const GRAPH = 'graph-a'
  const parent = createTaskRecord({ numericId: 90, title: 'Parent', tasksExpanded: true })

  /** jsdom has no layout: the grid is 1000px high, capped until the section is unfurled. */
  const stubLayout = () => {
    const isGrid = (node: Element) => node.hasAttribute('data-latm-cal-scroll')
    const isUnfurled = (node: Element) => node.closest('[data-latm-tasks-unfurled]') !== null
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return isGrid(this) ? 1000 : 0
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return isGrid(this) ? (isUnfurled(this) ? 1000 : 400) : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isUnfurled(this) ? 1040 : 480
    })
  }
  afterEach(() => vi.restoreAllMocks())

  it.each(['project', 'task'] as const)('%s: chosen in Display, saved per page and unfurled', (kind) => {
    stubLayout()
    const subtasks = TASKS.map((t) => (kind === 'task' ? { ...t, parentTask: parent.originalName } : t))
    setup([parent, ...subtasks])
    ctx.store.lastHydratedGraphUrl = GRAPH
    const ui = kind === 'project' ? projectViewState() : taskViewState()
    const render = (view = ui) => {
      if (kind === 'project') renderProjectHeader(container, ctx, project, view)
      else renderTaskHeader(container, ctx, parent, view)
    }
    ui.selectedTasks = new Set([focus.lowerName])
    render()
    expect(q('.latm-has-selection')).not.toBeNull()
    click('[data-latm-tasks-display-btn]')
    click('[data-latm-task-layout-opt="calendar"]')
    expect(tickets(q('.latm-cal-hours'))).toEqual(['T-1', 'T-2'])
    expect(q('.latm-task-row')).toBeNull()
    // It would keep Escape from the section's search.
    expect(q('.latm-has-selection')).toBeNull()

    action('mode-day')
    action('next')
    render()
    expect(title()).toBe('Tue, Dec 29, 2026')
    const { ticketId, entityType } = kind === 'project' ? project : parent
    expect(readEntityListView(document, GRAPH, ticketId, entityType)).toMatchObject({
      taskViewMode: 'calendar',
      calendarMode: 'day',
    })

    const unfurl = () => q('[data-latm-tasks-unfurl]')!
    expect(unfurl().textContent).toBe('Show all')
    unfurl().click()
    expect(unfurl().textContent).toBe('Show less')
    expect(q('[data-latm-tasks-unfurl-top]')).not.toBeNull()
    unfurl().click()
    expect(unfurl().textContent).toBe('Show all')

    // The short one-off timers of popovers and scroll anchors are not the calendar's.
    vi.advanceTimersByTime(5_000)
    expect(vi.getTimerCount()).toBe(1)
    clearEntityHeaderControllers(container)
    expect(vi.getTimerCount()).toBe(0)
  })
})
