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
import { visibleAnchorRect } from './popoverPosition'
import {
  closePopover,
  getPopoverTrigger,
  listPopoverTriggers,
  popoverKeyAround,
  setPopoverTrigger,
  type PopoverTrigger,
} from './popoverManager'

/** The surfaces holding at most one trigger per property id (it may consist of several controls). */
const SURFACE_SELECTORS = [
  '.latm-task-row',
  '.latm-proj-list-row',
  '.latm-proj-row',
  '.latm-proj-card',
  '.latm-cal-item',
  '.latm-group-header',
  '[data-latm-props-table]',
  '[data-latm-header-pills]',
  '[data-latm-bulk-bar]',
  '[data-latm-field]',
  '[data-latm-mount="inline-pill"]',
  '[data-latm-comment-pill]',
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

/** Anchors that are not the tagged control itself: a table row's value cell, a task row's project or parent pill. */
const ANCHOR_PARTS = ['.latm-props-value', '.latm-row-proj-pill'] as const

/**
 * The actions menu opens pickers anchored to what it was opened from: its button, a drag handle or a
 * Calendar item, whose click opens no picker.
 */
const MENU_ANCHOR_SELECTOR = '.latm-drag-handle, .latm-cal-item, [aria-haspopup="menu"]'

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
  // The project or parent pill of a task row is anchored as a whole, around its tagged button.
  const control = anchor.closest(CONTROL_SELECTOR) ?? anchor.querySelector(CONTROL_SELECTOR)
  const anchorPart = ANCHOR_PARTS.find((selector) => anchor.matches(selector)) ?? null
  return { id, control: controlKey(control), anchorPart, ...describeSurface(anchor) }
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

/** What tells a surface from others of its kind in the same mount. */
const SURFACE_ID_ATTRS = ['data-latm-task-ticket', 'data-latm-project-ticket'] as const

/**
 * The visible element now standing where the picker open under `key` was opened from: its trigger
 * after a re-render, or the form of it a narrower or wider row shows instead. `null` when there is
 * none, or when several could be it.
 */
export function findCurrentTrigger(key: string): HTMLElement | null {
  const opened = getPopoverTrigger(key)
  if (!opened || (!opened.control && !opened.anchorPart)) return null
  const { surface, surfaceKind, mount, control, anchorPart } = opened
  let surfaces = [surface]
  if (!surface.isConnected) {
    if (!surfaceKind || !mount?.isConnected) return null
    surfaces = Array.from(mount.querySelectorAll(surfaceKind)).filter((el) =>
      SURFACE_ID_ATTRS.every((attr) => el.getAttribute(attr) === surface.getAttribute(attr))
    )
  }
  const found: HTMLElement[] = []
  for (const el of surfaces) {
    // Several controls of one surface are parts of the same trigger: the first one shown counts.
    const controls = control
      ? [el, ...el.querySelectorAll(CONTROL_SELECTOR)].filter((c) => controlKey(c) === control)
      : [el]
    const match = controls
      .map((c) => (anchorPart ? c.querySelector(anchorPart) ?? c.closest(anchorPart) : c) as HTMLElement | null)
      .find((c) => visibleAnchorRect(c) !== null)
    if (match) found.push(match)
  }
  return found.length === 1 ? found[0] : null
}

/**
 * Runs `open` (which opens a picker anchored at `anchor`) unless this click is a second one on the
 * trigger of the open picker: then the picker is dismissed. A picker opened from another trigger is
 * closed first, except the popover `anchor` itself is in (a Task pill in a comment). `id` names the property and what it belongs to (`task:T-1:labels`).
 */
export function togglePicker(anchor: HTMLElement, id: string, open: () => void): void {
  if (anchor.matches(MENU_ANCHOR_SELECTOR)) {
    open()
    // Only for `findCurrentTrigger`: no `control` and an id of its own, so no click dismisses it.
    const surface = describeSurface(anchor)
    setPopoverTrigger(anchor, { id: `menu:${id}`, control: null, anchorPart: MENU_ANCHOR_SELECTOR, ...surface })
    return
  }
  const clicked = describeTrigger(anchor, id)
  const hostKey = popoverKeyAround(anchor)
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
