import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageViewsManager } from '../host/pageViews'
import type { HubPane } from '../model/types'
import type { UiContext } from '../ui/context'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal } from '../ui/modals'
import { closeAllPopovers } from '../ui/popoverManager'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import {
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const task = createTaskRecord({ numericId: 1, title: 'Alpha task', status: 'TODO' })
const project = createProjectRecord({ numericId: 1, title: 'Alpha project', status: 'Active' })

const pageHtml = (title: string) => `
  <div class="page relative"><div class="relative">
    <div class="ls-page-title"><span class="title">${title}</span></div>
    <div class="page-blocks-inner"></div>
  </div></div>`

describe('Tasks Hub Cmd+F / Ctrl+F (T-21237)', () => {
  let ctx: UiContext
  let manager: PageViewsManager
  let currentPage: string
  /** Stands in for Logseq's own shortcut handler. */
  const logseqFind = vi.fn()

  beforeEach(() => {
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: {
        getCurrentPage: vi.fn(async () => ({
          originalName: currentPage,
          name: currentPage.toLowerCase(),
        })),
        exitEditingMode: vi.fn(),
      },
    }
    const store = createMockStore({ tasks: [task], projects: [project], version: 1 })
    ctx = createMockUiContext({ store, todoSync: createMockTodoSync({}, store) })
    manager = new PageViewsManager(ctx)
    logseqFind.mockClear()
    window.addEventListener('keydown', logseqFind)
  })

  afterEach(() => {
    window.removeEventListener('keydown', logseqFind)
    closeAllPopovers()
    closeActiveSettingsDrawer()
    closeActiveModal()
    manager.destroy()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  /** Opens `main` in the main view and, when given, `sidebar` in the Right Sidebar. */
  async function openPages(main: string, sidebar?: string): Promise<void> {
    currentPage = main
    document.body.innerHTML = `
      <div id="left-sidebar"><a id="left-link">Tasks Hub</a></div>
      <div id="main-content-container">${pageHtml(main)}</div>
      <div id="right-sidebar">${
        sidebar
          ? `<div class="sidebar-item item-type-page">
              <div class="sidebar-item-header"><div class="page-title"><span>${sidebar}</span></div></div>
              <div role="region" id="sidebar-panel-content-0">${pageHtml(sidebar)}</div>
            </div>`
          : ''
      }</div>`
    await manager.sync()
  }

  const mainHub = () =>
    document.querySelector<HTMLElement>('#main-content-container [data-latm-mount="tasks-hub"]')
  const sidebarHub = () =>
    document.querySelector<HTMLElement>('#right-sidebar .latm-hub')
  const searchInput = (root: ParentNode = document) =>
    root.querySelector<HTMLInputElement>('[data-latm-hub-search]')

  function press(init: KeyboardEventInit = {}): KeyboardEvent {
    const e = new KeyboardEvent('keydown', {
      key: 'f',
      metaKey: true,
      bubbles: true,
      cancelable: true,
      ...init,
    })
    ;(document.activeElement ?? document.body).dispatchEvent(e)
    return e
  }
  const click = (el: Element) => {
    el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }))
  }

  function expectHubSearch(init?: KeyboardEventInit, root?: ParentNode): void {
    logseqFind.mockClear()
    expect(press(init).defaultPrevented).toBe(true)
    expect(logseqFind).not.toHaveBeenCalled()
    expect(searchInput(root)).not.toBeNull()
    expect(document.activeElement).toBe(searchInput(root))
  }
  function expectLogseqSearch(init?: KeyboardEventInit): void {
    logseqFind.mockClear()
    expect(press(init).defaultPrevented).toBe(false)
    expect(logseqFind).toHaveBeenCalledOnce()
  }

  describe.each<HubPane>(['tasks', 'projects', 'legacy'])('%s pane', (pane) => {
    it('expands and focuses the search, then selects its text when pressed again', async () => {
      await openPages('Tasks Hub')
      manager.setHubPane(pane)
      expect(searchInput()).toBeNull()
      expectHubSearch()

      const input = searchInput()!
      input.value = 'alpha'
      input.dispatchEvent(new Event('input'))
      input.setSelectionRange(5, 5)
      expectHubSearch()
      expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])

      input.blur()
      expectHubSearch()
      expect(searchInput()).toBe(input)
      expect(input.value).toBe('alpha')
    })
  })

  it('works with Ctrl+F and Caps Lock, but not with other modifiers', async () => {
    await openPages('Tasks Hub')
    for (const init of [
      { shiftKey: true },
      { altKey: true },
      { ctrlKey: true },
      { metaKey: false },
      { metaKey: false, ctrlKey: true, shiftKey: true },
      { key: 'g' },
    ]) {
      expectLogseqSearch(init)
      expect(searchInput()).toBeNull()
    }
    expectHubSearch({ metaKey: false, ctrlKey: true })
    expectHubSearch({ key: 'F' })
  })

  it('goes by the physical key only on layouts without Latin letters', async () => {
    await openPages('Tasks Hub')
    // Dvorak types "u" with the key that is F on QWERTY.
    expectLogseqSearch({ key: 'u', code: 'KeyF' })
    expectHubSearch({ key: 'а', code: 'KeyF' })
  })

  it('leaves Ctrl+F alone on macOS, where it moves the text cursor', async () => {
    vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel')
    await openPages('Tasks Hub')
    expectLogseqSearch({ metaKey: false, ctrlKey: true })
    expectHubSearch()
  })

  it('works right after the Hub was opened from the left sidebar', async () => {
    await openPages('Tasks Hub')
    click(document.querySelector('#left-link')!)
    expectHubSearch()
  })

  it.each([task.originalName, project.originalName, 'Daily Notes'])(
    'leaves Logseq search on %s, also with a Hub in the Right Sidebar',
    async (page) => {
      await openPages(page)
      expectLogseqSearch()
      await openPages(page, 'Tasks Hub')
      expect(sidebarHub()).not.toBeNull()
      expectLogseqSearch()

      click(sidebarHub()!.querySelector('.latm-hub-body')!)
      expectHubSearch({}, sidebarHub()!)
      searchInput(sidebarHub()!)!.blur()

      click(document.querySelector('#main-content-container .page')!)
      expectLogseqSearch()
    }
  )

  it('leaves Logseq search to a page used in the Right Sidebar beside the main Hub', async () => {
    await openPages('Tasks Hub', 'Daily Notes')
    const sidebarPage = document.querySelector('#right-sidebar .page')!
    click(sidebarPage)
    expectLogseqSearch()
    // A Hub re-render must not forget where the user was.
    manager.setHubPane('projects')
    expectLogseqSearch()

    const editor = document.createElement('textarea')
    sidebarPage.appendChild(editor)
    click(mainHub()!)
    editor.focus()
    expectLogseqSearch()
    editor.blur()
    click(mainHub()!)
    expectHubSearch({}, mainHub()!)
  })

  it('takes the key back once the Right Sidebar used last has closed', async () => {
    await openPages('Tasks Hub', 'Daily Notes')
    const item = document.querySelector('#right-sidebar .sidebar-item')!
    click(item.querySelector('.sidebar-item-header')!)
    expectLogseqSearch()
    // Logseq keeps `#right-sidebar` itself mounted while it is closed.
    item.remove()
    expectHubSearch()
  })

  it('leaves Logseq search to the PDF viewer until it is closed', async () => {
    await openPages('Tasks Hub')
    const pdf = document.createElement('div')
    pdf.className = 'extensions__pdf-container'
    document.body.appendChild(pdf)
    expectHubSearch()
    searchInput()!.blur()
    click(pdf)
    expectLogseqSearch()
    pdf.remove()
    expectHubSearch()
  })

  it('opens the search of the Hub in use when both views show one', async () => {
    await openPages('Tasks Hub', 'Tasks Hub')
    click(sidebarHub()!)
    expectHubSearch({}, sidebarHub()!)
    expect(searchInput(mainHub()!)).toBeNull()
    searchInput(sidebarHub()!)!.blur()
    click(mainHub()!)
    expectHubSearch({}, mainHub()!)
    expect(searchInput(sidebarHub()!)).toBeNull()
  })

  it('leaves the key to a text field outside the Hub', async () => {
    await openPages('Tasks Hub')
    const field = document.createElement('input')
    document.body.appendChild(field)
    field.focus()
    expectLogseqSearch()
  })

  it('does not act under an open plugin modal, drawer or popover', async () => {
    await openPages('Tasks Hub')
    openCreateTaskModal(ctx, {})
    expect(press().defaultPrevented).toBe(false)
    closeActiveModal()
    openSettingsDrawer(ctx)
    expect(press().defaultPrevented).toBe(false)
    closeActiveSettingsDrawer()
    mainHub()!.querySelector<HTMLButtonElement>('[data-latm-open-filter="true"]')!.click()
    expect(press().defaultPrevented).toBe(false)
    closeAllPopovers()
    expect(searchInput()).toBeNull()
    expectHubSearch()
  })

  it('yields to an open Logseq modal but not to its closed, still mounted root', async () => {
    await openPages('Tasks Hub')
    const modal = document.createElement('div')
    modal.className = 'ui__modal'
    modal.style.zIndex = '999'
    document.body.appendChild(modal)
    expectLogseqSearch()
    modal.style.zIndex = '-1'
    expectHubSearch()
  })

  it('stops after leaving the Hub and after the plugin unloads', async () => {
    await openPages('Tasks Hub')
    expectHubSearch()
    await openPages('Daily Notes')
    expectLogseqSearch()
    await openPages('Tasks Hub')
    expectHubSearch()
    searchInput()!.blur()
    manager.destroy()
    expectLogseqSearch()
  })
})
