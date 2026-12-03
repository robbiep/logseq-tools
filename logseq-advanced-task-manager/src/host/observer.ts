import type { InlinePillsManager } from './inlinePills'
import type { PageViewsManager } from './pageViews'
import type { SearchResultsManager } from './searchResults'
import type { SidebarShortcutManager } from './sidebar'

const PLUGIN_OWNED_SELECTOR =
  '[data-latm-mount], .latm-pill, .latm-rename-popover, .latm-search-result, .latm-search-status-icon, .latm-popover, .latm-page-ac, .latm-tooltip, .latm-modal-backdrop, .latm-drawer-backdrop, .latm-entity-header, .latm-hub, .latm-sidebar-item'

/**
 * Cross-realm safe Element check.
 * Logseq plugins execute inside a sandboxed iframe while observing parent.document,
 * so `node instanceof Element` is ALWAYS false for host DOM nodes.
 */
function isElementNode(node: Node | null | undefined): node is Element {
  return Boolean(
    node &&
      node.nodeType === 1 &&
      typeof (node as Element).matches === 'function' &&
      typeof (node as Element).closest === 'function'
  )
}

export function isPluginOnlyMutation(mut: MutationRecord): boolean {
  const targetEl = isElementNode(mut.target)
    ? mut.target
    : isElementNode(mut.target?.parentElement)
      ? mut.target.parentElement
      : null

  if (targetEl && targetEl.closest(PLUGIN_OWNED_SELECTOR)) {
    return true
  }

  if (mut.type === 'characterData') {
    // Only react to in-place text node updates inside Logseq search/autocomplete UI
    return !(targetEl && targetEl.closest('.cp__cmdk, #ui__ac'))
  }

  const isPluginNode = (node: Node): boolean =>
    isElementNode(node) && node.matches(PLUGIN_OWNED_SELECTOR)

  const added = Array.from(mut.addedNodes)
  const removed = Array.from(mut.removedNodes)
  if (added.length === 0 && removed.length === 0) return true
  return added.every(isPluginNode) && removed.every(isPluginNode)
}

function mutationTouchesSearchUi(mut: MutationRecord): boolean {
  const targetEl = isElementNode(mut.target)
    ? mut.target
    : isElementNode(mut.target?.parentElement)
      ? mut.target.parentElement
      : null

  if (targetEl && targetEl.closest('.cp__cmdk, #ui__ac')) {
    return true
  }

  for (const node of Array.from(mut.addedNodes)) {
    if (!isElementNode(node)) continue
    if (
      node.matches('.cp__cmdk, #ui__ac') ||
      node.querySelector?.('.cp__cmdk, #ui__ac, .search-results, #ui__ac-inner')
    ) {
      return true
    }
  }
  return false
}

function mutationTouchesRightSidebar(mut: MutationRecord): boolean {
  const targetEl = isElementNode(mut.target)
    ? mut.target
    : isElementNode(mut.target?.parentElement)
      ? mut.target.parentElement
      : null

  if (targetEl && targetEl.closest('#right-sidebar')) {
    return true
  }

  for (const node of Array.from(mut.addedNodes)) {
    if (!isElementNode(node)) continue
    if (
      node.matches('#right-sidebar, .sidebar-item') ||
      node.querySelector?.('#right-sidebar, .sidebar-item')
    ) {
      return true
    }
  }

  for (const node of Array.from(mut.removedNodes)) {
    if (!isElementNode(node)) continue
    if (
      node.matches('#right-sidebar, .sidebar-item') ||
      node.querySelector?.('#right-sidebar, .sidebar-item')
    ) {
      return true
    }
  }

  return false
}

export class HostDomObserver {
  private doc: Document
  private inlinePills: InlinePillsManager
  private pageViews: PageViewsManager
  private sidebar: SidebarShortcutManager
  private searchResults: SearchResultsManager | null

  private observer: MutationObserver | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false

  constructor(
    doc: Document,
    inlinePills: InlinePillsManager,
    pageViews: PageViewsManager,
    sidebar: SidebarShortcutManager,
    searchResults: SearchResultsManager | null = null
  ) {
    this.doc = doc
    this.inlinePills = inlinePills
    this.pageViews = pageViews
    this.sidebar = sidebar
    this.searchResults = searchResults
  }

  public start(): void {
    if (this.destroyed) return
    const WinMutationObserver =
      this.doc.defaultView?.MutationObserver || globalThis.MutationObserver
    if (WinMutationObserver && this.doc.body) {
      this.observer = new WinMutationObserver((mutations) => {
        if (mutations.every(isPluginOnlyMutation)) return
        // Pre-hide / mount the main-view Tasks Hub before paint (no debounce, no IPC).
        this.pageViews.syncHubRoute()
        if (mutations.some(mutationTouchesRightSidebar)) {
          this.pageViews.syncRightSidebarPages()
        }
        if (this.searchResults && mutations.some(mutationTouchesSearchUi)) {
          this.searchResults.scan()
        }
        this.scheduleScan(80)
      })
      this.observer.observe(this.doc.body, {
        childList: true,
        subtree: true,
        characterData: true,
      })
    }
    this.runScan()
  }

  public scheduleScan(delayMs = 80): void {
    if (this.destroyed) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.runScan()
    }, delayMs)
  }

  public runScan(): void {
    if (this.destroyed) return
    this.sidebar.ensureInjected()
    this.inlinePills.scan()
    this.searchResults?.scan()
    void this.pageViews.sync()
  }

  public destroy(): void {
    this.destroyed = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.observer) {
      this.observer.disconnect()
      this.observer = null
    }
  }
}
