import { asHostElement } from './dom'
import { isEscapeOwned } from './hubSearchEscape'
import { escapeKeyTargets, findOpenCommentEdit, HUB_SEARCH_INPUT_ATTR } from './selectionController'

/**
 * `Escape` for an open comment edit whose text field is not focused (T-21296): focus is on its
 * buttons, or was lost by clicking elsewhere on the page. The field handles its own `Escape`
 * (`ui/commentThread.ts`), and the Comments popover, an open overlay, handles that of its thread.
 *
 * With focus in the edit form, only overlays go first. Without, row and block selections do too, and
 * a focused Hub or card search; a search that is not focused comes after the edit. With several
 * edits open, one press closes one: see `findOpenCommentEdit`.
 *
 * Returns the disposer, to run when the edit closes.
 */
export function bindCommentEditEscape(doc: Document, formEl: HTMLElement, cancel: () => void): () => void {
  const onKeyDown = (e: Event) => {
    const key = e as KeyboardEvent
    // A held key repeats: only a new press may dismiss the next layer.
    if (key.key !== 'Escape' || key.repeat || key.isComposing) return
    if (findOpenCommentEdit(doc) !== formEl || isEscapeOwned(doc, key)) return
    const active = asHostElement(doc.activeElement)
    if (
      !formEl.contains(active) &&
      (active?.closest(`[${HUB_SEARCH_INPUT_ATTR}]`) || doc.querySelector('.latm-has-selection, .ls-block.selected'))
    ) {
      return
    }
    key.preventDefault()
    // Also for the selection and search listeners on this window: the edit is gone when they run.
    key.stopImmediatePropagation()
    cancel()
  }
  const targets = escapeKeyTargets(doc)
  for (const target of targets) target.addEventListener('keydown', onKeyDown, true)
  return () => {
    for (const target of targets) target.removeEventListener('keydown', onKeyDown, true)
  }
}
