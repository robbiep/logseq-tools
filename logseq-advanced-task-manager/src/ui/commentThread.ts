/**
 * The comments of one Task/Project, with a composer below them (T-21183.3). Shared by the entity
 * page section and the Hub popover, which mount `el` inside their own `[data-latm-mount]`
 * container and call `destroy()` when they remove it.
 *
 * The thread subscribes to the store itself. An update patches the rows that changed, by comment
 * uuid; the composer and open edits are never rebuilt, so a sync, an undo or a change to another
 * page can't take away the user's text or caret. Hosts must likewise keep `el` mounted across
 * their own re-renders.
 *
 * `createCommentRow` also draws the single comments in Linked References (`host/referenceComments.ts`).
 */
import { sameUuid } from '../data/uuid'
import type { CommentRecord } from '../model/comments'
import { formatShortTimestampDisplay } from '../model/dates'
import type { EntityRecord } from '../model/types'
import { showFailureToast } from '../reportFailure'
import { refreshCommentBodyPills, renderCommentBody } from './commentBody'
import type { UiContext } from './context'
import { createUiIcon, type UiIconName } from './icons'
import { PageAutocompleteController } from './pageAutocomplete'
import { closePopoversAnchoredIn } from './popoverManager'
import { stopEvents, stopTypingEvents } from './popoverPosition'

/**
 * Sent comments whose write failed after their thread was closed, by `entityKey`: the entity's next
 * thread starts with the text in its composer. In memory only.
 */
const failedComments = new Map<string, string>()

/** Not the ticket ID: two pages can hold the same one until the user resolves the conflict. */
export const entityKey = (entity: EntityRecord): string => entity.uuid ?? entity.lowerName

export interface CommentThread {
  el: HTMLElement
  focusComposer: () => void
  /** The entity as cached now, e.g. renamed; `null` when its page is gone. */
  currentEntity: () => EntityRecord | null
  /**
   * `Esc` for a host popover that listens on the document (and so sees the key first): closes the
   * page autocomplete, else cancels an open edit or delete confirmation. `false` when there was
   * nothing to close, so the host may close itself.
   */
  handleEscape: () => boolean
  destroy: () => void
}

