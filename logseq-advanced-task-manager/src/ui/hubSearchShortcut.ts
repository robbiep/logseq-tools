import { asHostElement, isEditableElement } from './dom'
import { hasOpenLogseqDialog } from './hubSearchEscape'
import { escapeKeyTargets, hasOpenPluginOverlay, OVERLAY_CONTEXT_SELECTOR } from './selectionController'

/**
 * `Cmd+F` / `Ctrl+F` in the Tasks Hub opens the active pane's topbar search instead of Logseq's
 * find-in-page (T-21237). Every other press is left untouched, so Logseq handles it as usual.
 *
 * Which view a press belongs to is decided by the focused element or, when nothing is focused
 * (most of the Hub isn't focusable), by where the user last clicked or focused:
 * - the main Hub takes it unless that is the Right Sidebar or the PDF viewer (which has its own
 *   find), so it also works right after opening the Hub from the left sidebar or navbar;
 * - a Right Sidebar Hub takes it only when that is the Hub itself.
 */

const RIGHT_SIDEBAR_SELECTOR = '#right-sidebar'

const PDF_VIEWER_SELECTOR = '.extensions__pdf-container'

/** Areas beside the main Hub that keep Logseq's own `Cmd+F`. */
const EXTERNAL_REGION_SELECTOR = `${RIGHT_SIDEBAR_SELECTOR}, ${PDF_VIEWER_SELECTOR}`

/**
 * Exists only while one of those areas is open: closing the sidebar keeps `#right-sidebar` in the
 * DOM but removes its items.
 */
const OPEN_EXTERNAL_SELECTOR = `${RIGHT_SIDEBAR_SELECTOR} .sidebar-item, ${PDF_VIEWER_SELECTOR}`

type Region = 'hub' | 'external' | 'other'

/**
 * Where the user last clicked or focused, per Hub mount. Kept outside the listener because it is
 * bound again on every Hub re-render; a new mount starts without one.
 */
const lastRegions = new WeakMap<HTMLElement, Region>()

function regionOf(el: HTMLElement, hubContainer: HTMLElement): Region {
  if (hubContainer.contains(el)) return 'hub'
  return el.closest(EXTERNAL_REGION_SELECTOR) ? 'external' : 'other'
}

/** Whether `e` is the key of `letter` (lowercase `a`-`z`), whatever its modifiers. */
export function isLetterKey(e: KeyboardEvent, letter: string): boolean {
  // Non-Latin layouts (e.g. Russian) report their own letter, so go by the physical key there.
  return e.key.toLowerCase() === letter || (e.code === `Key${letter.toUpperCase()}` && e.key > '\x7f')
}

export function isMacPlatform(doc: Document): boolean {
  return /^Mac/i.test((doc.defaultView ?? window).navigator.platform)
}

/** `Cmd+K` (`Ctrl+K` off macOS), Logseq's search (`logseqSearchShortcut.ts`). */
export function isSearchShortcut(doc: Document, e: KeyboardEvent): boolean {
  if (e.isComposing || e.shiftKey || e.altKey || !isLetterKey(e, 'k')) return false
  // On macOS, Ctrl+K is the system's "delete to the end of the line" in text fields.
  return isMacPlatform(doc) ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}

function isFindShortcut(doc: Document, e: KeyboardEvent): boolean {
  if (!isLetterKey(e, 'f') || e.shiftKey || e.altKey || e.metaKey === e.ctrlKey) return false
  // On macOS, Ctrl+F is the system's "move the cursor forward" in text fields, not find.
  return !(e.ctrlKey && isMacPlatform(doc))
}

function ownsShortcut(doc: Document, hubContainer: HTMLElement): boolean {
  const active = asHostElement(doc.activeElement)
  const focused = active && active !== doc.body && active !== doc.documentElement ? active : null
  const region = focused ? regionOf(focused, hubContainer) : lastRegions.get(hubContainer)
  if (region === 'hub') return true
  if (hubContainer.closest(RIGHT_SIDEBAR_SELECTOR)) return false
  if (focused) return region !== 'external' && !isEditableElement(focused)
  // A last click in an area that has closed since no longer counts.
  return region !== 'external' || !doc.querySelector(OPEN_EXTERNAL_SELECTOR)
}

/**
 * Calls `open` on a find shortcut that belongs to the Hub in `hubContainer`, unless a plugin or
 * Logseq dialog, menu or popover is open. Returns the disposer, which the Hub runs on every
 * re-render and unmount.
 */
export function bindHubSearchShortcut(
  doc: Document,
  hubContainer: HTMLElement,
  open: () => void
): () => void {
  const onInteract = (e: Event) => {
    const el = asHostElement(e.target)
    // Popovers and modals render on <body>: they keep the region of whatever opened them.
    if (!el || (!hubContainer.contains(el) && el.closest(OVERLAY_CONTEXT_SELECTOR))) return
    lastRegions.set(hubContainer, regionOf(el, hubContainer))
  }
  const onKeyDown = (e: Event) => {
    const key = e as KeyboardEvent
    if (key.defaultPrevented || !isFindShortcut(doc, key)) return
    if (!hubContainer.isConnected || !ownsShortcut(doc, hubContainer)) return
    if (hasOpenPluginOverlay(doc) || hasOpenLogseqDialog(doc)) return
    key.preventDefault()
    // Logseq may listen on the window too.
    key.stopImmediatePropagation()
    open()
  }

  // Window capture phase: runs before Logseq's shortcuts and before fields that stop their keys.
  const keyTargets = escapeKeyTargets(doc)
  const interactTarget = doc.defaultView ?? doc
  for (const target of keyTargets) target.addEventListener('keydown', onKeyDown, true)
  interactTarget.addEventListener('pointerdown', onInteract, true)
  interactTarget.addEventListener('focusin', onInteract, true)
  return () => {
    for (const target of keyTargets) target.removeEventListener('keydown', onKeyDown, true)
    interactTarget.removeEventListener('pointerdown', onInteract, true)
    interactTarget.removeEventListener('focusin', onInteract, true)
  }
}
