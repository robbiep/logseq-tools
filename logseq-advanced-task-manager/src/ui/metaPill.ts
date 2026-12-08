/**
 * Metadata pill of the Task/Project header meta bar: one button that opens the property's
 * dialog (`onEdit`, anchored on the pill). Navigation lives in the dialogs' filter/arrow
 * buttons (`PropertyDialogActions`, F1.6), not on the pill.
 */
export interface MetaPillOptions {
  /** Extra classes on the pill (e.g. `latm-meta-pill-muted`, `latm-meta-pill-overdue`). */
  modifierClass?: string
  /** Pill content (icon + label). */
  content: Node[]
  onEdit: (anchor: HTMLElement) => void
}

export function createMetaPill(doc: Document, opts: MetaPillOptions): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `latm-meta-pill ${opts.modifierClass ?? ''} forbid-edit`.replace(/\s+/g, ' ')
  btn.append(...opts.content)
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onEdit(btn)
  })
  return btn
}
