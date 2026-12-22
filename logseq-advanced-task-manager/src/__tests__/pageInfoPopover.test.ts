// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { closeAllPopovers, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { projectViewState, taskViewState } from './helpers/headerHarness'

/** RED-1: de-duplicated detail breadcrumbs and the consolidated `(i)` Page Info popover. */

const project = createProjectRecord({ numericId: 3, title: 'This is a long project name' })
const parent = createTaskRecord({ numericId: 1, title: 'Parent milestone task', project: project.originalName })
const task = createTaskRecord({
  numericId: 6,
  title: 'Clone of Task 1 with a longer title',
  project: project.originalName,
  parentTask: parent.originalName,
  createdAt: 'Dec 11th, 2026 16:20',
  editedAt: 'Dec 12th, 2026 13:40',
  statusChangedAt: 'Dec 12th, 2026 08:15',
})

function setup(entities: Array<TaskRecord | ProjectRecord> = [project, parent, task]) {
  const store = createMockStore({
    tasks: entities.filter((e): e is TaskRecord => e.entityType === 'task'),
    projects: entities.filter((e): e is ProjectRecord => e.entityType === 'project'),
  })
  return createMockUiContext({ store })
}

function mountTaskHeader(ctx = setup()) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  renderTaskHeader(container, ctx, task, taskViewState())
  return { ctx, container }
}

const crumbTexts = (row: Element) =>
  Array.from(row.querySelectorAll('.latm-breadcrumb-btn, .latm-breadcrumb-current')).map((c) => c.textContent)
const infoButton = (root: ParentNode) => root.querySelector('[data-latm-page-info-btn]') as HTMLButtonElement
const infoPopover = () => document.querySelector('[data-latm-mount="page-info-popover"]') as HTMLElement | null
/** Lets the popover arm its outside-mousedown listener (attached in a `setTimeout(0)`). */
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  closeAllPopovers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('detail breadcrumbs (RED-1)', () => {
  it('renders Projects / P-N on a Project page without repeating the title', () => {
    const ctx = setup()
    const container = document.createElement('div')
    renderProjectHeader(container, ctx, project, projectViewState())
    const row = container.querySelector('.latm-identity-row')!
    expect(crumbTexts(row)).toEqual(['Projects', 'P-3'])
    expect(row.textContent).not.toContain(project.title)
    const current = row.querySelector('.latm-breadcrumb-current .latm-ticket-pill') as HTMLElement
    expect(current.tagName).toBe('SPAN')
    // The H1 stays the title's only full display.
    expect(container.querySelector('.latm-title-row .latm-entity-title')?.textContent).toContain(project.title)
  })

  it('renders Tasks / <Project> / <Parent> / T-N on a Task page, ancestors keep their titles', () => {
    const { container } = mountTaskHeader()
    const row = container.querySelector('.latm-identity-row')!
    const entityCrumbs = Array.from(row.querySelectorAll('.latm-breadcrumb-entity'))
    expect(crumbTexts(row)).toEqual(['Tasks', `P-3${project.title}`, `T-1${parent.title}`, 'T-6'])
    expect(entityCrumbs.map((c) => c.querySelector('.latm-breadcrumb-label')?.textContent)).toEqual([
      project.title,
      parent.title,
    ])
    expect(row.querySelector('.latm-breadcrumb-current')?.textContent).toBe('T-6')
    expect(row.textContent).not.toContain(task.title)
    expect(container.querySelector('.latm-title-row .latm-entity-title')?.textContent).toContain(task.title)
  })

  it('omits the project and parent crumbs when a task has neither', () => {
    const plain = createTaskRecord({ numericId: 9, title: 'Loose task' })
    const ctx = setup([plain])
    const container = document.createElement('div')
    renderTaskHeader(container, ctx, plain, taskViewState())
    expect(crumbTexts(container.querySelector('.latm-identity-row')!)).toEqual(['Tasks', 'T-9'])
  })

  it('places (i) directly left of ••• on both headers and drops the inline timestamps row', () => {
    const { container: tc } = mountTaskHeader()
    const pc = document.createElement('div')
    renderProjectHeader(pc, setup(), project, projectViewState())
    for (const c of [tc, pc]) {
      const btn = infoButton(c)
      expect(btn.getAttribute('aria-label')).toBe('Page info')
      expect(btn.nextElementSibling?.classList.contains('latm-entity-menu-btn')).toBe(true)
      expect(btn.parentElement?.classList.contains('latm-identity-row')).toBe(true)
      expect(c.querySelector('.latm-timestamps-row')).toBeNull()
      expect(c.querySelector('[data-latm-timestamp]')).toBeNull()
    }
  })
})

