/** The option picker's `Clear` confirmation (T-21280, `ui/pickerClearConfirm.ts`). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createModalShell, closeActiveModal } from '../ui/modals'
import {
  closeActivePicker,
  hasActivePicker,
  liveEntityLabels,
  openLabelsPicker,
  type OptionPickerListHost,
} from '../ui/pickers'
import { closeAllPopovers, hasAnyActivePopover } from '../ui/popoverManager'
import { createMockStore, createTaskRecord } from './helpers/factories'
import {
  ANCHOR,
  clearAll,
  clearBtn,
  clearConfirmation,
  confirmClearBtn,
  input,
  listNames,
  openTestPicker as open,
  removeBtn,
  selectedNames,
  type,
} from './helpers/optionPicker'

const tick = () => new Promise((r) => setTimeout(r, 0))
const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(e)
  return e
}
/** A real mouse click: `mousedown`, then `click`. */
const mouseClick = (target: Element) => {
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}
const cancelBtn = () => document.querySelector<HTMLButtonElement>('[data-latm-picker-clear-cancel]')!

/** A labels picker following a task in a store. */
function openLive(labels: string[]) {
  const task = createTaskRecord({ labels })
  const store = createMockStore({ tasks: [task] })
  const setLabels = (next: string[]) =>
    store.upsertLocalEntity({ ...store.getTask(task.originalName)!, labels: next })
  const onChange = vi.fn(setLabels)
  openLabelsPicker(document, ANCHOR, {
    selectedLabels: labels,
    availableLabels: ['Bug', 'Ops', 'UI'],
    labelColors: {},
    onChange,
    live: liveEntityLabels(store, 'task', task.originalName),
  })
  return { store, task, setLabels, onChange }
}

