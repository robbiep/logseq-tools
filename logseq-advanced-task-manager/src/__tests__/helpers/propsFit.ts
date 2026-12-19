/**
 * jsdom helpers for the Properties table's responsive row fit (RED-8, `ui/propsRowFit.ts`).
 *
 * jsdom has no layout, no stylesheet and no canvas, so a fit reads: the value cell's width from
 * `getBoundingClientRect` (stubbed here per cell), 0 padding / border, the fallback 4px gap and
 * the measurer's average-glyph estimate (`CH` px per character at the fallback 12px font). Only
 * `<button>`s get padding and border (`BUTTON_CHROME`, jsdom's UA stylesheet).
 */
import { vi } from 'vitest'

/** Width of one character in jsdom: fallback 12px font × 0.6em average glyph. */
export const CH = 12 * 0.6
/** Fallback gap between fitted items, px. */
export const GAP = 4
/** Room the fit keeps free of the measured width, px. */
export const SLACK = 1
/**
 * Padding + border jsdom's UA stylesheet gives a `<button>` (6px + 2px a side): read by the fit
 * for the Labels value cell, which is a button.
 */
export const BUTTON_CHROME = 16

/** Stubs `el`'s laid-out width (what the fit reads for a value cell). */
export function setWidth(el: Element, width: number): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    width,
    height: 20,
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: 20,
    toJSON: () => ({}),
  } as DOMRect)
}

/** Records every `ResizeObserver`; install with `vi.stubGlobal('ResizeObserver', FakeResizeObserver)`. */
export class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  targets: Element[] = []
  disconnected = false
  constructor(readonly cb: (entries?: unknown[]) => void) {
    FakeResizeObserver.all.push(this)
  }
  observe(el: Element) {
    this.targets.push(el)
  }
  unobserve() {}
  disconnect() {
    this.disconnected = true
  }
  /** Fires the callback as a resize of its targets would. */
  fire() {
    this.cb(this.targets.map((target) => ({ target })))
  }
  static live() {
    return FakeResizeObserver.all.filter((o) => !o.disconnected && o.targets.length > 0)
  }
}

/** Texts of a fitted row's shown items, in order. */
export function shownItems(row: Element): string[] {
  return Array.from(row.querySelectorAll<HTMLElement>('[data-latm-props-fit-item]'))
    .filter((el) => el.style.display !== 'none')
    .map((el) => el.textContent ?? '')
}

/** A fitted row's `+M` badge while shown, else null. */
export function shownBadge(row: Element): HTMLElement | null {
  const badge = row.querySelector<HTMLElement>('[data-latm-props-fit-more]')
  return badge && badge.style.display !== 'none' ? badge : null
}