describe('(i) Page Info popover (RED-1)', () => {
  it('opens an anchored popover with Created, Edited, Last changed and Clones', () => {
    const { container } = mountTaskHeader()
    const btn = infoButton(container)
    btn.click()
    const pop = infoPopover()!
    expect(pop).not.toBeNull()
    expect(isPopoverOpen(POPOVER_KEYS.pageInfo)).toBe(true)
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(pop.querySelector('.latm-page-info-title')?.textContent).toBe('Page Info')
    const labels = Array.from(pop.querySelectorAll('.latm-page-info-label')).map((l) => l.textContent)
    expect(labels).toEqual(['Created', 'Edited', 'Last changed'])
    const value = (key: string) =>
      pop.querySelector(`[data-latm-page-info="${key}"] .latm-page-info-value`) as HTMLElement
    expect(value('created').title).toBe('Created: Dec 11th, 2026 16:20')
    expect(value('edited').title).toBe('Edited: Dec 12th, 2026 13:40')
    expect(value('status-changed').title).toBe('Last changed: Dec 12th, 2026 08:15')
    expect(pop.querySelector('[data-latm-page-info="clones"]')).toBeNull()
  })

  it('shows the record as cached when it opens, not as rendered', () => {
    const { ctx, container } = mountTaskHeader()
    ctx.store.upsertLocalEntity({ ...task, editedAt: 'Dec 13th, 2026 09:00' }, false)
    infoButton(container).click()
    const edited = infoPopover()!.querySelector('[data-latm-page-info="edited"] .latm-page-info-value')
    expect(edited?.getAttribute('title')).toBe('Edited: Dec 13th, 2026 09:00')
  })

  it('moves focus into the popover, closes on Esc, and restores focus to (i)', () => {
    const { container } = mountTaskHeader()
    const btn = infoButton(container)
    btn.focus()
    btn.click()
    expect(document.activeElement).toBe(infoPopover())
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(infoPopover()).toBeNull()
    expect(isPopoverOpen(POPOVER_KEYS.pageInfo)).toBe(false)
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(btn)
  })

  it('does not leave (i) focused after a mouse click, on Esc or a second click (T-21157)', () => {
    const { container } = mountTaskHeader()
    const btn = infoButton(container)
    // The browser focuses a button on mousedown; keyboard clicks have `detail` 0.
    const mouseClick = () => {
      btn.focus()
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    }
    mouseClick()
    expect(infoPopover()).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(infoPopover()).toBeNull()
    expect(document.activeElement).toBe(document.body)

    mouseClick()
    mouseClick()
    expect(infoPopover()).toBeNull()
    expect(document.activeElement).toBe(document.body)
  })

  it('closes on outside click (not inside), leaving focus where the user clicked or un-focused', async () => {
    const { container } = mountTaskHeader()
    const btn = infoButton(container)
    btn.focus()
    btn.click()
    await tick()
    infoPopover()!.querySelector('.latm-page-info-title')!.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true })
    )
    expect(infoPopover()).not.toBeNull()
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(infoPopover()).toBeNull()
    expect(document.activeElement).not.toBe(btn)

    const other = document.createElement('button')
    document.body.appendChild(other)
    btn.click()
    await tick()
    other.focus()
    other.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(infoPopover()).toBeNull()
    expect(document.activeElement).toBe(other)
  })

  it('toggles closed when (i) is clicked again and returns focus to (i)', async () => {
    const { container } = mountTaskHeader()
    const btn = infoButton(container)
    btn.click()
    await tick()
    expect(document.activeElement).toBe(infoPopover())
    // A real re-click: its mousedown must not count as an outside click (which would reopen on click).
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(infoPopover()).not.toBeNull()
    btn.click()
    expect(infoPopover()).toBeNull()
    expect(document.activeElement).toBe(btn)
    btn.click()
    expect(infoPopover()).not.toBeNull()
  })

  it('closes on closeAllPopovers() and when another popover opens (keeping passive children open)', () => {
    const { container } = mountTaskHeader()
    infoButton(container).click()
    closeAllPopovers()
    expect(infoPopover()).toBeNull()
    expect(isPopoverOpen(POPOVER_KEYS.pageInfo)).toBe(false)

    infoButton(container).click()
    const closeStatus = vi.fn()
    registerActivePopover(POPOVER_KEYS.status, closeStatus)
    expect(infoPopover()).toBeNull()
    expect(closeStatus).not.toHaveBeenCalled()
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)

    const close = vi.fn()
    registerActivePopover('passive', close, { closeOnOtherOpen: true })
    registerActivePopover('child', vi.fn(), { parent: 'passive' })
    expect(close).not.toHaveBeenCalled()
    registerActivePopover(POPOVER_KEYS.date, vi.fn())
    expect(close).toHaveBeenCalledTimes(1)
    expect(isPopoverOpen('passive')).toBe(false)
  })

  it('is replaced by the ••• menu', () => {
    const { container } = mountTaskHeader()
    infoButton(container).click()
    ;(container.querySelector('.latm-entity-menu-btn') as HTMLButtonElement).click()
    expect(infoPopover()).toBeNull()
    expect(document.querySelector('[data-latm-mount="entity-context-menu"]')).not.toBeNull()
  })

  it('never outlives its button: a header re-render closes it', () => {
    const { ctx, container } = mountTaskHeader()
    infoButton(container).click()
    renderTaskHeader(container, ctx, task, taskViewState())
    expect(infoPopover()).toBeNull()
    expect(isPopoverOpen(POPOVER_KEYS.pageInfo)).toBe(false)
  })

  it('works the same on Project headers', () => {
    const ctx = setup()
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, project, projectViewState())
    infoButton(container).click()
    expect(infoPopover()?.querySelectorAll('[data-latm-page-info]')).toHaveLength(3)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(infoPopover()).toBeNull()
  })
})
