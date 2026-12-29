/** Stuck offset input of `.latm-hub-bulk-dock` (see `styles.ts`): the bar's current height. */
const BAR_HEIGHT_VAR = '--latm-hub-bulk-bar-height'

export interface HubBulkBarDock {
  /** Mount directly after the views row (`.latm-hub-subbar`), outside the list. */
  el: HTMLElement
  /** The `.latm-bulk-bar-host` the Tasks or Projects pane renders its bulk bar into. */
  host: HTMLElement
  destroy(): void
}

/**
 * Where a Tasks Hub pane shows its bulk action bar (T-21297): over the views row, not the rows.
 *
 * The dock is a zero-height sticky line at the bottom edge of the views row and the bar stands on
 * it, so a bar that wraps grows up over the toolbar and never down over the list, and showing it
 * moves nothing. Because the bar is above the line, the line must stick one bar height lower for
 * the bar to stay in view while scrolling. CSS cannot know that height (it depends on wrapping), so
 * it is measured here.
 */
export function createHubBulkBarDock(doc: Document): HubBulkBarDock {
  const el = doc.createElement('div')
  el.className = 'latm-hub-bulk-dock'
  const host = doc.createElement('div')
  host.className = 'latm-bulk-bar-host'
  host.style.display = 'none'
  el.appendChild(host)

  // Observes the host, not the bar: the bar is rebuilt on every selection change.
  const ResizeObserverCtor = doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver
  const observer =
    typeof ResizeObserverCtor === 'function'
      ? new ResizeObserverCtor(() => {
          el.style.setProperty(BAR_HEIGHT_VAR, `${host.offsetHeight}px`)
        })
      : null
  observer?.observe(host)

  return { el, host, destroy: () => observer?.disconnect() }
}
