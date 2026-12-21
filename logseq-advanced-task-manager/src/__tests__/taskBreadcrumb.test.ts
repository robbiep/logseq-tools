// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  firstFittingBreadcrumbIndex,
  listBreadcrumbFits,
  resolveTaskAncestors,
  type BreadcrumbFitInput,
} from '../model/breadcrumb'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

/** RED-10: Task detail breadcrumb ancestor chain and responsive fit. */

const lookupsFor = (tasks: TaskRecord[], projects: ProjectRecord[] = []) => ({
  getTask: (name: string) => tasks.find((t) => t.lowerName === name.trim().toLowerCase()) ?? null,
  getProject: (name: string) => projects.find((p) => p.lowerName === name.trim().toLowerCase()) ?? null,
})

const summary = (task: TaskRecord, tasks: TaskRecord[], projects: ProjectRecord[] = []) =>
  resolveTaskAncestors(task, lookupsFor(tasks, projects)).map((a) => `${a.kind}:${a.ticketId ?? '?'}:${a.title}`)

describe('resolveTaskAncestors (RED-10)', () => {
  const project = createProjectRecord({ numericId: 1, title: 'Website relaunch' })
  const root = createTaskRecord({ numericId: 1, title: 'Root', project: project.originalName })
  const grand = createTaskRecord({ numericId: 2, title: 'Grand', parentTask: root.originalName })
  const parent = createTaskRecord({ numericId: 3, title: 'Parent', parentTask: grand.originalName })
  const leaf = createTaskRecord({
    numericId: 4,
    title: 'Leaf',
    project: project.originalName,
    parentTask: parent.originalName,
  })
  const all = [root, grand, parent, leaf]

  it('returns no ancestors for a loose task', () => {
    expect(summary(createTaskRecord({ numericId: 9, title: 'Loose' }), all)).toEqual([])
  })

  it('puts the project above the parent chain, top-most first', () => {
    const child = createTaskRecord({ numericId: 5, title: 'C', project: project.originalName, parentTask: grand.originalName })
    expect(summary(child, all, [project])).toEqual(['project:P-1:Website relaunch', 'task:T-1:Root', 'task:T-2:Grand'])
    expect(summary(leaf, all, [project])).toEqual([
      'project:P-1:Website relaunch',
      'task:T-1:Root',
      'task:T-2:Grand',
      'task:T-3:Parent',
    ])
  })

  it('handles a project-only or parent-only task', () => {
    const projOnly = createTaskRecord({ numericId: 6, title: 'P', project: project.originalName })
    expect(summary(projOnly, all, [project])).toEqual(['project:P-1:Website relaunch'])
    const parentOnly = createTaskRecord({ numericId: 7, title: 'Q', parentTask: root.originalName })
    expect(summary(parentOnly, all)).toEqual(['task:T-1:Root'])
  })

  it('resolves references case-insensitively and opens the cached page name', () => {
    const child = createTaskRecord({ numericId: 8, title: 'X', parentTask: root.originalName.toUpperCase() })
    const [a] = resolveTaskAncestors(child, lookupsFor(all))
    expect(a!.pageName).toBe(root.originalName)
  })

  it('stops at a parent-task cycle above the task', () => {
    const a = createTaskRecord({ numericId: 11, title: 'A' })
    const b = createTaskRecord({ numericId: 12, title: 'B', parentTask: a.originalName })
    a.parentTask = b.originalName
    const child = createTaskRecord({ numericId: 13, title: 'C', parentTask: b.originalName })
    expect(summary(child, [a, b, child])).toEqual(['task:T-11:A', 'task:T-12:B'])
  })

  it('stops when the chain loops back to the task itself or a task is its own parent', () => {
    const a = createTaskRecord({ numericId: 21, title: 'A' })
    const b = createTaskRecord({ numericId: 22, title: 'B', parentTask: a.originalName })
    a.parentTask = b.originalName
    expect(summary(a, [a, b])).toEqual(['task:T-22:B'])
    const self = createTaskRecord({ numericId: 23, title: 'Self' })
    self.parentTask = self.originalName
    expect(summary(self, [self])).toEqual([])
  })

  it('stops when a lookup resolves an alias back to a task already in the chain', () => {
    const b = createTaskRecord({ numericId: 52, title: 'B', parentTask: 'alias of b' })
    const child = createTaskRecord({ numericId: 53, title: 'C', parentTask: b.originalName })
    const lookups = {
      getTask: (name: string) => (name === 'alias of b' ? b : lookupsFor([b, child]).getTask(name)),
      getProject: () => null,
    }
    // Without the resolved-record guard, B would be listed twice.
    expect(resolveTaskAncestors(child, lookups).map((x) => x.ticketId)).toEqual(['T-52'])
  })

  it('keeps unresolved project and parent references by raw name, without ticket IDs', () => {
    const child = createTaskRecord({ numericId: 31, title: 'Orphan', project: 'Some Missing Project', parentTask: 'Missing Parent' })
    expect(resolveTaskAncestors(child, lookupsFor([child]))).toEqual([
      { kind: 'project', pageName: 'Some Missing Project', ticketId: null, title: 'Some Missing Project' },
      { kind: 'task', pageName: 'Missing Parent', ticketId: null, title: 'Missing Parent' },
    ])
  })

  it('ends the chain at an unresolved grandparent', () => {
    const mid = createTaskRecord({ numericId: 41, title: 'Mid', parentTask: 'Gone' })
    const child = createTaskRecord({ numericId: 42, title: 'Child', parentTask: mid.originalName })
    expect(summary(child, [mid, child])).toEqual(['task:?:Gone', 'task:T-41:Mid'])
  })
})

