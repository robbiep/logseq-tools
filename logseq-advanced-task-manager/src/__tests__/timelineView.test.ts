// @vitest-environment jsdom
/** T-21312: the Timeline layout of the Hub panes and of the detail pages' Tasks section. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readEntityListView } from '../data/entityListViews'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { PluginSettings, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { clearTasksHubResources, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { projectViewState, taskViewState } from './helpers/headerHarness'

/** Monday. jsdom has no layout, so the timeline is 800px wide: 5 days, 20 days or 100 days. */
const NOW = new Date(2026, 11, 28, 10, 20)

const alpha = createProjectRecord({
  numericId: 1,
  title: 'Alpha',
  status: 'Active',
  startDate: 'Dec 21st, 2026',
  targetDate: 'Jan 9th, 2027',
  tasksExpanded: true,
})
const beta = createProjectRecord({ numericId: 2, title: 'Beta', status: 'Active', targetDate: 'Jan 4th, 2027' })
const gamma = createProjectRecord({ numericId: 3, title: 'Gamma', status: 'Backlog' })
const PROJECTS = [alpha, beta, gamma]

const task = (numericId: number, title: string, dates: Partial<TaskRecord> = {}) =>
  createTaskRecord({ numericId, title, status: 'TODO', project: alpha.originalName, ...dates })
const trip = task(1, 'Trip', { scheduled: 'Dec 24th, 2026', due: 'Dec 29th, 2026', priority: 'High' })
const overlap = task(2, 'Overlap', { scheduled: 'Dec 26th, 2026', due: 'Dec 30th, 2026' })
const later = task(3, 'Later', { scheduled: 'Jan 2nd, 2027', due: 'Jan 6th, 2027', status: 'Complete' })
const invoice = task(4, 'Invoice', { due: 'Dec 30th, 2026', project: null })
const someday = task(5, 'Someday')
const TASKS = [trip, overlap, later, invoice, someday]

let container: HTMLElement
let ctx: UiContext
let state: TasksHubState

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)
const all = (sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<HTMLElement>(sel))
const click = (sel: string, init: MouseEventInit = {}) =>
  q(sel)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
const action = (name: string) => click(`[data-latm-cal-action="${name}"]`)
const title = () => q('[data-latm-cal-title]')?.textContent
const tickets = (root: ParentNode | null) =>
  (root ? all('.latm-cal-item', root) : []).map(
    (item) => item.getAttribute('data-latm-task-ticket') ?? item.getAttribute('data-latm-project-ticket')
  )
const laneKeys = () => all('[data-latm-tl-lane]').map((lane) => lane.getAttribute('data-latm-tl-lane'))
const laneLabels = () => all('[data-latm-tl-lane]').map((lane) => lane.getAttribute('aria-label'))
const lane = (label: string) => all('[data-latm-tl-lane]').find((node) => node.getAttribute('aria-label') === label)!
const itemOf = (ticket: string, root = '.latm-tl') =>
  q(`${root} :is([data-latm-task-ticket="${ticket}"], [data-latm-project-ticket="${ticket}"]).latm-cal-item`)!
/** Where the view says an item is, and how wide its dates make it. */
const barValue = (node: HTMLElement, name: 'left' | 'bar' | 'track') =>
  parseFloat(node.style.getPropertyValue(`--latm-tl-${name}`))
const inLane = (label: string, selector: string) => q(selector, lane(label))!
const menuEvent = () => new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9 })

function setup(
  tasks: TaskRecord[] = TASKS,
  opts: { projects?: ProjectRecord[]; settings?: Partial<PluginSettings>; startOfWeek?: number } = {}
): void {
  ctx = createMockUiContext({
    store: createMockStore({
      tasks: tasks.map((t) => ({ ...t })),
      projects: opts.projects ?? PROJECTS,
      settings: opts.settings,
      startOfWeek: opts.startOfWeek ?? 1,
    }),
  })
}

