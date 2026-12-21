// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import {
  bindHeaderLabelsFit,
  createHeaderLabelsPill,
  HEADER_BADGE_CHROME,
  HEADER_CHIP_CHROME,
  HEADER_CHIP_GAP,
  FIT_COMPACT_ATTR,
  FIT_HIDDEN_ATTR,
  FIT_VANISHING_ATTR,
  HEADER_FIT_RANK,
  headerLabelsMinWidth,
  headerLabelsOneChipWidth,
  markHeaderDatesFit,
  markHeaderNoProjectFit,
  markHeaderProjectFit,
  markHeaderTextFit,
  planHeaderLabels,
  planHeaderRow,
  readHeaderLabelsLayout,
} from '../ui/headerLabelsFit'
import { getLabelTextMeasurer } from '../ui/labelFit'
import { renderTaskHeader } from '../ui/taskHeader'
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

describe('planHeaderRow (RED-9 shrink order)', () => {
  // Status, Priority (never shrink), Project (145, cut to 110, compact 60, rank project), Dates (200,
  // cut to 170, compact 110, rank dates); gap 8. Labels: one chip + `+N` 90, `<tag> +N` 60.
  const status = { natural: 100, min: 100, compact: 100 }
  const priority = { natural: 80, min: 80, compact: 80 }
  const project = { natural: 145, min: 110, compact: 60, rank: HEADER_FIT_RANK.project }
  const dates = { natural: 200, min: 170, compact: 110, rank: HEADER_FIT_RANK.dates }
  const pills = [status, priority, project, dates]
  const labels = { oneChip: 90, min: 60 }
  const fixed = 100 + 80 + 145 + 200 + 4 * 8
  const none = [false, false, false, false]

  it('gives the labels pill all the room left when everything fits', () => {
    expect(planHeaderRow(fixed + 300, 8, pills, labels)).toEqual({ widths: [100, 80, 145, 200], compact: none, labelsRoom: 300 })
  })

  it('1. takes room from the labels first, down to one label, before any other pill', () => {
    expect(planHeaderRow(fixed + 90, 8, pills, labels)).toEqual({ widths: [100, 80, 145, 200], compact: none, labelsRoom: 90 })
  })

  it('2. then cuts the first date, then switches Dates to its compact form (Project untouched)', () => {
    expect(planHeaderRow(fixed + 70, 8, pills, labels)).toEqual({ widths: [100, 80, 145, 180], compact: none, labelsRoom: 90 })
    // 40 short: past the 30 the cut gives, so the first date goes; the 90 freed goes to the labels.
    expect(planHeaderRow(fixed + 50, 8, pills, labels)).toEqual({
      widths: [100, 80, 145, 110],
      compact: [false, false, false, true],
      labelsRoom: 140,
    })
  })

  it('3. then lets the labels go down to `<tag> +N` before Project gives way', () => {
    // Dates compact frees 90: 70 left, under one chip (90) but above `<tag> +N` (60).
    expect(planHeaderRow(fixed - 20, 8, pills, labels)).toEqual({
      widths: [100, 80, 145, 110],
      compact: [false, false, false, true],
      labelsRoom: 70,
    })
  })

  it('4. then cuts the Project title, then switches Project to its compact form', () => {
    expect(planHeaderRow(fixed - 40, 8, pills, labels)).toEqual({
      widths: [100, 80, 135, 110],
      compact: [false, false, false, true],
      labelsRoom: 60,
    })
    // 50 short after Dates: past the 35 the title cut gives, so the title goes (frees 85). The
    // 35 it frees beyond the shortfall is not handed back: the labels stay `<tag> +N`.
    expect(planHeaderRow(fixed - 80, 8, pills, labels)).toEqual({
      widths: [100, 80, 60, 110],
      compact: [false, false, true, true],
      labelsRoom: 60,
    })
  })

  it('Status and Priority never shrink; past every form the row clips instead of crushing a pill', () => {
    const plan = planHeaderRow(fixed - 300, 8, pills, labels)
    expect(plan.widths).toEqual([100, 80, 60, 110])
    expect(plan.compact).toEqual([false, false, true, true])
    expect(plan.labelsRoom).toBeLessThan(60)
  })

  it('a Project header (no Project pill) runs steps 1 → 2 → 3 only', () => {
    const row = [status, priority, dates]
    const base = 100 + 80 + 200 + 3 * 8
    expect(planHeaderRow(base + 70, 8, row, labels).widths).toEqual([100, 80, 180])
    expect(planHeaderRow(base - 20, 8, row, labels)).toEqual({ widths: [100, 80, 110], compact: [false, false, true], labelsRoom: 70 })
    expect(planHeaderRow(base - 60, 8, row, labels).labelsRoom).toBe(30)
  })

  it('skips steps that do not apply: unset/first-only dates, no project, no or one label', () => {
    // Dates with no second date (never marked): fixed width, so Project is next once labels are at `<tag> +N`.
    const fixedDates = { natural: 120, min: 120, compact: 120 }
    const noProject = { natural: 90, min: 90, compact: 90 }
    const row = [status, priority, project, fixedDates]
    const base = 100 + 80 + 145 + 120 + 4 * 8
    expect(planHeaderRow(base + 70, 8, row, labels)).toEqual({ widths: [100, 80, 145, 120], compact: none, labelsRoom: 70 })
    expect(planHeaderRow(base + 50, 8, row, labels).widths).toEqual([100, 80, 135, 120])
    // No project (`No Project`, never marked) and no labels (`<tag> +`, 40 wide either way): Dates
    // shrinks, nothing else does.
    const empty = { oneChip: 40, min: 40 }
    const row2 = [status, priority, noProject, dates]
    const base2 = 100 + 80 + 90 + 200 + 4 * 8
    expect(planHeaderRow(base2 + 20, 8, row2, empty)).toEqual({ widths: [100, 80, 90, 180], compact: none, labelsRoom: 40 })
    expect(planHeaderRow(base2 - 100, 8, row2, empty).widths).toEqual([100, 80, 90, 110])
  })

  it('with one short label (one chip narrower than `<tag> +1`), Dates shrinks only down to `<tag> +1`', () => {
    const short = { oneChip: 50, min: 60 }
    // 50 short of `<tag> +1` (not of the one chip): Dates is cut by exactly 10, Project untouched.
    expect(planHeaderRow(fixed + 50, 8, pills, short)).toEqual({ widths: [100, 80, 145, 190], compact: none, labelsRoom: 60 })
  })

  // Status (100, icon only 30) and Priority (80, icon only 25) go after the rest; Dates (compact 110)
  // may be cut down to 30 before it vanishes. Project and Dates compact cover `fixed - 115`.
  const status2 = { natural: 100, min: 100, compact: 30, rank: HEADER_FIT_RANK.status }
  const priority2 = { natural: 80, min: 80, compact: 25, rank: HEADER_FIT_RANK.priority }

  it('5. then Priority goes icon only, the labels staying `<tag> +N`', () => {
    const row = [status2, priority2, pills[2]!, pills[3]!]
    expect(planHeaderRow(fixed - 115, 8, row, labels).compact).toEqual([false, false, true, true])
    // 30 more: Priority frees 55, the extra 25 is not handed back to the labels.
    expect(planHeaderRow(fixed - 145, 8, row, labels)).toEqual({
      widths: [100, 25, 60, 110],
      compact: [false, true, true, true],
      labelsRoom: 60,
    })
  })

  it('6. then Dates is cut below its smallest form and vanishes; 7. Status goes icon only last', () => {
    const row = [status2, priority2, pills[2]!, { ...pills[3]!, vanish: 30 }]
    // 125 short past Project: Priority frees 55, Dates is cut by the other 70.
    expect(planHeaderRow(fixed - 240, 8, row, labels)).toEqual({
      widths: [100, 25, 60, 40],
      compact: [false, true, true, true],
      labelsRoom: 60,
    })
    // Past its 30px floor Dates vanishes (frees 110 and its gap); Status still shows its text.
    expect(planHeaderRow(fixed - 280, 8, row, labels)).toEqual({
      widths: [100, 25, 60, 0],
      compact: [false, true, true, true],
      labelsRoom: 60,
      hidden: [false, false, false, true],
    })
    // Only then Status goes icon only.
    expect(planHeaderRow(fixed - 330, 8, row, labels)).toEqual({
      widths: [30, 25, 60, 0],
      compact: [true, true, true, true],
      labelsRoom: 60,
      hidden: [false, false, false, true],
    })
    // Below every smallest form the row clips.
    expect(planHeaderRow(fixed - 400, 8, row, labels).labelsRoom).toBeLessThan(60)
  })

  it('goes by rank, not by position: Priority still gives way before Status when it comes first', () => {
    const row = [priority2, status2, pills[2]!, pills[3]!]
    expect(planHeaderRow(fixed - 145, 8, row, labels).compact).toEqual([true, false, true, true])
    // Priority alone (no Status pill) is not mistaken for the last-resort pill: it goes before
    // Dates vanishes.
    const base = 80 + 200 + 2 * 8
    const plan = planHeaderRow(base - 60, 8, [priority2, { ...pills[3]!, vanish: 30 }], labels)
    expect(plan).toEqual({ widths: [25, 110], compact: [true, true], labelsRoom: 60 })
  })

  it('depends only on the row width: narrowing and widening again gives the same plan', () => {
    const widths = [fixed + 300, fixed - 50, fixed + 20, fixed - 120, fixed - 50, fixed + 300]
    const plans = widths.map((w) => planHeaderRow(w, 8, pills, labels))
    expect(plans[1]).toEqual(plans[4])
    expect(plans[0]).toEqual(plans[5])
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

  it('re-fits when fonts finish loading and the previous pill grew', () => {
    const fonts = new EventTarget()
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
    try {
      const labels = ['Backend', 'Security', 'Performance', 'QA']
      const { pill, layout, destroy } = mount(labels)
      layout(600, 100)
      const wide = texts(pill).length
      // Same row width: a resize notification alone changes nothing.
      layout(600, 380)
      expect(texts(pill).length).toBe(wide)
      fonts.dispatchEvent(new Event('loadingdone'))
      expect(texts(pill).length).toBeLessThan(wide)
      expect(pill.style.maxWidth).toBe(`${600 - 380 - 8 - 1}px`)
      const fitted = pill.style.maxWidth
      destroy()
      layout(600, 100)
      fonts.dispatchEvent(new Event('loadingdone'))
      expect(pill.style.maxWidth).toBe(fitted)
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts
    }
  })

  it('with custom chip chrome, successive fits agree when every label is in +N', () => {
    const labels = ['Backend', 'Security']
    const bar = document.createElement('div')
    const pill = document.createElement('button')
    const { pill: built, destroy } = createHeaderLabelsPill(document, { labels, colorOf: () => '#3b82f6', onEdit: vi.fn() })
    destroy()
    built.querySelectorAll<HTMLElement>('.latm-label-chip').forEach((c) => {
      c.style.padding = '0 40px'
      c.style.fontSize = '20px'
    })
    pill.append(...Array.from(built.childNodes))
    bar.append(pill)
    document.body.appendChild(bar)
    rects.set(pill.firstElementChild!, rect(0, 12))
    // Room for one chip at the fallback chrome and font, not at the real ones.
    rects.set(bar, rect(0, 150))
    const { refit } = bindHeaderLabelsFit(pill, labels, () => '#3b82f6')
    const seen: string[] = []
    for (let i = 0; i < 4; i++) {
      refit()
      seen.push(`${texts(pill).join()}|${pill.style.maxWidth}`)
    }
    expect(texts(pill)).toEqual(['+2'])
    expect(new Set(seen).size).toBe(1)
  })

  it('touches no DOM while the row has no width', async () => {
    const { bar, prev, layout } = mount(['Backend', 'Security'])
    layout(300, 290)
    prev.style.width = '50px'
    prev.setAttribute(FIT_COMPACT_ATTR, '')
    const mutations: MutationRecord[] = []
    const mo = new MutationObserver((records) => mutations.push(...records))
    mo.observe(bar, { attributes: true, childList: true, subtree: true })
    layout(0, 0)
    await Promise.resolve()
    mo.disconnect()
    expect(mutations).toEqual([])
  })

  it('an unset Project pill goes to its icon at the Project step, before Dates vanishes', () => {
    const bar = document.createElement('div')
    bar.style.columnGap = '8px'
    const project = document.createElement('button')
    project.style.columnGap = '6px'
    const none = document.createElement('span')
    none.textContent = 'No Project'
    project.append(document.createElement('i'), none)
    markHeaderNoProjectFit(project, none)
    expect(project.getAttribute('aria-label')).toBe('Project: None')
    const dates = document.createElement('button')
    dates.style.columnGap = '6px'
    dates.innerHTML =
      '<i></i><span class="latm-date-range-side" data-latm-date-side="first" style="padding: 0 4px">Dec 1</span><span class="latm-date-range-arrow">→</span><span class="latm-date-range-side latm-date-range-unset" data-latm-date-side="second">—</span>'
    markHeaderDatesFit(dates)
    dates.setAttribute('data-latm-hover-side', 'second')
    dates.title = 'Due Date'
    const [, , arrow, second] = Array.from(dates.children) as HTMLElement[]
    const { pill } = createHeaderLabelsPill(document, { labels: ['Backend'], colorOf: () => '#3b82f6', onEdit: vi.fn() })
    bar.append(project, dates, pill)
    document.body.appendChild(bar)
    rects.set(project, rect(0, 100))
    rects.set(none, rect(0, 62))
    rects.set(dates, rect(0, 120))
    rects.set(arrow!, rect(0, 12))
    rects.set(second!, rect(0, 20))
    rects.set(pill.firstElementChild!, rect(0, 12))
    const seen: string[] = []
    const mark = (el: HTMLElement) =>
      el.hasAttribute(FIT_HIDDEN_ATTR) ? 'h' : el.hasAttribute(FIT_VANISHING_ATTR) ? 'v' : el.hasAttribute(FIT_COMPACT_ATTR) ? '1' : '0'
    for (let w = 500; w >= 1; w--) {
      rects.set(bar, rect(0, w))
      for (const ro of FakeResizeObserver.instances) ro.fire()
      const state = mark(project) + mark(dates)
      if (seen.at(-1) !== state) seen.push(state)
      // The arrow is hidden with the compact form before the pill is ever narrowed.
      if (dates.style.width) expect(dates.hasAttribute(FIT_COMPACT_ATTR)).toBe(true)
      if (state === '1v') {
        // Never below its chrome, one gap, the side's 8px padding and a character.
        const m = getLabelTextMeasurer(document, 12.5, 400)
        expect(parseFloat(dates.style.width)).toBeGreaterThanOrEqual(6 + 8 + m('0…'))
      }
    }
    expect(seen).toEqual(['00', '01', '11', '1v', '1h'])
    expect(project.title).toBe('Project: None')
    // The hidden side's hover state went with it.
    expect(dates.hasAttribute('data-latm-hover-side')).toBe(false)
    expect(dates.title).toBe('')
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
    const title = document.createElement('span')
    title.textContent = 'A long project title'
    markHeaderProjectFit(title)
    prev.append(title)
    rects.set(title, rect(0, 100))
    rects.set(pill, rect(0, 40))
    expect(pill.textContent).toBe('+')
    expect(pill.classList.contains('latm-meta-pill-muted')).toBe(true)
    expect(pill.getAttribute('aria-label')).toBe('Add labels')
    layout(1000, 145)
    expect(prev.style.width).toBe('')
    layout(160, 145)
    // 160 − 8 gap − 40 for `<tag> +` leaves the pill 112: its title is cut, not dropped.
    expect(prev.style.width).toBe('112px')
    expect(prev.hasAttribute(FIT_COMPACT_ATTR)).toBe(false)
    expect(pill.textContent).toBe('+')
    expect(pill.style.maxWidth).toBe('')
  })

  it('shrinks in order: labels to one chip, Dates, labels to `<tag> +N`, then Project (RED-9)', () => {
    const labels = ['Backend', 'Security', 'Performance']
    const bar = document.createElement('div')
    bar.style.columnGap = '8px'
    const status = document.createElement('button')
    const project = document.createElement('button')
    project.style.columnGap = '6px'
    const ticket = document.createElement('span')
    ticket.textContent = 'P-3'
    const title = document.createElement('span')
    title.textContent = 'Sidebar Project with a long name'
    markHeaderProjectFit(title)
    project.append(ticket, title)
    const dates = document.createElement('button')
    dates.style.columnGap = '6px'
    dates.innerHTML =
      '<span data-latm-date-side="first">Yesterday</span><span class="latm-date-range-arrow">→</span><span data-latm-date-side="second">Jan 8, 2027</span>'
    markHeaderDatesFit(dates)
    const [first, arrow] = Array.from(dates.children) as HTMLElement[]
    const { pill } = createHeaderLabelsPill(document, { labels, colorOf: () => '#3b82f6', onEdit: vi.fn() })
    bar.append(status, project, dates, pill)
    document.body.appendChild(bar)
    rects.set(status, rect(0, 100))
    rects.set(project, rect(0, 145))
    rects.set(title, rect(0, 100))
    rects.set(dates, rect(0, 200))
    rects.set(first!, rect(0, 70))
    rects.set(arrow!, rect(0, 12))
    rects.set(pill.firstElementChild!, rect(0, 12))
    const fit = (barWidth: number) => {
      rects.set(bar, rect(0, barWidth))
      for (const ro of FakeResizeObserver.instances) ro.fire()
    }
    const state = () => [
      project.hasAttribute(FIT_COMPACT_ATTR) ? 'compact' : project.style.width,
      dates.hasAttribute(FIT_COMPACT_ATTR) ? 'compact' : dates.style.width,
    ]
    const before = 100 + 145 + 200 + 3 * 8
    fit(before + 1000)
    // The labels' two floors, from the pill's live layout (as the fit reads it).
    const live = readHeaderLabelsLayout(pill)!
    const m = getLabelTextMeasurer(document, live.fontSize)
    const oneChip = Math.ceil(headerLabelsOneChipWidth(labels, m, live))
    const minForm = headerLabelsMinWidth(labels, m, live)
    expect(minForm).toBeLessThan(oneChip - 6)
    fit(before + 1000)
    expect(texts(pill)).toEqual(labels)
    expect(state()).toEqual(['', ''])

    // 1. Labels give way first, down to one chip + `+2`; Project and Dates untouched.
    fit(before + oneChip + 1)
    expect(texts(pill)).toEqual(['Backend', '+2'])
    expect(state()).toEqual(['', ''])

    // 2. Then the first date is cut (the labels keep one chip, Project untouched)…
    fit(before + oneChip - 20)
    expect(texts(pill)).toEqual(['Backend', '+2'])
    expect(state()).toEqual(['', '180px'])
    // …then hidden with the arrow (200 − 70 − 12 − 2 × 6 gap frees 94), leaving the second date.
    // 3. The 94 do not cover 100, so the labels go down to `<tag> +3`; Project is still untouched.
    fit(before + oneChip - 100)
    expect(state()).toEqual(['', 'compact'])
    expect(texts(pill)).toEqual(['+3'])

    // 4. Then the Project title is cut…
    fit(before - 94 + minForm - 10)
    expect(state()).toEqual(['135px', 'compact'])
    expect(texts(pill)).toEqual(['+3'])
    // …then hidden (145 − 100 title − 6 gap = 39 for the icon and ticket ID).
    fit(before - 94 + minForm - 105)
    expect(state()).toEqual(['compact', 'compact'])
    expect(status.style.width).toBe('')

    // Widening gives the room back in reverse.
    fit(before + oneChip - 100)
    expect(state()).toEqual(['', 'compact'])
    fit(before + oneChip + 1)
    expect(state()).toEqual(['', ''])
    expect(texts(pill)).toEqual(['Backend', '+2'])
    fit(before + 1000)
    expect(state()).toEqual(['', ''])
    expect(texts(pill)).toEqual(labels)
  })

  it('Priority, then Status, go icon only once Project and Dates are compact, never clipping first', () => {
    const bar = document.createElement('div')
    bar.style.columnGap = '8px'
    const mk = (name: 'Status' | 'Priority', text: string, width: number, textWidth: number) => {
      const pill = document.createElement('button')
      pill.style.columnGap = '6px'
      const icon = document.createElement('span')
      const label = document.createElement('span')
      label.textContent = text
      pill.append(icon, label)
      markHeaderTextFit(pill, label, name)
      rects.set(pill, rect(0, width))
      rects.set(label, rect(0, textWidth))
      return pill
    }
    const status = mk('Status', 'Planned', 90, 60)
    const priority = mk('Priority', 'High', 67, 34)
    expect(status.getAttribute('aria-label')).toBe('Status: Planned')
    expect(priority.getAttribute('aria-label')).toBe('Priority: High')
    const dates = document.createElement('button')
    dates.style.columnGap = '6px'
    dates.innerHTML =
      '<span data-latm-date-side="first">Dec 1</span><span class="latm-date-range-arrow">→</span><span data-latm-date-side="second">Yesterday</span>'
    markHeaderDatesFit(dates)
    const [first, arrow] = Array.from(dates.children) as HTMLElement[]
    rects.set(dates, rect(0, 160))
    rects.set(first!, rect(0, 40))
    rects.set(arrow!, rect(0, 12))
    const { pill } = createHeaderLabelsPill(document, { labels: ['Backend'], colorOf: () => '#3b82f6', onEdit: vi.fn() })
    rects.set(pill.firstElementChild!, rect(0, 12))
    bar.append(status, priority, dates, pill)
    document.body.appendChild(bar)
    const fit = (barWidth: number) => {
      rects.set(bar, rect(0, barWidth))
      for (const ro of FakeResizeObserver.instances) ro.fire()
    }
    const state = () =>
      [status, priority, dates]
        .map((el) =>
          el.hasAttribute(FIT_HIDDEN_ATTR) ? 'h' : el.hasAttribute(FIT_VANISHING_ATTR) ? 'v' : el.hasAttribute(FIT_COMPACT_ATTR) ? 1 : 0
        )
        .join('')
    const before = 90 + 67 + 160 + 3 * 8

    // Narrowing the row a pixel at a time: Dates goes compact first, then Priority, then Dates is
    // cut further and vanishes, and Status goes last (Status, Priority, Dates: 1 = compact,
    // v = being cut below its smallest form, h = hidden). The labels never go below `<tag> +N`.
    const seen: string[] = []
    for (let w = before + 200; w >= 1; w--) {
      fit(w)
      if (seen.at(-1) !== state()) seen.push(state())
      if (state() === '011') expect(priority.title).toBe('Priority: High')
      if (state() === '011') expect(status.title).toBe('')
      // Past step 2 the labels hold `<tag> +N`: no chip comes back while later pills shrink.
      if (state() !== '000' && state() !== '001') expect(pill.querySelector('.latm-label-chip')).toBeNull()
    }
    expect(seen).toEqual(['000', '001', '011', '01v', '01h', '11h'])
    expect(status.title).toBe('Status: Planned')
    expect(pill.querySelector('[data-latm-labels-more]')!.textContent).toBe('+1')

    // Widening restores the text and drops the compact tooltips.
    fit(before + 1000)
    expect(state()).toBe('000')
    expect(dates.style.width).toBe('')
    expect(status.title).toBe('')
    expect(priority.title).toBe('')
  })

  it('marks a Dates pill by the sides it shows', () => {
    const mk = (html: string) => {
      const el = document.createElement('button')
      el.innerHTML = html
      markHeaderDatesFit(el)
      return el
    }
    const both = mk('<span data-latm-date-side="first">Dec 1</span><span class="latm-date-range-arrow">→</span><span data-latm-date-side="second">Dec 9</span>')
    expect(both.querySelector('[data-latm-date-side="first"]')!.hasAttribute('data-latm-fit-shrink')).toBe(true)
    expect(both.querySelector('[data-latm-date-side="second"]')!.hasAttribute('data-latm-fit-shrink')).toBe(false)
    const noDue = mk(
      '<span data-latm-date-side="first">Dec 1</span><span class="latm-date-range-arrow">→</span><span class="latm-date-range-side latm-date-range-unset" data-latm-date-side="second">—</span>'
    )
    // The arrow and the `—` drop; the first date is never cut by that step.
    expect(noDue.querySelector('[data-latm-fit-shrink]')).toBeNull()
    expect(Array.from(noDue.querySelectorAll('[data-latm-fit-drop]')).map((el) => el.textContent)).toEqual(['→', '—'])
    const empty = mk('<span class="latm-date-range-empty">Dates</span>')
    expect(empty.querySelector('[data-latm-fit-shrink], [data-latm-fit-drop]')).toBeNull()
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
      expandedSubtasks: new Set(),
    })
    const ro = FakeResizeObserver.instances.at(-1)!
    expect(ro.disconnected).toBe(false)
    clearEntityHeaderControllers(container)
    expect(ro.disconnected).toBe(true)
  })

  it('stops observing once a re-render removes the pill', () => {
    const { bar, layout } = mount(['Backend'])
    layout(600, 100)
    const [ro] = FakeResizeObserver.instances
    // Only the row, once the pill is placed.
    expect([...ro!.targets]).toEqual([bar])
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
