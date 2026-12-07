import { createUiIcon } from './icons'

/**
 * Shared metadata pill for the Task/Project header meta bar (F1.6).
 *
 * - Without `onNavigate` (status, priority, or an unset value) the pill is a single button that
 *   opens its editor (`onEdit`), as before.
 * - With `onNavigate` the pill body navigates (Shift+Click → right sidebar) and a pencil button
 *   revealed on hover/focus in the corner (like the Hub project pill) opens the editor. The
 *   wrapper keeps the `latm-meta-pill` styling so both variants look the same at rest.
 *
 * `onEdit` receives the whole pill as the popover anchor.
 */
export interface MetaPillOptions {
  /** Extra classes on the pill (e.g. `latm-meta-pill-muted`, `latm-meta-pill-overdue`). */
  modifierClass?: string
  /** Pill content (icon + label). */
  content: Node[]
  onEdit: (anchor: HTMLElement) => void
  onNavigate?: (shiftKey: boolean) => void
  /** Accessible name of the edit button, e.g. `Change due date`. */
  editLabel?: string
  /** Tooltip of the navigating body. */
  navigateTitle?: string
}

export function createMetaPill(doc: Document, opts: MetaPillOptions): HTMLElement {
  const cls = `latm-meta-pill ${opts.modifierClass ?? ''} forbid-edit`.replace(/\s+/g, ' ')

  if (!opts.onNavigate) {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = cls
    btn.append(...opts.content)
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      opts.onEdit(btn)
    })
    return btn
  }

  const onNavigate = opts.onNavigate
  const pill = doc.createElement('span')
  pill.className = `${cls} latm-meta-pill-nav`

  const link = doc.createElement('button')
  link.type = 'button'
  link.className = 'latm-meta-pill-link forbid-edit'
  if (opts.navigateTitle) link.title = opts.navigateTitle
  link.append(...opts.content)
  link.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    onNavigate(e.shiftKey)
  })

  const editBtn = doc.createElement('button')
  editBtn.type = 'button'
  editBtn.className = 'latm-meta-pill-edit-btn forbid-edit'
  const editLabel = opts.editLabel ?? 'Edit'
  editBtn.title = editLabel
  editBtn.setAttribute('aria-label', editLabel)
  editBtn.appendChild(createUiIcon(doc, 'pencil', 11))
  editBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onEdit(pill)
  })

  pill.append(link, editBtn)
  return pill
}
