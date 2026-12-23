/**
 * The Comments section of Task/Project pages (T-21183.4): where it mounts, its saved collapsed
 * state, the hidden native `## Comments` block and the caret guard around it, on the real store
 * and mutations against the in-memory Logseq.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_COLLAPSED, readCommentsCollapsed, saveCommentsCollapsed } from '../data/commentsCollapse'
import type { EntityMutations } from '../data/mutations'
import type { TaskManagerStore } from '../data/store'
import { HIDDEN_COMMENTS_BLOCK_CLASS } from '../host/commentsBlock'
import { PageViewsManager } from '../host/pageViews'
import { COMMENTS_CONTAINER_CONTENT } from '../model/comments'
import type { UiContext } from '../ui/context'
import { isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import { cleanUpComments, comment, commentsBox, createCommentsEnv, press } from './helpers/commentHarness'
import { createMockUiContext } from './helpers/factories'
import type { FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const OTHER = 'Tasks/(T-2) Beta'
const PROJECT = 'Projects/(P-1) Launch'

let fake: FakeLogseq
let store: TaskManagerStore
let mutations: EntityMutations
let ctx: UiContext
let manager: PageViewsManager
let rawShown: boolean

// ---------- Logseq's DOM ----------

const block = (id: string, body = 'Note', inner = '') =>
  `<div class="ls-block" blockid="${id}"><div class="block-content">${body}</div>${inner}</div>`
const children = (inner: string) => `<div class="block-children-container">${inner}</div>`
const editing = (id: string, value = '') =>
  `<div class="ls-block" blockid="${id}"><div class="editor-wrapper"><textarea>${value}</textarea></div></div>`
const PROPS = '<div class="ls-block pre-block" blockid="props"><div class="block-content">status:: Todo</div></div>'
/** The container as Logseq OG renders it: heading, properties, its comments below. */
const container = (id = 'box') =>
  block(
    id,
    '<h2>Comments</h2><div class="block-properties"><div><a class="page-ref page-property-key" data-ref="latm-comments">latm-comments</a><span>:</span><div class="page-property-value">true</div></div></div>',
    children(block(`${id}-comment`, 'A comment'))
  )
const REFS = `<div class="references page-linked">${container('ref-box')}</div>`

const page = (blocks: string, refs = REFS) => `
  <div class="page">
    <div class="relative"><div><div class="page-blocks-inner">${blocks}</div></div></div>
    <div class="refs-slot">${refs}</div>
  </div>`

function render(blocks: string, opts: { refs?: string; sidebar?: string } = {}) {
  document.body.innerHTML = `
    <div id="main-content-container">${page(blocks, opts.refs)}</div>
    <div id="right-sidebar">${
      opts.sidebar === undefined
        ? ''
        : `<div class="sidebar-item item-type-page">
             <div class="sidebar-item-header"><a class="page-ref" data-ref="${TASK}">${TASK}</a></div>
             <div class="sidebar-item-content">${page(opts.sidebar)}</div>
           </div>`
    }</div>`
}

const main = () => document.querySelector<HTMLElement>('#main-content-container')!
const sidebar = () => document.querySelector<HTMLElement>('#right-sidebar')!
const section = (root: ParentNode = main()) =>
  root.querySelector<HTMLElement>('[data-latm-mount="comments"]')
const header = (root?: ParentNode) => section(root)!.querySelector<HTMLElement>('[role="button"]')!
const isExpanded = (root?: ParentNode) => header(root).getAttribute('aria-expanded') === 'true'
const composer = (root?: ParentNode) =>
  section(root)!.querySelector<HTMLTextAreaElement>('[aria-label="Add a comment"]')
const native = (id: string, root: ParentNode = main()) =>
  root.querySelector<HTMLElement>(`.ls-block[blockid="${id}"]`)!
const isHidden = (el: Element) => el.classList.contains(HIDDEN_COMMENTS_BLOCK_CLASS)
const placeholderRow = () =>
  main().querySelector<HTMLElement>('[data-latm-mount="description-placeholder"]')

