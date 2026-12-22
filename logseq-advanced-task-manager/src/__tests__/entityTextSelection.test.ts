// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef } from '../model/types'
import { STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import { clearEntityHeaderControllers } from '../ui/entityHeaderShell'
import { releaseEntityRail, renderEntityRail } from '../ui/entityRail'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'
import { projectViewState, taskViewState } from './helpers/headerHarness'

/** U-71: no accidental text highlighting on Task / Project pages (header card, rail, Page Info). */

const DEFS: CustomPropertyDef[] = [{ key: 'site', label: 'Site', type: 'link', appliesTo: 'both' }]
const customProperties = { site: 'https://example.com' }

const project = createProjectRecord({
  numericId: 1,
  title: 'Launch [[Page]]',
  propsExpanded: true,
  tasksExpanded: true,
  customProperties,
})
const source = createTaskRecord({ numericId: 1, title: 'Source' })
const task = createTaskRecord({
  numericId: 2,
  title: 'Alpha [[Page]]',
  project: project.originalName,
  clones: source.originalName,
  propsExpanded: true,
  tasksExpanded: true,
  customProperties,
})
const subtask = createTaskRecord({
  numericId: 3,
  title: 'Child',
  project: project.originalName,
  parentTask: task.originalName,
})

function mouseDown(target: Element, init: MouseEventInit = {}): MouseEvent {
  const e = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ...init })
  target.dispatchEvent(e)
  return e
}
const shiftDown = (target: Element) => mouseDown(target, { shiftKey: true })
const shiftClick = (target: Element) => {
  const down = shiftDown(target)
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
  return down
}

