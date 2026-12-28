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

function notifyFocusedInput(doc: Document, event: string): void {
  const active = asHostElement(doc.activeElement)
  if (!active?.closest(PLUGIN_UI_SELECTOR)) return
  active.dispatchEvent(new Event(event, { bubbles: true }))
}

/** Drops the unsaved input of the focused plugin field. Call it before anything closes or blurs. */
export function discardFocusedInput(doc: Document): void {
  notifyFocusedInput(doc, DISCARD_INPUT_EVENT)
}

/**
 * The opposite, for the New Task shortcut (T-21306): a field whose text would be lost with its popover
 * puts it aside for the next time it opens.
 */
const KEEP_INPUT_EVENT = 'latm-keep-input'

/** Runs `keep` when the popover around the input focused in `el` is about to close. */
export function onKeepInput(el: HTMLElement, keep: () => void): void {
  el.addEventListener(KEEP_INPUT_EVENT, keep)
}

/** Has the focused plugin field keep its unsaved input. Call it before closing its popover. */
export function keepFocusedInput(doc: Document): void {
  notifyFocusedInput(doc, KEEP_INPUT_EVENT)
}
