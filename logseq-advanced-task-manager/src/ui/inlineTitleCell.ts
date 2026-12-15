import {
  formatRenameNotification,
  hasUnclosedWikiLink,
  sanitizeTitleForPageName,
  UNCLOSED_WIKILINK_CANCEL_MESSAGE,
  UNCLOSED_WIKILINK_WARNING_MESSAGE,
} from '../model/naming'
import type { EntityType } from '../model/types'
import type { UiContext } from './context'
import { asHostElement } from './dom'
import { createUiIcon } from './icons'
import { PageAutocompleteController } from './pageAutocomplete'
import { stopEvents } from './popoverPosition'
import { appendRichTitle } from './richTitle'
import { beginTitleEdit } from './titleEditGuard'
import { showErrorMessageToast } from '../reportFailure'

export interface InlineTitleAreaOptions {
  doc: Document
  ctx: UiContext
  entityType: EntityType
  ticketId: string
  originalName: string
  title: string
  titleClassName: string
  rowEl: HTMLElement
  activeControllers?: PageAutocompleteController[]
  /** Disable click-to-rename (title links and the Open button still work). */
  readOnly?: boolean
  onRegisterCleanup?: (fn: () => void) => void
}

/**
 * Renders a Notion-style inline-editable title area that spans the available width:
 * - Clicking anywhere in the area (including trailing whitespace beyond the text)
 *   switches to an inline text input to rename the task/project.
 * - Hovering the row reveals an "Open" pill button at the right end of the text area
 *   to navigate to the detail page (Shift+Click opens in the right sidebar).
 * - Inline `[[Page]]` links inside the title remain directly clickable.
 */
export function createInlineTitleArea(opts: InlineTitleAreaOptions): HTMLDivElement {
  const { doc, ctx, entityType, ticketId, titleClassName, rowEl } = opts
  let currentTitle = opts.title
  let currentOriginalName = opts.originalName
  let editing = false

  const area = doc.createElement('div')
  area.className = 'latm-row-title-area forbid-edit'
  area.setAttribute('data-latm-row-title-area', ticketId)

  const openBtn = doc.createElement('button')
  openBtn.type = 'button'
  openBtn.className = 'latm-row-open-btn forbid-edit'
  openBtn.setAttribute('data-latm-row-open', ticketId)
  openBtn.title = `Open ${entityType} (Shift+Click for right sidebar)`
  openBtn.setAttribute('aria-label', `Open ${ticketId} ${currentTitle}`)
  openBtn.appendChild(createUiIcon(doc, 'openPanel', 12))
  const openLbl = doc.createElement('span')
  openLbl.textContent = 'Open'
  openBtn.appendChild(openLbl)

  openBtn.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  openBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
  })
  openBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    ctx.openPage(currentOriginalName, e.shiftKey)
  })

  const renderDisplay = () => {
    editing = false
    rowEl.classList.remove('latm-row-editing')
    area.classList.remove('latm-row-title-area-editing')
    area.textContent = ''

    const titleEl = doc.createElement('span')
    titleEl.className = titleClassName
    appendRichTitle(doc, titleEl, currentTitle, ctx.openPage)
    openBtn.setAttribute('aria-label', `Open ${ticketId} ${currentTitle}`)

    area.append(titleEl, openBtn)
  }

  const startEdit = () => {
    if (editing) return
    editing = true
    rowEl.classList.add('latm-row-editing')
    area.classList.add('latm-row-title-area-editing')
    area.textContent = ''

    const input = doc.createElement('input')
    input.type = 'text'
    input.className = 'latm-row-title-input forbid-edit'
    input.setAttribute('data-latm-row-title-input', ticketId)
    input.setAttribute('aria-label', `Edit ${entityType} ${ticketId} title`)
    input.value = currentTitle
    stopEvents(input, ['mousedown', 'mouseup', 'click', 'pointerdown'])

    const titleAc = ctx.searchPages
      ? new PageAutocompleteController({
          doc,
          input,
          searchPages: ctx.searchPages,
        })
      : null
    if (titleAc) {
      opts.activeControllers?.push(titleAc)
      opts.onRegisterCleanup?.(() => titleAc.destroy())
    }

    let finished = false
    const endEdit = beginTitleEdit(input)
    const finish = () => {
      finished = true
      endEdit()
    }
    const commit = async (source: 'enter' | 'blur') => {
      if (finished) return
      if (hasUnclosedWikiLink(input.value)) {
        if (source === 'enter') {
          // Explicit commit: keep the edit open so the user can close the link.
          ctx.showToast(UNCLOSED_WIKILINK_WARNING_MESSAGE, 'warning')
          return
        }
        // Blur: never strip the `[[` and rename silently; discard the edit instead.
        finish()
        titleAc?.destroy()
        ctx.showToast(UNCLOSED_WIKILINK_CANCEL_MESSAGE, 'warning')
        renderDisplay()
        return
      }
      finished = true
      titleAc?.destroy()

      const { sanitized } = sanitizeTitleForPageName(input.value)
      if (!sanitized) {
        ctx.showToast('Title cannot be empty.', 'warning')
        renderDisplay()
        endEdit()
        return
      }
      if (sanitized === currentTitle) {
        renderDisplay()
        endEdit()
        return
      }
      const prevTitle = currentTitle
      try {
        const res = await ctx.mutations.renameEntity(currentOriginalName, input.value)
        if (res.renamed) {
          currentTitle = sanitized
          currentOriginalName = res.newPageName
          ctx.showToast(formatRenameNotification(ticketId, prevTitle, sanitized), 'success')
        }
        renderDisplay()
      } catch (err) {
        showErrorMessageToast(ctx, err)
        renderDisplay()
      } finally {
        // End the edit only once the rename settles (DT-4): renders held back while it was open
        // then run once with the renamed record instead of redrawing the old title mid-rename.
        endEdit()
      }
    }

    const cancel = () => {
      if (finished) return
      finish()
      titleAc?.destroy()
      renderDisplay()
    }

    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (titleAc?.handleKeyDown(e)) return
      if (e.key === 'Enter') {
        e.preventDefault()
        void commit('enter')
      } else if (e.key === 'Escape') {
        e.preventDefault()
        cancel()
      }
    })
    input.addEventListener('blur', () => {
      // Already committed or cancelled: a blur from the input being swapped out is ignored.
      if (finished) return
      // Detached by a re-render (DT-4): drop the partial title instead of committing it.
      if (!input.isConnected) {
        finish()
        titleAc?.destroy()
        return
      }
      void commit('blur')
    })

    area.appendChild(input)
    input.focus()
    try {
      input.setSelectionRange(input.value.length, input.value.length)
    } catch {
      // Ignore selection range errors on unsupported environments
    }
  }

  area.addEventListener('click', (e) => {
    if (opts.readOnly || e.defaultPrevented || editing) return
    const targetEl = asHostElement(e.target)
    if (targetEl?.closest('.latm-title-page-link, .latm-row-open-btn, input, button')) return
    e.preventDefault()
    e.stopPropagation()
    startEdit()
  })

  renderDisplay()
  return area
}
