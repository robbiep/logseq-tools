// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listBreadcrumbFits, planBreadcrumbFit, resolveTaskAncestors, type BreadcrumbFitInput } from '../model/breadcrumb'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { clearTaskHeaderControllers, renderTaskHeader } from '../ui/taskHeader'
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

describe('planBreadcrumbFit (RED-10)', () => {
  const base = (crumbs: BreadcrumbFitInput['crumbs'], available: number): BreadcrumbFitInput => ({
    available,
    crumbs,
    ellipsis: 20,
    gap: 4,
    minLabel: 30,
  })
  const crumb = (full: number, pill = 60) => ({ full, pill })

  it('renders every crumb in full when the chain fits', () => {
    expect(planBreadcrumbFit(base([crumb(150), crumb(150), crumb(150)], 458))).toEqual({
      collapsed: false,
      ellipsis: false,
      crumbs: [{ mode: 'full' }, { mode: 'full' }, { mode: 'full' }],
    })
    expect(planBreadcrumbFit(base([], 10))).toEqual({ collapsed: false, ellipsis: false, crumbs: [] })
  })

  it('1 ancestor: truncates the parent title, then drops it to its pill', () => {
    expect(planBreadcrumbFit(base([crumb(200)], 150)).crumbs).toEqual([{ mode: 'truncate', labelWidth: 90 }])
    expect(planBreadcrumbFit(base([crumb(200)], 89)).crumbs).toEqual([{ mode: 'pill' }])
    expect(planBreadcrumbFit(base([crumb(200)], 10)).crumbs).toEqual([{ mode: 'pill' }])
  })

  it('truncates a crumb without a ticket pill from its chrome, not its fallback-title pill width', () => {
    // chrome 60 + 32px fallback title = pill 92: a cut title gets all 150 - 60 = 90px.
    expect(planBreadcrumbFit(base([{ full: 200, pill: 92, chrome: 60 }], 150)).crumbs).toEqual([
      { mode: 'truncate', labelWidth: 90 },
    ])
    // Not cut early: 60 + 120 = 180 < 200 still truncates.
    expect(planBreadcrumbFit(base([{ full: 200, pill: 92, chrome: 60 }], 180)).crumbs).toEqual([
      { mode: 'truncate', labelWidth: 120 },
    ])
  })

  it('2 ancestors: the grandparent truncates and drops to its pill before the parent gives way', () => {
    // 200 + 4 + 120: the grandparent keeps 100 - 60 = 40px of title, the parent stays full.
    expect(planBreadcrumbFit(base([crumb(200), crumb(120)], 224)).crumbs).toEqual([
      { mode: 'truncate', labelWidth: 40 },
      { mode: 'full' },
    ])
    // Too little for a 30px grandparent title: grandparent pill, parent still full.
    expect(planBreadcrumbFit(base([crumb(200), crumb(120)], 190)).crumbs).toEqual([
      { mode: 'pill' },
      { mode: 'full' },
    ])
    // Grandparent already a pill: now the parent truncates, then becomes a pill too.
    expect(planBreadcrumbFit(base([crumb(200), crumb(120)], 164)).crumbs).toEqual([
      { mode: 'pill' },
      { mode: 'truncate', labelWidth: 40 },
    ])
    expect(planBreadcrumbFit(base([crumb(200), crumb(120)], 140)).crumbs).toEqual([{ mode: 'pill' }, { mode: 'pill' }])
  })

  it('2 ancestors: overflow beats the 2-ancestor rule (… + parent pill, then one … for both)', () => {
    // Two pills need 124px; … + parent pill needs 84px.
    expect(planBreadcrumbFit(base([crumb(200), crumb(120)], 100))).toEqual({
      collapsed: true,
      ellipsis: true,
      crumbs: [{ mode: 'hidden' }, { mode: 'pill' }],
    })
    expect(planBreadcrumbFit(base([crumb(200), crumb(120)], 70))).toEqual({
      collapsed: true,
      ellipsis: true,
      crumbs: [{ mode: 'hidden' }, { mode: 'hidden' }],
    })
  })

  it('lists every layout richest first, ending with one … for every ancestor', () => {
    const plans = listBreadcrumbFits(base([crumb(150), crumb(150), crumb(150)], 124))
    expect(plans.map((p) => `${p.ellipsis ? '…' : ''}${p.crumbs.map((c) => c.mode[0]).join('')}`)).toEqual([
      'fff',
      '…hhf',
      '…hht',
      '…hhp',
      '…hhh',
    ])
    expect(listBreadcrumbFits(base([crumb(200)], 10)).map((p) => p.crumbs[0]!.mode)).toEqual(['full', 'pill'])
  })

  it('3+ ancestors: folds the grandparent and above into … and fits the parent beside it', () => {
    const crumbs = [crumb(150), crumb(150), crumb(150), crumb(150)]
    expect(planBreadcrumbFit(base(crumbs, 400))).toEqual({
      collapsed: true,
      ellipsis: true,
      crumbs: [{ mode: 'hidden' }, { mode: 'hidden' }, { mode: 'hidden' }, { mode: 'full' }],
    })
    expect(planBreadcrumbFit(base(crumbs, 124)).crumbs[3]).toEqual({ mode: 'truncate', labelWidth: 40 })
    expect(planBreadcrumbFit(base(crumbs, 84))).toMatchObject({ ellipsis: true, crumbs: [{}, {}, {}, { mode: 'pill' }] })
    // Not even room for … beside the parent pill: one … holds the parent too.
    expect(planBreadcrumbFit(base(crumbs, 60))).toEqual({
      collapsed: true,
      ellipsis: true,
      crumbs: [{ mode: 'hidden' }, { mode: 'hidden' }, { mode: 'hidden' }, { mode: 'hidden' }],
    })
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
    renderTaskHeader(container, ctx, task, { subtasksCollapsed: true, expandedSubtasks: new Set() })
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

  it('3+ ancestors: collapses into … on resize and expands again', () => {
    const { wrapper, resize } = mount(leaf, 2000)
    // Full chain: 172 + 151 + 151 = 474 > 500 - 161.
    resize(500)
    expect(wrapper.hasAttribute('data-latm-breadcrumb-collapsed')).toBe(true)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden', 'full'])
    expect(ellipsisSeg(wrapper).nextElementSibling).toBe(segments(wrapper)[2])
    // 300 - 161 - 30 = 109 for the parent: 109 - 60 = 49px of title.
    resize(300)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden', 'truncate:49px'])
    // 99: … (30) + parent pill (60).
    resize(260)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden', 'pill'])
    expect(ellipsisSeg(wrapper)).not.toBeNull()
    expect(ellipsisBtn(wrapper).title).toBe(`Open T-1 ${grand.title}`)
    // 89: no room for … beside the pill: one … holds the parent too, and opens it.
    resize(250)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden', 'hidden'])
    expect(ellipsisBtn(wrapper).title).toBe(`Open T-2 ${parent.title}`)
    resize(2000)
    expect(wrapper.hasAttribute('data-latm-breadcrumb-collapsed')).toBe(false)
    expect(segments(wrapper).map(state)).toEqual(['full', 'full', 'full'])
    expect(ellipsisSeg(wrapper)).toBeNull()
  })

  it('… opens the grandparent (Shift+Click in the sidebar) and names it in its label', () => {
    const { ctx, wrapper } = mount(leaf, 400)
    const btn = ellipsisBtn(wrapper)
    expect(btn.textContent).toBe('…')
    expect(btn.title).toBe(`Open T-1 ${grand.title}`)
    expect(btn.getAttribute('aria-label')).toContain(`T-1 ${grand.title}`)
    btn.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith(grand.originalName, false)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(grand.originalName, true)
  })

  it('2 ancestors: the grandparent (project) gives way before the direct parent', () => {
    // Project (172, pill 60) + Design system (151) = 323.
    const { ctx, wrapper, resize } = mount(parent, 2000)
    expect(segments(wrapper).map(state)).toEqual(['full', 'full'])
    expect(ellipsisSeg(wrapper)).toBeNull()
    // 450 - 161 = 289: project room 289 - 151 = 138 → 78px of title, parent full.
    resize(450)
    expect(segments(wrapper).map(state)).toEqual(['truncate:78px', 'full'])
    // 239: project room 88 → 28px < 32 → project pill; parent 239 - 60 = 179 ≥ 151 → full.
    resize(400)
    expect(segments(wrapper).map(state)).toEqual(['pill', 'full'])
    // 179: parent room 119 → 59px of title.
    resize(340)
    expect(segments(wrapper).map(state)).toEqual(['pill', 'truncate:59px'])
    // 129: two pills (120).
    resize(290)
    expect(segments(wrapper).map(state)).toEqual(['pill', 'pill'])
    // 99: two pills overflow → … + parent pill, whatever the 2-ancestor rule says.
    resize(260)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'pill'])
    expect(ellipsisBtn(wrapper).title).toBe(`Open P-1 ${project.title}`)
    // 39: grandparent and parent fold into one … that opens the parent.
    resize(200)
    expect(segments(wrapper).map(state)).toEqual(['hidden', 'hidden'])
    const btn = ellipsisBtn(wrapper)
    expect(btn.title).toBe(`Open T-1 ${grand.title}`)
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenLastCalledWith(grand.originalName, true)
    // Room again: … points back at the grandparent (the project) beside the parent pill.
    resize(260)
    expect(ellipsisBtn(wrapper).title).toBe(`Open P-1 ${project.title}`)
  })

  it('steps down while the real layout still overflows, whatever the estimate said', () => {
    const { wrapper, resize } = mount(leaf, 2000)
    // Pretend any shown ancestor crumb spills out of the bar.
    Object.defineProperty(wrapper, 'scrollWidth', {
      configurable: true,
      get: () => (segments(wrapper).some((s) => !s.hasAttribute('data-latm-crumb-hidden')) ? 999 : 0),
    })
    resize(2000)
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

  it('disconnects the observer on re-render and on unmount', () => {
    const { ctx, container, observer } = mount(leaf, 2000)
    expect(observer.targets.size).toBe(1)
    renderTaskHeader(container, ctx, leaf, { subtasksCollapsed: true, expandedSubtasks: new Set() })
    expect(observer.disconnected).toBe(true)
    const next = FakeResizeObserver.instances.find(
      (o) => !o.disconnected && [...o.targets].some((t) => t.hasAttribute('data-latm-breadcrumb-ancestors'))
    )!
    clearTaskHeaderControllers(container)
    expect(next.disconnected).toBe(true)
  })
})
