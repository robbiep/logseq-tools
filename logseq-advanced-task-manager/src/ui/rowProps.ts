/**
 * Position-based property slots of a Tasks or Projects List view row (RED-14): the right-hand cluster of a
 * row (`.latm-task-row-right`) is a list of slots, one per displayed property, in display order.
 *
 * Nothing here (or in the fit engine, `ui/rowPropsFit.ts`) knows what a slot holds: the fit
 * compresses and then hides slots strictly by position, rightmost first. The caller decides which
 * properties are shown and in what order (today `groupedList.ts` builds a fixed `labels`,
 * `parent` (flat lists only), `project`, `dates`, `timestamp` list and the Projects pane,
 * `tasksHub.ts`, the same without `parent` and `project`, both from the shared slots in `ui/rowSlots.ts`; a later user-controlled List view
 * display setting only has to change that array).
 *
 * DOM contract (built by `appendRowPropertySlots`):
 *
 * - each slot is a `.latm-row-prop` element with `ROW_PROP_ATTR` = its key and
 *   `ROW_PROP_FIT_ATTR` = `full` | `compact` | `hidden` (absent: full);
 * - inside it, the full rendering is a `.latm-row-prop-variant.latm-row-prop-full` wrapper; the
 *   compact one (`.latm-row-prop-compact`) is built lazily by `ensureCompactVariant`, the first
 *   time the fit engine measures the row, from the slot's `compact` factory (a slot without one
 *   has no compact form and goes straight from full to hidden);
 * - a slot whose full form can be cut short (`shrinkTo`) also gets a `.latm-row-prop-min` variant,
 *   built the same way: the narrowest cut of the full form. It is only drawn while the row is
 *   measured; in the `shrunk` state the full form is shown inside an inline `max-width` between
 *   that width and its own, and ellipsizes;
 * - CSS shows one variant per state (`styles.ts`); the wrappers are flex boxes with the cluster's
 *   gap, so each variant measures as it is drawn.
 *
 * Controls inside a variant keep their own `data-latm-row-action` and classes, so the list's
 * delegated listeners handle both forms alike.
 */

/** Slot key attribute (`labels`, `parent`, `project`, `dates`, `timestamp`, later custom property keys). */
export const ROW_PROP_ATTR = 'data-latm-row-prop'
/** A slot's fit state: `full` (or absent), `shrunk`, `compact` or `hidden`. */
export const ROW_PROP_FIT_ATTR = 'data-latm-row-prop-fit'
/** Present on hover-only / invisible-at-rest slots that hide before visible properties compress. */
export const ROW_PROP_OPTIONAL_ATTR = 'data-latm-row-prop-optional'

export type RowPropFitState = 'full' | 'shrunk' | 'compact' | 'hidden'

/** One displayed property of a row, in display order (see the module comment). */
export interface RowPropertySlot {
  /** Stable identifier of the property (not used for ordering). */
  key: string
  /** The full rendering. */
  full: Node[]
  /**
   * Builds the narrowest cut of the full form (e.g. a name cut to 10 characters + `…`); omitted
   * when the full form cannot be cut short. The fit shrinks the full form down to its width
   * before switching to `compact`.
   */
  shrinkTo?: () => Node[]
  /** Builds the compact rendering; omitted when the property has no compact form. */
  compact?: () => Node[]
  /** True for hover-only placeholders that should hide before visible slots compress or hide. */
  optional?: boolean
}

type LazyVariant = 'compact' | 'min'
const factories: Record<LazyVariant, WeakMap<HTMLElement, () => Node[]>> = {
  compact: new WeakMap(),
  min: new WeakMap(),
}

function variant(doc: Document, kind: 'full' | LazyVariant, nodes: Node[]): HTMLElement {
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
    if (slot.optional) el.setAttribute(ROW_PROP_OPTIONAL_ATTR, '')
    el.appendChild(variant(doc, 'full', slot.full))
    if (slot.compact) factories.compact.set(el, slot.compact)
    if (slot.shrinkTo) factories.min.set(el, slot.shrinkTo)
    cluster.appendChild(el)
  }
}

/** The slots of a row's property cluster, in display order. */
export function rowPropertySlotsOf(cluster: Element): HTMLElement[] {
  return Array.from(cluster.children).filter((el): el is HTMLElement => el.hasAttribute(ROW_PROP_ATTR))
}

function hasVariant(slot: HTMLElement, kind: LazyVariant): boolean {
  return factories[kind].has(slot) || slot.querySelector(`:scope > .latm-row-prop-${kind}`) !== null
}

function ensureVariant(slot: HTMLElement, kind: LazyVariant): HTMLElement | null {
  const existing = slot.querySelector<HTMLElement>(`:scope > .latm-row-prop-${kind}`)
  if (existing) return existing
  const factory = factories[kind].get(slot)
  if (!factory) return null
  factories[kind].delete(slot)
  const el = variant(slot.ownerDocument, kind, factory())
  slot.appendChild(el)
  return el
}

/** True when the slot has a compact form (built or not yet). */
export function hasCompactVariant(slot: HTMLElement): boolean {
  return hasVariant(slot, 'compact')
}

/** Builds the slot's compact variant once and returns it; `null` for a slot without one. */
export function ensureCompactVariant(slot: HTMLElement): HTMLElement | null {
  return ensureVariant(slot, 'compact')
}

/** True when the slot's full form can be cut short (its narrowest cut built or not yet). */
export function hasShrinkVariant(slot: HTMLElement): boolean {
  return hasVariant(slot, 'min')
}

/** Builds the slot's narrowest-cut variant once and returns it; `null` when it has none. */
export function ensureShrinkVariant(slot: HTMLElement): HTMLElement | null {
  return ensureVariant(slot, 'min')
}

/** The slot's current fit state. */
export function rowPropFitState(slot: Element): RowPropFitState {
  const v = slot.getAttribute(ROW_PROP_FIT_ATTR)
  return v === 'shrunk' || v === 'compact' || v === 'hidden' ? v : 'full'
}

/**
 * Sets the slot's fit state (`full` removes the attribute). `width` is the `shrunk` slot's
 * `max-width`, px (cleared in every other state).
 */
export function setRowPropFitState(slot: HTMLElement, state: RowPropFitState, width?: number): void {
  if (state === 'full') slot.removeAttribute(ROW_PROP_FIT_ATTR)
  else slot.setAttribute(ROW_PROP_FIT_ATTR, state)
  slot.style.maxWidth = state === 'shrunk' && width !== undefined ? `${Math.floor(width)}px` : ''
}
