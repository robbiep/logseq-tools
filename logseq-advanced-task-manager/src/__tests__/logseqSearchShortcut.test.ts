/** `Cmd+K` / `Ctrl+K` opens Logseq's search from anywhere in the plugin's UI (T-21274). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PageViewsManager } from '../host/pageViews'
import { BulkProgressDialog } from '../ui/bulkProgress'
import type { UiContext } from '../ui/context'
import { createCommentsSection } from '../ui/commentsSection'
import { openCommentsPopover } from '../ui/commentsPopover'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { installLogseqSearchShortcut } from '../ui/logseqSearchShortcut'
import { closeActiveModal, openConfirmDeleteModal, openRemoveSortConfirmModal } from '../ui/modals'
import { PageAutocompleteController } from '../ui/pageAutocomplete'
import { openLabelsPicker } from '../ui/pickers'
import { closeAllPopovers, hasAnyActivePopover, registerActivePopover } from '../ui/popoverManager'
import { toAnchorRect } from '../ui/popoverPosition'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { renderTaskHeader } from '../ui/taskHeader'
import { cleanUpComments, comment, commentsBox, createCommentsEnv } from './helpers/commentHarness'
import {
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const openSearch = vi.fn(async () => {})
const onError = vi.fn()
const dismissBulkProgress = vi.fn()
/** Stands in for Logseq's own shortcut handler. */
const logseqKeys = vi.fn()
let platform = 'MacIntel'
let uninstall: () => void

beforeEach(() => {
  platform = 'MacIntel'
  vi.spyOn(window.navigator, 'platform', 'get').mockImplementation(() => platform)
  for (const fn of [openSearch, onError, dismissBulkProgress, logseqKeys]) fn.mockReset()
  openSearch.mockResolvedValue(undefined)
  uninstall = installLogseqSearchShortcut(document, { openSearch, dismissBulkProgress, onError })
  window.addEventListener('keydown', logseqKeys)
})

