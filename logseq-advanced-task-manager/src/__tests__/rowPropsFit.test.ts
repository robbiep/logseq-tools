// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatShortTimestampDateDisplay } from '../model/dates'
import { STYLES, TASK_LIST_NARROW_WIDTH_PX } from '../styles'
import { dateSideFromEvent } from '../ui/dateRange'
import { renderGroupedList, ROW_PROJECT_MIN_CHARS } from '../ui/groupedList'
import { createUiIcon } from '../ui/icons'
import {
  appendRowPropertySlots,
  ensureCompactVariant,
  ensureShrinkVariant,
  hasCompactVariant,
  ROW_PROP_FIT_ATTR,
  rowPropertySlotsOf,
  rowPropFitState,
  setRowPropFitState,
} from '../ui/rowProps'
import {
  bindRowPropsFit,
  planRowPropsFit,
  ROW_PROPS_FIT_CLASS,
  ROW_TITLE_FLOOR_PX,
  type RowPropWidths,
} from '../ui/rowPropsFit'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { FakeResizeObserver } from './helpers/resizeObserver'

/**
 * RED-14: List rows compress, then hide, their property slots rightmost first once the title
 * would drop below min(its natural width, 200px); order is by slot position only.
 */

const plan = (items: RowPropWidths[], available: number, titleNatural = 400, gap = 0) =>
  planRowPropsFit({ items, available, gap, titleNatural }).map((p) => p.state)

describe('planRowPropsFit', () => {
  // Four slots, leftmost first: full / compact widths.
  const items: RowPropWidths[] = [
    { full: 120, compact: 30 },
    { full: 130, compact: 26 },
    { full: 110, compact: 60 },
    { full: 90, compact: 40 },
  ]
  // Room = title floor (200) + slack (1) + cluster width.
  const room = (cluster: number) => ROW_TITLE_FLOOR_PX + 1 + cluster

  it('shows every slot in full while the title keeps 200px', () => {
    expect(ROW_TITLE_FLOOR_PX).toBe(200)
    expect(plan(items, room(450))).toEqual(['full', 'full', 'full', 'full'])
  })

  it('compresses the rightmost slot first, then the next one to its left', () => {
    expect(plan(items, room(449))).toEqual(['full', 'full', 'full', 'compact'])
    expect(plan(items, room(350))).toEqual(['full', 'full', 'compact', 'compact'])
    expect(plan(items, room(349))).toEqual(['full', 'compact', 'compact', 'compact'])
    expect(plan(items, room(156))).toEqual(['compact', 'compact', 'compact', 'compact'])
  })

  it('hides slots rightmost first only once every slot is compressed', () => {
    expect(plan(items, room(155))).toEqual(['compact', 'compact', 'compact', 'hidden'])
    expect(plan(items, room(56))).toEqual(['compact', 'compact', 'hidden', 'hidden'])
    expect(plan(items, room(30))).toEqual(['compact', 'hidden', 'hidden', 'hidden'])
    expect(plan(items, room(29))).toEqual(['hidden', 'hidden', 'hidden', 'hidden'])
  })

  it('guarantees a short title only its natural width', () => {
    // A 60px title: properties give way only when it would drop below 60px.
    expect(plan(items, 60 + 1 + 450, 60)).toEqual(['full', 'full', 'full', 'full'])
    expect(plan(items, 60 + 1 + 449, 60)).toEqual(['full', 'full', 'full', 'compact'])
  })

  it('skips slots without a (narrower) compact form when compressing', () => {
    const mixed: RowPropWidths[] = [
      { full: 100, compact: 40 },
      { full: 80, compact: null },
      { full: 50, compact: 50 },
    ]
    // 100 + 80 + 50 = 230 does not fit 200: the last two have nothing to compress.
    expect(plan(mixed, room(200))).toEqual(['compact', 'full', 'full'])
    // Compressed: 40 + 80 + 50 = 170; hiding then starts from the right.
    expect(plan(mixed, room(169))).toEqual(['compact', 'full', 'hidden'])
  })

  it('counts the gap between shown slots', () => {
    const two: RowPropWidths[] = [
      { full: 50, compact: null },
      { full: 50, compact: null },
    ]
    expect(plan(two, room(108), 400, 8)).toEqual(['full', 'full'])
    expect(plan(two, room(107), 400, 8)).toEqual(['full', 'hidden'])
  })

  it('cuts a shrinkable slot only as far as needed, down to its floor, before going compact', () => {
    const withShrink: RowPropWidths[] = [
      { full: 100, compact: 30 },
      { full: 130, min: 70, compact: 26 },
    ]
    const at = (cluster: number) => planRowPropsFit({ items: withShrink, available: room(cluster), gap: 0, titleNatural: 400 })
    expect(at(230).map((p) => p.state)).toEqual(['full', 'full'])
    // 20px short: the rightmost slot is cut by exactly 20px.
    expect(at(210)).toEqual([
      { state: 'full', width: 100 },
      { state: 'shrunk', width: 110 },
    ])
    expect(at(170)[1]).toEqual({ state: 'shrunk', width: 70 })
    // Below its floor it turns compact; only then does the slot to its left give way.
    expect(at(169).map((p) => p.state)).toEqual(['full', 'compact'])
    expect(at(125).map((p) => p.state)).toEqual(['compact', 'compact'])
  })
})

