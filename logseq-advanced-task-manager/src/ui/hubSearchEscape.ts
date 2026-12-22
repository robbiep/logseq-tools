import { asHostElement } from './dom'
import { isReorderActive } from './dragReorder'
import {
  escapeKeyTargets,
  hasOpenPluginOverlay,
  HUB_SEARCH_INPUT_ATTR,
  TEXT_INPUT_SELECTOR,
} from './selectionController'

/**
 * The only `Escape` handling of the topbar search (T-21236): clears it whether or not its input is
 * focused, as the lowest-priority layer (one layer per key press).
 *
 * The listener runs in the window's capture phase, before the document/element listeners of
 * popovers, modals, drawers, inline edits and drags, so it sees the layers that were open when the
 * key was pressed: one that closes on this very press still counts and keeps the search. Row
 * selection listens on the same window and may run first; it then has prevented the event.
 */

const EDITABLE_SELECTOR = `${TEXT_INPUT_SELECTOR}, [contenteditable="true"], [contenteditable=""]`

/**
 * Logseq's own menus that close on `Escape` and exist in the DOM only while open, plus its block
 * selection, which `Escape` clears (e.g. on the main page beside a sidebar Hub). Search (Cmd+K)
 * is covered by its modal; `.cp__cmdk` alone is not a sign, since search can be docked in the
 * Right Sidebar.
 */
const LOGSEQ_LAYER_SELECTOR = '#custom-context-menu, .dropdown-wrapper, .ls-block.selected'

function hasLogseqLayer(doc: Document): boolean {
  if (doc.querySelector(LOGSEQ_LAYER_SELECTOR)) return true
  // Logseq keeps its modal root mounted while closed, with a negative inline z-index.
  return Array.from(doc.querySelectorAll<HTMLElement>('.ui__modal')).some(
    (el) => !(Number(el.style.zIndex) < 0)
  )
}

/** Holds focus on its buttons while open and cancels on `Escape` (`ui/commentThread.ts`). */
const COMMENT_CONFIRM_SELECTOR = '.latm-comment-confirm'

/** Whether something other than the Hub search should get this `Escape`. */
function isEscapeClaimed(doc: Document, e: KeyboardEvent): boolean {
  return (
    e.defaultPrevented ||
    hasOpenPluginOverlay(doc) ||
    [e.target, doc.activeElement].some((t) => asHostElement(t)?.closest(`${EDITABLE_SELECTOR}, ${COMMENT_CONFIRM_SELECTOR}`)) ||
    isReorderActive(doc) ||
    Boolean(doc.querySelector('.latm-has-selection')) ||
    hasLogseqLayer(doc)
  )
}

/**
 * Calls `clear` on an unclaimed `Escape` while the search under `searchEl` has text or focus. A
 * focused search of another Hub (main or sidebar) gets the key instead. Returns the disposer, which the Hub
 * runs on every re-render and unmount.
 */
export function bindHubSearchEscape(
  doc: Document,
  opts: { searchEl: HTMLElement; hasText: () => boolean; clear: () => void }
): () => void {
  const onKeyDown = (e: Event) => {
    const key = e as KeyboardEvent
    // A held key repeats: only a new press may dismiss the next layer.
    if (key.key !== 'Escape' || key.repeat) return
    if (!opts.searchEl.isConnected) return
    const focusedSearch = asHostElement(doc.activeElement)?.closest(`[${HUB_SEARCH_INPUT_ATTR}]`)
    if (focusedSearch ? !opts.searchEl.contains(focusedSearch) : !opts.hasText()) return
    if (isEscapeClaimed(doc, key)) return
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
