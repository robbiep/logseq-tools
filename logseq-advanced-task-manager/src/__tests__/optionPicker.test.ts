import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_CUSTOM_PROPERTY_OPTIONS } from '../model/customProperties'
import type { CustomPropertyDef } from '../model/types'
import { closeActivePicker, hasActivePicker } from '../ui/pickers'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import {
  clickValue,
  input,
  list,
  listNames,
  openTestPicker as open,
  pressEnter,
  removeBtn,
  section,
  selectedNames,
  type,
} from './helpers/optionPicker'

describe('openOptionPicker (U-18-1)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  describe('single mode', () => {
    it('replaces the current value and closes', () => {
      const onChange = open({ mode: 'single', selected: ['UI'] })
      expect(selectedNames()).toEqual(['UI'])
      expect(section()!.querySelector('.latm-labels-selected-count')!.textContent).toBe('Areas')
      clickValue('API')
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(onChange).toHaveBeenCalledWith(['API'])
      expect(hasActivePicker()).toBe(false)
    })

    it('keeps at most one value when opened with several', () => {
      open({ mode: 'single', selected: ['UI', 'API'] })
      expect(selectedNames()).toEqual(['UI'])
      expect(listNames()).toEqual(['API', 'Docs'])
    })

    it('× and Clear remove the value and keep the picker open', () => {
      const onChange = open({ mode: 'single', selected: ['UI'] })
      removeBtn('UI').click()
      expect(onChange).toHaveBeenLastCalledWith([])
      expect(section()).toBeNull()
      expect(hasActivePicker()).toBe(true)

      closeActivePicker()
      const onChange2 = open({ mode: 'single', selected: ['API'] })
      document.querySelector<HTMLButtonElement>('[data-latm-labels-clear]')!.click()
      expect(onChange2).toHaveBeenCalledWith([])
      expect(hasActivePicker()).toBe(true)
      expect(listNames()).toEqual(['API', 'Docs', 'UI'])
    })

    it('Enter selects the option matching the query ignoring case', () => {
      const onChange = open({ mode: 'single', selected: ['UI'] })
      type('docs')
      pressEnter()
      expect(onChange).toHaveBeenCalledWith(['Docs'])
      expect(hasActivePicker()).toBe(false)
    })
  })

  describe('multi mode', () => {
    it('toggles values between the sections and writes each change', () => {
      const onChange = open({ selected: ['UI'] })
      expect(section()!.querySelector('.latm-labels-selected-count')!.textContent).toBe(
        'Areas · 1 selected'
      )
      clickValue('API')
      expect(onChange).toHaveBeenLastCalledWith(['UI', 'API'])
      expect(selectedNames()).toEqual(['API', 'UI'])
      onChange.mockClear()
      clickValue('UI') // U-31: the Selected chip itself does nothing
      expect(onChange).not.toHaveBeenCalled()
      expect(selectedNames()).toEqual(['API', 'UI'])
      removeBtn('UI').click()
      expect(onChange).toHaveBeenLastCalledWith(['API'])
      removeBtn('API').click()
      expect(onChange).toHaveBeenLastCalledWith([])
      expect(onChange).toHaveBeenCalledTimes(2)
      expect(hasActivePicker()).toBe(true)
    })
  })

  describe('creation', () => {
    it('is off by default: no Create row, and Enter on an unknown query adds nothing', () => {
      const onChange = open()
      type('Perf')
      expect(document.querySelector('[data-latm-label-create]')).toBeNull()
      expect(listNames()).toEqual([])
      pressEnter()
      expect(onChange).not.toHaveBeenCalled()
      expect(input().value).toBe('Perf')
    })

    it('createValue normalizes the created value; null hides Create; onCreate runs before onChange', () => {
      const calls: string[] = []
      const onChange = open({
        allowCreate: true,
        createValue: (q) => (q === 'nope' ? null : q.replace(/\[|\]/g, '')),
        onCreate: (v) => calls.push(`create:${v}`),
      })
      onChange.mockImplementation((next: string[]) => calls.push(`change:${next.join(',')}`))
      type('nope')
      expect(document.querySelector('[data-latm-label-create]')).toBeNull()
      pressEnter()
      expect(onChange).not.toHaveBeenCalled()
      // Normalizes to a known value: selects it, creates nothing.
      type('[[api]]')
      expect(document.querySelector('[data-latm-label-create]')).toBeNull()
      pressEnter()
      expect(calls).toEqual(['change:API'])
      type('[[Perf]]')
      expect(document.querySelector('[data-latm-label-create="Perf"]')!.textContent).toBe('Create "Perf"')
      pressEnter()
      expect(calls).toEqual(['change:API', 'create:Perf', 'change:API,Perf'])
    })

    it('with allowCreate, Enter adds and selects the new value', () => {
      const onChange = open({ allowCreate: true })
      type('Perf')
      expect(document.querySelector('[data-latm-label-create="Perf"]')).not.toBeNull()
      pressEnter()
      expect(onChange).toHaveBeenCalledWith(['Perf'])
      expect(selectedNames()).toEqual(['Perf'])
    })
  })

  it("order 'given' keeps the options' order in both sections", () => {
    open({ order: 'given', options: ['Low', 'Medium', 'High'], selected: ['High', 'Low'] })
    expect(selectedNames()).toEqual(['Low', 'High'])
    expect(listNames()).toEqual(['Medium'])
  })

  it('matches opening values to options ignoring case', () => {
    const onChange = open({ selected: ['ui'] })
    expect(selectedNames()).toEqual(['UI'])
    expect(listNames()).toEqual(['API', 'Docs'])
    clickValue('API')
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'API'])
  })

  it('shows the color control only where canEditColor allows it', () => {
    const onColorChange = vi.fn()
    open({
      selected: ['Legacy'],
      onColorChange,
      canEditColor: (v) => v !== 'Legacy',
    })
    expect(document.querySelector('[data-latm-option-edit="Legacy"]')).toBeNull()
    expect(document.querySelector('[data-latm-option-edit="UI"]')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('[data-latm-option-edit="UI"]')!.click()
    document
      .querySelector<HTMLButtonElement>('[data-latm-label-color-palette="UI"] [data-swatch-color="#22c55e"]')!
      .click()
    expect(onColorChange).toHaveBeenCalledWith('UI', '#22c55e')
    const chip = document.querySelector<HTMLElement>('[title="UI"] .latm-option-chip')!
    expect(chip.style.color).toBe('rgb(34, 197, 94)')
  })
})

