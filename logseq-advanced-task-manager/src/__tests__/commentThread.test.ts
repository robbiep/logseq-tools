/**
 * The shared comment thread (T-21183.3) on the real store and mutations, against the in-memory
 * Logseq: rendering, add/edit/delete, keyboard, and drafts surviving store updates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EntityMutations } from '../data/mutations'
import type { TaskManagerStore } from '../data/store'
import type { PageSearchResult } from '../model/pageIndex'
import { clearFailedComments, createCommentThread, type CommentThread } from '../ui/commentThread'
import type { UiContext } from '../ui/context'
import { isPopoverOpen, POPOVER_KEYS } from '../ui/popoverManager'
import {
  cleanUpComments,
  comment,
  COMMENT_STAMP as OLD,
  commentContent as content,
  commentsBox,
  createCommentsEnv,
  findButton,
  press,
  type,
} from './helpers/commentHarness'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import type { FakeBlockSeed, FakeLogseq } from './helpers/logseqFake'

const TASK = 'Tasks/(T-1) Alpha'
const BETA = 'Tasks/(T-2) Beta'
const NOW = new Date(2026, 11, 4, 16, 45, 9)
const LATER = 'Jan 1st, 2026 09:00:30'

let fake: FakeLogseq
let store: TaskManagerStore
let mutations: EntityMutations
let ctx: UiContext
let thread: CommentThread

async function setup(comments: FakeBlockSeed[], overrides: Partial<UiContext> = {}) {
  const env = await createCommentsEnv({
    pages: [
      {
        name: TASK,
        uuid: 'task-page',
        blocks: ['status:: Todo', ...(comments.length ? [commentsBox('box', comments)] : [])],
      },
      { name: BETA, uuid: 'beta-page', blocks: ['status:: Todo', ''] },
    ],
  })
  ;({ fake, store, mutations } = env)
  ctx = createMockUiContext({ store, todoSync: env.todoSync, mutations, ...overrides })
}

/** Mounts the thread and waits until its comments (or the empty state) show. */
async function mount(comments: FakeBlockSeed[] = [], overrides: Partial<UiContext> = {}) {
  await setup(comments, overrides)
  thread = createCommentThread(ctx, store.getTask(TASK)!)
  document.body.appendChild(thread.el)
  await vi.waitFor(() => expect(statusText()).not.toBe('Loading comments…'))
}

/** An edit made outside the thread (by hand, or synced from another computer). */
async function changeOutside(change: () => Promise<unknown>) {
  await change()
  await store.refreshPages([TASK])
}

const statusText = () => {
  const el = thread.el.querySelector<HTMLElement>('.latm-comment-status')!
  return el.hidden ? '' : el.textContent
}
const rows = () => [...thread.el.querySelectorAll<HTMLElement>('[role="listitem"]')]
const bodies = () => rows().map((row) => row.querySelector('.latm-comment-body')!.textContent)
const composer = () => thread.el.querySelector<HTMLTextAreaElement>('[aria-label="Add a comment"]')!
const editor = (row = rows()[0]) => row.querySelector<HTMLTextAreaElement>('textarea')
const button = (label: string, root: HTMLElement = thread.el) => findButton(label, root)
const edit = (row: HTMLElement) => {
  button('Edit comment', row)!.click()
  return editor(row)!
}
const taskContent = (uuid: string) => fake.Editor.getBlock(uuid).then((b) => b?.content)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})

afterEach(() => {
  thread?.destroy()
  clearFailedComments()
  cleanUpComments()
})

