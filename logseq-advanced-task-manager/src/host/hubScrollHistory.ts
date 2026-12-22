/**
 * Main-view Tasks Hub scroll position across Back / Forward (T-21239).
 *
 * Logseq OG remembers one scroll position per URL hash and scrolls the main container to it
 * 100ms after every route change. For the Hub that is wrong both ways: swapping the page content
 * on the way back emits a clamped scroll event that overwrites the remembered position (so Back
 * lands at the top), and a direct link can restore an old one. This class keeps its own position
 * per *history entry* and holds it until Logseq's delayed scroll has passed.
 *
 * Each visit to the Hub is identified by a key stamped into that entry's `history.state`. Logseq
 * always pushes and replaces entries with a `null` state, so on arrival:
 * - an entry that already has a key was reached by Back / Forward: its position is restored;
 * - an entry without one is a new navigation (link, shortcut, search...): it opens at the top.
 *
 * Positions live in memory only and are dropped on graph switch and unload. Only
 * `#main-content-container` is read or scrolled, so Right Sidebar Hubs are never involved.
 */

/** Logseq OG's main-view scroll container. */
const SCROLLER_ID = 'main-content-container'
const STATE_KEY = 'latmHubVisit'
/** How long after the Hub mounts its position is enforced: outlasts Logseq's 100ms scroll. */
export const HUB_SCROLL_HOLD_MS = 200
/** Scrolled no further than this, the Hub counts as being at the top: no position worth a Back step. */
export const HUB_NEAR_TOP_PX = 50

export class HubScrollHistory {
  private readonly doc: Document
  /** Scroll position per visit key. */
  private readonly positions = new Map<string, number>()
  /** Makes keys unique per plugin load, so entries stamped before a reload are never matched. */
  private readonly keyPrefix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  private keyCount = 0
  /** The visit on screen, or `null` while the main view shows another page. */
  private currentKey: string | null = null
  /** The latest visit, kept after leaving it (see `keepPositionOnNextVisit`). */
  private lastKey: string | null = null
  /** A visit started whose position hasn't been applied yet (the Hub isn't mounted). */
  private pending = false
  private keepNext = false
  private holdTimer: ReturnType<typeof setTimeout> | null = null

  constructor(doc: Document) {
    this.doc = doc
    // Capture: scroll events don't bubble, and Logseq may recreate the container.
    doc.addEventListener('scroll', this.onScroll, { capture: true, passive: true })
  }

  /** The main route is the Hub. Cheap when the visit is already known (runs on every DOM mutation). */
  public visit(): void {
    const history = this.doc.defaultView?.history
    if (!history) return
    let key = this.readEntryKey()
    if (key !== null && key === this.currentKey) return

    this.endHold()
    if (key === null) {
      const inherited = this.keepNext && this.lastKey ? this.positions.get(this.lastKey) : undefined
      key = `${this.keyPrefix}-${++this.keyCount}`
      this.positions.set(key, inherited ?? 0)
      const state: unknown = history.state
      history.replaceState({ ...(typeof state === 'object' ? state : null), [STATE_KEY]: key }, '')
    }
    this.keepNext = false
    this.currentKey = key
    this.lastKey = key
    this.pending = true
  }

  /** The main route is not the Hub (any more). */
  public leave(): void {
    if (this.currentKey === null) return
    this.endHold()
    this.currentKey = null
    this.pending = false
  }

  /**
   * The Hub is mounted in the main view: applies the visit's position if that is still due, or
   * again when `remounted` (Logseq re-rendered the page under the same visit).
   */
  public mounted(remounted: boolean): void {
    if (this.currentKey === null || !(this.pending || remounted)) return
    this.pending = false
    this.endHold()
    this.applyPosition()
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null
      this.applyPosition()
      // The position actually reached: the content may have become shorter while away.
      this.recordPosition()
    }, HUB_SCROLL_HOLD_MS)
  }

  /**
   * The plugin is about to put the user back on the Hub after Logseq redirected away from it (a
   * page delete or rename). That replaces the history entry, but the user never left, so the next
   * new entry continues at the latest visit's position instead of the top.
   */
  public keepPositionOnNextVisit(): void {
    this.keepNext = true
  }

  /** Whether the main view is (almost) at the top. */
  public isNearTop(): boolean {
    return (this.getScroller()?.scrollTop ?? 0) <= HUB_NEAR_TOP_PX
  }

  /** Scrolls the visit on screen to the top (the Hub was opened again while already showing). */
  public scrollToTop(): void {
    if (this.currentKey === null) return
    this.positions.set(this.currentKey, 0)
    // Held like a fresh mount: Logseq's delayed scroll of a just-finished navigation may be due.
    this.mounted(true)
  }

  /** Forgets every position (graph switch). */
  public reset(): void {
    this.leave()
    this.positions.clear()
    this.lastKey = null
    this.keepNext = false
  }

  public destroy(): void {
    this.reset()
    this.doc.removeEventListener('scroll', this.onScroll, { capture: true })
  }

  private readonly onScroll = (e: Event): void => {
    if (this.currentKey === null || this.pending) return
    if ((e.target as Partial<Element> | null)?.id !== SCROLLER_ID) return
    // Scroll events fire late: this one may come from a page swap after the route already moved on.
    if (this.readEntryKey() !== this.currentKey) return
    if (this.holdTimer !== null) {
      // Logseq's own delayed scroll, or a clamp from a page swap: undone before the next paint.
      this.applyPosition()
      return
    }
    // Without the Hub in the container this is a clamp from Logseq re-rendering the page.
    if (this.getScroller()?.querySelector('[data-latm-mount="tasks-hub"]')) this.recordPosition()
  }

  /** Assigning `scrollTop` clamps to the scrollable range, and emits no event if unchanged. */
  private applyPosition(): void {
    const scroller = this.getScroller()
    if (!scroller || this.currentKey === null) return
    const top = this.positions.get(this.currentKey) ?? 0
    if (scroller.scrollTop !== top) scroller.scrollTop = top
  }

  private recordPosition(): void {
    const scroller = this.getScroller()
    if (scroller && this.currentKey !== null) this.positions.set(this.currentKey, scroller.scrollTop)
  }

  private endHold(): void {
    if (this.holdTimer === null) return
    clearTimeout(this.holdTimer)
    this.holdTimer = null
  }

  private getScroller(): HTMLElement | null {
    return this.doc.getElementById(SCROLLER_ID)
  }

  private readEntryKey(): string | null {
    const state = this.doc.defaultView?.history.state as Record<string, unknown> | null | undefined
    const key = state?.[STATE_KEY]
    return typeof key === 'string' ? key : null
  }
}