export function createCommentThread(ctx: UiContext, entity: EntityRecord): CommentThread {
  const { doc, store } = ctx
  let destroyed = false

  const el = doc.createElement('div')
  el.className = 'latm-comment-thread forbid-edit'
  // Keep clicks, typing and clipboard events from Logseq's outliner and shortcuts.
  stopEvents(el, ['mousedown', 'mouseup', 'click', 'dblclick', 'copy', 'cut', 'paste'])
  stopTypingEvents(el)

  const list = doc.createElement('div')
  list.className = 'latm-comment-list'
  list.setAttribute('role', 'list')
  list.setAttribute('aria-label', 'Comments')

  const status = doc.createElement('div')
  status.className = 'latm-comment-status'
  status.setAttribute('role', 'status')

  /** The entity as last seen in the store. */
  let known = entity
  /**
   * The entity as cached now: renamed (same uuid), or re-indexed (same name, new uuid). `null` when
   * its page is gone. Its last record must not be used then: mutations resolve an unknown name by
   * ticket ID, so they could write to another page holding the same one.
   */
  const currentEntity = (): EntityRecord | null => {
    let live = store.getEntityByUuid(known.uuid)
    if (!live) {
      const named = store.getLiveEntity(known.originalName)
      live = named?.lowerName === known.lowerName ? named : null
    }
    if (live) known = live
    return live
  }
  /** The page to write to. Throws when it is gone, so the write fails and the text is kept. */
  const pageName = (): string => {
    const live = currentEntity()
    if (!live) throw new Error('This page no longer exists.')
    return live.originalName
  }

  // ---------- Comment list ----------

  /** In display order. */
  let rows: CommentRow[] = []
  let shown: readonly CommentRecord[] | null = null
  let loading = false

  const showStatus = (kind: 'none' | 'loading' | 'empty' | 'error') => {
    if (status.dataset.state === kind) return
    status.dataset.state = kind
    status.hidden = kind === 'none'
    status.textContent =
      kind === 'loading' ? 'Loading comments…' : kind === 'empty' ? 'No comments yet' : ''
    if (kind !== 'error') return
    status.append(
      'Could not load comments.',
      createButton(doc, { label: 'Retry', className: 'latm-btn latm-btn-sm', onClick: refresh })
    )
  }

  const removeRow = (row: CommentRow) => {
    const hadFocus = row.el.contains(doc.activeElement)
    rows = rows.filter((other) => other !== row)
    row.destroy()
    row.el.remove()
    if (hadFocus) composer.field.focus()
  }

  /** Removes a row that no list update will: its comment was already gone, or was just deleted. */
  const closeRow = (row: CommentRow) => {
    removeRow(row)
    if (rows.length === 0) showStatus('empty')
  }

  const showComments = (comments: readonly CommentRecord[]) => {
    shown = comments
    const previous = rows
    const unmatched = new Set(previous)
    const take = (match: (row: CommentRow) => boolean): CommentRow | undefined => {
      for (const row of unmatched) {
        if (!match(row)) continue
        unmatched.delete(row)
        return row
      }
      return undefined
    }
    const matched = comments.map((comment) => take((row) => sameUuid(row.comment.uuid, comment.uuid)))
    const next = comments.map((comment, i) => {
      // A re-index gives blocks new uuids: an open edit moves on to the same comment's new one.
      const row =
        matched[i] ??
        take(
          ({ comment: old, isOpen }) =>
            isOpen() && old.createdAt === comment.createdAt && old.body === comment.body
        )
      row?.update(comment)
      return row ?? createCommentRow(ctx, comment, { pageName, remove: closeRow })
    })

    // Deleted elsewhere. An open edit stays where it was, so its text isn't lost.
    for (const row of unmatched) {
      if (row.markDeleted()) {
        const before = previous.slice(0, previous.indexOf(row)).reverse().find((r) => next.includes(r))
        next.splice(before ? next.indexOf(before) + 1 : 0, 0, row)
      } else {
        removeRow(row)
      }
    }

    rows = next
    const focused = doc.activeElement as HTMLElement | null
    let at = list.firstChild
    for (const row of rows) {
      if (row.el === at) at = at.nextSibling
      else list.insertBefore(row.el, at)
    }
    // Moving a row (comments reordered by hand) blurs a field in it.
    if (focused && focused !== doc.activeElement && el.contains(focused)) {
      focused.focus({ preventScroll: true })
    }
    showStatus(rows.length === 0 ? 'empty' : 'none')
  }

  /** Shows the cached comments, or loads them (again, when the store dropped them). */
  function refresh(): void {
    if (destroyed) return
    const live = currentEntity()
    if (!live) {
      // The page is gone (or not cached yet). What is on screen stays.
      if (!shown) showStatus('error')
      return
    }
    const cached = store.getCachedComments(live)
    if (cached) {
      showComments(cached)
      return
    }
    if (loading) return
    loading = true
    // While reloading, what is already on screen stays.
    if (!shown) showStatus('loading')
    store
      .loadComments(live.originalName)
      .then(() => {
        loading = false
        if (destroyed) return
        const now = currentEntity()
        const loaded = now && store.getCachedComments(now)
        if (loaded) showComments(loaded)
        // Re-indexed while loading: these were the old page's. A page Logseq gave no uuid has nothing
        // to read until a store update brings one; reading again at once would never end.
        else if (now?.uuid && !sameUuid(now.uuid, live.uuid)) refresh()
        // Not cached: Logseq is still indexing the page. The next store update tries again, but
        // none may come, so offer a retry.
        else if (!shown) showStatus(now?.commentCount === 0 ? 'empty' : 'error')
      })
      .catch((err: unknown) => {
        loading = false
        console.error('[logseq-advanced-task-manager] could not load comments:', err)
        if (!destroyed && !shown) showStatus('error')
      })
  }

  // ---------- Composer ----------

  const composer = createComposer(ctx, failedComments.get(entityKey(entity)) ?? '', async (body) => {
    try {
      await ctx.mutations.addComment(pageName(), body)
    } catch (err) {
      if (destroyed) {
        const key = entityKey(known)
        const earlier = failedComments.get(key)
        failedComments.set(key, earlier ? `${earlier}\n${body}` : body)
      }
      throw err
    }
    if (destroyed) return
    refresh()
    list.scrollTop = list.scrollHeight
  })
  failedComments.delete(entityKey(entity))

  el.append(status, list, composer.el)
  refresh()
  const unsubscribe = store.subscribe(refresh)

  return {
    el,
    focusComposer: () => composer.field.focus(),
    currentEntity,
    handleEscape: () => {
      if (composer.field.closeAutocomplete()) return true
      const open = rows.filter((row) => row.isOpen())
      const row = open.find((r) => r.el.contains(doc.activeElement)) ?? open.at(-1)
      row?.handleEscape()
      return row !== undefined
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      unsubscribe()
      composer.field.destroy()
      rows.forEach((row) => row.destroy())
      rows = []
      el.remove()
    },
  }
}

