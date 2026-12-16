import { isHostElement } from './dom'

/**
 * Synchronized horizontal scrolling across a grouped Table view's groups (U-51).
 *
 * In grouped Table views each expanded group renders its own `.latm-table-scroll-wrap`
 * (ui/tableHeader.ts). When the pane is narrower than the table, each would scroll on its own and
 * the groups' columns would drift apart. `bindGroupScrollSync(root, ...)` keeps every grouped
 * table wrap under `root` at one shared `scrollLeft`:
 *
 * - A capture-phase `scroll` listener on `root` (scroll events don't bubble) sees any wrap scroll,
 *   whether by wheel/trackpad, scrollbar or keyboard, and copies its `scrollLeft` to the others.
 * - A `MutationObserver` on `root` gives wraps added later (a group expanded, rows re-rendered,
 *   the pane re-rendered into the same `root`) the shared position before the browser paints.
 *
 * Only wraps inside a group (`GROUPED_TABLE_WRAP_SELECTOR`) take part, and only while
 * `isEnabled()` is true, so ungrouped tables, List and Grid views keep their own scrolling.
 * Writes the sync makes itself are remembered per element, so the scroll events they fire are not
 * mistaken for user scrolls (a wrap that clamps the shared value can't pull the others back).
 * It is a set, not a counter: the browser coalesces several writes into one `scroll` event.
 *
 * Known limitation: a wrap that is not laid out (e.g. the Hub rendered inside a hidden container)
 * ignores `scrollLeft` writes, so it shows at 0 once visible until the user scrolls any group.
 */

/** Tasks group bodies are themselves the wrap; Projects group bodies contain it. */
export const GROUPED_TABLE_WRAP_SELECTOR = '.latm-group .latm-table-scroll-wrap'

export interface GroupScrollSyncOptions {
  /** Shared horizontal position to start from (e.g. kept across a full Hub re-render). */
  initialScrollLeft?: number
  /** Whether the current render is a grouped Table view; checked on every event. */
  isEnabled?: () => boolean
  /** Called with the new shared position after a user scroll. */
  onScroll?: (scrollLeft: number) => void
}

export interface GroupScrollSyncHandle {
  destroy: () => void
}

export function bindGroupScrollSync(
  root: HTMLElement,
  opts: GroupScrollSyncOptions = {}
): GroupScrollSyncHandle {
  let current = opts.initialScrollLeft ?? 0
  const isEnabled = opts.isEnabled ?? (() => true)
  /** Wraps whose next `scroll` event comes from our own `scrollLeft` write. */
  const ownWrites = new WeakSet<Element>()

  const isGroupedWrap = (el: EventTarget | null): el is HTMLElement =>
    isHostElement(el) && el.matches(GROUPED_TABLE_WRAP_SELECTOR)

  const apply = (wrap: HTMLElement) => {
    const before = wrap.scrollLeft
    if (before === current) return
    wrap.scrollLeft = current
    // Only a write that moved the wrap fires a `scroll` event to skip.
    if (wrap.scrollLeft !== before) ownWrites.add(wrap)
  }

  const applyAll = (except?: Element) => {
    root.querySelectorAll<HTMLElement>(GROUPED_TABLE_WRAP_SELECTOR).forEach((wrap) => {
      if (wrap !== except) apply(wrap)
    })
  }

  const onScroll = (e: Event) => {
    const wrap = e.target
    if (!isGroupedWrap(wrap)) return
    if (ownWrites.has(wrap)) {
      ownWrites.delete(wrap)
      return
    }
    if (!isEnabled() || wrap.scrollLeft === current) return
    current = wrap.scrollLeft
    applyAll(wrap)
    opts.onScroll?.(current)
  }
  root.addEventListener('scroll', onScroll, { capture: true, passive: true })

  const Observer = root.ownerDocument.defaultView?.MutationObserver
  const observer = Observer
    ? new Observer((records) => {
        if (!isEnabled()) return
        for (const record of records) {
          record.addedNodes.forEach((node) => {
            if (!isHostElement(node)) return
            if (node.matches(GROUPED_TABLE_WRAP_SELECTOR)) apply(node)
            node.querySelectorAll<HTMLElement>(GROUPED_TABLE_WRAP_SELECTOR).forEach(apply)
          })
        }
      })
    : null
  observer?.observe(root, { childList: true, subtree: true })

  return {
    destroy: () => {
      root.removeEventListener('scroll', onScroll, { capture: true })
      observer?.disconnect()
    },
  }
}