describe('Task / Project page text selection (U-71)', () => {
  let ctx: UiContext
  let header: HTMLElement
  let rail: HTMLElement

  beforeEach(() => {
    const style = document.createElement('style')
    style.textContent = STYLES
    document.head.appendChild(style)
    header = document.createElement('div')
    header.setAttribute('data-latm-mount', 'task-header')
    rail = document.createElement('aside')
    rail.setAttribute('data-latm-mount', 'entity-rail')
    document.body.append(header, rail)
    ctx = createMockUiContext({
      store: createMockStore({
        tasks: [source, task, subtask],
        projects: [project],
        settings: { customProperties: DEFS },
      }),
    })
  })

  afterEach(() => {
    clearEntityHeaderControllers(header)
    releaseEntityRail(rail)
    closeAllPopovers()
    vi.restoreAllMocks()
    document.head.innerHTML = ''
    document.body.innerHTML = ''
  })

  const render = {
    task: () => renderTaskHeader(header, ctx, task, taskViewState()),
    project: () => renderProjectHeader(header, ctx, project, projectViewState()),
  }
  const renderRail = () => renderEntityRail(rail, ctx, task, {})
  const find = (root: ParentNode, selector: string) => {
    const el = root.querySelector<HTMLElement>(selector)
    if (!el) throw new Error(`Not rendered: ${selector}`)
    return el
  }
  const openTitleEditor = () => {
    find(header, 'h1.latm-entity-title').click()
    const input = find(header, 'textarea.latm-entity-title-input') as HTMLTextAreaElement
    expect(document.activeElement).toBe(input)
    return input
  }

  describe.each(['task', 'project'] as const)('%s header card', (kind) => {
    beforeEach(() => render[kind]())

    it.each([
      ['breadcrumb', '.latm-breadcrumb-btn'],
      ['ticket pill', '.latm-breadcrumb-current .latm-ticket-pill'],
      ['title', 'h1.latm-entity-title'],
      ['title wiki-link', '.latm-title-page-link'],
      ['Properties table label', '[data-latm-cprop-row="site"] .latm-props-label'],
      ['URL property link', 'a.latm-cprop-link'],
      ['Tasks section header', '.latm-tasks-section-header'],
      ['Tasks section row', '.latm-task-row-left'],
    ])('cancels Shift+mousedown on the %s', (_name, selector) => {
      expect(shiftDown(find(header, selector)).defaultPrevented).toBe(true)
    })

    it('leaves the title editor alone, and blurs it on Shift+mousedown elsewhere so it commits', () => {
      const input = openTitleEditor()
      expect(shiftDown(input).defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(input)
      input.value = 'Renamed'
      shiftDown(find(header, '.latm-tasks-section-header'))
      expect(ctx.mutations.renameEntity).toHaveBeenCalledTimes(1)
    })

    it('turns selection off in CSS everywhere but text fields', () => {
      openTitleEditor()
      const card = find(header, '.latm-entity-header')
      expect(getComputedStyle(card).userSelect).toBe('none')
      // No descendant opts back in, except text fields.
      const selectable = Array.from(card.querySelectorAll('*')).filter(
        (el) => getComputedStyle(el).userSelect === 'text'
      )
      expect(selectable).toContain(document.activeElement)
      expect(selectable.filter((el) => !el.matches('input, textarea'))).toEqual([])
    })

    it('stops guarding a card once it is re-rendered or torn down', () => {
      const first = find(header, '.latm-entity-header')
      render[kind]()
      const second = find(header, '.latm-entity-header')
      expect(second).not.toBe(first)
      expect(shiftDown(first).defaultPrevented).toBe(false)
      expect(shiftDown(second).defaultPrevented).toBe(true)
      clearEntityHeaderControllers(header)
      expect(shiftDown(second).defaultPrevented).toBe(false)
    })
  })

  it('guards the collapsed pills', () => {
    renderTaskHeader(header, ctx, { ...task, propsExpanded: false }, taskViewState())
    expect(shiftDown(find(header, '[data-latm-header-pill="status"]')).defaultPrevented).toBe(true)
  })

  it('still opens breadcrumbs and title wiki-links in the right sidebar on Shift+Click', () => {
    render.task()
    expect(shiftClick(find(header, '.latm-title-page-link')).defaultPrevented).toBe(true)
    expect(ctx.openPage).toHaveBeenLastCalledWith('Page', true)
  })

  it('leaves native page blocks alone', () => {
    render.task()
    renderRail()
    const block = document.createElement('div')
    document.body.appendChild(block)
    expect(shiftDown(block).defaultPrevented).toBe(false)
    expect(getComputedStyle(block).userSelect).not.toBe('none')
  })

  describe('side panel rail', () => {
    beforeEach(renderRail)

    it('guards its properties, details and own blank space, with selection off in CSS', () => {
      for (const el of [
        rail,
        find(rail, '.latm-rail-heading'),
        find(rail, 'a.latm-cprop-link'),
        find(rail, '.latm-page-info-value'),
      ]) {
        expect(shiftDown(el).defaultPrevented).toBe(true)
        expect(getComputedStyle(el).userSelect).not.toBe('text')
      }
      expect(getComputedStyle(rail).userSelect).toBe('none')
    })

    it('opens the clone source in the right sidebar on Shift+Click', () => {
      expect(shiftClick(find(rail, '[data-latm-page-info="clones"] button')).defaultPrevented).toBe(true)
      expect(ctx.openPage).toHaveBeenLastCalledWith(source.originalName, true)
    })

    it('commits a title edit open in the header card on Shift+mousedown', () => {
      render.task()
      openTitleEditor().value = 'Renamed'
      shiftDown(find(rail, '.latm-rail-heading'))
      expect(ctx.mutations.renameEntity).toHaveBeenCalledTimes(1)
    })

    it('holds one guard across re-renders and none after release', () => {
      const add = vi.spyOn(rail, 'addEventListener')
      const remove = vi.spyOn(rail, 'removeEventListener')
      renderRail()
      renderRail()
      const count = (spy: typeof add | typeof remove) => spy.mock.calls.filter(([type]) => type === 'mousedown').length
      expect(count(add)).toBe(2)
      expect(count(remove)).toBe(2)
      expect(shiftDown(rail).defaultPrevented).toBe(true)
      releaseEntityRail(rail)
      expect(shiftDown(rail).defaultPrevented).toBe(false)
    })
  })

  it('guards the Page Info popover, whose clone source still opens in the right sidebar', () => {
    render.task()
    find(header, '[data-latm-page-info-btn]').click()
    const pop = find(document, '[data-latm-mount="page-info-popover"]')
    expect(getComputedStyle(pop).userSelect).toBe('none')
    expect(shiftDown(find(pop, '.latm-page-info-value')).defaultPrevented).toBe(true)
    expect(shiftClick(find(pop, '[data-latm-page-info="clones"] button')).defaultPrevented).toBe(true)
    expect(ctx.openPage).toHaveBeenLastCalledWith(source.originalName, true)
    expect(shiftDown(pop).defaultPrevented).toBe(false)
  })
})