async function open(name: string) {
  fake.state.currentPage = name
  await manager.sync()
}

const createManager = () => new PageViewsManager(ctx)

beforeEach(async () => {
  rawShown = false
  const env = await createCommentsEnv({
    currentPage: TASK,
    pages: [
      {
        name: TASK,
        uuid: 'task-page',
        blocks: [
          { uuid: 'props', content: 'status:: Todo' },
          { uuid: 'note', content: 'Note' },
          commentsBox('box', [comment('c1', 'See [[Jane]]'), comment('c2', 'Second')]),
        ],
      },
      { name: OTHER, uuid: 'other-page', blocks: ['status:: Todo', ''] },
      { name: PROJECT, uuid: 'project-page', blocks: ['status:: Active', ''] },
      { name: 'Some page', blocks: ['Note'] },
    ],
  })
  ;({ fake, store, mutations } = env)
  store.lastHydratedGraphUrl = 'graph-a'
  ctx = createMockUiContext({ store, todoSync: env.todoSync, mutations, isRawPropsShownForPage: () => rawShown })
  manager = createManager()
  store.subscribe(() => manager.refreshMounted())
})

afterEach(() => {
  manager.destroy()
  cleanUpComments()
})

describe('placement', () => {
  it('sits between the notes and Status Change History, in the main view and the Right Sidebar', async () => {
    render(PROPS + block('note') + container(), { sidebar: PROPS + block('note') + container() })
    await manager.sync()
    for (const root of [main(), sidebar()]) {
      const history = root.querySelector('[data-latm-mount="status-history"]')!
      expect(section(root)!.nextElementSibling).toBe(history)
      expect(history.nextElementSibling).toBe(root.querySelector('.references'))
      const notes = root.querySelector('.page-blocks-inner')!
      expect(notes.compareDocumentPosition(section(root)!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(header(root).textContent).toBe('Comments2')
      await vi.waitFor(() => expect(section(root)!.textContent).toContain('See Jane'))
    }
  })

  it('mounts on Project pages, and nowhere else', async () => {
    render(PROPS + block('note', ''))
    await open(PROJECT)
    expect(header().textContent).toBe('Comments0')
    await open('Some page')
    expect(section()).toBeNull()
  })

  it('counts a comment as it is added', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    await mutations.addComment(TASK, 'Third')
    expect(header().textContent).toBe('Comments3')
    await vi.waitFor(() => expect(section()!.textContent).toContain('Third'))
  })

  it('keeps the draft and focus when Logseq renders Linked References late', async () => {
    render(PROPS + block('note') + container(), { refs: '' })
    await manager.sync()
    const input = composer()!
    input.value = 'Half a thought'
    input.focus()

    main().querySelector('.refs-slot')!.innerHTML = REFS
    await manager.sync()
    expect(section()!.parentElement).toBe(main().querySelector('.refs-slot'))
    expect(composer()).toBe(input)
    expect(input.value).toBe('Half a thought')
    expect(document.activeElement).toBe(input)
  })

  it('takes focus off the comment box on Esc, in the main view and the Right Sidebar', async () => {
    const blocks = PROPS + block('note') + container()
    render(blocks, { sidebar: blocks })
    await manager.sync()
    for (const root of [main(), sidebar()]) {
      const input = composer(root)!
      input.value = 'Half a thought'
      input.focus()
      press(input, 'Escape')
      expect(document.activeElement).not.toBe(input)
      expect(composer(root)).toBe(input)
      expect(input.value).toBe('Half a thought')
    }
  })
})

describe('collapsed state', () => {
  const writes = () =>
    [fake.Editor.updateBlock, fake.Editor.insertBlock, fake.Editor.appendBlockInPage, fake.Editor.removeBlock]
      .map((fn) => fn.mock.calls.length)
      .reduce((a, b) => a + b, 0)

  it('is saved per page across navigation and reloads, without writing to the graph', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    expect(isExpanded()).toBe(true)
    const before = writes()
    header().click()
    expect(isExpanded()).toBe(false)
    expect(composer()!.closest('[hidden]')).not.toBeNull()

    await open(OTHER)
    expect(isExpanded()).toBe(true)
    await open(TASK)
    expect(isExpanded()).toBe(false)

    // A reload.
    manager.destroy()
    manager = createManager()
    await manager.sync()
    expect(isExpanded()).toBe(false)
    expect(composer()).toBeNull()
    header().click()
    await open(OTHER)
    await open(TASK)
    expect(isExpanded()).toBe(true)
    expect(writes()).toBe(before)
  })

  it('is per view while the same page is open twice, and both start as last saved', async () => {
    const blocks = PROPS + block('note') + container()
    render(blocks, { sidebar: blocks })
    await manager.sync()
    header(sidebar()).click()
    expect([isExpanded(), isExpanded(sidebar())]).toEqual([true, false])
    store.notify()
    expect([isExpanded(), isExpanded(sidebar())]).toEqual([true, false])

    await open(OTHER)
    await open(TASK)
    expect([isExpanded(), isExpanded(sidebar())]).toEqual([false, false])
  })

  it('does not load the comments of a collapsed section until it is expanded', async () => {
    saveCommentsCollapsed(document, 'graph-a', 'T-1', true)
    const load = vi.spyOn(store, 'loadComments')
    render(PROPS + block('note') + container())
    await manager.sync()
    expect(header().textContent).toBe('Comments2')
    expect(load).not.toHaveBeenCalled()
    header().click()
    await vi.waitFor(() => expect(section()!.textContent).toContain('Second'))
  })

  it('keeps an unsent comment while collapsed', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    composer()!.value = 'Draft'
    header().click()
    header().click()
    expect(composer()!.value).toBe('Draft')
  })

  it('toggles from the keyboard', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    header().focus()
    expect(document.activeElement).toBe(header())
    for (const [key, expanded] of [['Enter', false], [' ', true]] as const) {
      header().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      expect(isExpanded()).toBe(expanded)
    }
  })

  it('applies once the graph is known, unless the user toggled before that', async () => {
    saveCommentsCollapsed(document, 'graph-a', 'T-1', true)
    saveCommentsCollapsed(document, 'graph-a', 'T-2', true)
    render(PROPS + block('note') + container())
    store.lastHydratedGraphUrl = null
    await manager.sync()
    expect(isExpanded()).toBe(true)
    store.lastHydratedGraphUrl = 'graph-a'
    await manager.sync()
    expect(isExpanded()).toBe(false)

    store.lastHydratedGraphUrl = null
    await open(OTHER)
    header().click()
    header().click()
    store.lastHydratedGraphUrl = 'graph-a'
    await manager.sync()
    expect(isExpanded()).toBe(true)
    expect(readCommentsCollapsed(document, 'graph-a', 'T-2')).toBe(false)
  })

  it('loads nothing before it is known whether the section is collapsed', async () => {
    saveCommentsCollapsed(document, 'graph-a', 'T-1', true)
    const load = vi.spyOn(store, 'loadComments')
    render(PROPS + block('note') + container())
    store.lastHydratedGraphUrl = null
    store.hasHydratedGraph = false
    await manager.sync()
    expect(section()).not.toBeNull()
    store.hasHydratedGraph = true
    store.lastHydratedGraphUrl = 'graph-a'
    await manager.sync()
    expect(isExpanded()).toBe(false)
    expect(load).not.toHaveBeenCalled()
  })

  it('shows the comments of a graph that has no URL once it is loaded', async () => {
    render(PROPS + block('note') + container())
    store.lastHydratedGraphUrl = null
    store.hasHydratedGraph = false
    await manager.sync()
    expect(composer()).toBeNull()
    expect(section()!.textContent).toContain('Loading comments…')
    store.hasHydratedGraph = true
    await manager.sync()
    await vi.waitFor(() => expect(section()!.textContent).toContain('Second'))
    expect(section()!.querySelectorAll('[role="status"]:not([hidden])')).toHaveLength(0)
  })

  it('closes a picker opened from a Task pill in a comment, also once the pill was redrawn', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    await mutations.addComment(TASK, `See [[${OTHER}]]`)
    const pill = () => section()!.querySelector<HTMLElement>('.latm-comment-body [data-latm-picker="status"]')
    await vi.waitFor(() => expect(pill()).not.toBeNull())
    pill()!.click()
    await mutations.updateTaskFields(OTHER, { status: 'In Progress' })
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)
    header().click()
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(false)
  })

  it('is separate per graph', () => {
    saveCommentsCollapsed(document, 'graph-a', 'T-1', true)
    expect(readCommentsCollapsed(document, 'graph-a', 'T-1')).toBe(true)
    expect(readCommentsCollapsed(document, 'graph-b', 'T-1')).toBe(false)
  })

  it('forgets the least recently used pages beyond the limit', () => {
    for (let i = 0; i < MAX_COLLAPSED; i++) saveCommentsCollapsed(document, 'g', `T-${i}`, true)
    readCommentsCollapsed(document, 'g', 'T-0')
    saveCommentsCollapsed(document, 'g', 'T-new', true)
    expect(readCommentsCollapsed(document, 'g', 'T-1')).toBe(false)
    expect(readCommentsCollapsed(document, 'g', 'T-0')).toBe(true)
    expect(readCommentsCollapsed(document, 'g', 'T-new')).toBe(true)
  })

  it('works with unreadable or blocked storage', () => {
    for (const saved of ['{oops', '{"a":1}', '[1,null]']) {
      window.localStorage.setItem('latm-comments-collapsed', saved)
      expect(readCommentsCollapsed(document, 'g', 'T-1')).toBe(false)
    }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(() => saveCommentsCollapsed(document, 'g', 'T-1', true)).not.toThrow()
  })
})