// ---------- One comment ----------

export interface CommentRow {
  el: HTMLElement
  comment: CommentRecord
  /** Shows `comment`. An open edit keeps its text and shows the new body once it is cancelled. */
  update: (comment: CommentRecord) => void
  /** The comment is gone from the page. Returns whether the row must stay for its open edit. */
  markDeleted: () => boolean
  /** Whether it is being edited or asks to confirm its deletion. */
  isOpen: () => boolean
  handleEscape: () => void
  destroy: () => void
}

/**
 * One comment with its edit and delete actions. `host.pageName` is the page to write to (it throws
 * when that is gone) and `host.remove` takes the row away once its comment is. With `singleLine` the
 * text, times and actions share one line, in that order.
 */
export function createCommentRow(
  ctx: UiContext,
  initial: CommentRecord,
  host: { pageName: () => string; remove: (row: CommentRow) => void; singleLine?: boolean }
): CommentRow {
  const { doc, store } = ctx
  let mode: 'view' | 'edit' | 'confirm-delete' = 'view'
  let busy = false
  let deleted = false
  let destroyed = false
  let edit: { field: CommentField; saveBtn: HTMLButtonElement; note: HTMLElement } | null = null

  const el = doc.createElement('div')
  el.className = 'latm-comment'
  if (host.singleLine) {
    el.setAttribute('role', 'group')
    el.setAttribute('aria-label', 'Comment')
  } else {
    el.setAttribute('role', 'listitem')
  }

  const created = doc.createElement('span')
  created.className = 'latm-comment-time latm-tabular-nums'
  const edited = doc.createElement('span')
  edited.className = 'latm-comment-edited'
  edited.textContent = '(edited)'

  const editBtn = createButton(doc, {
    label: 'Edit comment',
    icon: 'pencil',
    className: 'latm-icon-btn latm-comment-action',
    onClick: () => openEdit(),
  })
  const deleteBtn = createButton(doc, {
    label: 'Delete comment',
    icon: 'trash',
    className: 'latm-icon-btn latm-comment-action',
    onClick: () => {
      setMode('confirm-delete')
      // Not Delete: a second Enter must not confirm by accident.
      cancelDeleteBtn.focus({ preventScroll: true })
    },
  })
  const actions = doc.createElement('span')
  actions.className = 'latm-comment-actions'
  actions.append(editBtn, deleteBtn)

  const confirmDeleteBtn = createButton(doc, {
    label: 'Delete',
    className: 'latm-btn latm-btn-sm latm-btn-danger',
    onClick: () => void confirmDelete(),
  })
  const cancelDeleteBtn = createButton(doc, {
    label: 'Cancel',
    className: 'latm-btn latm-btn-sm',
    onClick: () => cancel(),
  })
  const confirm = doc.createElement('span')
  confirm.className = 'latm-comment-confirm'
  confirm.setAttribute('role', 'group')
  confirm.setAttribute('aria-label', 'Delete this comment?')
  confirm.append(confirmDeleteBtn, cancelDeleteBtn)
  confirm.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    cancel()
  })

  const head = doc.createElement('div')
  head.className = 'latm-comment-head'
  head.append(created, edited, actions, confirm)
  const renderBody = (body: string) => renderCommentBody(ctx, body, { singleLine: host.singleLine })
  let bodyEl = renderBody(initial.body)
  if (host.singleLine) el.append(bodyEl, head)
  else el.append(head, bodyEl)

  const setMode = (next: typeof mode) => {
    mode = next
    el.dataset.mode = mode
    actions.hidden = mode !== 'view'
    confirm.hidden = mode !== 'confirm-delete'
    bodyEl.hidden = mode === 'edit'
    if (mode === 'edit') closePopoversAnchoredIn(bodyEl)
  }

  const drawTimes = () => {
    const { createdAt, editedAt } = row.comment
    setText(created, formatShortTimestampDisplay(createdAt, undefined, store.dateFormat))
    setTitle(created, createdAt ?? '')
    edited.hidden = !editedAt || editedAt === createdAt
    setTitle(edited, editedAt ? `Edited ${editedAt}` : '')
  }

  const closeEdit = () => {
    edit?.field.destroy()
    edit?.field.el.parentElement?.remove()
    edit = null
  }

  /** Back to the plain comment, dropping an open edit's text. */
  const cancel = () => {
    if (busy || mode === 'view') return
    const from = mode
    const hadFocus = el.contains(doc.activeElement)
    if (deleted) {
      host.remove(row)
      return
    }
    closeEdit()
    setMode('view')
    if (hadFocus) (from === 'edit' ? editBtn : deleteBtn).focus({ preventScroll: true })
  }

  const syncEdit = () => {
    if (!edit) return
    edit.saveBtn.disabled = deleted || !edit.field.input.value.trim()
    setBusyButton(edit.saveBtn, busy)
    edit.field.input.readOnly = busy
    edit.note.hidden = !deleted
  }

  const openEdit = () => {
    const field = createCommentField(ctx, {
      label: 'Edit comment',
      value: row.comment.body,
      onInput: syncEdit,
      onSubmit: () => void save(),
      onEscape: cancel,
    })
    const before = field.input.value

    const save = async () => {
      if (busy || deleted || !field.input.value.trim()) return
      // Nothing typed: don't write an old body over one that changed meanwhile.
      if (field.input.value === before) {
        cancel()
        return
      }
      busy = true
      field.closeAutocomplete()
      syncEdit()
      try {
        await ctx.mutations.editComment(host.pageName(), row.comment.uuid, field.input.value)
        busy = false
        if (!destroyed) cancel()
      } catch (err) {
        busy = false
        syncEdit()
        showFailureToast(ctx, err, 'Could not save comment')
      }
    }

    const saveBtn = createButton(doc, {
      label: 'Save',
      className: 'latm-btn latm-btn-sm latm-btn-primary',
      onClick: () => void save(),
    })
    const cancelBtn = createButton(doc, {
      label: 'Cancel',
      className: 'latm-btn latm-btn-sm',
      onClick: cancel,
    })
    const note = doc.createElement('span')
    note.className = 'latm-comment-note'
    note.setAttribute('role', 'status')
    note.textContent = 'This comment was deleted. Copy your text to keep it.'
    const buttons = doc.createElement('div')
    buttons.className = 'latm-comment-edit-actions'
    buttons.append(note, cancelBtn, saveBtn)

    const form = doc.createElement('div')
    form.className = 'latm-comment-edit'
    form.append(field.el, buttons)
    edit = { field, saveBtn, note }
    syncEdit()
    setMode('edit')
    el.appendChild(form)
    field.focus()
  }

  const confirmDelete = async () => {
    if (busy) return
    const setBusy = (next: boolean) => {
      busy = next
      setBusyButton(confirmDeleteBtn, next)
      setBusyButton(cancelDeleteBtn, next)
    }
    setBusy(true)
    try {
      await ctx.mutations.deleteComment(host.pageName(), row.comment.uuid)
      // Usually the store update already removed it.
      if (!destroyed) host.remove(row)
    } catch (err) {
      setBusy(false)
      showFailureToast(ctx, err, 'Could not delete comment')
    }
  }

  const row: CommentRow = {
    el,
    comment: initial,
    update: (comment) => {
      const bodyChanged = comment.body !== row.comment.body
      row.comment = comment
      deleted = false
      syncEdit()
      drawTimes()
      if (!bodyChanged) {
        refreshCommentBodyPills(ctx, bodyEl)
        return
      }
      closePopoversAnchoredIn(bodyEl)
      const next = renderBody(comment.body)
      next.hidden = bodyEl.hidden
      bodyEl.replaceWith(next)
      bodyEl = next
    },
    markDeleted: () => {
      if (mode !== 'edit') return false
      deleted = true
      syncEdit()
      return true
    },
    isOpen: () => mode !== 'view',
    handleEscape: () => {
      if (!edit?.field.closeAutocomplete()) cancel()
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      closePopoversAnchoredIn(el)
      closeEdit()
    },
  }
  setMode('view')
  drawTimes()
  return row
}

