import { formatShortTimestampDisplay } from '../model/dates'
import { parseEntityPageName } from '../model/naming'
import type { EntityRecord } from '../model/types'
import type { UiContext } from './context'
import { latestEntity } from './entityPropertyDialogs'
import { isPointerClick } from './dom'
import { createUiIcon } from './icons'
import { createBasePopover } from './pickers'
import { closeAllPopovers, POPOVER_KEYS } from './popoverManager'
import { toAnchorRect } from './popoverPosition'
import { bindTextSelectionGuard } from './textSelectionGuard'

/**
 * The Task/Project header's `(i)` **Page Info** button and popover.
 *
 * The button sits in the breadcrumb bar directly left of `•••` (`createEntityMenuButton`). It
 * toggles an anchored `createBasePopover` registered under `POPOVER_KEYS.pageInfo` that lists
 * `Created`, `Edited` and `Last changed` (`status-changed::`), each shortened with
 * `formatShortTimestampDisplay(…, store.dateFormat)` and carrying the raw stamp as its tooltip,
 * then, only for a clone, `Clones` (U-19): the clone source's ticket-ID pill. This popover is the
 * only place the header shows timestamps or the clone source.
 *
 * The popover closes on `Esc`, an outside mousedown, a second click on its button, when any
 * other popover opens (`closeOnOtherOpen`), and on `closeAllPopovers()`. Its content reads the
 * record as cached when it opens, not the one the button was rendered with. Header renderers
 * call `closePageInfoPopoverIn(root)` before discarding the button, so the popover never
 * outlives its anchor. Focus returns to `(i)` only when the popover is dismissed from the keyboard
 * or its own controls (`Esc`, `(i)` again, the Clones pill), never on an outside mousedown or when
 * something else closes it. A mouse click on `(i)` never leaves it focused: neither `Esc` after it
 * nor a second click does (T-21157).
 */

/** Set on the button while its popover is open (mousedowns on it do not count as outside). */
const OPEN_ATTR = 'data-latm-page-info-open'

let activeInfo: { anchor: HTMLElement; close: () => void; dismiss: () => void } | null = null

/** Closes the open Page Info popover if its button is inside `root` (call before re-rendering `root`). */
export function closePageInfoPopoverIn(root: HTMLElement): void {
  if (activeInfo && root.contains(activeInfo.anchor)) activeInfo.close()
}

/** The breadcrumb bar's `(i)` button; clicking it toggles the Page Info popover. */
export function createPageInfoButton(ctx: UiContext, entity: EntityRecord): HTMLButtonElement {
  const { doc } = ctx
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-icon-btn latm-page-info-btn forbid-edit'
  btn.title = 'Page info'
  btn.setAttribute('aria-label', 'Page info')
  btn.setAttribute('aria-haspopup', 'dialog')
  btn.setAttribute('aria-expanded', 'false')
  btn.setAttribute('data-latm-page-info-btn', '')
  btn.appendChild(createUiIcon(doc, 'info', 15))
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    togglePageInfoPopover(ctx, entity, btn, isPointerClick(e))
  })
  return btn
}

/**
 * Opens the Page Info popover under `anchor`, or closes it when it is already open there.
 * `fromPointer`: toggled with the mouse, so `anchor` is not left focused.
 */
export function togglePageInfoPopover(
  ctx: UiContext,
  rendered: EntityRecord,
  anchor: HTMLElement,
  fromPointer = false
): void {
  const wasOpenHere = activeInfo?.anchor === anchor
  if (wasOpenHere) activeInfo?.dismiss()
  closeAllPopovers()
  if (wasOpenHere) {
    if (fromPointer) anchor.blur()
    return
  }

  const entity = latestEntity(ctx, rendered)
  const { pop, close, attachGlobalListeners, onClose, reposition } = createBasePopover(
    ctx.doc,
    toAnchorRect(anchor),
    'Page info',
    'latm-page-info-popover',
    {
      key: POPOVER_KEYS.pageInfo,
      mount: 'page-info-popover',
      keepOpenOnSelector: `[${OPEN_ATTR}]`,
      closeOnOtherOpen: true,
    }
  )
  // U-71: Shift+Click on the Clones pill never highlights text.
  onClose(bindTextSelectionGuard(pop))
  let restoreFocus = false
  /** Closes and gives focus back to `(i)` (see the module comment). */
  const dismiss = () => {
    restoreFocus = true
    close()
  }
  activeInfo = { anchor, close, dismiss }
  anchor.setAttribute(OPEN_ATTR, 'true')
  anchor.setAttribute('aria-expanded', 'true')
  // Keyboard access: focus moves into the popover on open (Tab then reaches the Clones link) and
  // back to `(i)` when it is dismissed while focus was inside it.
  let focusInside = false
  pop.addEventListener('focusin', () => {
    focusInside = true
  })
  pop.addEventListener('focusout', (e) => {
    const next = e.relatedTarget as Node | null
    if (next && !pop.contains(next)) focusInside = false
  })
  onClose(() => {
    if (activeInfo?.close === close) activeInfo = null
    anchor.removeAttribute(OPEN_ATTR)
    anchor.setAttribute('aria-expanded', 'false')
    const active = ctx.doc.activeElement
    const focusLost = !active || active === ctx.doc.body || pop.contains(active)
    if (restoreFocus && focusInside && focusLost && anchor.isConnected) anchor.focus()
  })

  pop.tabIndex = -1
  pop.appendChild(createPageInfoContent(ctx, entity, dismiss))
  reposition()
  attachGlobalListeners(() => {
    restoreFocus = !fromPointer
  })
  pop.focus()
}