describe('row property slots', () => {
  it('appends slots in order and builds the compact variant lazily, once', () => {
    const cluster = document.createElement('div')
    const factory = vi.fn(() => [document.createTextNode('c')])
    appendRowPropertySlots(document, cluster, [
      { key: 'b', full: [document.createTextNode('B')], compact: factory },
      { key: 'a', full: [document.createTextNode('A')] },
    ])
    const [b, a] = rowPropertySlotsOf(cluster)
    expect([b.getAttribute('data-latm-row-prop'), a.getAttribute('data-latm-row-prop')]).toEqual(['b', 'a'])
    expect(b.querySelector('.latm-row-prop-compact')).toBeNull()
    expect(hasCompactVariant(b)).toBe(true)
    expect(hasCompactVariant(a)).toBe(false)
    const compact = ensureCompactVariant(b)
    expect(ensureCompactVariant(b)).toBe(compact)
    expect(factory).toHaveBeenCalledTimes(1)
    expect(ensureCompactVariant(a)).toBeNull()
    setRowPropFitState(b, 'compact')
    expect(b.getAttribute(ROW_PROP_FIT_ATTR)).toBe('compact')
    setRowPropFitState(b, 'full')
    expect(b.hasAttribute(ROW_PROP_FIT_ATTR)).toBe(false)
    expect(rowPropFitState(b)).toBe('full')
  })
})

describe('formatShortTimestampDateDisplay', () => {
  const now = new Date(2026, 10, 27, 12, 0)
  it('drops the time from the short timestamp', () => {
    expect(formatShortTimestampDateDisplay('Nov 27th, 2026 09:05', now)).toBe('Today')
    expect(formatShortTimestampDateDisplay('Nov 26th, 2026 14:15', now)).toBe('Yesterday')
    expect(formatShortTimestampDateDisplay('Nov 20th, 2026 08:00', now)).toBe('Nov 20')
    expect(formatShortTimestampDateDisplay('Nov 20th, 2025 08:00', now)).toBe('Nov 20, 2025')
    expect(formatShortTimestampDateDisplay(null, now)).toBe('')
  })
})

