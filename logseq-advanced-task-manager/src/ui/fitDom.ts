/**
 * Small DOM helpers shared by the responsive fits (`headerLabelsFit.ts`, `propsRowFit.ts`,
 * `rowPropsFit.ts`, `taskBreadcrumb.ts`, `scrollShadows.ts`): computed-style reads, resize
 * observation and the `+N` badge text. The fitting rule itself is `labelFit.ts`.
 */
import { fontWeightOf, getLabelTextMeasurer, onLabelFontsLoaded, type LabelTextMeasurer } from './labelFit'

/** Parses a computed length; 0 when it is not a number (`normal`, `auto`, jsdom's empty string). */
export function px(value: string | null | undefined): number {
  const n = Number.parseFloat(value ?? '')
  return Number.isFinite(n) ? n : 0
}

/** Horizontal padding + border of a computed style, px. */
export function chromeOf(style: CSSStyleDeclaration): number {
  return px(style.paddingLeft) + px(style.paddingRight) + px(style.borderLeftWidth) + px(style.borderRightWidth)
}

/** Text measurer at a computed style's font (`fallbackSize` px when it gives none, e.g. jsdom). */
export function measurerForStyle(doc: Document, style: CSSStyleDeclaration, fallbackSize: number): LabelTextMeasurer {
  return getLabelTextMeasurer(doc, px(style.fontSize) || fallbackSize, fontWeightOf(style))
}

/**
 * Observes `el`'s size; `null` without `ResizeObserver` (jsdom). The plugin runs in an iframe but
 * renders into the host document, so the observer comes from `el`'s own realm.
 */
export function observeElementResize(el: Element, onResize: () => void): ResizeObserver | null {
  const Observer = el.ownerDocument.defaultView?.ResizeObserver
  if (!Observer) return null
  const observer = new Observer(onResize)
  observer.observe(el)
  return observer
}

/**
 * Follows the row (parent) of `el`, which is built detached: `onResize` runs once `el` is placed
 * and whenever the row's size changes, `onFontsLoaded` when the document finishes loading fonts.
 * Returns the teardown, which also runs by itself when either fires after `el` left the document.
 * Does nothing without `ResizeObserver`.
 */
export function observeRowOf(
  el: HTMLElement,
  on: { onResize: (row: HTMLElement) => void; onFontsLoaded: () => void }
): () => void {
  let observingRow = false
  // The callbacks use `observer` and `destroy`, declared below: resize and font events never fire
  // synchronously, so both are set by then.
  const liveRow = (): HTMLElement | null => {
    const row = el.isConnected ? el.parentElement : null
    if (!row && observingRow) destroy()
    return row
  }
  const observer = observeElementResize(el, () => {
    const row = liveRow()
    if (!row) return
    if (!observingRow) {
      observingRow = true
      observer?.unobserve(el)
      observer?.observe(row)
    }
    on.onResize(row)
  })
  if (!observer) return () => {}
  const offFonts = onLabelFontsLoaded(el.ownerDocument, () => {
    if (liveRow()) on.onFontsLoaded()
  })
  const destroy = () => {
    observer.disconnect()
    offFonts()
  }
  return destroy
}

/** How a `+N` badge describes the items it hides. */
export interface MoreBadgeSpec {
  /** Attribute holding the hidden count (`data-latm-labels-more`, ...). */
  countAttr: string
  /** Noun in the `aria-label` (`<N> more <noun>: …`); none: `<N> more: …`. */
  noun?: string
  /** Joins the hidden items in the tooltip (default `, `). */
  titleSeparator?: string
}

/** Writes a `+N` badge's text, tooltip, `aria-label` and count attribute for the `hidden` items. */
export function describeMoreBadge(badge: HTMLElement, hidden: readonly string[], spec: MoreBadgeSpec): void {
  badge.textContent = `+${hidden.length}`
  badge.title = hidden.join(spec.titleSeparator ?? ', ')
  badge.setAttribute('aria-label', `${hidden.length} more${spec.noun ? ` ${spec.noun}` : ''}: ${hidden.join(', ')}`)
  badge.setAttribute(spec.countAttr, String(hidden.length))
}
