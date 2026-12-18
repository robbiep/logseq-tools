// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cloneTitle } from '../data/mutations'
import { isReservedPropertyKey } from '../model/customProperties'
import { block1RecordFields, parseBlock1PropertyFields } from '../model/properties'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

/** Clone source (U-19): `Clone of` titles, `clones::` parsing and the Page Info `Clones` row (RED-1). */

const makeTask = (numericId: number, title: string, extra: Partial<TaskRecord> = {}) =>
  createTaskRecord({ numericId, title, ...extra })
const makeProject = (numericId: number, title: string, extra: Partial<ProjectRecord> = {}) =>
  createProjectRecord({ numericId, title, ...extra })

const taskViewState = () => ({ subtasksCollapsed: true, expandedSubtasks: new Set<string>() })
const projectViewState = (): ProjectViewState => ({
  search: '',
  groupBy: 'none',
  sortBy: 'edited',
  sortDir: 'desc',
  showCompleted: true,
  collapsedGroups: new Set(),
  expandedSubtasks: new Set(),
})

function setupStore(entities: Array<TaskRecord | ProjectRecord>) {
  const store = createMockStore({
    tasks: entities.filter((e): e is TaskRecord => e.entityType === 'task'),
    projects: entities.filter((e): e is ProjectRecord => e.entityType === 'project'),
  })
  return createMockUiContext({ store })
}

describe('clone naming and clones:: parsing (U-19)', () => {
  it('prefixes clone titles with "Clone of"', () => {
    expect(cloneTitle('Ship it')).toBe('Clone of Ship it')
  })

  it('parses clones:: from Block 1, falling back to page properties only when Block 1 was not read', () => {
    const parseClonesValue = (content: string | null | undefined, fallback?: Record<string, unknown> | null) =>
      parseBlock1PropertyFields(content, fallback).clones
    expect(parseClonesValue('status:: Todo\nclones:: [[Tasks/(T-1) Alpha]]')).toBe('Tasks/(T-1) Alpha')
    expect(parseClonesValue('status:: Todo')).toBeNull()
    // Prose Block 1: no properties block, no source.
    expect(parseClonesValue('just a note clones:: [[X]]')).toBeNull()
    expect(parseClonesValue(null, { clones: '[[Projects/(P-2) Beta]]' })).toBe('Projects/(P-2) Beta')
    expect(parseClonesValue(null, { clones: ['Projects/(P-2) Beta'] })).toBe('Projects/(P-2) Beta')
    expect(parseClonesValue(undefined, null)).toBeNull()
  })

  it('keeps clones out of custom properties and in the Block 1 record fields', () => {
    expect(isReservedPropertyKey('clones')).toBe(true)
    const fields = block1RecordFields('status:: Todo\nclones:: [[Tasks/(T-1) Alpha]]\nowner:: Ada')
    expect(fields.clones).toBe('Tasks/(T-1) Alpha')
    expect(fields.customProperties).toEqual({ owner: 'Ada' })
    expect(block1RecordFields('status:: Todo').clones).toBeNull()
  })
})

/** Opens the header's (i) Page Info popover and returns it. */
function openPageInfo(container: HTMLElement): HTMLElement {
  ;(container.querySelector('[data-latm-page-info-btn]') as HTMLButtonElement).click()
  return document.querySelector('[data-latm-mount="page-info-popover"]') as HTMLElement
}

describe('Page Info Clones row (U-19, RED-1)', () => {
  afterEach(() => {
    closeAllPopovers()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('shows Clones: [T-1] after Last changed on a cloned task and opens the source', () => {
    const source = makeTask(1, 'Alpha with a long title')
    const clone = makeTask(2, 'Clone of Alpha with a long title', {
      createdAt: 'Nov 26th, 2026 10:00',
      editedAt: 'Nov 26th, 2026 10:00',
      statusChangedAt: 'Nov 26th, 2026 10:00',
      clones: source.originalName,
    })
    const ctx = setupStore([source, clone])
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, clone, taskViewState())

    // Clones appears nowhere in the header itself.
    expect(container.textContent).not.toContain('Clones')
    expect(container.querySelector('.latm-timestamps-row')).toBeNull()

    const pop = openPageInfo(container)
    const rows = Array.from(pop.querySelectorAll('[data-latm-page-info]')).map((r) =>
      r.getAttribute('data-latm-page-info')
    )
    expect(rows).toEqual(['created', 'edited', 'status-changed', 'clones'])

    const item = pop.querySelector('[data-latm-page-info="clones"]')!
    expect(item.textContent).toBe('ClonesT-1')
    const pill = item.querySelector('button.latm-ticket-pill') as HTMLButtonElement
    expect(pill.textContent).toBe('T-1')
    expect(pill.textContent).not.toContain('Alpha')

    pill.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenCalledWith(source.originalName, true)
    // Following the link closes the popover.
    expect(document.querySelector('[data-latm-mount="page-info-popover"]')).toBeNull()
  })

  it('shows the Clones pill for a cloned project, even without timestamps', () => {
    const source = makeProject(1, 'Launch')
    const clone = makeProject(2, 'Clone of Launch', { clones: source.originalName })
    const ctx = setupStore([source, clone])
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, clone, projectViewState())

    const item = openPageInfo(container).querySelector('[data-latm-page-info="clones"]')!
    expect(item.querySelector('.latm-ticket-pill')?.textContent).toBe('P-1')
    ;(item.querySelector('button') as HTMLButtonElement).click()
    expect(ctx.openPage).toHaveBeenCalledWith(source.originalName, false)
  })

  it('follows a stale (pre-rename) source name to the live page', () => {
    const source = makeTask(1, 'Renamed')
    const clone = makeTask(2, 'Clone of Old', { clones: 'Tasks/(T-1) Old' })
    const ctx = setupStore([source, clone])
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, clone, taskViewState())
    ;(openPageInfo(container).querySelector('[data-latm-page-info="clones"] button') as HTMLButtonElement).click()
    expect(ctx.openPage).toHaveBeenCalledWith(source.originalName, false)
  })

  it('shows a non-clickable pill when the source no longer exists', () => {
    const clone = makeTask(2, 'Clone of Gone', { clones: 'Tasks/(T-9) Gone' })
    const ctx = setupStore([clone])
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, clone, taskViewState())
    const item = openPageInfo(container).querySelector('[data-latm-page-info="clones"]')!
    const pill = item.querySelector('.latm-ticket-pill') as HTMLElement
    expect(pill.tagName).toBe('SPAN')
    expect(pill.textContent).toBe('T-9')
    expect(item.querySelector('button')).toBeNull()
  })

  it('shows a muted None for tasks and projects without clones::', () => {
    const task = makeTask(1, 'Plain', { createdAt: 'Nov 26th, 2026 10:00' })
    const project = makeProject(1, 'Plain', { createdAt: 'Nov 26th, 2026 10:00' })
    const ctx = setupStore([task, project])
    const tc = document.createElement('div')
    const pc = document.createElement('div')
    document.body.append(tc, pc)
    renderTaskHeader(tc, ctx, task, taskViewState())
    renderProjectHeader(pc, ctx, project, projectViewState())
    for (const c of [tc, pc]) {
      expect(c.textContent).not.toContain('Clones')
      const item = openPageInfo(c).querySelector('[data-latm-page-info="clones"]')!
      expect(item.querySelector('.latm-ticket-pill')).toBeNull()
      const none = item.querySelector('.latm-page-info-empty') as HTMLElement
      expect(none.textContent).toBe('None')
      closeAllPopovers()
    }
  })
})
