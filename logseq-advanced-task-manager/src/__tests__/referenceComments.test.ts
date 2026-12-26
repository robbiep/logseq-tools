/**
 * Task/Project comments in Linked References (T-21253) on the real store and mutations, against
 * the in-memory Logseq. The references DOM is laid out as Logseq OG 1.0.1 renders it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskManagerStore } from '../data/store'
import type { InlinePillsManager } from '../host/inlinePills'
import { HostDomObserver } from '../host/observer'
import type { PageViewsManager } from '../host/pageViews'
import {
  REFERENCE_COMMENTS_BOX_CLASS,
  REFERENCE_COMMENT_CLASS,
  ReferenceCommentsManager,
} from '../host/referenceComments'
import type { SidebarShortcutManager } from '../host/sidebar'
import type { UiContext } from '../ui/context'
import { isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import {
  cleanUpComments,
  comment,
  COMMENT_STAMP as OLD,
  commentsBox as box,
  createCommentsEnv,
  findButton as button,
  press,
  type,
} from './helpers/commentHarness'
import { createMockUiContext } from './helpers/factories'
import type { FakeBlockSeed, FakeLogseq, FakePageSeed } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Site'
const NOW = new Date(2026, 11, 4, 16, 45, 9)

const blockHtml = (uuid: string, children = '') => `
  <div class="ls-block" blockid="${uuid}">
    <div class="block-main-container flex">
      <div class="block-control-wrap"></div>
      <div class="block-content-wrapper"><div class="block-content">raw ${uuid}</div></div>
    </div>
    ${children && `<div class="block-children-container">${children}</div>`}
  </div>`
/** The blocks of one parent; `parents` is its breadcrumb (`''`: top-level blocks have none). */
const list = (parents: string, ...blocks: string[]) => `
  <div>${parents && `<div class="breadcrumb block-parents">${parents}</div>`}
    <div class="blocks-container">${blocks.join('')}</div></div>`
const group = (page: string, ...lists: string[]) => `
  <div class="my-2 references-blocks-item">
    <div class="foldable-title"><a class="page-ref" data-ref="${page.toLowerCase()}">${page}</a></div>
    ${lists.join('')}
  </div>`
const references = (...groups: string[]) =>
  `<div class="references page-linked"><h2>Linked References</h2>
    <div class="references-blocks">${groups.join('')}</div></div>`

let fake: FakeLogseq
let store: TaskManagerStore
let ctx: UiContext
let manager: ReferenceCommentsManager
let unsubscribe: () => void

async function setup(
  html: string,
  comments: FakeBlockSeed[] = [comment('c1', 'See [[Jane]]')],
  overrides: Partial<UiContext> = {},
  morePages: FakePageSeed[] = []
) {
  const env = await createCommentsEnv({
    pages: [
      {
        name: TASK,
        uuid: 'task-page',
        blocks: ['status:: Todo', { uuid: 'note', content: 'Note [[Jane]]' }, box('box', comments)],
      },
      {
        name: PROJECT,
        uuid: 'project-page',
        blocks: ['status:: Backlog', box('pbox', [comment('p1', 'Ask [[Jane]]')])],
      },
      ...morePages,
    ],
  })
  ;({ fake, store } = env)
  ctx = createMockUiContext({ store, todoSync: env.todoSync, mutations: env.mutations, ...overrides })
  document.body.innerHTML = html
  manager = new ReferenceCommentsManager(ctx)
  unsubscribe = store.subscribe(() => manager.sync())
  manager.sync()
}

const blockEl = (uuid: string, root: ParentNode = document) =>
  root.querySelector<HTMLElement>(`.ls-block[blockid="${uuid}"]`)!
/** The single line shown in place of the block's own content. */
const line = (uuid: string, root?: ParentNode) =>
  blockEl(uuid, root).querySelector<HTMLElement>(
    ':scope > .block-main-container > [data-latm-mount="reference-comment"]'
  )
const isRawHidden = (uuid: string) =>
  blockEl(uuid).querySelector('.block-main-container')!.classList.contains(REFERENCE_COMMENT_CLASS)
