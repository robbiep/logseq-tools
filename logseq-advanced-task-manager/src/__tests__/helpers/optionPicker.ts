/** DOM helpers for option picker tests (`openOptionPicker`, labels / custom select dialogs). */
import { vi } from 'vitest'
import { openOptionPicker, type OptionPickerOptions } from '../../ui/pickers'

export const ANCHOR = { top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 }

export const pop = () => document.querySelector<HTMLElement>('.latm-option-picker')
export const section = () => document.querySelector<HTMLElement>('[data-latm-labels-selected]')
export const list = () => pop()!.querySelector<HTMLElement>('.latm-popover-list')!
export const input = () => pop()!.querySelector<HTMLInputElement>('.latm-popover-search')!
export const names = (root: ParentNode | null) =>
  root ? Array.from(root.querySelectorAll('.latm-popover-item-label')).map((el) => el.textContent) : []
export const selectedNames = () => names(section())
export const listNames = () => names(list())
export const clickValue = (name: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-popover-item'))
    .find((b) => b.querySelector('.latm-popover-item-label')?.textContent === name)!
    .click()
export const removeBtn = (value: string) =>
  document.querySelector<HTMLButtonElement>(`[data-latm-label-remove="${value}"]`)!
export const clearBtn = () => document.querySelector<HTMLButtonElement>('[data-latm-labels-clear]')!
/** The open `Clear` confirmation (T-21280) and its buttons. */
export const clearConfirmation = () =>
  document.querySelector<HTMLElement>('[data-latm-picker-clear-confirmation]')
export const confirmClearBtn = () =>
  document.querySelector<HTMLButtonElement>('[data-latm-picker-clear-confirm]')!
/** Clicks `Clear` and confirms it. */
export const clearAll = () => {
  clearBtn().click()
  confirmClearBtn().click()
}
/** Sets the search input to `value` in one edit. */
export const type = (value: string) => {
  input().value = value
  input().dispatchEvent(new Event('input'))
}
export const pressEnter = () => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

/** Opens a multi-mode picker over `UI` / `API` / `Docs` (override with `extra`); returns its `onChange` mock. */
export function openTestPicker(extra: Partial<OptionPickerOptions> = {}) {
  const onChange = vi.fn()
  openOptionPicker(document, ANCHOR, {
    mode: 'multi',
    name: 'Areas',
    placeholder: 'Filter...',
    selected: [],
    options: ['UI', 'API', 'Docs'],
    onChange,
    colorOf: () => '#64748b',
    ...extra,
  })
  return onChange
}
