import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  allocateOptionPickerRows,
  closeActivePicker,
  liveEntityLabels,
  openLabelsPicker,
} from '../ui/pickers'
import { createMockStore, createTaskRecord } from './helpers/factories'

const ANCHOR = { top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 }

/** Labels in the Selected section (U-17: a selected label is listed there only). */
const checked = () =>
  Array.from(
    document.querySelectorAll('[data-latm-labels-selected] .latm-popover-item-label')
  ).map((el) => el.textContent)
const clickLabel = (name: string) => {
  const btn = Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-popover-item')).find(
    (b) => b.querySelector('.latm-popover-item-label')?.textContent === name
  )
  btn!.click()
}

describe('labels picker follows store changes while open (undo/redo, B2.6)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  it('unchecks a label when Cmd+Z removes it from the task, and re-checks it on redo', () => {
    const task = createTaskRecord({ labels: [] })
    const store = createMockStore({ tasks: [task] })
    const onChange = vi.fn((labels: string[]) => {
      // Label writes are not optimistic: the store changes once the Block 1 write lands.
      store.upsertLocalEntity({ ...store.getTask(task.originalName)!, labels })
    })
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: task.labels,
      availableLabels: ['Bug', 'UI'],
      labelColors: {},
      onChange,
      live: liveEntityLabels(store, 'task', task.originalName),
    })

    clickLabel('Bug')
    expect(onChange).toHaveBeenLastCalledWith(['Bug'])
    expect(checked()).toEqual(['Bug'])

    // Cmd+Z: the page refresh puts the pre-add labels back into the store.
    store.upsertLocalEntity({ ...store.getTask(task.originalName)!, labels: [] })
    expect(checked()).toEqual([])

    // Cmd+Shift+Z.
    store.upsertLocalEntity({ ...store.getTask(task.originalName)!, labels: ['Bug'] })
    expect(checked()).toEqual(['Bug'])

    // The next toggle builds on the undone/redone state.
    clickLabel('UI')
    expect(onChange).toHaveBeenLastCalledWith(['Bug', 'UI'])
  })

  it('keeps quick successive toggles checked while their writes are still landing', () => {
    let labels: string[] = []
    const listeners = new Set<() => void>()
    const emit = (next: string[]) => {
      labels = next
      for (const fn of listeners) fn()
    }
    const onChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: [],
      availableLabels: ['A', 'B'],
      labelColors: {},
      onChange,
      live: {
        read: () => labels,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      },
    })

    clickLabel('A')
    clickLabel('B')
    expect(checked()).toEqual(['A', 'B'])
    emit(['A']) // first write lands; the second is still in flight
    expect(checked()).toEqual(['A', 'B'])
    emit(['A', 'B'])
    expect(checked()).toEqual(['A', 'B'])
    // An unrelated notification (same labels) changes nothing.
    emit(['B', 'A'])
    expect(checked()).toEqual(['A', 'B'])
  })

  it('unsubscribes on close and closes when the entity is gone', () => {
    const task = createTaskRecord({ labels: ['Bug'] })
    const store = createMockStore({ tasks: [task] })
    const source = liveEntityLabels(store, 'task', task.originalName)
    const unsubscribe = vi.fn()
    const subscribe = vi.fn((fn: () => void) => {
      const off = source.subscribe(fn)
      return () => {
        unsubscribe()
        off()
      }
    })
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: task.labels,
      availableLabels: [],
      labelColors: {},
      onChange: vi.fn(),
      live: { read: source.read, subscribe },
    })
    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(document.querySelector('[data-latm-mount="picker-popover"]')).not.toBeNull()

    store.removeLocalEntity(task.originalName)
    expect(document.querySelector('[data-latm-mount="picker-popover"]')).toBeNull()
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })
})

