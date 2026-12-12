// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskManagerStore } from '../data/store'
import { cloneTitle } from '../data/mutations'
import { isReservedPropertyKey } from '../model/customProperties'
import { block1RecordFields, parseClonesValue } from '../model/properties'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { renderProjectHeader, type ProjectViewState } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockUiContext } from './helpers/factories'

/** Clone source (U-19): `Clone of` titles, `clones::` parsing and the header `Clones:` pill. */

function makeTask(id: number, title: string, extra: Partial<TaskRecord> = {}): TaskRecord {
  const originalName = `Tasks/(T-${id}) ${title}`
  return {
    entityType: 'task',
    order: null,
    uuid: `uuid-t-${id}`,
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `T-${id}`,
    numericId: id,
    title,
    status: 'TODO',
    project: null,
    priority: null,
    scheduled: null,
    due: null,
    parentTask: null,
    labels: [],
    rawBlock1Content: 'status:: TODO',
    hasPropertiesBlock: true,
    statusHistory: [],
    customProperties: {},
    ...extra,
  }
}

function makeProject(id: number, title: string, extra: Partial<ProjectRecord> = {}): ProjectRecord {
  const originalName = `Projects/(P-${id}) ${title}`
  return {
    entityType: 'project',
    uuid: `uuid-p-${id}`,
    originalName,
    lowerName: originalName.toLowerCase(),
    ticketId: `P-${id}`,
    numericId: id,
    title,
    status: 'Active',
    priority: null,
    startDate: null,
    targetDate: null,
    labels: [],
    order: null,
    rawBlock1Content: 'status:: Active',
    hasPropertiesBlock: true,
    statusHistory: [],
    customProperties: {},
    ...extra,
  }
}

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
  const store = new TaskManagerStore()
  store.updateSettings({ ...DEFAULT_SETTINGS })
  for (const e of entities) store.upsertLocalEntity(e, false)
  return createMockUiContext({ store })
}

describe('clone naming and clones:: parsing (U-19)', () => {
  it('prefixes clone titles with "Clone of"', () => {
    expect(cloneTitle('Ship it')).toBe('Clone of Ship it')
  })

  it('parses clones:: from Block 1, falling back to page properties only when Block 1 was not read', () => {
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

describe('header Clones: pill (U-19)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('renders Clones: [T-1] after Status changed on a cloned task and opens the source', () => {
    const source = makeTask(1, 'Alpha with a long title')
    const clone = makeTask(2, 'Clone of Alpha with a long title', {
      createdAt: 'Nov 26th, 2026 10:00',
      editedAt: 'Nov 26th, 2026 10:00',
      statusChangedAt: 'Nov 26th, 2026 10:00',
      clones: source.originalName,
    })
    const ctx = setupStore([source, clone])
    const container = document.createElement('div')
    renderTaskHeader(container, ctx, clone, { subtasksCollapsed: true, expandedSubtasks: new Set() })

    const row = container.querySelector('.latm-timestamps-row')!
    const items = Array.from(row.children).map((c) => c.getAttribute('data-latm-timestamp'))
    expect(items).toEqual(['created', 'edited', 'status-changed', 'clones'])

    const item = row.querySelector('[data-latm-timestamp="clones"]')!
    expect(item.textContent).toBe('Clones: T-1')
    const pill = item.querySelector('button.latm-ticket-pill') as HTMLButtonElement
    expect(pill.textContent).toBe('T-1')
    expect(pill.textContent).not.toContain('Alpha')

    pill.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(ctx.openPage).toHaveBeenCalledWith(source.originalName, true)
  })

  it('renders the Clones: pill on a cloned project, even without timestamps', () => {
    const source = makeProject(1, 'Launch')
    const clone = makeProject(2, 'Clone of Launch', { clones: source.originalName })
    const ctx = setupStore([source, clone])
    const container = document.createElement('div')
    renderProjectHeader(container, ctx, clone, projectViewState())

    const item = container.querySelector('.latm-timestamps-row [data-latm-timestamp="clones"]')!
    expect(item.textContent).toBe('Clones: P-1')
    ;(item.querySelector('button') as HTMLButtonElement).click()
    expect(ctx.openPage).toHaveBeenCalledWith(source.originalName, false)
  })

  it('follows a stale (pre-rename) source name to the live page', () => {
    const source = makeTask(1, 'Renamed')
    const clone = makeTask(2, 'Clone of Old', { clones: 'Tasks/(T-1) Old' })
    const ctx = setupStore([source, clone])
    const container = document.createElement('div')
    renderTaskHeader(container, ctx, clone, { subtasksCollapsed: true, expandedSubtasks: new Set() })
    ;(container.querySelector('[data-latm-timestamp="clones"] button') as HTMLButtonElement).click()
    expect(ctx.openPage).toHaveBeenCalledWith(source.originalName, false)
  })

  it('shows a non-clickable pill when the source no longer exists', () => {
    const clone = makeTask(2, 'Clone of Gone', { clones: 'Tasks/(T-9) Gone' })
    const ctx = setupStore([clone])
    const container = document.createElement('div')
    renderTaskHeader(container, ctx, clone, { subtasksCollapsed: true, expandedSubtasks: new Set() })
    const item = container.querySelector('[data-latm-timestamp="clones"]')!
    expect(item.textContent).toBe('Clones: T-9')
    expect(item.querySelector('button')).toBeNull()
  })

  it('renders no Clones: item for tasks and projects without clones::', () => {
    const task = makeTask(1, 'Plain', { createdAt: 'Nov 26th, 2026 10:00' })
    const project = makeProject(1, 'Plain', { createdAt: 'Nov 26th, 2026 10:00' })
    const ctx = setupStore([task, project])
    const tc = document.createElement('div')
    renderTaskHeader(tc, ctx, task, { subtasksCollapsed: true, expandedSubtasks: new Set() })
    const pc = document.createElement('div')
    renderProjectHeader(pc, ctx, project, projectViewState())
    for (const c of [tc, pc]) {
      expect(c.querySelector('.latm-timestamps-row')).not.toBeNull()
      expect(c.querySelector('[data-latm-timestamp="clones"]')).toBeNull()
      expect(c.textContent).not.toContain('Clones:')
    }
  })
})