describe('List row property slots (groupedList)', () => {
  const project = createProjectRecord({ numericId: 1, title: 'Alpha' })
  const full = createTaskRecord({
    numericId: 1,
    title: 'Full',
    project: project.originalName,
    labels: ['a', 'b', 'c'],
    scheduled: '2026-12-10',
    due: '2026-12-20',
    createdAt: '2026-12-01T10:00:00.000Z',
  })
  const bare = createTaskRecord({ numericId: 2, title: 'Bare' })

  function renderList(): HTMLElement {
    const list = document.createElement('div')
    document.body.appendChild(list)
    const ctx = createMockUiContext({ store: createMockStore({ tasks: [full, bare], projects: [project] }) })
    renderGroupedList(list, ctx, {
      groupBy: 'none',
      tasks: [full, bare],
      projects: [project],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      activeSortBy: 'created',
      viewMode: 'list',
    })
    return list
  }
  const slotsOf = (list: HTMLElement, ticket: string) =>
    rowPropertySlotsOf(list.querySelector(`[data-latm-task-ticket="${ticket}"] .latm-task-row-right`)!)

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders labels, project, dates and timestamp as slots, in that order', () => {
    const list = renderList()
    expect(slotsOf(list, full.ticketId).map((s) => s.getAttribute('data-latm-row-prop'))).toEqual([
      'labels',
      'project',
      'dates',
      'timestamp',
    ])
    // Full forms are unchanged: two chips + `+1`, the project pill, the range, the timestamp.
    const [labels, proj, dates] = slotsOf(list, full.ticketId)
    expect(labels.querySelectorAll('.latm-row-label-chip')).toHaveLength(2)
    expect(labels.querySelector('[data-latm-labels-more]')?.textContent).toBe('+1')
    expect(proj.querySelector('.latm-row-proj-pill')?.textContent).toContain('Alpha')
    expect(dates.querySelector('.latm-date-range-arrow')).not.toBeNull()
  })

  it('builds interactive compact forms: tag + count, project icon, one date, date-only stamp', () => {
    const list = renderList()
    const [labels, proj, dates, stamp] = slotsOf(list, full.ticketId).map((s) => ensureCompactVariant(s)!)
    const labelsBtn = labels.querySelector('[data-latm-row-action="labels"]')!
    expect(labelsBtn.textContent).toBe('3')
    expect(labelsBtn.getAttribute('title')).toBe('a, b, c')
    const projBtn = proj.querySelector('.latm-row-proj-pill [data-latm-row-action="project-pick"]')!
    expect(projBtn.textContent).toBe('')
    expect(projBtn.getAttribute('title')).toContain('Alpha')
    const dateBtn = dates.querySelector('[data-latm-row-action="date"]')!
    expect(dateBtn.querySelectorAll('[data-latm-date-side]')).toHaveLength(1)
    expect(dateBtn.querySelector('[data-latm-date-side]')?.getAttribute('data-latm-date-side')).toBe('second')
    expect(stamp.textContent).not.toMatch(/\d\d:\d\d/)
  })

  it('renders no dates or project slot (no ghost controls) while they are unset, and a hover-only labels trigger', () => {
    const list = renderList()
    const slots = slotsOf(list, bare.ticketId)
    expect(slots.map((s) => s.getAttribute('data-latm-row-prop'))).toEqual(['labels'])
    const emptyBtn = slots[0].querySelector<HTMLButtonElement>('[data-latm-labels-empty]')!
    expect(emptyBtn).not.toBeNull()
    expect(emptyBtn.classList.contains('latm-hover-reveal')).toBe(true)
    expect(emptyBtn.getAttribute('data-latm-row-action')).toBe('labels')
    expect(emptyBtn.getAttribute('aria-label')).toBe('Add labels')
    expect(ensureCompactVariant(slots[0])).toBeNull()
    expect(ensureShrinkVariant(slots[0])).toBeNull()
    const row = list.querySelector(`[data-latm-task-ticket="${bare.ticketId}"]`)!
    expect(row.querySelector('[data-latm-row-action="date"]')).toBeNull()
    expect(row.querySelector('[data-latm-row-action="project-pick"]')).toBeNull()
  })

  it('omits the empty-state labels button on unlabeled read-only context rows', () => {
    const parent = createTaskRecord({ numericId: 7, title: 'Unlabeled context parent' })
    const child = createTaskRecord({ numericId: 8, title: 'Child', parentTask: parent.originalName })
    const list = document.createElement('div')
    document.body.appendChild(list)
    renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks: [parent, child] }) }), {
      groupBy: 'none',
      tasks: [child],
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
    })
    const parentRow = list.querySelector(`[data-latm-task-ticket="${parent.ticketId}"]`)!
    expect(parentRow.classList.contains('latm-task-row-context')).toBe(true)
    expect(parentRow.querySelector('[data-latm-labels-empty]')).toBeNull()
    expect(parentRow.querySelector('[data-latm-row-action="labels"]')).toBeNull()
  })

  it('disables the lazily built forms on read-only context rows', () => {
    // The parent is kept only as a context row for its matching child (not in `tasks`).
    const parent = createTaskRecord({
      numericId: 5,
      title: 'Context parent with a long project',
      project: project.originalName,
      labels: ['a'],
      due: '2027-03-15',
    })
    const child = createTaskRecord({ numericId: 6, title: 'Child', parentTask: parent.originalName })
    const list = document.createElement('div')
    document.body.appendChild(list)
    renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks: [parent, child], projects: [project] }) }), {
      groupBy: 'none',
      tasks: [child],
      projects: [project],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
    })
    expect(list.querySelector(`[data-latm-task-ticket="${parent.ticketId}"]`)!.classList.contains('latm-task-row-context')).toBe(true)
    const buttons = slotsOf(list, parent.ticketId).flatMap((slot) =>
      Array.from(ensureCompactVariant(slot)!.querySelectorAll<HTMLButtonElement>('button'))
    )
    expect(buttons.length).toBeGreaterThanOrEqual(3)
    for (const btn of buttons) {
      expect(btn.disabled).toBe(true)
      expect(btn.tabIndex).toBe(-1)
    }
  })

  it('opens the shown side from anywhere on a single-date compact button', () => {
    const list = renderList()
    const [, , dates] = slotsOf(list, full.ticketId)
    const btn = ensureCompactVariant(dates)!.querySelector<HTMLElement>('[data-latm-row-action="date"]')!
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 80 } as DOMRect)
    // A real click on the left half (detail > 0) still targets the Due date it shows.
    const click = new MouseEvent('click', { detail: 1, clientX: 5 })
    Object.defineProperty(click, 'target', { value: btn })
    expect(dateSideFromEvent(click)).toBe('second')
  })

  it('keeps the dates slot when only one date is set', () => {
    const dueOnly = createTaskRecord({ numericId: 3, title: 'Due only', due: '2027-03-15' })
    const list = document.createElement('div')
    document.body.appendChild(list)
    renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks: [dueOnly] }) }), {
      groupBy: 'none',
      tasks: [dueOnly],
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
    })
    const [, dates] = slotsOf(list, dueOnly.ticketId)
    expect(dates.getAttribute('data-latm-row-prop')).toBe('dates')
    expect(ensureCompactVariant(dates)!.textContent).toContain('Mar 15')
  })

  it('cuts the project name to 10 characters, then shows the folder icon', () => {
    const longProject = createProjectRecord({ numericId: 2, title: 'Platform Migration' })
    const task = createTaskRecord({ numericId: 4, title: 'T', project: longProject.originalName })
    const list = document.createElement('div')
    document.body.appendChild(list)
    renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks: [task], projects: [longProject] }) }), {
      groupBy: 'none',
      tasks: [task],
      projects: [longProject],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
    })
    const [, proj] = slotsOf(list, task.ticketId)
    expect(ROW_PROJECT_MIN_CHARS).toBe(10)
    expect(ensureShrinkVariant(proj)!.querySelector('.latm-truncate')!.textContent).toBe('Platform M…')
    const compact = ensureCompactVariant(proj)!
    expect(compact.querySelector('[data-latm-project-status-icon]')).toBeNull()
    expect(compact.querySelector('svg')!.outerHTML).toBe(createUiIcon(document, 'project', 12).outerHTML)
  })
})

