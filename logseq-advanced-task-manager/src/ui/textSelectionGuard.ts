import { asHostElement } from './dom'

/**
 * U-65, U-71: no accidental text highlighting in the Tasks Hub or on Task / Project pages (header
 * card, side panel rail, Page Info popover).
 *
 * These surfaces turn text selection off in CSS (`user-select: none`, text fields opt back in; see
 * `styles.ts`). This guard adds the one case CSS can't own: a `Shift+mousedown` extends the
 * document's existing text selection to the click point (e.g. a range that starts outside the
 * surface), which would highlight everything in between while `Shift+Click` selects a range of
 * rows or opens a link in the right sidebar. It cancels that default action for any target outside
 * a text field, in the capture phase so row controls that stop propagation can't skip it.
 *
 * Cancelling `mousedown` also keeps focus where it is, so a focused text field (e.g. an inline
 * title edit) is blurred explicitly to keep its commit-on-blur behavior.
 */
export const TEXT_ENTRY_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""]'

/**
 * After a cancelled `mousedown` (which keeps focus where it is), blur the focused text field
 * unless it is the click `target`, so its commit-on-blur still runs. With `within`, only a field
 * inside that element is blurred.
 */
export function blurFocusedTextEntry(doc: Document, target: Element, within?: Element): void {
  const active = asHostElement(doc.activeElement)
  if (!active || active === target || !active.matches(TEXT_ENTRY_SELECTOR)) return
  if (within && !within.contains(active)) return
  active.blur()
}

/**
 * Binds the guard to `root`; returns its cleanup. A guarded click blurs the focused text field
 * wherever it is in the document, as an ordinary click would (e.g. a click in the side panel rail
 * commits a title edit open in the header card), or only inside `blurWithin` when given.
 */
export function bindTextSelectionGuard(root: HTMLElement, blurWithin?: Element): () => void {
  const onMouseDown = (e: MouseEvent) => {
    if (!e.shiftKey || e.button !== 0) return
    const target = asHostElement(e.target)
    if (!target || target.closest(TEXT_ENTRY_SELECTOR)) return
    e.preventDefault()
    blurFocusedTextEntry(root.ownerDocument, target, blurWithin)
  }
  root.addEventListener('mousedown', onMouseDown, true)
  return () => root.removeEventListener('mousedown', onMouseDown, true)
}

/** The Tasks Hub's guard: only blurs text fields inside the Hub. */
export function bindHubTextSelectionGuard(hub: HTMLElement): () => void {
  return bindTextSelectionGuard(hub, hub)
}