// ---------- Composer ----------

/** Starts with `value`. `add` saves the comment; when it rejects, the text stays for another try. */
function createComposer(
  ctx: UiContext,
  value: string,
  add: (body: string) => Promise<void>
): { el: HTMLElement; field: CommentField } {
  const { doc } = ctx
  let busy = false

  const sync = () => {
    submitBtn.disabled = !field.input.value.trim()
    setBusyButton(submitBtn, busy)
    field.input.readOnly = busy
  }
  const submit = async () => {
    if (busy || !field.input.value.trim()) return
    busy = true
    field.closeAutocomplete()
    sync()
    try {
      await add(field.input.value)
      // The emptied composer disables the button, which would drop its focus.
      if (doc.activeElement === submitBtn) field.focus()
      field.setValue('')
    } catch (err) {
      showFailureToast(ctx, err, 'Could not add comment')
    }
    busy = false
    sync()
  }

  const field = createCommentField(ctx, {
    label: 'Add a comment',
    placeholder: 'Add a comment…',
    value,
    onInput: sync,
    onSubmit: () => void submit(),
  })
  const submitBtn = createButton(doc, {
    label: 'Send comment',
    icon: 'arrowUp',
    className: 'latm-btn latm-btn-primary latm-comment-submit',
    onClick: () => void submit(),
  })
  const el = doc.createElement('div')
  el.className = 'latm-comment-composer'
  el.append(field.el, submitBtn)
  sync()
  return { el, field }
}

