import { asHostElement } from './dom'
import { isReorderActive } from './dragReorder'
import { hasAnyActivePopover } from './popoverManager'
import { escapeKeyTargets, OVERLAY_CONTEXT_SELECTOR, TEXT_INPUT_SELECTOR } from './selectionController'

/**
 * Hub-wide `Escape` for the topbar search (T-21236): clears an active search even when its input
 * is not focused, as the lowest-priority layer (one layer per key press).
 *
 * The listener runs in the window's capture phase, before the document/element listeners of
 * popovers, modals, drawers, inline edits and drags, so it sees the layers that were open when the
 * key was pressed: one that closes on this very press still counts and keeps the search. Row
 * selection listens on the same window and may run first; it then has prevented the event.
 */

const EDITABLE_SELECTOR = `${TEXT_INPUT_SELECTOR}, [contenteditable="true"], [contenteditable=""]`

/**
 * Logseq's own menus that close on `Escape` and exist in the DOM only while open. Search (Cmd+K)
 * is covered by its modal; `.cp__cmdk` alone is not a sign, since search can be docked in the
 * Right Sidebar.
 */
const LOGSEQ_OVERLAY_SELECTOR = '#custom-context-menu, .dropdown-wrapper'

function hasOpenLogseqOverlay(doc: Document): boolean {
  if (doc.querySelector(LOGSEQ_OVERLAY_SELECTOR)) return true
  // Logseq keeps its modal root mounted while closed, with a negative inline z-index.
  return Array.from(doc.querySelectorAll<HTMLElement>('.ui__modal')).some(
    (el) => !(Number(el.style.zIndex) < 0)
  )
}

/** Whether something other than the Hub search should get this `Escape`. */
function isEscapeClaimed(doc: Document, e: KeyboardEvent): boolean {
  return (
    e.defaultPrevented ||
    hasAnyActivePopover() ||
    Boolean(doc.querySelector(OVERLAY_CONTEXT_SELECTOR)) ||
    [e.target, doc.activeElement].some((t) => asHostElement(t)?.closest(EDITABLE_SELECTOR)) ||
    isReorderActive(doc) ||
    Boolean(doc.querySelector('.latm-has-selection')) ||
    hasOpenLogseqOverlay(doc)
  )
}

/**
 * Calls `clear` on an unclaimed `Escape` while `isActive()`. Returns the disposer, which the Hub
 * runs on every re-render and unmount.
 */
export function bindHubSearchEscape(
  doc: Document,
  opts: { isActive: () => boolean; clear: () => void }
): () => void {
  const onKeyDown = (e: Event) => {
    const key = e as KeyboardEvent
    // A held key repeats: only a new press may dismiss the next layer.
    if (key.key !== 'Escape' || key.repeat) return
    if (!opts.isActive() || isEscapeClaimed(doc, key)) return
    key.preventDefault()
    key.stopPropagation()
    opts.clear()
  }
  const targets = escapeKeyTargets(doc)
  for (const target of targets) target.addEventListener('keydown', onKeyDown, true)
  return () => {
    for (const target of targets) target.removeEventListener('keydown', onKeyDown, true)
  }
}
