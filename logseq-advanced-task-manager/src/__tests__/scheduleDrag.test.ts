// @vitest-environment jsdom
/** T-21313: scheduling with the pointer on the Calendar and Timeline. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { toDayNumber } from '../model/scheduleSpan'
import type { PluginSettings, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { isReorderActive } from '../ui/dragReorder'
import { installLogseqSearchShortcut } from '../ui/logseqSearchShortcut'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal, openCreateProjectModal } from '../ui/modals'
import { installNewTaskShortcut } from '../ui/newTaskShortcut'
import { closeAllPopovers } from '../ui/popoverManager'
import { clearTasksHubResources, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { createHubState } from './helpers/hubHarness'

/** Monday. */
const NOW = new Date(2026, 11, 28, 10, 20)
const MONDAY = toDayNumber(NOW)
const dec = (day: number) => toDayNumber(new Date(2026, 11, day))

const alpha = createProjectRecord({ numericId: 1, title: 'Alpha', status: 'Active', startDate: 'Dec 28th, 2026', targetDate: 'Dec 30th, 2026' })
const beta = createProjectRecord({ numericId: 2, title: 'Beta', status: 'Active' })
const task = (numericId: number, title: string, fields: Partial<TaskRecord> = {}) =>
  createTaskRecord({ numericId, title, status: 'TODO', project: alpha.originalName, ...fields })
const focus = task(1, 'Focus', { scheduled: 'Dec 28th, 2026 09:00', due: 'Dec 28th, 2026 10:30' })
const trip = task(2, 'Trip', { scheduled: 'Dec 29th, 2026', due: 'Dec 30th, 2026' })
const day = task(3, 'Day', { scheduled: 'Dec 28th, 2026', due: 'Dec 28th, 2026' })
const invoice = task(4, 'Invoice', { due: 'Dec 30th, 2026' })
const someday = task(5, 'Someday')
const child = task(6, 'Child', { scheduled: 'Dec 28th, 2026', due: 'Dec 28th, 2026', parentTask: trip.originalName })
const TASKS = [focus, trip, day, invoice, someday]

let container: HTMLElement
let ctx: UiContext
let state: TasksHubState

/*
 * jsdom has no layout, so the places the views read are given here. Calendar: gutter 0-50, then 100px a
 * day; All-day strip above y 100, then 1px a minute. Month: cells of 100 x 100. Timeline (Week zoom, 40px
 * a day): names 0-200, today from x 400, dates above y 50, then 50px a lane.
 */
const box = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect
function layout(this: Element): DOMRect {
  const attr = (name: string) => this.getAttribute(name)
  const indexIn = (selector: string) => Array.from(document.querySelectorAll(selector)).indexOf(this)
  if (attr('data-latm-cal-scroll') !== null) return box(0, 0, 4000, 4000)
  if (this.matches('.latm-cal-head')) return box(0, 0, 750, 100)
  if (this.matches('.latm-cal-hour-labels')) return box(0, 100, 50, 1440)
  if (attr('data-latm-cal-column')) return box(50 + 100 * (Number(attr('data-latm-cal-column')) - MONDAY), 100, 100, 1440)
  if (attr('data-latm-cal-cell')) {
    const index = indexIn('[data-latm-cal-cell]')
    return box(100 * (index % 7), 100 * Math.floor(index / 7), 100, 100)
  }
  if (this.matches('.latm-tl-corner')) return box(0, 0, 200, 50)
  if (this.matches('.latm-tl-head')) return box(0, 0, 4000, 50)
  if (this.matches('.latm-tl-dates')) {
    // The canvas starts at the offset of its first day; today is always at x 400.
    const todayTick = document.querySelector<HTMLElement>('.latm-tl-tick[aria-current]')!
    return box(400 - parseFloat(todayTick.style.getPropertyValue('--latm-tl-left')), 0, 20000, 50)
  }
  if (attr('data-latm-tl-lane')) return box(0, 50 + 50 * indexIn('[data-latm-tl-lane]'), 4000, 50)
  return box(0, 0, 0, 0)
}

const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel)
const itemOf = (ticket: string, root = '.latm-cal') =>
  q(`${root} :is([data-latm-task-ticket="${ticket}"], [data-latm-project-ticket="${ticket}"]).latm-cal-item`)!
