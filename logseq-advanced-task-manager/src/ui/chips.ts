/**
 * Removable chips and the "type, then Enter to add" input that goes with them, shared by the
 * Custom Properties Settings tab (select options, Page link filter values) and the multiple Page link
 * header editor (its pages). Styled by `.latm-cprop-option-chip` / `.latm-cprop-option-input`.
 * A chip never wraps: its text (`.latm-cprop-option-text`) truncates with an ellipsis while the
 * leading, trailing and × elements keep their size (U-59).
 */

export interface RemovableChipOptions {
  text: string
  /** `aria-label` of the × button, e.g. `Remove Backend`. */
  removeLabel: string
  onRemove: () => void
  /** Element shown before the text (e.g. an option's color dot). */
  leading?: HTMLElement
  /** Element shown between the text and the × (e.g. F1.6 filter/open buttons). */
  trailing?: HTMLElement | null
  /** `[name, value]` attribute set on the chip (test/host hook). */
  attr?: readonly [string, string]
}

/** A chip with its text and a × button that runs `onRemove`. */
export function createRemovableChip(doc: Document, opts: RemovableChipOptions): HTMLSpanElement {
  const chip = doc.createElement('span')
  chip.className = 'latm-cprop-option-chip'
  if (opts.attr) chip.setAttribute(opts.attr[0], opts.attr[1])
  const txt = doc.createElement('span')
  txt.className = 'latm-cprop-option-text'
  txt.textContent = opts.text
  // The full text stays reachable on hover when the chip truncates it.
  txt.title = opts.text
  const rm = doc.createElement('button')
  rm.type = 'button'
  rm.className = 'latm-cprop-option-remove forbid-edit'
  rm.setAttribute('aria-label', opts.removeLabel)
  rm.textContent = '×'
  rm.addEventListener('click', (e) => {
    e.preventDefault()
    opts.onRemove()
  })
  if (opts.leading) chip.appendChild(opts.leading)
  chip.appendChild(txt)
  if (opts.trailing) chip.appendChild(opts.trailing)
  chip.appendChild(rm)
  return chip
}

/**
 * A text input that calls `onAdd(value)` on Enter; when `onAdd` returns `false` (nothing was
 * added, e.g. a blank or duplicate value) the text is selected so it can be retyped.
 * `attr` is set to `true` on the input (test hook, and how callers re-focus it after a re-render).
 */
export function createChipInput(
  doc: Document,
  opts: { placeholder: string; attr: string; onAdd: (value: string) => boolean }
): HTMLInputElement {
  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-input forbid-edit latm-cprop-option-input'
  input.setAttribute(opts.attr, 'true')
  input.placeholder = opts.placeholder
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (!opts.onAdd(input.value)) input.select()
  })
  return input
}
