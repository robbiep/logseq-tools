import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver } from '../host/observer'
import type { PageViewsManager } from '../host/pageViews'
import { SidebarShortcutManager } from '../host/sidebar'
import { TopbarShortcutManager } from '../host/topbar'

const HEADER = `<div class="cp__header" id="head">
  <div class="l"><button id="search-button"></button></div>
  <div class="r"><button title="Home"></button></div>
</div>`

const buttons = () =>
  document.querySelectorAll<HTMLButtonElement>('[data-latm-mount="topbar-tasks"]')

describe('TopbarShortcutManager (top navbar Tasks Hub icon)', () => {
  beforeEach(() => {
    document.body.innerHTML = HEADER
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('adds one labelled icon button to the right-hand navbar controls', () => {
    const m = new TopbarShortcutManager(document, vi.fn())
    m.ensureInjected()
    m.ensureInjected()
    expect(buttons()).toHaveLength(1)
    expect(buttons()[0].closest('.cp__header > .r')).not.toBeNull()
    expect(buttons()[0].getAttribute('aria-label')).toBe('Open Tasks Hub')
    expect(buttons()[0].title).toContain('Open Tasks Hub')
    expect(buttons()[0].querySelector('svg')).not.toBeNull()
  })

  it('uses the same icon as the left sidebar Tasks item', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="left-sidebar"><div class="nav-header"></div></div>'
    )
    new TopbarShortcutManager(document, vi.fn()).ensureInjected()
    new SidebarShortcutManager(document, vi.fn()).ensureInjected()
    const sidebarIcon = document.querySelector('[data-latm-mount="sidebar-tasks"] svg')!
    expect(buttons()[0].querySelector('svg')!.innerHTML).toBe(sidebarIcon.innerHTML)
  })

  it('opens the hub on click and forwards Shift', () => {
    const open = vi.fn()
    new TopbarShortcutManager(document, open).ensureInjected()
    buttons()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(open).toHaveBeenLastCalledWith(false)
    buttons()[0].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    expect(open).toHaveBeenLastCalledWith(true)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it('does nothing without a navbar and removes the button on destroy', () => {
    const m = new TopbarShortcutManager(document, vi.fn())
    m.ensureInjected()
    m.destroy()
    expect(buttons()).toHaveLength(0)
    document.body.innerHTML = ''
    m.ensureInjected()
    expect(buttons()).toHaveLength(0)
  })

  it('is restored once by the DOM observer after Logseq re-renders the navbar', async () => {
    vi.useFakeTimers()
    const pageViews = {
      syncMainRoute: vi.fn(),
      syncDescriptionPlaceholders: vi.fn(),
      syncRightSidebarPages: vi.fn(),
      syncCloneIndicators: vi.fn(),
      sync: vi.fn().mockResolvedValue(undefined),
    } as unknown as PageViewsManager
    const topbar = new TopbarShortcutManager(document, vi.fn())
    const observer = new HostDomObserver(
      document,
      { scan: vi.fn() } as unknown as InlinePillsManager,
      pageViews,
      new SidebarShortcutManager(document, vi.fn()),
      null,
      topbar
    )
    observer.start()
    expect(buttons()).toHaveLength(1)

    document.body.innerHTML = HEADER
    expect(buttons()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(100)
    expect(buttons()).toHaveLength(1)

    observer.destroy()
    topbar.destroy()
    expect(buttons()).toHaveLength(0)
  })
})
