import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeActiveDatePicker, openDateRangePicker } from '../ui/datePicker'
import { createDateRangeContent, dateSideFromTarget } from '../ui/dateRange'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const FMT = 'MMM do, yyyy'
const sideBtn = (side: 'first' | 'second') =>
  document.querySelector<HTMLButtonElement>(`.latm-dp-side-btn[data-latm-date-side="${side}"]`)!
const activeSide = () => document.querySelector('.latm-dp-side-active')?.getAttribute('data-latm-date-side')
const input = () => document.querySelector<HTMLInputElement>('.latm-dp-input')!
const quick = (label: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-dp-quick-btn')).find((b) => b.textContent === label)!

beforeEach(() => {
  document.body.innerHTML = ''
})
afterEach(() => {
  closeActiveDatePicker()
})

describe('date range display (U-67)', () => {
  const text = (first: string | null, second: string | null) => {
    const el = document.createElement('span')
    el.append(...createDateRangeContent(document, { first, second, dateFormat: FMT }))
    return el
  }

  it('shows `Dates` when both are unset, else `<first> → <second>` with `—` for an unset side', () => {
    const empty = text(null, null)
    expect(empty.textContent).toBe('Dates')
    expect(empty.querySelector('svg')).not.toBeNull()
    expect(empty.querySelector('[data-latm-date-side]')).toBeNull()

    // Same non-current year: only the second side names it; across years both do.
    expect(text('[[Dec 15th, 2025]]', '[[Dec 31st, 2025]]').textContent).toBe('Dec 15→Dec 31, 2025')
    expect(text('[[Dec 15th, 2024]]', '[[Jan 3rd, 2025]]').textContent).toBe('Dec 15, 2024→Jan 3, 2025')
    expect(text('[[Dec 15th, 2025]]', null).textContent).toBe('Dec 15, 2025→—')
    const onlySecond = text(null, '[[Dec 31st, 2025]]')
    expect(onlySecond.textContent).toBe('—→Dec 31, 2025')
    // The unset side carries no icon or label, just the dash.
    expect(onlySecond.querySelector('[data-latm-date-side="first"]')!.childElementCount).toBe(0)
    expect(onlySecond.querySelectorAll('svg')).toHaveLength(1)
  })

  it('Tasks Hub style puts the calendar icon on the empty value, not the control', () => {
    const hub = (first: string | null, second: string | null) => {
      const el = document.createElement('span')
      el.append(...createDateRangeContent(document, { first, second, dateFormat: FMT, emptyMarker: true }))
      return el
    }
    const empty = hub(null, null)
    expect(empty.textContent).toBe('—')
    expect(empty.querySelectorAll('svg')).toHaveLength(1)

    const onlyFirst = hub('[[Dec 15th, 2025]]', null)
    expect(onlyFirst.textContent).toBe('Dec 15, 2025→—')
    expect(onlyFirst.querySelectorAll('svg')).toHaveLength(1)
    expect(onlyFirst.querySelector('[data-latm-date-side="second"] svg')).not.toBeNull()

    const onlySecond = hub(null, '[[Dec 31st, 2025]]')
    expect(onlySecond.querySelector('[data-latm-date-side="first"] svg')).not.toBeNull()
    expect(onlySecond.querySelector('[data-latm-date-side="second"] svg')).toBeNull()

    const both = hub('[[Dec 15th, 2025]]', '[[Dec 31st, 2025]]')
    expect(both.textContent).toBe('Dec 15→Dec 31, 2025')
    expect(both.querySelector('svg')).toBeNull()
  })

  it('maps a click to the side it lands on, defaulting to the delivery side', () => {
    const el = text('[[Dec 15th, 2025]]', null)
    expect(dateSideFromTarget(el.querySelector('[data-latm-date-side="first"]'))).toBe('first')
    expect(dateSideFromTarget(el.querySelector('[data-latm-date-side="second"]'))).toBe('second')
    expect(dateSideFromTarget(el.querySelector('svg'))).toBe('second')
    expect(dateSideFromTarget(null)).toBe('second')
  })
})

describe('dual-date picker (U-67)', () => {
  function open(first: string | null, second: string | null, initialSide: 'first' | 'second' = 'second') {
    const onSelect = vi.fn()
    const onClear = vi.fn()
    const onOpenDatePage = vi.fn()
    openDateRangePicker(document, { top: 0, left: 0 }, {
      first: { label: 'Scheduled', currentRaw: first },
      second: { label: 'Due', currentRaw: second },
      initialSide,
      dateFormat: FMT,
      startOfWeek: 0,
      onSelect,
      onClear,
      onOpenDatePage,
    })
    return { onSelect, onClear, onOpenDatePage }
  }

  it('heads the picker with both selectors bridged by →, showing labels or shorthands', () => {
    open(null, '[[Dec 31st, 2025]]')
    const sides = document.querySelector('.latm-dp-sides')!
    // An unset side shows icon + label; a set side shows only its date (no icon).
    expect(sides.textContent).toBe('Scheduled→Dec 31, 2025')
    expect(sideBtn('first').querySelector('svg')).not.toBeNull()
    expect(sideBtn('second').querySelector('svg')).toBeNull()
    expect(sideBtn('first').classList.contains('latm-dp-side-empty')).toBe(true)
    expect(activeSide()).toBe('second')
    expect(sideBtn('second').getAttribute('aria-pressed')).toBe('true')
    // The rest of the picker is unchanged.
    expect(document.querySelector('.latm-dp-grid')).not.toBeNull()
    expect(document.querySelector('.latm-dp-footer')!.textContent).toBe('TodayTomorrow+1wClear')
  })

  it('switching sides retargets the input, preview, grid, quick actions and Clear', () => {
    const { onSelect, onClear } = open('[[Dec 15th, 2025]]', '[[Dec 31st, 2025]]')
    expect(input().value).toBe('Dec 31st, 2025')
    expect(document.querySelector('.latm-dp-selected')!.textContent).toBe('31')

    sideBtn('first').click()
    expect(activeSide()).toBe('first')
    expect(input().value).toBe('Dec 15th, 2025')
    expect(document.querySelector('.latm-dp-preview')!.textContent).toBe('[[Dec 15th, 2025]]')
    expect(document.querySelector('.latm-dp-selected')!.textContent).toBe('15')
    quick('Clear').click()
    expect(onClear).toHaveBeenCalledWith('first')
    expect(onSelect).not.toHaveBeenCalled()

    // The journal arrow follows the active side too (it closes the picker).
    const { onOpenDatePage } = open('[[Dec 15th, 2025]]', '[[Dec 31st, 2025]]')
    sideBtn('first').click()
    document.querySelector<HTMLElement>('[data-latm-prop-action="open"]')!.click()
    expect(onOpenDatePage).toHaveBeenLastCalledWith('Dec 15th, 2025', false)
  })

  it('reports picks for the active side and closes', () => {
    const { onSelect } = open(null, null)
    expect(activeSide()).toBe('second')
    sideBtn('first').click()
    expect(input().value).toBe('')
    input().value = 'Jan 2, 2026'
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(onSelect).toHaveBeenCalledWith('first', '[[Jan 2nd, 2026]]')
    expect(document.querySelector('.latm-date-popover')).toBeNull()
  })
})

describe('header dates pill (U-67)', () => {
  it('Task header: one pill; empty opens on Due, a clicked side opens on that side, and writes go to that field', () => {
    const task = createTaskRecord({ numericId: 1, title: 'Ship', scheduled: '[[Dec 15th, 2025]]', due: null })
    const store = createMockStore({ tasks: [task], dateFormat: FMT })
    const ctx = createMockUiContext({ store })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, task, { subtasksCollapsed: true, expandedSubtasks: new Set() })

    const pills = container.querySelectorAll<HTMLElement>('.latm-meta-pill.latm-date-range')
    expect(pills).toHaveLength(1)
    const pill = pills[0]
    expect(pill.textContent).toBe('Dec 15, 2025→—')

    pill.querySelector<HTMLElement>('[data-latm-date-side="first"]')!.click()
    expect(activeSide()).toBe('first')
    closeActiveDatePicker()

    pill.querySelector<HTMLElement>('[data-latm-date-side="second"]')!.click()
    expect(activeSide()).toBe('second')
    quick('Today').click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(task.originalName, {
      due: expect.stringMatching(/^\[\[.+\]\]$/),
    })
  })

  it('Project header: muted `Dates` pill opens on Target with Start/Target selectors', () => {
    const project = createProjectRecord({ numericId: 3, startDate: null, targetDate: null })
    const store = createMockStore({ projects: [project], dateFormat: FMT })
    const ctx = createMockUiContext({ store })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, project, {} as never)

    const pill = container.querySelector<HTMLElement>('.latm-meta-pill.latm-date-range')!
    expect(pill.textContent).toBe('Dates')
    expect(pill.classList.contains('latm-meta-pill-muted')).toBe(true)
    pill.click()
    expect(activeSide()).toBe('second')
    expect(document.querySelector('.latm-dp-sides')!.textContent).toBe('Start→Target')
    sideBtn('first').click()
    quick('Clear').click()
    expect(ctx.mutations.updateProjectFields).toHaveBeenCalledWith(project.originalName, { startDate: null })
  })
})