const handle = (ticket: string, edge: 'start' | 'end') => q(`[data-latm-cal-resize="${edge}"]`, itemOf(ticket))!
const column = (day: number) => q(`[data-latm-cal-column="${day}"]`)!
const lane = (key: string) => q(`[data-latm-tl-lane="${key}"]`)!
const slotsOf = (key: string) => q('.latm-tl-items', lane(key))!

type At = [x: number, y: number]
function pointer(type: string, target: EventTarget, [clientX, clientY]: At, init: MouseEventInit = {}): Event {
  const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
  const event = new Ctor(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, ...init })
  target.dispatchEvent(event)
  return event
}
const press = (target: EventTarget, at: At, init?: MouseEventInit) => pointer('pointerdown', target, at, init)
const moveTo = (at: At) => pointer('pointermove', document, at)
/** The release and the click a browser sends after it. */
function release(at: At, clicked: EventTarget = document.body): void {
  pointer('pointerup', document, at)
  pointer('click', clicked, at)
}
function drag(target: HTMLElement, from: At, to: At): void {
  press(target, from)
  moveTo(to)
  release(to, target)
}
const key = (init: KeyboardEventInit) =>
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))

const updateTask = () => vi.mocked(ctx.mutations.updateTaskFields)
const updateProject = () => vi.mocked(ctx.mutations.updateProjectFields)
/** The only write there was: its page and the fields it sets. */
function written(update: { mock: { calls: unknown[][] } } = updateTask()): [string, Record<string, unknown>] {
  expect(update.mock.calls).toHaveLength(1)
  const [name, patch] = update.mock.calls[0] as [string, Record<string, unknown>]
  return [name, Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))]
}
function expectNothing(): void {
  expect(updateTask()).not.toHaveBeenCalled()
  expect(updateProject()).not.toHaveBeenCalled()
  expect(ctx.openPage).not.toHaveBeenCalled()
  expect(ctx.openCreateTaskModal).not.toHaveBeenCalled()
  expect(ctx.openCreateProjectModal).not.toHaveBeenCalled()
  expect(q('[data-latm-cal-drop], [data-latm-cal-dragging], [data-latm-cal-drag-source]')).toBeNull()
  expect(q('[data-latm-mount="schedule-drag"]')).toBeNull()
  expect(isReorderActive(document)).toBe(false)
}

function render(
  overrides: Partial<TasksHubState> = {},
  data: { tasks?: TaskRecord[]; projects?: ProjectRecord[]; settings?: Partial<PluginSettings> } = {}
): void {
  ctx = createMockUiContext({
    store: createMockStore({
      tasks: (data.tasks ?? TASKS).map((t) => ({ ...t })),
      projects: data.projects ?? [alpha, beta],
      settings: data.settings,
      startOfWeek: 1,
    }),
  })
  vi.spyOn(ctx.mutations, 'updateTaskFields').mockResolvedValue()
  vi.spyOn(ctx.mutations, 'updateProjectFields').mockResolvedValue()
  state = createHubState({ taskViewMode: 'calendar', projectViewMode: 'calendar', ...overrides })
  renderTasksHub(container, ctx, state)
}
const renderTimeline = (groupBy: TasksHubState['filter']['groupBy'], tasks = TASKS) =>
  render({ taskViewMode: 'timeline', filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy } }, { tasks })
const openDrawer = () => pointer('click', q('[data-latm-cal-action="unscheduled"]')!, [0, 0])

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(layout)
  window.localStorage.clear()
  document.body.innerHTML = '<div data-latm-mount="test"></div>'
  container = document.body.firstElementChild as HTMLElement
})

