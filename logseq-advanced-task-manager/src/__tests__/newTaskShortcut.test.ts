/** The New Task shortcut (T-21306): where it opens the dialog, what it pre-fills, and its setting. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskManagerStore } from '../data/store'
import { PageViewsManager } from '../host/pageViews'
import { TASKS_HUB_PAGE_NAME } from '../hubPage'
import type { UiContext } from '../ui/context'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { installLogseqSearchShortcut } from '../ui/logseqSearchShortcut'
import { closeActiveModal, openCreateProjectModal } from '../ui/modals'
import { installNewTaskShortcut, type NewTaskShortcut } from '../ui/newTaskShortcut'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import {
  cleanUpComments,
  comment,
  commentsBox,
  createCommentsEnv,
  findButton,
  type,
} from './helpers/commentHarness'
import { createMockUiContext } from './helpers/factories'
import type { FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Launch'
const NOTE = 'Notes'

let fake: FakeLogseq
let store: TaskManagerStore
let ctx: UiContext
let manager: PageViewsManager
let shortcut: NewTaskShortcut
/** Stands in for Logseq's own key handling. */
const logseqKeys = vi.fn()
/** What the shortcut opened the dialog with. */
const opened = vi.fn()

beforeEach(async () => {
  vi.spyOn(window.navigator, 'platform', 'get').mockReturnValue('MacIntel')
  logseqKeys.mockReset()
  opened.mockReset()
  const env = await createCommentsEnv(
    {
      pages: [
        { name: TASKS_HUB_PAGE_NAME, uuid: 'hub-page', blocks: [''] },
        { name: NOTE, uuid: 'note-page', blocks: ['Text'] },
        {
          name: TASK,
          uuid: 'alpha-page',
          blocks: [`status:: Todo\nproject:: [[${PROJECT}]]`, commentsBox('box', [comment('c1', 'First')])],
        },
        { name: PROJECT, uuid: 'project-page', blocks: ['status:: Active', ''] },
      ],
    },
    [TASK, PROJECT]
  )
  ;({ fake, store } = env)
  store.lastHydratedGraphUrl = 'graph-a'
  ctx = createMockUiContext({ store, todoSync: env.todoSync, mutations: env.mutations })
  manager = new PageViewsManager(ctx)
  shortcut = installNewTaskShortcut(document, {
    getShortcut: () => store.settings.newTaskShortcut,
    open: (sidebarItem) => {
      const defaults = manager.getNewTaskDefaults(sidebarItem)
      opened(defaults)
      openCreateTaskModal(ctx, defaults, { stack: true })
    },
  })
  window.addEventListener('keydown', logseqKeys)
})

afterEach(() => {
  shortcut.destroy()
  window.removeEventListener('keydown', logseqKeys)
  closeActiveModal()
  closeActiveSettingsDrawer()
  manager.destroy()
  cleanUpComments()
})

const pageHtml = (name: string) =>
  `<div class="page"><div class="relative"><div class="ls-page-title"><span class="title">${name}</span></div>
     <div class="page-blocks-inner"></div></div></div>`

async function openPages(name: string, sidebar?: string): Promise<void> {
  fake.state.currentPage = name
  document.body.innerHTML = `
    <div id="main-content-container">${pageHtml(name)}<textarea id="block">Draft block</textarea></div>
    <div id="right-sidebar">${
      sidebar
        ? `<div class="sidebar-item item-type-page">
             <div class="sidebar-item-header"><a class="page-ref" data-ref="${sidebar}">${sidebar}</a></div>
             <div class="sidebar-item-content">${pageHtml(sidebar)}</div>
           </div>`
        : ''
    }</div>`
  await manager.sync()
}

const D: KeyboardEventInit = { key: 'D', code: 'KeyD', metaKey: true, shiftKey: true }
function press(init: KeyboardEventInit = D, target: Element = document.activeElement ?? document.body) {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(e)
  return e
}
const pointAt = (selector: string) =>
  document.querySelector(selector)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
const dialogs = () => document.querySelectorAll('.latm-modal-create-task')
const title = () => document.querySelector<HTMLInputElement>('[data-latm-create-task-title]')!
const main = () => document.querySelector<HTMLElement>('#main-content-container')!

/** The defaults of the shortcut and of the view's own button, which must be the same. */
function expectSameAsButton(button: HTMLElement, expected: unknown): void {
  vi.mocked(ctx.openCreateTaskModal).mockClear()
  button.click()
  expect(ctx.openCreateTaskModal).toHaveBeenCalledExactlyOnceWith(expected)
  press()
  expect(opened).toHaveBeenCalledExactlyOnceWith(expected)
}

