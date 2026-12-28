import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  DESCRIPTION_ACTIVATING_CLASS,
  DESCRIPTION_EMPTY_BLOCK_CLASS,
  DESCRIPTION_PLACEHOLDER_TEXT,
  isDomBlockBlank,
  resolveDescriptionPlaceholder,
} from '../host/descriptionPlaceholder'
import { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver } from '../host/observer'
import { PageViewsManager } from '../host/pageViews'
import { SidebarShortcutManager } from '../host/sidebar'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'

const PROPS = `<div class="ls-block pre-block" blockid="props"><div class="block-content"><div class="page-properties">status:: Todo</div></div></div>`
const blank = (id = 'note') => `<div class="ls-block" blockid="${id}"><div class="block-content"></div></div>`
const text = (t: string, id = 'note') =>
  `<div class="ls-block" blockid="${id}"><div class="block-content">${t}</div></div>`

function root(html: string): HTMLElement {
  const el = document.createElement('div')
  el.className = 'page-blocks-inner'
  el.innerHTML = html
  return el
}

describe('resolveDescriptionPlaceholder (U-94)', () => {
  it('marks a single blank body block below Block 1', () => {
    const r = root(PROPS + blank())
    const state = resolveDescriptionPlaceholder(r, true)
    expect(state.kind).toBe('block')
    expect(state.kind === 'block' && state.blockEl.getAttribute('blockid')).toBe('note')
  })

  it('asks for the row when the page holds only Block 1', () => {
    expect(resolveDescriptionPlaceholder(root(PROPS), true).kind).toBe('no-body')
    // A `.pre-block` counts as Block 1 even before the record knows it.
    expect(resolveDescriptionPlaceholder(root(PROPS), false).kind).toBe('no-body')
  })

  it('shows nothing once the page has any body content', () => {
    expect(resolveDescriptionPlaceholder(root(PROPS + text('Hello')), true).kind).toBe('none')
    expect(resolveDescriptionPlaceholder(root(PROPS + blank('a') + blank('b')), true).kind).toBe('none')
    const nested = `<div class="ls-block" blockid="p"><div class="block-content"></div>
      <div class="block-children-container"><div class="ls-block" blockid="c"><div class="block-content">child</div></div></div></div>`
    expect(resolveDescriptionPlaceholder(root(PROPS + nested), true).kind).toBe('none')
    const collapsed = `<div class="ls-block" blockid="p" haschild="true" data-collapsed="true"><div class="block-content"></div></div>`
    expect(resolveDescriptionPlaceholder(root(PROPS + collapsed), true).kind).toBe('none')
    expect(resolveDescriptionPlaceholder(root(PROPS + text('<img src="x.png">')), true).kind).toBe('none')
  })

  it('treats a prose Block 1 as body, and an unrendered page as nothing', () => {
    expect(resolveDescriptionPlaceholder(root(text('Prose')), false).kind).toBe('none')
    expect(resolveDescriptionPlaceholder(root(''), true).kind).toBe('none')
    expect(resolveDescriptionPlaceholder(null, true).kind).toBe('none')
  })

  it('stops scanning once the first body block rules the placeholder out', () => {
    const big = `<div class="ls-block" blockid="p"><div class="block-content">Text</div>
      <div class="block-children-container">${Array.from({ length: 50 }, (_, i) => text('c', `c${i}`)).join('')}</div></div>`
    const r = root(PROPS + big)
    const closest = vi.spyOn(Element.prototype, 'closest')
    expect(resolveDescriptionPlaceholder(r, true).kind).toBe('none')
    // Block 1 and the first body block only (two `closest` calls each), never the 50 children.
    expect(closest.mock.calls.length).toBeLessThanOrEqual(4)
    closest.mockRestore()
  })

  it('ignores blocks of embeds and plugin mounts', () => {
    const embed = `<div class="ls-block" blockid="e"><div class="block-content"><div class="embed-page">
      <div class="ls-block" blockid="x"><div class="block-content">Embedded</div></div></div></div></div>`
    expect(resolveDescriptionPlaceholder(root(PROPS + embed), true).kind).toBe('none')
  })

  it('reads an edited block from its textarea', () => {
    const r = root(PROPS + `<div class="ls-block" blockid="note"><div class="editor-wrapper"><textarea></textarea></div></div>`)
    const block = r.querySelector('[blockid="note"]') as HTMLElement
    expect(isDomBlockBlank(block)).toBe(true)
    ;(block.querySelector('textarea') as HTMLTextAreaElement).value = 'typing'
    expect(isDomBlockBlank(block)).toBe(false)
  })

  it('ignores plugin textareas inside .block-content (e.g. an empty Notion Table cell editor)', () => {
    const notionTable = `<div class="ls-block" blockid="note">
      <div class="block-content" blockid="note">
        <div class="table-wrapper" data-nt-hidden="true"><table><tr><th>Category</th></tr></table></div>
        <div class="nt-host forbid-edit">
          <table><tbody><tr><td><textarea class="nt-cell-editor forbid-edit"></textarea></td></tr></tbody></table>
        </div>
      </div>
    </div>`
    const r = root(PROPS + notionTable)
    expect(resolveDescriptionPlaceholder(r, true).kind).toBe('none')

    // Even a table or raw HTML textarea/select with no text content is not a blank block.
    const emptyTable = `<div class="ls-block" blockid="note"><div class="block-content"><table><tr><td></td></tr></table></div></div>`
    expect(resolveDescriptionPlaceholder(root(PROPS + emptyTable), true).kind).toBe('none')
    const rawTextarea = `<div class="ls-block" blockid="note"><div class="block-content"><textarea></textarea></div></div>`
    expect(resolveDescriptionPlaceholder(root(PROPS + rawTextarea), true).kind).toBe('none')
    const nestedEditorWrapper = `<div class="ls-block" blockid="note"><div class="block-content"><div class="editor-wrapper"><textarea></textarea></div></div></div>`
    expect(resolveDescriptionPlaceholder(root(PROPS + nestedEditorWrapper), true).kind).toBe('none')
  })

  it('never treats a block without rendered content as blank', () => {
    expect(isDomBlockBlank(root(`<div class="ls-block"></div>`).firstElementChild as HTMLElement)).toBe(false)
  })

  it('ships the placeholder text and the add-button rule in the stylesheet', () => {
    // Text and hidden bullet only while no block of the page is edited (no flash on Enter).
    expect(STYLES).toContain(
      `.page-blocks-inner:not(:has(.editor-wrapper)) .ls-block.${DESCRIPTION_EMPTY_BLOCK_CLASS} .block-content::before`
    )
    expect(STYLES).toContain(`content: '${DESCRIPTION_PLACEHOLDER_TEXT}'`)
    expect(STYLES).toContain('[data-latm-mount="description-placeholder"] ~ .add-button-link-wrap')
    // 35% opacity, the bullet hidden while the placeholder shows, the row's text hidden while
    // pressed and once activated (keyboard focus shows a ring instead).
    expect(STYLES).toMatch(/\.block-content::before \{[^}]*opacity: 0\.35;/)
    expect(STYLES).toContain(
      `.page-blocks-inner:not(:has(.editor-wrapper)) .ls-block.${DESCRIPTION_EMPTY_BLOCK_CLASS} .bullet-container`
    )
    expect(STYLES).toMatch(
      /\.latm-description-placeholder:active \.latm-description-placeholder-text,\s*\.latm-description-placeholder\.latm-description-placeholder-activating \.latm-description-placeholder-text \{\s*visibility: hidden;/
    )
    expect(STYLES).toContain('.latm-description-placeholder:focus-visible {')
    expect(STYLES).not.toMatch(/\.latm-description-placeholder:focus[ :][^{]*\.latm-description-placeholder-text/)
    // The row matches .page-blocks-inner's OG offset (-20px in the main view only, 0 with the
    // fold button on the right) and hides its bullet.
    expect(STYLES).toMatch(/#main-content-container \[data-latm-mount="description-placeholder"\] \{\s*margin-left: -20px;/)
    expect(STYLES).toMatch(
      /main\.ls-fold-button-on-right #main-content-container \[data-latm-mount="description-placeholder"\] \{\s*margin-left: 0;/
    )
    expect(STYLES).toMatch(/\.latm-description-placeholder \.bullet-container \{\s*visibility: hidden;/)
  })
})

describe('PageViewsManager description placeholder (U-94)', () => {
  let ctx: UiContext
  let manager: PageViewsManager
  let task: TaskRecord
  let project: ProjectRecord
  let editBlock: ReturnType<typeof vi.fn>
  let currentPage: { originalName: string; name: string }

  function setPage(blocksHtml: string, sidebarHtml = '') {
    document.body.innerHTML = `
      <div id="main-content-container">
        <div class="page">
          <div class="relative">
            <div class="page-blocks-inner">${blocksHtml}</div>
            <div class="add-button-link-wrap"></div>
          </div>
          <div class="references page-linked"><div class="ls-block" blockid="ref"><div class="block-content"></div></div></div>
        </div>
      </div>
      <div id="right-sidebar">${sidebarHtml}</div>`
  }

  const blocksInner = () => document.querySelector('#main-content-container .page-blocks-inner') as HTMLElement
  const row = () => document.querySelector('[data-latm-mount="description-placeholder"]') as HTMLElement | null
  const marked = () => Array.from(document.querySelectorAll(`.${DESCRIPTION_EMPTY_BLOCK_CLASS}`))

  beforeEach(() => {
    task = createTaskRecord({ numericId: 7, title: 'Write docs', uuid: 'page-t7', rawBlock1Content: 'status:: Todo' })
    project = createProjectRecord({ numericId: 3, title: 'Launch', uuid: 'page-p3', rawBlock1Content: 'status:: Active' })
    currentPage = { originalName: task.originalName, name: task.lowerName }
    editBlock = vi.fn(async () => {})
    ;(globalThis as unknown as { logseq: unknown }).logseq = {
      Editor: { getCurrentPage: vi.fn(async () => currentPage), exitEditingMode: vi.fn(), editBlock },
    }
    const store = createMockStore({ tasks: [task], projects: [project], version: 1 })
    ctx = createMockUiContext({ store })
    manager = new PageViewsManager(ctx)
  })

  afterEach(() => {
    manager.destroy()
    document.body.innerHTML = ''
    delete (globalThis as unknown as { logseq?: unknown }).logseq
  })

  it('marks the blank first body bullet, follows content changes, and leaves references alone', async () => {
    setPage(PROPS + blank())
    await manager.sync()
    expect(marked().map((el) => el.getAttribute('blockid'))).toEqual(['note'])
    expect(row()).toBeNull()

    // Text typed and saved: hidden.
    ;(blocksInner().querySelector('[blockid="note"] .block-content') as HTMLElement).textContent = 'Hello'
    await manager.sync()
    expect(marked()).toEqual([])

    // All content cleared again: back.
    ;(blocksInner().querySelector('[blockid="note"] .block-content') as HTMLElement).textContent = ''
    await manager.sync()
    expect(marked().map((el) => el.getAttribute('blockid'))).toEqual(['note'])
  })

  it('never sets a placeholder on the editor, and keeps the class (CSS hides text and bullet only when not editing)', async () => {
    setPage(PROPS + `<div class="ls-block" blockid="note"><div class="editor-wrapper"><textarea></textarea></div></div>`)
    await manager.sync()
    const textarea = blocksInner().querySelector('textarea') as HTMLTextAreaElement
    expect(textarea.hasAttribute('placeholder')).toBe(false)
    expect(marked().length).toBe(1)
    textarea.value = 'x'
    await manager.sync()
    expect(marked()).toEqual([])
  })

  it('drops the placeholder before paint when Enter in the blank first bullet adds a block', async () => {
    setPage(PROPS + `<div class="ls-block" blockid="note"><div class="editor-wrapper"><textarea></textarea></div></div>`)
    await manager.sync()
    expect(marked().length).toBe(1)
    const inlinePills = new InlinePillsManager(document, {
      getEntity: () => null,
      getEntityByUuid: () => null,
      getEntitiesByTicketId: () => [],
      getProject: () => null,
      getSettings: () => ctx.store.settings,
      getDateFormat: () => ctx.store.dateFormat,
      updateStatus: vi.fn(),
      openPage: vi.fn(),
    })
    const observer = new HostDomObserver(document, inlinePills, manager, new SidebarShortcutManager(document, vi.fn(), vi.fn()))
    observer.start()
    try {
      // Logseq's Enter: the blank block leaves edit mode and the new block opens in the editor.
      const note = blocksInner().querySelector('[blockid="note"]') as HTMLElement
      note.innerHTML = '<div class="block-content"></div>'
      blocksInner().insertAdjacentHTML(
        'beforeend',
        `<div class="ls-block" blockid="next"><div class="editor-wrapper"><textarea></textarea></div></div>`
      )
      // The observer callback (a microtask, before paint) already dropped it; no debounce.
      await Promise.resolve()
      expect(marked()).toEqual([])

      // Backspace removes the new block: the blank first bullet is the whole body again.
      blocksInner().querySelector('[blockid="next"]')?.remove()
      await Promise.resolve()
      expect(marked().map((el) => el.getAttribute('blockid'))).toEqual(['note'])
    } finally {
      observer.destroy()
      inlinePills.destroy()
    }
  })

  it('shows the row on a page with only Block 1, hides the add button, and opens a blank note block', async () => {
    setPage(PROPS)
    const ensure = vi.spyOn(ctx.mutations, 'ensureDescriptionBlock').mockResolvedValue('new-note')
    await manager.sync()
    const r = row()!
    expect(r.textContent).toBe(DESCRIPTION_PLACEHOLDER_TEXT)
    // Logseq OG's block layout classes, so the text starts where a block's text does; no
    // `.ls-block` / `.block-content` (Logseq's code and the emptiness check look those up).
    expect(r.querySelector('.block-main-container > .block-control-wrap > .block-control')).not.toBeNull()
    expect(r.querySelector('.block-control-wrap > .bullet-link-wrap > .bullet-container > .bullet')).not.toBeNull()
    expect(r.querySelector('.ls-block, .block-content, .block-content-wrapper')).toBeNull()
    expect(blocksInner().nextElementSibling).toBe(r)
    expect(STYLES).toContain('[data-latm-mount="description-placeholder"] ~ .add-button-link-wrap')

    // Zero churn on unchanged scans.
    await manager.sync()
    expect(row()).toBe(r)

    // Focus alone (tabbing past, focus restored by Logseq) never writes or opens the editor.
    r.dispatchEvent(new Event('focus'))
    await Promise.resolve()
    expect(ensure).not.toHaveBeenCalled()

    // A double click: one write, then the editor opens on the returned block; the row's text is
    // hidden from the click on.
    r.click()
    r.click()
    expect(r.classList.contains(DESCRIPTION_ACTIVATING_CLASS)).toBe(true)
    await vi.waitFor(() => expect(editBlock).toHaveBeenCalledWith('new-note'))
    expect(ensure).toHaveBeenCalledTimes(1)
    expect(ensure.mock.calls[0][0].originalName).toBe(task.originalName)

    // Logseq renders the new block before its editor opens: the row goes, and the blank-bullet
    // placeholder is held back on it (no flash between the row and the editor).
    blocksInner().insertAdjacentHTML('beforeend', blank('new-note'))
    await manager.sync()
    expect(row()).toBeNull()
    expect(marked()).toEqual([])

    // The editor opens: the hold ends (CSS hides the placeholder while editing anyway).
    const note = blocksInner().querySelector('[blockid="new-note"]') as HTMLElement
    note.innerHTML = '<div class="editor-wrapper"><textarea></textarea></div>'
    await manager.sync()
    expect(marked().map((el) => el.getAttribute('blockid'))).toEqual(['new-note'])

    // Leaving it blank shows the placeholder again, as for any blank first bullet.
    note.innerHTML = '<div class="block-content"></div>'
    await manager.sync()
    expect(marked().map((el) => el.getAttribute('blockid'))).toEqual(['new-note'])
  })

  it('holds the placeholder back while the block is being written, and restores the row on failure', async () => {
    setPage(PROPS)
    let finishWrite: (uuid: string) => void = () => {}
    const ensure = vi
      .spyOn(ctx.mutations, 'ensureDescriptionBlock')
      .mockImplementationOnce(() => new Promise<string>((resolve) => (finishWrite = resolve)))
    await manager.sync()
    row()!.click()

    // The block lands (DB echo) while the write call is still pending: no placeholder on it.
    blocksInner().insertAdjacentHTML('beforeend', blank('pending-note'))
    await manager.sync()
    expect(marked()).toEqual([])
    finishWrite('pending-note')
    await vi.waitFor(() => expect(editBlock).toHaveBeenCalledWith('pending-note'))
    expect(ensure).toHaveBeenCalledTimes(1)

    // A failed activation: the error toast shows and the row's text comes back.
    blocksInner().querySelector('[blockid="pending-note"]')?.remove()
    manager.destroy()
    manager = new PageViewsManager(ctx)
    ensure.mockRejectedValueOnce(new Error('boom'))
    await manager.sync()
    const r = row()!
    r.click()
    await vi.waitFor(() => expect(ctx.showToast).toHaveBeenCalled())
    expect(r.classList.contains(DESCRIPTION_ACTIVATING_CLASS)).toBe(false)
  })

  it('starts the edit from the keyboard with Enter or Space only', async () => {
    setPage(PROPS)
    const ensure = vi.spyOn(ctx.mutations, 'ensureDescriptionBlock').mockResolvedValue('new-note')
    await manager.sync()
    row()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
    await Promise.resolve()
    expect(ensure).not.toHaveBeenCalled()
    row()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await vi.waitFor(() => expect(editBlock).toHaveBeenCalledWith('new-note'))
    expect(ensure).toHaveBeenCalledTimes(1)
  })

  it('works with raw Block 1 shown', async () => {
    ctx.store.updateSettings({ hideRawPropertiesOnEntityPages: false })
    setPage(PROPS + blank())
    await manager.sync()
    expect(marked().length).toBe(1)
  })

  it('never appears on regular pages or the Tasks Hub, and is cleaned up on unmount', async () => {
    setPage(PROPS + blank())
    currentPage = { originalName: 'Some note', name: 'some note' }
    await manager.sync()
    expect(marked()).toEqual([])

    currentPage = { originalName: task.originalName, name: task.lowerName }
    await manager.sync()
    expect(marked().length).toBe(1)
    manager.destroy()
    expect(marked()).toEqual([])
  })

  it('covers Task and Project items in the Right Sidebar', async () => {
    const item = (name: string, blocks: string) => `
      <div class="sidebar-item item-type-page">
        <div class="sidebar-item-header"><a class="page-ref" data-ref="${name.toLowerCase()}">${name}</a></div>
        <div class="sidebar-item-content"><div class="page"><div class="page-blocks-inner">${blocks}</div></div></div>
      </div>`
    setPage(PROPS + text('Body'), item(project.originalName, PROPS) + item(task.originalName, PROPS + blank('s-note')))
    await manager.sync()
    manager.syncRightSidebarPages()
    const sidebar = document.querySelector('#right-sidebar') as HTMLElement
    expect(sidebar.querySelectorAll('[data-latm-mount="description-placeholder"]').length).toBe(1)
    expect(Array.from(sidebar.querySelectorAll(`.${DESCRIPTION_EMPTY_BLOCK_CLASS}`)).map((el) => el.getAttribute('blockid'))).toEqual(['s-note'])
    // The main page has a body: nothing there.
    expect(row()?.closest('#right-sidebar')).toBeTruthy()
    expect(blocksInner().querySelector(`.${DESCRIPTION_EMPTY_BLOCK_CLASS}`)).toBeNull()
  })
})

describe('EntityMutations.ensureDescriptionBlock (U-94)', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    restore?.()
    restore = null
  })

  function setup(blocks: string[]) {
    const fake = createFakeLogseq({ pages: [{ name: 'Tasks/(T-1) A', uuid: 'page-t1', blocks }] })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const entity = { uuid: 'page-t1', originalName: 'Tasks/(T-1) A', lowerName: 'tasks/(t-1) a' }
    return { fake, mutations, entity }
  }

  it('returns the existing first note block without writing', async () => {
    const { fake, mutations, entity } = setup(['status:: Todo', ''])
    const uuid = await mutations.ensureDescriptionBlock(entity)
    expect(uuid).toBe(fake.inspect.blocks('page-t1')[1].uuid)
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
  })

  it('appends one blank note block below Block 1, never the placeholder text', async () => {
    const { fake, mutations, entity } = setup(['status:: Todo'])
    const uuid = await mutations.ensureDescriptionBlock(entity)
    expect(fake.inspect.contents('page-t1')).toEqual(['status:: Todo', ''])
    expect(fake.inspect.blocks('page-t1')[1].uuid).toBe(uuid)
    expect(mutations.isEditedTouchSuppressed(entity.originalName)).toBe(true)
  })

  it('refuses a page that reads with no blocks (transient read)', async () => {
    const { fake, mutations, entity } = setup([])
    await expect(mutations.ensureDescriptionBlock(entity)).rejects.toThrow(/loading/)
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
  })
})
