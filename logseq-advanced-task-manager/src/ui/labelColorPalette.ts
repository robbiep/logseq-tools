import type { GraphState } from '../model/types'
import {
  getDefaultLabelColor,
  getLabelColor,
  hasLabelColorOverride,
  normalizeHexColor,
  setLabelColorOverride,
  STATUS_COLOR_PALETTE,
} from '../model/workflows'
import type { UiContext } from './context'
import { stopEvents } from './popoverPosition'

/** Sets (`color`) or resets (`null`) one label's color override. */
export type LabelColorChangeHandler = (label: string, color: string | null) => void

/**
 * Inline color editor for one label (F1.3), shared by the labels picker and the Settings
 * drawer's Label Colors section: the `STATUS_COLOR_PALETTE` swatches, a native custom-color
 * input, and a Reset button that removes the override (disabled while there is none).
 *
 * It is a plain element, not a popover: the labels picker shows it inside its own popover so
 * picking a color never closes the label workflow (a second popover would be an "outside click"
 * for the picker). The custom input reports on `change` (dialog committed), not on every
 * `input` tick, so dragging through the native picker does not queue a `[[Tasks]]` write per
 * frame.
 */
export function createLabelColorPalette(
  doc: Document,
  opts: {
    label: string
    labelColors: Record<string, string>
    onChange: LabelColorChangeHandler
  }
): HTMLDivElement {
  const { label, labelColors } = opts
  const current = getLabelColor(label, labelColors).toLowerCase()
  const overridden = hasLabelColorOverride(label, labelColors)

  const wrap = doc.createElement('div')
  wrap.className = 'latm-label-color-palette forbid-edit'
  wrap.setAttribute('data-latm-label-color-palette', label)
  wrap.setAttribute('role', 'group')
  wrap.setAttribute('aria-label', `Color for label ${label}`)
  stopEvents(wrap, ['mousedown', 'mouseup', 'click'])

  const swatches = doc.createElement('div')
  swatches.className = 'latm-label-color-swatches'
  for (const hex of STATUS_COLOR_PALETTE) {
    const sw = doc.createElement('button')
    sw.type = 'button'
    sw.className = 'latm-color-swatch forbid-edit'
    if (overridden && hex.toLowerCase() === current) sw.classList.add('latm-color-swatch-active')
    sw.dataset.swatchColor = hex
    sw.title = hex
    sw.setAttribute('aria-label', `Color ${hex}`)
    sw.style.backgroundColor = hex
    sw.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      opts.onChange(label, hex)
    })
    swatches.appendChild(sw)
  }

  const custom = doc.createElement('input')
  custom.type = 'color'
  custom.className = 'latm-icon-picker-custom-color latm-label-color-custom forbid-edit'
  custom.title = 'Custom color'
  custom.setAttribute('aria-label', `Custom color for label ${label}`)
  custom.value = normalizeHexColor(current) ?? '#3b82f6'
  stopEvents(custom, ['keydown', 'keyup', 'input'])
  custom.addEventListener('change', () => {
    const hex = normalizeHexColor(custom.value)
    if (hex) opts.onChange(label, hex)
  })
  swatches.appendChild(custom)

  const reset = doc.createElement('button')
  reset.type = 'button'
  reset.className = 'latm-label-color-reset forbid-edit'
  reset.setAttribute('data-latm-label-color-reset', 'true')
  reset.textContent = 'Reset'
  reset.title = overridden ? 'Use the default color' : 'Using the default color'
  reset.disabled = !overridden
  const defaultDot = doc.createElement('span')
  defaultDot.className = 'latm-label-dot'
  defaultDot.style.backgroundColor = getDefaultLabelColor(label)
  reset.prepend(defaultDot)
  reset.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (overridden) opts.onChange(label, null)
  })

  wrap.append(swatches, reset)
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