describe('pre-filled values', () => {
  it('are the active filters and tab on the Hub Tasks pane', async () => {
    store.updateGraphState({
      hubViewState: {
        ...store.getGraphState().hubViewState,
        activePane: 'tasks',
        tasks: {
          preset: 'closed',
          filter: { projects: ['P-1'], priorities: ['High'], labels: ['backend'] },
        },
      } as never,
    })
    await openPages(TASKS_HUB_PAGE_NAME)
    const newTask = findButton('New Task', main())!
    vi.mocked(ctx.openCreateTaskModal).mockClear()
    newTask.click()
    const defaults = vi.mocked(ctx.openCreateTaskModal).mock.calls[0][0]
    expect(defaults).toMatchObject({ project: PROJECT, priority: 'High', labels: ['backend'] })
    expect(defaults?.status).toBeTruthy()
    press()
    expect(opened).toHaveBeenCalledExactlyOnceWith(defaults)
  })

  it('are none on the other Hub panes', async () => {
    await openPages(TASKS_HUB_PAGE_NAME)
    manager.setHubPane('projects')
    press()
    expect(opened).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it('are the project on a Project page', async () => {
    await openPages(PROJECT)
    expectSameAsButton(findButton('Add Task', main())!, { project: PROJECT })
  })

  it('are the parent task and its project on a Task page', async () => {
    await openPages(TASK)
    expectSameAsButton(main().querySelector<HTMLElement>('[data-latm-add-subtask-btn]')!, {
      parentTask: TASK,
      project: PROJECT,
    })
  })

  it('are none anywhere else, also after leaving a Task page', async () => {
    await openPages(TASK)
    await openPages(NOTE)
    press()
    expect(opened).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(dialogs()).toHaveLength(1)
  })

  it('follow the Right Sidebar page the user last clicked, until they navigate', async () => {
    await openPages(TASK, PROJECT)
    const next = () => {
      press()
      closeActiveModal()
      return opened.mock.lastCall![0]
    }
    expect(next()).toMatchObject({ parentTask: TASK })
    pointAt('#right-sidebar .page')
    expect(next()).toEqual({ project: PROJECT })
    pointAt('#main-content-container .page')
    expect(next()).toMatchObject({ parentTask: TASK })
    pointAt('#right-sidebar .page')
    shortcut.routeChanged()
    expect(next()).toMatchObject({ parentTask: TASK })
  })
})

describe('where it works', () => {
  it('opens while a block is edited, leaving its text and the press to nobody else', async () => {
    await openPages(NOTE)
    const block = document.querySelector<HTMLTextAreaElement>('#block')!
    block.focus()
    expect(press().defaultPrevented).toBe(true)
    expect(logseqKeys).not.toHaveBeenCalled()
    expect(dialogs()).toHaveLength(1)
    expect(block.value).toBe('Draft block')
  })

  it('opens over another dialog, which keeps its input', () => {
    openCreateProjectModal(ctx)
    const projectTitle = document.querySelector<HTMLInputElement>('.latm-modal input')!
    projectTitle.focus()
    projectTitle.value = 'Half a name'
    press()
    expect(dialogs()).toHaveLength(1)
    title().focus()
    press({ key: 'Escape' })
    expect(dialogs()).toHaveLength(0)
    expect(projectTitle.isConnected).toBe(true)
    expect(projectTitle.value).toBe('Half a name')
    expect(document.activeElement).toBe(projectTitle)
  })

  it('keeps a comment draft and a comment edit whose popover it closes', async () => {
    await openPages(TASKS_HUB_PAGE_NAME)
    const open = async () => {
      main().querySelector<HTMLElement>('button[aria-haspopup="dialog"][aria-label*="comment"]')!.click()
      const pop = document.querySelector<HTMLElement>('[data-latm-mount="comments-popover"]')!
      await vi.waitFor(() => expect(pop.querySelector('[role="listitem"]')).not.toBeNull())
      return pop
    }
    const composer = (pop: HTMLElement) =>
      pop.querySelector<HTMLTextAreaElement>('[aria-label="Add a comment"]')!
    type(composer(await open()), 'Half a comment')
    press()
    expect(dialogs()).toHaveLength(1)
    closeActiveModal()

    let pop = await open()
    expect(composer(pop).value).toBe('Half a comment')
    findButton('Edit comment', pop)!.click()
    type(pop.querySelector<HTMLTextAreaElement>('[role="listitem"] textarea')!, 'First, edited')
    press()
    closeActiveModal()
    pop = await open()
    expect(pop.querySelector<HTMLTextAreaElement>('[role="listitem"] textarea')!.value).toBe('First, edited')
  })

  it('keeps every unsaved comment field, focused or not, but not an unchanged edit', async () => {
    await openPages(TASKS_HUB_PAGE_NAME)
    const open = async () => {
      main().querySelector<HTMLElement>('button[aria-haspopup="dialog"][aria-label*="comment"]')!.click()
      const pop = document.querySelector<HTMLElement>('[data-latm-mount="comments-popover"]')!
      await vi.waitFor(() => expect(pop.querySelector('[role="listitem"]')).not.toBeNull())
      return {
        pop,
        composer: pop.querySelector<HTMLTextAreaElement>('[aria-label="Add a comment"]')!,
        editor: () => pop.querySelector<HTMLTextAreaElement>('[role="listitem"] textarea'),
      }
    }
    let view = await open()
    type(view.composer, 'Half a comment')
    findButton('Edit comment', view.pop)!.click()
    press()
    closeActiveModal()
    view = await open()
    expect(view.composer.value).toBe('Half a comment')
    expect(view.editor()).toBeNull()

    findButton('Edit comment', view.pop)!.click()
    type(view.editor()!, 'First, edited')
    view.editor()!.blur()
    press()
    closeActiveModal()
    view = await open()
    expect(view.composer.value).toBe('Half a comment')
    expect(view.editor()!.value).toBe('First, edited')
  })

  it('does nothing while the bulk progress warning is shown', () => {
    document.body.innerHTML = '<div data-latm-mount="bulk-progress"></div>'
    press()
    expect(opened).not.toHaveBeenCalled()
  })

  it('neither reopens nor resets a New Task dialog that is open', () => {
    press()
    title().value = 'My draft'
    expect(press().defaultPrevented).toBe(true)
    press({ ...D, repeat: true })
    expect(dialogs()).toHaveLength(1)
    expect(title().value).toBe('My draft')
    expect(opened).toHaveBeenCalledOnce()
  })

  it('leaves Logseq dialogs, IME composition and other keys alone', () => {
    expect(press({ ...D, isComposing: true }).defaultPrevented).toBe(false)
    expect(press({ ...D, shiftKey: false }).defaultPrevented).toBe(false)
    document.body.innerHTML = '<div class="ui__modal" style="z-index: 999"></div>'
    expect(press().defaultPrevented).toBe(false)
    expect(opened).not.toHaveBeenCalled()
  })

  it('stops once destroyed', () => {
    shortcut.destroy()
    expect(press().defaultPrevented).toBe(false)
    expect(opened).not.toHaveBeenCalled()
  })
})

describe('the setting', () => {
  const N: KeyboardEventInit = { key: 'n', code: 'KeyN', metaKey: true, altKey: true }
  const field = () => document.querySelector<HTMLInputElement>('[data-latm-setting="newTaskShortcut"]')!
  const save = () => document.querySelector<HTMLElement>('[data-latm-save-settings]')!.click()

  it('is recorded in the Settings drawer and replaces the old shortcut at once', () => {
    openSettingsDrawer(ctx)
    expect(field().value).toBe('Cmd+Shift+D')
    press(N, field())
    expect(field().value).toBe('Cmd+Option+N')
    save()
    expect(fake.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ newTaskShortcut: 'mod+alt+n' }))

    expect(press().defaultPrevented).toBe(false)
    expect(dialogs()).toHaveLength(0)
    press(N)
    expect(dialogs()).toHaveLength(1)
  })

  it('records the current shortcut instead of opening the dialog, and refuses reserved ones', () => {
    openSettingsDrawer(ctx)
    press(D, field())
    expect(dialogs()).toHaveLength(0)
    press({ key: 'c', code: 'KeyC', metaKey: true }, field())
    expect(field().value).toBe('Cmd+Shift+D')
    expect(field().parentElement!.querySelector('[role="alert"]')!.textContent).toContain('Cmd+C')
  })

  it('refuses Cmd+K itself, keeping the drawer and its unsaved settings', () => {
    const openSearch = vi.fn(async () => {})
    const uninstall = installLogseqSearchShortcut(document, {
      openSearch,
      dismissBulkProgress: vi.fn(),
      onError: vi.fn(),
    })
    try {
      openSettingsDrawer(ctx)
      press(N, field())
      press({ key: 'k', code: 'KeyK', metaKey: true }, field())
      expect(openSearch).not.toHaveBeenCalled()
      expect(field().value).toBe('Cmd+Option+N')
      expect(field().parentElement!.querySelector('[role="alert"]')!.textContent).toContain('Cmd+K')
    } finally {
      uninstall()
    }
  })

  it('leaves a New Task dialog open when the drawer below it closes', () => {
    openSettingsDrawer(ctx)
    press()
    title().value = 'My draft'
    closeActiveSettingsDrawer()
    expect(field()).toBeNull()
    expect(title().value).toBe('My draft')
  })

  it('goes back to the default with Reset Defaults', () => {
    store.updateSettings({ newTaskShortcut: 'mod+alt+n' })
    openSettingsDrawer(ctx)
    expect(field().value).toBe('Cmd+Option+N')
    findButton('Reset Defaults', document)!.click()
    expect(field().value).toBe('Cmd+Shift+D')
    save()
    expect(store.settings.newTaskShortcut).toBe('mod+shift+d')
  })
})
