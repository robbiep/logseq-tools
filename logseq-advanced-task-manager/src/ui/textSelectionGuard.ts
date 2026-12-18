import { asHostElement } from './dom'

/**
 * U-65: no accidental text highlighting in the Tasks Hub.
 *
 * The Hub turns text selection off in CSS (`.latm-hub { user-select: none }`, text fields opt
 * back in; see `styles.ts`). This guard adds the one case CSS can't own: a `Shift+mousedown`
 * extends the document's existing text selection to the click point (e.g. a range that starts
 * outside the Hub), which would highlight everything in between while `Shift+Click` selects a
 * range of rows. It cancels that default action for any target outside a text field, in the
 * capture phase so row controls that stop propagation can't skip it.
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

/** Binds the guard to `root`; returns its cleanup. */
export function bindHubTextSelectionGuard(root: HTMLElement): () => void {
  const onMouseDown = (e: MouseEvent) => {
    if (!e.shiftKey || e.button !== 0) return
    const target = asHostElement(e.target)
    if (!target || target.closest(TEXT_ENTRY_SELECTOR)) return
    e.preventDefault()
    blurFocusedTextEntry(root.ownerDocument, target, root)
  }
  root.addEventListener('mousedown', onMouseDown, true)
  return () => root.removeEventListener('mousedown', onMouseDown, true)
}
