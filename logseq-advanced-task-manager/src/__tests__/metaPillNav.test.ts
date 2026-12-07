import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { journalPageNameForDate } from '../model/dates'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

describe('journalPageNameForDate', () => {
  it('drops the time part', () => {
    expect(journalPageNameForDate('Dec 4th, 2025 10:33', 'MMM do, yyyy')).toBe('Dec 4th, 2025')
  })
  it('re-formats a stored date into the graph format', () => {
    expect(journalPageNameForDate('[[2025-12-04]]', 'MMM do, yyyy')).toBe('Dec 4th, 2025')
    expect(journalPageNameForDate('[[Dec 4th, 2025]]', 'yyyy/MM/dd')).toBe('2025/12/04')
  })
  it('returns null for empty or unparseable values', () => {
    expect(journalPageNameForDate(null, 'MMM do, yyyy')).toBeNull()
    expect(journalPageNameForDate('not a date', 'MMM do, yyyy')).toBeNull()
  })
})

describe('header meta pills (F1.6)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    closeActiveStatusPopover()
  })

  const uiState = () => ({ subtasksCollapsed: true, expandedSubtasks: new Set<string>() })

  function mountTask(overrides: Parameters<typeof createTaskRecord>[0]) {
    const project = createProjectRecord({ numericId: 2, title: 'Alpha' })
    const task = createTaskRecord({ numericId: 1, title: 'Ship', ...overrides })
    const store = createMockStore({ tasks: [task], projects: [project], dateFormat: 'MMM do, yyyy' })
    const ctx = createMockUiContext({ store })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, task, uiState())
    return { ctx, container, project }
  }

  const pillWith = (root: ParentNode, text: string) =>
    Array.from(root.querySelectorAll<HTMLElement>('.latm-meta-pill')).find((el) =>
      el.textContent?.includes(text)
    )!

  it('navigates from a set project / date and edits via the pencil', () => {
    const project = createProjectRecord({ numericId: 2, title: 'Alpha' })
    const { ctx, container } = mountTask({
      project: project.originalName,
      due: '[[2025-12-04]]',
    })

    const projPill = pillWith(container, 'Alpha')
    projPill.querySelector<HTMLElement>('.latm-meta-pill-link')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith(project.originalName, false)
    expect(document.querySelector('.latm-popover')).toBeNull()

    const duePill = pillWith(container, 'Due:')
    duePill.querySelector<HTMLElement>('.latm-meta-pill-link')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Dec 4th, 2025', false)

    duePill.querySelector<HTMLElement>('.latm-meta-pill-edit-btn')!.click()
    expect(ctx.openPage).toHaveBeenCalledTimes(2)
    expect(document.body.querySelector('[class*="latm-date"], [class*="latm-popover"]')).not.toBeNull()
  })

  it('keeps unset values (and Status/Priority without a Hub) as plain edit buttons', () => {
    const { container } = mountTask({})
    for (const text of ['No Project', 'Priority', 'Scheduled', 'Due Date']) {
      const pill = pillWith(container, text)
      expect(pill.tagName).toBe('BUTTON')
      expect(pill.querySelector('.latm-meta-pill-edit-btn')).toBeNull()
    }
    expect(container.querySelectorAll('.latm-meta-pill-nav')).toHaveLength(0)
  })

  it('label chips route to the label page', () => {
    const { ctx, container } = mountTask({ labels: ['backend'] })
    container.querySelector<HTMLElement>('.latm-label-chip')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('backend', false)
  })

  it('project header dates route to the journal page', () => {
    const project = createProjectRecord({ numericId: 3, startDate: 'Dec 4th, 2025 10:33' })
    const store = createMockStore({ projects: [project], dateFormat: 'MMM do, yyyy' })
    const ctx = createMockUiContext({ store })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, project, {} as never)
    pillWith(container, 'Start:').querySelector<HTMLElement>('.latm-meta-pill-link')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Dec 4th, 2025', false)
  })
})