afterEach(() => {
  closeActiveModal()
  closeAllPopovers()
  clearTasksHubResources(container)
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('moving on the Calendar', () => {
  it('moves a block by quarters of an hour from where it was grabbed, with one write and no navigation', () => {
    render()
    const block = itemOf('T-1')
    // Grabbed 30 minutes into it, and dropped a day and 2:05 hours later.
    press(block, [100, 100 + 570])
    moveTo([200, 100 + 695])
    expect(q('[data-latm-cal-drop]', column(dec(29)))!.textContent).toBe('11:00–12:30')
    expect(q('[data-latm-mount="schedule-drag"]')!.textContent).toContain('11:00–12:30')
    expect(updateTask()).not.toHaveBeenCalled()
    release([200, 100 + 695], block)
    expect(written()).toEqual([
      focus.originalName,
      { scheduled: '[[Dec 29th, 2026]] 11:00', due: '[[Dec 29th, 2026]] 12:30' },
    ])
    expect(ctx.openPage).not.toHaveBeenCalled()
  })

  it('still opens an item that is only clicked', () => {
    render()
    const block = itemOf('T-1')
    press(block, [100, 670])
    moveTo([101, 671])
    release([101, 671], block)
    expect(ctx.openPage).toHaveBeenCalledWith(focus.originalName, false)
    expect(updateTask()).not.toHaveBeenCalled()
  })

  it('opens an item clicked after a drag', () => {
    render()
    drag(itemOf('T-1'), [100, 670], [100, 670 + 60])
    vi.runOnlyPendingTimers()
    pointer('click', itemOf('T-1'), [100, 670])
    expect(ctx.openPage).toHaveBeenCalledTimes(1)
  })

  it('turns a block into a whole day on the All-day strip, and a day into an hour on the hours', () => {
    render()
    drag(itemOf('T-1'), [100, 670], [300, 50])
    expect(written()).toEqual([focus.originalName, { scheduled: '[[Dec 30th, 2026]]', due: '[[Dec 30th, 2026]]' }])
    updateTask().mockClear()
    vi.runOnlyPendingTimers()
    drag(itemOf('T-3'), [100, 50], [100, 100 + 14 * 60])
    expect(written()).toEqual([
      day.originalName,
      { scheduled: '[[Dec 28th, 2026]] 14:00', due: '[[Dec 28th, 2026]] 15:00' },
    ])
  })

  it('Month: moves by days and keeps times', () => {
    render({ calendarMode: 'month' })
    const cells = Array.from(document.querySelectorAll('[data-latm-cal-cell]'))
    const at = (dayNumber: number): At => {
      const index = cells.findIndex((cell) => cell.getAttribute('data-latm-cal-cell') === String(dayNumber))
      return [100 * (index % 7) + 50, 100 * Math.floor(index / 7) + 50]
    }
    drag(itemOf('T-1'), at(dec(28)), at(dec(15)))
    expect(written()).toEqual([
      focus.originalName,
      { scheduled: '[[Dec 15th, 2026]] 09:00', due: '[[Dec 15th, 2026]] 10:30' },
    ])
    updateTask().mockClear()
    vi.runOnlyPendingTimers()
    // Grabbed on its second day.
    drag(itemOf('T-2'), at(dec(30)), at(dec(17)))
    expect(written()).toEqual([trip.originalName, { scheduled: '[[Dec 16th, 2026]]', due: '[[Dec 17th, 2026]]' }])
  })

  it('Month: drags out of the list of a full day, which closes', () => {
    const tasks = [1, 2, 3, 4, 5, 6].map((n) => task(n, `Task ${n}`, { due: 'Dec 28th, 2026' }))
    render({ calendarMode: 'month' }, { tasks })
    const more = q(`[data-latm-cal-day="${MONDAY}"]`)!
    pointer('click', more, [0, 0], { detail: 1 })
    const listed = itemOf('T-6', '[data-latm-mount="calendar-day-popover"]')
    const [target] = Array.from(document.querySelectorAll('[data-latm-cal-cell]'))
    press(listed, [900, 900])
    moveTo([50, 50])
    expect(q('[data-latm-mount="calendar-day-popover"]')).toBeNull()
    release([50, 50])
    expect(target.getAttribute('data-latm-cal-cell')).toBe(String(toDayNumber(new Date(2026, 10, 30))))
    expect(written()).toEqual([tasks[5].originalName, { due: '[[Nov 30th, 2026]]' }])
  })

  it('writes the Start and Target of a project', () => {
    render({ activePane: 'projects', projectSubModes: { calendarMode: 'week' } })
    drag(itemOf('P-1'), [100, 50], [200, 50])
    expect(written(updateProject())).toEqual([
      alpha.originalName,
      { startDate: '[[Dec 29th, 2026]]', targetDate: '[[Dec 31st, 2026]]' },
    ])
  })

  it('writes nothing when dropped where it was or outside the grid', () => {
    render()
    drag(itemOf('T-1'), [100, 670], [105, 672])
    expectNothing()
    vi.runOnlyPendingTimers()
    drag(itemOf('T-1'), [100, 670], [20, 800])
    expectNothing()
  })

  it('shows the range until the write is done, then clears it', async () => {
    render()
    let done = () => {}
    updateTask().mockReturnValue(new Promise<void>((resolve) => (done = resolve)))
    drag(itemOf('T-1'), [100, 670], [200, 670])
    expect(q('[data-latm-cal-drop]')).not.toBeNull()
    done()
    await vi.waitFor(() => expect(q('[data-latm-cal-drop]')).toBeNull())
  })

  it('moves a range of 24 hours or more along the All-day strip with its times', () => {
    const shift = task(1, 'Shift', { scheduled: 'Dec 28th, 2026 09:00', due: 'Dec 30th, 2026 17:00' })
    render({}, { tasks: [shift] })
    drag(itemOf('T-1'), [100, 50], [108, 50])
    expectNothing()
    vi.runOnlyPendingTimers()
    drag(itemOf('T-1'), [100, 50], [200, 50])
    expect(written()).toEqual([
      shift.originalName,
      { scheduled: '[[Dec 29th, 2026]] 09:00', due: '[[Dec 31st, 2026]] 17:00' },
    ])
  })

  it('goes on when the item pressed loses a touch to the view, and ends when the view does', () => {
    render()
    const lose = (target: HTMLElement) => target.dispatchEvent(new Event('lostpointercapture', { bubbles: true }))
    const block = itemOf('T-1')
    press(block, [100, 670])
    moveTo([200, 670])
    lose(block)
    release([200, 670], block)
    expect(written()[1]).toMatchObject({ scheduled: '[[Dec 29th, 2026]] 09:00' })
    updateTask().mockClear()
    vi.runOnlyPendingTimers()

    press(block, [100, 670])
    moveTo([300, 670])
    lose(q('[data-latm-cal-dragging]')!)
    release([300, 670], block)
    expect(updateTask()).not.toHaveBeenCalled()
  })

  it('writes under the name the task has by now, and not into another graph', () => {
    render()
    const renamed = { ...focus, originalName: 'Tasks/(T-1) New', lowerName: 'tasks/(t-1) new', title: 'New' }
    const getByUuid = vi.spyOn(ctx.store, 'getEntityByUuid').mockReturnValue(renamed)
    drag(itemOf('T-1'), [100, 670], [200, 670])
    expect(written()[0]).toBe('Tasks/(T-1) New')
    getByUuid.mockRestore()
    updateTask().mockClear()
    vi.runOnlyPendingTimers()

    press(itemOf('T-1'), [100, 670])
    moveTo([200, 670])
    Object.defineProperty(ctx.store, 'graphEpoch', { value: ctx.store.graphEpoch + 1, configurable: true })
    release([200, 670])
    expectNothing()
  })
})

describe('resizing', () => {
  it('moves one edge of a block by quarters of an hour, down to one', () => {
    render()
    drag(handle('T-1', 'end'), [100, 100 + 629], [100, 100 + 691])
    expect(written()).toEqual([
      focus.originalName,
      { scheduled: '[[Dec 28th, 2026]] 09:00', due: '[[Dec 28th, 2026]] 11:30' },
    ])
    updateTask().mockClear()
    vi.runOnlyPendingTimers()
    drag(handle('T-1', 'start'), [100, 100 + 541], [100, 1300])
    expect(written()[1]).toMatchObject({ scheduled: '[[Dec 28th, 2026]] 10:15' })
  })

  it('moves one edge of a bar by days, and sets the date a single one lacks', () => {
    render()
    drag(handle('T-2', 'end'), [349, 50], [449, 50])
    expect(written()).toEqual([trip.originalName, { scheduled: '[[Dec 29th, 2026]]', due: '[[Dec 31st, 2026]]' }])
    updateTask().mockClear()
    vi.runOnlyPendingTimers()
    drag(handle('T-4', 'start'), [251, 50], [151, 50])
    expect(written()).toEqual([invoice.originalName, { scheduled: '[[Dec 29th, 2026]]', due: '[[Dec 30th, 2026]]' }])
  })

  it('has no handle where a bar goes on, or at a date that cannot be read', () => {
    const long = task(1, 'Long', { scheduled: 'Dec 20th, 2026', due: 'Dec 29th, 2026' })
    const vague = task(2, 'Vague', { scheduled: 'Dec 28th, 2026', due: 'end of Q1' })
    render({}, { tasks: [long, vague] })
    expect(handle('T-1', 'start')).toBeNull()
    expect(handle('T-1', 'end')).not.toBeNull()
    expect(handle('T-2', 'end')).toBeNull()
  })

  it('works on the Timeline', () => {
    renderTimeline('project')
    // Lanes: Alpha, Beta, Unassigned. Dec 29 starts at x 440.
    drag(handle('T-2', 'start'), [441, 75], [361, 175])
    expect(written()).toEqual([trip.originalName, { scheduled: '[[Dec 27th, 2026]]', due: '[[Dec 30th, 2026]]' }])
  })
})

describe('the Unscheduled drawer', () => {
  it('schedules what is dragged out of it for an hour, a day or a Month cell', () => {
    render()
    openDrawer()
    const row = () => itemOf('T-5', '[data-latm-cal-unscheduled]')
    drag(row(), [5000, 200], [200, 100 + 14 * 60 + 5])
    expect(written()).toEqual([
      someday.originalName,
      { scheduled: '[[Dec 29th, 2026]] 14:00', due: '[[Dec 29th, 2026]] 15:00' },
    ])
    updateTask().mockClear()
    vi.runOnlyPendingTimers()
    drag(row(), [5000, 200], [200, 50])
    expect(written()).toEqual([someday.originalName, { scheduled: '[[Dec 29th, 2026]]' }])

    render({ calendarMode: 'month' })
    openDrawer()
    drag(row(), [5000, 200], [50, 50])
    expect(written()).toEqual([someday.originalName, { scheduled: '[[Nov 30th, 2026]]' }])
  })

  it('takes over the swimlane on the Timeline, in the same write', () => {
    renderTimeline('project')
    openDrawer()
    drag(itemOf('T-5', '[data-latm-cal-unscheduled]'), [5000, 75], [450, 125])
    expect(written()).toEqual([
      someday.originalName,
      { scheduled: '[[Dec 29th, 2026]]', project: beta.originalName },
    ])
  })

  it('schedules projects', () => {
    render({ activePane: 'projects', projectViewMode: 'timeline', projectSubModes: { timelineZoom: 'week' } })
    openDrawer()
    drag(itemOf('P-2', '[data-latm-cal-unscheduled]'), [5000, 75], [450, 75])
    expect(written(updateProject())).toEqual([beta.originalName, { startDate: '[[Dec 29th, 2026]]' }])
  })
})

describe('swimlanes', () => {
  /** The middle of a lane, on Dec 28 plus `days`. */
  const at = (label: string, days: number): At => {
    const lanes = Array.from(document.querySelectorAll('[data-latm-tl-lane]'))
    const index = lanes.findIndex((node) => node.getAttribute('aria-label')?.includes(label))
    expect(index).toBeGreaterThanOrEqual(0)
    return [420 + 40 * days, 75 + 50 * index]
  }

  it.each([
    ['project', 'Alpha', 'Beta', { project: beta.originalName }],
    ['project', 'Alpha', 'Unassigned', { project: null }],
    ['status', 'TODO', 'In Progress', { status: 'In Progress' }],
    ['priority', 'High', 'Low', { priority: 'Low' }],
  ] as const)('grouped by %s: from %s to %s with the dates in one write', (groupBy, from, to, expected) => {
    const tasks = [
      { ...trip, priority: 'High' as const },
      task(7, 'Other', { status: 'In Progress', priority: 'Low', project: null }),
    ]
    renderTimeline(groupBy, tasks)
    drag(itemOf('T-2'), at(from, 1), at(to, 3))
    expect(written()).toEqual([
      trip.originalName,
      { scheduled: '[[Dec 31st, 2026]]', due: '[[Jan 1st, 2027]]', ...expected },
    ])
  })

  it('changes only the lane when dropped on the same day, and only the dates in the same lane', () => {
    renderTimeline('project')
    drag(itemOf('T-2'), at('Alpha', 1), at('Beta', 1))
    expect(written()).toEqual([trip.originalName, { project: beta.originalName }])
    updateTask().mockClear()
    vi.runOnlyPendingTimers()
    drag(itemOf('T-2'), at('Alpha', 1), at('Alpha', 2))
    expect(Object.keys(written()[1])).toEqual(['scheduled', 'due'])
  })

  it('keeps a project that has no lane, and the parent, until dropped in another lane', () => {
    const hidden = { project: 'Projects/(P-9) Hidden' }
    const parent = task(7, 'Parent', hidden)
    const nested = { ...child, ...hidden, parentTask: parent.originalName }
    renderTimeline('project', [trip, parent, nested])
    drag(itemOf('T-6'), at('Unassigned', 0), at('Unassigned', 1))
    expect(written()).toEqual([
      nested.originalName,
      { scheduled: '[[Dec 29th, 2026]]', due: '[[Dec 29th, 2026]]' },
    ])
    updateTask().mockClear()
    vi.runOnlyPendingTimers()
    drag(itemOf('T-6'), at('Unassigned', 0), at('Beta', 0))
    expect(written()).toEqual([nested.originalName, { project: beta.originalName, parentTask: null }])
  })

  it('takes a subtask out of its parent when it moves to another project', () => {
    renderTimeline('project', [trip, child])
    drag(itemOf('T-6'), at('Alpha', 0), at('Beta', 0))
    expect(written()).toEqual([child.originalName, { project: beta.originalName, parentTask: null }])
  })

  it('gives a task the main status of another status group, but keeps one of the same group', () => {
    const tasks = [trip, task(7, 'Other', { status: 'Complete' })]
    renderTimeline('statusGroup', tasks)
    const lanes = Array.from(document.querySelectorAll('[data-latm-tl-lane]'))
    const own = lanes.findIndex((node) => node.contains(itemOf('T-2')))
    const other = lanes.findIndex((node) => node.contains(itemOf('T-7')) || node.getAttribute('aria-label') === 'Closed')
    drag(itemOf('T-2'), [460, 75 + 50 * own], [460, 75 + 50 * other])
    expect(written()).toEqual([trip.originalName, { status: 'Complete' }])
  })

  it('leaves the bar of a collapsed group alone', () => {
    renderTimeline('project')
    pointer('click', q('button', lane(alpha.lowerName))!, [0, 0])
    const composite = q('.latm-tl-composite')!
    drag(composite, [460, 75], [560, 75])
    expectNothing()
  })
})

describe('empty slots', () => {
  it('hours: a click selects an hour, a drag every quarter it touches, in both directions', () => {
    render()
    const open = vi.mocked(ctx.openCreateTaskModal)
    press(column(dec(29)), [200, 100 + 14 * 60 + 20])
    expect(q('[data-latm-cal-drop]', column(dec(29)))!.textContent).toBe('14:15–15:15')
    release([200, 100 + 14 * 60 + 20])
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheduled: '[[Dec 29th, 2026]] 14:15', due: '[[Dec 29th, 2026]] 15:15' })
    )
    vi.runOnlyPendingTimers()
    drag(column(dec(29)), [200, 100 + 14 * 60 + 5], [200, 100 + 12 * 60 + 5])
    expect(open).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheduled: '[[Dec 29th, 2026]] 12:00', due: '[[Dec 29th, 2026]] 14:15' })
    )
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('days: selects the days dragged over, with the defaults of the filters', () => {
    render({ filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), priorities: ['High'], groupBy: 'none' } })
    drag(q('.latm-cal-all-day-grid')!, [300, 50], [100, 50])
    expect(ctx.openCreateTaskModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheduled: '[[Dec 28th, 2026]]', due: '[[Dec 30th, 2026]]', priority: 'High' })
    )
    vi.runOnlyPendingTimers()
    render({ calendarMode: 'month' })
    drag(q('[data-latm-cal-cell]')!, [50, 50], [150, 50])
    expect(ctx.openCreateTaskModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheduled: '[[Nov 30th, 2026]]', due: '[[Dec 1st, 2026]]' })
    )
  })

  it('lanes: also with those of the swimlane', () => {
    renderTimeline('project')
    const beside = Array.from(document.querySelectorAll('[data-latm-tl-lane]'))[1]
    drag(slotsOf(beside.getAttribute('data-latm-tl-lane')!), [450, 125], [530, 125])
    expect(ctx.openCreateTaskModal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        project: beta.originalName,
        scheduled: '[[Dec 29th, 2026]]',
        due: '[[Dec 31st, 2026]]',
      })
    )
  })

  it('creates projects on the Projects pane, with its tab, filters and group', () => {
    const projectFilter = { ...createDefaultProjectFilterState(), labels: ['web'], priorities: ['Low' as const] }
    render({ activePane: 'projects', projectFilter, projectSubModes: { calendarMode: 'week' } }, { projects: [] })
    drag(q('.latm-cal-all-day-grid')!, [100, 50], [200, 50])
    expect(ctx.openCreateProjectModal).toHaveBeenLastCalledWith(
      expect.objectContaining({
        startDate: '[[Dec 28th, 2026]]',
        targetDate: '[[Dec 29th, 2026]]',
        labels: ['web'],
        priority: 'Low',
      })
    )
    vi.runOnlyPendingTimers()
    render({
      activePane: 'projects',
      projectViewMode: 'timeline',
      projectSubModes: { timelineZoom: 'week' },
      projectFilter: { ...createDefaultProjectFilterState(), groupBy: 'status' },
    })
    drag(q('.latm-tl-items')!, [450, 75], [450, 75])
    expect(ctx.openCreateProjectModal).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'Active', startDate: '[[Dec 29th, 2026]]', targetDate: '[[Dec 29th, 2026]]' })
    )
  })

  it('does nothing on a press that closes a popover, or with another button', () => {
    render()
    pointer('click', q('.latm-cal-status', itemOf('T-1'))!, [0, 0])
    drag(column(dec(29)), [200, 900], [200, 900])
    expect(ctx.openCreateTaskModal).not.toHaveBeenCalled()
    closeAllPopovers()
    press(column(dec(29)), [200, 900], { button: 2 })
    release([200, 900])
    expectNothing()
  })
})

