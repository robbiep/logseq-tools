// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createHeaderLabelsPill,
  HEADER_BADGE_CHROME,
  HEADER_CHIP_CHROME,
  HEADER_CHIP_GAP,
  headerLabelsMinWidth,
  planHeaderLabels,
  planHeaderRow,
} from '../ui/headerLabelsFit'
import { clearTaskHeaderControllers, renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

/** 6px per character. */
const measure = (text: string) => Array.from(text).length * 6
const chip = (label: string) => measure(label) + HEADER_CHIP_CHROME
const badge = (n: number) => HEADER_CHIP_GAP + measure(`+${n}`) + HEADER_BADGE_CHROME

describe('planHeaderLabels (U-69, RED-3 single line)', () => {
  const pillChrome = 30
  const chrome = { pillChrome, gap: HEADER_CHIP_GAP, chipChrome: HEADER_CHIP_CHROME, badgeChrome: HEADER_BADGE_CHROME }

  it('shows every label on the row when they fit, with no 3-label cap', () => {
    const labels = ['a', 'b', 'c', 'd', 'e', 'f']
    expect(planHeaderLabels(labels, measure, { rowRoom: 400, ...chrome })).toEqual({
      shown: 6,
      maxWidth: 399,
    })
  })

  it('shows fewer labels when the row is short, keeping room for +N', () => {
    const labels = ['alpha', 'beta', 'gamma', 'delta']
    // Room for `alpha` and `+3`, not for `beta` (nor `bet…`) as well.
    const rowRoom = 1 + pillChrome + chip('alpha') + badge(3) + 10
    const plan = planHeaderLabels(labels, measure, { rowRoom, ...chrome })
    expect(plan).toEqual({ shown: 1, maxWidth: rowRoom - 1 })
  })

  it('grows with the row: more room shows more labels', () => {
    const labels = ['alpha', 'beta', 'gamma', 'delta']
    const shown = [120, 200, 260, 400].map(
      (rowRoom) => planHeaderLabels(labels, measure, { rowRoom, ...chrome }).shown
    )
    expect(shown).toEqual([...shown].sort((a, b) => a - b))
    expect(shown[0]).toBeGreaterThanOrEqual(1)
    expect(shown[3]).toBe(4)
  })

  it('cuts a long first label short instead of wrapping', () => {
    const labels = ['an-extremely-long-label-name', 'QA']
    const plan = planHeaderLabels(labels, measure, { rowRoom: 120, ...chrome })
    expect(plan).toEqual({ shown: 1, maxWidth: 119 })
  })

  it('never wraps: below the smallest pill every label goes into +N, capped to the room left', () => {
    const labels = ['alpha', 'beta']
    const smallest = pillChrome + measure('alp…') + HEADER_CHIP_CHROME + badge(1)
    const onRow = planHeaderLabels(labels, measure, { rowRoom: smallest, ...chrome })
    expect(onRow).toEqual({ shown: 1, maxWidth: smallest - 1 })
    const elided = planHeaderLabels(labels, measure, { rowRoom: smallest - 1, ...chrome })
    expect(elided).toEqual({ shown: 0, maxWidth: smallest - 2 })
  })

  it('with no room left beside the other pills, shows only +N and never cuts `<tag> +N` itself', () => {
    const minForm = pillChrome + measure('+2') + HEADER_BADGE_CHROME
    expect(headerLabelsMinWidth(['alpha', 'beta'], measure, chrome)).toBe(minForm)
    expect(planHeaderLabels(['alpha', 'beta'], measure, { rowRoom: -40, ...chrome })).toEqual({ shown: 0, maxWidth: minForm })
    expect(planHeaderLabels(['alpha'], measure, { rowRoom: 10, ...chrome })).toEqual({
      shown: 0,
      maxWidth: pillChrome + measure('+1') + HEADER_BADGE_CHROME,
    })
  })
})

describe('planHeaderRow (RED-3 shrink order)', () => {
  // Status, Priority (never shrink), Project (145 → 72), Dates (200 → 112); gap 8.
  const pills = [
    { natural: 100, min: 100 },
    { natural: 80, min: 80 },
    { natural: 145, min: 72 },
    { natural: 200, min: 112 },
  ]
  const fixed = 100 + 80 + 145 + 200 + 4 * 8

  it('gives the labels pill all the room left when everything fits', () => {
    expect(planHeaderRow(fixed + 300, 8, pills, 60)).toEqual({ widths: [100, 80, 145, 200], labelsRoom: 300 })
  })

  it('takes room from the labels first, down to `<tag> +N`, before any other pill', () => {
    expect(planHeaderRow(fixed + 60, 8, pills, 60)).toEqual({ widths: [100, 80, 145, 200], labelsRoom: 60 })
  })

  it('then shrinks Project down to its minimum, then Dates; Status and Priority never', () => {
    expect(planHeaderRow(fixed + 20, 8, pills, 60)).toEqual({ widths: [100, 80, 105, 200], labelsRoom: 60 })
    expect(planHeaderRow(fixed - 50, 8, pills, 60)).toEqual({ widths: [100, 80, 72, 163], labelsRoom: 60 })
  })

  it('past every minimum, leaves the shortfall to the row clip instead of crushing a pill', () => {
    const plan = planHeaderRow(fixed - 300, 8, pills, 60)
    expect(plan.widths).toEqual([100, 80, 72, 112])
    expect(plan.labelsRoom).toBeLessThan(60)
  })

  it('depends only on the row width: narrowing and widening again gives the same plan', () => {
    const widths = [fixed + 300, fixed - 50, fixed + 20, fixed - 50, fixed + 300]
    const plans = widths.map((w) => planHeaderRow(w, 8, pills, 60))
    expect(plans[1]).toEqual(plans[3])
    expect(plans[0]).toEqual(plans[4])
  })
})

/** A stand-in `ResizeObserver` whose callbacks the test fires by hand. */
class FakeResizeObserver {
  static instances: FakeResizeObserver[] = []
  targets = new Set<Element>()
  disconnected = false
  constructor(private readonly cb: () => void) {
    FakeResizeObserver.instances.push(this)
  }
  observe(el: Element) {
    this.targets.add(el)
  }
  unobserve(el: Element) {
    this.targets.delete(el)
  }
  disconnect() {
    this.disconnected = true
    this.targets.clear()
  }
  fire() {
    this.cb()
  }
}

const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 20, height: 20 })