describe('showing comments', () => {
  it('lists them oldest first, with rendered bodies and full timestamps on hover', async () => {
    await mount([comment('c1', 'first **bold** [[Jane]]'), comment('c2', 'second', LATER)])
    expect(bodies()).toEqual(['first bold Jane', 'second'])
    const [first, second] = rows()
    expect(first.querySelector('strong')?.textContent).toBe('bold')
    expect(first.querySelector<HTMLElement>('.latm-comment-time')).toMatchObject({
      textContent: 'Jan 1, 09:00',
      title: OLD,
    })
    // Same minute, different second.
    expect(first.querySelector<HTMLElement>('.latm-comment-edited')!.hidden).toBe(true)
    expect(second.querySelector<HTMLElement>('.latm-comment-edited')).toMatchObject({
      hidden: false,
      title: `Edited ${LATER}`,
    })
  })

  it('says so while loading and when there are none', async () => {
    await setup([])
    thread = createCommentThread(ctx, store.getTask(TASK)!)
    expect(statusText()).toBe('Loading comments…')
    await vi.waitFor(() => expect(statusText()).toBe('No comments yet'))
  })

  it.each([
    ['loading fails', () => fake.Editor.getPageBlocksTree.mockRejectedValueOnce(new Error('boom'))],
    [
      'Logseq has no blocks for a page with comments yet',
      () => fake.Editor.getPageBlocksTree.mockResolvedValueOnce(null as never),
    ],
  ])('offers a retry when %s', async (_when, breakRead) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await setup([comment('c1', 'one')])
    breakRead()
    thread = createCommentThread(ctx, store.getTask(TASK)!)
    await vi.waitFor(() => expect(statusText()).toContain('Could not load comments'))
    button('Retry')!.click()
    await vi.waitFor(() => expect(bodies()).toEqual(['one']))
    expect(statusText()).toBe('')
  })
})

describe('a page without a uuid', () => {
  it('shows no comments, reading once instead of forever', async () => {
    await setup([])
    const task = createTaskRecord({ numericId: 1, title: 'Alpha', uuid: undefined })
    const mockStore = createMockStore({ tasks: [task] })
    let reads = 0
    mockStore.loadComments = async () => {
      if (++reads > 5) throw new Error('reads the page over and over')
      return []
    }
    thread = createCommentThread(createMockUiContext({ store: mockStore }), task)
    document.body.appendChild(thread.el)
    await vi.waitFor(() => expect(statusText()).toBe('No comments yet'))
    expect(reads).toBe(1)
  })
})