describe('Status Change History', () => {
  it('toggles from the keyboard and keeps focus, also across store updates', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    const history = () =>
      main().querySelector<HTMLElement>('[data-latm-mount="status-history"] [role="button"]')!
    history().focus()
    for (const [key, expanded] of [['Enter', 'true'], [' ', 'false']] as const) {
      expect(document.activeElement).toBe(history())
      history().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      expect(history().getAttribute('aria-expanded')).toBe(expanded)
    }
    store.notify()
    expect(document.activeElement).toBe(history())
  })
})

describe('the native block', () => {
  it('is hidden in the outliner only, and never removed', async () => {
    const embed = block('embed', `<div class="embed-page">${container('embed-box')}</div>`)
    render(PROPS + block('note') + embed + container(), { sidebar: PROPS + container() })
    await manager.sync()
    expect(isHidden(native('box'))).toBe(true)
    expect(isHidden(native('box', sidebar()))).toBe(true)
    expect(isHidden(native('ref-box'))).toBe(false)
    expect(isHidden(native('embed-box'))).toBe(false)
    expect(isHidden(native('note'))).toBe(false)
  })

  it('is hidden without its properties shown, and before the store knows it', async () => {
    // By the record's uuid (`:block-hidden-properties` can hide the marker) ...
    render(PROPS + block('box', '<h2>Comments</h2>'))
    await manager.sync()
    expect(isHidden(native('box'))).toBe(true)
    // ... and by the marker: a new container, or a second one after a sync conflict.
    main().querySelector('.page-blocks-inner')!.insertAdjacentHTML('beforeend', container('box-2'))
    manager.syncPageBlocks()
    expect(isHidden(native('box-2'))).toBe(true)
  })

  it("leaves the user's own Comments heading alone", async () => {
    render(PROPS + block('own', '<h2>Comments</h2>'))
    await open(OTHER)
    expect(isHidden(native('own'))).toBe(false)
  })

  it('shows while raw properties are shown', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    rawShown = true
    manager.refreshMounted()
    expect(isHidden(native('box'))).toBe(false)
    rawShown = false
    manager.refreshMounted()
    expect(isHidden(native('box'))).toBe(true)
  })
})

