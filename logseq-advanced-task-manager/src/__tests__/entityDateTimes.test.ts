// @vitest-environment jsdom
/** T-21308: optional `HH:mm` on the built-in Task and Project dates, from typing to Block 1 and back. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  compareDatesAsc,
  entityDateOnDay,
  formatEntityDateDisplay,
  formatEntityDateLink,
  isDateOverdue,
  isDateToday,
  isDateUpcoming,
  parseEntityDateTime,
  parsePlaintextDate,
  unwrapEntityDate,
} from '../model/dates'
import type { DateRangeEdit, DateRangePatch } from '../model/dateRangeEdit'
import { parseProjectProperties, parseTaskProperties } from '../model/properties'
import { createDefaultFilterState, filterTasksByStatusGroupTab, sortProjects, sortTasks } from '../model/query'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { closeActiveDatePicker, openDatePicker, openDateRangePicker } from '../ui/datePicker'
import {
  applyDateRangeTitle,
  createDateRangeContent,
  createRowDateCompactButton,
  dateRangeFieldsFor,
  dateSideFromEvent,
  entityDatesPatch,
} from '../ui/dateRange'
import { buildEntityTooltipRows } from '../ui/entityPill'
import { createProjectRecord, createTaskRecord } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const FMT = 'MMM do, yyyy'
const now = new Date(2026, 11, 28, 12, 0) // Mon Dec 28, 2026, 12:00

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  document.body.innerHTML = ''
})
afterEach(() => {
  closeActiveDatePicker()
  vi.useRealTimers()
})

describe('parseEntityDateTime', () => {
  const link = (raw: string, format = FMT) => {
    const parsed = parseEntityDateTime(raw, now, format)
    return parsed && formatEntityDateLink(parsed, format)
  }

  it.each([
    ['Dec 28', '[[Dec 28th, 2026]]'],
    ['[[Dec 28th, 2026]]', '[[Dec 28th, 2026]]'],
    ['[[Dec 28th, 2026]] 14:00', '[[Dec 28th, 2026]] 14:00'],
    ['[[Dec 28th, 2026]] 2pm', '[[Dec 28th, 2026]] 14:00'],
    ['[[Dec 28th, 2026 14:00]]', '[[Dec 28th, 2026]] 14:00'],
    ['Dec 28th, 2026 9:30', '[[Dec 28th, 2026]] 09:30'],
    ['Dec 28 2:30 PM', '[[Dec 28th, 2026]] 14:30'],
    ['2026-12-28T14:05:59', '[[Dec 28th, 2026]] 14:05'],
    ['today 14:00', '[[Dec 28th, 2026]] 14:00'],
    ['tomorrow 9am', '[[Dec 29th, 2026]] 09:00'],
    ['tomorrow at 12am', '[[Dec 29th, 2026]] 00:00'],
    ['today 12pm', '[[Dec 28th, 2026]] 12:00'],
    ['fri 2pm', '[[Jan 1st, 2027]] 14:00'],
    ['fri 2:30pm', '[[Jan 1st, 2027]] 14:30'],
    ['+3d 10:00', '[[Dec 31st, 2026]] 10:00'],
    ['in 2 weeks 10:00', '[[Jan 11th, 2027]] 10:00'],
    ['9:30', '[[Dec 28th, 2026]] 09:30'],
    ['2 PM', '[[Dec 28th, 2026]] 14:00'],
  ])('reads %s', (raw, expected) => {
    expect(link(raw)).toBe(expected)
  })

  it.each(['', 'soon', 'today 25:00', 'today 9:75', 'today 13pm', 'today 14', 'soon 14:00', '[[Dec 28th, 2026]] later'])(
    'rejects %j',
    (raw) => {
      expect(parseEntityDateTime(raw, now, FMT)).toBeNull()
    }
  )

  it('orders numeric dates by the graph format', () => {
    expect(link('05-03-2026 2pm', 'dd-MM-yyyy')).toBe('[[05-03-2026]] 14:00')
    expect(parseEntityDateTime('05-03-2026 2pm', now, 'dd-MM-yyyy')!.date).toEqual(new Date(2026, 2, 5, 14))
    expect(parseEntityDateTime('05-03-2026 2pm', now, 'MM-dd-yyyy')!.date).toEqual(new Date(2026, 4, 3, 14))
  })

  it('keeps a time that daylight saving skips on that day as written', () => {
    // 02:30 does not exist on Mar 14, 2027 in New York; `date` itself has to land an hour later.
    vi.stubEnv('TZ', 'America/New_York')
    try {
      expect(new Date(2027, 2, 14, 2, 30).getHours()).toBe(3)
      expect(link('Mar 14 2027 2:30am')).toBe('[[Mar 14th, 2027]] 02:30')
      expect(formatEntityDateDisplay('Mar 14th, 2027 02:30', now, FMT)).toBe('Mar 14, 2027 02:30')
      const moved = entityDateOnDay(new Date(2027, 2, 14), parseEntityDateTime('Mar 13th, 2027 02:30', now, FMT))
      expect(formatEntityDateLink(moved, FMT)).toBe('[[Mar 14th, 2027]] 02:30')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('leaves the date-only parser of custom properties alone', () => {
    expect(parsePlaintextDate('Dec 28 14:00', now, FMT)).toBeNull()
  })
})

describe('Block 1 fields', () => {
  it('unwraps the journal link and keeps the time, from Block 1 and from Logseq properties', () => {
    const block1 = 'scheduled:: [[Dec 28th, 2026]]\ndue:: [[Dec 28th, 2026]] 14:00'
    expect(parseTaskProperties(block1)).toMatchObject({ scheduled: 'Dec 28th, 2026', due: 'Dec 28th, 2026 14:00' })
    expect(
      parseProjectProperties(null, { startDate: '[[Dec 28th, 2026]] 9:05', targetDate: ['[[Dec 29th, 2026]] 14:00'] })
    ).toMatchObject({ startDate: 'Dec 28th, 2026 09:05', targetDate: 'Dec 29th, 2026 14:00' })
  })

  it('keeps text after the link that is not a time as written', () => {
    expect(unwrapEntityDate('[[Dec 28th, 2026]] later')).toBe('[[Dec 28th, 2026]] later')
  })
})

describe('overdue, filters and sorting', () => {
  it('a timed value is overdue once its minute has passed, a date-only one from the next day', () => {
    const at = (h: number, m: number, s = 0) => new Date(2026, 11, 28, h, m, s)
    const timed = 'Dec 28th, 2026 09:00'
    expect(isDateOverdue(timed, false, at(8, 59), FMT)).toBe(false)
    expect(isDateOverdue(timed, false, at(9, 0, 59), FMT)).toBe(false)
    expect(isDateOverdue(timed, false, at(9, 1), FMT)).toBe(true)
    expect(isDateOverdue(timed, true, at(9, 1), FMT)).toBe(false)
    expect(isDateOverdue('Dec 28th, 2026', false, at(23, 59), FMT)).toBe(false)
    expect(isDateOverdue('Dec 28th, 2026', false, new Date(2026, 11, 29), FMT)).toBe(true)
  })

  it('Today and Upcoming match the calendar day', () => {
    expect(isDateToday('Dec 28th, 2026 00:00', now, FMT)).toBe(true)
    expect(isDateToday('Dec 28th, 2026 23:59', now, FMT)).toBe(true)
    expect(isDateUpcoming('Dec 28th, 2026 23:59', now, FMT)).toBe(false)
    expect(isDateUpcoming('Dec 29th, 2026 00:00', now, FMT)).toBe(true)

    const tasks = [
      createTaskRecord({ numericId: 1, due: 'Dec 28th, 2026 09:00' }),
      createTaskRecord({ numericId: 2, due: 'Dec 28th, 2026 18:00' }),
      createTaskRecord({ numericId: 3, due: 'Dec 29th, 2026 09:00' }),
    ]
    const ids = (state: 'today' | 'upcoming' | 'overdue') =>
      filterTasksByStatusGroupTab(
        tasks, 'all', { ...createDefaultFilterState(DEFAULT_SETTINGS), dueStates: [state] }, DEFAULT_SETTINGS, undefined, now, FMT
      ).map((t) => t.numericId)
    expect(ids('today')).toEqual([1, 2])
    expect(ids('upcoming')).toEqual([3])
    expect(ids('overdue')).toEqual([1])
  })

  it('sorts by day, then date-only before timed, then time, with empty values last', () => {
    const inOrder = [
      'Dec 27th, 2026 23:59',
      '[[Dec 28th, 2026]]',
      'Dec 28th, 2026 00:00',
      '[[Dec 28th, 2026]] 09:00',
      'Dec 28th, 2026 14:00',
      'Dec 29th, 2026',
    ]
    const shuffled = [null, ...[...inOrder].reverse()]
    expect([...shuffled].sort((a, b) => compareDatesAsc(a, b, now, FMT))).toEqual([...inOrder, null])

    const opts = { today: now, dateFormat: FMT }
    const tasks = shuffled.map((raw, i) => createTaskRecord({ numericId: i + 1, scheduled: raw, due: raw }))
    const projects = shuffled.map((raw, i) => createProjectRecord({ numericId: i + 1, startDate: raw, targetDate: raw }))
    for (const by of ['scheduled', 'due'] as const) {
      expect(sortTasks(tasks, DEFAULT_SETTINGS, { ...opts, sortBy: by, sortDir: 'asc' }).map((t) => t[by])).toEqual([...inOrder, null])
      expect(sortTasks(tasks, DEFAULT_SETTINGS, { ...opts, sortBy: by, sortDir: 'desc' }).map((t) => t[by])).toEqual([
        ...[...inOrder].reverse(),
        null,
      ])
    }
    for (const by of ['startDate', 'targetDate'] as const) {
      expect(sortProjects(projects, DEFAULT_SETTINGS, { ...opts, sortBy: by, sortDir: 'asc' }).map((p) => p[by])).toEqual([
        ...inOrder,
        null,
      ])
    }
  })
})

describe('writes', () => {
  const TASK = 'Tasks/(T-1) Alpha'
  const PROJECT = 'Projects/(P-1) Launch'
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations
  const block1 = (page: string) => fake.inspect.contents(page)[0]

  beforeEach(async () => {
    fake = createFakeLogseq({
      pages: [
        { name: 'Tasks', blocks: [''] },
        { name: TASK, blocks: ['status:: TODO\nscheduled:: [[Dec 28th, 2026]] 09:00\ndue:: [[Dec 28th, 2026]] 10:30'] },
        { name: PROJECT, blocks: ['status:: Active\nstart-date:: [[Dec 28th, 2026]] 09:00\ntarget-date:: [[Dec 30th, 2026]]'] },
      ],
    })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.refreshPages([TASK, PROJECT])
    store.hasHydratedGraph = true
    mutations = new EntityMutations(store, new TodoSyncManager(store))
  })
  afterEach(() => restore())

  it('round-trips a time through Block 1 and a page refresh', async () => {
    expect(store.getTask(TASK)).toMatchObject({ scheduled: 'Dec 28th, 2026 09:00', due: 'Dec 28th, 2026 10:30' })
    expect(store.getProject(PROJECT)).toMatchObject({ startDate: 'Dec 28th, 2026 09:00', targetDate: 'Dec 30th, 2026' })

    await mutations.updateTaskFields(TASK, { due: 'tomorrow 2pm', scheduled: '[[Dec 28th, 2026]]' })
    await mutations.updateProjectFields(PROJECT, { targetDate: '[[Dec 30th, 2026]] 9:05' })
    expect(block1(TASK)).toMatch(/^scheduled:: \[\[Dec 28th, 2026\]\]$/m)
    expect(block1(TASK)).toMatch(/^due:: \[\[Dec 29th, 2026\]\] 14:00$/m)
    expect(block1(PROJECT)).toMatch(/^target-date:: \[\[Dec 30th, 2026\]\] 09:05$/m)

    await store.refreshPages([TASK, PROJECT])
    expect(parseTaskProperties(store.getTask(TASK)!.rawBlock1Content).due).toBe('Dec 29th, 2026 14:00')
    expect(unwrapEntityDate(store.getProject(PROJECT)!.targetDate)).toBe('Dec 30th, 2026 09:05')
  })

  it('saves a change of the time alone, and nothing when date and time are unchanged', async () => {
    await mutations.updateTaskFields(TASK, { due: '[[Dec 28th, 2026]] 10:30' })
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    await mutations.updateTaskFields(TASK, { due: '[[Dec 28th, 2026]] 10:45' })
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
    expect(block1(TASK)).toContain('due:: [[Dec 28th, 2026]] 10:45')
  })

  it('a bulk move to a day keeps the own time of each item', async () => {
    const day = new Date(2027, 0, 5)
    const other = (await mutations.createTask({ title: 'All day', due: 'Dec 30' })).task.originalName
    await mutations.bulkUpdateTaskFields([TASK, other], (t) => entityDatesPatch(t, [{ side: 'second', type: 'day', day }], FMT))
    expect(block1(TASK)).toMatch(/^due:: \[\[Jan 5th, 2027\]\] 10:30$/m)
    expect(block1(other)).toMatch(/^due:: \[\[Jan 5th, 2027\]\]$/m)
    await mutations.bulkUpdateProjectFields([PROJECT], (p) => entityDatesPatch(p, [{ side: 'first', type: 'day', day }], FMT))
    expect(block1(PROJECT)).toMatch(/^start-date:: \[\[Jan 5th, 2027\]\] 09:00$/m)
  })

  it('clones keep the times', async () => {
    const [task] = await mutations.bulkCloneTasks([TASK])
    expect(block1(task.originalName)).toContain('scheduled:: [[Dec 28th, 2026]] 09:00')
    expect(block1(task.originalName)).toContain('due:: [[Dec 28th, 2026]] 10:30')
    const [project] = await mutations.bulkCloneProjects([PROJECT])
    expect(block1(project.originalName)).toContain('start-date:: [[Dec 28th, 2026]] 09:00')
    expect(block1(project.originalName)).toContain('target-date:: [[Dec 30th, 2026]]')
  })

  it('conversions keep the times, in both directions', async () => {
    const asProject = (await mutations.convertEntity(TASK, 'project'))!.newPageName
    expect(block1(asProject)).toContain('start-date:: [[Dec 28th, 2026]] 09:00')
    expect(block1(asProject)).toContain('target-date:: [[Dec 28th, 2026]] 10:30')
    expect(store.getProject(asProject)).toMatchObject({ startDate: 'Dec 28th, 2026 09:00', targetDate: 'Dec 28th, 2026 10:30' })

    const asTask = (await mutations.convertEntity(PROJECT, 'task'))!.newPageName
    expect(block1(asTask)).toContain('scheduled:: [[Dec 28th, 2026]] 09:00')
    expect(block1(asTask)).toContain('due:: [[Dec 30th, 2026]]')
  })
})

describe('range display', () => {
  const FIELDS = dateRangeFieldsFor('task')
  const control = (first: string | null, second: string | null) => {
    const btn = document.createElement('button')
    btn.className = 'latm-date-range'
    btn.append(...createDateRangeContent(document, { first, second, dateFormat: FMT, fields: FIELDS, emptyMarker: true }))
    applyDateRangeTitle(btn, FIELDS, { first, second }, FMT)
    document.body.appendChild(btn)
    return btn
  }

  it.each([
    ['Dec 31st, 2026 14:00', null, 'Dec 31, 14:00→—'],
    ['Dec 28th, 2026 09:00', 'Dec 28th, 2026 10:30', 'Today 09:00→10:30'],
    ['Dec 31st, 2026 09:00', 'Dec 31st, 2026 10:30', 'Dec 31, 09:00→10:30'],
    ['Dec 31st, 2027 09:00', 'Dec 31st, 2027 10:30', 'Dec 31, 2027 09:00→10:30'],
    ['Dec 30th, 2026 14:00', 'Dec 31st, 2026 11:00', 'Dec 30, 14:00→Dec 31, 11:00'],
    ['Dec 30th, 2027 14:00', 'Dec 31st, 2027 11:00', 'Dec 30, 14:00→Dec 31, 2027 11:00'],
    // Only one side timed: both keep their day.
    ['Dec 31st, 2026', 'Dec 31st, 2026 10:30', 'Dec 31→Dec 31, 10:30'],
    ['Dec 29th, 2026 09:00', 'Dec 31st, 2027 10:30', 'Tom… 09:00→Dec 31, 2027 10:30'],
  ])('shows %s to %s', (first, second, expected) => {
    expect(control(first, second).textContent).toBe(expected)
  })

  it('names both dates in full in the accessible name and tooltips', () => {
    expect(control('Dec 28th, 2026 09:00', 'Dec 28th, 2026 10:30').getAttribute('aria-label')).toBe(
      'Scheduled: Today 09:00 → Due: Today 10:30'
    )
    const task = createTaskRecord({ due: 'Dec 28th, 2026 10:30' })
    expect(buildEntityTooltipRows(task, () => null, DEFAULT_SETTINGS, FMT)).toContainEqual(['Due', 'Today 10:30', true])
    const compact = createRowDateCompactButton(document, {
      fields: FIELDS, dateFormat: FMT, overdue: false, first: 'Dec 28th, 2026 09:00', second: 'Dec 28th, 2026 10:30',
    })
    expect(compact!.textContent).toBe('Today 10:30')
    expect(formatEntityDateDisplay('someday', now, FMT)).toBe('someday')
  })

  it('splits a condensed range at its arrow, so each visible side opens its own date', () => {
    const btn = control('Dec 31st, 2026 09:00', 'Dec 31st, 2026 10:30')
    btn.getBoundingClientRect = () => ({ left: 0, width: 120 }) as DOMRect
    btn.querySelector('.latm-date-range-arrow')!.getBoundingClientRect = () => ({ left: 75, width: 10 }) as DOMRect
    const at = (clientX: number) => {
      const e = new MouseEvent('click', { clientX, detail: 1 })
      Object.defineProperty(e, 'target', { value: btn })
      return dateSideFromEvent(e)
    }
    expect(at(70)).toBe('first')
    expect(at(85)).toBe('second')
  })
})

describe('date picker', () => {
  const anchor = { top: 0, left: 0, right: 0, bottom: 0 }
  const input = () => document.querySelector<HTMLInputElement>('.latm-dp-input')!
  const enter = (value: string) => {
    input().value = value
    input().dispatchEvent(new Event('input'))
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  }
  const day = (n: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.latm-dp-day:not(.latm-dp-outside)')].find((b) => b.textContent === n)!
  const quick = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('.latm-dp-quick-btn')].find((b) => b.textContent === label)!
  const open = () => {
    const spies = { onChange: vi.fn<(patch: DateRangePatch, edits: readonly DateRangeEdit[]) => void>(), onOpenDatePage: vi.fn() }
    openDateRangePicker(document, anchor, {
      first: { label: 'Scheduled', currentRaw: null },
      second: { label: 'Due', currentRaw: '[[Dec 30th, 2026]] 14:00' },
      initialSide: 'second',
      dateFormat: FMT,
      startOfWeek: 0,
      ...spies,
    })
    return spies
  }

  it('opens the journal page without the time', () => {
    const { onOpenDatePage } = open()
    expect(input().value).toBe('Dec 30th, 2026 14:00')
    document.querySelector<HTMLElement>('[data-latm-prop-action="open"]')!.click()
    expect(onOpenDatePage).toHaveBeenCalledWith('Dec 30th, 2026', false)
  })

  it.each([
    ['tomorrow 2:30pm', '[[Dec 29th, 2026]] 14:30'],
    ['Dec 31', '[[Dec 31st, 2026]]'],
    // A time alone keeps the stored day.
    ['9am', '[[Dec 30th, 2026]] 09:00'],
  ])('typing %s saves %s', (typed, saved) => {
    const { onChange } = open()
    enter(typed)
    expect(onChange.mock.calls[0][0]).toEqual({ second: saved })
  })

  it('a picked day keeps the time shown in the input', () => {
    const first = open()
    day('31').click()
    expect(first.onChange.mock.calls[0][0]).toEqual({ second: '[[Dec 31st, 2026]] 14:00' })

    const second = open()
    input().value = 'Dec 30'
    input().dispatchEvent(new Event('input'))
    day('31').click()
    expect(second.onChange.mock.calls[0][0]).toEqual({ second: '[[Dec 31st, 2026]]' })
  })

  it('bulk: each item keeps its own time for a picked day, and gets a typed value as typed', () => {
    const item = createTaskRecord({ due: 'Jan 5th, 2027 08:15' })
    const forItem = (spies: ReturnType<typeof open>) => entityDatesPatch(item, spies.onChange.mock.lastCall![1], FMT)

    const picked = open()
    day('31').click()
    expect(forItem(picked)).toEqual({ due: '[[Dec 31st, 2026]] 08:15' })
    expect(document.querySelector('.latm-date-popover')).toBeNull()

    const viaQuick = open()
    quick('Tomorrow').click()
    expect(forItem(viaQuick)).toEqual({ due: '[[Dec 29th, 2026]] 08:15' })

    // Typed first, then a day picked: the typed time is meant for every item.
    const typed = open()
    input().value = 'today 4pm'
    input().dispatchEvent(new Event('input'))
    day('31').click()
    expect(forItem(typed)).toEqual({ due: '[[Dec 31st, 2026]] 16:00' })

    // Cleared first: no item has a time left to keep, even while that write is still running.
    const cleared = open()
    document.querySelector<HTMLElement>('[data-latm-date-clear]')!.click()
    day('31').click()
    expect(forItem(cleared)).toEqual({ due: '[[Dec 31st, 2026]]' })
  })

  it('custom date properties stay date-only', () => {
    const onSelect = vi.fn()
    openDatePicker(document, anchor, { currentRaw: null, dateFormat: FMT, startOfWeek: 0, onSelect, onClear: vi.fn() })
    enter('tomorrow 2pm')
    expect(onSelect).not.toHaveBeenCalled()
    enter('tomorrow')
    expect(onSelect).toHaveBeenCalledWith('[[Dec 29th, 2026]]')
  })
})