describe('composer', () => {
  it('adds the comment on Enter and is ready for the next one', async () => {
    await mount([comment('c1', 'one')])
    type(composer(), 'two')
    expect(press(composer(), 'Enter').defaultPrevented).toBe(true)
    // A second Enter while it is being saved adds nothing.
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(composer().value).toBe(''))
    expect(bodies()).toEqual(['one', 'two'])
    expect(document.activeElement).toBe(composer())
    expect(composer().readOnly).toBe(false)
    expect(button('Send comment')!.disabled).toBe(true)
  })

  it('leaves Shift+Enter to the textarea, and Enter to an input method', async () => {
    await mount()
    type(composer(), 'one')
    expect(press(composer(), 'Enter', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(press(composer(), 'Enter', { isComposing: true }).defaultPrevented).toBe(false)
    type(composer(), 'one\ntwo')
    button('Send comment')!.click()
    await vi.waitFor(() => expect(rows()).toHaveLength(1))
    expect(store.getCachedComments(store.getTask(TASK)!)?.[0].body).toBe('one\ntwo')
  })

  it('does not submit a blank text', async () => {
    await mount()
    expect(button('Send comment')!.disabled).toBe(true)
    type(composer(), ' \n ')
    expect(button('Send comment')!.disabled).toBe(true)
    press(composer(), 'Enter')
    expect(fake.Editor.insertBlock).not.toHaveBeenCalled()
    type(composer(), 'x')
    expect(button('Send comment')!.disabled).toBe(false)
  })

  it('keeps the text when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mount([comment('c1', 'one')])
    fake.Editor.insertBlock.mockRejectedValueOnce(new Error('disk full'))
    type(composer(), 'two')
    press(composer(), 'Enter')
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith('Could not add comment: disk full', 'error')
    )
    expect(composer()).toMatchObject({ value: 'two', readOnly: false })
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(bodies()).toEqual(['one', 'two']))
  })

  it('completes [[ page links, with Enter choosing the page instead of submitting', async () => {
    await mount([], { searchPages: vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }]) })
    type(composer(), 'ask [[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))
    press(composer(), 'Enter')
    expect(composer().value).toBe('ask [[Jane Doe]]')
    expect(fake.Editor.insertBlock).not.toHaveBeenCalled()
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(bodies()).toEqual(['ask Jane Doe']))
    // A page link on the page itself, so Logseq lists the comment in the linked page's references.
    const [added] = store.getCachedComments(store.getTask(TASK)!)!
    expect(await taskContent(added.uuid)).toContain('ask [[Jane Doe]]')
  })

  it('does not suggest pages found only after submitting', async () => {
    let finish!: () => void
    const searchPages = vi.fn(
      () =>
        new Promise<PageSearchResult[]>((resolve) => {
          finish = () => resolve([{ name: 'Jane Doe', isJournal: false }])
        })
    )
    await mount([], { searchPages })
    type(composer(), 'ask [[ja')
    press(composer(), 'Enter')
    finish()
    await vi.waitFor(() => expect(composer().value).toBe(''))
    expect(rows()).toHaveLength(1)
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
  })

  it('suggests no pages while the text is being saved', async () => {
    const searchPages = vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }])
    await mount([], { searchPages })
    let saved!: () => void
    vi.spyOn(mutations, 'addComment').mockReturnValueOnce(new Promise((resolve) => (saved = resolve as () => void)))
    type(composer(), 'ask [[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))
    press(composer(), 'Escape')
    press(composer(), 'Enter')
    expect(composer().readOnly).toBe(true)
    searchPages.mockClear()
    composer().click()
    composer().dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true }))
    expect(searchPages).not.toHaveBeenCalled()
    saved()
    await vi.waitFor(() => expect(composer()).toMatchObject({ value: '', readOnly: false }))
  })

  it('loses focus on Esc, keeping its text and the key from Logseq', async () => {
    await mount([])
    const seen = vi.fn()
    document.body.addEventListener('keydown', seen)
    for (const text of ['', 'half a thought']) {
      type(composer(), text)
      composer().focus()
      expect(press(composer(), 'Escape').defaultPrevented).toBe(true)
      expect(document.activeElement).not.toBe(composer())
      expect(composer().value).toBe(text)
    }
    document.body.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
  })

  it('leaves Esc to an input method', async () => {
    await mount([])
    composer().focus()
    expect(press(composer(), 'Escape', { isComposing: true }).defaultPrevented).toBe(false)
    expect(document.activeElement).toBe(composer())
  })

  it('closes the page suggestions first on Esc, then loses focus', async () => {
    await mount([], { searchPages: vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }]) })
    composer().focus()
    type(composer(), 'ask [[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))
    press(composer(), 'Escape')
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
    expect(document.activeElement).toBe(composer())
    press(composer(), 'Escape')
    expect(document.activeElement).not.toBe(composer())
    expect(composer().value).toBe('ask [[ja')
  })

  it('drops a page search still running on Esc, and loses focus', async () => {
    let found!: (pages: PageSearchResult[]) => void
    await mount([], { searchPages: () => new Promise((resolve) => (found = resolve)) })
    composer().focus()
    type(composer(), '[[ja')
    press(composer(), 'Escape')
    expect(document.activeElement).not.toBe(composer())
    found([{ name: 'Jane Doe', isJournal: false }])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
  })

  it('leaves Shift+Enter to the textarea while pages are suggested', async () => {
    await mount([], { searchPages: vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }]) })
    type(composer(), 'see [[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))
    expect(press(composer(), 'Enter', { shiftKey: true }).defaultPrevented).toBe(false)
    expect(composer().value).toBe('see [[ja')
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
  })

  it('moves focus from Send to the emptied field', async () => {
    await mount()
    type(composer(), 'one')
    const send = button('Send comment')!
    send.focus()
    send.click()
    // A disabled button would lose the focus.
    expect(send.disabled).toBe(false)
    await vi.waitFor(() => expect(composer().value).toBe(''))
    expect(document.activeElement).toBe(composer())
  })
})