describe('behind the Create dialog', () => {
  const range = (root: ParentNode = document) => q('[data-latm-cal-drop]', root)
  const title = () => q('[data-latm-cal-title]')!.textContent
  const useDialogs = () => {
    ctx.openCreateTaskModal = (defaults) => openCreateTaskModal(ctx, defaults)
    ctx.openCreateProjectModal = (defaults) => openCreateProjectModal(ctx, defaults)
  }
  /** Picks a date of the dialog as the user does, in the text field of its picker. */
  const pick = (side: 'first' | 'second', text: string) => {
    closeAllPopovers()
    const field = { first: 'start-date', second: 'target-date' }[side]
    q(`.latm-modal :is([data-latm-date-side="${side}"], [data-latm-field="${field}"])`)!.click()
    const input = q<HTMLInputElement>('.latm-dp-input:not(.latm-dp-time-input)')!
    input.value = text
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  }
  const openAt = (at: At = [200, 100 + 14 * 60]) => {
    useDialogs()
    press(column(dec(29)), at)
    release(at)
    expect(q('.latm-modal')).not.toBeNull()
  }

  it('keeps the slot marked until the dialog is closed, also when the view is rendered again', () => {
    render()
    openAt()
    expect(range(column(dec(29)))!.textContent).toBe('14:00–15:00')
    renderTasksHub(container, ctx, state)
    expect(range(column(dec(29)))!.textContent).toBe('14:00–15:00')
    key({ key: 'Escape' })
    expect(q('.latm-modal')).toBeNull()
    expect(range()).toBeNull()
  })

  it('follows a time picked in the dialog', () => {
    render()
    openAt()
    pick('second', 'dec 29 16:30')
    expect(range(column(dec(29)))!.textContent).toBe('14:00–16:30')
    expect(title()).toContain('Dec 28, 2026')
  })

  it('goes to the week, day or month of another date', () => {
    render()
    openAt()
    pick('first', 'jan 13 2027 14:00')
    const day = toDayNumber(new Date(2027, 0, 13))
    expect(title()).toBe('Jan 11 – 17, 2027')
    expect(range(column(day))!.textContent).toBe('14:00–15:00')
    closeActiveModal()
    expect(range()).toBeNull()

    render({ calendarMode: 'month' })
    useDialogs()
    const cell = q('[data-latm-cal-cell]')!
    press(cell, [50, 50])
    release([50, 50])
    pick('first', 'mar 10 2027')
    expect(title()).toBe('March 2027')
    expect(range()!.getAttribute('data-latm-cal-cell')).toBe(String(toDayNumber(new Date(2027, 2, 10))))
  })

  it('moves to the All-day strip from 24 hours on, and back to the hours', () => {
    render()
    openAt()
    pick('second', 'dec 30 15:00')
    expect(range(q('.latm-cal-all-day-grid')!)).not.toBeNull()
    expect(range(q('.latm-cal-hours')!)).toBeNull()
    pick('second', 'dec 29 18:00')
    expect(range(q('.latm-cal-all-day-grid')!)).toBeNull()
    expect(range(column(dec(29)))!.textContent).toBe('14:00–18:00')
  })

  it('tells the dialog where the slot is, without what is scrolled away', () => {
    render()
    press(column(dec(29)), [200, 100 + 14 * 60])
    release([200, 100 + 14 * 60])
    const { slot, onDatesChange, onClose } = vi.mocked(ctx.openCreateTaskModal).mock.calls[0][0]!
    vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
      return this.getAttribute('data-latm-cal-drop') ? box(150, 940, 100, 60) : box(0, 0, 750, 970)
    })
    expect(slot!()).toEqual({ left: 150, top: 940, right: 250, bottom: 970 })
    onDatesChange!({ first: null, second: null })
    expect(slot!()).toBeNull()
    onClose!()
  })

  it('works for projects and on the Timeline', () => {
    render({ activePane: 'projects', projectSubModes: { calendarMode: 'week' } }, { projects: [] })
    useDialogs()
    drag(q('.latm-cal-all-day-grid')!, [100, 50], [200, 50])
    pick('first', 'jan 13 2027')
    expect(title()).toBe('Jan 11 – 17, 2027')
    expect(range(q('.latm-cal-all-day-grid')!)).not.toBeNull()
    closeActiveModal()
    vi.runOnlyPendingTimers()

    renderTimeline('project')
    useDialogs()
    const laneKey = Array.from(document.querySelectorAll('[data-latm-tl-lane]'))[1].getAttribute('data-latm-tl-lane')!
    drag(slotsOf(laneKey), [450, 125], [450, 125])
    const before = title()
    pick('first', 'jun 16 2027')
    expect(title()).not.toBe(before)
    expect(title()).toContain('Jun')
    expect(range(slotsOf(laneKey))).not.toBeNull()
    closeActiveModal()
    expect(range()).toBeNull()
  })
})

