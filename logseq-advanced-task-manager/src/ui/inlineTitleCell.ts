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
import { onDiscardInput } from './inputDiscard'
import { PageAutocompleteController } from './pageAutocomplete'
import { stopEvents } from './popoverPosition'
import { appendRichTitle } from './richTitle'
import { blurFocusedTextEntry } from './textSelectionGuard'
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
  /**
   * Disable click-to-rename. Title links, the Open button and modifier-click navigation
   * (Cmd/Ctrl+Click, Shift+Click) still work.
   */
  readOnly?: boolean
  onRegisterCleanup?: (fn: () => void) => void
}

/**
 * Renders a Notion-style inline-editable title area that spans the available width:
 * - Clicking anywhere in the area (including trailing whitespace beyond the text)
 *   switches to an inline text input to rename the task/project.
 * - Hovering the row reveals an "Open" pill button at the right end of the text area
 *   to navigate to the detail page (Shift+Click opens in the right sidebar). Its icon is an
 *   outward arrow, or the sidebar icon while Shift is held.
 * - Cmd+Click (Ctrl+Click off macOS) on the area opens the detail page in the main view and
 *   Shift+Click opens it in the right sidebar, instead of renaming (U-74). Shift wins when both
 *   are held. Works on read-only rows too.
 * - Inline `[[Page]]` links inside the title remain directly clickable.
 * - Bulk row selection (`SelectionController`, capture phase on the row) still takes precedence:
 *   while rows are selected, its listener stops the click before it reaches the area.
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
  // Both icons are always in the button; CSS shows the one for the click's target (see
  // `SHIFT_HELD_CLASS`), so rows rendered while Shift is held are right from the start.
  // Their inline display (set by `createUiIcon`) would win over that CSS, so it is cleared.
  const mainIcon = createUiIcon(doc, 'externalLink', 12)
  mainIcon.classList.add('latm-row-open-icon-main')
  const sidebarIcon = createUiIcon(doc, 'openPanel', 12)
  sidebarIcon.classList.add('latm-row-open-icon-sidebar')
  for (const icon of [mainIcon, sidebarIcon]) icon.style.removeProperty('display')
  openBtn.append(mainIcon, sidebarIcon)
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
    onDiscardInput(input, cancel)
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

  // Targets that keep their own click behavior (links, Open button, the rename input). Any
  // button inside the area, current or future, opts out of modifier-click opening too.
  const ownClickSelector = '.latm-title-page-link, .latm-row-open-btn, input, button'

  // A modifier mousedown on the display text would start (or extend) a text selection; block
  // it so Shift+Click opens the sidebar without highlighting. The rename input is skipped (it
  // also stops its own mousedown), so Shift+Click still extends text selection while editing.
  // Cancelling mousedown also keeps focus where it is, so a rename open in another row is
  // blurred here: its commit-on-blur runs before this click navigates away.
  area.addEventListener('mousedown', (e) => {
    if (editing || e.button !== 0 || !getTitleModifierOpenTarget(e)) return
    const target = asHostElement(e.target)
    if (!target || target.closest(ownClickSelector)) return
    e.preventDefault()
    blurFocusedTextEntry(doc, target)
  })

  area.addEventListener('click', (e) => {
    if (e.defaultPrevented || editing) return
    const targetEl = asHostElement(e.target)
    if (targetEl?.closest(ownClickSelector)) return
    const openTarget = getTitleModifierOpenTarget(e)
    if (openTarget) {
      e.preventDefault()
      e.stopPropagation()
      ctx.openPage(currentOriginalName, openTarget === 'sidebar')
      return
    }
    if (opts.readOnly) return
    e.preventDefault()
    e.stopPropagation()
    startEdit()
  })

  renderDisplay()
  return area
}

/**
 * Where a modifier-click on an inline title area opens the entity's page (U-74): Shift opens the
 * right sidebar (and wins over Cmd/Ctrl), Cmd/Ctrl opens the main view, and no modifier means
 * `null` (plain click: rename). Ctrl is accepted on every platform; on macOS Ctrl+Click usually
 * raises a context menu instead of a click, so in practice it only reaches here off macOS.
 */
export function getTitleModifierOpenTarget(
  e: Pick<MouseEvent, 'shiftKey' | 'metaKey' | 'ctrlKey'>
): 'sidebar' | 'main' | null {
  if (e.shiftKey) return 'sidebar'
  if (e.metaKey || e.ctrlKey) return 'main'
  return null
}

/** Class on the host `<html>` while Shift, Cmd or Ctrl is held (pointer cursor on title areas). */
export const OPEN_MODIFIER_HELD_CLASS = 'latm-open-modifier-held'

/** Class on the host `<html>` while Shift is held (sidebar icon on row Open buttons, T-21250). */
export const SHIFT_HELD_CLASS = 'latm-shift-held'

/**
 * Tracks the held modifiers as classes on the document's `<html>`: `OPEN_MODIFIER_HELD_CLASS` for
 * Shift, Cmd or Ctrl, so CSS shows a pointer over inline title areas that a modifier-click would
 * open (U-74), and `SHIFT_HELD_CLASS` for Shift alone or with others, so row Open buttons show the
 * sidebar icon (T-21250). Key events update them as soon as a modifier is pressed or released;
 * `mousemove` catches modifiers pressed while the window was unfocused; window `blur` clears them (a key
 * released in another app never sends `keyup`). Listeners run in the capture phase so inputs
 * that stop key propagation can't leave the classes stale. Returns the teardown.
 */
export function installOpenModifierTracker(doc: Document): () => void {
  const root = doc.documentElement
  const win = doc.defaultView
  // `toggle` with a force value doesn't touch the attribute when nothing changes.
  const set = (anyHeld: boolean, shiftHeld: boolean) => {
    root?.classList.toggle(OPEN_MODIFIER_HELD_CLASS, anyHeld)
    root?.classList.toggle(SHIFT_HELD_CLASS, shiftHeld)
  }
  const onEvent = (e: KeyboardEvent | MouseEvent) =>
    set(e.shiftKey || e.metaKey || e.ctrlKey, e.shiftKey)
  const onBlur = () => set(false, false)
  doc.addEventListener('keydown', onEvent, true)
  doc.addEventListener('keyup', onEvent, true)
  doc.addEventListener('mousemove', onEvent, true)
  win?.addEventListener('blur', onBlur)
  return () => {
    doc.removeEventListener('keydown', onEvent, true)
    doc.removeEventListener('keyup', onEvent, true)
    doc.removeEventListener('mousemove', onEvent, true)
    win?.removeEventListener('blur', onBlur)
    set(false, false)
  }
}