describe('editing', () => {
  it('saves the new text in place and marks the comment edited', async () => {
    await mount([comment('c1', 'one'), comment('c2', 'two')])
    const input = edit(rows()[0])
    expect(input.value).toBe('one')
    expect(document.activeElement).toBe(input)
    type(input, 'one, changed')
    button('Save')!.click()
    await vi.waitFor(() => expect(editor()).toBeNull())
    expect(bodies()).toEqual(['one, changed', 'two'])
    expect(rows()[0].querySelector<HTMLElement>('.latm-comment-edited')!.hidden).toBe(false)
    expect(await taskContent('c1')).toContain('one, changed')
    expect(document.activeElement).toBe(button('Edit comment', rows()[0]))
  })

  it('saves on Enter, but never a blank text', async () => {
    await mount([comment('c1', 'one')])
    const input = edit(rows()[0])
    type(input, '  ')
    expect(button('Save')!.disabled).toBe(true)
    press(input, 'Enter')
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
    type(input, 'new')
    press(input, 'Enter')
    await vi.waitFor(() => expect(bodies()).toEqual(['new']))
  })

  it('cancels on Esc and with the button, writing nothing', async () => {
    await mount([comment('c1', 'one')])
    type(edit(rows()[0]), 'draft')
    press(editor()!, 'Escape')
    expect(editor()).toBeNull()
    type(edit(rows()[0]), 'draft')
    button('Cancel')!.click()
    expect(editor()).toBeNull()
    expect(bodies()).toEqual(['one'])
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('keeps the text when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mount([comment('c1', 'one')])
    fake.Editor.updateBlock.mockRejectedValueOnce(new Error('disk full'))
    type(edit(rows()[0]), 'draft')
    button('Save')!.click()
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith('Could not save comment: disk full', 'error')
    )
    expect(editor()).toMatchObject({ value: 'draft', readOnly: false })
    expect(button('Save')!.disabled).toBe(false)
  })

  it('marks both buttons unavailable while saving', async () => {
    await mount([comment('c1', 'one')])
    let fail!: (err: Error) => void
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(mutations, 'editComment').mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    press(edit(rows()[0]), 'Enter')
    type(edit(rows()[0]), 'draft')
    press(editor()!, 'Enter')
    const unavailable = () => ['Save', 'Cancel'].map((label) => button(label)!.getAttribute('aria-disabled'))
    expect(unavailable()).toEqual(['true', 'true'])
    button('Cancel')!.click()
    expect(editor()!.value).toBe('draft')
    fail(new Error('disk full'))
    await vi.waitFor(() => expect(unavailable()).toEqual([null, null]))
  })

  it('closes the page suggestions first on Esc, then the edit', async () => {
    await mount([comment('c1', 'one')], {
      searchPages: vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }]),
    })
    type(edit(rows()[0]), 'one [[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))
    press(editor()!, 'Escape')
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
    expect(editor()!.value).toBe('one [[ja')
    press(editor()!, 'Escape')
    expect(editor()).toBeNull()
  })
})

describe('deleting', () => {
  it('asks inline first, and removes the comment on confirm', async () => {
    await mount([comment('c1', 'one'), comment('c2', 'two')])
    button('Delete comment', rows()[0])!.click()
    expect(fake.Editor.removeBlock).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('Cancel'))
    // The question is only in the accessible name; the buttons are all that shows.
    const group = rows()[0].querySelector('[role="group"][aria-label="Delete this comment?"]')!
    expect(group.textContent).toBe('DeleteCancel')
    button('Delete')!.click()
    await vi.waitFor(() => expect(bodies()).toEqual(['two']))
    expect(fake.Editor.removeBlock).toHaveBeenCalledExactlyOnceWith('c1')
  })

  it('shows the empty state after the last one', async () => {
    await mount([comment('c1', 'one')])
    button('Delete comment')!.click()
    button('Delete')!.click()
    await vi.waitFor(() => expect(statusText()).toBe('No comments yet'))
    expect(rows()).toEqual([])
  })

  it('keeps the comment on Cancel and Esc', async () => {
    await mount([comment('c1', 'one')])
    button('Delete comment')!.click()
    button('Cancel')!.click()
    expect(button('Delete')).toBeUndefined()
    button('Delete comment')!.click()
    press(button('Cancel')!, 'Escape')
    expect(button('Delete')).toBeUndefined()
    expect(document.activeElement).toBe(button('Delete comment'))
    expect(bodies()).toEqual(['one'])
    expect(fake.Editor.removeBlock).not.toHaveBeenCalled()
  })

  it('can be tried again when it fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mount([comment('c1', 'one')])
    fake.Editor.removeBlock.mockRejectedValueOnce(new Error('nope'))
    button('Delete comment')!.click()
    const confirm = button('Delete')!
    confirm.focus()
    confirm.click()
    // Unavailable but focusable: a disabled button would lose the focus.
    expect(confirm).toMatchObject({ disabled: false, ariaDisabled: 'true' })
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith('Could not delete comment: nope', 'error')
    )
    expect(document.activeElement).toBe(confirm)
    confirm.click()
    await vi.waitFor(() => expect(rows()).toEqual([]))
  })
})