describe('a view that goes away while its page stays', () => {
  it('lets go of a folded Right Sidebar item, and shows it again when unfolded', async () => {
    render(PROPS + block('note'), { sidebar: PROPS + editing('note', 'Note') + container() })
    await open('Some page')
    expect(section(sidebar())).not.toBeNull()
    const content = sidebar().querySelector('.sidebar-item-content')!
    const thread = section(sidebar())!
    await vi.waitFor(() => expect(thread.textContent).toContain('Second'))

    // Logseq removes the content and keeps the item.
    content.remove()
    manager.syncRightSidebarPages()
    await mutations.addComment(TASK, 'Third')
    expect(thread.textContent).not.toContain('Third')

    sidebar().querySelector('.sidebar-item')!.append(content)
    manager.syncRightSidebarPages()
    await vi.waitFor(() => expect(section(sidebar())!.textContent).toContain('Third'))
    expect(sidebar().querySelectorAll('[data-latm-mount="comments"]')).toHaveLength(1)
  })

  it('is replaced by one of the other type when the page is converted', async () => {
    saveCommentsCollapsed(document, 'graph-a', 'P-2', true)
    render(PROPS + block('note') + container())
    await manager.sync()
    expect(isExpanded()).toBe(true)
    // The route can show the new page before the view hears of the conversion.
    const name = 'Projects/(P-2) Alpha'
    await fake.Editor.renamePage(TASK, name)
    store.upsertLocalEntity(
      { ...store.getProject(PROJECT)!, uuid: 'task-page', ticketId: 'P-2', numericId: 2, title: 'Alpha', originalName: name, lowerName: name.toLowerCase() },
      false
    )
    await open(name)
    expect(main().querySelector('[data-latm-mount="task-header"]')).toBeNull()
    expect(main().querySelector('[data-latm-mount="project-header"]')).not.toBeNull()
    expect(isExpanded()).toBe(false)
  })
})