function renderHub(overrides: Partial<TasksHubState> = {}): void {
  state = {
    activePane: 'tasks',
    preset: 'all',
    taskViewMode: 'timeline',
    projectPreset: 'all',
    projectViewMode: 'timeline',
    projectFilter: createDefaultProjectFilterState(),
    showCompletedProjects: false,
    showSubtasks: true,
    filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'project' },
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

const renderProjects = (groupBy: TasksHubState['projectFilter']['groupBy'] = 'none') =>
  renderHub({ activePane: 'projects', projectFilter: { ...createDefaultProjectFilterState(), groupBy } })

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

describe('choosing the Timeline', () => {
  it.each([
    ['tasks', 'task', '.latm-task-row'],
    ['projects', 'proj', '.latm-proj-list-row'],
  ] as const)('%s: the switcher and the Display popover change the layout both ways', (pane, attr, row) => {
    renderHub({ activePane: pane, taskViewMode: 'list', projectViewMode: 'list' })
    const saved = () => ctx.store.settings.hubViewState?.[pane].viewMode
    expect(q('.latm-tl')).toBeNull()

    click(`[data-latm-${attr}-view="timeline"]`)
    expect(q('.latm-tl')).not.toBeNull()
    expect(q(row)).toBeNull()
    expect(saved()).toBe('timeline')

    click(`[data-latm-${attr}-view="list"]`)
    expect(q('.latm-tl')).toBeNull()
    expect(q(row)).not.toBeNull()

    click('[data-latm-open-display]')
    click(`[data-latm-${attr}-layout-opt="timeline"]`)
    expect(q('.latm-tl')).not.toBeNull()
    expect(saved()).toBe('timeline')
  })

  it('is not offered in the compact Hub, which draws a List', () => {
    for (const pane of ['tasks', 'projects'] as const) {
      renderHub({ activePane: pane, compact: true })
      expect(q('.latm-tl')).toBeNull()
      expect(q('[data-latm-task-view="timeline"], [data-latm-proj-view="timeline"]')).toBeNull()
      click('[data-latm-open-display]')
      expect(q('[data-latm-task-layout-opt="timeline"], [data-latm-proj-layout-opt="timeline"]')).toBeNull()
      closeAllPopovers()
    }
  })
})

describe('zoom and navigation', () => {
  it('stores the zoom, keeps the middle day and names the days shown', () => {
    renderHub()
    expect(title()).toBe('Dec 24, 2026 – Jan 13, 2027')
    expect(q('[data-latm-cal-action="mode-week"]')!.getAttribute('aria-pressed')).toBe('true')
    action('next')
    expect(title()).toBe('Jan 13 – Feb 2, 2027')
    action('mode-day')
    expect(title()).toBe('Jan 20 – 25, 2027')
    expect(q('[data-latm-cal-action="mode-day"]')!.getAttribute('aria-pressed')).toBe('true')
    expect(ctx.store.settings.hubViewState?.tasks.timelineZoom).toBe('day')
    action('mode-month')
    expect(title()).toBe('Dec 4, 2026 – Mar 14, 2027')
    expect(ctx.store.settings.hubViewState?.tasks.timelineZoom).toBe('month')

    renderHub({ activePane: 'projects' })
    expect(q('[data-latm-cal-action="mode-month"]')!.getAttribute('aria-pressed')).toBe('true')
    action('mode-week')
    expect(ctx.store.settings.hubViewState?.projects.timelineZoom).toBe('week')
  })

  it('goes back, forward and to today, and keeps its place across panes', () => {
    renderHub()
    action('prev')
    expect(title()).toBe('Dec 4 – 24, 2026')
    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    expect(title()).toBe('Dec 8, 2026 – Mar 18, 2027')
    state.activePane = 'tasks'
    renderTasksHub(container, ctx, state)
    expect(title()).toBe('Dec 4 – 24, 2026')
    action('today')
    expect(title()).toBe('Dec 24, 2026 – Jan 13, 2027')
  })

  it('starts on today, with a fifth of the view before now', async () => {
    renderHub()
    const expectNowAtAFifth = async () => {
      await Promise.resolve()
      const now = parseFloat(q('.latm-tl-grid')!.style.getPropertyValue('--latm-tl-now'))
      expect(q('[data-latm-cal-scroll]')!.scrollLeft).toBeCloseTo(now - 160, 0)
    }
    await expectNowAtAFifth()
    for (const zoom of ['day', 'month', 'week']) {
      action(`mode-${zoom}`)
      await expectNowAtAFifth()
    }
    action('next')
    action('today')
    await expectNowAtAFifth()
  })

  it('has no last day: the dates go on however far it goes', () => {
    renderHub()
    q('[data-latm-cal-action="next"]')!.focus()
    for (let i = 0; i < 40; i++) action('next')
    expect(title()).toBe('Mar 3 – 23, 2029')
    expect(q('.latm-tl-tier-major')!.textContent).toContain('March 2029')
    expect(q('[data-latm-cal-now]')).toBeNull()
    expect(document.activeElement).toBe(q('[data-latm-cal-action="next"]'))
    action('today')
    expect(q('[data-latm-cal-now]')).not.toBeNull()
  })

  it('goes on where the user scrolls to, also past what was drawn', async () => {
    renderHub()
    await Promise.resolve()
    const scroller = q('[data-latm-cal-scroll]')!
    Object.defineProperties(scroller, { clientWidth: { value: 800 }, scrollWidth: { value: 14_000 } })
    const scrollBy = (px: number) => {
      scroller.scrollLeft += px
      scroller.dispatchEvent(new Event('scroll'))
    }
    // 1200px are 30 days.
    for (let i = 0; i < 12; i++) scrollBy(1200)
    expect(title()).toBe('Dec 19, 2027 – Jan 8, 2028')
    renderTasksHub(container, ctx, state)
    expect(title()).toBe('Dec 19, 2027 – Jan 8, 2028')
  })

  it('follows today until the user scrolls sideways', async () => {
    renderHub()
    await Promise.resolve()
    const scroller = q('[data-latm-cal-scroll]')!
    Object.defineProperties(scroller, { clientWidth: { value: 800 }, scrollWidth: { value: 14_000 } })
    // Browsers also report the scroll that rendering causes, and those up and down.
    scroller.dispatchEvent(new Event('scroll'))
    scroller.scrollTop = 50
    scroller.dispatchEvent(new Event('scroll'))
    vi.setSystemTime(new Date(2027, 0, 20, 10, 20))
    renderTasksHub(container, ctx, state)
    expect(title()).toBe('Jan 16 – Feb 5, 2027')
  })

  it('keeps the day the user scrolled back to', async () => {
    renderHub()
    await Promise.resolve()
    const scroller = q('[data-latm-cal-scroll]')!
    Object.defineProperties(scroller, { clientWidth: { value: 800 }, scrollWidth: { value: 14_000 } })
    const start = scroller.scrollLeft
    for (const left of [start + 400, start]) {
      scroller.scrollLeft = left
      scroller.dispatchEvent(new Event('scroll'))
    }
    renderTasksHub(container, ctx, state)
    expect(title()).toBe('Dec 24, 2026 – Jan 13, 2027')
  })

  it('has the dates in two tiers, weekends except at Month zoom, and the graph\'s start of week', () => {
    const tier = (name: string) => all(`.latm-tl-tier-${name} > *`).map((cell) => cell.textContent)
    const current = () => q('.latm-tl-tier-minor [aria-current="date"]')!.textContent
    renderHub()
    expect(tier('major')).toContain('December 2026')
    expect(current()).toBe('28')
    expect(q('[data-latm-tl-weekend]')).not.toBeNull()
    action('mode-day')
    expect(current()).toBe('Mon 28')
    expect(q('[data-latm-tl-weekend]')).not.toBeNull()
    action('mode-month')
    expect(tier('major')).toContain('2026')
    expect(current()).toBe('Dec')
    expect(q('[data-latm-tl-weekend]')).toBeNull()

    setup(TASKS, { startOfWeek: 0 })
    renderHub()
    expect(current()).toBe('27')
  })
})

describe('Tasks swimlanes', () => {
  it('by Project: also open projects without tasks, and Unassigned', () => {
    renderHub()
    expect(laneLabels()).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Gamma', 'Unassigned']))
    expect(tickets(lane('Alpha'))).toEqual(expect.arrayContaining(['T-1', 'T-2', 'T-3']))
    expect(tickets(lane('Beta'))).toEqual([])
    expect(tickets(lane('Unassigned'))).toEqual(['T-4'])
    // Done and all tasks of the project.
    expect(lane('Alpha').textContent).toContain('1/4')
  })

  it('follow the active Group by', () => {
    renderHub({ filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'priority' } })
    expect(tickets(lane('High'))).toEqual(['T-1'])
    renderHub({ filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'status' } })
    expect(tickets(lane('Complete'))).toEqual(['T-3'])
    renderHub({ filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'none' } })
    expect(laneKeys()).toHaveLength(1)
    expect(new Set(tickets(q('.latm-tl')))).toEqual(new Set(['T-1', 'T-2', 'T-3', 'T-4']))
  })

  it('stack what overlaps and share a sub-row otherwise', () => {
    renderHub()
    const track = (ticket: string) => barValue(itemOf(ticket), 'track')
    expect([track('T-1'), track('T-2'), track('T-3')]).toEqual([0, 1, 0])
    // 6 and 5 days, two days apart.
    const left = (ticket: string) => barValue(itemOf(ticket), 'left')
    expect(left('T-2') - left('T-1')).toBe(2 * 40)
    expect(barValue(itemOf('T-1'), 'bar')).toBe(6 * 40)
  })

  it('mark what has only one date', () => {
    const open = task(6, 'Open', { scheduled: 'Dec 28th, 2026' })
    setup([...TASKS, open])
    renderHub()
    const milestone = (ticket: string) => itemOf(ticket).getAttribute('data-latm-cal-milestone')
    expect([milestone('T-4'), milestone('T-6'), milestone('T-1')]).toEqual(['deadline', 'start', null])
    // Their dates are where they are set: Dec 30th is 2 days after Dec 28th.
    expect(barValue(itemOf('T-4'), 'left') - barValue(itemOf('T-6'), 'left')).toBe(2 * 40)
  })

  it('stack a task without an end below what its title reaches', () => {
    const next = task(7, 'Next', { scheduled: 'Jan 5th, 2027', due: 'Jan 6th, 2027' })
    const trackOfNext = (title: string) => {
      setup([task(6, title, { scheduled: 'Dec 28th, 2026' }), next])
      renderHub()
      return barValue(itemOf('T-7'), 'track')
    }
    expect(trackOfNext('Short')).toBe(0)
    expect(trackOfNext('A title that goes on for much longer than a week')).toBe(1)
  })

  it('collapse and expand, together with the group of the list', () => {
    renderHub()
    inLane('Alpha', '.latm-group-toggle').focus()
    inLane('Alpha', '.latm-group-toggle').click()
    expect(tickets(lane('Alpha'))).toEqual([])
    const toggle = inLane('Alpha', '.latm-group-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle)

    click('[data-latm-task-view="list"]')
    expect(q('[data-latm-task-ticket="T-1"].latm-task-row')).toBeNull()
    expect(q('[data-latm-task-ticket="T-4"].latm-task-row')).not.toBeNull()
    click('[data-latm-task-view="timeline"]')
    inLane('Alpha', '.latm-group-toggle').click()
    expect(tickets(lane('Alpha'))).toHaveLength(3)
  })

  it('show one bar for all tasks with dates while collapsed, which expands them', () => {
    renderHub()
    expect(q('.latm-tl-composite')).toBeNull()
    for (const label of ['Alpha', 'Beta']) inLane(label, '.latm-group-toggle').click()
    const bar = inLane('Alpha', '.latm-tl-composite')
    expect(bar.getAttribute('aria-label')).toBe('Expand Alpha: 3 tasks, Dec 24, 2026 – Jan 6, 2027')
    expect(bar.textContent).toContain('3 tasks')
    expect(barValue(bar, 'bar')).toBe(14 * 40)
    // Nothing to show.
    expect(inLane('Beta', '.latm-tl-composite')).toBeNull()

    bar.focus()
    bar.click()
    expect(tickets(lane('Alpha'))).toHaveLength(3)
    expect(q('.latm-tl-composite')).toBeNull()
    expect(document.activeElement).toBe(inLane('Alpha', '.latm-group-toggle'))
  })

  it('keep the clicked name in place when a lane that is partly scrolled away is collapsed', async () => {
    renderHub()
    await Promise.resolve()
    const scroller = q('[data-latm-cal-scroll]')!
    scroller.style.overflowY = 'auto'
    Object.defineProperties(scroller, { clientHeight: { value: 300 }, scrollHeight: { value: 2000 } })
    // The lane starts at 100px, and its name stays below the 45px of dates.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const isName = this.classList.contains('latm-tl-names')
      const isLane = isName || this.hasAttribute('data-latm-tl-lane')
      const top = isLane ? 100 - scroller.scrollTop : 0
      return { top: isName ? Math.max(45, top) : top } as DOMRect
    })
    try {
      scroller.scrollTop = 400
      scroller.dispatchEvent(new Event('scroll'))
      inLane('Alpha', '.latm-group-toggle').click()
      expect(100 - scroller.scrollTop).toBe(45)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('keep the clicked name in place when a lane is expanded after everything fitted', async () => {
    renderHub()
    await Promise.resolve()
    const scroller = q('[data-latm-cal-scroll]')!
    scroller.style.overflowY = 'auto'
    // Overflows only while Alpha is expanded, and stops at the ends, which jsdom doesn't.
    const height = () => (inLane('Alpha', '.latm-tl-composite') ? 300 : 2000)
    let top = 0
    Object.defineProperties(scroller, {
      clientHeight: { value: 300 },
      scrollHeight: { get: height },
      scrollTop: {
        get: () => Math.min(top, height() - 300),
        set: (value: number) => {
          top = Math.max(0, Math.min(value, height() - 300))
        },
      },
    })
    scroller.scrollTop = 400
    scroller.dispatchEvent(new Event('scroll'))
    inLane('Alpha', '.latm-group-toggle').click()
    expect(scroller.scrollTop).toBe(0)
    inLane('Alpha', '.latm-group-toggle').click()
    expect(scroller.scrollTop).toBe(0)
    // Nor does the next render go back to the old position.
    expect(state.timelines?.tasks?.scroll.lanes?.top ?? 0).toBe(0)
  })

  it('draw the bar of a collapsed group only where the dates go', () => {
    renderHub()
    inLane('Alpha', '.latm-group-toggle').click()
    expect(inLane('Alpha', '.latm-tl-composite')).not.toBeNull()
    for (let i = 0; i < 40; i++) action('next')
    expect(q('.latm-tl-composite')).toBeNull()
    expect(inLane('Alpha', '.latm-group-toggle').getAttribute('aria-expanded')).toBe('false')
  })

  it('show the start time at Day zoom, also of a task over several days', () => {
    const long = task(6, 'Long', { scheduled: 'Dec 28th, 2026 09:00', due: 'Dec 30th, 2026 17:00' })
    const short = task(7, 'Short', { scheduled: 'Dec 28th, 2026 11:00', due: 'Dec 28th, 2026 12:00' })
    setup([long, short, trip])
    renderHub({ timelineZoom: 'day' })
    const time = (ticket: string) => q('.latm-cal-time', itemOf(ticket))?.textContent
    expect([time('T-6'), time('T-7'), time('T-1')]).toEqual(['09:00', '11:00', undefined])
  })

  it('are named without the brackets of links in a project\'s title', () => {
    const linked = createProjectRecord({ numericId: 9, title: 'Launch [[Website]]', status: 'Active' })
    setup([], { projects: [linked] })
    renderHub()
    expect(laneLabels()).toContain('Launch Website')
    expect(q('[title="Add task to Launch Website"]')).not.toBeNull()
    renderProjects()
    expect(laneLabels()).toEqual(['P-9 Launch Website'])
  })

  it('have the project\'s status and page, and add tasks to it', () => {
    renderHub()
    inLane('Beta', '[title="Add task to Beta"]').click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledWith(expect.objectContaining({ project: beta.originalName }))
    inLane('Beta', '.latm-group-title-btn').click()
    expect(ctx.openPage).toHaveBeenLastCalledWith(beta.originalName, false)
    inLane('Beta', '[data-latm-picker="status"]').click()
    expect(q('[data-latm-mount="status-popover"]')).not.toBeNull()
  })

  it('leave out tasks listed only as the parent of a match', () => {
    const parent = task(20, 'Umbrella', { due: 'Dec 28th, 2026' })
    const child = task(21, 'Needle', { due: 'Dec 28th, 2026', parentTask: parent.originalName })
    setup([parent, child])
    renderHub({ filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), search: 'needle' } })
    expect(tickets(q('.latm-tl'))).toEqual(['T-21'])
  })

  it('follow search and filters, and say when nothing matches', () => {
    renderHub()
    state.filter.search = 'overlap'
    renderTasksHub(container, ctx, state)
    expect(tickets(q('.latm-tl'))).toEqual(['T-2'])
    state.filter.search = ''
    state.filter.priorities = ['High']
    renderTasksHub(container, ctx, state)
    expect(tickets(q('.latm-tl'))).toEqual(['T-1'])
    // Grouped by Project, the open projects and Unassigned stay, as in the list.
    state.filter.search = 'nothing like this'
    for (const groupBy of ['status', 'none'] as const) {
      state.filter.groupBy = groupBy
      renderTasksHub(container, ctx, state)
      expect(laneKeys()).toEqual([])
      expect(q('.latm-tl .latm-empty-state')!.textContent).toBe('No tasks match the current view and filters.')
      // No line through the message.
      expect(q('[data-latm-cal-now]')).toBeNull()
    }
  })
})

