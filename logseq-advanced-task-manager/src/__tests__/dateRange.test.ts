import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeActiveDatePicker, openDateRangePicker } from '../ui/datePicker'
import {
  applyDateRangeTitle,
  bindDateRangeHalves,
  createDateRangeContent,
  dateRangeFieldsFor,
  dateSideFromEvent,
  dateSideFromTarget,
} from '../ui/dateRange'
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
const clearBtn = () => document.querySelector<HTMLElement>('.latm-dp-input-wrap [data-latm-date-clear]')!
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

  it('shortens Tomorrow to Tom only next to a full date with its year', () => {
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    const raw = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`
    const fmt = 'yyyy-MM-dd'
    const range = (first: string | null, second: string | null) => {
      const el = document.createElement('span')
      el.append(...createDateRangeContent(document, { first, second, dateFormat: fmt, emptyMarker: true }))
      return el.textContent
    }
    expect(range(raw, '2099-12-31')).toBe('Tom…→Dec 31, 2099')
    expect(range('1999-12-31', raw)).toBe('Dec 31, 1999→Tom…')
    expect(range(raw, null)).toBe('Tomorrow→—')
  })

  it('a control with a date: each half hovers, titles and opens its own side', () => {
    const fields = dateRangeFieldsFor('project')
    const values = { first: '[[Dec 15th, 2025]]', second: null }
    const btn = document.createElement('button')
    btn.className = 'latm-date-range'
    btn.append(...createDateRangeContent(document, { ...values, dateFormat: FMT, fields }))
    applyDateRangeTitle(btn, fields, values, FMT)
    bindDateRangeHalves(btn)
    document.body.appendChild(btn)
    btn.getBoundingClientRect = () => ({ left: 100, width: 200, top: 0, height: 20 }) as DOMRect
    expect(btn.hasAttribute('title')).toBe(false)
    expect(btn.getAttribute('aria-label')).toBe('Start: Dec 15, 2025 → Target: —')

    const move = (clientX: number) => btn.dispatchEvent(new MouseEvent('mousemove', { clientX, bubbles: true }))
    move(150)
    expect(btn.getAttribute('data-latm-hover-side')).toBe('first')
    expect(btn.title).toBe('Start Date')
    move(250)
    expect(btn.getAttribute('data-latm-hover-side')).toBe('second')
    expect(btn.title).toBe('Target Date')
    // Compact with the unset second side hidden (header row fit): all of it is the first date.
    const second = btn.querySelector('[data-latm-date-side="second"]')!
    btn.setAttribute('data-latm-fit-compact', '')
    second.setAttribute('data-latm-fit-drop', '')
    move(251)
    expect(btn.getAttribute('data-latm-hover-side')).toBe('first')
    btn.removeAttribute('data-latm-fit-compact')
    second.removeAttribute('data-latm-fit-drop')
    btn.dispatchEvent(new MouseEvent('mouseleave'))
    expect(btn.hasAttribute('data-latm-hover-side')).toBe(false)
    expect(btn.hasAttribute('title')).toBe(false)

    // A click anywhere in a half opens that half's date, even on the other side's span.
    const firstSpan = btn.querySelector('[data-latm-date-side="first"]')!
    const at = (clientX: number, target: Element = btn, detail = 1) => {
      const e = new MouseEvent('click', { clientX, detail, bubbles: true })
      Object.defineProperty(e, 'target', { value: target })
      return dateSideFromEvent(e)
    }
    expect(at(120)).toBe('first')
    expect(at(280, firstSpan)).toBe('second')
    // Keyboard clicks (detail 0) fall back to the target.
    expect(at(0, firstSpan, 0)).toBe('first')
  })

  it('an empty control keeps its Set dates tooltip and opens the delivery side', () => {
    const fields = dateRangeFieldsFor('task')
    const btn = document.createElement('button')
    btn.className = 'latm-date-range'
    btn.append(...createDateRangeContent(document, { first: null, second: null, dateFormat: FMT, emptyMarker: true, fields }))
    applyDateRangeTitle(btn, fields, { first: null, second: null }, FMT)
    btn.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 20 }) as DOMRect
    expect(btn.title).toBe('Set dates')
    const e = new MouseEvent('click', { clientX: 10, detail: 1 })
    Object.defineProperty(e, 'target', { value: btn })
    expect(dateSideFromEvent(e)).toBe('second')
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

  it('heads the picker with both selectors bridged by →, always showing their fixed labels', () => {
    open(null, '[[Dec 31st, 2025]]')
    const sides = document.querySelector('.latm-dp-sides')!
    // U-85: set or unset, each selector shows icon + label; the date lives in the input only.
    expect(sides.textContent).toBe('Scheduled→Due')
    expect(sideBtn('first').querySelector('svg')).not.toBeNull()
    expect(sideBtn('second').querySelector('svg')).not.toBeNull()
    expect(sideBtn('first').classList.contains('latm-dp-side-empty')).toBe(true)
    expect(sideBtn('second').classList.contains('latm-dp-side-empty')).toBe(false)
    expect(input().value).toBe('Dec 31st, 2025')
    expect(activeSide()).toBe('second')
    expect(sideBtn('second').getAttribute('aria-pressed')).toBe('true')
    // The rest of the picker is unchanged.
    expect(document.querySelector('.latm-dp-grid')).not.toBeNull()
    expect(document.querySelector('.latm-dp-footer')!.textContent).toBe('TodayTomorrow+1w')
  })

  it('switching sides retargets the input, grid, quick actions and ×, and × keeps the picker open', () => {
    const { onSelect, onClear } = open('[[Dec 15th, 2025]]', '[[Dec 31st, 2025]]')
    expect(document.querySelector('.latm-dp-sides')!.textContent).toBe('Scheduled→Due')
    expect(input().value).toBe('Dec 31st, 2025')
    expect(document.querySelector('.latm-dp-selected')!.textContent).toBe('31')

    // U-78: `[input] [→] [×]`, the same order on either side.
    const rowOrder = () => [...document.querySelector('.latm-dp-input-wrap')!.children]
    const arrowGroup = () => document.querySelector<HTMLElement>('.latm-dp-input-wrap .latm-prop-actions')!
    expect(rowOrder()).toEqual([input(), arrowGroup(), clearBtn()])
    expect(clearBtn().querySelector('svg')).not.toBeNull()

    sideBtn('first').click()
    expect(activeSide()).toBe('first')
    expect(rowOrder()).toEqual([input(), arrowGroup(), clearBtn()])
    expect(input().value).toBe('Dec 15th, 2025')
    expect(document.querySelector('.latm-dp-selected')!.textContent).toBe('15')
    clearBtn().click()
    expect(onClear).toHaveBeenCalledWith('first')
    expect(onSelect).not.toHaveBeenCalled()
    // U-52: the picker stays open, the input/grid/selector show the side as unset.
    expect(document.querySelector('.latm-date-popover')).not.toBeNull()
    expect(input().value).toBe('')
    expect(document.querySelector('.latm-dp-selected')).toBeNull()
    expect(sideBtn('first').textContent).toBe('Scheduled')
    expect(sideBtn('first').classList.contains('latm-dp-side-empty')).toBe(true)
    expect(clearBtn().hidden).toBe(true)
    // Typing a date doesn't bring × back: nothing is stored yet.
    input().value = 'Jan 2, 2026'
    input().dispatchEvent(new Event('input'))
    expect(clearBtn().hidden).toBe(true)
    expect(document.querySelector<HTMLElement>('.latm-dp-input-wrap .latm-prop-actions')!.hidden).toBe(true)
    // Switching away and back keeps the cleared side empty.
    sideBtn('second').click()
    expect(input().value).toBe('Dec 31st, 2025')
    expect(clearBtn().hidden).toBe(false)
    sideBtn('first').click()
    expect(input().value).toBe('')
    expect(clearBtn().hidden).toBe(true)
    expect(document.querySelector('.latm-dp-sides')!.textContent).toBe('Scheduled→Due')
    closeActiveDatePicker()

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
    expect(clearBtn().hidden).toBe(true)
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
    renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set() })

    const pills = container.querySelectorAll<HTMLElement>('.latm-meta-pill.latm-date-range')
    expect(pills).toHaveLength(1)
    const pill = pills[0]
    expect(pill.textContent).toBe('Dec 15, 2025→—')

    pill.querySelector<HTMLElement>('[data-latm-date-side="first"]')!.click()
    expect(activeSide()).toBe('first')
    expect(document.querySelector('.latm-dp-sides')!.textContent).toBe('Scheduled→Due')
    expect(input().value).toBe('Dec 15th, 2025')
    closeActiveDatePicker()

    pill.querySelector<HTMLElement>('[data-latm-date-side="second"]')!.click()
    expect(activeSide()).toBe('second')
    quick('Today').click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(task.originalName, {
      due: expect.stringMatching(/^\[\[.+\]\]$/),
    })
  })

  it('Project header: selectors keep Start/Target labels when both dates are set (U-85)', () => {
    const project = createProjectRecord({
      numericId: 4,
      startDate: '[[Dec 15th, 2025]]',
      targetDate: '[[Dec 31st, 2025]]',
    })
    const store = createMockStore({ projects: [project], dateFormat: FMT })
    const ctx = createMockUiContext({ store })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, project, {} as never)

    container.querySelector<HTMLElement>('.latm-meta-pill.latm-date-range [data-latm-date-side="first"]')!.click()
    expect(document.querySelector('.latm-dp-sides')!.textContent).toBe('Start→Target')
    expect(input().value).toBe('Dec 15th, 2025')
    sideBtn('second').click()
    expect(document.querySelector('.latm-dp-sides')!.textContent).toBe('Start→Target')
    expect(input().value).toBe('Dec 31st, 2025')
    clearBtn().click()
    expect(ctx.mutations.updateProjectFields).toHaveBeenCalledWith(project.originalName, { targetDate: null })
    expect(document.querySelector('.latm-dp-sides')!.textContent).toBe('Start→Target')
    expect(input().value).toBe('')
    closeActiveDatePicker()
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
    clearBtn().click()
    expect(ctx.mutations.updateProjectFields).toHaveBeenCalledWith(project.originalName, { startDate: null })
  })
})