describe('editing around the hidden block', () => {
  const nested = block('parent', 'Parent', children(editing('child', 'Child')))
  /** Logseq closes the editor of `from` and opens one in the hidden block. */
  const enterHiddenBlock = (from: string) => {
    native(from).querySelector('textarea')!.focus()
    native('box').innerHTML = '<div class="editor-wrapper"><textarea></textarea></div>'
    manager.syncPageBlocks()
    // Logseq needs a moment to move the editor: later scans must not repeat the request.
    manager.syncPageBlocks()
  }
  const press = (id: string, key: string, init: KeyboardEventInit = {}, root?: ParentNode) =>
    pressOn(native(id, root).querySelector('textarea')!, key, init)
  const pressOn = (target: Element, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    const reachedLogseq = vi.fn()
    window.addEventListener('keydown', reachedLogseq)
    target.dispatchEvent(event)
    window.removeEventListener('keydown', reachedLogseq)
    return reachedLogseq.mock.calls.length > 0 ? 'handled by Logseq' : 'stopped'
  }

  it.each([
    ['down to the note below', nested + container() + block('below'), 'child', ['below', { pos: 0 }]],
    ['back to the last note, when none is below', nested + container(), 'child', ['child', undefined]],
    ['up to the note above', nested + container() + editing('below'), 'below', ['child', undefined]],
    ['back to the note below, when none is above', container() + editing('below'), 'below', ['below', { pos: 0 }]],
  ])('moves the caret %s', async (_name, blocks, from, target) => {
    const editBlock = vi.spyOn(fake.Editor, 'editBlock').mockResolvedValue(undefined)
    render(PROPS + blocks)
    await manager.sync()
    enterHiddenBlock(from)
    expect(editBlock.mock.calls).toEqual([target])
  })

  it('stops editing when there is no note to move to', async () => {
    const editBlock = vi.spyOn(fake.Editor, 'editBlock').mockResolvedValue(undefined)
    render(PROPS + container())
    await manager.sync()
    native('box').innerHTML = '<div class="editor-wrapper"><textarea></textarea></div>'
    manager.syncPageBlocks()
    expect(fake.Editor.exitEditingMode).toHaveBeenCalledTimes(1)
    expect(editBlock).not.toHaveBeenCalled()
  })

  it('never moves the caret into Block 1, also when Logseq just rendered it anew', async () => {
    const editBlock = vi.spyOn(fake.Editor, 'editBlock').mockResolvedValue(undefined)
    render(PROPS + container())
    await manager.sync()
    native('props').outerHTML = PROPS
    native('box').innerHTML = '<div class="editor-wrapper"><textarea></textarea></div>'
    manager.syncPageBlocks()
    expect(editBlock).not.toHaveBeenCalled()
    expect(fake.Editor.exitEditingMode).toHaveBeenCalledTimes(1)
  })

  it('leaves keys in an embedded page to Logseq', async () => {
    const embed = block('embed', `<div class="embed-page"><div class="page-blocks-inner">${editing('inner', 'A')}</div></div>`)
    render(container() + embed)
    await manager.sync()
    native('inner').querySelector('textarea')!.setSelectionRange(1, 1)
    expect(press('inner', 'Delete')).toBe('handled by Logseq')
  })

  it('lets the block be edited while raw properties are shown', async () => {
    rawShown = true
    const editBlock = vi.spyOn(fake.Editor, 'editBlock').mockResolvedValue(undefined)
    render(PROPS + editing('note') + container())
    await manager.sync()
    enterHiddenBlock('note')
    expect(editBlock).not.toHaveBeenCalled()
    expect(press('note', 'Delete')).toBe('handled by Logseq')
  })

  it('stops Delete at the end of the note above, which would swallow the block', async () => {
    render(PROPS + editing('first', 'A') + editing('note', 'Note') + container())
    await manager.sync()
    const input = native('note').querySelector('textarea')!
    input.setSelectionRange(4, 4)
    expect(press('note', 'Delete')).toBe('stopped')
    input.setSelectionRange(2, 2)
    expect(press('note', 'Delete')).toBe('handled by Logseq')
    input.setSelectionRange(0, 4)
    expect(press('note', 'Delete')).toBe('handled by Logseq')
    native('first').querySelector('textarea')!.setSelectionRange(1, 1)
    expect(press('first', 'Delete')).toBe('handled by Logseq')
  })

  it('guards the block in the Right Sidebar too', async () => {
    const editBlock = vi.spyOn(fake.Editor, 'editBlock').mockResolvedValue(undefined)
    render(PROPS, { sidebar: PROPS + editing('note', 'Note') + container() + editing('below') })
    await open('Some page')
    native('note', sidebar()).querySelector('textarea')!.setSelectionRange(4, 4)
    expect(press('note', 'Delete', {}, sidebar())).toBe('stopped')
    expect(press('below', 'Tab', {}, sidebar())).toBe('stopped')

    native('note', sidebar()).querySelector('textarea')!.focus()
    native('box', sidebar()).innerHTML = '<div class="editor-wrapper"><textarea></textarea></div>'
    manager.syncPageBlocks()
    expect(editBlock.mock.calls).toEqual([['below', { pos: 0 }]])
  })

  it('stops Tab in the note below, which would make it a comment', async () => {
    render(PROPS + editing('note') + container() + editing('below') + editing('last'))
    await manager.sync()
    expect(press('below', 'Tab')).toBe('stopped')
    expect(press('below', 'Tab', { shiftKey: true })).toBe('handled by Logseq')
    expect(press('last', 'Tab')).toBe('handled by Logseq')
    expect(press('note', 'Tab')).toBe('handled by Logseq')
  })

  it('stops Tab for selected notes that would become comments', async () => {
    render(PROPS + block('note') + container() + block('below', 'Below', children(block('child'))) + block('last'))
    await manager.sync()
    const pressSelected = (ids: string[], init: KeyboardEventInit = {}, target: Element = document.body) => {
      main().querySelectorAll('.selected').forEach((el) => el.classList.remove('selected'))
      ids.forEach((id) => native(id).classList.add('selected'))
      return pressOn(target, 'Tab', init)
    }
    expect(pressSelected(['below', 'child'])).toBe('stopped')
    expect(pressSelected(['below', 'child', 'last'])).toBe('stopped')
    expect(pressSelected(['below'], { shiftKey: true })).toBe('handled by Logseq')
    expect(pressSelected(['child'])).toBe('handled by Logseq')
    expect(pressSelected(['last'])).toBe('handled by Logseq')
    expect(pressSelected(['note'])).toBe('handled by Logseq')
    expect(pressSelected([])).toBe('handled by Logseq')
    // Typing elsewhere is not the outliner's business.
    const search = document.body.appendChild(document.createElement('input'))
    expect(pressSelected(['below'], {}, search)).toBe('handled by Logseq')

    manager.destroy()
    native('box').classList.add(HIDDEN_COMMENTS_BLOCK_CLASS)
    expect(pressSelected(['below'])).toBe('handled by Logseq')
  })
})