describe('breadcrumb fit plan (RED-10)', () => {
  /** The layout the UI tries first: the richest estimated to fit. */
  const planFit = (input: BreadcrumbFitInput) => {
    const plans = listBreadcrumbFits(input)
    return plans[firstFittingBreadcrumbIndex(plans, input)]!
  }
  const base = (crumbs: BreadcrumbFitInput['crumbs'], available: number): BreadcrumbFitInput => ({
    available,
    crumbs,
    ellipsis: 20,
    gap: 4,
    minLabel: 30,
  })
  const crumb = (full: number, pill = 60) => ({ full, pill })

  it('renders every crumb in full when the chain fits', () => {
    expect(planFit(base([crumb(150), crumb(150), crumb(150)], 458))).toEqual({
      collapsed: false,
      crumbs: [{ mode: 'full' }, { mode: 'full' }, { mode: 'full' }],
    })
    expect(planFit(base([], 10))).toEqual({ collapsed: false, crumbs: [] })
  })

  it('1 ancestor: truncates the parent title, then drops it to its pill', () => {
    expect(planFit(base([crumb(200)], 150)).crumbs).toEqual([{ mode: 'truncate', labelWidth: 90 }])
    expect(planFit(base([crumb(200)], 89)).crumbs).toEqual([{ mode: 'pill' }])
    expect(planFit(base([crumb(200)], 10)).crumbs).toEqual([{ mode: 'pill' }])
  })

  it('truncates a crumb without a ticket pill from its chrome, not its fallback-title pill width', () => {
    // chrome 60 + 32px fallback title = pill 92: a cut title gets all 150 - 60 = 90px.
    expect(planFit(base([{ full: 200, pill: 92, chrome: 60 }], 150)).crumbs).toEqual([
      { mode: 'truncate', labelWidth: 90 },
    ])
    // Not cut early: 60 + 120 = 180 < 200 still truncates.
    expect(planFit(base([{ full: 200, pill: 92, chrome: 60 }], 180)).crumbs).toEqual([
      { mode: 'truncate', labelWidth: 120 },
    ])
  })

  /** Compact layout code: `…` when shown, then f(ull) / t(runcate) / p(ill) / h(idden) per crumb. */
  const code = (p: { collapsed: boolean; crumbs: Array<{ mode: string }> }) =>
    `${p.collapsed ? '…' : ''}${p.crumbs.map((c) => c.mode[0]).join('')}`
  const proj = (full: number) => ({ full, pill: 60, project: true })

  it('compresses task crumbs leftmost first, then the Project, then folds task pills, then the Project', () => {
    // available 0: every truncation step is skipped, leaving the order itself.
    expect(listBreadcrumbFits(base([proj(200), crumb(150), crumb(150)], 0)).map(code)).toEqual([
      'fff',
      'fpf',
      'fpp',
      'ppp',
      // `…` stands for several pills: the first fold takes T-1 and T-2 together.
      '…phh',
      '…hhh',
    ])
  })

  it('without a Project, folds task pills leftmost first (two at once first) down to one …', () => {
    expect(listBreadcrumbFits(base([crumb(150), crumb(150), crumb(150)], 0)).map(code)).toEqual([
      'fff',
      'pff',
      'ppf',
      'ppp',
      '…hhp',
      '…hhh',
    ])
  })

  it('Project + one task: the lone task pill folds alone, the Project last', () => {
    expect(listBreadcrumbFits(base([proj(200), crumb(150)], 0)).map(code)).toEqual(['ff', 'fp', 'pp', '…ph', '…hh'])
  })

  it('a single ancestor ends at its pill and never folds', () => {
    expect(listBreadcrumbFits(base([crumb(200)], 0)).map(code)).toEqual(['f', 'p'])
    expect(listBreadcrumbFits(base([proj(200)], 0)).map(code)).toEqual(['f', 'p'])
  })

  it('cuts the task crumb before the Project, and the Project only once tasks are pills', () => {
    // 200 + 4 + 150 = 354 > 300: the task (not the Project) takes 300 - 204 - 60 = 36px.
    expect(planFit(base([proj(200), crumb(150)], 300)).crumbs).toEqual([
      { mode: 'full' },
      { mode: 'truncate', labelWidth: 36 },
    ])
    // Task pill + full Project = 264 > 250: the Project is cut to 250 - 64 - 60 = 126px.
    expect(planFit(base([proj(200), crumb(150)], 250)).crumbs).toEqual([
      { mode: 'truncate', labelWidth: 126 },
      { mode: 'pill' },
    ])
  })

  it('picks the richest layout that fits, down to … beside the Project pill and a lone …', () => {
    const crumbs = [proj(200), crumb(150), crumb(150)]
    // ppp = 188 > 150; P-1 pill + … = 84.
    expect(planFit(base(crumbs, 150))).toEqual({
      collapsed: true,
      crumbs: [{ mode: 'pill' }, { mode: 'hidden' }, { mode: 'hidden' }],
    })
    expect(code(planFit(base(crumbs, 50)))).toBe('…hhh')
    // Nothing fits: still the poorest layout.
    expect(code(planFit(base(crumbs, 5)))).toBe('…hhh')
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

const CHAR_PX = 7
/** Separator + icon + ticket pill + gaps of an ancestor segment, without its title. */
const SEGMENT_CHROME_PX = 60
const ELLIPSIS_PX = 30
/** `Tasks` (45) + current `/` (10) + current pill (50) + `(i)` (28) + `•••` (28). */
const ROW_FIXED_PX = 161

/** Fake layout: titles are 7px a character, chrome fixed; no row gaps or padding (no styles). */
function widthOf(el: Element): number {
  const cls = el.classList
  if (cls.contains('latm-breadcrumb-label')) return (el.textContent ?? '').length * CHAR_PX
  if (cls.contains('latm-breadcrumb-ellipsis-seg')) return ELLIPSIS_PX
  if (cls.contains('latm-breadcrumb-segment')) {
    return SEGMENT_CHROME_PX + (el.querySelector('.latm-breadcrumb-label')?.textContent ?? '').length * CHAR_PX
  }
  if (!el.parentElement?.classList.contains('latm-identity-row')) return 0
  if (cls.contains('latm-breadcrumb-btn')) return 45
  if (cls.contains('latm-breadcrumb-sep')) return 10
  if (cls.contains('latm-breadcrumb-current')) return 50
  if (el.tagName === 'BUTTON') return 28
  return 0
}

describe('Task header breadcrumb fit (RED-10)', () => {
  // 'Website relaunch' (16), 'Design system' (13), 'Build buttons' (13): segments of 172, 151, 151.
  const project = createProjectRecord({ numericId: 1, title: 'Website relaunch' })
  const grand = createTaskRecord({ numericId: 1, title: 'Design system', project: project.originalName })
  const parent = createTaskRecord({
    numericId: 2,
    title: 'Build buttons',
    project: project.originalName,
    parentTask: grand.originalName,
  })
  const leaf = createTaskRecord({
    numericId: 3,
    title: 'Primary button hover state',
    project: project.originalName,
    parentTask: parent.originalName,
  })

  beforeEach(() => {
    FakeResizeObserver.instances = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    ;(window as unknown as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const width = widthOf(this)
      return { left: 0, right: width, width, top: 0, bottom: 20, height: 20, x: 0, y: 0 } as DOMRect
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete (window as unknown as { ResizeObserver?: unknown }).ResizeObserver
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  function mount(task: TaskRecord, rowWidth: number) {
    const store = createMockStore({ tasks: [grand, parent, leaf, task], projects: [project] })
    const ctx = createMockUiContext({ store })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set() })
    const row = container.querySelector('.latm-identity-row') as HTMLElement
    let width = rowWidth
    Object.defineProperty(row, 'clientWidth', { configurable: true, get: () => width })
    const wrapper = row.querySelector('[data-latm-breadcrumb-ancestors]') as HTMLElement
    const observer = FakeResizeObserver.instances.find((o) => o.targets.has(wrapper))!
    observer.fire()
    return {
      ctx,
      container,
      row,
      wrapper,
      observer,
      resize: (next: number) => {
        width = next
        observer.fire()
      },
    }
  }

  const segments = (wrapper: HTMLElement) =>
    Array.from(wrapper.querySelectorAll<HTMLElement>('.latm-breadcrumb-segment[data-latm-crumb-index]'))
  const state = (seg: HTMLElement) =>
    seg.hasAttribute('data-latm-crumb-hidden')
      ? 'hidden'
      : seg.getAttribute('data-latm-crumb-fit') === 'truncate'
        ? `truncate:${seg.querySelector<HTMLElement>('.latm-breadcrumb-label')!.style.maxWidth}`
        : seg.getAttribute('data-latm-crumb-fit') ?? 'full'
  const ellipsisSeg = (wrapper: HTMLElement) => wrapper.querySelector('.latm-breadcrumb-ellipsis-seg') as HTMLElement
  const ellipsisBtn = (wrapper: HTMLElement) =>
    wrapper.querySelector('[data-latm-breadcrumb-ellipsis]') as HTMLButtonElement

  it('renders the full chain in order between Tasks and the current ticket pill', () => {
    const { row, wrapper } = mount(leaf, 2000)
    expect(wrapper.previousElementSibling?.textContent).toBe('Tasks')
    expect(wrapper.nextElementSibling?.textContent).toBe('/')
    expect(row.querySelector('.latm-breadcrumb-current')?.textContent).toBe('T-3')
    expect(row.textContent).not.toContain(leaf.title)
    expect(segments(wrapper).map((s) => s.querySelector('.latm-breadcrumb-label')?.textContent)).toEqual([
      project.title,
      grand.title,
      parent.title,
    ])
    expect(segments(wrapper).map(state)).toEqual(['full', 'full', 'full'])
    expect(ellipsisSeg(wrapper)).toBeNull()
    // Only the Project crumb has an icon; task crumbs start with their ticket pill.
    const firstChildren = segments(wrapper).map((s) => s.querySelector('button')!.firstElementChild!)
    expect(firstChildren[0]!.classList.contains('latm-ticket-pill')).toBe(false)
    expect(firstChildren.slice(1).map((c) => c.className)).toEqual(['latm-ticket-pill', 'latm-ticket-pill'])
    // The Page Info and ••• actions stay on the row.
    expect(row.querySelector('[data-latm-page-info-btn]')).not.toBeNull()
    expect(row.querySelector('.latm-entity-menu-btn')).not.toBeNull()
  })

  it('Project + 2 tasks: tasks pill leftmost first, then the Project, then … beside P-1, then a lone …', () => {
    // Segments: Project 172, Design system (T-1) 151, Build buttons (T-2) 151, all with 60px chrome.
    const { wrapper, resize } = mount(leaf, 2000)
    const visibleOrder = () =>
      Array.from(wrapper.children).map((el) =>
        el.classList.contains('latm-breadcrumb-ellipsis-seg') ? '…' : el.hasAttribute('data-latm-crumb-hidden') ? '' : el.querySelector('.latm-ticket-pill')!.textContent
      ).filter(Boolean)
    // 439: T-1 (leftmost task) is cut first, to 439 - 172 - 60 - 151 = 56px.
    resize(600)
    expect(segments(wrapper).map(state)).toEqual(['full', 'truncate:56px', 'full'])
    resize(544)
    expect(segments(wrapper).map(state)).toEqual(['full', 'pill', 'full'])
    // 339: then the direct parent T-2: 339 - 172 - 60 - 60 = 47px.
    resize(500)
    expect(segments(wrapper).map(state)).toEqual(['full', 'pill', 'truncate:47px'])
    resize(453)
    expect(segments(wrapper).map(state)).toEqual(['full', 'pill', 'pill'])
    // 239: the Project is last to compress: 239 - 120 - 60 = 59px.
    resize(400)
    expect(segments(wrapper).map(state)).toEqual(['truncate:59px', 'pill', 'pill'])
    resize(341)
    expect(segments(wrapper).map(state)).toEqual(['pill', 'pill', 'pill'])
    expect(ellipsisSeg(wrapper)).toBeNull()
    // 139: `Tasks / P-1 / … / T-3`: both task pills fold at once, … sits after P-1 and opens T-2.
    resize(300)
    expect(segments(wrapper).map(state)).toEqual(['pill', 'hidden', 'hidden'])
    expect(wrapper.hasAttribute('data-latm-breadcrumb-collapsed')).toBe(true)
    expect(visibleOrder()).toEqual(['P-1', '…'])
    expect(ellipsisBtn(wrapper).title).toBe(`Open T-2 ${parent.title}`)
    // 39: `Tasks / … / T-3`: the Project folds last.
    resize(200)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden', 'hidden'])
    expect(visibleOrder()).toEqual(['…'])
    expect(ellipsisBtn(wrapper).title).toBe(`Open T-2 ${parent.title}`)
    resize(2000)
    expect(wrapper.hasAttribute('data-latm-breadcrumb-collapsed')).toBe(false)
    expect(segments(wrapper).map(state)).toEqual(['full', 'full', 'full'])
    expect(ellipsisSeg(wrapper)).toBeNull()
  })

  it('… opens the deepest ancestor it holds (Shift+Click in the sidebar) and names it', () => {
    const { ctx, wrapper } = mount(leaf, 300)
    const btn = ellipsisBtn(wrapper)
    expect(btn.textContent).toBe('…')
    expect(btn.getAttribute('aria-label')).toContain(`T-2 ${parent.title}`)
    btn.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith(parent.originalName, false)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(parent.originalName, true)
  })

  it('Project + 1 task: the task gives way before the Project, then folds alone', () => {
    // Project 172 + Design system (T-1) 151 = 323.
    const { ctx, wrapper, resize } = mount(parent, 2000)
    expect(segments(wrapper).map(state)).toEqual(['full', 'full'])
    expect(ellipsisSeg(wrapper)).toBeNull()
    // 289: the task is cut first: 289 - 172 - 60 = 57px.
    resize(450)
    expect(segments(wrapper).map(state)).toEqual(['full', 'truncate:57px'])
    resize(393)
    expect(segments(wrapper).map(state)).toEqual(['full', 'pill'])
    // 179: then the Project: 179 - 60 - 60 = 59px.
    resize(340)
    expect(segments(wrapper).map(state)).toEqual(['truncate:59px', 'pill'])
    resize(290)
    expect(segments(wrapper).map(state)).toEqual(['pill', 'pill'])
    // 99: `P-1 / …`, … opens the parent T-1.
    resize(260)
    expect(segments(wrapper).map(state)).toEqual(['pill', 'hidden'])
    expect(ellipsisBtn(wrapper).title).toBe(`Open T-1 ${grand.title}`)
    // 39: a lone …, still opening the parent.
    resize(200)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden'])
    const btn = ellipsisBtn(wrapper)
    expect(btn.title).toBe(`Open T-1 ${grand.title}`)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(grand.originalName, true)
  })


  it('steps down while the real layout still overflows, whatever the estimate said', () => {
    const { wrapper, resize } = mount(leaf, 2000)
    // Pretend any shown ancestor crumb spills out of the bar.
    Object.defineProperty(wrapper, 'scrollWidth', {
      configurable: true,
      get: () => (segments(wrapper).some((s) => !s.hasAttribute('data-latm-crumb-hidden')) ? 999 : 0),
    })
    resize(1999)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden', 'hidden'])
    expect(ellipsisBtn(wrapper).title).toBe(`Open T-2 ${parent.title}`)
  })

  it('an unresolved parent (no ticket ID) keeps a short cut title instead of an empty pill', () => {
    const orphan = createTaskRecord({ numericId: 9, title: 'Orphan', parentTask: 'Missing' })
    const { wrapper, resize } = mount(orphan, 2000)
    const [seg] = segments(wrapper)
    expect(seg!.hasAttribute('data-latm-crumb-no-pill')).toBe(true)
    expect(seg!.querySelector('.latm-ticket-pill')).toBeNull()
    // 'Missing' (49px) + 60 chrome = 109; at 100px the cut title gets 100 - 60 = 40px, no gap.
    resize(ROW_FIXED_PX + 100)
    expect(state(seg!)).toBe('truncate:40px')
    resize(ROW_FIXED_PX + 80)
    expect(state(seg!)).toBe('pill')
    expect(seg!.querySelector<HTMLElement>('.latm-breadcrumb-label')!.style.maxWidth).toBe('32px')
  })

  it('1 ancestor: the parent truncates, then keeps only its pill', () => {
    const { wrapper, resize } = mount(grand, 2000)
    expect(segments(wrapper).map(state)).toEqual(['full'])
    resize(ROW_FIXED_PX + 120)
    expect(segments(wrapper).map(state)).toEqual(['truncate:60px'])
    resize(ROW_FIXED_PX + 80)
    expect(segments(wrapper).map(state)).toEqual(['pill'])
    expect(segments(wrapper)[0]!.querySelector('.latm-ticket-pill')?.textContent).toBe('P-1')
  })

  it('touches no DOM while the row is hidden or its width is unchanged', async () => {
    const { wrapper, resize } = mount(leaf, 300)
    const before = wrapper.outerHTML
    const mutations: MutationRecord[] = []
    const mo = new MutationObserver((records) => mutations.push(...records))
    mo.observe(wrapper, { attributes: true, childList: true, subtree: true })
    resize(0)
    resize(300)
    await Promise.resolve()
    mo.disconnect()
    expect(mutations).toEqual([])
    expect(wrapper.outerHTML).toBe(before)
  })

  it('keeps focus on … across re-fits, passing it to the crumb it opened once that shows', () => {
    const { wrapper, resize } = mount(leaf, 300)
    const btn = ellipsisBtn(wrapper)
    btn.focus()
    const blurred = vi.fn()
    btn.addEventListener('blur', blurred)
    resize(301)
    expect(document.activeElement).toBe(btn)
    expect(blurred).not.toHaveBeenCalled()
    // `…` moves in front of the lone fold, then back.
    resize(200)
    expect(document.activeElement).toBe(btn)
    resize(300)
    expect(document.activeElement).toBe(btn)
    resize(2000)
    expect(ellipsisSeg(wrapper)).toBeNull()
    expect(document.activeElement).toBe(segments(wrapper)[2]!.querySelector('button'))
  })

  it('disconnects itself when it fires after the breadcrumb left the document', () => {
    const { container, observer } = mount(leaf, 2000)
    container.remove()
    observer.fire()
    expect(observer.disconnected).toBe(true)
  })

  it('re-fits when fonts finish loading, at the same row width', () => {
    const fonts = new EventTarget()
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
    try {
      const { wrapper } = mount(leaf, 2000)
      Object.defineProperty(wrapper, 'scrollWidth', {
        configurable: true,
        get: () => (segments(wrapper).some((s) => !s.hasAttribute('data-latm-crumb-hidden')) ? 999 : 0),
      })
      fonts.dispatchEvent(new Event('loadingdone'))
      expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden', 'hidden'])
    } finally {
      delete (document as unknown as { fonts?: unknown }).fonts
    }
  })

  it('resolves references to a renamed ancestor through its ticket ID', () => {
    const stale = createTaskRecord({
      numericId: 8,
      title: 'Stale',
      project: 'Projects/(P-1) Old project name',
      parentTask: 'Tasks/(T-2) Old parent name',
    })
    const { ctx, wrapper } = mount(stale, 2000)
    expect(segments(wrapper).map((s) => s.querySelector('.latm-breadcrumb-label')!.textContent)).toEqual([
      project.title,
      grand.title,
      parent.title,
    ])
    segments(wrapper)[2]!.querySelector('button')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith(parent.originalName, false)
  })

  it('disconnects the observer on re-render and on unmount', () => {
    const { ctx, container, observer } = mount(leaf, 2000)
    expect(observer.targets.size).toBe(1)
    renderTaskHeader(container, ctx, leaf, { expandedSubtasks: new Set() })
    expect(observer.disconnected).toBe(true)
    const next = FakeResizeObserver.instances.find(
      (o) => !o.disconnected && [...o.targets].some((t) => t.hasAttribute('data-latm-breadcrumb-ancestors'))
    )!
    clearEntityHeaderControllers(container)
    expect(next.disconnected).toBe(true)
  })
})
