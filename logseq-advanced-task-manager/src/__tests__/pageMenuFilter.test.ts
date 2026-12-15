import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  allowedPageMenuTargets,
  classifyPageForMenu,
  PAGE_MENU_CONVERSIONS,
  PageMenuFilter,
} from '../host/pageMenuFilter'

const shown = (name: string, meta?: { journal: boolean; whiteboard: boolean }) =>
  [...allowedPageMenuTargets(classifyPageForMenu(name, meta))].sort()

describe('page menu conversion visibility (U-38)', () => {
  it('offers only the valid conversions per page kind', () => {
    expect(shown('Tasks/(T-1) Alpha')).toEqual(['page', 'project'])
    expect(shown('Projects/(P-2) Beta')).toEqual(['page', 'task'])
    expect(shown('Some Page')).toEqual(['project', 'task'])
    for (const reserved of ['Tasks Hub', 'tasks', 'Projects', 'Contents', 'card', 'Journals', 'Favorites', 'Flashcards', 'TODO', 'All pages']) expect(shown(reserved)).toEqual([])
    expect(shown('Dec 5th, 2026', { journal: true, whiteboard: false })).toEqual([])
    expect(shown('Board', { journal: false, whiteboard: true })).toEqual([])
  })
})

describe('PageMenuFilter', () => {
  afterEach(() => {
    document.body.innerHTML = ''
    window.location.hash = ''
  })

  const renderMenu = () => {
    const menu = document.createElement('div')
    menu.className = 'ui__dropdown-menu-content'
    for (const [label] of [...PAGE_MENU_CONVERSIONS, ['Open in default app']]) {
      const a = document.createElement('a')
      a.className = 'menu-link'
      a.textContent = label
      menu.append(a)
    }
    document.body.append(menu)
  }
  const visible = () =>
    [...document.querySelectorAll<HTMLElement>('a.menu-link')]
      .filter((a) => a.style.display !== 'none')
      .map((a) => a.textContent)

  it('filters the main-view menu by the route page', () => {
    window.location.hash = '#/page/' + encodeURIComponent('Tasks/(T-1) Alpha')
    const filter = new PageMenuFilter(document, vi.fn())
    filter.noteTrigger(document.body)
    renderMenu()
    filter.apply()
    expect(visible()).toEqual(['Convert to Project', 'Convert to Page', 'Open in default app'])
  })

  it('filters a Right Sidebar menu by that item page, and hides journals once known', async () => {
    window.location.hash = '#/page/' + encodeURIComponent('Projects/(P-1) Main')
    document.body.innerHTML =
      '<div id="right-sidebar"><div class="sidebar-item"><div class="sidebar-item-header">' +
      '<span class="page-title">Dec 5th, 2026</span><button id="dots"></button></div></div></div>'
    const loadMeta = vi.fn().mockResolvedValue({ journal: true, whiteboard: false })
    const filter = new PageMenuFilter(document, loadMeta)
    filter.noteTrigger(document.getElementById('dots'))
    renderMenu()
    filter.apply()
    expect(visible()).toEqual(['Convert to Task', 'Convert to Project', 'Open in default app'])
    await vi.waitFor(() => expect(visible()).toEqual(['Open in default app']))
    expect(loadMeta).toHaveBeenCalledWith('Dec 5th, 2026')
  })

  it('keeps the remembered page while an item in the open menu is clicked', () => {
    window.location.hash = '#/page/' + encodeURIComponent('Tasks/(T-1) Alpha')
    const filter = new PageMenuFilter(document, vi.fn())
    filter.noteTrigger(document.body)
    renderMenu()
    window.location.hash = '#/page/other'
    filter.noteTrigger(document.querySelector('a.menu-link'))
    filter.apply()
    expect(visible()).toEqual(['Convert to Project', 'Convert to Page', 'Open in default app'])
  })

  it('hides nothing on a zoomed-in block (block UUID route)', () => {
    window.location.hash = '#/page/6571f0a2-1b2c-4d5e-8f90-123456789abc'
    const filter = new PageMenuFilter(document, vi.fn())
    filter.noteTrigger(document.body)
    renderMenu()
    filter.apply()
    expect(visible()).toHaveLength(4)
  })

  it('leaves autocomplete rows alone', () => {
    window.location.hash = '#/page/' + encodeURIComponent('Tasks/(T-1) Alpha')
    document.body.innerHTML = '<div id="ui__ac"><a class="menu-link">Convert to Task</a></div>'
    const filter = new PageMenuFilter(document, vi.fn())
    filter.noteTrigger(document.body)
    filter.apply()
    expect(visible()).toEqual(['Convert to Task'])
  })

  it('filters a dropdown as soon as it is added, once started', async () => {
    window.location.hash = '#/page/' + encodeURIComponent('Projects/(P-1) Main')
    const filter = new PageMenuFilter(document, vi.fn())
    filter.start()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    renderMenu()
    await vi.waitFor(() => expect(visible()).toEqual(['Convert to Task', 'Convert to Page', 'Open in default app']))
    filter.destroy()
  })

  it('drops journal flags loaded before a graph switch', async () => {
    window.location.hash = '#/page/' + encodeURIComponent('Dec 5th, 2026')
    let resolve!: (m: { journal: boolean; whiteboard: boolean }) => void
    const filter = new PageMenuFilter(document, () => new Promise((r) => (resolve = r)))
    filter.noteTrigger(document.body)
    filter.reset()
    resolve({ journal: true, whiteboard: false })
    await Promise.resolve()
    filter.noteTrigger(document.body)
    renderMenu()
    filter.apply()
    expect(visible()).toEqual(['Convert to Task', 'Convert to Project', 'Open in default app'])
  })

  it('hides nothing when the page cannot be determined', () => {
    const filter = new PageMenuFilter(document, vi.fn())
    filter.noteTrigger(document.body)
    renderMenu()
    filter.apply()
    expect(visible()).toHaveLength(4)
  })
})

describe('PageMenuFilter in a host document from another window (plugin iframe)', () => {
  it('filters menus and reads sidebar clicks whose nodes are not instances of this realm', async () => {
    const frame = document.createElement('iframe')
    document.body.append(frame)
    const host = frame.contentDocument!
    host.defaultView!.location.hash = '#/page/' + encodeURIComponent('Projects/(P-1) Main')
    host.body.innerHTML =
      '<div id="right-sidebar"><div class="sidebar-item"><div class="sidebar-item-header">' +
      '<span class="page-title">Tasks/(T-1) Alpha</span><button id="dots"></button></div></div></div>'
    expect(host.body instanceof Element).toBe(false)
    const filter = new PageMenuFilter(host, vi.fn())
    filter.start()
    host.getElementById('dots')!.dispatchEvent(new host.defaultView!.Event('pointerdown', { bubbles: true }))
    const menu = host.createElement('div')
    for (const [label] of PAGE_MENU_CONVERSIONS) {
      const a = host.createElement('a')
      a.className = 'menu-link'
      a.textContent = label
      menu.append(a)
    }
    host.body.append(menu)
    const visible = () =>
      [...host.querySelectorAll<HTMLElement>('a.menu-link')].filter((a) => a.style.display !== 'none').map((a) => a.textContent)
    await vi.waitFor(() => expect(visible()).toEqual(['Convert to Project', 'Convert to Page']))
    filter.destroy()
    frame.remove()
  })
})
