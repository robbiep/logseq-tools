import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef } from '../model/types'
import {
  closeActivePicker,
  hasActivePicker,
  liveEntityLabels,
  openLabelsPicker,
  optionPickerUndoAction,
} from '../ui/pickers'
import { renderTaskHeader } from '../ui/taskHeader'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import {
  ANCHOR,
  clearBtn,
  clickValue,
  input,
  listNames,
  openTestPicker as open,
  pressEnter,
  removeBtn,
  section,
  selectedNames,
  type,
} from './helpers/optionPicker'

/** Types `text` one character at a time at the end of the search input, like a user. */
const typeChars = (text: string) => {
  for (const c of text) {
    input().value += c
    input().setSelectionRange(input().value.length, input().value.length)
    input().dispatchEvent(new Event('input'))
  }
}
/** Presses Backspace `n` times at the end of the search input. */
const backspace = (n: number) => {
  for (let i = 0; i < n; i++) {
    input().value = input().value.slice(0, -1)
    input().dispatchEvent(new Event('input'))
  }
}
/** Dispatches the shortcut on `target` (default: the search input); returns the event. */
function press(
  action: 'undo' | 'redo',
  { ctrl = false, target }: { ctrl?: boolean; target?: EventTarget } = {}
): KeyboardEvent {
  const e = new KeyboardEvent('keydown', {
    key: action === 'redo' ? 'Z' : 'z',
    metaKey: !ctrl,
    ctrlKey: ctrl,
    shiftKey: action === 'redo',
    bubbles: true,
    cancelable: true,
  })
  ;(target ?? input()).dispatchEvent(e)
  return e
}
const undo = (opts?: { ctrl?: boolean; target?: EventTarget }) => press('undo', opts)
const redo = (opts?: { ctrl?: boolean; target?: EventTarget }) => press('redo', opts)

describe('optionPickerUndoAction (U-34)', () => {
  const ev = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init)
  it('maps Cmd/Ctrl+Z to undo and Cmd/Ctrl+Shift+Z to redo', () => {
    expect(optionPickerUndoAction(ev({ key: 'z', metaKey: true }))).toBe('undo')
    expect(optionPickerUndoAction(ev({ key: 'z', ctrlKey: true }))).toBe('undo')
    expect(optionPickerUndoAction(ev({ key: 'Z', metaKey: true, shiftKey: true }))).toBe('redo')
    expect(optionPickerUndoAction(ev({ key: 'z', ctrlKey: true, shiftKey: true }))).toBe('redo')
  })
  it('maps Cmd/Ctrl+Y to redo too', () => {
    expect(optionPickerUndoAction(ev({ key: 'y', metaKey: true }))).toBe('redo')
    expect(optionPickerUndoAction(ev({ key: 'y', ctrlKey: true }))).toBe('redo')
    expect(optionPickerUndoAction(ev({ key: 'Y', metaKey: true, shiftKey: true }))).toBeNull()
  })
  it('ignores other keys, a plain z, and Alt', () => {
    expect(optionPickerUndoAction(ev({ key: 'z' }))).toBeNull()
    expect(optionPickerUndoAction(ev({ key: 'x', metaKey: true }))).toBeNull()
    expect(optionPickerUndoAction(ev({ key: 'z', metaKey: true, altKey: true }))).toBeNull()
  })
})