// ---------- Shared parts ----------

interface CommentField {
  el: HTMLElement
  input: HTMLTextAreaElement
  setValue: (value: string) => void
  /** Focuses the field with the caret at the end of its text. */
  focus: () => void
  /** Closes it, also when its search is still running. Returns whether it was open. */
  closeAutocomplete: () => boolean
  destroy: () => void
}

/**
 * A textarea with `[[Page]]` autocomplete, as tall as its text: `Enter` submits and `Shift+Enter`
 * starts a new line. CSS does the sizing, like the title editor's: `.latm-comment-field::after`
 * repeats the text from `data-latm-comment-text` in the same grid cell.
 */
function createCommentField(
  ctx: UiContext,
  opts: {
    label: string
    placeholder?: string
    value: string
    onInput: () => void
    onSubmit: () => void
    onEscape?: () => void
  }
): CommentField {
  const { doc } = ctx
  const el = doc.createElement('div')
  el.className = 'latm-comment-field'
  const input = doc.createElement('textarea')
  input.className = 'latm-comment-input forbid-edit'
  input.rows = 1
  input.value = opts.value
  input.placeholder = opts.placeholder ?? ''
  input.setAttribute('aria-label', opts.label)
  el.appendChild(input)

  const syncSize = () => el.setAttribute('data-latm-comment-text', input.value)
  const onChange = () => {
    syncSize()
    opts.onInput()
  }
  input.addEventListener('input', onChange)
  syncSize()

  const autocomplete = ctx.searchPages
    ? new PageAutocompleteController({ doc, input, searchPages: ctx.searchPages, onApplied: onChange })
    : null

  input.addEventListener('keydown', (e) => {
    // Enter and Esc then belong to the input method (e.g. picking a Japanese conversion).
    if (e.isComposing) return
    if (e.key === 'Enter' && e.shiftKey) {
      // Always a new line, never the highlighted suggestion.
      autocomplete?.close()
      return
    }
    if (autocomplete?.handleKeyDown(e)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      opts.onSubmit()
    } else if (e.key === 'Escape' && opts.onEscape) {
      e.preventDefault()
      opts.onEscape()
    }
  })

  return {
    el,
    input,
    setValue: (value) => {
      input.value = value
      onChange()
    },
    focus: () => {
      input.focus({ preventScroll: true })
      input.setSelectionRange(input.value.length, input.value.length)
    },
    closeAutocomplete: () => {
      const wasOpen = autocomplete?.isOpen() ?? false
      autocomplete?.close()
      return wasOpen
    },
    destroy: () => autocomplete?.destroy(),
  }
}

/** A button showing `icon` (with `label` as its name and tooltip), or else `label` itself. */
function createButton(
  doc: Document,
  opts: { label: string; icon?: UiIconName; className: string; onClick: () => void }
): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = `${opts.className} forbid-edit`
  if (opts.icon) {
    btn.appendChild(createUiIcon(doc, opts.icon, 14))
    btn.setAttribute('aria-label', opts.label)
    btn.title = opts.label
  } else {
    btn.textContent = opts.label
  }
  // Keeps the caret in a text field while its Save / Send button is clicked.
  btn.addEventListener('mousedown', (e) => e.preventDefault())
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    opts.onClick()
  })
  return btn
}

/**
 * Marks a button unavailable while a write runs; its handler ignores clicks meanwhile. Not
 * `disabled`: that drops keyboard focus to the page body, so keys would reach Logseq's shortcuts.
 */
function setBusyButton(btn: HTMLButtonElement, busy: boolean): void {
  if (busy) btn.setAttribute('aria-disabled', 'true')
  else btn.removeAttribute('aria-disabled')
}

/** Writes only on change: Logseq's DOM is watched, and unchanged rows must not cause mutations. */
function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text
}

function setTitle(el: HTMLElement, title: string): void {
  if (el.title !== title) el.title = title
}
