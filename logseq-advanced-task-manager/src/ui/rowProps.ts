/**
 * Position-based property slots of a Tasks List view row (RED-14): the right-hand cluster of a
 * row (`.latm-task-row-right`) is a list of slots, one per displayed property, in display order.
 *
 * Nothing here (or in the fit engine, `ui/rowPropsFit.ts`) knows what a slot holds: the fit
 * compresses and then hides slots strictly by position, rightmost first. The caller decides which
 * properties are shown and in what order (today `groupedList.ts` builds a fixed `labels`,
 * `project`, `dates`, `timestamp` list; a later user-controlled List view display setting only has
 * to change that array).
 *
 * DOM contract (built by `appendRowPropertySlots`):
 *
 * - each slot is a `.latm-row-prop` element with `ROW_PROP_ATTR` = its key and
 *   `ROW_PROP_FIT_ATTR` = `full` | `compact` | `hidden` (absent: full);
 * - inside it, the full rendering is a `.latm-row-prop-variant.latm-row-prop-full` wrapper; the
 *   compact one (`.latm-row-prop-compact`) is built lazily by `ensureCompactVariant`, the first
 *   time the fit engine measures the row, from the slot's `compact` factory (a slot without one
 *   has no compact form and goes straight from full to hidden);
 * - CSS shows one variant per state (`styles.ts`); the wrappers are flex boxes with the cluster's
 *   gap, so each variant measures as it is drawn.
 *
 * Controls inside a variant keep their own `data-latm-row-action` and classes, so the list's
 * delegated listeners handle both forms alike.
 */

/** Slot key attribute (`labels`, `project`, `dates`, `timestamp`, later custom property keys). */
export const ROW_PROP_ATTR = 'data-latm-row-prop'
/** A slot's fit state: `full` (or absent), `compact` or `hidden`. */
export const ROW_PROP_FIT_ATTR = 'data-latm-row-prop-fit'

export type RowPropFitState = 'full' | 'compact' | 'hidden'

/** One displayed property of a row, in display order (see the module comment). */
export interface RowPropertySlot {
  /** Stable identifier of the property (not used for ordering). */
  key: string
  /** The full rendering. */
  full: Node[]
  /** Builds the compact rendering; omitted when the property has no compact form. */
  compact?: () => Node[]
}

const compactFactories = new WeakMap<HTMLElement, () => Node[]>()

function variant(doc: Document, kind: 'full' | 'compact', nodes: Node[]): HTMLElement {
  const el = doc.createElement('span')
  el.className = `latm-row-prop-variant latm-row-prop-${kind}`
  el.append(...nodes)
  return el
}

/** Appends `slots` to `cluster` in order, each as a `.latm-row-prop` slot (full form shown). */
export function appendRowPropertySlots(doc: Document, cluster: HTMLElement, slots: readonly RowPropertySlot[]): void {
  for (const slot of slots) {
    const el = doc.createElement('span')
    el.className = 'latm-row-prop'
    el.setAttribute(ROW_PROP_ATTR, slot.key)
    el.appendChild(variant(doc, 'full', slot.full))
    if (slot.compact) compactFactories.set(el, slot.compact)
    cluster.appendChild(el)
  }
}

/** The slots of a row's property cluster, in display order. */
export function rowPropertySlotsOf(cluster: Element): HTMLElement[] {
  return Array.from(cluster.children).filter((el): el is HTMLElement => el.hasAttribute(ROW_PROP_ATTR))
}

/** True when the slot has a compact form (built or not yet). */
export function hasCompactVariant(slot: HTMLElement): boolean {
  return compactFactories.has(slot) || slot.querySelector(':scope > .latm-row-prop-compact') !== null
}

/** Builds the slot's compact variant once and returns it; `null` for a slot without one. */
export function ensureCompactVariant(slot: HTMLElement): HTMLElement | null {
  const existing = slot.querySelector<HTMLElement>(':scope > .latm-row-prop-compact')
  if (existing) return existing
  const factory = compactFactories.get(slot)
  if (!factory) return null
  compactFactories.delete(slot)
  const el = variant(slot.ownerDocument, 'compact', factory())
  slot.appendChild(el)
  return el
}

/** The slot's current fit state. */
export function rowPropFitState(slot: Element): RowPropFitState {
  const v = slot.getAttribute(ROW_PROP_FIT_ATTR)
  return v === 'compact' || v === 'hidden' ? v : 'full'
}

/** Sets the slot's fit state (`full` removes the attribute). */
export function setRowPropFitState(slot: HTMLElement, state: RowPropFitState): void {
  if (state === 'full') slot.removeAttribute(ROW_PROP_FIT_ATTR)
  else slot.setAttribute(ROW_PROP_FIT_ATTR, state)
}