describe('bindRowPropsFit', () => {
  /** Laid-out widths, px. Room for title + cluster = list width - TITLE_LEFT (no gaps / paddings in jsdom). */
  const TITLE_LEFT = 200
  /** Full, compact and (project only) narrowest-cut widths. */
  const WIDTHS: Record<string, [number, number, number?]> = {
    labels: [120, 30],
    project: [130, 26, 70],
    dates: [110, 60],
    timestamp: [90, 40],
  }
  let listWidth = 1000
  let variantReads = 0
  let rowTop = 0
  const titleNatural = new Map<string, number>()
  const frames: FrameRequestCallback[] = []
  const flush = () => {
    while (frames.length > 0) frames.shift()!(0)
  }

  const resize = (ro: FakeResizeObserver, width: number) => {
    listWidth = width
    ro.fireWidth(width)
  }
  class FakeIO {
    static all: FakeIO[] = []
    targets = new Set<Element>()
    constructor(readonly cb: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void) {
      FakeIO.all.push(this)
    }
    observe(el: Element) {
      this.targets.add(el)
    }
    unobserve(el: Element) {
      this.targets.delete(el)
    }
    disconnect() {
      this.targets.clear()
    }
    show(els: Element[]) {
      this.cb(els.map((target) => ({ target, isIntersecting: true })))
    }
  }

  const rect = (left: number, width: number, top = 0) =>
    ({ left, right: left + width, width, top, bottom: top + 30, height: 30, x: left, y: top }) as DOMRect

  beforeEach(() => {
    listWidth = 1000
    titleNatural.clear()
    variantReads = 0
    rowTop = 0
    FakeResizeObserver.all = []
    FakeIO.all = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('IntersectionObserver', FakeIO)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('latm-grouped-list')) return rect(0, listWidth)
      if (this.classList.contains('latm-task-row')) return rect(0, listWidth, rowTop)
      if (this.classList.contains('latm-row-title-area')) return rect(TITLE_LEFT, 0)
      if (this.classList.contains('latm-row-prop-variant')) {
        variantReads += 1
        const key = this.parentElement!.getAttribute('data-latm-row-prop')!
        const [full, compact, min] = WIDTHS[key]
        if (this.classList.contains('latm-row-prop-min')) return rect(0, min ?? full)
        return rect(0, this.classList.contains('latm-row-prop-compact') ? compact : full)
      }
      return rect(0, 0)
    })
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      const ticket = this.closest('.latm-task-row')?.getAttribute('data-latm-task-ticket') ?? ''
      return this.classList.contains('latm-task-row-title') ? titleNatural.get(ticket) ?? 400 : 0
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    frames.length = 0
    document.body.innerHTML = ''
  })

  const project = createProjectRecord({ numericId: 1, title: 'Platform Migration' })
  const long = createTaskRecord({
    numericId: 1,
    title: 'A long title',
    project: project.originalName,
    labels: ['a', 'b', 'c'],
    scheduled: '2026-12-10',
    due: '2026-12-20',
    createdAt: '2026-12-01T10:00:00.000Z',
  })
  const shortTask = createTaskRecord({
    numericId: 2,
    title: 'Short',
    project: project.originalName,
    labels: ['a', 'b', 'c'],
    scheduled: '2026-12-10',
    due: '2026-12-20',
    createdAt: '2026-12-01T10:00:00.000Z',
  })

  function renderList(): HTMLElement {
    const list = document.createElement('div')
    document.body.appendChild(list)
    const tasks = [long, shortTask]
    const ctx = createMockUiContext({ store: createMockStore({ tasks, projects: [project] }) })
    renderGroupedList(list, ctx, {
      groupBy: 'none',
      tasks,
      projects: [project],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      activeSortBy: 'created',
      viewMode: 'list',
    })
    return list
  }
  const states = (list: HTMLElement, ticket: string) =>
    rowPropertySlotsOf(list.querySelector(`[data-latm-task-ticket="${ticket}"] .latm-task-row-right`)!).map((s) =>
      rowPropFitState(s)
    )

  it('fits rows in view before paint and re-fits on resize without measuring again', () => {
    titleNatural.set(shortTask.ticketId, 50)
    const list = renderList()
    expect(list.classList.contains(ROW_PROPS_FIT_CLASS)).toBe(true)
    flush()
    // 1000 - 200 = 800px room: the 450px cluster fits beside a 200px title.
    expect(states(list, long.ticketId)).toEqual(['full', 'full', 'full', 'full'])
    const reads = variantReads
    expect(reads).toBeGreaterThan(0)

    // The observer's first callback reports the rows in view (fitted already: nothing to do).
    FakeIO.all[FakeIO.all.length - 1].show(Array.from(list.querySelectorAll('.latm-task-row')))
    flush()
    expect(variantReads).toBe(reads)
    const ro = FakeResizeObserver.all[FakeResizeObserver.all.length - 1]!
    resize(ro, 800) // room 600: cluster budget 399
    flush()
    expect(states(list, long.ticketId)).toEqual(['full', 'full', 'compact', 'compact'])
    resize(ro, 700) // budget 299: the project name is cut by 51px (130 -> 79, floor 70)
    flush()
    expect(states(list, long.ticketId)).toEqual(['full', 'shrunk', 'compact', 'compact'])
    const projSlot = () =>
      list.querySelector<HTMLElement>(`[data-latm-task-ticket="${long.ticketId}"] [data-latm-row-prop="project"]`)!
    expect(projSlot().style.maxWidth).toBe('79px')
    // The 50px title only claims 50px: budget 449.
    expect(states(list, shortTask.ticketId)).toEqual(['full', 'full', 'full', 'compact'])
    resize(ro, 650) // budget 249: below its 70px floor the project turns into its icon
    flush()
    expect(states(list, long.ticketId)).toEqual(['full', 'compact', 'compact', 'compact'])
    expect(projSlot().style.maxWidth).toBe('')
    resize(ro, 600) // budget 199
    flush()
    expect(states(list, long.ticketId)).toEqual(['compact', 'compact', 'compact', 'compact'])
    resize(ro, 500) // budget 99: hiding, rightmost first
    flush()
    expect(states(list, long.ticketId)).toEqual(['compact', 'compact', 'hidden', 'hidden'])
    expect(variantReads).toBe(reads)

    // Below 460px the narrow layout hides the cluster: states are left as they were.
    // Same threshold as the narrow CSS and drag ghosts (RED-CLEAN-2's shared constant).
    expect(STYLES).toContain(`@container latm-task-list (width < ${TASK_LIST_NARROW_WIDTH_PX}px)`)
    resize(ro, TASK_LIST_NARROW_WIDTH_PX - 0.01)
    flush()
    expect(states(list, long.ticketId)).toEqual(['compact', 'compact', 'hidden', 'hidden'])
    resize(ro, 455)
    flush()
    expect(states(list, long.ticketId)).toEqual(['compact', 'compact', 'hidden', 'hidden'])
    // And back: everything returns as the list widens.
    resize(ro, 1000)
    flush()
    expect(states(list, long.ticketId)).toEqual(['full', 'full', 'full', 'full'])
  })

  it('moves focus to the same control when its form is swapped', () => {
    const list = renderList()
    flush()
    FakeIO.all[FakeIO.all.length - 1].show(Array.from(list.querySelectorAll('.latm-task-row')))
    const row = list.querySelector(`[data-latm-task-ticket="${long.ticketId}"]`)!
    const fullProj = row.querySelector<HTMLElement>('.latm-row-prop-full [data-latm-row-action="project-pick"]')!
    fullProj.focus()
    resize(FakeResizeObserver.all[FakeResizeObserver.all.length - 1]!, 650)
    flush()
    const active = document.activeElement as HTMLElement
    expect(active).not.toBe(fullProj)
    expect(active.closest('.latm-row-prop-compact')).not.toBeNull()
    expect(active.getAttribute('data-latm-row-action')).toBe('project-pick')
  })

  it('fits a row whose title is being edited with the floor, then reads the title once restored', () => {
    titleNatural.set(long.ticketId, 50)
    const list = renderList()
    const title = list.querySelector(`[data-latm-task-ticket="${long.ticketId}"] .latm-task-row-title`)!
    const input = document.createElement('input')
    title.replaceWith(input)
    listWidth = 700
    flush()
    // Title unknown: the 200px floor is assumed (budget 299).
    expect(states(list, long.ticketId)).toEqual(['full', 'shrunk', 'compact', 'compact'])
    // Esc restores the title in place; the next fit reads its 50px (699px: budget 448).
    input.replaceWith(title)
    FakeIO.all[FakeIO.all.length - 1].show(Array.from(list.querySelectorAll('.latm-task-row')))
    resize(FakeResizeObserver.all[FakeResizeObserver.all.length - 1]!, 699)
    flush()
    expect(states(list, long.ticketId)).toEqual(['full', 'full', 'full', 'compact'])
  })

  it('fits rows rendered out of view once they scroll near it', () => {
    rowTop = 5000
    listWidth = 600
    const list = renderList()
    flush()
    expect(states(list, long.ticketId)).toEqual(['full', 'full', 'full', 'full'])
    const io = FakeIO.all[FakeIO.all.length - 1]
    io.show(Array.from(list.querySelectorAll('.latm-task-row')))
    flush()
    expect(states(list, long.ticketId)).toEqual(['compact', 'compact', 'compact', 'compact'])
  })

  it('is replaced on re-render and torn down with the list resources', () => {
    const list = renderList()
    expect(FakeResizeObserver.all.filter((o) => !o.disconnected)).toHaveLength(1)
    // Re-rendered as a Table: the List fitter is destroyed and none replaces it.
    const before = FakeResizeObserver.all.length
    renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks: [long], projects: [project] }) }), {
      groupBy: 'none',
      tasks: [long],
      projects: [project],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'table',
    })
    expect(FakeResizeObserver.all.length).toBe(before)
    expect(FakeResizeObserver.all[0].disconnected).toBe(true)
    expect(list.classList.contains(ROW_PROPS_FIT_CLASS)).toBe(false)
  })

  it('hides optional (empty-state labels) slots before compressing or hiding visible properties', () => {
    const unlabeledWithDue = createTaskRecord({
      numericId: 9,
      title: 'Long unlabeled task title with a due date',
      due: '2026-12-20',
    })
    const list = document.createElement('div')
    document.body.appendChild(list)
    renderGroupedList(list, createMockUiContext({ store: createMockStore({ tasks: [unlabeledWithDue] }) }), {
      groupBy: 'none',
      tasks: [unlabeledWithDue],
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
    })
    const ro = FakeResizeObserver.all[FakeResizeObserver.all.length - 1]!
    // Mock widths: labels = 120px (real button is 22px), dates = 110px (compact 60px).
    // listWidth 800 -> room 600, budget 399: both fit full (120 + 110 = 230).
    listWidth = 800
    flush()
    expect(states(list, unlabeledWithDue.ticketId)).toEqual(['full', 'full'])
    FakeIO.all[FakeIO.all.length - 1].show(Array.from(list.querySelectorAll('.latm-task-row')))
    flush()
    // listWidth 550 -> room 350, budget 149: hides the optional labels slot (120px mock width) first
    // so the visible dates slot (110px) stays full instead of compacting.
    resize(ro, 550)
    flush()
    expect(states(list, unlabeledWithDue.ticketId)).toEqual(['hidden', 'full'])
    // listWidth 500 -> room 300, budget 99: dates now compacts to 60px while labels stays hidden.
    resize(ro, 500)
    flush()
    expect(states(list, unlabeledWithDue.ticketId)).toEqual(['hidden', 'compact'])
  })

  it('does nothing without ResizeObserver / IntersectionObserver', () => {
    vi.stubGlobal('IntersectionObserver', undefined)
    const list = document.createElement('div')
    expect(bindRowPropsFit(list)).toBeNull()
  })
})

