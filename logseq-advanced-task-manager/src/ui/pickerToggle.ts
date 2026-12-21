/**
 * Second click on a property trigger dismisses its open picker (T-21158).
 *
 * Every control that opens a property picker opens it through `togglePicker`, which remembers what
 * the picker was opened from. A real second click reaches us in two steps: its `mousedown` is an
 * outside press, so the picker closes (`noteOutsidePress` records its trigger first), then its
 * `click` asks to open the picker again and `togglePicker` drops that request. A click without a
 * `mousedown` (keyboard) finds the picker still open and closes it.
 *
 * A trigger is recognized by property id + surface (its row, card, table, pills row, bulk bar,
 * ...), not by element: pickers that stay open after an edit often outlive the control, or the
 * whole row, they were opened from.
 */
import {
  closePopover,
  getPopoverTrigger,
  listPopoverTriggers,
  setPopoverTrigger,
  type PopoverTrigger,
} from './popoverManager'

/** The surfaces holding at most one trigger per property id (it may consist of several controls). */
const SURFACE_SELECTORS = [
  '.latm-task-row',
  '.latm-proj-list-row',
  '.latm-proj-row',
  '.latm-proj-card',
  '.latm-group-header',
  '[data-latm-props-table]',
  '[data-latm-header-pills]',
  '[data-latm-bulk-bar]',
  '[data-latm-field]',
  '[data-latm-mount="inline-pill"]',
] as const

/** The actions menu opens pickers anchored to its own button / drag handle, which opens the menu, not a picker. */
const MENU_ANCHOR_SELECTOR = '.latm-drag-handle, [aria-haspopup="menu"]'

function describeTrigger(anchor: HTMLElement, id: string): PopoverTrigger {
  const surface = anchor.closest(SURFACE_SELECTORS.join(', ')) ?? anchor
  return {
    id,
    surface,
    surfaceKind: SURFACE_SELECTORS.find((selector) => surface.matches(selector)) ?? '',
    mount: surface.closest('[data-latm-mount]'),
  }
}

function isSameTrigger(opened: PopoverTrigger, clicked: PopoverTrigger): boolean {
  if (opened.id !== clicked.id) return false
  if (opened.surface === clicked.surface) return true
  // Still on the page: the click landed on another surface showing the same property. Otherwise a
  // re-render replaced it, and its successor is the same kind of surface in the same mount.
  if (opened.surface.isConnected) return false
  return opened.surfaceKind === clicked.surfaceKind && opened.mount === clicked.mount
}

/** The trigger of the picker closed by the mouse press in progress, until its click is over. */
let pressed: { trigger: PopoverTrigger; forget: () => void } | null = null

/**
 * Pickers call this from their outside-`mousedown` handler right before closing, so the click
 * completing that press does not reopen the picker from the same trigger.
 */
export function noteOutsidePress(doc: Document, key: string, e: MouseEvent): void {
  const trigger = getPopoverTrigger(key)
  if (!trigger || e.button !== 0) return
  pressed?.forget()
  const forget = () => {
    doc.removeEventListener('mousedown', forget, true)
    doc.removeEventListener('keydown', forget, true)
    doc.removeEventListener('click', onClick, true)
    if (pressed === note) pressed = null
  }
  // After the click's own handlers ran.
  const onClick = () => void setTimeout(forget, 0)
  const note = { trigger, forget }
  pressed = note
  // The current `mousedown` does not reach a listener added while it is being dispatched here.
  doc.addEventListener('mousedown', forget, true)
  doc.addEventListener('keydown', forget, true)
  doc.addEventListener('click', onClick, true)
}

/**
 * Runs `open` (which opens a picker anchored at `anchor`) unless this click is a second one on the
 * trigger of the open picker: then the picker is dismissed. A picker opened from another trigger is
 * closed first. `id` names the property and what it belongs to (`task:T-1:labels`).
 */
export function togglePicker(anchor: HTMLElement, id: string, open: () => void): void {
  if (anchor.matches(MENU_ANCHOR_SELECTOR)) {
    open()
    return
  }
  const clicked = describeTrigger(anchor, id)
  let dismiss = pressed !== null && isSameTrigger(pressed.trigger, clicked)
  pressed?.forget()
  for (const [key, opened] of listPopoverTriggers()) {
    if (isSameTrigger(opened, clicked)) dismiss = true
    closePopover(key)
  }
  if (dismiss) return
  open()
  setPopoverTrigger(anchor, clicked)
}