describe('Projects roadmap', () => {
  it('has one row per project, in the order of the list, with its progress on the bar', () => {
    renderProjects()
    expect(laneLabels()).toEqual(['P-1 Alpha', 'P-2 Beta', 'P-3 Gamma'])
    // From Start to Target, or only the Target.
    expect(barValue(itemOf('P-1'), 'bar')).toBe(20 * 8)
    expect(itemOf('P-1').hasAttribute('data-latm-cal-milestone')).toBe(false)
    expect(q('[data-latm-tl-done]', itemOf('P-1'))!.getAttribute('data-latm-tl-done')).toBe('25')
    expect(itemOf('P-2').getAttribute('data-latm-cal-milestone')).toBe('deadline')
    expect(tickets(lane('P-3 Gamma'))).toEqual([])

    state.projectFilter = { ...state.projectFilter, sortBy: 'id', sortDir: 'desc' }
    renderTasksHub(container, ctx, state)
    expect(laneLabels()).toEqual(['P-3 Gamma', 'P-2 Beta', 'P-1 Alpha'])
  })

  it('has collapsible headers when grouped', () => {
    renderProjects('status')
    expect(laneLabels()).toEqual(['Active', 'P-1 Alpha', 'P-2 Beta', 'Backlog', 'P-3 Gamma'])
    inLane('Active', '.latm-group-toggle').click()
    expect(laneLabels()).toEqual(['Active', 'Backlog', 'P-3 Gamma'])
    expect(inLane('Active', '.latm-tl-composite').textContent).toContain('2 projects')
    inLane('Active', '.latm-group-toggle').click()
    expect(laneLabels()).toHaveLength(5)
  })

  it('opens a project from its row, and follows the search', () => {
    renderProjects()
    inLane('P-1 Alpha', '.latm-group-title-btn').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(alpha.originalName, true)
    state.projectFilter = { ...state.projectFilter, search: 'beta' }
    renderTasksHub(container, ctx, state)
    expect(laneLabels()).toEqual(['P-2 Beta'])
  })
})