describe('store updates in the background', () => {
  it('refresh the list around a composer draft', async () => {
    await mount([comment('c1', 'one')])
    const input = composer()
    type(input, 'half a thou')
    input.setSelectionRange(4, 4)
    await changeOutside(async () => {
      await fake.Editor.updateBlock('c1', content('one, synced', LATER))
      await fake.Editor.insertBlock('c1', content('two'), { sibling: true })
    })
    expect(bodies()).toEqual(['one, synced', 'two'])
    expect(composer()).toBe(input)
    expect(input).toMatchObject({ value: 'half a thou', selectionStart: 4 })
    expect(document.activeElement).toBe(input)
  })

  it('refresh the list around an open edit, which then shows the synced text if cancelled', async () => {
    await mount([comment('c1', 'one'), comment('c2', 'two')])
    const input = edit(rows()[1])
    type(input, 'my draft')
    await changeOutside(async () => {
      await fake.Editor.updateBlock('c2', content('two, synced', LATER))
      await fake.Editor.insertBlock('c1', content('between'), { sibling: true })
    })
    expect(rows()).toHaveLength(3)
    expect(editor(rows()[2])).toBe(input)
    expect(input.value).toBe('my draft')
    expect(document.activeElement).toBe(input)
    press(input, 'Escape')
    expect(bodies()).toEqual(['one', 'between', 'two, synced'])
  })

  it('leave unchanged rows alone', async () => {
    await mount([comment('c1', 'one'), comment('c2', 'two')])
    const [first] = rows()
    const body = first.querySelector('.latm-comment-body')
    await changeOutside(() => fake.Editor.updateBlock('c2', content('changed')))
    store.notify()
    expect(rows()[0]).toBe(first)
    expect(first.querySelector('.latm-comment-body')).toBe(body)
  })

  it('keep the text of an edit whose comment was deleted, until it is cancelled', async () => {
    await mount([comment('c1', 'one'), comment('c2', 'two'), comment('c3', 'three')])
    type(edit(rows()[1]), 'my draft')
    // About to be disabled, which would drop the focus.
    button('Save')!.focus()
    await changeOutside(async () => {
      await fake.Editor.removeBlock('c1')
      await fake.Editor.removeBlock('c2')
    })
    expect(rows()).toHaveLength(2)
    expect(editor()!.value).toBe('my draft')
    expect(document.activeElement).toBe(editor())
    expect(button('Save')!.disabled).toBe(true)
    expect(rows()[0].textContent).toContain('This comment was deleted')
    button('Cancel')!.click()
    expect(bodies()).toEqual(['three'])
  })

  it('show the times as of now', async () => {
    vi.setSystemTime(new Date(2026, 0, 1, 23, 0))
    await mount([comment('c1', 'one')])
    const time = () => rows()[0].querySelector('.latm-comment-time')!.textContent
    expect(time()).toBe('Today 09:00')
    vi.setSystemTime(new Date(2026, 0, 2, 1, 0))
    store.notify()
    expect(time()).toBe('Yesterday 09:00')
  })

  it('keep saying there are no comments while an empty page can not be cached', async () => {
    await setup([])
    const task = createTaskRecord({ numericId: 1, title: 'Alpha', uuid: 'task-page' })
    const mockStore = createMockStore({ tasks: [task] })
    thread = createCommentThread(createMockUiContext({ store: mockStore }), task)
    await vi.waitFor(() => expect(statusText()).toBe('No comments yet'))
    mockStore.notify()
    expect(statusText()).toBe('No comments yet')
  })

  it('show the empty state once the edit of the only, deleted comment is cancelled', async () => {
    await mount([comment('c1', 'one')])
    type(edit(rows()[0]), 'my draft')
    await changeOutside(() => fake.Editor.removeBlock('c1'))
    expect(statusText()).toBe('')
    button('Cancel')!.click()
    expect(statusText()).toBe('No comments yet')
  })

  it('carry an open edit over to the new block when a re-index changes its uuid', async () => {
    await mount([comment('c1', 'one'), comment('c2', 'two')])
    const input = edit(rows()[0])
    type(input, 'my draft')
    await changeOutside(async () => {
      await fake.Editor.insertBlock('c1', content('one'), { sibling: true })
      await fake.Editor.removeBlock('c1')
    })
    expect(rows()).toHaveLength(2)
    expect(editor()).toBe(input)
    press(input, 'Enter')
    await vi.waitFor(() => expect(bodies()).toEqual(['my draft', 'two']))
  })

  it('update Task pills in comments', async () => {
    await mount([comment('c1', `see [[${BETA}]]`)])
    store.upsertLocalEntity({ ...store.getTask(BETA)!, status: 'Done' })
    expect(rows()[0].querySelector('[data-latm-picker="status"]')!.getAttribute('aria-label')).toBe(
      'Change status (Done)'
    )
  })

  it('follow a rename: new comments go to the renamed page', async () => {
    await mount([comment('c1', 'one')])
    await mutations.renameEntity(TASK, 'Renamed')
    type(composer(), 'two')
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(bodies()).toEqual(['one', 'two']))
    expect(store.getTask('Tasks/(T-1) Renamed')?.commentCount).toBe(2)
  })

  it('follow a page that was re-indexed under a new uuid', async () => {
    await mount([comment('c1', 'one')])
    await fake.Editor.deletePage(TASK)
    fake.addPage({
      name: TASK,
      uuid: 'task-page-2',
      blocks: [
        'status:: Todo',
        commentsBox('box-2', [comment('c1-2', 'one')]),
      ],
    })
    await store.refreshPages([TASK])
    type(composer(), 'two')
    press(composer(), 'Enter')
    await vi.waitFor(() => expect(bodies()).toEqual(['one', 'two']))
    expect(composer().value).toBe('')
  })

  it('never write to another page with the same ticket ID once this one is gone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mount([comment('c1', 'one')])
    const other = 'Tasks/(T-1) Other'
    fake.addPage({ name: other, uuid: 'other-page', blocks: ['status:: Todo'] })
    await fake.Editor.deletePage(TASK)
    await store.refreshPages([other, TASK])
    expect(store.getLiveEntity(TASK)?.originalName).toBe(other)

    type(composer(), 'two')
    press(composer(), 'Enter')
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith(
        'Could not add comment: This page no longer exists.',
        'error'
      )
    )
    expect(composer()).toMatchObject({ value: 'two', readOnly: false })
    expect(fake.Editor.insertBlock).not.toHaveBeenCalled()
    expect(fake.Editor.appendBlockInPage).not.toHaveBeenCalled()
    expect(store.getTask(other)?.commentCount).toBe(0)
  })
})

