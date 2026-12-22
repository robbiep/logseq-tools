// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import {
  compareDatesAsc,
  formatJournalDateLink,
  formatShortDateDisplay,
  formatShortTimestampDisplay,
  formatTimestamp,
  isDateOverdue,
  isDateToday,
  isDateUpcoming,
  isDayFirstDateFormat,
  parsePlaintextDate,
  parseTimestamp,
} from '../model/dates'
import {
  createDefaultFilterState,
  createDefaultProjectFilterState,
  filterAndSortProjectsByStatusGroupTab,
  filterTasksByStatusGroupTab,
  filterTasksForHierarchicalTab,
  sortProjects,
  sortTasks,
} from '../model/query'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { closeActiveDatePicker, openDatePicker } from '../ui/datePicker'
import { buildEntityTooltipRows } from '../ui/entityPill'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal, openPromoteTaskModal } from '../ui/modals'
import {
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const ref = new Date(2026, 10, 26) // Thu Nov 26, 2026
const march5 = new Date(2026, 2, 5)

/** [preferredDateFormat, how March 5, 2026 is written in it] */
const FORMATS: Array<[string, string]> = [
  ['dd-MM-yyyy', '05-03-2026'],
  ['dd/MM/yyyy', '05/03/2026'],
  ['dd.MM.yyyy', '05.03.2026'],
  ['E, dd-MM-yyyy', 'Thu, 05-03-2026'],
  ['EEE, dd.MM.yyyy', 'Thu, 05.03.2026'],
  ['EEEE, dd/MM/yyyy', 'Thursday, 05/03/2026'],
  ['d.M.yy', '5.3.26'],
  ['MM-dd-yyyy', '03-05-2026'],
  ['MM/dd/yyyy', '03/05/2026'],
  ['MM.dd.yyyy', '03.05.2026'],
  ['MM_dd_yyyy', '03_05_2026'],
  ['EEEE, MM/dd/yyyy', 'Thursday, 03/05/2026'],
  ['yyyy-MM-dd', '2026-03-05'],
  ['yyyy/MM/dd', '2026/03/05'],
  ['yyyy.MM.dd', '2026.03.05'],
  ['yyyy_MM_dd', '2026_03_05'],
  ['MMM do, yyyy', 'Mar 5th, 2026'],
  ['MMMM do, yyyy', 'March 5th, 2026'],
  ['do MMM yyyy', '5th Mar 2026'],
  ['do MMMM yyyy', '5th March 2026'],
]

const ymd = (d: Date | null) => (d ? [d.getFullYear(), d.getMonth() + 1, d.getDate()] : null)

/** Every day of a common year plus a leap day, so all ambiguous month/day pairs are covered. */
const ALL_DAYS = [
  ...Array.from({ length: 365 }, (_, i) => new Date(2026, 0, 1 + i)),
  new Date(2028, 1, 29),
]

function makeMutations(dateFormat: string): EntityMutations {
  const store = createMockStore({ dateFormat })
  return new EntityMutations(store, createMockTodoSync({}, store))
}

describe('isDayFirstDateFormat', () => {
  it.each([
    'dd-MM-yyyy',
    'dd/MM/yyyy',
    'dd.MM.yyyy',
    'd.M.yy',
    'do MMM yyyy',
    'EEEE, dd.MM.yyyy',
  ])('is true for %s', (format) => {
    expect(isDayFirstDateFormat(format)).toBe(true)
  })

  it.each([
    'MM-dd-yyyy',
    'MM_dd_yyyy',
    'MMM do, yyyy',
    'yyyy-MM-dd',
    'yyyy_MM_dd',
    'EEEE, MM/dd/yyyy',
    "'day' MM-dd-yyyy",
    '',
  ])('is false for %s', (format) => {
    expect(isDayFirstDateFormat(format)).toBe(false)
  })

  it('is false when no format is given', () => {
    expect(isDayFirstDateFormat(undefined)).toBe(false)
  })
})

describe('parsePlaintextDate with preferredDateFormat', () => {
  it.each(FORMATS)('reads %s dates, bare or as a journal link', (format, written) => {
    expect(formatJournalDateLink(march5, format)).toBe(`[[${written}]]`)
    expect(ymd(parsePlaintextDate(written, ref, format))).toEqual([2026, 3, 5])
    expect(ymd(parsePlaintextDate(`[[${written}]]`, ref, format))).toEqual([2026, 3, 5])
  })

  it.each(FORMATS)('round-trips every day of the year in %s', (format) => {
    for (const day of ALL_DAYS) {
      const link = formatJournalDateLink(day, format)
      expect(ymd(parsePlaintextDate(link, ref, format)), link).toEqual(ymd(day))
    }
  })

  it('orders ambiguous numeric dates by the graph format', () => {
    for (const raw of ['05-03-2026', '05/03/2026', '05.03.2026', '05_03_2026']) {
      expect(ymd(parsePlaintextDate(raw, ref, 'dd-MM-yyyy')), raw).toEqual([2026, 3, 5])
      expect(ymd(parsePlaintextDate(raw, ref, 'MM-dd-yyyy')), raw).toEqual([2026, 5, 3])
    }
  })

  it('stays month-first when no format is given', () => {
    expect(ymd(parsePlaintextDate('05-03-2026', ref))).toEqual([2026, 5, 3])
    expect(ymd(parsePlaintextDate('05.03.2026', ref))).toEqual([2026, 5, 3])
    expect(ymd(parsePlaintextDate('2026_03_05', ref))).toEqual([2026, 3, 5])
  })

  it('treats a part greater than 12 as the day regardless of the format', () => {
    expect(ymd(parsePlaintextDate('25.03.2026', ref, 'MM-dd-yyyy'))).toEqual([2026, 3, 25])
    expect(ymd(parsePlaintextDate('03.25.2026', ref, 'dd-MM-yyyy'))).toEqual([2026, 3, 25])
  })

  it('applies the format order to dates typed without a year or with a short year', () => {
    expect(ymd(parsePlaintextDate('5.3', ref, 'dd.MM.yyyy'))).toEqual([2026, 3, 5])
    expect(ymd(parsePlaintextDate('5/3/27', ref, 'dd/MM/yyyy'))).toEqual([2027, 3, 5])
    expect(ymd(parsePlaintextDate('5/3', ref, 'MM/dd/yyyy'))).toEqual([2026, 5, 3])
  })

  it('reads year-first and month-name input under any graph format', () => {
    for (const [format] of FORMATS) {
      expect(ymd(parsePlaintextDate('2026-03-05', ref, format)), format).toEqual([2026, 3, 5])
      expect(ymd(parsePlaintextDate('Mar 5, 2026', ref, format)), format).toEqual([2026, 3, 5])
      expect(ymd(parsePlaintextDate('5 March 2026', ref, format)), format).toEqual([2026, 3, 5])
    }
  })

  it('rejects impossible dates', () => {
    expect(parsePlaintextDate('31.02.2026', ref, 'dd.MM.yyyy')).toBeNull()
    expect(parsePlaintextDate('13/13/2026', ref, 'dd/MM/yyyy')).toBeNull()
    expect(parsePlaintextDate('2026_13_01', ref, 'yyyy_MM_dd')).toBeNull()
  })
})

describe('date helpers with preferredDateFormat', () => {
  it.each(FORMATS)('round-trips %s timestamps', (format) => {
    const stamp = new Date(2026, 2, 5, 14, 7)
    const raw = formatTimestamp(stamp, format)
    expect(parseTimestamp(raw, ref, format)?.getTime()).toBe(stamp.getTime())
  })

  it('classifies, compares, and displays day-first dates correctly', () => {
    const today = new Date(2026, 2, 5)
    const format = 'dd-MM-yyyy'
    expect(isDateToday('[[05-03-2026]]', today, format)).toBe(true)
    expect(isDateOverdue('[[04-03-2026]]', false, today, format)).toBe(true)
    expect(isDateUpcoming('[[06-03-2026]]', today, format)).toBe(true)
    expect(compareDatesAsc('[[02-04-2026]]', '[[03-02-2026]]', today, format)).toBeGreaterThan(0)
    expect(formatShortDateDisplay('[[07-04-2026]]', today, format)).toBe('Apr 7')
    expect(formatShortTimestampDisplay('07-04-2026 09:30', today, format)).toBe('Apr 7, 09:30')
  })

  it('shows tooltip due and target dates in the graph order', () => {
    const task = createTaskRecord({ numericId: 1, title: 'T', due: '[[05.03.2099]]' })
    const project = createProjectRecord({ numericId: 1, title: 'P', targetDate: '[[05.03.2099]]' })
    for (const entity of [task, project]) {
      const rows = buildEntityTooltipRows(entity, () => null, DEFAULT_SETTINGS, 'dd.MM.yyyy')
      expect(rows.at(-1)?.[1]).toBe('Mar 5, 2099')
    }
  })
})

describe('query engine with a day-first format', () => {
  const dateFormat = 'dd.MM.yyyy'
  const today = new Date(2026, 2, 5)
  // Chronological order is T-2 (3 Feb), T-3 (5 Mar), T-1 (2 Apr); month-first reading differs.
  const dates = ['[[02.04.2026]]', '[[03.02.2026]]', '[[05.03.2026]]']
  const stamps = dates.map((d) => `${d.slice(2, -2)} 10:00`)
  const tasks = dates.map((date, i) =>
    createTaskRecord({
      numericId: i + 1,
      title: `Task ${i + 1}`,
      status: 'TODO',
      due: date,
      scheduled: date,
      createdAt: stamps[i],
      editedAt: stamps[i],
      statusChangedAt: stamps[i],
    })
  )
  const projects = dates.map((date, i) =>
    createProjectRecord({
      numericId: i + 1,
      title: `Project ${i + 1}`,
      status: 'Active',
      startDate: date,
      targetDate: date,
      createdAt: stamps[i],
      editedAt: stamps[i],
      statusChangedAt: stamps[i],
    })
  )
  const ids = (list: ReadonlyArray<{ numericId: number }>) => list.map((x) => x.numericId)

  it.each(['due', 'scheduled', 'created', 'edited', 'statusChanged'] as const)(
    'sorts tasks by %s chronologically',
    (sortBy) => {
      expect(ids(sortTasks(tasks, DEFAULT_SETTINGS, { sortBy, today, dateFormat }))).toEqual([
        2, 3, 1,
      ])
    }
  )

  it.each(['targetDate', 'startDate', 'created', 'edited', 'statusChanged'] as const)(
    'sorts projects by %s chronologically',
    (sortBy) => {
      expect(ids(sortProjects(projects, DEFAULT_SETTINGS, { sortBy, today, dateFormat }))).toEqual(
        [2, 3, 1]
      )
    }
  )

  it('filters tasks and projects by due state', () => {
    const filters = { ...createDefaultFilterState(DEFAULT_SETTINGS), dueStates: ['overdue' as const] }
    expect(
      ids(
        filterTasksByStatusGroupTab(
          tasks,
          'all',
          filters,
          DEFAULT_SETTINGS,
          undefined,
          today,
          dateFormat
        )
      )
    ).toEqual([2])
    expect(
      ids(
        filterTasksForHierarchicalTab(tasks, 'all', filters, DEFAULT_SETTINGS, {
          today,
          dateFormat,
          showSubtasks: true,
          showClosedSubtasks: false,
        }).tasks
      )
    ).toEqual([2])
    expect(
      ids(
        filterAndSortProjectsByStatusGroupTab(
          projects,
          'all',
          { ...createDefaultProjectFilterState(), targetDueStates: ['upcoming'] },
          DEFAULT_SETTINGS,
          today,
          dateFormat
        )
      )
    ).toEqual([1])
  })
})

describe('write paths keep the picked day', () => {
  let restore: (() => void) | null = null

  afterEach(() => {
    closeActiveDatePicker()
    closeActiveModal()
    restore?.()
    restore = null
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it.each(FORMATS)('normalizeDateInput is idempotent for every day in %s', (format) => {
    const mutations = makeMutations(format)
    for (const day of ALL_DAYS) {
      const link = formatJournalDateLink(day, format)
      const once = mutations.normalizeDateInput(link)
      expect(once).toBe(link)
      expect(mutations.normalizeDateInput(once)).toBe(link)
    }
  })

  it.each(FORMATS)('keeps a calendar click and a typed date intact in %s', (format, written) => {
    const mutations = makeMutations(format)
    const onSelect = vi.fn<(value: string) => void>()
    const open = () =>
      openDatePicker(
        document,
        { top: 0, left: 0, right: 0, bottom: 0 },
        {
          currentRaw: `[[${written}]]`,
          dateFormat: format,
          startOfWeek: 0,
          onSelect,
          onClear: vi.fn(),
        }
      )

    // The picker opens on the stored month with the stored day selected.
    open()
    expect(document.querySelector('.latm-dp-month-title')?.textContent).toBe('March 2026')
    const selected = document.querySelector<HTMLButtonElement>('.latm-dp-selected')
    expect(selected?.textContent).toBe('5')
    selected?.click()

    open()
    document
      .querySelector<HTMLInputElement>('.latm-dp-input')
      ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    expect(onSelect.mock.calls).toEqual([[`[[${written}]]`], [`[[${written}]]`]])
    expect(mutations.normalizeDateInput(onSelect.mock.calls[0][0])).toBe(`[[${written}]]`)
  })

  it('writes the picked day to task and project Markdown', async () => {
    const task = createTaskRecord({ numericId: 1, title: 'Alpha', status: 'TODO' })
    const project = createProjectRecord({ numericId: 1, title: 'Beta', status: 'Active' })
    const fake = createFakeLogseq({
      pages: [
        { name: task.originalName, blocks: [{ content: 'status:: TODO' }] },
        { name: project.originalName, blocks: [{ content: 'status:: Active' }] },
      ],
    })
    restore = installFakeLogseq(fake)
    const store = createMockStore({ tasks: [task], projects: [project], dateFormat: 'dd-MM-yyyy' })
    const mutations = new EntityMutations(store, createMockTodoSync({}, store))

    await mutations.updateTaskFields(task.originalName, {
      scheduled: '[[05-03-2026]]',
      due: '06-03-2026',
    })
    await mutations.updateProjectFields(project.originalName, {
      startDate: '[[05-03-2026]]',
      targetDate: '2026-03-06',
    })

    const [taskBlock] = fake.inspect.contents(task.originalName)
    expect(taskBlock).toContain('scheduled:: [[05-03-2026]]')
    expect(taskBlock).toContain('due:: [[06-03-2026]]')
    const [projectBlock] = fake.inspect.contents(project.originalName)
    expect(projectBlock).toContain('start-date:: [[05-03-2026]]')
    expect(projectBlock).toContain('target-date:: [[06-03-2026]]')
    expect(store.getTask(task.originalName)?.due).toBe('[[06-03-2026]]')
  })

  it('submits typed day-first dates from the Promote to Task modal unswapped', async () => {
    const fake = createFakeLogseq({
      pages: [{ name: 'Notes', blocks: [{ uuid: 'source', content: 'TODO Ship it' }] }],
    })
    restore = installFakeLogseq(fake)
    const store = createMockStore({ dateFormat: 'dd/MM/yyyy' })
    const ctx = createMockUiContext({ store })
    const createTask = vi.spyOn(ctx.mutations, 'createTask')

    openPromoteTaskModal(ctx, {
      blockUuid: 'source',
      rawContent: 'TODO Ship it\nSCHEDULED: <2026-03-05 Thu>',
    })
    const [scheduled, due] = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[placeholder="Optional date..."]')
    )
    expect(scheduled.value).toBe('05/03/2026')
    due.value = '06/03/2026'
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === 'Promote to Task')
      ?.click()

    await vi.waitFor(() => expect(createTask).toHaveBeenCalled())
    expect(createTask.mock.calls[0][0]).toMatchObject({
      scheduled: '[[05/03/2026]]',
      due: '[[06/03/2026]]',
    })
  })

  it('shows the picked day in the Create Task dialog', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 2, 5))
    const ctx = createMockUiContext({ store: createMockStore({ dateFormat: 'dd.MM.yyyy' }) })

    openCreateTaskModal(ctx)
    const dates = () => document.querySelector<HTMLButtonElement>('.latm-modal [data-latm-prop-row="dates"] .latm-props-value')!
    dates().click()
    const input = document.querySelector<HTMLInputElement>('.latm-dp-input')!
    input.value = '07.04.2026'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    expect(dates().textContent).toContain('Apr 7')
  })
})