describe('edit button placement (T-21156)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  const editable = {
    selected: ['UI', 'Legacy'],
    onColorChange: vi.fn(),
    canEditColor: (v: string) => v !== 'Legacy' && v !== 'Docs',
    valueActions: () => ({ onFilter: vi.fn(), onOpen: vi.fn() }),
  }
  /** The row's children, left to right, as short names. */
  const layout = (row: Element) =>
    Array.from(row.children).map((el) => {
      if (el.hasAttribute('data-latm-option-edit')) return 'edit'
      if (el.hasAttribute('data-latm-label-remove')) return 'remove'
      if (el.classList.contains('latm-option-item')) return 'chip'
      return el.classList.contains('latm-prop-actions') ? 'actions' : el.className
    })
  const selectedRow = (v: string) => document.querySelector(`[data-latm-labels-selected-row="${v}"]`)!
  const editBtn = (v: string) => document.querySelector<HTMLButtonElement>(`[data-latm-option-edit="${v}"]`)

  it('sits between the chip and the filter / open actions on Selected rows', () => {
    open(editable)
    expect(layout(selectedRow('UI'))).toEqual(['chip', 'edit', 'actions', 'remove'])
    expect(layout(selectedRow('Legacy'))).toEqual(['chip', 'actions', 'remove'])
  })

  it('follows the chip on unselected rows, and is absent on non-editable ones', () => {
    open(editable)
    const row = editBtn('API')!.parentElement!
    expect(row.classList.contains('latm-option-row')).toBe(true)
    expect(layout(row)).toEqual(['chip', 'edit'])
    expect(listNames()).toEqual(['API', 'Docs'])
    expect(editBtn('Docs')).toBeNull()
  })

  it('renders no edit button when editing is disabled', () => {
    open({ selected: ['UI'] })
    expect(document.querySelector('[data-latm-option-edit]')).toBeNull()
    expect(layout(selectedRow('UI'))).toEqual(['chip', 'remove'])
  })

  it('toggles the edit menu without changing the selection', () => {
    const onChange = open(editable)
    editBtn('API')!.click()
    expect(document.querySelector('[data-latm-option-edit-menu="API"]')).not.toBeNull()
    expect(editBtn('API')!.getAttribute('aria-expanded')).toBe('true')
    editBtn('API')!.click()
    expect(document.querySelector('[data-latm-option-edit-menu]')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })
})

