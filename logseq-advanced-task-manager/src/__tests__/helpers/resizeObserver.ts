import { vi } from 'vitest'

/**
 * Shared stand-in `ResizeObserver` for jsdom tests. Records every instance and observed target so
 * tests can fire resizes by hand and verify observers disconnect on re-render / unmount.
 */
export class FakeResizeObserver {
  static all: FakeResizeObserver[] = []
  targets: Element[] = []
  disconnected = false

  constructor(readonly cb: (entries: ResizeObserverEntry[]) => void) {
    FakeResizeObserver.all.push(this)
  }

  observe(el: Element): void {
    if (!this.targets.includes(el)) this.targets.push(el)
  }

  unobserve(el: Element): void {
    const idx = this.targets.indexOf(el)
    if (idx !== -1) this.targets.splice(idx, 1)
  }

  disconnect(): void {
    this.disconnected = true
  }

  /** Fires the callback as a resize of its targets (or custom entries) would. */
  fire(entries?: ResizeObserverEntry[]): void {
    this.cb(entries ?? this.targets.map((target) => ({ target }) as ResizeObserverEntry))
  }

  /** Fires the callback with a synthetic width entry (used by breakpoint / row-fit observers). */
  fireWidth(width: number, target?: Element): void {
    this.cb([
      {
        target: target ?? this.targets[0],
        contentRect: { width } as DOMRectReadOnly,
        contentBoxSize: [{ inlineSize: width, blockSize: 600 } as ResizeObserverSize],
      } as unknown as ResizeObserverEntry,
    ])
  }

  /** Observers that have not been disconnected and are observing at least one element. */
  static live(): FakeResizeObserver[] {
    return FakeResizeObserver.all.filter((o) => !o.disconnected && o.targets.length > 0)
  }

  /** Fires every live observer. */
  static fireAll(): void {
    for (const o of FakeResizeObserver.live()) o.fire()
  }

  /**
   * Resets recorded instances and installs `FakeResizeObserver` on `globalThis` (and `window`).
   * Returns a cleanup function suitable for `afterEach`.
   */
  static install(): () => void {
    FakeResizeObserver.all = []
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    const win = typeof window !== 'undefined' ? (window as unknown as { ResizeObserver?: unknown }) : null
    if (win) win.ResizeObserver = FakeResizeObserver
    return () => {
      vi.unstubAllGlobals()
      if (win) delete win.ResizeObserver
      FakeResizeObserver.all = []
    }
  }
}
