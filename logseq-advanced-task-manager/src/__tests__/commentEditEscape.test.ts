/** `Escape` for an open comment edit wherever focus is (T-21296), and its order among other layers. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EntityMutations } from '../data/mutations'
import { bindCommentEditEscape } from '../ui/commentEditEscape'
import { createCommentThread, type CommentThread } from '../ui/commentThread'
import { bindHubSearchEscape } from '../ui/hubSearchEscape'
import { HUB_SEARCH_INPUT_ATTR, SelectionController } from '../ui/selectionController'
import { comment, commentsBox, findButton, press, type } from './helpers/commentHarness'
import { createMockMutations, createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'

const blur = () => (document.activeElement as HTMLElement | null)?.blur()
const pressEscape = (init: KeyboardEventInit = {}) => press(document.activeElement ?? document.body, 'Escape', init)

describe('comment edit Escape (T-21296)', () => {
  let thread: CommentThread
  let editComment: ReturnType<typeof vi.fn<EntityMutations['editComment']>>
  const cleanups: Array<() => void> = []

  beforeEach(() => {
    document.body.innerHTML = ''
    const task = createTaskRecord({ numericId: 1, title: 'Alpha', status: 'TODO', uuid: 'task-1' })
    const store = createMockStore({ tasks: [task] })
    store.setLocalComments('task-1', [commentsBox('box', [comment('c1', 'one'), comment('c2', 'two')])])
    editComment = vi.fn<EntityMutations['editComment']>()
    const ctx = createMockUiContext({ store, mutations: createMockMutations({ editComment }) })
    thread = createCommentThread(ctx, task)
    document.body.appendChild(thread.el)
  })

  afterEach(() => {
    cleanups.splice(0).forEach((fn) => fn())
    thread.destroy()
    document.body.innerHTML = ''
  })

  const rows = () => [...thread.el.querySelectorAll<HTMLElement>('[role="listitem"]')]
  const editor = (i = 0) => rows()[i].querySelector('textarea')
  const button = (label: string) => findButton(label, thread.el)!
  function openEdit(i = 0): HTMLTextAreaElement {
    findButton('Edit comment', rows()[i])!.click()
    type(editor(i)!, 'draft')
    return editor(i)!
  }

  /** A selected row outside the thread. */
  function selectRow(): Set<string> {
    const rootEl = document.body.appendChild(document.createElement('div'))
    const selected = new Set(['a'])
    const selection = new SelectionController({
      doc: document,
      rootEl,
      selected,
      anchor: { current: null },
      selectedClass: 'selected',
      itemSelector: '.row',
      rowClickSelect: false,
      dismissOnOutsideClick: false,
      sweepHitTest: 'rows',
      onChange: () => {},
    })
    selection.sync()
    cleanups.push(() => selection.destroy())
    return selected
  }

  it.each(['Save', 'Cancel'])('dismisses the edit with focus on %s, keeping the key from Logseq', (label) => {
    openEdit()
    button(label).focus()
    const seen = vi.fn()
    document.body.addEventListener('keydown', seen)
    expect(pressEscape().defaultPrevented).toBe(true)
    document.body.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
    expect(editor()).toBeNull()
    expect(document.activeElement).toBe(findButton('Edit comment', rows()[0]))
    expect(rows()[0].querySelector('.latm-comment-body')!.textContent).toBe('one')
    expect(editComment).not.toHaveBeenCalled()
  })

  it('dismisses the edit without focus, keeping the key from Logseq, and then leaves Escape alone', () => {
    openEdit()
    blur()
    const seen = vi.fn()
    document.body.addEventListener('keydown', seen)
    expect(pressEscape().defaultPrevented).toBe(true)
    document.body.removeEventListener('keydown', seen)
    expect(seen).not.toHaveBeenCalled()
    expect(editor()).toBeNull()
    expect(document.activeElement).toBe(document.body)
    expect(pressEscape().defaultPrevented).toBe(false)
  })

  it('dismisses one of several edits per press: the focused one, else the last', () => {
    openEdit(0)
    openEdit(1)
    findButton('Save', rows()[0])!.focus()
    pressEscape()
    expect([editor(0), editor(1)?.value]).toEqual([null, 'draft'])
    openEdit(0)
    blur()
    pressEscape()
    expect([editor(0)?.value, editor(1)]).toEqual(['draft', null])
  })

  it('ignores a held key and an input method', () => {
    openEdit()
    blur()
    pressEscape({ repeat: true })
    pressEscape({ isComposing: true })
    expect(editor()).not.toBeNull()
  })

  it.each([
    ['another text field', '<input type="text">'],
    ["Logseq's block editor", '<div class="editor-wrapper"><textarea></textarea></div>'],
  ])('stays open for Escape in %s', (_name, html) => {
    openEdit()
    const other = document.body.appendChild(document.createElement('div'))
    other.innerHTML = html
    other.querySelector<HTMLElement>('input, textarea')!.focus()
    expect(pressEscape().defaultPrevented).toBe(false)
    expect(editor()).not.toBeNull()
  })

  it.each([
    ['the text field', 'before'],
    ['the text field', 'after'],
    ['Save', 'before'],
    ['Save', 'after'],
  ])('keeps a row selection when dismissed from %s (selected %s the edit opened)', (where, when) => {
    let selected = when === 'before' ? selectRow() : null
    const input = openEdit()
    selected ??= selectRow()
    if (where === 'Save') button('Save').focus()
    else input.focus()
    pressEscape()
    expect(editor()).toBeNull()
    expect(selected.size).toBe(1)
    blur()
    pressEscape()
    expect(selected.size).toBe(0)
  })

  it.each([true, false])('clears a row selection first without focus (selected before the edit: %s)', (before) => {
    let selected = before ? selectRow() : null
    openEdit()
    selected ??= selectRow()
    blur()
    pressEscape()
    expect(selected.size).toBe(0)
    expect(editor()).not.toBeNull()
    pressEscape()
    expect(editor()).toBeNull()
  })

  it("leaves Escape to Logseq's block selection first without focus", () => {
    openEdit()
    const block = document.body.appendChild(document.createElement('div'))
    block.className = 'ls-block selected'
    blur()
    expect(pressEscape().defaultPrevented).toBe(false)
    expect(editor()).not.toBeNull()
    block.classList.remove('selected')
    pressEscape()
    expect(editor()).toBeNull()
  })

  it('goes after a focused search', () => {
    // Bound first, so that it sees the key before the search does.
    openEdit()
    const searchEl = document.body.appendChild(document.createElement('input'))
    searchEl.setAttribute(HUB_SEARCH_INPUT_ATTR, '')
    const clear = vi.fn(() => searchEl.blur())
    cleanups.push(bindHubSearchEscape(document, { owner: searchEl, searchEl, isActive: () => true, clear }))
    searchEl.focus()
    pressEscape()
    expect(clear).toHaveBeenCalledTimes(1)
    expect(editor()).not.toBeNull()
    pressEscape()
    expect(editor()).toBeNull()
  })

  it.each([true, false])('goes before an unfocused search (bound before the edit: %s)', (before) => {
    const clear = vi.fn()
    const searchEl = document.body.appendChild(document.createElement('div'))
    const bind = () =>
      cleanups.push(bindHubSearchEscape(document, { owner: searchEl, searchEl, isActive: () => true, clear }))
    if (before) bind()
    openEdit()
    if (!before) bind()
    blur()
    pressEscape()
    expect(editor()).toBeNull()
    expect(clear).not.toHaveBeenCalled()
    pressEscape()
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('leaves Escape to a search while the edit is in a collapsed section', () => {
    const cancel = vi.fn()
    const form = document.createElement('div')
    form.className = 'latm-comment-edit'
    const section = document.body.appendChild(document.createElement('div'))
    section.hidden = true
    section.appendChild(form)
    cleanups.push(bindCommentEditEscape(document, form, cancel))
    expect(pressEscape().defaultPrevented).toBe(false)
    section.hidden = false
    pressEscape()
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