afterEach(() => {
  uninstall()
  window.removeEventListener('keydown', logseqKeys)
  closeAllPopovers()
  closeActiveModal()
  closeActiveSettingsDrawer()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function press(init: KeyboardEventInit = {}, target: Element = document.activeElement ?? document.body) {
  const e = new KeyboardEvent('keydown', {
    key: 'k',
    code: 'KeyK',
    metaKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(e)
  return e
}

function expectSearchOpens(init?: KeyboardEventInit, target?: Element): void {
  openSearch.mockClear()
  expect(press(init, target).defaultPrevented).toBe(true)
  // Exactly once: not by Logseq's own shortcut too.
  expect(openSearch).toHaveBeenCalledOnce()
  expect(logseqKeys).not.toHaveBeenCalled()
}

/** A focused text field in a plugin mount that keeps its keys, as the plugin's fields do. */
function addPluginField(): HTMLInputElement {
  const mount = document.body.appendChild(document.createElement('div'))
  mount.setAttribute('data-latm-mount', 'test')
  const input = mount.appendChild(document.createElement('input'))
  input.addEventListener('keydown', (e) => e.stopPropagation())
  input.focus()
  return input
}

describe('which presses open the search', () => {
  it('takes Cmd+K on macOS and Ctrl+K elsewhere', () => {
    addPluginField()
    expectSearchOpens()
    const input = addPluginField()
    expect(press({ metaKey: false, ctrlKey: true }).defaultPrevented).toBe(false)
    platform = 'Win32'
    expectSearchOpens({ metaKey: false, ctrlKey: true }, input)
    expect(press({}, input).defaultPrevented).toBe(false)
  })

  it('goes by the physical key on a non-Latin layout', () => {
    addPluginField()
    expectSearchOpens({ key: 'л' })
  })

  it.each([
    ['Shift', { shiftKey: true }],
    ['Alt', { altKey: true }],
    ['Ctrl and Cmd', { ctrlKey: true }],
    ['IME composition', { isComposing: true }],
    ['no modifier', { metaKey: false }],
    ['another letter', { key: 'j', code: 'KeyJ' }],
  ])('ignores %s and keeps the field isolated', (_name, init) => {
    addPluginField()
    expect(press(init).defaultPrevented).toBe(false)
    expect(openSearch).not.toHaveBeenCalled()
    expect(logseqKeys).not.toHaveBeenCalled()
  })

  it('opens the search once while the keys are held', () => {
    const input = addPluginField()
    expectSearchOpens()
    expect(press({ repeat: true }, input).defaultPrevented).toBe(true)
    expect(openSearch).toHaveBeenCalledOnce()
  })

  it('leaves presses outside the plugin UI, and in Logseq dialogs, to Logseq', () => {
    document.body.innerHTML = `<textarea id="block"></textarea>
      <div class="ui__modal" style="z-index: 999"><input id="cmdk"></div>
      <div class="latm-has-selection"></div>`
    for (const id of ['cmdk', 'block']) {
      expect(press({}, document.getElementById(id)!).defaultPrevented).toBe(false)
    }
    expect(logseqKeys).toHaveBeenCalledTimes(2)
    expect(openSearch).not.toHaveBeenCalled()
  })

  it('stops after its disposer ran', () => {
    addPluginField()
    uninstall()
    press()
    expect(openSearch).not.toHaveBeenCalled()
  })
})

describe('open plugin UI', () => {
  const ctx = (): UiContext => {
    const store = createMockStore({ tasks: [createTaskRecord()], version: 1 })
    return createMockUiContext({ store, todoSync: createMockTodoSync({}, store) })
  }
  const dialogs = () => document.querySelectorAll('.latm-modal-backdrop, .latm-drawer-backdrop, .latm-popover')

  it('closes a picker', () => {
    const anchor = document.body.appendChild(document.createElement('button'))
    openLabelsPicker(document, toAnchorRect(anchor), {
      selectedLabels: [],
      availableLabels: ['Bug'],
      labelColors: {},
      onChange: vi.fn(),
    })
    expectSearchOpens({}, document.querySelector('.latm-popover input')!)
    expect(dialogs()).toHaveLength(0)
  })

  it.each<[string, (c: UiContext) => void]>([
    ['Create Task', (c) => openCreateTaskModal(c)],
    ['delete confirmation', (c) => openConfirmDeleteModal(c, { title: 'Delete?', message: '', confirmLabel: 'Delete', onConfirm: async () => {} })],
    ['Remove sorting', (c) => openRemoveSortConfirmModal(c, { sortLabel: 'Name', onRemove: vi.fn() })],
    ['Settings', (c) => openSettingsDrawer(c)],
  ])('closes the %s dialog', (_name, open) => {
    open(ctx())
    expect(dialogs().length).toBeGreaterThan(0)
    expectSearchOpens({}, document.querySelector('.latm-modal button, .latm-drawer button')!)
    expect(dialogs()).toHaveLength(0)
  })

  it('opens the search even when something fails to close', () => {
    const backdrop = document.body.appendChild(document.createElement('div'))
    backdrop.className = 'latm-modal-backdrop'
    const failure = new Error('stuck')
    dismissBulkProgress.mockImplementation(() => {
      throw failure
    })
    registerActivePopover('test', vi.fn())
    expectSearchOpens({}, document.body)
    expect(hasAnyActivePopover()).toBe(false)
    expect(onError).toHaveBeenCalledWith(failure)
  })

  it('hides the bulk progress dialog for the rest of its batch', () => {
    vi.useFakeTimers()
    const dialog = new BulkProgressDialog(document, { showDelayMs: 10 })
    try {
      dismissBulkProgress.mockImplementation(() => dialog.dismiss())
      dialog.handle({ id: 1, total: 5, completed: 1, done: false })
      vi.advanceTimersByTime(10)
      expect(dialogs()).toHaveLength(1)
      expectSearchOpens()
      dialog.handle({ id: 1, total: 5, completed: 2, done: false })
      vi.advanceTimersByTime(10)
      expect(dialogs()).toHaveLength(0)
    } finally {
      dialog.destroy()
      vi.useRealTimers()
    }
  })

  it('keeps a bulk progress dialog that is not shown yet from opening over the search', () => {
    vi.useFakeTimers()
    const dialog = new BulkProgressDialog(document, { showDelayMs: 10 })
    try {
      dismissBulkProgress.mockImplementation(() => dialog.dismiss())
      addPluginField()
      // With no batch running, the press must not hide the next one.
      expectSearchOpens()
      dialog.handle({ id: 1, total: 5, completed: 1, done: false })
      expectSearchOpens({}, addPluginField())
      vi.advanceTimersByTime(10)
      expect(dialogs()).toHaveLength(0)

      dialog.handle({ id: 1, total: 5, completed: 5, done: true })
      expectSearchOpens({}, addPluginField())
      dialog.handle({ id: 2, total: 5, completed: 1, done: false })
      vi.advanceTimersByTime(10)
      expect(dialogs()).toHaveLength(1)
    } finally {
      dialog.destroy()
      vi.useRealTimers()
    }
  })

  it('drops a page search that is still running', async () => {
    const input = addPluginField()
    let finish!: () => void
    const searchPages = vi.fn(
      () => new Promise<never>((resolve) => (finish = () => resolve([{ name: 'Alpha', originalName: 'Alpha' }] as never)))
    )
    const autocomplete = new PageAutocompleteController({ doc: document, input, searchPages })
    input.value = '[[Al'
    input.setSelectionRange(4, 4)
    const search = autocomplete.refresh()
    expectSearchOpens()
    finish()
    await search
    expect(autocomplete.isOpen()).toBe(false)
    // Typing again brings the suggestions back.
    const next = autocomplete.refresh()
    finish()
    await next
    expect(autocomplete.isOpen()).toBe(true)
    autocomplete.destroy()
  })
})

describe('in the Tasks Hub', () => {
  let manager: PageViewsManager
  let ctx: UiContext

  beforeEach(async () => {
    const page = { originalName: 'Tasks Hub', name: 'tasks hub' }
    vi.stubGlobal('logseq', { Editor: { getCurrentPage: vi.fn(async () => page), exitEditingMode: vi.fn() } })
    const store = createMockStore({
      tasks: [createTaskRecord({ numericId: 1, title: 'Alpha', status: 'TODO' })],
      projects: [createProjectRecord({ numericId: 1, title: 'Beta', status: 'Active' })],
      version: 1,
    })
    ctx = createMockUiContext({ store, todoSync: createMockTodoSync({}, store) })
    manager = new PageViewsManager(ctx)
    document.body.innerHTML = `<div id="main-content-container"><div class="page relative"><div class="relative">
      <div class="ls-page-title"><span class="title">Tasks Hub</span></div>
      <div class="page-blocks-inner"></div></div></div></div>`
    await manager.sync()
  })
  afterEach(() => {
    manager.destroy()
    vi.unstubAllGlobals()
  })

  it('opens the search with rows selected and nothing focused', () => {
    document.querySelector<HTMLInputElement>('[data-latm-row-select]')!.click()
    expect(document.querySelector('.latm-has-selection')).not.toBeNull()
    expectSearchOpens({}, document.body)
  })

  it('drops an inline title edit without renaming', () => {
    const rename = vi.spyOn(ctx.mutations, 'renameEntity')
    document.querySelector<HTMLElement>('[data-latm-row-title-area]')!.click()
    const input = document.querySelector<HTMLInputElement>('[data-latm-row-title-input]')!
    input.value = 'Renamed'
    expectSearchOpens({}, input)
    expect(rename).not.toHaveBeenCalled()
    expect(input.isConnected).toBe(false)
    expect(document.querySelector('[data-latm-row-title-area]')?.textContent).toContain('Alpha')
  })

  it('empties the quick-add field without creating a task', () => {
    const create = vi.spyOn(ctx.mutations, 'createTask')
    const input = document.querySelector<HTMLInputElement>('.latm-quick-add-input')!
    input.focus()
    input.value = 'New one'
    expectSearchOpens({}, input)
    expect(input.value).toBe('')
    expect(create).not.toHaveBeenCalled()
  })
})

describe('fields that save on blur', () => {
  it.each(['Renamed', 'Unfinished [[link', ''])('drops the page title edit %j', (value) => {
    const store = createMockStore()
    const ctx = createMockUiContext({ store })
    const rename = vi.spyOn(ctx.mutations, 'renameEntity')
    const toast = vi.spyOn(ctx, 'showToast')
    const container = document.body.appendChild(document.createElement('div'))
    container.setAttribute('data-latm-mount', 'header')
    renderTaskHeader(container, ctx, createTaskRecord({ title: 'Original' }), { expandedSubtasks: new Set() })
    container.querySelector<HTMLElement>('.latm-entity-title')!.click()
    const input = container.querySelector('textarea')!
    input.value = value
    expectSearchOpens({}, input)
    expect(rename).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
    expect(container.querySelector('.latm-entity-title')?.textContent).toContain('Original')
    expect(document.activeElement).toBe(document.body)
  })

  it('drops a typed label color, also when closing the picker blurs the field', () => {
    const onLabelColorChange = vi.fn()
    openLabelsPicker(document, toAnchorRect(document.body.appendChild(document.createElement('button'))), {
      selectedLabels: [],
      availableLabels: ['Bug'],
      labelColors: {},
      onChange: vi.fn(),
      onLabelColorChange,
    })
    document.querySelector<HTMLElement>('[data-latm-option-edit]')!.click()
    const hex = document.querySelector<HTMLInputElement>('.latm-label-color-hex')!
    hex.focus()
    hex.value = '#81FDCE'
    expectSearchOpens({}, hex)
    // Browsers may blur a focused field when it is removed; jsdom doesn't.
    hex.dispatchEvent(new FocusEvent('blur'))
    expect(onLabelColorChange).not.toHaveBeenCalled()
  })
})

describe('comments', () => {
  const TASK = 'Tasks/(T-1) Alpha'
  const cleanups: Array<() => void> = []
  afterEach(() => {
    cleanups.splice(0).forEach((fn) => fn())
    cleanUpComments()
  })

  async function setup() {
    const { store, todoSync, mutations } = await createCommentsEnv(
      { pages: [{ name: TASK, uuid: 'page', blocks: ['status:: Todo', commentsBox('box', [comment('c1', 'Hi')])] }] },
      [TASK]
    )
    store.lastHydratedGraphUrl = 'graph'
    const ctx = createMockUiContext({ store, todoSync, mutations })
    const host = document.body.appendChild(document.createElement('div'))
    host.setAttribute('data-latm-mount', 'comments')
    const section = createCommentsSection(host, ctx, store.getTask(TASK)!)
    cleanups.push(() => section.destroy())
    section.update(store.getTask(TASK)!)
    await vi.waitFor(() => expect(host.querySelector('[role="listitem"]')).not.toBeNull())
    return { ctx, host, task: store.getTask(TASK)! }
  }
  const button = (root: Element, label: string) =>
    root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!

  it('drops a half-written comment and an open edit on the page', async () => {
    const { host } = await setup()
    const composer = host.querySelector<HTMLTextAreaElement>('.latm-comment-composer textarea')!
    composer.value = 'Draft'
    composer.focus()
    expectSearchOpens()
    expect(composer.value).toBe('')
    expect(document.activeElement).toBe(document.body)

    button(host, 'Edit comment').click()
    const edit = host.querySelector<HTMLTextAreaElement>('[role="listitem"] textarea')!
    edit.value = 'Changed'
    edit.focus()
    expectSearchOpens()
    expect(edit.isConnected).toBe(false)
    expect(host.querySelector('[role="listitem"]')!.textContent).toContain('Hi')
    expect(document.activeElement).toBe(document.body)
  })

  it('keeps the text of a comment that is being sent, in case that fails', async () => {
    const { ctx, host } = await setup()
    let fail!: (err: Error) => void
    vi.spyOn(ctx.mutations, 'addComment').mockReturnValue(new Promise((_resolve, reject) => (fail = reject)))
    const composer = host.querySelector<HTMLTextAreaElement>('.latm-comment-composer textarea')!
    composer.value = 'Sent'
    composer.focus()
    composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(composer.readOnly).toBe(true)
    expectSearchOpens()
    fail(new Error('offline'))
    await vi.waitFor(() => expect(composer.readOnly).toBe(false))
    expect(composer.value).toBe('Sent')
  })

  it('cancels a delete confirmation', async () => {
    const { host } = await setup()
    button(host, 'Delete comment').click()
    const confirm = document.activeElement!.closest<HTMLElement>('.latm-comment-confirm')!
    expectSearchOpens()
    expect(confirm.hidden).toBe(true)
    expect(host.querySelectorAll('[role="listitem"]')).toHaveLength(1)
  })

  it('closes the comments popover', async () => {
    const { ctx, task } = await setup()
    openCommentsPopover(ctx, task, document.body.appendChild(document.createElement('button')))
    const popover = document.querySelector('[data-latm-mount="comments-popover"]')!
    expectSearchOpens({}, popover.querySelector('textarea')!)
    expect(popover.isConnected).toBe(false)
  })
})
