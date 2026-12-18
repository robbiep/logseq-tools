import type { CustomPropertyDef } from '../model/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeActiveDatePicker } from '../ui/datePicker'
import { createUiIcon } from '../ui/icons'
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

  it('date dialog: the input row holds the input, an arrow to the journal page, then × (U-78)', () => {
    const { ctx, container } = mountTask({ due: '[[Dec 4th, 2025]]' })
    pill(container, 'Dec 4').click()
    expect(document.querySelector('.latm-prop-actions-bar')).toBeNull()
    const row = document.querySelector<HTMLElement>('.latm-dp-input-wrap')!
    const input = row.querySelector<HTMLElement>('.latm-dp-input')!
    const arrow = action('open', row)!.closest<HTMLElement>('.latm-prop-actions')!
    const x = row.querySelector<HTMLElement>('[data-latm-date-clear]')!
    expect([...row.children]).toEqual([input, arrow, x])
    // Same close-icon remove button as the option picker's Selected rows.
    expect(x.classList.contains('latm-prop-action-btn')).toBe(true)
    expect(x.classList.contains('latm-labels-remove-btn')).toBe(true)
    expect(x.classList.contains('latm-cprop-option-remove')).toBe(false)
    expect(x.textContent).toBe('')
    expect(x.innerHTML).toBe(createUiIcon(document, 'close', 12).outerHTML)
    expect(x.hidden).toBe(false)
    expect(x.getAttribute('aria-label')).toBe('Remove Dec 4th, 2025')
    expect(x.title).toBe('Remove Dec 4th, 2025')
    expect(x.classList.contains('latm-text-danger')).toBe(false)
    expect(document.querySelector('.latm-dp-preview')).toBeNull()
    expect(action('filter')).toBeNull()
    action('open', row)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Dec 4th, 2025', false)
  })

  it('date dialog: × clears the date and keeps the picker open (U-52)', () => {
    const { ctx, container } = mountTask({ due: '[[Dec 4th, 2025]]' })
    pill(container, 'Dec 4').click()
    document.querySelector<HTMLElement>('.latm-dp-input-wrap [data-latm-date-clear]')!.click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith(expect.anything(), { due: null })
    expect(document.querySelector('.latm-date-popover')).not.toBeNull()
    expect(document.querySelector<HTMLInputElement>('.latm-dp-input')!.value).toBe('')
    expect(document.querySelector('.latm-dp-selected')).toBeNull()
    expect(action('open')!.closest<HTMLElement>('.latm-prop-actions')!.hidden).toBe(true)
  })

  it('date dialog arrow hides once the user types a new date', () => {
    const { container } = mountTask({ due: '[[2025-12-04]]' })
    pill(container, 'Dec 4').click()
    const group = () => action('open')!.closest<HTMLElement>('.latm-prop-actions')!
    expect(group().hidden).toBe(false)
    const input = document.querySelector<HTMLInputElement>('.latm-dp-input')!
    input.value = 'Jan 2, 2026'
    input.dispatchEvent(new Event('input'))
    expect(group().hidden).toBe(true)
  })

  it('labels dialog has filter/open buttons on selected labels only', () => {
    const { ctx, container, openHubTempView } = mountTask({ labels: ['QA'] })
    ;(ctx.store.allLabels as Set<string>).add('Security')
    container.querySelector<HTMLElement>('.latm-label-chip')!.click()
    const rows = document.querySelectorAll<HTMLElement>('.latm-labels-selected-row')
    expect(rows).toHaveLength(1)
    const row = rows[0]
    const security = Array.from(document.querySelectorAll<HTMLElement>('.latm-popover-item')).find(
      (el) => el.textContent?.includes('Security')
    )!
    expect(security.closest('.latm-labels-selected-row')).toBeNull()
    expect(row.textContent).toContain('QA')
    action('filter', row)!.click()
    expect(openHubTempView).toHaveBeenCalledWith({ pane: 'tasks', property: 'label', value: 'QA' })

    container.querySelector<HTMLElement>('.latm-label-chip')!.click()
    action('open', document.querySelector('.latm-labels-selected-row')!)!.click()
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
    pill(container, 'Dates').click()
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

describe('custom property dialogs: filter + open buttons (F1.6 × F1.2)', () => {
  const DEFS: CustomPropertyDef[] = [
    { key: 'phase', label: 'Phase', type: 'select', appliesTo: 'both', options: [{ value: 'Alpha' }, { value: 'Beta' }] },
    { key: 'areas', label: 'Areas', type: 'multi-select', appliesTo: 'task', options: [{ value: 'UI' }, { value: 'API' }] },
    { key: 'budget', label: 'Budget', type: 'number', appliesTo: 'task' },
    { key: 'client', label: 'Client', type: 'page-link', appliesTo: 'task' },
    { key: 'kickoff', label: 'Kickoff', type: 'date', appliesTo: 'task' },
  ]

  afterEach(() => {
    closeActivePicker()
    closeActiveDatePicker()
    document.body.innerHTML = ''
  })

  function mount(customProperties: Record<string, string>) {
    // RED-3: custom property editors open from the header's expanded Properties table rows.
    const task = createTaskRecord({ numericId: 1, title: 'Ship', customProperties, propsExpanded: true })
    const store = createMockStore({ tasks: [task], dateFormat: 'MMM do, yyyy' })
    store.updateGraphState({ customProperties: DEFS }, { persist: false })
    const openHubTempView = vi.fn()
    const ctx = createMockUiContext({ store, openHubTempView })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, task, { subtasksCollapsed: true, expandedSubtasks: new Set(), propsShowEmpty: true })
    const open = (key: string) =>
      container.querySelector<HTMLElement>(`[data-latm-cprop-row="${key}"]`)!.click()
    return { ctx, openHubTempView, open }
  }
  const action = (kind: 'filter' | 'open', root: ParentNode = document) =>
    root.querySelector<HTMLElement>(`[data-latm-prop-action="${kind}"]`)

  it('select: the Selected row filters by the value and opens its page (U-18-1)', () => {
    const { ctx, openHubTempView, open } = mount({ phase: 'Beta' })
    open('phase')
    expect(document.querySelector('[data-latm-prop-current]')).toBeNull()
    const row = document.querySelector<HTMLElement>('[data-latm-labels-selected-row="Beta"]')!
    expect(row.querySelector('[data-latm-cprop-option="Beta"]')).not.toBeNull()
    // The unselected option has no actions.
    expect(
      document.querySelector('.latm-popover-list [data-latm-cprop-option="Alpha"]')
    ).not.toBeNull()
    expect(document.querySelectorAll('[data-latm-prop-action="filter"]')).toHaveLength(1)
    action('filter', row)!.click()
    expect(openHubTempView).toHaveBeenCalledWith({
      pane: 'tasks',
      property: 'custom',
      key: 'phase',
      propertyLabel: 'Phase',
      value: 'Beta',
    })
    open('phase')
    action('open')!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Beta', false)
  })

  it('multi-select: buttons on selected options only', () => {
    const { openHubTempView, open } = mount({ areas: 'UI' })
    open('areas')
    const rows = document.querySelectorAll<HTMLElement>('.latm-labels-selected-row')
    expect(rows).toHaveLength(1)
    expect(rows[0].textContent).toContain('UI')
    action('filter', rows[0])!.click()
    expect(openHubTempView).toHaveBeenCalledWith(
      expect.objectContaining({ property: 'custom', key: 'areas', value: 'UI' })
    )
  })

  it('number: filter in the title row, no page arrow', () => {
    const { openHubTempView, open } = mount({ budget: '42' })
    open('budget')
    expect(document.querySelector('[data-latm-prop-current]')).toBeNull()
    expect(action('open')).toBeNull()
    action('filter')!.click()
    expect(openHubTempView).toHaveBeenCalledWith(
      expect.objectContaining({ property: 'custom', key: 'budget', value: '42' })
    )
  })

  it('Page link: the page chip opens the page (U-59: no current-value row)', () => {
    const { ctx, open } = mount({ client: '[[Acme]]' })
    open('client')
    expect(document.querySelector('[data-latm-prop-current]')).toBeNull()
    const chip = document.querySelector<HTMLElement>('[data-latm-cprop-page="Acme"]')!
    action('open', chip)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Acme', false)
  })

  it('Page link to a Task: the chip and filter tab show `T-1 Title` (U-59)', () => {
    const { ctx, openHubTempView, open } = mount({ client: '[[Tasks/(T-9) Fix login]]' })
    open('client')
    const chip = document.querySelector<HTMLElement>('[data-latm-cprop-page="Tasks/(T-9) Fix login"]')!
    expect(chip.querySelector('.latm-cprop-option-text')!.textContent).toBe('T-9 Fix login')
    action('filter', chip)!.click()
    expect(openHubTempView).toHaveBeenCalledWith(
      expect.objectContaining({ value: 'Tasks/(T-9) Fix login', display: 'T-9 Fix login' })
    )
    open('client')
    action('open', document.querySelector('[data-latm-cprop-page]')!)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Tasks/(T-9) Fix login', false)
  })

  it('date: the date picker arrow opens the journal page, no filter', () => {
    const { ctx, open } = mount({ kickoff: '[[Dec 4th, 2025]]' })
    open('kickoff')
    expect(action('filter')).toBeNull()
    action('open', document.querySelector('.latm-dp-input-wrap')!)!.click()
    expect(ctx.openPage).toHaveBeenLastCalledWith('Dec 4th, 2025', false)
  })

  it('empty values show no actions and no Selected section', () => {
    const { open } = mount({})
    open('phase')
    expect(document.querySelector('.latm-prop-actions')).toBeNull()
    expect(document.querySelector('[data-latm-prop-action]')).toBeNull()
    expect(document.querySelector('[data-latm-labels-selected]')).toBeNull()
    expect(document.querySelector('[aria-label="Select phase"]')).not.toBeNull()
  })
})
