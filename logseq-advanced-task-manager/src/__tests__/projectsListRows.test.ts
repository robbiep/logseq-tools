// @vitest-environment jsdom
/**
 * T-21162: Projects List rows share the Tasks List rows' property slots, responsive fit and narrow
 * layout. The planner and the fit engine have their own tests (`rowPropsFit.test.ts`); this covers
 * how the Projects pane uses them. jsdom ignores `@container`, so the narrow tests attach
 * `TASK_LIST_NARROW_RULES` as a plain stylesheet to emulate a list below 460px.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { ProjectRecord, ProjectSortBy } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { STYLES, TASK_LIST_NARROW_RULES } from '../styles'
import { ensureCompactVariant, ROW_PROP_ATTR, rowPropertySlotsOf, rowPropFitState } from '../ui/rowProps'
import { ROW_PROPS_FIT_CLASS } from '../ui/rowPropsFit'
import { clearTasksHubResources, patchTasksHub, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createProjectRecord } from './helpers/factories'
import { isShown } from './helpers/headerHarness'
import { FakeResizeObserver } from './helpers/resizeObserver'

const full = createProjectRecord({
  numericId: 1,
  title: 'A project with a long title that has to truncate',
  status: 'Active',
  labels: ['design', 'q4', 'infra'],
  startDate: '2026-12-01',
  targetDate: '2026-12-20',
  createdAt: '2026-11-01T10:00:00.000Z',
  editedAt: '2026-11-02T10:00:00.000Z',
  statusChangedAt: '2026-11-03T10:00:00.000Z',
})
const bare = createProjectRecord({ numericId: 2, title: 'Bare', status: 'Active' })
const startOnly = createProjectRecord({ numericId: 3, title: 'Start only', status: 'Active', startDate: '2026-12-05' })
const projects = [full, bare, startOnly]

let hub: HTMLElement

function hubState(sortBy: ProjectSortBy, projectViewMode: TasksHubState['projectViewMode']): TasksHubState {
  return {
    activePane: 'projects',
    preset: 'active',
    activeViewId: null,
    activeProjectViewId: null,
    searchExpanded: false,
    viewsScrollLeft: 0,
    taskViewMode: 'list',
    projectPreset: 'all',
    projectViewMode,
    projectFilter: { ...createDefaultProjectFilterState(), sortBy },
    showCompletedProjects: false,
    showSubtasks: true,
    filter: createDefaultFilterState(DEFAULT_SETTINGS),
    legacySearch: '',
    legacyMarkerFilter: null,
    legacyItems: null,
    legacyLoading: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    legacyCount: 0,
  }
}

function render(sortBy: ProjectSortBy = 'default', viewMode: TasksHubState['projectViewMode'] = 'list'): void {
  renderTasksHub(hub, createMockUiContext({ store: createMockStore({ projects }) }), hubState(sortBy, viewMode))
}

const listBody = () => hub.querySelector<HTMLElement>('.latm-hub-body')!
const rowOf = (p: ProjectRecord) => hub.querySelector<HTMLElement>(`[data-latm-project-ticket="${p.ticketId}"]`)!
const slotsOf = (p: ProjectRecord) => rowPropertySlotsOf(rowOf(p).querySelector('.latm-task-row-right')!)
const slotKeys = (p: ProjectRecord) => slotsOf(p).map((s) => s.getAttribute(ROW_PROP_ATTR))
const slotOf = (p: ProjectRecord, key: string) => slotsOf(p).find((s) => s.getAttribute(ROW_PROP_ATTR) === key)!

const rect = (left: number, width: number) => new DOMRect(left, 0, width, 30)

beforeEach(() => {
  document.head.innerHTML = ''
  document.body.innerHTML = ''
  hub = document.createElement('div')
  document.body.appendChild(hub)
})

afterEach(() => {
  clearTasksHubResources(hub)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.head.innerHTML = ''
  document.body.innerHTML = ''
})

describe('Projects List row property slots', () => {
  it('shows labels then dates, dates only when one is set, and no new-task button', () => {
    render()
    expect(slotKeys(full)).toEqual(['labels', 'dates'])
    expect(slotKeys(startOnly)).toEqual(['labels', 'dates'])
    expect(slotKeys(bare)).toEqual(['labels'])
    expect(bare.labels).toEqual([])
    expect(slotOf(bare, 'labels').querySelector('button')!.getAttribute('aria-label')).toBe('Add labels')
    expect(hub.querySelector('[aria-label^="New task in"]')).toBeNull()
  })

  it.each([
    ['created', 'Created', full.createdAt],
    ['edited', 'Edited', full.editedAt],
    ['statusChanged', 'Status changed', full.statusChangedAt],
  ] as const)('adds the timestamp last when sorted by %s, with a date-only compact form', (sortBy, label, raw) => {
    render(sortBy)
    expect(slotKeys(full)).toEqual(['labels', 'dates', 'timestamp'])
    expect(slotKeys(bare)).toEqual(['labels'])
    const slot = slotOf(full, 'timestamp')
    const badge = slot.querySelector<HTMLElement>('[data-latm-row-timestamp]')!
    expect(badge.title).toBe(`${label}: ${raw}`)
    const compact = ensureCompactVariant(slot)!.textContent!
    expect(badge.textContent!.startsWith(compact)).toBe(true)
    expect(compact.length).toBeLessThan(badge.textContent!.length)
  })

  it('opens the labels picker from the pills, the +N badge, the compact count and the empty trigger', () => {
    render()
    const labels = slotOf(full, 'labels')
    const compact = ensureCompactVariant(labels)!.querySelector('button')!
    expect(compact.textContent).toBe('3')
    const controls = Array.from(labels.querySelectorAll('button'))
    expect(controls).toHaveLength(4)
    for (const btn of [...controls, slotOf(bare, 'labels').querySelector('button')!]) {
      btn.click()
      expect(document.querySelector('.latm-labels-popover'), btn.outerHTML).not.toBeNull()
      btn.click()
      expect(document.querySelector('.latm-labels-popover')).toBeNull()
    }
  })

  it('opens the date under the pointer; the compact form is the Target date, else the Start date', () => {
    render()
    const fullBtn = slotOf(full, 'dates').querySelector('button')!
    vi.spyOn(fullBtn, 'getBoundingClientRect').mockReturnValue(rect(0, 100))
    fullBtn.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 10 }))
    expect(fullBtn.title).toBe('Start Date')
    fullBtn.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 90 }))
    expect(fullBtn.title).toBe('Target Date')
    for (const [clientX, side] of [[10, 'first'], [90, 'second']] as const) {
      fullBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX }))
      const active = document.querySelector('button[data-latm-date-side][aria-pressed="true"]')
      expect(active?.getAttribute('data-latm-date-side')).toBe(side)
      fullBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX }))
    }

    const compactOf = (p: ProjectRecord) => ensureCompactVariant(slotOf(p, 'dates'))!.querySelector('button')!
    const shownSide = (btn: HTMLElement) => {
      btn.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 0 }))
      return btn.title
    }
    expect(shownSide(compactOf(full))).toBe('Target Date')
    expect(shownSide(compactOf(startOnly))).toBe('Start Date')
  })
})

describe('Projects List responsive fit', () => {
  /** Room for title + cluster = list width - TITLE_LEFT (no gaps or paddings in jsdom). */
  const TITLE_LEFT = 200
  const WIDTHS: Record<string, [full: number, compact: number]> = {
    labels: [120, 30],
    dates: [110, 60],
    timestamp: [90, 40],
  }
  let listWidth = 1000
  let commentsWidth = 0
  const frames: FrameRequestCallback[] = []
  const flush = () => {
    while (frames.length > 0) frames.shift()!(0)
  }
  /** The live observer of the pane body, i.e. of the current render's fitter. */
  const fitObservers = () =>
    FakeResizeObserver.all.filter((ro) => ro.targets.includes(listBody()) && !ro.disconnected)
  const resize = (width: number) => {
    listWidth = width
    fitObservers()[0].fireWidth(width)
    flush()
  }
  const states = (p: ProjectRecord) => slotsOf(p).map((s) => rowPropFitState(s))

  /** Reports every observed row as in view. */
  class FakeIO {
    constructor(readonly cb: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void) {}
    observe(target: Element) {
      this.cb([{ target, isIntersecting: true }])
    }
    unobserve() {}
    disconnect() {}
  }

  beforeEach(() => {
    listWidth = 1000
    commentsWidth = 0
    frames.length = 0
    FakeResizeObserver.all = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    vi.stubGlobal('IntersectionObserver', FakeIO)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.matches('.latm-hub-body, .latm-proj-list-row')) return rect(0, listWidth)
      if (this.matches('.latm-row-title-area')) return rect(TITLE_LEFT, 0)
      if (this.matches('.latm-row-comments-btn')) return rect(0, commentsWidth)
      if (this.matches('.latm-row-prop-variant')) {
        const [fullWidth, compact] = WIDTHS[this.parentElement!.getAttribute(ROW_PROP_ATTR)!]
        return rect(0, this.matches('.latm-row-prop-compact') ? compact : fullWidth)
      }
      return rect(0, 0)
    })
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.matches('.latm-task-row-title') ? 400 : 0
    })
  })

  it('compresses, then hides, timestamp, dates and labels in that order to keep the title 200px', () => {
    render('created')
    flush()
    expect(states(full)).toEqual(['full', 'full', 'full'])
    resize(700) // 299px for the 320px cluster
    expect(states(full)).toEqual(['full', 'full', 'compact'])
    resize(640) // 239px
    expect(states(full)).toEqual(['full', 'compact', 'compact'])
    resize(560) // 159px
    expect(states(full)).toEqual(['compact', 'compact', 'compact'])
    resize(500) // 99px
    expect(states(full)).toEqual(['compact', 'compact', 'hidden'])
    resize(480) // 79px
    expect(states(full)).toEqual(['compact', 'hidden', 'hidden'])
    resize(1000)
    expect(states(full)).toEqual(['full', 'full', 'full'])
  })

  it('hides the empty labels trigger before compressing visible slots', () => {
    render()
    flush()
    resize(550) // 149px: the dates alone fit in full
    expect(states(startOnly)).toEqual(['hidden', 'full'])
    resize(480)
    expect(states(startOnly)).toEqual(['hidden', 'compact'])
  })

  it('keeps keyboard focus on the same property when its form is swapped', () => {
    render()
    flush()
    const dates = slotOf(full, 'dates')
    const before = dates.querySelector<HTMLElement>('button')!
    before.focus()
    resize(560)
    expect(rowPropFitState(dates)).toBe('compact')
    expect(document.activeElement).not.toBe(before)
    expect(dates.contains(document.activeElement)).toBe(true)
    resize(1000)
    expect(document.activeElement).toBe(before)
  })

  it.each([
    ['', true],
    [' before the browser reported it in view', false],
  ])('fits a row again when its comment count, patched in place, takes more room%s', (_when, reported) => {
    if (!reported) vi.spyOn(FakeIO.prototype, 'observe').mockImplementation(() => {})
    listWidth = 725 // 324px for the 320px cluster
    render('created')
    flush()
    expect(states(full)).toEqual(['full', 'full', 'full'])
    commentsWidth = 10
    const row = rowOf(full)
    const change = { kind: 'project-updated', prev: full, next: { ...full, commentCount: 1 } } as const
    expect(patchTasksHub(hub, hubState('created', 'list'), change as never)).toBe(true)
    flush()
    expect(rowOf(full)).toBe(row)
    expect(states(full)).toEqual(['full', 'full', 'compact'])
  })

  it('fits only the List view, with one live fitter per render', () => {
    render()
    render()
    expect(fitObservers()).toHaveLength(1)
    hub.querySelector<HTMLElement>('[data-latm-project-group-key] .latm-group-toggle')!.click()
    expect(fitObservers()).toHaveLength(1)
    render('default', 'table')
    expect(fitObservers()).toHaveLength(0)
    render()
    clearTasksHubResources(hub)
    expect(fitObservers()).toHaveLength(0)
  })
})