describe('header labels pill fit (U-69)', () => {
  let rects: Map<Element, ReturnType<typeof rect>>
  beforeEach(() => {
    document.body.innerHTML = ''
    FakeResizeObserver.instances = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver
    rects = new Map()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return (rects.get(this) ?? rect(0, 0)) as DOMRect
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    delete (window as unknown as { ResizeObserver?: unknown }).ResizeObserver
  })

  /** A meta bar `barWidth` wide whose previous pill ends at `prevRight`, holding a labels pill. */
  function mount(labels: string[], onEdit = vi.fn()) {
    const bar = document.createElement('div')
    bar.style.columnGap = '8px'
    const prev = document.createElement('button')
    const { pill, destroy } = createHeaderLabelsPill(document, { labels, colorOf: () => '#3b82f6', onEdit })
    bar.append(prev, pill)
    document.body.appendChild(bar)
    const layout = (barWidth: number, prevRight: number) => {
      rects.set(bar, rect(0, barWidth))
      rects.set(prev, rect(0, prevRight))
      rects.set(pill.firstElementChild!, rect(0, 12))
      for (const ro of FakeResizeObserver.instances) ro.fire()
    }
    return { bar, prev, pill, layout, onEdit, destroy }
  }
  const texts = (pill: HTMLElement) =>
    Array.from(pill.querySelectorAll<HTMLElement>('.latm-label-chip, [data-latm-labels-more]')).map((el) => el.textContent)

  it('fits the labels into the room left on the row and counts the rest as +N', () => {
    const labels = ['Backend', 'Security', 'Performance', 'QA', 'Docs']
    const { pill, layout } = mount(labels)
    layout(2000, 100)
    expect(texts(pill)).toEqual(labels)
    expect(pill.style.maxWidth).toBe(`${2000 - 100 - 8 - 1}px`)

    // The window narrows: fewer chips, the rest in the shared +N badge.
    layout(320, 100)
    const shown = texts(pill)
    const more = pill.querySelector<HTMLElement>('[data-latm-labels-more]')!
    expect(more.tagName).toBe('SPAN')
    expect(more.className).toBe('latm-progress-pill latm-labels-more-btn forbid-edit')
    const hidden = labels.slice(shown.length - 1)
    expect(shown.length - 1).toBeGreaterThanOrEqual(1)
    expect(more.textContent).toBe(`+${hidden.length}`)
    expect(more.title).toBe(hidden.join(', '))
    expect(more.getAttribute('aria-label')).toBe(`${hidden.length} more labels: ${hidden.join(', ')}`)
    expect(pill.style.maxWidth).toBe(`${320 - 100 - 8 - 1}px`)
    // Every chip keeps its full name as tooltip; the pill still names every label.
    const chips = Array.from(pill.querySelectorAll<HTMLElement>('.latm-label-chip'))
    expect(chips.map((c) => c.title)).toEqual(labels.slice(0, chips.length))
    expect(pill.getAttribute('aria-label')).toBe(`Labels: ${labels.join(', ')}`)
    // No button nested in the pill button.
    expect(pill.querySelector('button')).toBeNull()
  })

  it('re-fits when the previous pill grows', () => {
    const labels = ['Backend', 'Security', 'Performance', 'QA']
    const { pill, layout } = mount(labels)
    layout(600, 100)
    const wide = texts(pill).length
    layout(600, 380)
    expect(texts(pill).length).toBeLessThan(wide)
    expect(pill.style.maxWidth).toBe(`${600 - 380 - 8 - 1}px`)
  })

  it('stays on the row when it has no room: every label elided into +N, never a second line (RED-3)', () => {
    const { pill, layout } = mount(['Backend', 'Security'])
    layout(300, 290)
    // `<tag> +2` keeps its own width (the row clips past it), never crushed to the 1px left.
    expect(parseFloat(pill.style.maxWidth)).toBeGreaterThan(12 + 5)
    expect(texts(pill)).toEqual(['+2'])
    expect(pill.querySelector<HTMLElement>('[data-latm-labels-more]')!.title).toBe('Backend, Security')
    // Room comes back: the chips return.
    layout(800, 100)
    expect(texts(pill)).toEqual(['Backend', 'Security'])
  })

  it('any click on the pill, chips and +N included, opens the Labels dialog', () => {
    const { pill, layout, onEdit } = mount(['Backend', 'Security', 'Performance', 'QA', 'Docs'])
    layout(260, 100)
    pill.querySelector<HTMLElement>('.latm-label-chip')!.click()
    pill.querySelector<HTMLElement>('[data-latm-labels-more]')!.click()
    expect(onEdit).toHaveBeenCalledTimes(2)
    expect(onEdit).toHaveBeenCalledWith(pill, expect.anything())
  })

  it('keeps `<tag> +` when there are no labels, and still makes the row room for it', () => {
    const { pill, prev, layout } = mount([])
    prev.style.minWidth = '72px'
    rects.set(pill, rect(0, 40))
    expect(pill.textContent).toBe('+')
    expect(pill.classList.contains('latm-meta-pill-muted')).toBe(true)
    expect(pill.getAttribute('aria-label')).toBe('Add labels')
    layout(160, 145)
    // 160 − 8 gap − 40 for `<tag> +` leaves the shrinkable pill 112.
    expect(prev.style.width).toBe('112px')
    expect(pill.textContent).toBe('+')
    expect(pill.style.maxWidth).toBe('')
  })

  it('shrinks Project then Dates (CSS min-width) only once the labels are down to +N (RED-3)', () => {
    const labels = ['Backend', 'Security', 'Performance']
    const bar = document.createElement('div')
    bar.style.columnGap = '8px'
    const mk = (minWidth?: string) => {
      const el = document.createElement('button')
      if (minWidth) el.style.minWidth = minWidth
      return el
    }
    const status = mk()
    const project = mk('72px')
    const dates = mk('112px')
    const { pill } = createHeaderLabelsPill(document, { labels, colorOf: () => '#3b82f6', onEdit: vi.fn() })
    bar.append(status, project, dates, pill)
    document.body.appendChild(bar)
    rects.set(status, rect(0, 100))
    rects.set(project, rect(0, 145))
    rects.set(dates, rect(0, 200))
    rects.set(pill.firstElementChild!, rect(0, 12))
    const fit = (barWidth: number) => {
      rects.set(bar, rect(0, barWidth))
      for (const ro of FakeResizeObserver.instances) ro.fire()
    }
    const before = 100 + 145 + 200 + 3 * 8
    fit(before + 1000)
    expect(texts(pill)).toEqual(labels)
    expect([project.style.width, dates.style.width]).toEqual(['', ''])

    // Labels give way first: down to `<tag> +3`, Project and Dates untouched.
    const minForm = parseFloat((fit(before + 60), pill.style.maxWidth))
    expect(texts(pill)).toEqual(['+3'])
    fit(before + minForm)
    expect([project.style.width, dates.style.width]).toEqual(['', ''])

    // Then Project, to its 72px minimum; then Dates.
    fit(before + minForm - 40)
    expect([project.style.width, dates.style.width]).toEqual(['105px', ''])
    fit(before + minForm - 100)
    expect([project.style.width, dates.style.width]).toEqual(['72px', '173px'])
    expect(status.style.width).toBe('')

    // Widening gives the room back in reverse.
    fit(before + 1000)
    expect([project.style.width, dates.style.width]).toEqual(['', ''])
    expect(texts(pill)).toEqual(labels)
  })

  it('header chips are the shared label pill at header size', () => {
    const { pill } = mount(['Backend'])
    const chip = pill.querySelector<HTMLElement>('.latm-label-chip')!
    expect(chip.className).toBe('latm-label-chip forbid-edit latm-label-pill-shrink')
    expect(chip.getAttribute('data-latm-label-pill')).toBe('Backend')
    expect(chip.querySelector('.latm-truncate')?.textContent).toBe('Backend')
  })

  it('reads chip padding from the rendered chip, so wider CSS chrome fits fewer labels', () => {
    const labels = ['Backend', 'Security', 'Performance', 'QA']
    const narrow = mount(labels)
    narrow.layout(420, 100)
    const shownNarrow = narrow.pill.querySelectorAll('.latm-label-chip').length
    document.body.innerHTML = ''
    FakeResizeObserver.instances = []
    const wide = mount(labels)
    wide.pill.querySelectorAll<HTMLElement>('.latm-label-chip').forEach((c) => (c.style.padding = '0 40px'))
    wide.layout(420, 100)
    expect(wide.pill.querySelectorAll('.latm-label-chip').length).toBeLessThan(shownNarrow)
  })

  it('destroy disconnects the observer', () => {
    const { layout, destroy } = mount(['Backend'])
    layout(600, 100)
    destroy()
    expect(FakeResizeObserver.instances[0]!.disconnected).toBe(true)
  })

  it('the Task header teardown disconnects the Labels pill observer', () => {
    const task = createTaskRecord({ numericId: 1, title: 'Ship', labels: ['Backend'] })
    const store = createMockStore({ tasks: [task], dateFormat: 'MMM do, yyyy' })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, createMockUiContext({ store }), task, {
      subtasksCollapsed: true,
      expandedSubtasks: new Set(),
    })
    const ro = FakeResizeObserver.instances.at(-1)!
    expect(ro.disconnected).toBe(false)
    clearTaskHeaderControllers(container)
    expect(ro.disconnected).toBe(true)
  })

  it('stops observing once a re-render removes the pill', () => {
    const { bar, layout } = mount(['Backend'])
    layout(600, 100)
    const [ro] = FakeResizeObserver.instances
    // The pill, its row and the pill before it.
    expect(ro!.targets.size).toBe(3)
    bar.remove()
    ro!.fire()
    expect(ro!.disconnected).toBe(true)
  })

  it('the Task header Labels pill uses the fitted chips and +N badge', () => {
    const task = createTaskRecord({ numericId: 1, title: 'Ship', labels: ['Backend', 'Security', 'Performance', 'QA'] })
    const store = createMockStore({ tasks: [task], dateFormat: 'MMM do, yyyy' })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, createMockUiContext({ store }), task, {
      subtasksCollapsed: true,
      expandedSubtasks: new Set(),
    })
    const pill = container.querySelector<HTMLElement>('.latm-meta-pill-labels')!
    const bar = pill.parentElement!
    rects.set(bar, rect(0, 300))
    rects.set(pill.previousElementSibling!, rect(0, 120))
    for (const ro of FakeResizeObserver.instances) ro.fire()
    const more = pill.querySelector<HTMLElement>('[data-latm-labels-more]')!
    expect(more).not.toBeNull()
    expect(pill.textContent).not.toContain('more')
    expect(pill.style.maxWidth).toBe(`${300 - 120 - 1}px`)
  })
})
