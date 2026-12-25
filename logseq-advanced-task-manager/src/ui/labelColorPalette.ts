import type { GraphState } from '../model/types'
import {
  normalizeHexColor,
  setLabelColorOverride,
  STATUS_COLOR_PALETTE,
} from '../model/workflows'
import type { UiContext } from './context'
import { onDiscardInput } from './inputDiscard'
import { stopEvents } from './popoverPosition'

/** Sets (`color`) or resets (`null`) one label's color override. */
export type LabelColorChangeHandler = (label: string, color: string | null) => void

/**
 * Color editor (F1.3) of the option picker's edit menu (U-29, `ui/optionEditMenu.ts`), for
 * labels and custom `select` / `multi-select` options: the `STATUS_COLOR_PALETTE` swatches on one row, then the
 * native custom-color input and a hex text field.
 *
 * It is a plain element, not a popover: the edit menu shows it inside its own overlay. The
 * custom input reports on `change` (dialog committed), not on every `input` tick, so dragging
 * through the native picker does not queue a `[[Tasks]]` write per frame.
 *
 * `current` is the color shown now; `custom` marks it as user-picked (only then is its swatch
 * highlighted). `onPick` gets a normalized `#rrggbb`.
 */
export function createColorPalette(
  doc: Document,
  opts: { name: string; current: string; custom: boolean; onPick: (hex: string) => void }
): HTMLDivElement {
  const { name } = opts
  const current = opts.current.toLowerCase()

  const wrap = doc.createElement('div')
  wrap.className = 'latm-label-color-palette forbid-edit'
  wrap.setAttribute('data-latm-label-color-palette', name)
  wrap.setAttribute('role', 'group')
  wrap.setAttribute('aria-label', `Color for ${name}`)
  stopEvents(wrap, ['mousedown', 'mouseup', 'click'])

  const swatches = doc.createElement('div')
  swatches.className = 'latm-label-color-swatches'
  for (const hex of STATUS_COLOR_PALETTE) {
    const sw = doc.createElement('button')
    sw.type = 'button'
    sw.className = 'latm-color-swatch forbid-edit'
    if (opts.custom && hex.toLowerCase() === current) sw.classList.add('latm-color-swatch-active')
    sw.dataset.swatchColor = hex
    sw.title = hex
    sw.setAttribute('aria-label', `Color ${hex}`)
    sw.style.backgroundColor = hex
    sw.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      opts.onPick(hex)
    })
    swatches.appendChild(sw)
  }

  const custom = doc.createElement('input')
  custom.type = 'color'
  custom.className = 'latm-icon-picker-custom-color latm-label-color-custom forbid-edit'
  custom.title = 'Custom color'
  custom.setAttribute('aria-label', `Custom color for ${name}`)
  custom.value = normalizeHexColor(current) ?? '#3b82f6'
  stopEvents(custom, ['keydown', 'keyup', 'input'])
  custom.addEventListener('change', () => {
    const hex = normalizeHexColor(custom.value)
    if (hex) opts.onPick(hex)
  })

  // Hex entry beside the native picker: the native dialog's own mode (HEX/RGB/HSL) can't be set
  // by a page, so typing a hex value happens here. Applies on Enter or blur; invalid input is
  // flagged and not saved.
  const hexInput = doc.createElement('input')
  hexInput.type = 'text'
  hexInput.className = 'latm-label-color-hex forbid-edit'
  hexInput.setAttribute('aria-label', `Hex color for ${name}`)
  hexInput.placeholder = '#rrggbb'
  hexInput.maxLength = 7
  hexInput.spellcheck = false
  hexInput.autocomplete = 'off'
  hexInput.value = custom.value.toUpperCase()
  stopEvents(hexInput, ['keydown', 'keyup', 'input'])
  let discarded = false
  onDiscardInput(hexInput, () => {
    discarded = true
  })
  const applyHex = () => {
    // Closing the palette can still blur the field.
    if (discarded) return
    const hex = normalizeHexColor(hexInput.value)
    hexInput.classList.toggle('latm-input-error', hex === null)
    if (hex && hex !== current) opts.onPick(hex)
  }
  hexInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      applyHex()
    }
  })
  hexInput.addEventListener('blur', applyHex)

  const customRow = doc.createElement('div')
  customRow.className = 'latm-label-color-custom-row'
  customRow.append(custom, hexInput)

  wrap.append(swatches, customRow)
  return wrap
}

/**
 * Persists one label color change straight to `[[Tasks]]` `latm-state` `labelColors` (through
 * `ctx.saveGraphState` when the host wires it, else `store.updateGraphState`), which notifies
 * the store so every mounted label pill re-renders. Unchanged values write nothing.
 */
export function saveLabelColor(
  ctx: Pick<UiContext, 'store' | 'saveGraphState'>,
  label: string,
  color: string | null
): void {
  const current = ctx.store.settings.labelColors
  const next = setLabelColorOverride(current, label, color)
  if (next === current) return
  const patch: Partial<GraphState> = { labelColors: next }
  if (ctx.saveGraphState) ctx.saveGraphState(patch)
  else ctx.store.updateGraphState(patch)
}

/** `saveLabelColor` bound to `ctx`, for `openLabelsPicker`'s `onLabelColorChange`. */
export function labelColorSaver(
  ctx: Pick<UiContext, 'store' | 'saveGraphState'>
): LabelColorChangeHandler {
  return (label, color) => saveLabelColor(ctx, label, color)
}
