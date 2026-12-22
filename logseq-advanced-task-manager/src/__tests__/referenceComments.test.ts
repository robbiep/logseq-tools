/**
 * Task/Project comments in Linked References (T-21253) on the real store and mutations, against
 * the in-memory Logseq. The references DOM is laid out as Logseq OG 1.0.1 renders it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import {
  REFERENCE_COMMENTS_BOX_CLASS,
  REFERENCE_COMMENT_CLASS,
  ReferenceCommentsManager,
} from '../host/referenceComments'
import { COMMENTS_CONTAINER_CONTENT } from '../model/comments'
import type { PageSearchResult } from '../model/pageIndex'
import type { UiContext } from '../ui/context'
import { closeAllPopovers } from '../ui/popoverManager'
import { createMockUiContext } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeBlockSeed, type FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const PROJECT = 'Projects/(P-1) Site'
const NOW = new Date(2026, 11, 4, 16, 45, 9)
const OLD = 'Jan 1st, 2026 09:00:00'

const comment = (uuid: string, body: string) => ({
  uuid,
  content: `${body}\ncreated:: ${OLD}\nedited:: ${OLD}`,
})
const box = (uuid: string, children: FakeBlockSeed[]): FakeBlockSeed => ({
  uuid,
  content: COMMENTS_CONTAINER_CONTENT,
  children,
})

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
let restore: () => void
let unsubscribe: () => void

async function setup(
  html: string,
  comments: FakeBlockSeed[] = [comment('c1', 'See [[Jane]]')],
  overrides: Partial<UiContext> = {}
) {
  fake = createFakeLogseq({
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
    ],
  })
  restore = installFakeLogseq(fake)
  store = new TaskManagerStore()
  const todoSync = new TodoSyncManager(store)
  await store.hydrate()
  ctx = createMockUiContext({
    store,
    todoSync,
    mutations: new EntityMutations(store, todoSync),
    ...overrides,
  })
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
const button = (label: string, root: HTMLElement) =>
  [...root.querySelectorAll('button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent) === label && !b.closest('[hidden]')
  )
const openEdit = (uuid: string) => {
  button('Edit comment', line(uuid)!)!.click()
  return line(uuid)!.querySelector('textarea')!
}
const type = (input: HTMLTextAreaElement, value: string) => {
  input.value = value
  input.setSelectionRange(value.length, value.length)
  input.dispatchEvent(new Event('input', { bubbles: true }))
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
  closeAllPopovers()
  store.cancelUnconfirmedRechecks()
  restore()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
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

  it('offers no way to add a comment', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    expect(line('c1')!.querySelector('textarea')).toBeNull()
    expect([...line('c1')!.querySelectorAll('button')].filter((b) => !b.closest('[hidden]'))).toHaveLength(2)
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
    const load = vi.spyOn(store, 'loadComments')
    manager.sync()
    await settle()
    expect(load).not.toHaveBeenCalled()
  })

  it('reads a page once per store change when its comments cannot be cached', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    vi.spyOn(store, 'getCachedComments').mockReturnValue(null)
    const load = vi.spyOn(store, 'loadComments').mockRejectedValue(new Error('offline'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    store.notify()
    await settle()
    manager.sync()
    await settle()
    expect(load).toHaveBeenCalledTimes(1)
    expect(text('c1')).toBe('See Jane')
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

  it('restores the native blocks when destroyed', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    manager.destroy()
    expect(line('c1')).toBeNull()
    expect(isRawHidden('c1')).toBe(false)
    expect(document.querySelector(`.${REFERENCE_COMMENTS_BOX_CLASS}`)).toBeNull()
    expect(titles()).toEqual([])
  })
})

describe('editing', () => {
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

  it('suggests pages after [[', async () => {
    const searchPages = vi.fn(async (): Promise<PageSearchResult[]> => [])
    await setup(TASK_REFS, undefined, { searchPages })
    await shown('c1')
    type(openEdit('c1'), 'See [[Ja')
    await vi.waitFor(() => expect(searchPages).toHaveBeenCalled())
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
})

describe('deleting', () => {
  const remove = async (uuid: string) => {
    button('Delete comment', line(uuid)!)!.click()
    button('Delete', line(uuid)!)!.click()
    await vi.waitFor(async () => expect(await fake.Editor.getBlock(uuid)).toBeNull())
  }

  it('asks first', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    button('Delete comment', line('c1')!)!.click()
    expect(document.activeElement).toBe(button('Cancel', line('c1')!))
    button('Cancel', line('c1')!)!.click()
    expect(await content('c1')).toContain('See [[Jane]]')
  })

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

  it('keeps the text of an open edit whose comment was deleted elsewhere', async () => {
    await setup(TASK_REFS)
    await shown('c1')
    const input = openEdit('c1')
    type(input, 'my draft')
    await changeOutside(() => fake.Editor.removeBlock('c1'))
    expect(input.isConnected).toBe(true)
    expect(button('Save', line('c1')!)!.disabled).toBe(true)
    button('Cancel', line('c1')!)!.click()
    expect(line('c1')).toBeNull()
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