describe('option picker session undo/redo (U-34)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  it('undoes and redoes selecting an existing option; it stays listed', () => {
    const onChange = open({ selected: ['UI'] })
    clickValue('API')
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'API'])

    undo()
    expect(onChange).toHaveBeenLastCalledWith(['UI'])
    expect(selectedNames()).toEqual(['UI'])
    expect(listNames()).toEqual(['API', 'Docs'])
    expect(hasActivePicker()).toBe(true)

    redo({ ctrl: true })
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'API'])
    expect(selectedNames()).toEqual(['API', 'UI'])
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('steps through add, remove, Clear and create in order, and a new change clears redo', () => {
    const onCreate = vi.fn()
    const onUndoCreate = vi.fn()
    const onChange = open({ selected: ['UI'], allowCreate: true, onCreate, onUndoCreate })
    clickValue('API') // ['UI', 'API']
    removeBtn('UI').click() // ['API']
    type('Perf')
    pressEnter() // create: ['API', 'Perf']
    clearBtn().click() // []
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([['UI', 'API'], ['API'], ['API', 'Perf'], []])

    undo()
    expect(onChange).toHaveBeenLastCalledWith(['API', 'Perf'])
    undo()
    expect(onChange).toHaveBeenLastCalledWith(['API'])
    expect(onUndoCreate).toHaveBeenCalledWith('Perf')
    expect(listNames()).not.toContain('Perf')
    undo()
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'API'])
    undo()
    expect(onChange).toHaveBeenLastCalledWith(['UI'])
    const calls = onChange.mock.calls.length
    undo() // nothing left: no write
    expect(onChange).toHaveBeenCalledTimes(calls)

    redo()
    redo()
    expect(onChange).toHaveBeenLastCalledWith(['API'])
    redo()
    expect(onCreate).toHaveBeenCalledTimes(2)
    expect(onCreate).toHaveBeenLastCalledWith('Perf')
    expect(onChange).toHaveBeenLastCalledWith(['API', 'Perf'])
    expect(selectedNames()).toEqual(['API', 'Perf'])

    undo() // back to ['API'], Perf removed again
    clickValue('Docs') // new change: redo history is gone
    expect(onChange).toHaveBeenLastCalledWith(['API', 'Docs'])
    const after = onChange.mock.calls.length
    redo()
    expect(onChange).toHaveBeenCalledTimes(after)
    expect(listNames()).toEqual(['UI'])
  })

  it('single mode: undoes × and Clear while the picker stays open', () => {
    const onChange = open({ mode: 'single', selected: ['UI'] })
    removeBtn('UI').click()
    expect(onChange).toHaveBeenLastCalledWith([])
    undo()
    expect(onChange).toHaveBeenLastCalledWith(['UI'])
    expect(selectedNames()).toEqual(['UI'])
    expect(hasActivePicker()).toBe(true)
    clearBtn().click()
    expect(onChange).toHaveBeenLastCalledWith([])
    undo()
    expect(onChange).toHaveBeenLastCalledWith(['UI'])
    redo()
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(section()).toBeNull()
    expect(hasActivePicker()).toBe(true)
  })

  describe('search input precedence', () => {
    it('undoes typed text a word at a time and redoes it, before any picker step', () => {
      const leaked = vi.fn()
      document.addEventListener('keydown', leaked)
      try {
        const onChange = open({ options: ['UI', 'API', 'Docs', 'Doc tools'] })
        clickValue('API')
        typeChars('doc tools')
        expect(listNames()).toEqual(['Doc tools'])

        const e = undo()
        expect(e.defaultPrevented).toBe(true)
        expect(input().value).toBe('doc ')
        expect(listNames()).toEqual(['Doc tools', 'Docs'])
        undo()
        expect(input().value).toBe('')
        expect(listNames()).toEqual(['Doc tools', 'Docs', 'UI'])
        expect(onChange).toHaveBeenCalledTimes(1)

        // Redo the typing (the input is empty now, but undone typing is the newest change).
        expect(redo().defaultPrevented).toBe(true)
        expect(input().value).toBe('doc ')
        redo({ ctrl: true })
        expect(input().value).toBe('doc tools')
        expect(input().selectionStart).toBe(9)
        // Nothing left to redo while the query has text: swallowed, the picker is untouched.
        expect(redo().defaultPrevented).toBe(true)
        expect(selectedNames()).toEqual(['API'])
        expect(onChange).toHaveBeenCalledTimes(1)
        expect(leaked).not.toHaveBeenCalled()
      } finally {
        document.removeEventListener('keydown', leaked)
      }
    })

    it('with the query undone to empty, the next Cmd+Z undoes the picker; a picker step drops query redo', () => {
      const onChange = open()
      clickValue('API')
      typeChars('ab')
      undo()
      expect(input().value).toBe('')
      undo() // picker undo
      expect(onChange).toHaveBeenLastCalledWith([])
      redo() // picker redo, not the query: the picker step is newer
      expect(onChange).toHaveBeenLastCalledWith(['API'])
      expect(input().value).toBe('')
    })

    it('undoes a row click made while filtering before the filter text (newest first)', () => {
      const onChange = open()
      typeChars('ap')
      clickValue('API')
      expect(input().value).toBe('ap')
      undo()
      expect(onChange).toHaveBeenLastCalledWith([])
      expect(input().value).toBe('ap')
      undo()
      expect(input().value).toBe('')
      redo()
      expect(input().value).toBe('ap')
      redo()
      expect(onChange).toHaveBeenLastCalledWith(['API'])
    })

    it('brings erased filter text back before touching the selection', () => {
      const onChange = open()
      clickValue('API')
      typeChars('doc')
      backspace(3)
      expect(input().value).toBe('')
      undo()
      expect(input().value).toBe('doc')
      expect(onChange).toHaveBeenCalledTimes(1)
      undo()
      expect(input().value).toBe('')
      expect(onChange).toHaveBeenCalledTimes(1)
      undo()
      expect(onChange).toHaveBeenLastCalledWith([])
    })

    it('new typing drops the picker redo steps; a picker change drops the typing redo steps', () => {
      const onChange = open()
      clickValue('API')
      undo()
      typeChars('x')
      redo() // nothing to redo: the click was undone before the typing
      expect(onChange).toHaveBeenCalledTimes(2)
      undo()
      expect(input().value).toBe('')
      clickValue('UI')
      redo()
      expect(input().value).toBe('')
    })

    it('Cmd+Y redoes like Cmd+Shift+Z', () => {
      const onChange = open()
      clickValue('API')
      undo()
      const e = new KeyboardEvent('keydown', { key: 'y', metaKey: true, bubbles: true, cancelable: true })
      input().dispatchEvent(e)
      expect(e.defaultPrevented).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith(['API'])
    })

    it('groups Backspace deletions by word; undo selects the restored text', () => {
      open()
      typeChars('ui api')
      backspace(4)
      expect(input().value).toBe('ui')
      undo()
      expect(input().value).toBe('ui ')
      undo()
      expect(input().value).toBe('ui api')
      expect([input().selectionStart, input().selectionEnd]).toEqual([3, 6])
    })

    it('takes the shortcut when the input is empty (also right after a create) and never leaks it', () => {
      const leaked = vi.fn()
      document.addEventListener('keydown', leaked)
      try {
        const onChange = open({ allowCreate: true })
        type('Perf')
        pressEnter()
        expect(input().value).toBe('')
        const e = undo()
        expect(e.defaultPrevented).toBe(true)
        expect(onChange).toHaveBeenLastCalledWith([])
        expect(listNames()).toEqual(['API', 'Docs', 'UI'])
        // Cleared query text is not restored.
        expect(input().value).toBe('')
        // Nothing left to undo: still swallowed.
        expect(undo().defaultPrevented).toBe(true)
        expect(redo({ ctrl: true }).defaultPrevented).toBe(true)
        expect(selectedNames()).toEqual(['Perf'])
        expect(leaked).not.toHaveBeenCalled()
      } finally {
        document.removeEventListener('keydown', leaked)
      }
    })

    it('handles the shortcut when focus fell back to <body>, and stops listening once closed', () => {
      const onChange = open()
      clickValue('UI')
      undo({ target: document.body })
      expect(onChange).toHaveBeenLastCalledWith([])
      closeActivePicker()
      const e = undo({ target: document.body })
      expect(e.defaultPrevented).toBe(false)
    })

    it('ignores the shortcut in other editable fields on the page', () => {
      const onChange = open()
      clickValue('UI')
      const other = document.createElement('textarea')
      document.body.appendChild(other)
      expect(undo({ target: other }).defaultPrevented).toBe(false)
      expect(onChange).toHaveBeenCalledTimes(1)
    })
  })

  describe('with the U-29 edit menu', () => {
    const edit = () => ({
      sanitize: (raw: string) => raw.trim() || null,
      rename: vi.fn(),
      usage: () => ({ tasks: 0, projects: 0 }),
      remove: vi.fn(),
    })
    const menuInput = () =>
      document.querySelector<HTMLInputElement>('[data-latm-option-edit-menu] [data-latm-option-rename-input]')!

    it("leaves the shortcut to the edit menu's rename input", () => {
      const onChange = open({ edit: edit() })
      clickValue('UI')
      document.querySelector<HTMLButtonElement>('[data-latm-option-edit="UI"]')!.click()
      expect(undo({ target: menuInput() }).defaultPrevented).toBe(false)
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(selectedNames()).toEqual(['UI'])
    })

    it('takes the shortcut on a non-text control of the edit menu (e.g. after picking a color)', () => {
      const onChange = open({ edit: edit(), onColorChange: vi.fn() })
      clickValue('UI')
      document.querySelector<HTMLButtonElement>('[data-latm-option-edit="UI"]')!.click()
      const swatch = document.querySelector<HTMLButtonElement>('[data-latm-option-edit-menu] [data-swatch-color]')!
      expect(undo({ target: swatch }).defaultPrevented).toBe(true)
      expect(onChange).toHaveBeenLastCalledWith([])
    })

    it('a rename from the edit menu drops the session history', () => {
      const handlers = edit()
      const onChange = open({ edit: handlers })
      clickValue('UI')
      document.querySelector<HTMLButtonElement>('[data-latm-option-edit="UI"]')!.click()
      menuInput().value = 'Frontend'
      document.querySelector<HTMLButtonElement>('[data-latm-option-rename-save]')!.click()
      expect(handlers.rename).toHaveBeenCalledWith('UI', 'Frontend')
      expect(selectedNames()).toEqual(['Frontend'])

      expect(undo().defaultPrevented).toBe(true)
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(selectedNames()).toEqual(['Frontend'])
      // New changes after the rename are undoable again.
      clickValue('API')
      undo()
      expect(onChange).toHaveBeenLastCalledWith(['Frontend'])
    })
  })

  it('labels picker: undoing a created label removes it from the labels and the list; redo re-adds it', () => {
    const task = createTaskRecord({ labels: ['Bug'] })
    const store = createMockStore({ tasks: [task] })
    const onChange = vi.fn((labels: string[]) => {
      store.upsertLocalEntity({ ...store.getTask(task.originalName)!, labels })
    })
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: task.labels,
      availableLabels: ['Bug', 'UI'],
      labelColors: {},
      onChange,
      live: liveEntityLabels(store, 'task', task.originalName),
    })
    type('Perf')
    pressEnter()
    expect(store.getTask(task.originalName)!.labels).toEqual(['Bug', 'Perf'])

    undo({ ctrl: true })
    expect(store.getTask(task.originalName)!.labels).toEqual(['Bug'])
    expect(selectedNames()).toEqual(['Bug'])
    expect(listNames()).toEqual(['UI'])

    redo({ ctrl: true })
    expect(store.getTask(task.originalName)!.labels).toEqual(['Bug', 'Perf'])
    expect(selectedNames()).toEqual(['Bug', 'Perf'])
    // The picker's own writes landing keep its history: undo still works.
    undo()
    expect(store.getTask(task.originalName)!.labels).toEqual(['Bug'])
  })

  it('an outside change (e.g. a sync) drops the session history', () => {
    const task = createTaskRecord({ labels: [] })
    const store = createMockStore({ tasks: [task] })
    const onChange = vi.fn((labels: string[]) => {
      store.upsertLocalEntity({ ...store.getTask(task.originalName)!, labels })
    })
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: [],
      availableLabels: ['Bug', 'UI'],
      labelColors: {},
      onChange,
      live: liveEntityLabels(store, 'task', task.originalName),
    })
    clickValue('Bug')
    store.upsertLocalEntity({ ...store.getTask(task.originalName)!, labels: ['UI'] })
    expect(selectedNames()).toEqual(['UI'])
    undo()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(selectedNames()).toEqual(['UI'])
  })
})