describe('canceling', () => {
  const gestures: Array<[string, () => HTMLElement, At]> = [
    ['a move', () => itemOf('T-1'), [100, 670]],
    ['a resize', () => handle('T-1', 'end'), [100, 729]],
    ['a slot selection', () => column(dec(29)), [200, 900]],
  ]

  it.each(gestures)('Escape, Cmd+K, pointercancel and a new render end %s without a write', (_name, target, from) => {
    const cancels: Array<() => void> = [
      () => key({ key: 'Escape' }),
      () => key({ key: 'k', ctrlKey: true }),
      () => pointer('pointercancel', document, from),
      () => renderTasksHub(container, ctx, state),
    ]
    for (const cancel of cancels) {
      render()
      const node = target()
      press(node, from)
      moveTo([300, 800])
      expect(q('[data-latm-cal-drop]')).not.toBeNull()
      cancel()
      expectNothing()
      // The button is still down: what follows is no drag and no click either.
      moveTo([300, 900])
      release([300, 900], node.isConnected ? node : document.body)
      expectNothing()
      vi.runOnlyPendingTimers()
    }
  })

  it('the New Task shortcut ends it, so that the release opens or writes nothing more', () => {
    const open = vi.fn()
    const shortcut = installNewTaskShortcut(document, { getShortcut: () => 'ctrl+shift+d', open })
    for (const [, target, from] of gestures) {
      open.mockClear()
      render()
      press(target(), from)
      moveTo([300, 800])
      key({ key: 'd', code: 'KeyD', ctrlKey: true, shiftKey: true })
      expect(open).toHaveBeenCalledTimes(1)
      release([300, 800])
      expectNothing()
      vi.runOnlyPendingTimers()
    }
    shortcut.destroy()
  })

  it('Escape keeps the search', () => {
    render()
    state.filter.search = 'focus'
    renderTasksHub(container, ctx, state)
    press(itemOf('T-1'), [100, 670])
    moveTo([200, 670])
    key({ key: 'Escape' })
    expect(state.filter.search).toBe('focus')
    expectNothing()
  })

  it('Cmd+K also ends it where the plugin opens the search itself', () => {
    const openSearch = vi.fn(async () => {})
    const uninstall = installLogseqSearchShortcut(document, { openSearch, dismissBulkProgress: () => {}, onError: () => {} })
    render()
    const title = q('.latm-cal-title', itemOf('T-1'))!
    title.focus()
    press(title, [100, 670])
    moveTo([200, 670])
    title.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))
    expect(openSearch).toHaveBeenCalledTimes(1)
    expectNothing()
    uninstall()
  })
})
