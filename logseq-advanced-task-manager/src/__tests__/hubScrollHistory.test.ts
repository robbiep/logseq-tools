import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HUB_NEAR_TOP_PX, HUB_SCROLL_HOLD_MS } from '../host/hubScrollHistory'
import { PageViewsManager } from '../host/pageViews'
import type { UiContext } from '../ui/context'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

const HUB_HASH = '#/page/Tasks%20Hub'
const NOTES_HASH = '#/page/Notes'
/** Logseq OG scrolls the main container this long after every route change. */
const LOGSEQ_SCROLL_MS = 100

describe('Tasks Hub scroll position on Back / Forward (T-21239)', () => {
  let manager: PageViewsManager
  let ctx: UiContext
  /** Furthest `scrollTop` the page allows (jsdom has no layout). */
  let maxScroll: number
  let scrollTop: number

  const scroller = () => document.getElementById('main-content-container')!
  const emitScroll = (el: Element = scroller()) => el.dispatchEvent(new Event('scroll'))
  const scrollTo = (top: number) => {
    scroller().scrollTop = top
    emitScroll()
  }

  /** What Logseq does after the URL changed: swap the page, then its own delayed scroll. */
  const renderRoute = (logseqScrollsTo = 0) => {
    const title = decodeURIComponent(location.hash.replace('#/page/', ''))
    scroller().innerHTML = `
      <div class="page"><div>
        <div class="ls-page-title"><span class="title">${title}</span></div>
        <div class="page-blocks-inner"></div>
      </div></div>`
    // The emptied container clamps the scroll position.
    scrollTo(0)
    manager.syncMainRoute()
    setTimeout(() => scrollTo(logseqScrollsTo), LOGSEQ_SCROLL_MS)
    vi.advanceTimersByTime(HUB_SCROLL_HOLD_MS + LOGSEQ_SCROLL_MS)
  }
  // Logseq pushes and replaces history entries with a null state.
  const push = (hash: string, logseqScrollsTo?: number) => {
    history.pushState(null, '', hash)
    renderRoute(logseqScrollsTo)
  }
  const travel = async (delta: number) => {
    const arrived = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    history.go(delta)
    // jsdom schedules the traversal with the (faked) window timers.
    vi.advanceTimersByTime(1)
    await arrived
    renderRoute()
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => null), exitEditingMode: vi.fn() },
    }
    document.body.innerHTML = `
      <div id="main-content-container"></div>
      <div id="right-sidebar"><div class="sidebar-item-list"></div></div>`
    maxScroll = 5000
    scrollTop = 0
    Object.defineProperty(scroller(), 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = Math.max(0, Math.min(v, maxScroll))
      },
    })
    ctx = createMockUiContext({ store: createMockStore({ tasks: [createTaskRecord()], version: 1 }) })
    manager = new PageViewsManager(ctx)
  })

  afterEach(() => {
    manager.destroy()
    vi.useRealTimers()
    history.replaceState(null, '', '#')
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('restores the position on Back and on Forward', async () => {
    push(NOTES_HASH)
    push(HUB_HASH)
    scrollTo(900)
    push(NOTES_HASH)
    expect(scrollTop).toBe(0)

    await travel(-1)
    expect(scrollTop).toBe(900)

    scrollTo(1200)
    await travel(-1)
    expect(scrollTop).toBe(0)
    await travel(1)
    expect(scrollTop).toBe(1200)
  })

  it('keeps a separate position for each visit', async () => {
    push(HUB_HASH)
    scrollTo(300)
    push(NOTES_HASH)
    push(HUB_HASH)
    scrollTo(700)
    push(NOTES_HASH)

    await travel(-1)
    expect(scrollTop).toBe(700)
    await travel(-2)
    expect(scrollTop).toBe(300)
  })

  it('opens at the top on direct navigation, even when Logseq scrolls to its remembered position', () => {
    push(HUB_HASH)
    scrollTo(900)
    push(NOTES_HASH)
    push(HUB_HASH, 900)
    expect(scrollTop).toBe(0)

    // Also from the Hub to itself, where Logseq keeps the page in place.
    scrollTo(400)
    history.pushState(null, '', HUB_HASH)
    manager.syncMainRoute()
    expect(scrollTop).toBe(0)
  })

  it('clamps to a page that became shorter, and lets the user scroll on from there', async () => {
    push(HUB_HASH)
    scrollTo(900)
    push(NOTES_HASH)
    maxScroll = 250
    await travel(-1)
    expect(scrollTop).toBe(250)

    scrollTo(100)
    expect(scrollTop).toBe(100)
  })

  it('stays in place when the plugin restores the Hub route after a page delete or rename', () => {
    push(HUB_HASH)
    scrollTo(900)
    push(NOTES_HASH)
    manager.onRouteRestoring('Tasks Hub')
    history.replaceState(null, '', HUB_HASH)
    renderRoute()
    expect(scrollTop).toBe(900)

    // Only that once.
    push(NOTES_HASH)
    push(HUB_HASH)
    expect(scrollTop).toBe(0)
  })

  /** What `openPage` in `main.ts` does for the Hub; Logseq leaves the page in place. */
  const clickTasks = () => {
    if (manager.reopenMountedHub()) return
    history.pushState(null, '', HUB_HASH)
    manager.syncMainRoute()
    vi.advanceTimersByTime(HUB_SCROLL_HOLD_MS)
  }

  it('reopening a scrolled-down Hub adds one entry, and Back returns to the old position', async () => {
    push(NOTES_HASH)
    push(HUB_HASH)
    scrollTo(900)
    const entries = history.length
    clickTasks()
    clickTasks()
    clickTasks()
    expect(scrollTop).toBe(0)
    expect(history.length).toBe(entries + 1)

    await travel(-1)
    expect(scrollTop).toBe(900)
    await travel(-1)
    expect(location.hash).toBe(NOTES_HASH)
  })

  it('reopening the Hub near the top scrolls up without a new history entry', () => {
    push(HUB_HASH)
    const entries = history.length
    scrollTo(HUB_NEAR_TOP_PX)
    clickTasks()
    expect(scrollTop).toBe(0)
    expect(history.length).toBe(entries)
  })

  it('has to navigate when the Hub route is set but its page is not rendered yet', () => {
    push(NOTES_HASH)
    history.pushState(null, '', HUB_HASH)
    expect(manager.reopenMountedHub()).toBe(false)
  })

  describe('when the Hub shows another list than the one the position belongs to', () => {
    const todoView = { pane: 'tasks' as const, property: 'status' as const, value: 'Todo' }
    const openTempView = () => document.querySelector('[data-latm-temp-view]')

    it('opens at the top after a temporary view was closed by leaving it', async () => {
      push(NOTES_HASH)
      manager.openHubTempView(todoView)
      push(HUB_HASH)
      expect(openTempView()).not.toBeNull()
      scrollTo(900)
      push(NOTES_HASH)
      await travel(-1)
      expect(openTempView()).toBeNull()
      expect(scrollTop).toBe(0)
    })

    it('opens at the top when another pane was opened meanwhile', async () => {
      push(HUB_HASH)
      scrollTo(900)
      push(NOTES_HASH)
      manager.setHubPane('projects')
      push(HUB_HASH)
      push(NOTES_HASH)
      await travel(-3)
      expect(scrollTop).toBe(0)
    })

    it('Back from a temporary view opened in a scrolled Hub returns to the full list and position', async () => {
      push(HUB_HASH)
      scrollTo(900)
      const entries = history.length
      manager.openHubTempView(todoView)
      // The filtered list is shorter, which clamps the scroll position.
      scrollTo(10)
      clickTasks()
      expect(history.length).toBe(entries + 1)
      expect(openTempView()).not.toBeNull()
      expect(scrollTop).toBe(0)

      // The Hub stays mounted: Logseq only reports the route change.
      const arrived = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
      history.back()
      vi.advanceTimersByTime(1)
      await arrived
      manager.syncMainRoute()
      expect(openTempView()).toBeNull()
      expect(scrollTop).toBe(900)
    })

    it('restores a position whose pane was switched without scrolling', async () => {
      push(HUB_HASH)
      scrollTo(900)
      document.querySelector<HTMLElement>('[data-latm-legacy-btn="true"]')!.click()
      push(NOTES_HASH)
      await travel(-1)
      expect(scrollTop).toBe(900)
    })
  })

  it('does not save a position when the hold ends after the route moved on', async () => {
    push(HUB_HASH)
    scrollTo(900)
    push(NOTES_HASH)
    history.back()
    const arrived = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
    vi.advanceTimersByTime(1)
    await arrived
    manager.syncMainRoute()
    scroller().innerHTML = `<div class="page"><div><div class="page-blocks-inner"></div></div></div>`
    manager.syncMainRoute()
    // The URL changes and the next page clamps the scroll before the plugin sees the route.
    history.pushState(null, '', NOTES_HASH)
    maxScroll = 40
    vi.advanceTimersByTime(HUB_SCROLL_HOLD_MS)
    maxScroll = 5000
    renderRoute()
    await travel(-1)
    expect(scrollTop).toBe(900)
  })

  it('ignores scrolling in the Right Sidebar', async () => {
    push(HUB_HASH)
    scrollTo(900)
    const sidebarList = document.querySelector('.sidebar-item-list')!
    sidebarList.scrollTop = 50
    emitScroll(sidebarList)
    push(NOTES_HASH)
    await travel(-1)
    expect(scrollTop).toBe(900)
    expect(sidebarList.scrollTop).toBe(50)
  })

  it('forgets positions on graph switch and stops scrolling after unload', async () => {
    push(HUB_HASH)
    scrollTo(900)
    push(NOTES_HASH)
    manager.resetForGraphChange()
    await travel(-1)
    expect(scrollTop).toBe(0)

    scrollTo(600)
    push(NOTES_HASH)
    manager.destroy()
    await travel(-1)
    expect(scrollTop).toBe(0)
  })

  it('keeps other data in the history entry state', () => {
    history.pushState({ other: 1 }, '', HUB_HASH)
    renderRoute()
    expect(history.state).toMatchObject({ other: 1 })
  })
})