describe('row property fit stylesheet', () => {
  const rule = (selector: string) => {
    const start = STYLES.indexOf(`\n${selector} {`)
    expect(start, selector).toBeGreaterThanOrEqual(0)
    return STYLES.slice(start, STYLES.indexOf('}', start))
  }

  it('shows one variant per state and every variant while measuring', () => {
    expect(
      rule(
        '.latm-row-prop[data-latm-row-prop-fit="hidden"],\n.latm-row-prop[data-latm-row-prop-fit="compact"] > .latm-row-prop-full,\n.latm-row-prop:not([data-latm-row-prop-fit="compact"]) > .latm-row-prop-compact,\n.latm-row-prop > .latm-row-prop-min'
      )
    ).toContain('display: none;')
    expect(rule('.latm-row-props-measuring .latm-row-prop,\n.latm-row-props-measuring .latm-row-prop-variant')).toContain(
      'display: flex !important;'
    )
    expect(rule('.latm-row-prop,\n.latm-row-prop-variant')).toContain('flex-shrink: 0;')
    // A slot measured again while shrunk is read at its natural width.
    const measuring = rule('.latm-row-props-measuring .latm-row-prop')
    expect(measuring).toContain('max-width: none !important;')
    expect(STYLES).toContain('.latm-row-props-measuring .latm-row-prop-variant {\n  flex-shrink: 0 !important;\n}')
    expect(rule('.latm-row-prop[data-latm-row-prop-fit="shrunk"] > .latm-row-prop-full')).toContain('min-width: 0;')
  })

  it('gives the compact labels control a see-through background, unlike the opaque progress pill', () => {
    const resting = rule('.latm-labels-compact-btn:not(:hover):not(:focus-visible)')
    expect(resting).toContain('background: color-mix(in srgb, var(--ls-secondary-text-color, #64748b) 12%, transparent);')
    // Same look on hover / focus as the `+N` badge.
    expect(rule('.latm-labels-more-btn:hover,\n.latm-labels-more-btn:focus-visible')).toContain('22%, transparent')
  })

  it('keeps the controls left of a fitted title from shrinking; no List row rule wraps', () => {
    expect(rule('.latm-row-props-fit .latm-task-row-left > :not(.latm-row-title-area)')).toContain('flex-shrink: 0;')
    // RED-CLEAN-2 dropped the compact rows' wrapping: rows stay on one line without an override.
    for (const sel of [
      '.latm-task-row',
      '.latm-task-row-left',
      '.latm-task-row-right',
      ':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row',
      ':is(.latm-hub-compact, .latm-entity-compact) .latm-task-row-left',
    ]) {
      expect(rule(sel)).not.toContain('flex-wrap: wrap')
      expect(rule(sel)).not.toContain('min-width: 150px')
    }
  })

  it('reveals .latm-hover-reveal on row hover or keyboard focus, and hides it in row-click selection mode', () => {
    expect(rule('.latm-hover-reveal')).toContain('opacity: 0;')
    expect(
      rule('.latm-task-row:hover .latm-hover-reveal,\n.latm-task-row:not(.latm-row-editing):has(:focus-visible) .latm-hover-reveal')
    ).toContain('opacity: 0.85;')
    expect(
      rule(
        '.latm-proj-list-row:hover .latm-hover-reveal,\n.latm-proj-list-row:not(.latm-row-editing):has(:focus-visible) .latm-hover-reveal'
      )
    ).toContain('opacity: 0.85;')
    expect(rule('.latm-row-icon-btn:is(:hover, :focus-visible)')).toContain('background:')
    expect(rule('.latm-row-icon-btn[data-latm-labels-empty]:not(:hover):not(:focus-visible)')).toContain(
      'color: color-mix(in srgb, var(--ls-secondary-text-color, #64748b) 68%, transparent);'
    )
    expect(rule('.latm-task-row.latm-task-row-context .latm-hover-reveal')).toContain('visibility: hidden;')

    const taskSelRule = rule(
      '.latm-selection-row-click .latm-task-row:is(:hover, :has(:focus-visible)) .latm-hover-reveal,\n.latm-selection-row-click .latm-task-row:hover .latm-row-open-btn'
    )
    expect(taskSelRule).toContain('opacity: 0;')
    expect(taskSelRule).toContain('pointer-events: none;')

    const projSelRule = rule(
      '.latm-selection-row-click .latm-proj-row:hover .latm-hover-reveal,\n.latm-selection-row-click .latm-proj-row:hover .latm-row-open-btn,\n.latm-selection-row-click .latm-proj-list-row:is(:hover, :has(:focus-visible)) .latm-hover-reveal,\n.latm-selection-row-click .latm-proj-list-row:hover .latm-row-open-btn'
    )
    expect(projSelRule).toContain('opacity: 0;')
    expect(projSelRule).toContain('pointer-events: none;')
  })
})
