import { asHostElement } from './dom'
import { isReorderActive } from './dragReorder'
import {
  COMMENT_CONFIRM_SELECTOR,
  escapeKeyTargets,
  findOpenCommentEdit,
  hasOpenPluginOverlay,
  HUB_SEARCH_INPUT_ATTR,
  TEXT_INPUT_SELECTOR,
} from './selectionController'

/**
 * The only `Escape` handling of the Hub's topbar search (T-21236) and of the search row in the
 * Tasks / Subtasks card of detail pages (T-21284): clears it whether or not its input is focused, as
 * the lowest-priority layer (one layer per key press).
 *
 * The listener runs in the window's capture phase, before the document/element listeners of
 * popovers, modals, drawers, inline edits and drags, so it sees the layers that were open when the
 * key was pressed: one that closes on this very press still counts and keeps the search. Row
 * selection listens on the same window and may run first; it then has prevented the event.
 */

const EDITABLE_SELECTOR = `${TEXT_INPUT_SELECTOR}, [contenteditable="true"], [contenteditable=""]`

/** Logseq's own menus that close on `Escape` and exist in the DOM only while open. */
const LOGSEQ_MENU_SELECTOR = '#custom-context-menu, .dropdown-wrapper'

/**
 * Whether a Logseq menu or modal (settings, search, ...) is open. Search (Cmd+K) is covered by its
 * modal; `.cp__cmdk` alone is not a sign, since search can be docked in the Right Sidebar.
 */
export function hasOpenLogseqDialog(doc: Document): boolean {
  if (doc.querySelector(LOGSEQ_MENU_SELECTOR)) return true
  // Logseq keeps its modal root mounted while closed, with a negative inline z-index.
  return Array.from(doc.querySelectorAll<HTMLElement>('.ui__modal')).some(
    (el) => !(Number(el.style.zIndex) < 0)
  )
}

/**
 * Whether an overlay, a focused text field or delete confirmation, or a drag owns this `Escape`,
 * or it was already handled. These come before searches and unfocused comment edits.
 */
export function isEscapeOwned(doc: Document, e: KeyboardEvent): boolean {
  return (
    e.defaultPrevented ||
    hasOpenPluginOverlay(doc) ||
    [e.target, doc.activeElement].some((t) => asHostElement(t)?.closest(`${EDITABLE_SELECTOR}, ${COMMENT_CONFIRM_SELECTOR}`)) ||
    isReorderActive(doc) ||
    hasOpenLogseqDialog(doc)
  )
}

/**
 * Whether something other than a search should get this `Escape`. Logseq clears its block selection
 * on `Escape`, so that goes first, except while a search input is focused: the input stops its keys
 * from reaching Logseq, so yielding there would make the key do nothing. An open comment edit also
 * goes before a search that is not focused (`commentEditEscape.ts`).
 */
function isEscapeClaimed(doc: Document, e: KeyboardEvent, searchFocused: boolean): boolean {
  return (
    isEscapeOwned(doc, e) ||
    Boolean(doc.querySelector('.latm-has-selection')) ||
    (!searchFocused && (Boolean(doc.querySelector('.ls-block.selected')) || findOpenCommentEdit(doc) !== null))
  )
}

export interface HubSearchEscapeOptions {
  /** The Hub or header container the search belongs to; the same element across re-renders. */
  owner: HTMLElement
  /** Contains the search input (which must have `HUB_SEARCH_INPUT_ATTR`) while it is open. */
  searchEl: HTMLElement
  isActive: () => boolean
  clear: () => void
}

/** The searches bound now, in bind order. */
const boundSearches = new WeakMap<Document, Set<HubSearchEscapeOptions>>()

/**
 * When the user last clicked or focused something in each owner (a counter, not a time). Kept
 * outside the binding because that is made again on every re-render, e.g. after a property change.
 */
const lastUsed = new WeakMap<HTMLElement, number>()
let useCount = 0

/** The search an `Escape` is for: the focused one, else the active one whose owner was used last. */
function findTargetSearch(doc: Document, focusedSearch: Element | null): HubSearchEscapeOptions | null {
  let target: HubSearchEscapeOptions | null = null
  for (const search of boundSearches.get(doc) ?? []) {
    if (!search.searchEl.isConnected) continue
    if (focusedSearch) {
      if (search.searchEl.contains(focusedSearch)) return search
    } else if (search.isActive()) {
      if (!target || (lastUsed.get(search.owner) ?? 0) > (lastUsed.get(target.owner) ?? 0)) target = search
    }
  }
  return target
}

/**
 * Calls `clear` on an unclaimed `Escape` while the search is active or focused. With several (Hubs
 * or cards, main view or sidebar) one press clears one: see `findTargetSearch`. Returns the
 * disposer, which the owner runs on every re-render and unmount.
 */
export function bindHubSearchEscape(doc: Document, opts: HubSearchEscapeOptions): () => void {
  const searches = boundSearches.get(doc) ?? new Set<HubSearchEscapeOptions>()
  boundSearches.set(doc, searches)
  searches.add(opts)

  const onInteract = (e: Event) => {
    const el = asHostElement(e.target)
    if (el && opts.owner.contains(el)) lastUsed.set(opts.owner, ++useCount)
  }
  const onKeyDown = (e: Event) => {
    const key = e as KeyboardEvent
    // A held key repeats: only a new press may dismiss the next layer.
    if (key.key !== 'Escape' || key.repeat) return
    const focusedSearch = asHostElement(doc.activeElement)?.closest(`[${HUB_SEARCH_INPUT_ATTR}]`) ?? null
    if (findTargetSearch(doc, focusedSearch) !== opts) return
    // Once one search took the key, the others see it as claimed.
    if (isEscapeClaimed(doc, key, focusedSearch !== null)) return
    key.preventDefault()
    key.stopPropagation()
    opts.clear()
  }
  const targets = escapeKeyTargets(doc)
  const interactTarget = doc.defaultView ?? doc
  for (const target of targets) target.addEventListener('keydown', onKeyDown, true)
  interactTarget.addEventListener('pointerdown', onInteract, true)
  interactTarget.addEventListener('focusin', onInteract, true)
  return () => {
    searches.delete(opts)
    for (const target of targets) target.removeEventListener('keydown', onKeyDown, true)
    interactTarget.removeEventListener('pointerdown', onInteract, true)
    interactTarget.removeEventListener('focusin', onInteract, true)
  }
}