describe('Projects List narrow layout', () => {
  let narrowStyle: HTMLStyleElement
  const addStyle = (css: string) => {
    const el = document.createElement('style')
    el.textContent = css
    document.head.appendChild(el)
    return el
  }
  beforeEach(() => {
    addStyle(STYLES)
    narrowStyle = addStyle(TASK_LIST_NARROW_RULES)
  })

  const expectNarrow = (row: ParentNode, checkboxShown: boolean) => {
    expect(isShown(row.querySelector('.latm-row-select'))).toBe(checkboxShown)
    expect(isShown(row.querySelector('.latm-progress-pill'))).toBe(false)
    expect(isShown(row.querySelector('.latm-task-row-right'))).toBe(false)
    for (const sel of [
      '.latm-drag-handle',
      '[data-latm-picker="priority"]',
      '.latm-task-row-ticket',
      '[data-latm-picker="status"]',
      '.latm-task-row-title',
    ]) {
      expect(isShown(row.querySelector(sel)), sel).toBe(true)
    }
  }

  function startDrag(p: ProjectRecord, listWidth: number) {
    vi.spyOn(listBody(), 'getBoundingClientRect').mockReturnValue(rect(0, listWidth))
    const pointer = (type: string, y: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: y, button: 0 })
      Object.defineProperty(ev, 'pointerId', { value: 1 })
      return ev
    }
    rowOf(p).querySelector('[data-latm-project-drag-handle]')!.dispatchEvent(pointer('pointerdown', 10))
    document.dispatchEvent(pointer('pointermove', 40))
    const overlay = document.querySelector<HTMLElement>('[data-latm-mount="drag-overlay"]')!
    return { overlay, finish: () => document.dispatchEvent(pointer('pointerup', 40)) }
  }

  it('hides checkboxes (group header included), progress and properties; a selection brings checkboxes back', () => {
    render('created')
    const boxes = () => Array.from(listBody().querySelectorAll<HTMLInputElement>('.latm-row-select'))
    expect(boxes()).toHaveLength(projects.length + 1)
    for (const p of projects) expectNarrow(rowOf(p), false)
    expect(boxes().some((b) => isShown(b))).toBe(false)

    const chk = rowOf(full).querySelector<HTMLInputElement>('.latm-row-select')!
    chk.click()
    expect(boxes().every((b) => isShown(b))).toBe(true)
    expectNarrow(rowOf(full), true)
    chk.click()
    expect(boxes().some((b) => isShown(b))).toBe(false)
  })

  it('keeps the comment count but not the Add comment placeholder', () => {
    const commented = { ...full, commentCount: 2 }
    const store = createMockStore({ projects: [commented, bare] })
    renderTasksHub(hub, createMockUiContext({ store }), hubState('default', 'list'))
    expect(isShown(rowOf(commented).querySelector('.latm-row-comments-btn'))).toBe(true)
    expect(isShown(rowOf(bare).querySelector('.latm-row-comments-btn'))).toBe(false)
  })

  it('leaves the Projects Table view alone', () => {
    render('default', 'table')
    expect(isShown(rowOf(full).querySelector('.latm-row-select'))).toBe(true)
  })

  it('gives drag ghosts the narrow or fitted form of their row', () => {
    // Ghosts mount on <body>, outside the container query: STYLES alone has to cover them.
    narrowStyle.remove()
    render()
    const narrow = startDrag(full, 320)
    try {
      expectNarrow(narrow.overlay.querySelector('.latm-drag-ghost')!, false)
      expect(narrow.overlay.style.getPropertyValue('--latm-ticket-col-width')).not.toBe('')
    } finally {
      narrow.finish()
    }

    render()
    rowOf(full).querySelector<HTMLInputElement>('.latm-row-select')!.click()
    const selected = startDrag(full, 320)
    try {
      expectNarrow(selected.overlay.querySelector('.latm-drag-ghost')!, true)
    } finally {
      selected.finish()
    }

    render()
    listBody().classList.add(ROW_PROPS_FIT_CLASS)
    slotOf(full, 'dates').setAttribute('data-latm-row-prop-fit', 'hidden')
    const fitted = startDrag(full, 700)
    try {
      expect(fitted.overlay.classList.contains(ROW_PROPS_FIT_CLASS)).toBe(true)
      const ghost = fitted.overlay.querySelector('.latm-drag-ghost')!
      expect(isShown(ghost.querySelector('.latm-row-label-chip'))).toBe(true)
      expect(isShown(ghost.querySelector('.latm-row-date-btn'))).toBe(false)
    } finally {
      fitted.finish()
    }
  })
})