describe('a page whose notes were all deleted', () => {
  it('offers a note, which opens above the comments', async () => {
    render(PROPS + block('note') + container())
    await manager.sync()
    expect(placeholderRow()).toBeNull()

    await fake.Editor.removeBlock('note')
    native('note').remove()
    manager.syncPageBlocks()
    const editBlock = vi.spyOn(fake.Editor, 'editBlock').mockResolvedValue(undefined)
    placeholderRow()!.click()
    await vi.waitFor(() => expect(editBlock).toHaveBeenCalled())

    expect(fake.inspect.contents('task-page')).toEqual(['status:: Todo', '', COMMENTS_CONTAINER_CONTENT])
    expect(editBlock).toHaveBeenCalledWith(fake.inspect.blocks('task-page')[1].uuid)
  })

  it('adds the note above the comments on a page without properties too', async () => {
    await fake.Editor.removeBlock('note')
    await fake.Editor.removeBlock('props')
    const uuid = await mutations.ensureDescriptionBlock(store.getTask(TASK)!)
    expect(fake.inspect.blocks('task-page').map((b) => b.uuid).slice(0, 2)).toEqual([uuid, 'box'])
  })

  it('opens a note that is only below the comments', async () => {
    await fake.Editor.moveBlock('note', 'box', { before: false, children: false })
    expect(await mutations.ensureDescriptionBlock(store.getTask(TASK)!)).toBe('note')
  })
})