describe('the Unscheduled drawer', () => {
  it('lists what has no dates, following the filters', () => {
    renderHub()
    const button = () => q('[data-latm-cal-action="unscheduled"]')!
    const drawer = () => q('[data-latm-cal-unscheduled]')
    expect(button().textContent).toBe('Unscheduled (1)')
    expect(drawer()).toBeNull()
    action('unscheduled')
    expect(button().getAttribute('aria-expanded')).toBe('true')
    expect(tickets(drawer())).toEqual(['T-5'])

    state.filter.search = 'trip'
    renderTasksHub(container, ctx, state)
    expect(button().textContent).toBe('Unscheduled (0)')
    expect(tickets(drawer())).toEqual([])
    action('unscheduled')
    expect(drawer()).toBeNull()
  })

  it('lists projects without dates', () => {
    renderProjects()
    action('unscheduled')
    expect(tickets(q('[data-latm-cal-unscheduled]'))).toEqual(['P-3'])
  })
})

describe('item interactions', () => {
  it.each([
    ['a bar', '.latm-tl-items', 'T-1', () => renderHub()],
    ['a milestone', '.latm-tl-items', 'T-4', () => renderHub()],
    [
      'an item of the drawer',
      '[data-latm-cal-unscheduled]',
      'T-5',
      () => {
        renderHub()
        action('unscheduled')
      },
    ],
    ['a project', '.latm-tl-items', 'P-1', () => renderProjects()],
  ] as const)('%s: status, open, menu and hover card', (_name, root, ticket, open) => {
    open()
    const record = [...TASKS, ...PROJECTS].find((entity) => entity.ticketId === ticket)!
    const item = itemOf(ticket, root)

    q('.latm-cal-status', item)!.click()
    expect(q('[data-latm-mount="status-popover"]')).not.toBeNull()
    expect(ctx.openPage).not.toHaveBeenCalled()
    closeAllPopovers()

    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
    const card = () => q('[data-latm-mount="calendar-tooltip"]')
    expect(card()!.textContent).toContain(`${ticket}${record.title}`)
    item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }))
    expect(card()).toBeNull()

    const event = menuEvent()
    item.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(q('[data-latm-mount="entity-context-menu"]')!.getAttribute('aria-label')).toBe(`${ticket} actions`)

    item.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(record.originalName, true)
    item.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(record.originalName, false)
  })

  it('changes the status from a bar', () => {
    renderHub()
    q('.latm-cal-status', itemOf('T-1'))!.click()
    click('[data-latm-mount="status-popover"] [data-status-name="In Progress"]')
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(trip.originalName, { status: 'In Progress' })
  })

})

