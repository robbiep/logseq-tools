import type { BulkProgressEvent } from '../data/mutations'
import { createStatusIcon } from './icons'
import { stopEvents } from './popoverPosition'

/** Delay before the dialog appears, so bulk edits that finish almost at once don't flash it. */
export const BULK_PROGRESS_SHOW_DELAY_MS = 250

/**
 * Warning dialog shown while `EntityMutations` bulk operations run (wired through
 * `mutations.setBulkProgressListener(dialog.handle)`).
 *
 * - Several bulk operations can overlap (e.g. quick label toggles); they form one batch whose
 *   "N of M complete" sums every operation started since the dialog was last idle, so the
 *   count never goes backwards.
 * - Closes itself once every operation in the batch has finished (including when one is cut
 *   short by a graph switch). "Dismiss" hides it for the rest of the batch, in case an
 *   operation hangs.
 * - Takes focus while shown, then gives it back (e.g. to the search field of an open picker, which
 *   presses in this dialog don't close).
 * - Its backdrop swallows clicks so the user doesn't navigate away mid-update, but it cannot
 *   stop Logseq keyboard shortcuts or graph switches; the write guards in `EntityMutations`
 *   are what keep data safe.
 */
export class BulkProgressDialog {
  private doc: Document
  private showDelayMs: number
  private batch = new Map<number, { total: number; completed: number; done: boolean }>()
  private dismissed = false
  private showTimer: ReturnType<typeof setTimeout> | null = null
  private backdrop: HTMLDivElement | null = null
  private barEl: HTMLDivElement | null = null
  private fillEl: HTMLDivElement | null = null
  private countEl: HTMLDivElement | null = null
  private focusBefore: Element | null = null

  constructor(doc: Document, opts: { showDelayMs?: number } = {}) {
    this.doc = doc
    this.showDelayMs = opts.showDelayMs ?? BULK_PROGRESS_SHOW_DELAY_MS
  }

  /** `BulkProgressListener`; bound so it can be passed directly. */
  public readonly handle = (event: BulkProgressEvent): void => {
    this.batch.set(event.id, {
      total: event.total,
      completed: event.completed,
      done: event.done,
    })

    if (Array.from(this.batch.values()).every((op) => op.done)) {
      this.batch.clear()
      this.dismissed = false
      this.close()
      return
    }
    if (this.dismissed) return
    if (this.backdrop) {
      this.render()
      return
    }
    if (this.showTimer === null) {
      this.showTimer = setTimeout(() => {
        this.showTimer = null
        if (this.batch.size > 0 && !this.dismissed) this.open()
      }, this.showDelayMs)
    }
  }

  /** Hides the dialog, shown or still to come, for the rest of its batch; the operations go on. */
  public dismiss(): void {
    if (this.batch.size === 0) return
    this.dismissed = true
    this.close()
  }

  public destroy(): void {
    this.batch.clear()
    this.close()
  }

  private totals(): { completed: number; total: number } {
    let completed = 0
    let total = 0
    for (const op of this.batch.values()) {
      completed += op.completed
      total += op.total
    }
    return { completed, total }
  }

  private open(): void {
    const { doc } = this
    const backdrop = doc.createElement('div')
    backdrop.className = 'latm-modal-backdrop latm-bulk-progress-backdrop forbid-edit'
    backdrop.setAttribute('data-latm-mount', 'bulk-progress')
    // Swallow clicks on the backdrop: it does NOT dismiss, only the button does.
    stopEvents(backdrop, ['mousedown', 'mouseup', 'click'])

    const modal = doc.createElement('div')
    modal.className = 'latm-modal latm-bulk-progress forbid-edit'
    modal.setAttribute('role', 'alertdialog')
    modal.setAttribute('aria-modal', 'true')
    modal.setAttribute('aria-labelledby', 'latm-bulk-progress-title')
    modal.setAttribute('aria-describedby', 'latm-bulk-progress-message')
    stopEvents(modal, ['mousedown', 'mouseup', 'click'])

    const title = doc.createElement('div')
    title.id = 'latm-bulk-progress-title'
    title.className = 'latm-bulk-progress-title'
    title.append(createStatusIcon(doc, 'alert-triangle', '#f59e0b', 16), doc.createTextNode('WARNING'))

    const message = doc.createElement('p')
    message.id = 'latm-bulk-progress-message'
    message.className = 'latm-bulk-progress-message'
    message.textContent = 'Bulk update in progress. Navigating away can cause errors.'

    const bar = doc.createElement('div')
    bar.className = 'latm-bulk-progress-bar'
    bar.setAttribute('role', 'progressbar')
    bar.setAttribute('aria-valuemin', '0')
    const fill = doc.createElement('div')
    fill.className = 'latm-bulk-progress-fill'
    bar.appendChild(fill)

    const count = doc.createElement('div')
    count.className = 'latm-bulk-progress-count'

    const footer = doc.createElement('div')
    footer.className = 'latm-modal-footer'
    const dismissBtn = doc.createElement('button')
    dismissBtn.type = 'button'
    dismissBtn.className = 'latm-btn forbid-edit'
    dismissBtn.setAttribute('data-latm-bulk-progress-dismiss', 'true')
    dismissBtn.textContent = 'Dismiss'
    dismissBtn.addEventListener('click', () => {
      this.dismiss()
    })
    footer.appendChild(dismissBtn)

    modal.append(title, message, bar, count, footer)
    backdrop.appendChild(modal)
    doc.body.appendChild(backdrop)

    this.backdrop = backdrop
    this.barEl = bar
    this.fillEl = fill
    this.countEl = count
    this.render()
    this.focusBefore = doc.activeElement
    dismissBtn.focus()
  }

  private render(): void {
    if (!this.barEl || !this.fillEl || !this.countEl) return
    const { completed, total } = this.totals()
    const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0
    this.fillEl.style.width = `${pct}%`
    this.barEl.setAttribute('aria-valuemax', String(total))
    this.barEl.setAttribute('aria-valuenow', String(completed))
    this.countEl.textContent = `${completed} of ${total} complete.`
  }

  private close(): void {
    if (this.showTimer !== null) {
      clearTimeout(this.showTimer)
      this.showTimer = null
    }
    const hadFocus = this.backdrop?.contains(this.doc.activeElement) === true
    this.backdrop?.remove()
    this.backdrop = null
    const focusBefore = this.focusBefore as HTMLElement | null
    this.focusBefore = null
    if (hadFocus && focusBefore?.isConnected) focusBefore.focus()
    this.barEl = null
    this.fillEl = null
    this.countEl = null
  }
}