describe('cleanup', () => {
  const expectClean = () => {
    expect(document.querySelector('[data-latm-mount]')).toBeNull()
    expect(document.querySelector(`.${HIDDEN_COMMENTS_BLOCK_CLASS}`)).toBeNull()
    // The caret guard is gone too.
    native('box').classList.add(HIDDEN_COMMENTS_BLOCK_CLASS)
    const event = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    native('note').querySelector('textarea')!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  }

  it.each([
    ['another page is opened', () => open('Some page')],
    ['the graph changes', async () => manager.resetForGraphChange()],
    ['the plugin unloads', async () => manager.destroy()],
  ])('leaves nothing behind when %s', async (_name, leave) => {
    render(PROPS + editing('note') + container())
    await manager.sync()
    expect(isHidden(native('box'))).toBe(true)
    await leave()
    expectClean()
  })

  it('leaves nothing behind in a sidebar item that shows another page', async () => {
    render(PROPS + block('note'), { sidebar: PROPS + block('note') + container() })
    await manager.sync()
    expect(section(sidebar())).not.toBeNull()
    sidebar().querySelector('a.page-ref')!.setAttribute('data-ref', 'Some page')
    manager.syncRightSidebarPages()
    expect(section(sidebar())).toBeNull()
    expect(isHidden(native('box', sidebar()))).toBe(false)
  })
})