describe('custom select / multi-select dialogs use the option picker (U-18-1)', () => {
  const DEFS: CustomPropertyDef[] = [
    {
      key: 'phase',
      label: 'Phase',
      type: 'select',
      appliesTo: 'task',
      options: [{ value: 'Plan' }, { value: 'Build' }, { value: 'Ship' }],
    },
    {
      key: 'areas',
      label: 'Areas',
      type: 'multi-select',
      appliesTo: 'task',
      options: [{ value: 'UI' }, { value: 'API' }, { value: 'Docs', color: '#22c55e' }],
    },
  ]

  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  function mount(customProperties: Record<string, string>) {
    // RED-3: custom property editors open from the header's expanded Properties table rows.
    const task = createTaskRecord({ numericId: 1, title: 'Ship it', customProperties, propsExpanded: true })
    const store = createMockStore({ tasks: [task] })
    store.updateGraphState({ customProperties: DEFS }, { persist: false })
    const ctx = createMockUiContext({ store })
    const container = document.createElement('div')
    document.body.appendChild(container)
    renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set(), propsShowEmpty: true })
    const openEditor = (key: string) =>
      container.querySelector<HTMLElement>(`[data-latm-cprop-row="${key}"]`)!.click()
    return { ctx, store, task, openEditor }
  }

  it('renders the U-17 layout: search, Selected section, then the options in configured order', () => {
    const { openEditor } = mount({ phase: 'Build' })
    openEditor('phase')
    const popover = document.querySelector<HTMLElement>('[data-latm-mount="custom-property-popover"]')!
    expect(popover.classList.contains('latm-option-picker')).toBe(true)
    expect(Array.from(popover.children).map((el) => el.className.split(' ')[0])).toEqual([
      'latm-popover-search-wrap',
      'latm-labels-selected',
      'latm-popover-list',
    ])
    expect(selectedNames()).toEqual(['Build'])
    expect(listNames()).toEqual(['Plan', 'Ship'])
    expect(list().classList.contains('latm-scroll-shadows')).toBe(true)
  })

  it('select: picking replaces the value and closes; × clears it', () => {
    const { ctx, task, openEditor } = mount({ phase: 'Build' })
    openEditor('phase')
    clickValue('Ship')
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'phase', 'Ship')
    expect(hasActivePicker()).toBe(false)

    openEditor('phase')
    removeBtn('Build').click()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'phase', null)
    expect(hasActivePicker()).toBe(true)
  })

  it('select: filters options; Enter on an existing option ignoring case selects it, no duplicate', () => {
    const { ctx, task, openEditor } = mount({})
    openEditor('phase')
    expect(section()).toBeNull()
    type('sh')
    expect(listNames()).toEqual(['Ship', 'Create "sh"'])
    type('[[ship]]')
    expect(listNames()).toEqual([])
    expect(document.querySelector('[data-latm-label-create]')).toBeNull()
    pressEnter()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'phase', 'Ship')
    expect(ctx.store.settings.customProperties.find((d) => d.key === 'phase')!.options).toHaveLength(3)
  })

  it('select: Enter creates a new option, saves it to the definition and replaces the value (U-18-2)', () => {
    const { ctx, task, openEditor } = mount({ phase: 'Build' })
    openEditor('phase')
    type('  Deploy, prod ')
    const create = document.querySelector<HTMLButtonElement>('[data-latm-label-create]')!
    expect(create.getAttribute('data-latm-label-create')).toBe('Deploy prod')
    expect(create.textContent).toBe('Create "Deploy prod"')
    pressEnter()
    expect(ctx.store.settings.customProperties.find((d) => d.key === 'phase')!.options).toEqual([
      { value: 'Plan' },
      { value: 'Build' },
      { value: 'Ship' },
      { value: 'Deploy prod' },
    ])
    expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledTimes(1)
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'phase', 'Deploy prod')
    expect(hasActivePicker()).toBe(false)
  })

  it('multi-select: clicking Create adds the option, selects it, and it gets a color control', () => {
    const { ctx, task, openEditor } = mount({ areas: 'UI' })
    openEditor('areas')
    type('[[Perf]]')
    document.querySelector<HTMLButtonElement>('[data-latm-label-create="Perf"]')!.click()
    expect(ctx.store.settings.customProperties.find((d) => d.key === 'areas')!.options!.map((o) => o.value)).toEqual(
      ['UI', 'API', 'Docs', 'Perf']
    )
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', ['UI', 'Perf'])
    expect(selectedNames()).toEqual(['UI', 'Perf'])
    expect(input().value).toBe('')
    expect(hasActivePicker()).toBe(true)

    document.querySelector<HTMLButtonElement>('[data-latm-option-edit="Perf"]')!.click()
    document
      .querySelector<HTMLButtonElement>('[data-latm-label-color-palette="Perf"] [data-swatch-color="#22c55e"]')!
      .click()
    expect(ctx.store.settings.customProperties.find((d) => d.key === 'areas')!.options![3]).toEqual({
      value: 'Perf',
      color: '#22c55e',
    })
  })

  it('offers no Create row for values that sanitize to nothing or once the options are full', () => {
    const { ctx, store, openEditor } = mount({})
    openEditor('areas')
    type(' , ')
    expect(document.querySelector('[data-latm-label-create]')).toBeNull()
    pressEnter()
    expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
    closeActivePicker()

    const full = Array.from({ length: MAX_CUSTOM_PROPERTY_OPTIONS }, (_, i) => ({ value: `Opt ${i}` }))
    store.updateGraphState(
      { customProperties: DEFS.map((d) => (d.key === 'areas' ? { ...d, options: full } : d)) },
      { persist: false }
    )
    openEditor('areas')
    type('Perf')
    expect(document.querySelector('[data-latm-label-create]')).toBeNull()
    pressEnter()
    expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
    expect(store.settings.customProperties.find((d) => d.key === 'areas')!.options).toHaveLength(
      MAX_CUSTOM_PROPERTY_OPTIONS
    )
  })

  it('multi-select: toggles write the full list; removing the last value clears it', () => {
    const { ctx, task, openEditor } = mount({ areas: 'UI' })
    openEditor('areas')
    clickValue('API')
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', ['UI', 'API'])
    expect(selectedNames()).toEqual(['UI', 'API'])
    removeBtn('UI').click()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', ['API'])
    removeBtn('API').click()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', null)
    expect(hasActivePicker()).toBe(true)
  })

  it('keeps hand-typed values shown and removable, editable without a Color section', () => {
    const { ctx, task, openEditor } = mount({ areas: 'UI, Legacy' })
    openEditor('areas')
    expect(selectedNames()).toEqual(['UI', 'Legacy'])
    // Every value gets the edit menu (U-29), but only configured options a Color section.
    expect(document.querySelector('[data-latm-option-edit="UI"]')).not.toBeNull()
    expect(document.querySelector('[data-latm-option-edit="Docs"]')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('[data-latm-option-edit="Legacy"]')!.click()
    expect(document.querySelector('[data-latm-option-edit-menu="Legacy"]')).not.toBeNull()
    expect(document.querySelector('[data-latm-label-color-palette]')).toBeNull()
    expect(document.querySelector('[data-latm-option-rename-input]')).not.toBeNull()
    document.querySelector<HTMLButtonElement>('[data-latm-option-edit="Legacy"]')!.click()
    removeBtn('Legacy').click()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', ['UI'])
    // Still listed (unselected) so it can be picked again while the dialog is open.
    expect(listNames()).toContain('Legacy')
  })

  it('recolors a configured option from the Selected section (F1.3)', () => {
    const { ctx, openEditor } = mount({ areas: 'UI' })
    openEditor('areas')
    document.querySelector<HTMLButtonElement>('[data-latm-option-edit="UI"]')!.click()
    document
      .querySelector<HTMLButtonElement>('[data-latm-label-color-palette="UI"] [data-swatch-color="#22c55e"]')!
      .click()
    expect(ctx.store.settings.customProperties.find((d) => d.key === 'areas')!.options).toEqual([
      { value: 'UI', color: '#22c55e' },
      { value: 'API' },
      { value: 'Docs', color: '#22c55e' },
    ])
    expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
  })

  it('follows an undo/redo of the value while open', () => {
    const { store, task, openEditor } = mount({ areas: 'UI' })
    openEditor('areas')
    store.upsertLocalEntity({ ...store.getTask(task.originalName)!, customProperties: { areas: 'UI, Docs' } })
    expect(selectedNames()).toEqual(['UI', 'Docs'])
    store.upsertLocalEntity({ ...store.getTask(task.originalName)!, customProperties: {} })
    expect(section()).toBeNull()
  })

  it('shares the 8-row budget between the sections', () => {
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ height: 32.5 } as DOMRect)
    try {
      const { openEditor } = mount({ areas: 'UI, API' })
      openEditor('areas')
      const body = section()!.querySelector<HTMLElement>('.latm-labels-selected-body')!
      expect(body.style.maxHeight).toBe(`${2 * 32.5}px`)
      expect(list().style.maxHeight).toBe('32.5px')
    } finally {
      rect.mockRestore()
    }
  })
})