describe('custom multi-select dialog undo/redo of a created option (U-34)', () => {
  const DEFS: CustomPropertyDef[] = [
    {
      key: 'areas',
      label: 'Areas',
      type: 'multi-select',
      appliesTo: 'task',
      options: [{ value: 'UI' }, { value: 'API' }],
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
    renderTaskHeader(container, ctx, task, { subtasksCollapsed: true, expandedSubtasks: new Set(), propsShowEmpty: true })
    container.querySelector<HTMLElement>('[data-latm-cprop-row="areas"]')!.click()
    const options = () => store.settings.customProperties.find((d) => d.key === 'areas')!.options
    return { ctx, task, options }
  }

  it('removes the option from the value, the list and the definition; redo restores all three', () => {
    const { ctx, task, options } = mount({ areas: 'UI' })
    type('Perf')
    pressEnter()
    expect(options()!.map((o) => o.value)).toEqual(['UI', 'API', 'Perf'])
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', ['UI', 'Perf'])
    // Give it a color: redo brings it back with it.
    document.querySelector<HTMLButtonElement>('[data-latm-option-edit="Perf"]')!.click()
    document
      .querySelector<HTMLButtonElement>('[data-latm-option-edit-menu="Perf"] [data-swatch-color="#22c55e"]')!
      .click()

    undo()
    // Undo closes the edit menu of the value it removes.
    expect(document.querySelector('[data-latm-option-edit-menu]')).toBeNull()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', ['UI'])
    expect(options()).toEqual([{ value: 'UI' }, { value: 'API' }])
    expect(listNames()).toEqual(['API'])
    expect(selectedNames()).toEqual(['UI'])

    redo()
    expect(options()).toEqual([{ value: 'UI' }, { value: 'API' }, { value: 'Perf', color: '#22c55e' }])
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', ['UI', 'Perf'])
    expect(selectedNames()).toEqual(['UI', 'Perf'])
  })

  it('undoing selection of an existing option keeps it configured', () => {
    const { ctx, task, options } = mount({})
    clickValue('API')
    undo()
    expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'areas', null)
    expect(options()!.map((o) => o.value)).toEqual(['UI', 'API'])
    expect(listNames()).toEqual(['UI', 'API'])
  })
})
