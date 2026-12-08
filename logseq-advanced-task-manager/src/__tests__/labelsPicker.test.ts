import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeActivePicker, liveEntityLabels, openLabelsPicker } from '../ui/pickers'
import { createMockStore, createTaskRecord } from './helpers/factories'

const ANCHOR = { top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 }

const checked = () =>
  Array.from(document.querySelectorAll('.latm-popover-item-selected .latm-popover-item-label')).map(
    (el) => el.textContent
  )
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

describe('labels picker layout: sticky input, Selected section, full list (U-17)', () => {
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
  const selectedNames = () =>
    Array.from(document.querySelectorAll('.latm-labels-selected-name')).map((el) => el.textContent)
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

  it('renders the search input, then the Selected section, then the full list', () => {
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
    expect(selectedNames()).toEqual(['Bug', 'UI'])
  })

  it('omits the Selected section and Clear when nothing is selected', () => {
    open([], ['Bug', 'UI'])
    expect(section()).toBeNull()
    expect(document.querySelector('[data-latm-labels-clear]')).toBeNull()
    expect(listNames()).toEqual(['Bug', 'UI'])
  })

  it('keeps selected labels in the full list, checked at their A–Z position', () => {
    open(['UI'], ['Bug', 'Ops'])
    expect(listNames()).toEqual(['Bug', 'Ops', 'UI'])
    expect(checked()).toEqual(['UI'])
    const uiRow = Array.from(list().querySelectorAll('.latm-popover-item')).find(
      (el) => el.textContent === 'UI'
    )!
    expect(uiRow.querySelector('.latm-popover-item-check')).not.toBeNull()
  })

  it('puts F1.6 actions on Selected rows only, never in the full list', () => {
    open(['UI'], ['Bug'], { labelActions: () => ({ onFilter: vi.fn(), onOpen: vi.fn() }) })
    expect(section()!.querySelectorAll('[data-latm-prop-action]')).toHaveLength(2)
    expect(list().querySelector('[data-latm-prop-action]')).toBeNull()
  })

  it('removes a label with × and with its checked full-list row', () => {
    const onChange = open(['Bug', 'UI'], ['Ops'])
    removeBtn('Bug').click()
    expect(onChange).toHaveBeenLastCalledWith(['UI'])
    expect(selectedNames()).toEqual(['UI'])
    expect(checked()).toEqual(['UI'])

    clickLabel('UI')
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(checked()).toEqual([])
    // The section stays latched (empty) until the pointer leaves the full list.
    list().dispatchEvent(new MouseEvent('mouseleave'))
    expect(section()).toBeNull()
  })

  it('Clear deselects everything in one onChange', () => {
    const onChange = open(['Bug', 'UI'], ['Ops'])
    document.querySelector<HTMLButtonElement>('[data-latm-labels-clear]')!.click()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith([])
    expect(section()).toBeNull()
    expect(checked()).toEqual([])
  })

  it('keeps both containers scrolled when toggling', () => {
    const onChange = open(['A', 'B'], ['C', 'D', 'E'])
    const body = section()!.querySelector<HTMLElement>('.latm-labels-selected-body')!
    list().scrollTop = 40
    body.scrollTop = 12
    clickLabel('D')
    expect(onChange).toHaveBeenLastCalledWith(['A', 'B', 'D'])
    expect(list().scrollTop).toBe(40)
    expect(body.scrollTop).toBe(12)
    removeBtn('A').click()
    expect(list().scrollTop).toBe(40)
    expect(body.scrollTop).toBe(12)
  })

  it('latches the Selected section height on a full-list uncheck and releases it on mouseleave', () => {
    open(['Bug', 'UI'], [])
    vi.spyOn(section()!, 'getBoundingClientRect').mockReturnValue({ height: 96 } as DOMRect)
    clickLabel('UI')
    expect(section()!.style.minHeight).toBe('96px')
    clickLabel('Bug')
    // Last label removed: the (empty) box keeps its height, without its header.
    expect(section()!.style.minHeight).toBe('96px')
    expect(section()!.querySelector<HTMLElement>('.latm-labels-selected-header')!.style.display).toBe(
      'none'
    )
    list().dispatchEvent(new MouseEvent('mouseleave'))
    expect(section()).toBeNull()
  })

  it('releases the latch on search input, and does not latch on × removal', () => {
    open(['Bug', 'UI'], [])
    vi.spyOn(section()!, 'getBoundingClientRect').mockReturnValue({ height: 96 } as DOMRect)
    clickLabel('UI')
    expect(section()!.style.minHeight).toBe('96px')
    type('b')
    expect(section()!.style.minHeight).toBe('')

    removeBtn('Bug').click()
    expect(section()).toBeNull()
  })

  it('expands one color palette at a time across both sections', () => {
    open(['Bug'], ['UI'], { onLabelColorChange: vi.fn() })
    const colorBtns = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-latm-label-color-btn="Bug"]'))
    expect(colorBtns()).toHaveLength(2)
    colorBtns()[1].click() // full list
    expect(document.querySelectorAll('[data-latm-label-color-palette]')).toHaveLength(1)
    expect(list().querySelector('[data-latm-label-color-palette]')).not.toBeNull()
    colorBtns()[0].click() // Selected section
    expect(document.querySelectorAll('[data-latm-label-color-palette]')).toHaveLength(1)
    expect(section()!.querySelector('[data-latm-label-color-palette]')).not.toBeNull()
  })

  it('filters only the full list and creates labels into both sections', () => {
    const onChange = open(['UI'], ['Bug', 'Ops'])
    type('o')
    expect(listNames()).toEqual(['Ops', 'Create "o"'])
    expect(selectedNames()).toEqual(['UI'])

    type('Perf')
    expect(listNames()).toEqual(['Create "Perf"'])
    document.querySelector<HTMLButtonElement>('[data-latm-label-create="Perf"]')!.click()
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'Perf'])
    expect(input().value).toBe('')
    expect(selectedNames()).toEqual(['Perf', 'UI'])
    expect(checked()).toEqual(['Perf', 'UI'])
  })

  it('Enter selects an existing label matching the query ignoring case', () => {
    const onChange = open([], ['Bug'])
    type('bug')
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(onChange).toHaveBeenLastCalledWith(['Bug'])
    expect(listNames()).toEqual(['Bug'])
    expect(selectedNames()).toEqual(['Bug'])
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
    expect(selectedNames()).toEqual(['Bug', 'Ops'])
    expect(checked()).toEqual(['Bug', 'Ops'])
    expect(list().scrollTop).toBe(25)
  })
})
