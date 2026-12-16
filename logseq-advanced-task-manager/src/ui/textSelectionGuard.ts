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
const TEXT_ENTRY_SELECTOR = 'input, textarea, select, [contenteditable="true"], [contenteditable=""]'

/** Binds the guard to `root`; returns its cleanup. */
export function bindHubTextSelectionGuard(root: HTMLElement): () => void {
  const onMouseDown = (e: MouseEvent) => {
    if (!e.shiftKey || e.button !== 0) return
    const target = asHostElement(e.target)
    if (!target || target.closest(TEXT_ENTRY_SELECTOR)) return
    e.preventDefault()
    const active = asHostElement(root.ownerDocument.activeElement)
    if (active && active !== target && root.contains(active) && active.matches(TEXT_ENTRY_SELECTOR)) {
      active.blur()
    }
  }
  root.addEventListener('mousedown', onMouseDown, true)
  return () => root.removeEventListener('mousedown', onMouseDown, true)
}
