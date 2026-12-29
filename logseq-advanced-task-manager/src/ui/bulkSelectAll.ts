import { createUiIcon } from './icons'
import type { SelectionController } from './selectionController'

/** `...` stands before Delete, for a count that grew enough to collapse the bar (`bulkBar.ts`). */
const FIRST_ACTION_SELECTOR = '[data-latm-bulk-action]:not([hidden]), [data-latm-bulk-more]:not([hidden])'

/**
 * The **Select all** button of a bulk action bar (tasks and projects, T-21291). It selects every
 * item the bar's own list shows, across groups (`SelectionController.selectAll`), and is disabled
 * once they are all selected. The bar is rebuilt on every selection change, so the disabled state
 * is only computed here.
 *
 * `noun` is the plural entity name used in the tooltip.
 */
export function createBulkSelectAllButton(
  doc: Document,
  selection: SelectionController,
  noun: 'tasks' | 'projects'
): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-bulk-btn forbid-edit'
  btn.setAttribute('data-latm-bulk-select-all', 'true')
  btn.title = `Select all ${noun} shown in this view`
  btn.disabled = selection.isAllSelected()
  btn.appendChild(createUiIcon(doc, 'check', 12))
  const label = doc.createElement('span')
  label.textContent = 'Select all'
  btn.appendChild(label)
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    // Only a keyboard press leaves focus on the button (`mousedown` is prevented above). Selecting
    // rebuilds the bar, so move focus to its first shown action instead of dropping it to the page.
    const barHost = doc.activeElement === btn ? btn.closest('[data-latm-bulk-bar]')?.parentElement : null
    selection.selectAll()
    barHost?.querySelector<HTMLElement>(FIRST_ACTION_SELECTOR)?.focus({ preventScroll: true })
  })
  return btn
}
