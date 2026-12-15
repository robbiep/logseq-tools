import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SidebarShortcutManager } from '../host/sidebar'

describe('SidebarShortcutManager (left-sidebar Tasks shortcut)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="left-sidebar"><div class="left-sidebar-inner"><div class="nav-header">
        <div class="journals-nav"><a class="item group flex items-center text-sm font-medium rounded-md">
          <span class="ui__icon ti ls-icon-calendar"></span><span class="flex-1">Journals</span></a></div>
      </div></div></div>`
  })

  it('mirrors native nav item markup', () => {
    new SidebarShortcutManager(document, vi.fn()).ensureInjected()
    const wrapper = document.querySelector('.nav-header > [data-latm-mount="sidebar-tasks"]')!
    expect(wrapper.tagName).toBe('DIV')
    const item = wrapper.querySelector(':scope > a.item.latm-sidebar-item')!
    for (const c of ['group', 'flex', 'items-center', 'text-sm', 'font-medium', 'rounded-md']) {
      expect(item.classList.contains(c)).toBe(true)
    }
    expect(item.getAttribute('style')).toBeNull()
    expect(item.querySelector(':scope > span.ui__icon > svg')).not.toBeNull()
    expect(item.querySelector(':scope > span.flex-1')?.textContent).toBe('Tasks')
  })

  it('opens the hub on click / Shift+Click / Enter', () => {
    const spy = vi.fn()
    new SidebarShortcutManager(document, spy).ensureInjected()
    const item = document.querySelector('.latm-sidebar-item') as HTMLElement
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(spy).toHaveBeenLastCalledWith(false)
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(spy).toHaveBeenLastCalledWith(true)
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(spy).toHaveBeenCalledTimes(3)
  })

  it('toggles the native active class', () => {
    const m = new SidebarShortcutManager(document, vi.fn())
    m.ensureInjected()
    const item = document.querySelector('.latm-sidebar-item')!
    m.setActive(true)
    expect(item.classList.contains('active')).toBe(true)
    m.setActive(false)
    expect(item.classList.contains('active')).toBe(false)
  })

  it('is idempotent, re-injects after host re-render, and cleans up on destroy', () => {
    const m = new SidebarShortcutManager(document, vi.fn())
    m.ensureInjected()
    m.ensureInjected()
    expect(document.querySelectorAll('[data-latm-mount="sidebar-tasks"]')).toHaveLength(1)
    document.querySelector('[data-latm-mount="sidebar-tasks"]')!.remove()
    m.ensureInjected()
    expect(document.querySelectorAll('[data-latm-mount="sidebar-tasks"]')).toHaveLength(1)
    m.setActive(true)
    expect(document.querySelector('.latm-sidebar-item.active')).not.toBeNull()
    m.destroy()
    expect(document.querySelector('[data-latm-mount="sidebar-tasks"]')).toBeNull()
  })
})
