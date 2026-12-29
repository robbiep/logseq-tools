/**
 * Confirmation the option picker's `Clear` button opens before it removes two or more
 * selected values (T-21280). The parent picker reuses it, with its own `title` and `confirmLabel`,
 * to warn that a task will leave its project (T-21226).
 *
 * A child popover of the picker like the option edit menu (`POPOVER_KEYS.pickerClearConfirm`,
 * parent `picker`), not a modal: a modal shell closes every open popover, the picker included.
 * While it is open the picker leaves `Esc` and outside clicks to it (`hasOpenChildPopover`), and
 * closing the picker closes it. A press inside the picker is left to the picker, which dismisses
 * the confirmation without acting on the control pressed.
 *
 * Hooks: `[data-latm-picker-clear-confirmation]` root, `[data-latm-picker-clear-confirm]`,
 * `[data-latm-picker-clear-cancel]`.
 */
import { createBasePopover } from './pickers'
import { POPOVER_KEYS } from './popoverManager'
import { stopTypingEvents, toAnchorRect } from './popoverPosition'

export interface PickerClearConfirmOptions {
  /** Property name, as in the picker's Selected header. */
  name: string
  /** Header (default `Clear <name>`). */
  title?: string
  /** Text of the confirming button (default `Clear`, styled as destructive). */
  confirmLabel?: string
  /** What confirming does, e.g. `Remove all 3 selected values?`. */
  message: string
  /** How many of the values the picker's search hides; the confirmation says so when any are. */
  hidden: number
  /** Runs after the confirmation closed, only when the user confirmed. */
  onConfirm: () => void
  /** Called once when it closes (any way), before `onConfirm`. */
  onClose: () => void
}

/** Opens the confirmation at `trigger`; returns its `close` (dismisses without confirming). */
export function openPickerClearConfirm(
  doc: Document,
  trigger: HTMLElement,
  opts: PickerClearConfirmOptions
): () => void {
  const title = opts.title ?? `Clear ${opts.name}`
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    toAnchorRect(trigger),
    title,
    'latm-option-edit-menu',
    {
      mount: 'picker-clear-confirm',
      header: title,
      key: POPOVER_KEYS.pickerClearConfirm,
      parent: POPOVER_KEYS.picker,
      keepOpenOnSelector: '.latm-option-picker',
    }
  )
  pop.setAttribute('data-latm-picker-clear-confirmation', '')
  // Enter / Space on its buttons must not reach Logseq's shortcuts.
  stopTypingEvents(pop)
  onClose(opts.onClose)

  const button = (className: string, attr: string, label: string, onClick: () => void) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `latm-btn latm-btn-sm ${className} forbid-edit`.replace(/\s+/g, ' ')
    btn.setAttribute(attr, '')
    btn.textContent = label
    btn.addEventListener('click', onClick)
    return btn
  }

  const section = doc.createElement('div')
  section.className = 'latm-option-edit-section latm-option-edit-confirm'
  const message = doc.createElement('div')
  message.className = 'latm-option-edit-message'
  message.textContent =
    opts.hidden > 0 ? `${opts.message} This includes ${opts.hidden} hidden by the search.` : opts.message
  const actions = doc.createElement('div')
  actions.className = 'latm-option-edit-actions'
  const confirm = button(opts.confirmLabel ? 'latm-btn-primary' : 'latm-btn-danger', 'data-latm-picker-clear-confirm', opts.confirmLabel ?? 'Clear', () => {
    // Dismissed already (e.g. the picker closed under a pending click): nothing to confirm.
    if (!pop.isConnected) return
    close()
    opts.onConfirm()
  })
  actions.append(button('', 'data-latm-picker-clear-cancel', 'Cancel', close), confirm)
  section.append(message, actions)
  pop.appendChild(section)

  reposition()
  attachGlobalListeners()
  // Next tick: past the picker's own deferred focus of its search input.
  setTimeout(() => {
    if (confirm.isConnected) confirm.focus()
  }, 0)
  return close
}