function createPageInfoContent(ctx: UiContext, entity: EntityRecord, dismiss: () => void): HTMLElement {
  const { doc } = ctx
  const body = doc.createElement('div')
  body.className = 'latm-page-info'

  const title = doc.createElement('div')
  title.className = 'latm-page-info-title'
  title.textContent = 'Page Info'
  body.appendChild(title)
  body.append(...createEntityDetailRows(ctx, entity, { onOpenSource: dismiss }))
  return body
}

export interface EntityDetailRowsOptions {
  /** Called right before a click on the clone source pill opens it (e.g. to close the popover). */
  onOpenSource?: () => void
}

/**
 * The `Created`, `Edited`, `Last changed` and `Clones` rows (`.latm-page-info-row`,
 * `[data-latm-page-info="created" | "edited" | "status-changed" | "clones"]`), shared by the
 * `(i)` Page Info popover and the Wide layout's right rail Details section, so both show
 * the same shortened stamps, tooltips and clone source pill. The `Clones` row is left out when the
 * entity is not a clone.
 */
export function createEntityDetailRows(
  ctx: UiContext,
  entity: EntityRecord,
  opts: EntityDetailRowsOptions = {}
): HTMLElement[] {
  const { doc } = ctx
  const rows: HTMLElement[] = []
  const stamps: Array<[key: string, label: string, value: string | null | undefined]> = [
    ['created', 'Created', entity.createdAt],
    ['edited', 'Edited', entity.editedAt],
    ['status-changed', 'Last changed', entity.statusChangedAt],
  ]
  for (const [key, label, raw] of stamps) {
    const value = doc.createElement('span')
    value.className = 'latm-page-info-value latm-tabular-nums'
    if (raw) {
      value.title = `${label}: ${raw}`
      value.textContent = formatShortTimestampDisplay(raw, undefined, ctx.store.dateFormat)
    } else {
      value.classList.add('latm-page-info-empty')
      value.textContent = '—'
    }
    rows.push(createRow(doc, key, label, value))
  }

  const sourceName = entity.clones?.trim()
  if (sourceName) {
    const clonesRow = createRow(doc, 'clones', 'Clones', createClonesValue(ctx, sourceName, opts.onOpenSource))
    clonesRow.classList.add('latm-page-info-row-clones')
    rows.push(clonesRow)
  }
  return rows
}

function createRow(doc: Document, key: string, label: string, value: HTMLElement): HTMLElement {
  const row = doc.createElement('div')
  row.className = 'latm-page-info-row'
  row.setAttribute('data-latm-page-info', key)
  const labelEl = doc.createElement('span')
  labelEl.className = 'latm-page-info-label'
  labelEl.textContent = label
  row.append(labelEl, value)
  return row
}

/**
 * The `Clones` value (U-19): the source's ticket ID only (its title is in the tooltip).
 *
 * The source is resolved through `store.getLiveEntity`, so a link written before a rename still
 * finds the renamed page. A resolved source renders a `<button>` that opens it (`Shift+Click`
 * opens it in the sidebar, like the breadcrumbs) and closes the popover (`onOpen`); a source that no longer
 * exists renders a plain, non-clickable pill with the ticket ID parsed from the stored name,
 * because routing to a missing page would make Logseq create it again.
 */
function createClonesValue(ctx: UiContext, sourceName: string, onOpen?: () => void): HTMLElement {
  const { doc } = ctx
  const source = ctx.store.getLiveEntity(sourceName)
  const pill: HTMLElement = doc.createElement(source ? 'button' : 'span')
  pill.className = 'latm-ticket-pill'
  pill.textContent = source?.ticketId ?? parseEntityPageName(sourceName)?.ticketId ?? sourceName
  if (source) {
    const label = `${source.ticketId}: ${source.title || source.originalName}`
    ;(pill as HTMLButtonElement).type = 'button'
    pill.classList.add('latm-ticket-pill-link', 'forbid-edit')
    pill.title = `Open ${label}`
    pill.setAttribute('aria-label', `Clones ${label}`)
    pill.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onOpen?.()
      ctx.openPage(source.originalName, e.shiftKey)
    })
  } else {
    pill.title = `${sourceName} (not found)`
  }
  return pill
}