describe('hover card', () => {
  const lines = () =>
    Array.from(q('[data-latm-mount="calendar-tooltip"]')?.children ?? [], (line) => line.textContent)
  const hover = (node: Element) => {
    node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
    return lines()
  }
  const leave = (node: Element, to: Element | null = null) =>
    node.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: to }))

  it('is the same in the Calendar', () => {
    const child = task(6, 'Pack', { parentTask: trip.originalName, status: 'Complete' })
    setup([...TASKS, child, task(7, 'Book', { parentTask: trip.originalName })])
    renderHub()
    const card = hover(itemOf('T-1'))
    expect(card.slice(0, 4)).toEqual(['T-1Trip', 'StatusTODO', 'PriorityHigh', 'ProjectP-1Alpha'])
    expect(card[4]).toMatch(/^Dates.*Dec 24.*Tomorrow$/)
    expect(card[5]).toBe('Progress1/2')
    renderHub({ taskViewMode: 'calendar', calendarMode: 'month' })
    expect(lines()).toEqual([])
    expect(hover(itemOf('T-1', '.latm-cal-month'))).toEqual(card)
  })

  it('has the progress of a project, and none for a task without subtasks', () => {
    renderHub()
    expect(hover(itemOf('T-1')).join()).not.toContain('Progress')
    renderProjects()
    expect(hover(itemOf('P-1'))).toContain('Progress1/4')
  })

  it.each([
    ['a project row', () => renderProjects()],
    ['a swimlane of a project', () => renderHub()],
  ] as const)('shows on the name of %s', (_name, open) => {
    open()
    const name = inLane('P-1 Alpha', '.latm-group-title-btn')
    const status = inLane('P-1 Alpha', '.latm-pill-status-btn')
    const card = hover(name)
    expect(card[0]).toBe('P-1Alpha')
    expect(card.at(-1)).toBe('Progress1/4')
    // It stays while the pointer moves over the name's parts, and goes with a click.
    leave(name, status)
    expect(lines()).toEqual(card)
    status.click()
    expect(lines()).toEqual([])
    closeAllPopovers()
    hover(name)
    leave(name)
    expect(lines()).toEqual([])
  })

  it('does not show on the buttons of a lane, or on groups that are no project', () => {
    renderHub()
    const name = inLane('P-1 Alpha', '.latm-group-title-btn')
    const toggle = inLane('P-1 Alpha', '.latm-group-toggle')
    hover(name)
    leave(name, toggle)
    expect(lines()).toEqual([])
    expect(hover(toggle)).toEqual([])
    expect(hover(inLane('Unassigned', '.latm-group-label'))).toEqual([])
  })
})