describe('a sent comment that fails after its thread was closed', () => {
  async function failAfterClose(before: () => void) {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mount()
    let fail!: (err: Error) => void
    vi.spyOn(mutations, 'addComment').mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const task = store.getTask(TASK)!
    type(composer(), 'Important')
    press(composer(), 'Enter')
    thread.destroy()
    before()
    fail(new Error('disk full'))
    await vi.waitFor(() => expect(ctx.showToast).toHaveBeenCalled())
    return task
  }

  it('comes back on the same graph, until the graph changes', async () => {
    const task = await failAfterClose(() => {})
    thread = createCommentThread(ctx, task)
    expect(composer().value).toBe('Important')
    thread.destroy()

    const again = await failAfterClose(() => {})
    clearFailedComments()
    thread = createCommentThread(ctx, again)
    expect(composer().value).toBe('')
  })

  it('never shows up in a graph opened meanwhile', async () => {
    const task = await failAfterClose(() => store.resetForGraphChange())
    thread = createCommentThread(ctx, task)
    expect(composer().value).toBe('')
  })
})

describe('host integration', () => {
  it('leaves Esc to an input method while renaming from a Task pill', async () => {
    await mount([comment('c1', `see [[${BETA}]]`)], { renameEntity: vi.fn(async () => {}) })
    rows()[0].querySelector<HTMLElement>(`[aria-label="Rename T-2"]`)!.click()
    const input = document.querySelector('.latm-rename-popover input')!
    press(input, 'Escape', { isComposing: true })
    expect(isPopoverOpen(POPOVER_KEYS.rename)).toBe(true)
    press(input, 'Escape')
    expect(isPopoverOpen(POPOVER_KEYS.rename)).toBe(false)
  })

  it('reports a rename that fails after it rewrote the comment and so closed its popover', async () => {
    await mount([comment('c1', `see [[${BETA}]]`)], {
      renameEntity: vi.fn(async () => {
        await changeOutside(() => fake.Editor.updateBlock('c1', content('see [[Tasks/(T-2) New]]')))
        await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.rename)).toBe(false))
        throw new Error('Block 1 write failed')
      }),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rows()[0].querySelector<HTMLElement>(`[aria-label="Rename T-2"]`)!.click()
    const popover = document.querySelector<HTMLElement>('.latm-rename-popover')!
    popover.querySelector('input')!.value = 'New'
    button('Save', popover)!.click()
    await vi.waitFor(() =>
      expect(ctx.showToast).toHaveBeenCalledWith(expect.stringContaining('Block 1 write failed'), 'error')
    )
  })

  it('shows a failed rename in its popover while that is open', async () => {
    await mount([comment('c1', `see [[${BETA}]]`)], {
      renameEntity: vi.fn(async () => {
        throw new Error('Name taken')
      }),
    })
    rows()[0].querySelector<HTMLElement>(`[aria-label="Rename T-2"]`)!.click()
    const popover = document.querySelector<HTMLElement>('.latm-rename-popover')!
    button('Save', popover)!.click()
    await vi.waitFor(() => expect(popover.textContent).toContain('Name taken'))
    expect(ctx.showToast).not.toHaveBeenCalled()
  })

  it('closes a rename popover opened from a Task pill when destroyed', async () => {
    await mount([comment('c1', `see [[${BETA}]]`)], { renameEntity: vi.fn(async () => {}) })
    rows()[0].querySelector<HTMLElement>(`[aria-label="Rename T-2"]`)!.click()
    expect(isPopoverOpen(POPOVER_KEYS.rename)).toBe(true)
    thread.destroy()
    expect(isPopoverOpen(POPOVER_KEYS.rename)).toBe(false)
  })

  it('keeps its events from the surrounding UI', async () => {
    await mount([comment('c1', 'one')])
    const seen = vi.fn()
    const types = ['mousedown', 'mouseup', 'click', 'keydown', 'keyup', 'input', 'paste']
    types.forEach((t) => document.body.addEventListener(t, seen))
    const targets = [composer(), edit(rows()[0]), button('Save')!]
    for (const target of targets) {
      types.forEach((t) => target.dispatchEvent(new Event(t, { bubbles: true, cancelable: true })))
    }
    types.forEach((t) => document.body.removeEventListener(t, seen))
    expect(seen).not.toHaveBeenCalled()
  })

  it('handleEscape closes one layer at a time and then leaves Esc to the host', async () => {
    await mount([comment('c1', 'one')], {
      searchPages: vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }]),
    })
    edit(rows()[0])
    type(composer(), '[[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))
    expect(thread.handleEscape()).toBe(true)
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
    expect(editor()).not.toBeNull()
    expect(thread.handleEscape()).toBe(true)
    expect(editor()).toBeNull()
    expect(thread.handleEscape()).toBe(false)
    expect(composer().value).toBe('[[ja')
  })

  it('releases every listener and open suggestion list on destroy', async () => {
    const added = vi.spyOn(document, 'addEventListener')
    const removed = vi.spyOn(document, 'removeEventListener')
    const searchPages = vi.fn(async () => [{ name: 'Jane Doe', isJournal: false }])
    await mount([comment('c1', 'one')], { searchPages })
    type(edit(rows()[0]), '[[ja')
    await vi.waitFor(() => expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(true))

    const { el } = thread
    thread.destroy()
    expect(el.isConnected).toBe(false)
    expect(isPopoverOpen(POPOVER_KEYS.pageAutocomplete)).toBe(false)
    expect(document.querySelector('.latm-page-ac')).toBeNull()
    expect(removed.mock.calls.length).toBe(added.mock.calls.length)
    await changeOutside(() => fake.Editor.updateBlock('c1', content('changed')))
    expect(el.textContent).not.toContain('changed')
  })
})
