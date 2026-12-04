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