describe('picker Clear confirmation (T-21280)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActiveModal()
    closeAllPopovers()
    document.body.innerHTML = ''
  })

  it('Clear asks first, with focus on the confirm button, and changes nothing yet', async () => {
    const onChange = open({ selected: ['UI', 'API'] })
    clearBtn().click()
    await tick()
    expect(clearConfirmation()!.getAttribute('role')).toBe('dialog')
    expect(clearConfirmation()!.textContent).toContain('2')
    expect(document.activeElement).toBe(confirmClearBtn())
    expect(onChange).not.toHaveBeenCalled()
    expect(selectedNames()).toEqual(['API', 'UI'])
  })

  it.each(['single', 'multi'] as const)('%s mode: Clear with one value removes it without asking', (mode) => {
    const onChange = open({ mode, selected: ['UI'] })
    clearBtn().focus()
    clearBtn().click()
    expect(clearConfirmation()).toBeNull()
    expect(onChange.mock.calls).toEqual([[[]]])
    expect(hasActivePicker()).toBe(true)
    expect(document.activeElement).toBe(input())
    press(input(), 'z', { metaKey: true })
    expect(onChange).toHaveBeenLastCalledWith(['UI'])
  })

  it('counts values the search hides, also when it shows only one', () => {
    const onChange = open({ selected: ['UI', 'API', 'Docs'] })
    type('api')
    clearAll()
    expect(onChange).toHaveBeenLastCalledWith([])
    press(input(), 'z', { metaKey: true })
    clearBtn().click()
    expect(clearConfirmation()!.textContent).toContain('all 3')
    expect(clearConfirmation()!.textContent).toContain('2 hidden')
  })

  it('with a custom list, a late result dismisses it and a press in the list does nothing', async () => {
    let host!: OptionPickerListHost
    const picked = vi.fn()
    const onChange = open({
      selected: ['UI', 'API'],
      customList: (h) => {
        host = h
        const row = document.createElement('button')
        row.addEventListener('mousedown', picked)
        row.addEventListener('click', picked)
        h.container.appendChild(row)
        return { refresh: () => {}, handleKeyDown: () => false, destroy: () => {} }
      },
    })
    clearBtn().click()
    await tick()
    mouseClick(host.container.querySelector('button')!)
    expect(clearConfirmation()).toBeNull()
    expect(picked).not.toHaveBeenCalled()

    clearBtn().click()
    host.addValues(['Docs'])
    expect(clearConfirmation()).toBeNull()
    expect(onChange.mock.calls).toEqual([[['UI', 'API', 'Docs']]])
  })

  it('confirming clears once and refocuses the picker', async () => {
    const onChange = open({ selected: ['UI', 'API'] })
    clearBtn().click()
    await tick()
    confirmClearBtn().click()
    expect(onChange.mock.calls).toEqual([[[]]])
    expect(clearConfirmation()).toBeNull()
    expect(hasActivePicker()).toBe(true)
    expect(document.activeElement).toBe(input())
  })

  it('undoes and redoes a confirmed clear in one step', () => {
    const onChange = open({ selected: ['UI', 'API'] })
    clearAll()
    press(input(), 'z', { metaKey: true })
    expect(onChange).toHaveBeenLastCalledWith(['UI', 'API'])
    press(input(), 'y', { ctrlKey: true })
    expect(onChange).toHaveBeenLastCalledWith([])
    expect(onChange).toHaveBeenCalledTimes(3)
  })

  it('swallows the undo shortcut while open: neither the picker nor Logseq acts on it', async () => {
    const onChange = open({ selected: ['UI', 'API', 'Docs'] })
    removeBtn('API').click()
    clearBtn().click()
    await tick()
    const leaked = vi.fn()
    document.addEventListener('keydown', leaked)
    try {
      expect(press(confirmClearBtn(), 'z', { metaKey: true }).defaultPrevented).toBe(true)
      press(document.body, 'z', { metaKey: true })
      expect(leaked).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', leaked)
    }
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(clearConfirmation()).not.toBeNull()
  })

  it.each<[string, () => void]>([
    ['Cancel', () => cancelBtn().click()],
    ['Esc', () => void press(confirmClearBtn(), 'Escape')],
    ['a click elsewhere on the page', () => mouseClick(document.body)],
    ['a click on another option', () => mouseClick(document.querySelector('.latm-popover-list button')!)],
    ['a click on a row ×', () => mouseClick(removeBtn('UI'))],
    ['a second click on Clear', () => mouseClick(clearBtn())],
  ])('%s closes only the confirmation', async (_name, dismiss) => {
    const onChange = open({ selected: ['UI', 'API'] })
    clearBtn().click()
    await tick()
    dismiss()
    expect(clearConfirmation()).toBeNull()
    expect(hasActivePicker()).toBe(true)
    expect(document.activeElement).toBe(input())
    expect(onChange).not.toHaveBeenCalled()
    expect(selectedNames()).toEqual(['API', 'UI'])

    // The picker works normally again.
    mouseClick(removeBtn('UI'))
    expect(onChange).toHaveBeenLastCalledWith(['API'])
    expect(clearConfirmation()).toBeNull()
    press(input(), 'Escape')
    expect(hasActivePicker()).toBe(false)
  })

  it('in a modal, Esc and backdrop clicks close the confirmation, then the picker, then the modal', async () => {
    const { backdrop } = createModalShell(document, 'Edit')
    open({ selected: ['UI', 'API'] })
    clearBtn().click()
    await tick()
    press(confirmClearBtn(), 'Escape')
    expect(clearConfirmation()).toBeNull()
    expect(hasActivePicker()).toBe(true)

    clearBtn().click()
    await tick()
    mouseClick(backdrop)
    expect(clearConfirmation()).toBeNull()
    expect(hasActivePicker()).toBe(true)
    mouseClick(backdrop)
    expect(hasActivePicker()).toBe(false)
    expect(backdrop.isConnected).toBe(true)
    mouseClick(backdrop)
    expect(backdrop.isConnected).toBe(false)
  })

  // Reached with Shift+Tab, so without a mousedown in the picker.
  it('typing or opening an edit menu from the keyboard dismisses it', () => {
    const onChange = open({ selected: ['UI', 'API'], onColorChange: vi.fn() })
    clearBtn().click()
    type('ap')
    expect(clearConfirmation()).toBeNull()

    clearBtn().click()
    document.querySelector<HTMLButtonElement>('[data-latm-option-edit="API"]')!.click()
    expect(clearConfirmation()).toBeNull()
    expect(document.querySelector('[data-latm-option-edit-menu="API"]')).not.toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes the focus back after a press on the page, but not from a field', async () => {
    open({ selected: ['UI', 'API'] })
    const field = document.createElement('input')
    document.body.appendChild(field)
    // What browsers do after `mousedown`; jsdom doesn't.
    const pressOn = (target: HTMLElement) => {
      mouseClick(target)
      ;(document.activeElement as HTMLElement).blur()
      if (target === field) field.focus()
    }
    for (const [target, focused] of [[document.body, input()], [field, field]] as const) {
      clearBtn().click()
      await tick()
      pressOn(target)
      await tick()
      expect(clearConfirmation()).toBeNull()
      expect(document.activeElement).toBe(focused)
    }
  })

  it('Clear announces a dialog only while it would open one', () => {
    open({ selected: ['UI', 'API'] })
    expect(clearBtn().getAttribute('aria-haspopup')).toBe('dialog')
    removeBtn('UI').click()
    expect(clearBtn().hasAttribute('aria-haspopup')).toBe(false)
  })

  it('closes with the picker, without clearing', () => {
    const onChange = open({ selected: ['UI', 'API'] })
    clearBtn().click()
    const confirm = confirmClearBtn()
    closeActivePicker()
    expect(clearConfirmation()).toBeNull()
    expect(hasAnyActivePopover()).toBe(false)
    confirm.click()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('an outside change dismisses it and keeps the picker open on the new values', () => {
    const { setLabels, onChange } = openLive(['Bug', 'Ops'])
    clearBtn().click()
    const confirm = confirmClearBtn()
    setLabels(['Ops', 'UI'])
    expect(clearConfirmation()).toBeNull()
    confirm.click()
    expect(onChange).not.toHaveBeenCalled()
    expect(selectedNames()).toEqual(['Ops', 'UI'])
    expect(listNames()).toEqual(['Bug'])
  })

  it('closes with the picker when the entity is deleted', () => {
    const { store, task, onChange } = openLive(['Bug', 'Ops'])
    clearBtn().click()
    vi.spyOn(store, 'getTask').mockReturnValue(null)
    store.notify()
    expect(store.getTask(task.originalName)).toBeNull()
    expect(clearConfirmation()).toBeNull()
    expect(hasActivePicker()).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })
})