describe('the clock and cleanup', () => {
  it('moves the line of the current time every minute, and today at midnight', () => {
    renderHub()
    const now = () => parseFloat(q('.latm-tl-grid')!.style.getPropertyValue('--latm-tl-now'))
    const before = now()
    vi.advanceTimersByTime(60 * 60_000)
    expect(now() - before).toBeCloseTo(40 / 24, 1)
    action('mode-day')
    vi.advanceTimersByTime(13 * 3_600_000)
    expect(q('.latm-tl-tier-minor [aria-current="date"]')!.textContent).toBe('Tue 29')
  })

  it.each(['tasks', 'projects'] as const)('%s: leaves no timer, menu or hover card behind', (activePane) => {
    renderHub({ activePane })
    // A render replaces the timer of the one before.
    renderTasksHub(container, ctx, state)
    const item = itemOf(activePane === 'tasks' ? 'T-1' : 'P-1')
    item.dispatchEvent(menuEvent())
    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    vi.advanceTimersByTime(400)
    clearTasksHubResources(container)
    expect(q('[data-latm-mount="calendar-tooltip"], [data-latm-mount="entity-context-menu"]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('on detail pages', () => {
  const GRAPH = 'graph-a'
  const parent = createTaskRecord({ numericId: 90, title: 'Parent', tasksExpanded: true })
  afterEach(() => vi.restoreAllMocks())

  it.each(['project', 'task'] as const)('%s: chosen in Display, saved per page and unfurled', (kind) => {
    // jsdom has no layout: the lanes are 1000px high, capped until the section is unfurled.
    const isScroller = (node: Element) => node.hasAttribute('data-latm-cal-scroll')
    const isUnfurled = (node: Element) => node.closest('[data-latm-tasks-unfurled]') !== null
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return isScroller(this) ? 1000 : 0
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
      return isScroller(this) ? (isUnfurled(this) ? 1000 : 400) : 0
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return isUnfurled(this) ? 1040 : 480
    })

    setup([parent, ...TASKS.map((t) => (kind === 'task' ? { ...t, parentTask: parent.originalName } : t))])
    ctx.store.lastHydratedGraphUrl = GRAPH
    const ui = kind === 'project' ? projectViewState() : taskViewState()
    const render = () => {
      if (kind === 'project') renderProjectHeader(container, ctx, alpha, ui)
      else renderTaskHeader(container, ctx, parent, ui)
    }
    render()
    click('[data-latm-tasks-display-btn]')
    click('[data-latm-task-layout-opt="timeline"]')
    expect(tickets(q('.latm-tl'))).toEqual(expect.arrayContaining(['T-1', 'T-2']))
    expect(q('.latm-task-row')).toBeNull()

    action('mode-day')
    action('next')
    render()
    expect(title()).toBe('Jan 1 – 6, 2027')
    const { ticketId, entityType } = kind === 'project' ? alpha : parent
    expect(readEntityListView(document, GRAPH, ticketId, entityType)).toMatchObject({
      taskViewMode: 'timeline',
      timelineZoom: 'day',
    })

    const unfurl = () => q('[data-latm-tasks-unfurl]')!
    expect(unfurl().textContent).toBe('Show all')
    unfurl().click()
    expect(unfurl().textContent).toBe('Show less')
    unfurl().click()
    expect(unfurl().textContent).toBe('Show all')

    // The short one-off timers of popovers and scroll anchors are not the timeline's.
    vi.advanceTimersByTime(5_000)
    expect(vi.getTimerCount()).toBe(1)
    clearEntityHeaderControllers(container)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('offers Show all only while the lanes are higher than the box', () => {
    // jsdom has no layout: only expanded lanes don't fit.
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.hasAttribute('data-latm-cal-scroll') && this.querySelector('.latm-cal-item') ? 1000 : 400
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400)
    renderProjectHeader(container, ctx, alpha, projectViewState())
    click('[data-latm-tasks-display-btn]')
    click('[data-latm-task-layout-opt="timeline"]')
    const toggleAll = () => {
      for (const key of laneKeys()) {
        all('[data-latm-tl-lane]')
          .find((node) => node.getAttribute('data-latm-tl-lane') === key)!
          .querySelector<HTMLElement>('.latm-group-toggle')!
          .click()
      }
    }
    expect(q('[data-latm-tasks-unfurl]')).not.toBeNull()
    toggleAll()
    expect(q('.latm-tl .latm-cal-item')).toBeNull()
    expect(q('[data-latm-tasks-unfurl]')).toBeNull()
    toggleAll()
    expect(q('[data-latm-tasks-unfurl]')!.textContent).toBe('Show all')
  })

  it('has no name for the lane of ungrouped subtasks, which can\'t be collapsed', () => {
    setup([parent, { ...trip, parentTask: parent.originalName }])
    const ui = taskViewState()
    renderTaskHeader(container, ctx, parent, ui)
    click('[data-latm-tasks-display-btn]')
    click('[data-latm-task-layout-opt="timeline"]')
    expect(tickets(q('.latm-tl'))).toEqual(['T-1'])
    expect(q('.latm-tl')!.textContent).not.toContain('All Tasks')
    expect(laneLabels()).toEqual([null])
    expect(q('.latm-tl .latm-group-toggle')).toBeNull()
  })
})
