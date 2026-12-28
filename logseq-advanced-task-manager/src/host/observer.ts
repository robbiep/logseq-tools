import { asHostElement, isHostElement } from '../ui/dom'
import type { InlinePillsManager } from './inlinePills'
import type { PageViewsManager } from './pageViews'
import type { RecentPillsManager } from './recentPills'
import type { ReferenceCommentsManager } from './referenceComments'
import { syncReferenceEntityProps } from './referenceProps'
import type { SearchResultsManager } from './searchResults'
import type { SidebarShortcutManager } from './sidebar'
import type { TopbarShortcutManager } from './topbar'

const PLUGIN_OWNED_SELECTOR =
  '[data-latm-mount], .latm-pill, .latm-rename-popover, .latm-search-result, .latm-search-status-icon, .latm-popover, .latm-page-ac, .latm-tooltip, .latm-modal-backdrop, .latm-drawer-backdrop, .latm-entity-header, .latm-hub, .latm-sidebar-item'

export function isPluginOnlyMutation(mut: MutationRecord): boolean {
  // Cross-realm safe: never `instanceof Element` on host nodes (see `ui/dom.ts`).
  const targetEl = asHostElement(mut.target)

  if (targetEl && targetEl.closest(PLUGIN_OWNED_SELECTOR)) {
    return true
  }

  if (mut.type === 'characterData') {
    // Only react to in-place text node updates inside Logseq search/autocomplete UI, and to the
    // Linked References count, which is all that changes while that section is folded (T-21261).
    return !targetEl?.closest('.cp__cmdk, #ui__ac, .page-linked .foldable-title h2')
  }

  const isPluginNode = (node: Node): boolean =>
    isHostElement(node) && node.matches(PLUGIN_OWNED_SELECTOR)

  const added = Array.from(mut.addedNodes)
  const removed = Array.from(mut.removedNodes)
  if (added.length === 0 && removed.length === 0) return true
  return added.every(isPluginNode) && removed.every(isPluginNode)
}

function mutationTouchesSearchUi(mut: MutationRecord): boolean {
  // Cross-realm safe: never `instanceof Element` on host nodes (see `ui/dom.ts`).
  const targetEl = asHostElement(mut.target)

  if (targetEl && targetEl.closest('.cp__cmdk, #ui__ac')) {
    return true
  }

  for (const node of Array.from(mut.addedNodes)) {
    if (!isHostElement(node)) continue
    if (
      node.matches('.cp__cmdk, #ui__ac') ||
      node.querySelector?.('.cp__cmdk, #ui__ac, .search-results, #ui__ac-inner')
    ) {
      return true
    }
  }
  return false
}

/** Whether the mutation is inside an element matching `selector`, or adds or removes one. */
function mutationTouches(mut: MutationRecord, selector: string): boolean {
  // Cross-realm safe: never `instanceof Element` on host nodes (see `ui/dom.ts`).
  if (asHostElement(mut.target)?.closest(selector)) return true
  return [...mut.addedNodes, ...mut.removedNodes].some(
    (node) => isHostElement(node) && (node.matches(selector) || Boolean(node.querySelector(selector)))
  )
}

export class HostDomObserver {
  private doc: Document
  private inlinePills: InlinePillsManager
  private pageViews: PageViewsManager
  private sidebar: SidebarShortcutManager
  private searchResults: SearchResultsManager | null
  private topbar: TopbarShortcutManager | null
  private referenceComments: ReferenceCommentsManager | null
  private recentPills: RecentPillsManager | null

  private observer: MutationObserver | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false

  constructor(
    doc: Document,
    inlinePills: InlinePillsManager,
    pageViews: PageViewsManager,
    sidebar: SidebarShortcutManager,
    searchResults: SearchResultsManager | null = null,
    topbar: TopbarShortcutManager | null = null,
    referenceComments: ReferenceCommentsManager | null = null,
    recentPills: RecentPillsManager | null = null
  ) {
    this.doc = doc
    this.inlinePills = inlinePills
    this.pageViews = pageViews
    this.sidebar = sidebar
    this.searchResults = searchResults
    this.topbar = topbar
    this.referenceComments = referenceComments
    this.recentPills = recentPills
  }

  public start(): void {
    if (this.destroyed) return
    const WinMutationObserver =
      this.doc.defaultView?.MutationObserver || globalThis.MutationObserver
    if (WinMutationObserver && this.doc.body) {
      this.observer = new WinMutationObserver((mutations) => {
        if (mutations.every(isPluginOnlyMutation)) return
        // Pre-hide / mount the main-view Tasks Hub or Task/Project view before paint (no
        // debounce, no IPC).
        this.pageViews.syncMainRoute()
        // Hide the native "## Comments" block (T-21183.4) and drop/show the "Add description..."
        // placeholder (U-94) before paint (no flicker).
        this.pageViews.syncPageBlocks()
        // Hide Task/Project Block 1 in Linked/Unlinked References before paint (U-19).
        syncReferenceEntityProps(this.doc)
        // Show comments in Linked References as single lines before paint (T-21253). Typing
        // elsewhere doesn't concern them.
        if (mutations.some((mut) => mutationTouches(mut, '.references-blocks'))) {
          this.referenceComments?.sync()
        }
        if (mutations.some((mut) => mutationTouches(mut, '#right-sidebar, .sidebar-item'))) {
          this.pageViews.syncRightSidebarPages()
        }
        // U-116: after the sidebar mounts it depends on.
        this.pageViews.syncCloneIndicators()
        // T-21261: also after the Block 1 marks above.
        this.pageViews.syncLinkedReferences()
        if (this.searchResults && mutations.some(mutationTouchesSearchUi)) {
          this.searchResults.scan()
        }
        // Before paint, so a page added to Recents never flashes its raw name (T-21320).
        if (mutations.some((mut) => mutationTouches(mut, '.recent-item'))) {
          this.recentPills?.scan()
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
    this.topbar?.ensureInjected()
    syncReferenceEntityProps(this.doc)
    this.referenceComments?.sync()
    this.pageViews.syncLinkedReferences()
    void this.pageViews.sync()
    // After what hides native blocks: links in those get no pill.
    this.inlinePills.scan()
    this.searchResults?.scan()
    this.recentPills?.scan()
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