describe('labels picker layout: sticky input, Selected section, unselected list (U-17)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  const pop = () => document.querySelector<HTMLElement>('[data-latm-mount="picker-popover"]')!
  const section = () => document.querySelector<HTMLElement>('[data-latm-labels-selected]')
  const list = () => pop().querySelector<HTMLElement>('.latm-popover-list')!
  const input = () => pop().querySelector<HTMLInputElement>('.latm-popover-search')!
  const listNames = () =>
    Array.from(list().querySelectorAll('.latm-popover-item-label')).map((el) => el.textContent)
  const removeBtn = (label: string) =>
    document.querySelector<HTMLButtonElement>(`[data-latm-label-remove="${label}"]`)!
  const type = (value: string) => {
    input().value = value
    input().dispatchEvent(new Event('input'))
  }
  const open = (
    selectedLabels: string[],
    availableLabels: string[],
    extra: Partial<Parameters<typeof openLabelsPicker>[2]> = {}
  ) => {
    const onChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels,
      availableLabels,
      labelColors: {},
      onChange,
      ...extra,
    })
    return onChange
  }

  it('renders the search input, then the Selected section, then the unselected list', () => {
    open(['UI', 'Bug'], ['Ops'])
    const children = Array.from(pop().children)
    expect(children.map((el) => el.className.split(' ')[0])).toEqual([
      'latm-popover-search-wrap',
      'latm-labels-selected',
      'latm-popover-list',
    ])
    expect(section()!.querySelector('.latm-labels-selected-count')!.textContent).toBe(
      'Labels · 2 selected'
    )
    expect(checked()).toEqual(['Bug', 'UI'])
    expect(listNames()).toEqual(['Ops'])
  })

  it('gives both scroll areas scroll shadows, updated after re-renders', () => {
    open(['Bug'], ['A', 'B', 'C'])
    const body = section()!.querySelector<HTMLElement>('.latm-labels-selected-body')!
    expect(body.classList.contains('latm-scroll-shadows')).toBe(true)
    expect(list().classList.contains('latm-scroll-shadows')).toBe(true)

    // jsdom has no layout: make the list overflow, then let a toggle re-render it.
    Object.defineProperty(list(), 'clientHeight', { configurable: true, get: () => 100 })
    Object.defineProperty(list(), 'scrollHeight', { configurable: true, get: () => 300 })
    expect(list().hasAttribute('data-latm-scroll-down')).toBe(false)
    clickLabel('A')
    expect(list().hasAttribute('data-latm-scroll-down')).toBe(true)
    expect(list().hasAttribute('data-latm-scroll-up')).toBe(false)
  })

  it('sizes both sections to their share of the 8-row budget, re-split on toggle and typing', () => {
    // jsdom has no layout (and no picker CSS here, so no gap or padding): fake a 32.5px row.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ height: 32.5 } as DOMRect)
    try {
      // 9 labels, 5 selected / 4 unselected: 4 rows each.
      open(['A', 'B', 'C', 'D', 'E'], ['F', 'G', 'H', 'I'])
      const body = () => section()!.querySelector<HTMLElement>('.latm-labels-selected-body')!
      expect(body().style.maxHeight).toBe('130px')
      expect(list().style.maxHeight).toBe('130px')

      // 6 / 3: Selected stays at 4 rows (T-21262).
      clickLabel('F')
      expect(body().style.maxHeight).toBe('130px')
      expect(list().style.maxHeight).toBe(`${3 * 32.5}px`)

      // Typing narrows both: no selected label matches, 1 listed one does (`Create` is not
      // offered for an exact match).
      const input = document.querySelector<HTMLInputElement>('.latm-popover-search')!
      input.value = 'G'
      input.dispatchEvent(new Event('input'))
      expect(listNames()).toEqual(['G'])
      expect(section()).toBeNull()
      expect(list().style.maxHeight).toBe('32.5px')
      input.value = 'A'
      input.dispatchEvent(new Event('input'))
      expect(body().style.maxHeight).toBe('32.5px')
    } finally {
      rect.mockRestore()
    }
  })

  it('omits the Selected section and Clear when nothing is selected', () => {
    open([], ['Bug', 'UI'])
    expect(section()).toBeNull()
    expect(document.querySelector('[data-latm-labels-clear]')).toBeNull()
    expect(listNames()).toEqual(['Bug', 'UI'])
  })

  it('renders Selected rows as the same picker row as the unselected list', () => {
    open(['UI'], ['Bug'], { onLabelColorChange: vi.fn() })
    const selectedItem = section()!.querySelector<HTMLElement>('.latm-option-item')!
    const listItem = list().querySelector<HTMLElement>('.latm-option-item')!
    expect(selectedItem.className).toBe(listItem.className)
    expect(selectedItem.classList.contains('latm-popover-item-selected')).toBe(false)
    expect(selectedItem.title).toBe('UI')
  })

  it('moves a label between sections when selected and deselected', () => {
    const onChange = open(['UI'], ['Bug', 'Ops'])
    clickLabel('Bug')
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'Bug'])
    expect(checked()).toEqual(['Bug', 'UI'])
    expect(listNames()).toEqual(['Ops'])

    onChange.mockClear()
    clickLabel('UI') // U-31: the Selected chip itself does nothing
    expect(onChange).not.toHaveBeenCalled()
    expect(checked()).toEqual(['Bug', 'UI'])

    removeBtn('UI').click()
    expect(onChange).toHaveBeenLastCalledWith(['Bug'])
    expect(checked()).toEqual(['Bug'])
    expect(listNames()).toEqual(['Ops', 'UI'])

    removeBtn('Bug').click()
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(section()).toBeNull()
    expect(listNames()).toEqual(['Bug', 'Ops', 'UI'])
  })

  it('puts F1.6 actions on Selected rows only', () => {
    open(['UI'], ['Bug'], { labelActions: () => ({ onFilter: vi.fn(), onOpen: vi.fn() }) })
    expect(section()!.querySelectorAll('[data-latm-prop-action]')).toHaveLength(2)
    expect(list().querySelector('[data-latm-prop-action]')).toBeNull()
  })

  it('Clear deselects everything in one onChange', () => {
    const onChange = open(['Bug', 'UI'], ['Ops'])
    document.querySelector<HTMLButtonElement>('[data-latm-labels-clear]')!.click()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith([])
    expect(section()).toBeNull()
    expect(listNames()).toEqual(['Bug', 'Ops', 'UI'])
  })

  it('keeps both containers scrolled when toggling', () => {
    open(['A', 'B'], ['C', 'D', 'E'])
    const body = section()!.querySelector<HTMLElement>('.latm-labels-selected-body')!
    list().scrollTop = 40
    body.scrollTop = 12
    clickLabel('D')
    expect(list().scrollTop).toBe(40)
    expect(body.scrollTop).toBe(12)
    removeBtn('A').click()
    expect(list().scrollTop).toBe(40)
    expect(body.scrollTop).toBe(12)
  })

  it('opens one edit menu at a time, outside both scroll sections (U-29)', () => {
    open(['Bug'], ['UI'], { onLabelColorChange: vi.fn() })
    const editBtn = (label: string) =>
      document.querySelector<HTMLButtonElement>(`[data-latm-option-edit="${label}"]`)!
    const menus = () => document.querySelectorAll<HTMLElement>('[data-latm-option-edit-menu]')
    editBtn('UI').click()
    expect(menus()).toHaveLength(1)
    expect(menus()[0].getAttribute('data-latm-option-edit-menu')).toBe('UI')
    expect(document.querySelector('.latm-option-picker')!.contains(menus()[0])).toBe(false)
    editBtn('Bug').click()
    expect(menus()).toHaveLength(1)
    expect(menus()[0].getAttribute('data-latm-option-edit-menu')).toBe('Bug')
    expect(editBtn('Bug').getAttribute('aria-expanded')).toBe('true')
    // Its own button closes it again.
    editBtn('Bug').click()
    expect(menus()).toHaveLength(0)
  })

  it('filters both sections and creates labels into the Selected section', () => {
    const onChange = open(['UI'], ['Bug', 'Ops'])
    type('o')
    expect(listNames()).toEqual(['Ops', 'Create "o"'])
    expect(section()).toBeNull()
    type('u')
    expect(listNames()).toEqual(['Bug', 'Create "u"'])
    expect(checked()).toEqual(['UI'])
    // An applied label isn't offered for creation again.
    type('ui')
    expect(checked()).toEqual(['UI'])
    expect(document.querySelector('[data-latm-label-create]')).toBeNull()
    type('')
    expect(checked()).toEqual(['UI'])

    type('Perf')
    document.querySelector<HTMLButtonElement>('[data-latm-label-create="Perf"]')!.click()
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'Perf'])
    expect(input().value).toBe('')
    expect(checked()).toEqual(['Perf', 'UI'])
    expect(listNames()).toEqual(['Bug', 'Ops'])
  })

  it('Enter on the exact name of a selected label adds no longer match', () => {
    const onChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: ['UI'],
      availableLabels: ['Build', 'UI'],
      labelColors: {},
      onChange,
    })
    const input = document.querySelector<HTMLInputElement>('.latm-popover-search')!
    input.value = 'ui'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(onChange).not.toHaveBeenCalled()
    expect(checked()).toEqual(['UI'])
    expect(input.value).toBe('')
  })

  it('Enter selects an existing label matching the query ignoring case', () => {
    const onChange = open([], ['Bug'])
    type('bug')
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(onChange).toHaveBeenLastCalledWith(['Bug'])
    expect(checked()).toEqual(['Bug'])
    expect(listNames()).toEqual([])
  })

  it('syncs both sections from the store (undo/redo) without resetting scroll', () => {
    let labels = ['Bug']
    const listeners = new Set<() => void>()
    open(labels, ['UI', 'Ops'], {
      live: {
        read: () => labels,
        subscribe: (fn) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      },
    })
    list().scrollTop = 25
    labels = ['Bug', 'Ops']
    for (const fn of listeners) fn()
    expect(checked()).toEqual(['Bug', 'Ops'])
    expect(listNames()).toEqual(['UI'])
    expect(list().scrollTop).toBe(25)
  })
})

describe('allocateOptionPickerRows (U-17 row budget)', () => {
  it.each([
    // [selected, unselected] → [selected rows, unselected rows]
    [0, 0, 0, 0],
    [0, 3, 0, 3],
    [0, 12, 0, 8],
    [4, 5, 4, 4],
    [2, 10, 2, 6],
    // Never more than 4 Selected rows, however much room is left (T-21262).
    [5, 0, 4, 0],
    [8, 1, 4, 1],
    [6, 3, 4, 3],
    [20, 20, 4, 4],
  ])('%i selected, %i unselected → %i + %i rows', (s, u, expS, expU) => {
    expect(allocateOptionPickerRows(s, u)).toEqual({ selected: expS, unselected: expU })
  })
})
