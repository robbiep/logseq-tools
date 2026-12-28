// @vitest-environment jsdom
/** T-21309: the time field of the dual-date picker, and the edits it saves. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { dateRangePatch, type DateRangeEdit, type DateRangePatch, type DateSide } from '../model/dateRangeEdit'
import { closeActiveDatePicker, openDatePicker, openDateRangePicker } from '../ui/datePicker'
import { openEntityDatesDialog } from '../ui/entityPropertyDialogs'
import { openCreateProjectModal } from '../ui/modals'
import { closeAllPopovers } from '../ui/popoverManager'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'
import { createMockStore, createMockUiContext } from './helpers/factories'

const FMT = 'MMM do, yyyy'
const DEC_28 = '[[Dec 28th, 2026]]'

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)
const picker = () => $('.latm-date-popover')
const dateInput = () => $<HTMLInputElement>('.latm-dp-input:not(.latm-dp-time-input)')!
const timeInput = () => $<HTMLInputElement>('.latm-dp-time-input')!
const listOpen = () => $('.latm-dp-time-list')?.hidden === false
const slots = () => [...document.querySelectorAll<HTMLElement>('.latm-dp-time-list [role="option"]')]
const slot = (time: string) => slots().find((s) => s.textContent!.startsWith(time))!
const highlighted = () => $('.latm-dp-time-list .latm-popover-item-active')?.textContent ?? null
const timeClear = () => $('[data-latm-time-clear]')!
const day = (n: string) =>
  [...document.querySelectorAll<HTMLElement>('.latm-dp-day:not(.latm-dp-outside)')].find((b) => b.textContent === n)!
const press = (el: HTMLElement, key: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
const type = (el: HTMLInputElement, value: string) => {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

function open(first: string | null, second: string | null, initialSide: DateSide = 'second') {
  const onChange = vi.fn<(patch: DateRangePatch, edits: readonly DateRangeEdit[]) => void>()
  openDateRangePicker(document, { top: 0, left: 0 }, {
    first: { label: 'Scheduled', currentRaw: first },
    second: { label: 'Due', currentRaw: second },
    initialSide,
    dateFormat: FMT,
    startOfWeek: 0,
    onChange,
  })
  return { patches: () => onChange.mock.calls.map(([patch]) => patch), edits: () => onChange.mock.lastCall![1] }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 28, 12, 0))
  document.body.innerHTML = ''
})
afterEach(() => {
  closeActiveDatePicker()
  closeAllPopovers()
  vi.useRealTimers()
})

describe('time list', () => {
  it('opens on focus with every slot, marks the current time, and saves a clicked slot', () => {
    const { patches } = open(null, `${DEC_28} 14:00`)
    expect(timeInput().value).toBe('14:00')
    expect(listOpen()).toBe(false)
    timeInput().focus()
    expect(listOpen()).toBe(true)
    expect(slots()).toHaveLength(96)
    expect(slots().filter((s) => s.getAttribute('aria-selected') === 'true').map((s) => s.textContent)).toEqual(['14:00'])
    slot('16:15').click()
    expect(patches()).toEqual([{ second: `${DEC_28} 16:15` }])
    expect(picker()).toBeNull()
  })

  it('is driven by the arrow keys from the current time, and Enter saves', () => {
    const { patches } = open(null, `${DEC_28} 14:00`)
    timeInput().focus()
    expect(highlighted()).toBeNull()
    press(timeInput(), 'ArrowDown')
    expect(highlighted()).toBe('14:00')
    press(timeInput(), 'ArrowDown')
    expect(highlighted()).toBe('14:15')
    expect(timeInput().getAttribute('aria-activedescendant')).toBe($('.latm-popover-item-active')!.id)
    press(timeInput(), 'ArrowUp')
    press(timeInput(), 'ArrowUp')
    expect(highlighted()).toBe('13:45')
    press(timeInput(), 'Enter')
    expect(patches()).toEqual([{ second: `${DEC_28} 13:45` }])
  })

  it('starts at the next slot today, and at 09:00 on another day', () => {
    open(null, DEC_28)
    press(timeInput(), 'ArrowDown')
    expect(highlighted()).toBe('12:15')
    open(null, '[[Dec 30th, 2026]]')
    press(timeInput(), 'ArrowDown')
    expect(highlighted()).toBe('09:00')
  })

  it('Escape closes the list first, then the picker', async () => {
    open(null, DEC_28)
    // The picker's own document listeners are added on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 0))
    timeInput().focus()
    press(timeInput(), 'Escape')
    expect(listOpen()).toBe(false)
    expect(picker()).not.toBeNull()
    timeInput().click()
    expect(listOpen()).toBe(true)
    press(timeInput(), 'Escape')
    press(timeInput(), 'Escape')
    expect(picker()).toBeNull()
  })

  it('closes when focus leaves the field, and with every other popover', () => {
    open(null, DEC_28)
    timeInput().focus()
    dateInput().focus()
    expect(listOpen()).toBe(false)
    expect(picker()).not.toBeNull()
    timeInput().focus()
    closeAllPopovers()
    expect(picker()).toBeNull()
  })

  it('shows durations on the end side only, after a start on the same day', () => {
    open(`${DEC_28} 14:00`, DEC_28)
    press(timeInput(), 'ArrowDown')
    expect(highlighted()).toBe('15:00 (1h)')
    expect(slot('14:00').textContent).toBe('14:00')
    expect(slot('15:30').textContent).toBe('15:30 (1.5h)')
    $('[data-latm-date-side="first"]')!.click()
    timeInput().focus()
    expect(slot('15:30').textContent).toBe('15:30')

    open(`${DEC_28} 14:00`, '[[Dec 29th, 2026]]')
    timeInput().focus()
    expect(slot('15:30').textContent).toBe('15:30')
  })
})

describe('list highlight', () => {
  const hover = (el: HTMLElement, clientX: number) => el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX }))

  it('Alt+ArrowDown opens the list without highlighting a slot', () => {
    const { patches } = open(null, `${DEC_28} 14:00`)
    timeInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }))
    expect(listOpen()).toBe(true)
    expect(highlighted()).toBeNull()
    press(timeInput(), 'Enter')
    expect(patches()).toEqual([{ second: `${DEC_28} 14:00` }])
  })

  it('the mouse passing over a slot does not replace a typed time, but the arrow keys do', () => {
    const typed = open(null, DEC_28)
    type(timeInput(), '14:17')
    hover(slot('16:30'), 5)
    expect(timeInput().getAttribute('aria-activedescendant')).toBe(slot('16:30').id)
    press(timeInput(), 'Enter')
    expect(typed.patches()).toEqual([{ second: `${DEC_28} 14:17` }])

    const keyed = open(null, DEC_28)
    type(timeInput(), '14:17')
    press(timeInput(), 'ArrowDown')
    press(timeInput(), 'Enter')
    expect(keyed.patches()).toEqual([{ second: `${DEC_28} 14:15` }])
  })
})

describe('typed times', () => {
  it.each([
    ['2pm', '14:00'],
    ['14:17', '14:17'],
  ])('%s saves %s', (typed, time) => {
    const { patches } = open(null, DEC_28)
    type(timeInput(), typed)
    press(timeInput(), 'Enter')
    expect(patches()).toEqual([{ second: `${DEC_28} ${time}` }])
  })

  it('an unreadable time is flagged and not saved', () => {
    const { patches } = open(null, DEC_28)
    type(timeInput(), '25:00')
    press(timeInput(), 'Enter')
    expect(patches()).toEqual([])
    expect(timeInput().getAttribute('aria-invalid')).toBe('true')
    type(timeInput(), '15:00')
    expect(timeInput().hasAttribute('aria-invalid')).toBe(false)
  })

  it('go with a date typed or picked before saving', () => {
    const typedDate = open(null, DEC_28)
    type(dateInput(), 'Dec 31')
    type(timeInput(), '2pm')
    press(timeInput(), 'Enter')
    expect(typedDate.patches()).toEqual([{ second: '[[Dec 31st, 2026]] 14:00' }])

    const pickedDate = open(null, DEC_28)
    type(timeInput(), '2pm')
    day('31').click()
    expect(pickedDate.patches()).toEqual([{ second: '[[Dec 31st, 2026]] 14:00' }])
  })

  it('survive a date typed afterwards', () => {
    const { patches } = open(null, null)
    type(timeInput(), '2pm')
    type(dateInput(), 'Dec 31')
    press(dateInput(), 'Enter')
    expect(patches()).toEqual([{ second: '[[Dec 31st, 2026]] 14:00' }])
  })

  it('stay with a day picked after emptying the date input', () => {
    const { patches } = open(null, `${DEC_28} 14:00`)
    type(dateInput(), '')
    expect(timeInput().value).toBe('14:00')
    day('31').click()
    expect(patches()).toEqual([{ second: '[[Dec 31st, 2026]] 14:00' }])
  })

  it.each([
    ['a picked day', () => day('31').click()],
    ['a typed date', () => (type(dateInput(), 'Dec 31'), press(dateInput(), 'Enter'))],
  ])('unreadable, hold back %s', (_name, save) => {
    const { patches } = open(null, DEC_28)
    type(timeInput(), '14')
    save()
    expect(patches()).toEqual([])
    expect(picker()).not.toBeNull()
    expect(timeInput().getAttribute('aria-invalid')).toBe('true')
  })

  it('alone in the date input use the other side, and in bulk each item its own day', () => {
    const { patches, edits } = open('[[Dec 30th, 2026]]', null)
    type(dateInput(), '2pm')
    press(dateInput(), 'Enter')
    expect(patches()).toEqual([{ second: '[[Dec 30th, 2026]] 14:00' }])
    expect(dateRangePatch({ first: null, second: '[[Jan 5th, 2027]]' }, edits(), FMT)).toEqual({
      second: '[[Jan 5th, 2027]] 14:00',
    })
  })

  it('follow a date and time typed in the date input', () => {
    open(null, DEC_28)
    type(dateInput(), 'tomorrow 2pm')
    expect(timeInput().value).toBe('14:00')
  })

  it('without a date use the other side, else today', () => {
    const other = open('[[Dec 30th, 2026]] 09:00', null)
    type(timeInput(), '10:00')
    press(timeInput(), 'Enter')
    expect(other.patches()).toEqual([{ second: '[[Dec 30th, 2026]] 10:00' }])
    const neither = open(null, null)
    type(timeInput(), '10:00')
    press(timeInput(), 'Enter')
    expect(neither.patches()).toEqual([{ second: `${DEC_28} 10:00` }])
  })
})

describe('all-day', () => {
  it('× removes the time, keeps the date and leaves the picker open', () => {
    const { patches } = open(null, `${DEC_28} 14:00`)
    timeClear().click()
    expect(patches()).toEqual([{ second: DEC_28 }])
    expect(picker()).not.toBeNull()
    expect(dateInput().value).toBe('Dec 28th, 2026')
    expect(timeInput().value).toBe('')
    expect(timeClear().hidden).toBe(true)
    day('31').click()
    expect(patches()[1]).toEqual({ second: '[[Dec 31st, 2026]]' })
  })

  it('× only drops the time of a date that is not saved yet', () => {
    const { patches } = open(null, null)
    type(dateInput(), 'tomorrow 2pm')
    timeClear().click()
    expect(patches()).toEqual([])
    press(dateInput(), 'Enter')
    expect(patches()).toEqual([{ second: '[[Dec 29th, 2026]]' }])
  })

  it('emptying the field and pressing Enter does the same', () => {
    const { patches } = open(null, `${DEC_28} 14:00`)
    type(timeInput(), '')
    press(timeInput(), 'Enter')
    expect(patches()).toEqual([{ second: DEC_28 }])
  })
})

it('custom date properties have no time field', () => {
  openDatePicker(document, { top: 0, left: 0 }, { currentRaw: null, dateFormat: FMT, startOfWeek: 0, onSelect: vi.fn(), onClear: vi.fn() })
  expect(picker()).not.toBeNull()
  expect(timeInput()).toBeNull()
})

describe('a task', () => {
  const TASK = 'Tasks/(T-1) Alpha'
  const block1 = (due: string) => `status:: TODO\nscheduled:: ${DEC_28} 09:00\ndue:: ${due}`
  let fake: ReturnType<typeof createFakeLogseq>
  let restore: () => void
  let store: TaskManagerStore

  beforeEach(async () => {
    fake = createFakeLogseq({
      pages: [
        { name: 'Tasks', blocks: [''] },
        { name: TASK, blocks: [block1(`${DEC_28} 10:30`)] },
      ],
    })
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.refreshPages([TASK])
    store.hasHydratedGraph = true
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const ctx = { ...createMockUiContext({ store: store as never }), store, mutations } as never
    const anchor = document.body.appendChild(document.createElement('button'))
    openEntityDatesDialog(ctx, store.getTask(TASK)!, anchor, 'first')
  })
  afterEach(() => restore())

  it('an edit that moves both dates is one Block 1 write', async () => {
    type(timeInput(), '1pm')
    press(timeInput(), 'Enter')
    await vi.waitFor(() => expect(fake.inspect.contents(TASK)[0]).toContain(`scheduled:: ${DEC_28} 13:00`))
    expect(fake.inspect.contents(TASK)[0]).toContain(`due:: ${DEC_28} 14:30`)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
  })

  it('an edit starts from the other date as stored now, not as shown', async () => {
    const page = (await fake.Editor.getPageBlocksTree(TASK))![0]
    await fake.Editor.updateBlock(page.uuid, block1('[[Dec 30th, 2026]] 10:30'))
    await store.refreshPages([TASK])
    type(timeInput(), '1pm')
    press(timeInput(), 'Enter')
    await vi.waitFor(() => expect(fake.inspect.contents(TASK)[0]).toContain(`scheduled:: ${DEC_28} 13:00`))
    expect(fake.inspect.contents(TASK)[0]).toContain('due:: [[Dec 30th, 2026]] 14:30')
  })
})

it('New Project: Start and Target keep each other in order, and Escape closes only the list', () => {
  const ctx = createMockUiContext({ store: createMockStore({ dateFormat: FMT }) })
  openCreateProjectModal(ctx)
  const field = (name: string) => $(`[data-latm-field="${name}"]`)!
  field('target-date').click()
  type(dateInput(), 'Dec 28 2pm')
  press(dateInput(), 'Enter')
  expect(field('target-date').textContent).toContain('Today 14:00')
  field('start-date').click()
  timeInput().focus()
  press(timeInput(), 'Escape')
  expect(listOpen()).toBe(false)
  expect(picker()).not.toBeNull()
  type(timeInput(), '15:00')
  press(timeInput(), 'Enter')
  expect(field('start-date').textContent).toContain('Today 15:00')
  expect(field('target-date').textContent).toContain('Today 16:00')
})