const text = (uuid: string) => line(uuid)?.querySelector('.latm-comment-body')?.textContent
const shown = (uuid: string) => vi.waitFor(() => expect(line(uuid)).not.toBeNull())
/** Waits until every comment read that `sync` started is done. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const titles = () =>
  [...document.querySelectorAll('[data-latm-mount="reference-comments-title"]')].map((el) => el.textContent)
const openEdit = (uuid: string) => {
  button('Edit comment', line(uuid)!)!.click()
  return line(uuid)!.querySelector('textarea')!
}
const content = async (uuid: string) => (await fake.Editor.getBlock(uuid))?.content
async function changeOutside(change: () => Promise<unknown>) {
  await change()
  await store.refreshPages([TASK])
}

const TASK_REFS = references(group(TASK, list('Comments', blockHtml('c1'))))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  unsubscribe()
  manager.destroy()
  cleanUpComments()
})

describe('showing referenced comments', () => {
  it('replaces the raw block, in the main view and the Right Sidebar', async () => {
    const projectRefs = references(group(PROJECT, list('Comments', blockHtml('p1'))))
    await setup(
      `<div id="main-content-container">${TASK_REFS}</div><div id="right-sidebar">${projectRefs}</div>`
    )
    await shown('c1')
    await shown('p1')
    expect(text('c1')).toBe('See Jane')
    expect(text('p1')).toBe('Ask Jane')
    expect(isRawHidden('c1')).toBe(true)
    expect(line('c1')!.querySelector('.latm-comment-time')!.textContent).toBe('Jan 1, 09:00')
    expect(line('c1')!.querySelector<HTMLElement>('.latm-comment-edited')!.hidden).toBe(true)
  })

  it("puts each page's comments in one container titled Comments", async () => {
    await setup(
      references(
        group(TASK, list('', blockHtml('note')), list('Comments', blockHtml('c1'), blockHtml('c2'))),
        group(PROJECT, list('Comments', blockHtml('p1')))
      ),
      [comment('c1', 'See [[Jane]]'), comment('c2', 'Ask [[Jane]]')]
    )
    await shown('c1')
    await shown('p1')
    manager.sync()
    const boxes = [...document.querySelectorAll(`.${REFERENCE_COMMENTS_BOX_CLASS}`)]
    expect(boxes).toHaveLength(2)
    expect(titles()).toEqual(['Comments', 'Comments'])
    expect(boxes[0].contains(blockEl('c1')) && boxes[0].contains(blockEl('c2'))).toBe(true)
    expect(boxes[0].contains(blockEl('note'))).toBe(false)
  })

  it('puts a multi-line comment on one line, with its links and pills working', async () => {
    const openPage = vi.fn()
    await setup(
      TASK_REFS,
      [comment('c1', `**one** [[Jane]]\ntwo [[${PROJECT}]]\n> quoted\n\`\`\`\na\n  b\n\`\`\``)],
      { openPage }
    )
    await shown('c1')
    const body = line('c1')!.querySelector<HTMLElement>('.latm-comment-body')!
    expect(body.querySelector('br, p, pre, blockquote')).toBeNull()
    expect(body.textContent).toMatch(/^one Jane two .*Site.* quoted a b$/)
    expect(body.title).toContain('two')
    expect(body.querySelector('strong')?.textContent).toBe('one')
    body.querySelector<HTMLElement>('[role="link"]')!.click()
    expect(openPage).toHaveBeenCalledWith('Jane', false)
    expect(body.querySelector('[data-latm-comment-pill]')).not.toBeNull()
  })

  it('leaves every other block as Logseq shows it', async () => {
    await setup(
      references(
        group(TASK, list('', blockHtml('note')), list('Parent', blockHtml('nested-note'))),
        group('Regular page', list('Comments', blockHtml('p1')))
      ) +
        `<div class="references page-unlinked"><div class="references-blocks">
          ${group(TASK, list('Comments', blockHtml('c1')))}</div></div>
        <div class="custom-query">${group(TASK, list('Comments', blockHtml('c1')))}</div>
        <div class="embed-page">${group(TASK, list('Comments', blockHtml('c1')))}</div>`
    )
    await settle()
    expect(document.querySelector('[data-latm-mount]')).toBeNull()
    expect(
      document.querySelector(`.${REFERENCE_COMMENT_CLASS}, .${REFERENCE_COMMENTS_BOX_CLASS}`)
    ).toBeNull()
  })

  it('keeps the breadcrumb of comments listed together with other blocks', async () => {
    await setup(references(group(TASK, list('Comments', blockHtml('c1'), blockHtml('other')))))
    await shown('c1')
    expect(line('other')).toBeNull()
    expect(isRawHidden('other')).toBe(false)
    expect(document.querySelector(`.${REFERENCE_COMMENTS_BOX_CLASS}`)).toBeNull()
    expect(titles()).toEqual([])
  })

  it('leaves the blocks nested in a comment to Logseq', async () => {
    const replied = { ...comment('c1', 'See [[Jane]]'), children: [{ uuid: 'reply', content: 'Yes' }] }
    await setup(references(group(TASK, list('Comments', blockHtml('c1', blockHtml('reply'))))), [replied])
    await shown('c1')
    expect(line('reply')).toBeNull()
    expect(isRawHidden('reply')).toBe(false)
    expect(titles()).toEqual(['Comments'])
  })

  it('does not take a link in an earlier breadcrumb for the group header', async () => {
    await setup(
      references(
        group(
          TASK,
          list('see <a class="page-ref" data-ref="regular page">Regular page</a>', blockHtml('other')),
          list('Comments', blockHtml('c1'))
        )
      )
    )
    await shown('c1')
    expect(line('other')).toBeNull()
  })

  it('reads no page whose references are only top-level blocks', async () => {
    await setup(references(group(TASK, list('', blockHtml('note')))))
    const load = vi.spyOn(store, 'loadCommentsRead')
    manager.sync()
    await settle()
    expect(load).not.toHaveBeenCalled()
  })

  it('keeps showing what it knows when a page cannot be read, and tries again per store change', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    vi.spyOn(store, 'getCachedComments').mockReturnValue(null)
    const load = vi.spyOn(store, 'loadCommentsRead').mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await store.refreshPages([TASK])
    for (const reads of [1, 2]) {
      store.notify()
      await settle()
      manager.sync()
      await settle()
      expect(load).toHaveBeenCalledTimes(reads)
      expect(text('c1')).toBe('See Jane')
    }
  })

  it('follows a change or the last deletion that lands as a page is read, with the cache full', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    // As if other pages always pushed this one out of the store's cache.
    vi.spyOn(store, 'getCachedComments').mockReturnValue(null)
    const read = store.loadCommentsRead.bind(store)
    vi.spyOn(store, 'loadCommentsRead').mockImplementationOnce(async (name) => {
      const before = await read(name)
      await changeOutside(() => fake.Editor.updateBlock('c1', comment('c1', 'Newer [[Jane]]').content))
      return before
    })
    await store.refreshPages([TASK])
    manager.sync()
    await vi.waitFor(() => expect(text('c1')).toBe('Newer Jane'))

    await changeOutside(() => fake.Editor.removeBlock('c1'))
    manager.sync()
    await vi.waitFor(() => expect(line('c1')).toBeNull())
  })

  it('reads each page once although the store cannot keep them all, then only changed ones', async () => {
    const count = 60
    const names = Array.from({ length: count }, (_, i) => `Tasks/(T-${i + 100}) Many ${i}`)
    await setup(
      references(...names.map((name, i) => group(name, list('Comments', blockHtml(`m${i}`))))),
      undefined,
      {},
      names.map((name, i) => ({
        name,
        uuid: `many-${i}`,
        blocks: ['status:: Todo', box(`mbox${i}`, [comment(`m${i}`, `No. ${i} [[Jane]]`)])],
      }))
    )
    await vi.waitFor(() => names.forEach((_, i) => expect(text(`m${i}`)).toBe(`No. ${i} Jane`)))
    expect(names.some((name) => !store.getCachedComments(store.getTask(name)!))).toBe(true)

    const load = vi.spyOn(store, 'loadCommentsRead')
    store.notify()
    await store.refreshPages([TASK])
    await settle()
    expect(load).not.toHaveBeenCalled()

    // The first page was the first to be dropped from the store's cache.
    await fake.Editor.updateBlock('m0', comment('m0', 'New [[Jane]]').content)
    await store.refreshPages([names[0]])
    manager.sync()
    await vi.waitFor(() => expect(text('m0')).toBe('New Jane'))
    expect(load.mock.calls).toEqual([[names[0]]])
  })

  it('takes only the first link of a group for its header', async () => {
    const html = references(group(TASK, list('Comments', blockHtml('c1'))))
    await setup(html.replace('</a></div>', `</a> <a class="page-ref" data-ref="${PROJECT.toLowerCase()}">Site</a></div>`))
    await shown('c1')
  })

  it("makes way for Logseq's own editor in the block", async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const native = blockEl('c1').querySelector('.block-content-wrapper')!
    const editor = document.createElement('div')
    editor.className = 'editor-wrapper'
    native.replaceWith(editor)
    manager.sync()
    expect(line('c1')!.hidden).toBe(true)
    editor.replaceWith(native)
    manager.sync()
    expect(line('c1')!.hidden).toBe(false)
  })

  it.each([
    ['destroyed', () => manager.destroy()],
    ['the graph changes', () => manager.resetForGraphChange()],
  ])('restores the native blocks when %s', async (_name, leave) => {
    await setup(references(group(TASK, list('Comments', blockHtml('c1'), blockHtml('c2')))), [
      comment('c1', 'See [[Jane]]'),
      comment('c2', 'Ask [[Jane]]'),
    ])
    await shown('c2')
    // Logseq rendered this row anew without the plugin's element.
    line('c2')!.remove()
    leave()
    for (const uuid of ['c1', 'c2']) {
      expect(line(uuid)).toBeNull()
      expect(isRawHidden(uuid)).toBe(false)
    }
    expect(document.querySelector(`.${REFERENCE_COMMENTS_BOX_CLASS}`)).toBeNull()
    expect(titles()).toEqual([])
  })
})

describe('the DOM observer', () => {
  it('updates references before paint when they change, not on typing elsewhere', async () => {
    await setup(`<div class="page-blocks-inner"><p></p></div><div id="refs">${TASK_REFS}</div>`)
    await shown('c1')
    const sync = vi.spyOn(manager, 'sync')
    const pills = { scan: vi.fn() } as unknown as InlinePillsManager
    const views = {
      sync: vi.fn(async () => {}),
      syncMainRoute: vi.fn(),
      syncPageBlocks: vi.fn(),
      syncRightSidebarPages: vi.fn(),
      syncCloneIndicators: vi.fn(),
      syncLinkedReferences: vi.fn(),
    } as unknown as PageViewsManager
    const sidebar = { ensureInjected: vi.fn() } as unknown as SidebarShortcutManager
    const observer = new HostDomObserver(document, pills, views, sidebar, null, null, manager)
    observer.start()
    sync.mockClear()

    document.querySelector('p')!.append(document.createElement('b'))
    await Promise.resolve()
    expect(views.syncPageBlocks).toHaveBeenCalledTimes(1)
    expect(sync).not.toHaveBeenCalled()

    document.querySelector('#refs')!.innerHTML = TASK_REFS
    await Promise.resolve()
    expect(line('c1')).not.toBeNull()
    observer.destroy()
  })
})

describe('editing', () => {
  it('is dismissed by Escape without focus', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    type(openEdit('c1'), 'changed')
    ;(document.activeElement as HTMLElement).blur()
    press(document.body, 'Escape')
    expect(line('c1')!.querySelector('textarea')).toBeNull()
    expect(text('c1')).toBe('See Jane')
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('saves the new text and stamps edited::', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const input = openEdit('c1')
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('See [[Jane]]')
    type(input, 'Met [[Jane]]')
    button('Save', line('c1')!)!.click()
    await vi.waitFor(() => expect(text('c1')).toBe('Met Jane'))
    await vi.waitFor(() => expect(line('c1')!.querySelector('textarea')).toBeNull())
    expect(await content('c1')).toBe(
      `Met [[Jane]]\ncreated:: ${OLD}\nedited:: Dec 4th, 2026 16:45:09`
    )
    expect(line('c1')!.querySelector<HTMLElement>('.latm-comment-edited')!.hidden).toBe(false)
  })

  it('cancels without writing, and keeps clicks and keys from Logseq', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const onHost = vi.fn()
    for (const event of ['mousedown', 'click', 'keydown']) blockEl('c1').addEventListener(event, onHost)
    const input = openEdit('c1')
    type(input, 'changed')
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    button('Cancel', line('c1')!)!.click()
    expect(line('c1')!.querySelector('textarea')).toBeNull()
    expect(await content('c1')).toContain('See [[Jane]]')
    expect(onHost).not.toHaveBeenCalled()
  })

  it('takes Esc for an open edit and for a delete confirmation, one at a time', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const onHost = vi.fn()
    document.body.addEventListener('keydown', onHost)
    type(openEdit('c1'), 'changed')
    press(line('c1')!.querySelector('textarea')!, 'Escape')
    expect(line('c1')!.querySelector('textarea')).toBeNull()

    button('Delete comment', line('c1')!)!.click()
    press(document.activeElement!, 'Escape')
    expect(button('Delete', line('c1')!)).toBeUndefined()
    document.body.removeEventListener('keydown', onHost)
    expect(onHost).not.toHaveBeenCalled()
    expect(text('c1')).toBe('See Jane')
    expect(await content('c1')).toContain('See [[Jane]]')
  })

  it('writes to the page under its new name after a rename', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const input = openEdit('c1')
    await ctx.mutations.renameEntity(TASK, 'Beta')
    type(input, 'Met [[Jane]]')
    button('Save', line('c1')!)!.click()
    await vi.waitFor(async () => expect(await content('c1')).toContain('Met [[Jane]]'))
    expect(await fake.Editor.getPage(TASK)).toBeNull()
  })

  it('writes to the page under its new uuid after a re-index', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    // The store learns of the new page before the references are synced again.
    unsubscribe()
    const input = openEdit('c1')
    await fake.Editor.deletePage(TASK)
    fake.addPage({
      name: TASK,
      uuid: 'task-page-2',
      blocks: ['status:: Todo', box('box', [comment('c1', 'See [[Jane]]')])],
    })
    await store.refreshPages([TASK])
    type(input, 'Met [[Jane]]')
    button('Save', line('c1')!)!.click()
    await vi.waitFor(async () => expect(await content('c1')).toContain('Met [[Jane]]'))
  })

  it("closes Logseq's own editor when it opens in a comment being edited", async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const input = openEdit('c1')
    type(input, 'my draft')
    const editor = document.createElement('div')
    editor.className = 'editor-wrapper'
    const native = editor.appendChild(document.createElement('textarea'))
    blockEl('c1').querySelector('.block-content-wrapper')!.replaceWith(editor)
    native.focus()
    fake.Editor.exitEditingMode.mockImplementation(async () => editor.remove())
    manager.sync()
    manager.sync()
    await vi.waitFor(() => expect(document.activeElement).toBe(input))
    expect(fake.Editor.exitEditingMode).toHaveBeenCalledTimes(1)
    expect(line('c1')!.hidden).toBe(false)
    expect(input.value).toBe('my draft')
  })
})

describe('deleting', () => {
  const remove = async (uuid: string) => {
    button('Delete comment', line(uuid)!)!.click()
    button('Delete', line(uuid)!)!.click()
    await vi.waitFor(async () => expect(await fake.Editor.getBlock(uuid)).toBeNull())
  }

  it('removes the comment, and the container with the last one', async () => {
    await setup(
      references(group(TASK, list('Comments', blockHtml('c1'), blockHtml('c2')))),
      [comment('c1', 'See [[Jane]]'), comment('c2', 'Ask [[Jane]]')]
    )
    await shown('c2')
    await remove('c1')
    expect(await fake.Editor.getBlock('box')).not.toBeNull()
    await vi.waitFor(() => expect(line('c1')).toBeNull())
    await remove('c2')
    expect(await fake.Editor.getBlock('box')).toBeNull()
  })
})

describe('staying in sync', () => {
  it('follows edits made elsewhere, but not into an open edit', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    await changeOutside(() => fake.Editor.updateBlock('c1', comment('c1', 'New [[Jane]]').content))
    expect(text('c1')).toBe('New Jane')

    const input = openEdit('c1')
    type(input, 'my draft')
    await changeOutside(() => fake.Editor.updateBlock('c1', comment('c1', 'Newer [[Jane]]').content))
    expect(line('c1')!.querySelector('textarea')).toBe(input)
    expect(input.value).toBe('my draft')
    expect(document.activeElement).toBe(input)
    button('Cancel', line('c1')!)!.click()
    expect(text('c1')).toBe('Newer Jane')
  })

  it('shows status and title changes of a linked Project', async () => {
    await setup(TASK_REFS, [comment('c1', `See [[${PROJECT}]]`)])
    await shown('c1')
    await ctx.mutations.renameEntity(PROJECT, 'Portal')
    await vi.waitFor(() => expect(text('c1')).toContain('Portal'))
  })

  it('moves an open edit along when Logseq renders the block anew', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const input = openEdit('c1')
    type(input, 'my draft')
    document.body.innerHTML = TASK_REFS
    manager.sync()
    expect(line('c1')!.querySelector('textarea')).toBe(input)
    expect(input.value).toBe('my draft')
    expect(document.activeElement).toBe(input)
  })

  it('moves an open edit along when a re-index gives its comment a new uuid', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const input = openEdit('c1')
    type(input, 'my draft')
    document.body.innerHTML = references(group(TASK, list('Comments', blockHtml('c1-2'))))
    await changeOutside(async () => {
      await fake.Editor.insertBlock('c1', comment('c1', 'See [[Jane]]').content, { sibling: true, customUUID: 'c1-2' })
      await fake.Editor.removeBlock('c1')
    })
    expect(line('c1-2')!.querySelector('textarea')).toBe(input)
    button('Save', line('c1-2')!)!.click()
    await vi.waitFor(async () => expect(await content('c1-2')).toContain('my draft'))
  })

  it('keeps the text of an edit whose comment was deleted, until it is cancelled', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    type(openEdit('c1'), 'my draft')
    // The store can know before Logseq takes the block away.
    await changeOutside(() => fake.Editor.removeBlock('c1'))
    expect(line('c1')!.querySelector('textarea')!.value).toBe('my draft')
    expect(line('c1')!.textContent).toContain('This comment was deleted')
    expect(button('Save', line('c1')!)!.disabled).toBe(true)
    button('Cancel', line('c1')!)!.click()
    expect(line('c1')).toBeNull()
    expect(isRawHidden('c1')).toBe(false)
  })

  it('closes a status picker opened from a pill when its line goes away', async () => {
    await setup(TASK_REFS, [comment('c1', `See [[${PROJECT}]]`)])
    await shown('c1')
    line('c1')!.querySelector<HTMLElement>('[data-latm-picker="status"]')!.click()
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(true)
    manager.destroy()
    expect(isPopoverOpen(POPOVER_KEYS.status)).toBe(false)
  })

  it('lets go of an open edit whose block does not come back', async () => {
    await setup(TASK_REFS, undefined, { searchPages: async () => [{ name: 'Jane Doe' }] })
    await shown('c1')
    type(openEdit('c1'), '[[Ja')
    const suggestions = () => document.querySelector('.latm-page-ac')
    await vi.waitFor(() => expect(suggestions()).not.toBeNull())
    vi.useFakeTimers()
    document.querySelector('.references')!.remove()
    manager.sync()
    vi.advanceTimersByTime(1000)
    expect(suggestions()).not.toBeNull()
    // Nothing on the page changes any more.
    vi.advanceTimersByTime(2000)
    expect(suggestions()).toBeNull()
  })

  it('never moves an open edit to an equal comment, on its own page or another', async () => {
    const plain = (uuid: string) => ({ uuid, content: 'Done [[Jane]]' })
    const other = 'Tasks/(T-3) Gamma'
    await setup(TASK_REFS, [plain('c1'), plain('c2')], {}, [
      { name: other, uuid: 'other-page', blocks: ['status:: Todo', box('obox', [plain('o1')])] },
    ])
    await shown('c1')
    type(openEdit('c1'), 'draft of c1')
    document.body.innerHTML = references(
      group(TASK, list('Comments', blockHtml('c2'))),
      group(other, list('Comments', blockHtml('o1')))
    )
    manager.sync()
    await shown('c2')
    await shown('o1')
    for (const uuid of ['c2', 'o1']) expect(line(uuid)!.querySelector('textarea')).toBeNull()
  })

  it('never saves an open edit over another comment that Logseq shows in the same element', async () => {
    await setup(TASK_REFS, [comment('c1', 'See [[Jane]]'), comment('c2', 'Ask [[Jane]]')])
    await shown('c1')
    type(openEdit('c1'), 'draft of c1')
    blockEl('c1').setAttribute('blockid', 'c2')
    manager.sync()
    expect(text('c2')).toBe('Ask Jane')
    expect(line('c2')!.querySelector('textarea')).toBeNull()
  })

  it('shows the comment again when its deletion is undone', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    await changeOutside(() => fake.Editor.removeBlock('c1'))
    expect(line('c1')).toBeNull()
    await changeOutside(() =>
      fake.Editor.insertBlock('box', comment('c1', 'See [[Jane]]').content, { customUUID: 'c1' })
    )
    expect(text('c1')).toBe('See Jane')
  })
})
