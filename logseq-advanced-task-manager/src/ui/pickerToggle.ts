/**
 * Second click on a property trigger dismisses its open picker (T-21158).
 *
 * Every control that opens a property picker opens it from its click through `togglePicker`, which
 * remembers what the picker was opened from. The pickers' outside-`mousedown` handlers leave a press
 * on that trigger alone (`isTriggerPress`), so its click finds the picker still open and closes it.
 *
 * A trigger is recognized by property id + surface (its row, card, table, pills row, bulk bar,
 * ...), not by element: pickers that stay open after an edit often outlive the control, or the
 * whole row, they were opened from.
 */
import { asHostElement } from './dom'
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

/**
 * What a trigger control is tagged with at render time, so `isTriggerPress` can tell it from the
 * rest of its surface. `data-latm-picker` is for controls without a hook of their own.
 */
const CONTROL_ATTRS = [
  'data-latm-picker',
  'data-latm-header-pill',
  'data-latm-prop-row',
  'data-latm-row-action',
  'data-latm-bulk-action',
  'data-latm-field',
] as const
const CONTROL_SELECTOR = CONTROL_ATTRS.map((attr) => `[${attr}]`).join(', ')

/** The actions menu opens pickers anchored to its own button / drag handle, which opens the menu, not a picker. */
const MENU_ANCHOR_SELECTOR = '.latm-drag-handle, [aria-haspopup="menu"]'

/** On a base popover: its registry key. */
export const POPOVER_KEY_ATTR = 'data-latm-popover-key'

/** `<attr>=<value>` of the tagged control `el`; every part of one trigger has the same. */
function controlKey(el: Element | null): string | null {
  const attr = el && CONTROL_ATTRS.find((name) => el.hasAttribute(name))
  return attr ? `${attr}=${el.getAttribute(attr)}` : null
}

function describeSurface(anchor: HTMLElement): Pick<PopoverTrigger, 'surface' | 'surfaceKind' | 'mount'> {
  const surface = anchor.closest(SURFACE_SELECTORS.join(', ')) ?? anchor
  return {
    surface,
    surfaceKind: SURFACE_SELECTORS.find((selector) => surface.matches(selector)) ?? '',
    mount: surface.closest('[data-latm-mount]'),
  }
}

function describeTrigger(anchor: HTMLElement, id: string): PopoverTrigger {
  // The project pill of a task row is anchored as a whole, around its tagged button.
  const control = anchor.closest(CONTROL_SELECTOR) ?? anchor.querySelector(CONTROL_SELECTOR)
  return { id, control: controlKey(control), ...describeSurface(anchor) }
}

type Surface = ReturnType<typeof describeSurface>

function isSameSurface(opened: Surface, clicked: Surface): boolean {
  if (opened.surface === clicked.surface) return true
  // Still on the page: the click landed on another surface showing the same property. Otherwise a
  // re-render replaced it, and its successor is the same kind of surface in the same mount.
  if (opened.surface.isConnected) return false
  return opened.surfaceKind === clicked.surfaceKind && opened.mount === clicked.mount
}

/**
 * Whether the `mousedown` `e` is on the trigger of the picker open under `key`. Pickers must not
 * close on it: the click that follows does (`togglePicker`). Links inside a trigger keep their
 * click to themselves, so a press on one is an outside press.
 *
 * After a re-render this may also match the same control of a sibling row; that row's click then
 * switches pickers.
 */
export function isTriggerPress(key: string, e: MouseEvent): boolean {
  const opened = getPopoverTrigger(key)
  const target = asHostElement(e.target)
  if (!opened?.control || !target || e.button !== 0) return false
  const control = target.closest<HTMLElement>(CONTROL_SELECTOR)
  if (!control || controlKey(control) !== opened.control) return false
  const link = target.closest('a')
  if (link && control.contains(link)) return false
  return isSameSurface(opened, describeSurface(control))
}

/**
 * Runs `open` (which opens a picker anchored at `anchor`) unless this click is a second one on the
 * trigger of the open picker: then the picker is dismissed. A picker opened from another trigger is
 * closed first, except the popover `anchor` itself is in (a Task pill in a comment). `id` names the property and what it belongs to (`task:T-1:labels`).
 */
export function togglePicker(anchor: HTMLElement, id: string, open: () => void): void {
  if (anchor.matches(MENU_ANCHOR_SELECTOR)) {
    open()
    return
  }
  const clicked = describeTrigger(anchor, id)
  const hostKey = anchor.closest(`[${POPOVER_KEY_ATTR}]`)?.getAttribute(POPOVER_KEY_ATTR)
  let dismiss = false
  for (const [key, opened] of listPopoverTriggers()) {
    if (key === hostKey) continue
    if (opened.id === clicked.id && isSameSurface(opened, clicked)) dismiss = true
    closePopover(key)
  }
  if (dismiss) return
  open()
  setPopoverTrigger(anchor, clicked)
}
