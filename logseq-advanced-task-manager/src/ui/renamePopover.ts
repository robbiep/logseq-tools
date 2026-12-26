import {
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import type { PageSearchResult } from '../model/pageIndex'
import type { EntityType } from '../model/types'
import { PageAutocompleteController } from './pageAutocomplete'
import { anchorPopover } from './popoverFollow'
import { stopEvents, type AnchorRect } from './popoverPosition'
import { closePopover, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export interface RenamePopoverOptions {
  entityType: EntityType
  ticketId: string
  currentTitle: string
  searchPages?: (query: string) => Promise<PageSearchResult[]>
  onSave: (newTitle: string) => Promise<void> | void
  /** `onSave` failed after the popover closed, so the error can't be shown in it. */
  onFailedAfterClose?: (err: unknown) => void
  onClose?: () => void
}

export function closeActiveRenamePopover(): void {
  closePopover(POPOVER_KEYS.rename)
}

export function openRenamePopover(
  doc: Document,
  anchor: AnchorRect,
  opts: RenamePopoverOptions
): () => void {
  closeActiveRenamePopover()

  const pop = doc.createElement('div')
  pop.className = 'latm-popover latm-rename-popover forbid-edit'
  pop.setAttribute('data-latm-mount', 'rename-popover')
  pop.setAttribute('role', 'dialog')
  pop.setAttribute(
    'aria-label',
    `Rename ${opts.entityType === 'task' ? 'task' : 'project'} ${opts.ticketId}`
  )

  stopEvents(pop, ['mousedown', 'mouseup', 'click'])

  const header = doc.createElement('div')
  header.className = 'latm-popover-header'
  header.textContent = `Rename ${opts.ticketId}`

  const body = doc.createElement('div')
  body.className = 'latm-rename-popover-body'

  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-input forbid-edit'
  input.value = opts.currentTitle
  input.placeholder = opts.entityType === 'task' ? 'Task title' : 'Project title'
  stopEvents(input, ['mousedown', 'mouseup', 'click'])

  const errorEl = doc.createElement('div')
  errorEl.className = 'latm-rename-error'
  errorEl.hidden = true

  const actions = doc.createElement('div')
  actions.className = 'latm-popover-actions'

  const cancelBtn = doc.createElement('button')
  cancelBtn.type = 'button'
  cancelBtn.className = 'latm-btn forbid-edit'
  cancelBtn.textContent = 'Cancel'

  const saveBtn = doc.createElement('button')
  saveBtn.type = 'button'
  saveBtn.className = 'latm-btn latm-btn-primary forbid-edit'
  saveBtn.textContent = 'Save'

  actions.append(cancelBtn, saveBtn)
  body.append(input, errorEl, actions)
  pop.append(header, body)

  let closed = false
  let saving = false

  const pageAc = opts.searchPages
    ? new PageAutocompleteController({
        doc,
        input,
        searchPages: opts.searchPages,
      })
    : null

  let unregisterPopover = (): void => {}
  let stopFollowing = (): void => {}
  const close = () => {
    if (closed) return
    closed = true
    pageAc?.destroy()
    doc.removeEventListener('mousedown', onOutside, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    stopFollowing()
    pop.remove()
    unregisterPopover()
    opts.onClose?.()
  }

  const submit = async () => {
    if (closed || saving) return
    const { sanitized } = sanitizeTitleForPageName(input.value)
    if (!sanitized) {
      errorEl.textContent = 'Title cannot be empty.'
      errorEl.hidden = false
      input.focus()
      return
    }
    if (hasUnclosedWikiLink(input.value)) {
      // Don't let sanitization silently strip the `[[`; keep the popover open.
      errorEl.textContent = UNCLOSED_WIKILINK_WARNING_MESSAGE
      errorEl.hidden = false
      input.focus()
      return
    }
    saving = true
    saveBtn.disabled = true
    errorEl.hidden = true
    try {
      await opts.onSave(input.value)
      close()
    } catch (err) {
      if (closed) {
        opts.onFailedAfterClose?.(err)
        return
      }
      saving = false
      saveBtn.disabled = false
      errorEl.textContent = err instanceof Error ? err.message : 'Failed to rename.'
      errorEl.hidden = false
    }
  }

  cancelBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  cancelBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    close()
  })

  saveBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  saveBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    void submit()
  })

  input.addEventListener('input', () => {
    if (!errorEl.hidden) {
      errorEl.hidden = true
    }
  })

  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    // Enter and Esc then belong to the input method.
    if (e.isComposing) return
    if (pageAc?.handleKeyDown(e)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      void submit()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })

  const onOutside = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    if (target?.closest?.('.latm-page-ac')) return
    if (!pop.contains(e.target as Node)) {
      close()
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (closed || e.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (pageAc?.isOpen()) {
        pageAc.close()
        return
      }
      close()
    }
  }

  pop.style.visibility = 'hidden'
  pop.style.left = '0px'
  pop.style.top = '0px'
  doc.body.appendChild(pop)
  stopFollowing = anchorPopover(doc, pop, anchor, { key: POPOVER_KEYS.rename }).destroy
  pop.style.visibility = 'visible'

  unregisterPopover = registerActivePopover(POPOVER_KEYS.rename, close, { doc, anchor: anchor.el })
  doc.addEventListener('keydown', onKeyDown, true)
  setTimeout(() => {
    if (!closed) {
      doc.addEventListener('mousedown', onOutside, true)
      try {
        input.focus({ preventScroll: true })
        input.select()
      } catch {
        // Ignore cross-realm focus errors
      }
    }
  }, 0)

  return close
}
