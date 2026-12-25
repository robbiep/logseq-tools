import { asHostElement, PLUGIN_UI_SELECTOR } from './dom'

/**
 * Lets `Cmd+K` drop what is being typed (T-21274). Some fields save on `blur` and others keep their
 * draft, so a field with either behavior listens for this event and resets itself. Fields that are
 * only saved explicitly and go away with their popover or dialog need nothing.
 */
const DISCARD_INPUT_EVENT = 'latm-discard-input'

/** Runs `discard` when the input focused in `el` (or `el` itself) is to be dropped unsaved. */
export function onDiscardInput(el: HTMLElement, discard: () => void): void {
  el.addEventListener(DISCARD_INPUT_EVENT, discard)
}

/** Drops the unsaved input of the focused plugin field. Call it before anything closes or blurs. */
export function discardFocusedInput(doc: Document): void {
  const active = asHostElement(doc.activeElement)
  if (!active?.closest(PLUGIN_UI_SELECTOR)) return
  active.dispatchEvent(new Event(DISCARD_INPUT_EVENT, { bubbles: true }))
}
