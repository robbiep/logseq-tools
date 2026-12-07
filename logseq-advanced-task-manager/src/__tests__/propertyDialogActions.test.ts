import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeActiveDatePicker } from '../ui/datePicker'
import { closeActivePicker, openPriorityPicker } from '../ui/pickers'
import { renderProjectHeader } from '../ui/projectHeader'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import { renderTaskHeader } from '../ui/taskHeader'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

describe('header property dialogs: filter + open buttons (F1.6)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    closeActiveStatusPopover()
    closeActiveDatePicker()
  })

  const pill = (root: ParentNode, text: string) =>
    Array.from(root.querySelectorAll<HTMLElement>('.latm-meta-pill')).find((el) =>
      el.textContent?.includes(text)
    )!
  const action = (kind: 'filter' | 'open', root: ParentNode = document) =>
    root.querySelector<HTMLElement>(`[data-latm-prop-action="${kind}"]`)

  function mountTask(overrides: Parameters<typeof createTaskRecord>[0]) {
    const project = createProjectRecord({ numericId: 2, title: 'Alpha' })
    const task = createTaskRecord({ numericId: 1, title: 'Ship', ...overrides })
    const store = createMockStore({ tasks: [task], projects: [project], dateFormat: 'MMM do, yyyy' })
    const openHubTempView = vi.fn()
    const ctx = createMockUiContext({ store, openHubTempView })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, task, { subtasksCollapsed: true, expandedSubtasks: new Set() })
    return { ctx, container, project, openHubTempView }
  }

  it('status dialog: filter opens the temp view, arrow opens the status page', () => {
    const { ctx, container, openHubTempView } = mountTask({ status: 'In Progress' })
    pill(container, 'In Progress').click()
    // Current value row: under the title, holds the buttons, no checkmark.
    const current = document.querySelector<HTMLElement>('[data-latm-prop-current]')!
    expect(current.textContent).toBe('In Progress')
    expect(action('filter', current)).not.toBeNull()
    expect(action('open', current)).not.toBeNull()
    expect(current.querySelector('.latm-popover-item-check')).toBeNull()
    // The option list below still marks the selected option.
    const selected = document.querySelector<HTMLElement>('[data-status-name="In Progress"]')!
    expect(selected.querySelector('.latm-popover-item-check')).not.toBeNull()
    action('filter')!.click()
    expect(openHubTempView).toHaveBeenCalledWith({
      pane: 'tasks',
      property: 'status',
      value: 'In Progress',
    })
    expect(document.querySelector('[data-status-name]')).toBeNull()

    pill(container, 'In Progress').click()
    action('open')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('In Progress', false)
  })

  it('project dialog filters by ticket ID and opens the project page', () => {
    const { ctx, container, project, openHubTempView } = mountTask({
      project: createProjectRecord({ numericId: 2, title: 'Alpha' }).originalName,
    })
    pill(container, 'Alpha').click()
    expect(document.querySelector('[data-latm-prop-current]')!.textContent).toBe('P-2 Alpha')
    action('filter')!.click()
    expect(openHubTempView).toHaveBeenCalledWith({
      pane: 'tasks',
      property: 'project',
      value: 'P-2',
      display: 'P-2 Alpha',
    })
    pill(container, 'Alpha').click()
    action('open')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith(project.originalName, false)
  })

  it('date dialog: preview row shows the journal link with an arrow to its page', () => {
    const { ctx, container } = mountTask({ due: '[[Dec 4th, 2025]]' })
    pill(container, 'Due:').click()
    expect(document.querySelector('.latm-prop-actions-bar')).toBeNull()
    const row = document.querySelector<HTMLElement>('.latm-dp-preview-row')!
    expect(row.querySelector('.latm-dp-preview')!.textContent).toBe('[[Dec 4th, 2025]]')
    expect(action('filter')).toBeNull()
    action('open', row)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Dec 4th, 2025', false)
  })

  it('date dialog arrow follows the typed date and hides when it does not parse', () => {
    const { ctx, container } = mountTask({ due: '[[2025-12-04]]' })
    pill(container, 'Due:').click()
    const input = document.querySelector<HTMLInputElement>('.latm-dp-input')!
    input.value = 'Jan 2, 2026'
    input.dispatchEvent(new Event('input'))
    action('open')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Jan 2nd, 2026', false)

    pill(container, 'Due:').click()
    const input2 = document.querySelector<HTMLInputElement>('.latm-dp-input')!
    input2.value = 'gibberish'
    input2.dispatchEvent(new Event('input'))
    expect(action('open')!.closest<HTMLElement>('.latm-prop-actions')!.hidden).toBe(true)
  })

  it('labels dialog has filter/open buttons on selected labels only', () => {
    const { ctx, container, openHubTempView } = mountTask({ labels: ['QA'] })
    ;(ctx.store.allLabels as Set<string>).add('Security')
    container.querySelector<HTMLElement>('.latm-label-chip')!.click()
    const rows = document.querySelectorAll<HTMLElement>('.latm-popover-item-row')
    expect(rows).toHaveLength(1)
    const row = rows[0]
    const security = Array.from(document.querySelectorAll<HTMLElement>('.latm-popover-item')).find(
      (el) => el.textContent?.includes('Security')
    )!
    expect(security.closest('.latm-popover-item-row')).toBeNull()
    expect(row.textContent).toContain('QA')
    action('filter', row)!.click()
    expect(openHubTempView).toHaveBeenCalledWith({ pane: 'tasks', property: 'label', value: 'QA' })

    container.querySelector<HTMLElement>('.latm-label-chip')!.click()
    action('open', document.querySelector('.latm-popover-item-row')!)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('QA', false)
  })

  it('labels button: `+` when empty, colored chips inside when set', () => {
    const empty = mountTask({}).container
    const emptyBtn = pill(empty, '+')
    expect(emptyBtn.querySelector('.latm-label-chip')).toBeNull()
    document.body.innerHTML = ''
    const { container } = mountTask({ labels: ['QA', 'Security'] })
    const btn = container.querySelector<HTMLElement>('.latm-meta-pill-labels')!
    expect(btn.tagName).toBe('BUTTON')
    expect(btn.textContent).toBe('QASecurity')
    const chips = btn.querySelectorAll<HTMLElement>('.latm-label-chip')
    expect(chips).toHaveLength(2)
    expect(chips[0].style.color).not.toBe('')
    btn.click()
    expect(document.querySelector('[aria-label="Select labels"]')).not.toBeNull()
  })

  it('unset values open a dialog without action buttons', () => {
    const { container } = mountTask({})
    pill(container, 'Due Date').click()
    expect(action('open')!.closest<HTMLElement>('.latm-prop-actions')!.hidden).toBe(true)
    closeActiveDatePicker()
    for (const text of ['No Project', 'Priority']) {
      pill(container, text).click()
      expect(action('filter')).toBeNull()
      expect(action('open')).toBeNull()
      closeActivePicker()
      closeActiveDatePicker()
    }
  })

  it('pickers opened without actions are unchanged', () => {
    openPriorityPicker(document, { top: 0, left: 0 }, 'High', () => {})
    expect(document.querySelector('.latm-prop-actions')).toBeNull()
    expect(document.querySelector('.latm-popover-header')?.textContent).toBe('Priority')
  })

  it('project header priority filters the Projects pane', () => {
    const project = createProjectRecord({ numericId: 3, priority: 'High' })
    const store = createMockStore({ projects: [project] })
    const openHubTempView = vi.fn()
    const ctx = createMockUiContext({ store, openHubTempView })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderProjectHeader(container, ctx, project, {} as never)
    pill(container, 'High').click()
    action('filter')!.click()
    expect(openHubTempView).toHaveBeenCalledWith({
      pane: 'projects',
      property: 'priority',
      value: 'High',
    })
  })
})
