import { describe, it, expect, vi, beforeEach } from 'vitest'
import { SidebarShortcutManager } from '../host/sidebar'

describe('SidebarShortcutManager (left-sidebar Task Manager item)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="left-sidebar"><div class="left-sidebar-inner"><div class="nav-header">
        <div class="journals-nav"><a class="item group flex items-center text-sm font-medium rounded-md">
          <span class="ui__icon ti ls-icon-calendar"></span><span class="flex-1">Journals</span></a></div>
      </div></div></div>`
  })

  it('mirrors native nav item markup', () => {
    new SidebarShortcutManager(document, vi.fn(), vi.fn()).ensureInjected()
    const wrapper = document.querySelector('.nav-header > [data-latm-mount="sidebar-tasks"]')!
    expect(wrapper.tagName).toBe('DIV')
    const item = wrapper.querySelector(':scope > a.item.latm-sidebar-item')!
    for (const c of ['group', 'flex', 'items-center', 'text-sm', 'font-medium', 'rounded-md']) {
      expect(item.classList.contains(c)).toBe(true)
    }
    expect(item.getAttribute('style')).toBeNull()
    expect(item.querySelector(':scope > span.ui__icon > svg')).not.toBeNull()
    expect(item.querySelector(':scope > span.flex-1')?.textContent).toBe('Task Manager')
  })

  it('opens the hub on click / Shift+Click / Enter', () => {
    const spy = vi.fn()
    new SidebarShortcutManager(document, spy, vi.fn()).ensureInjected()
    const item = document.querySelector('.latm-sidebar-item') as HTMLElement
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(spy).toHaveBeenLastCalledWith(false)
    item.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(spy).toHaveBeenLastCalledWith(true)
    item.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(spy).toHaveBeenCalledTimes(3)
  })

  it('toggles the native active class', () => {
    const m = new SidebarShortcutManager(document, vi.fn(), vi.fn())
    m.ensureInjected()
    const item = document.querySelector('.latm-sidebar-item')!
    m.setActive(true)
    expect(item.classList.contains('active')).toBe(true)
    m.setActive(false)
    expect(item.classList.contains('active')).toBe(false)
  })

  it('keeps the highlight when Logseq re-renders the sidebar, and applies one set before mounting', () => {
    const m = new SidebarShortcutManager(document, vi.fn(), vi.fn())
    const isActive = () => document.querySelector('.latm-sidebar-item')!.classList.contains('active')
    m.setActive(true)
    m.ensureInjected()
    expect(isActive()).toBe(true)
    document.querySelector('[data-latm-mount="sidebar-tasks"]')!.remove()
    m.ensureInjected()
    expect(isActive()).toBe(true)
    // Left the Hub while the sidebar was gone: the new row must not come back highlighted.
    document.querySelector('[data-latm-mount="sidebar-tasks"]')!.remove()
    m.setActive(false)
    m.ensureInjected()
    expect(isActive()).toBe(false)
  })

  it('is idempotent, re-injects after host re-render, and cleans up on destroy', () => {
    const m = new SidebarShortcutManager(document, vi.fn(), vi.fn())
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

  describe('destination list', () => {
    function setup() {
      const openHub = vi.fn()
      const openPane = vi.fn()
      const manager = new SidebarShortcutManager(document, openHub, openPane)
      manager.ensureInjected()
      return { manager, openHub, openPane }
    }
    const toggle = () => document.querySelector<HTMLButtonElement>('[data-latm-mount="sidebar-tasks"] button')!
    const list = () => document.getElementById(toggle().getAttribute('aria-controls')!)!
    const entries = () => Array.from(list().querySelectorAll<HTMLElement>('[role="button"]'))
    const entry = (label: string) => entries().find((el) => el.textContent === label)!
    const click = (el: HTMLElement, shiftKey = false) =>
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey }))

    it('starts collapsed; the toggle opens and closes it without navigating', () => {
      const { openHub, openPane } = setup()
      expect(list().hidden).toBe(true)
      expect(toggle().getAttribute('aria-expanded')).toBe('false')
      click(toggle())
      expect(list().hidden).toBe(false)
      expect(toggle().getAttribute('aria-expanded')).toBe('true')
      click(toggle())
      expect(list().hidden).toBe(true)
      expect(toggle().getAttribute('aria-expanded')).toBe('false')
      expect(openHub).not.toHaveBeenCalled()
      expect(openPane).not.toHaveBeenCalled()
    })

    it('leaves the toggle keyboard-operable: focusable, with its keys not cancelled', () => {
      const { openHub } = setup()
      toggle().focus()
      expect(document.activeElement).toBe(toggle())
      for (const key of ['Enter', ' ']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
        toggle().dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
      }
      expect(openHub).not.toHaveBeenCalled()
    })

    it('lists Inbox, Tasks and Projects in order', () => {
      setup()
      expect(entries().map((el) => el.textContent)).toEqual(['Inbox', 'Tasks', 'Projects'])
    })

    it.each([
      ['Tasks', 'tasks'],
      ['Projects', 'projects'],
    ])('%s opens its Hub pane on click, Shift+Click and Enter', (label, pane) => {
      const { openHub, openPane } = setup()
      click(entry(label))
      expect(openPane).toHaveBeenLastCalledWith(pane, false)
      click(entry(label), true)
      expect(openPane).toHaveBeenLastCalledWith(pane, true)
      entry(label).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(openPane).toHaveBeenCalledTimes(3)
      expect(openHub).not.toHaveBeenCalled()
    })

    it('Inbox is a disabled placeholder that does nothing', () => {
      const { openHub, openPane } = setup()
      expect(entry('Inbox').getAttribute('aria-disabled')).toBe('true')
      click(entry('Inbox'))
      entry('Inbox').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(openHub).not.toHaveBeenCalled()
      expect(openPane).not.toHaveBeenCalled()
    })

    it('stays open when Logseq re-renders the sidebar, and is removed on destroy', () => {
      const { manager } = setup()
      click(toggle())
      document.querySelector('[data-latm-mount="sidebar-tasks"]')!.remove()
      manager.ensureInjected()
      expect(list().hidden).toBe(false)
      expect(toggle().getAttribute('aria-expanded')).toBe('true')
      expect(document.querySelectorAll('[role="group"]')).toHaveLength(1)
      manager.destroy()
      expect(document.querySelector('[role="group"]')).toBeNull()
    })
  })
})
