/**
 * The Comments popover of task rows and project rows/cards (T-21183.5), and the row button that
 * opens it: read, add, edit and delete an entity's comments without opening its page.
 *
 * The popover mounts on `doc.body`, never in the row: rows clip what they contain
 * (`content-visibility`) and are often replaced while it is open. It is positioned from where the
 * button was when it opened, and again only when the window is resized. It holds the shared comment
 * thread, which follows the store itself.
 */
import type { EntityRecord } from '../model/types'
import { createCommentThread, entityKey } from './commentThread'
import type { UiContext } from './context'
import { createUiIcon } from './icons'
import { togglePicker } from './pickerToggle'
import { createBasePopover } from './pickers'
import { closePopoversAnchoredIn, getPopoverTrigger, POPOVER_KEYS } from './popoverManager'
import { stopTypingEvents, toAnchorRect, type AnchorRect } from './popoverPosition'
import { appendRichTitle } from './richTitle'
import { bindScrollShadows } from './scrollShadows'

/** On every comments button, with its entity's `entityKey`. */
const TRIGGER_ATTR = 'data-latm-comments-trigger'

/** `entityKey` of the entity whose comments are open. */
let openKey: string | null = null

// ---------- Row button ----------

/**
 * A row's comments button: `💬 N`, or without comments a placeholder that shows on row hover /
 * keyboard focus (`.latm-hover-reveal`). It has no listeners: the caller opens the popover.
 */
export function createCommentsTrigger(doc: Document, entity: EntityRecord): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-row-comments-btn forbid-edit'
  btn.setAttribute(TRIGGER_ATTR, entityKey(entity))
  btn.setAttribute('aria-haspopup', 'dialog')
  btn.setAttribute('aria-expanded', String(openKey === entityKey(entity)))
  drawTrigger(btn, entity)
  return btn
}

function drawTrigger(btn: HTMLButtonElement, { commentCount, ticketId }: EntityRecord): void {
  const doc = btn.ownerDocument
  btn.classList.toggle('latm-hover-reveal', commentCount === 0)
  btn.title =
    commentCount === 0 ? 'Add comment' : `${commentCount} comment${commentCount === 1 ? '' : 's'}`
  btn.setAttribute('aria-label', `${btn.title} ${commentCount === 0 ? 'to' : 'on'} ${ticketId}`)
  btn.replaceChildren(createUiIcon(doc, 'comment', 13))
  if (commentCount === 0) return
  const count = doc.createElement('span')
  count.className = 'latm-tabular-nums'
  count.textContent = String(commentCount)
  btn.appendChild(count)
}

function triggersOf(root: ParentNode, key: string): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll<HTMLButtonElement>(`[${TRIGGER_ATTR}]`)).filter(
    (btn) => btn.getAttribute(TRIGGER_ATTR) === key
  )
}

/**
 * Brings `entity`'s comments buttons in `root` up to date without touching their rows. Returns the
 * buttons, whose width may have changed.
 */
export function updateCommentsTriggers(root: ParentNode, entity: EntityRecord): HTMLButtonElement[] {
  const triggers = triggersOf(root, entityKey(entity))
  for (const btn of triggers) drawTrigger(btn, entity)
  return triggers
}

// ---------- Popover ----------

const GAP_PX = 4
const MARGIN_PX = 10
const MAX_HEIGHT_PX = 480
/** Below this the side with more room is used, whichever it is. */
const COMFORTABLE_HEIGHT_PX = 320

export interface CommentsPopoverPlacement {
  side: 'below' | 'above'
  maxHeight: number
  left: number
  /** From the window's top edge to the popover's (`below`), or from bottom to bottom (`above`). */
  offset: number
}

/**
 * Which side of the button the popover opens to, how tall it may get there, and its left edge: the
 * button's, or further left to stay in the viewport. The side is decided from the free room, not
 * from the popover's height: that grows as comments load and are added, and must neither leave the
 * viewport nor flip the popover to the other side while the user types in it. A button scrolled
 * partly out of the viewport counts as being at its edge.
 */
export function planCommentsPopover(
  anchor: { top: number; bottom: number; left: number },
  viewport: { width: number; height: number },
  width: number
): CommentsPopoverPlacement {
  const inView = (y: number) => Math.max(MARGIN_PX, Math.min(y, viewport.height - MARGIN_PX))
  const top = inView(anchor.top)
  const bottom = inView(anchor.bottom)
  const below = viewport.height - bottom - GAP_PX - MARGIN_PX
  const above = top - GAP_PX - MARGIN_PX
  const side = below >= COMFORTABLE_HEIGHT_PX || below >= above ? 'below' : 'above'
  return {
    side,
    maxHeight: Math.max(0, Math.min(MAX_HEIGHT_PX, side === 'below' ? below : above)),
    left: Math.max(MARGIN_PX, Math.min(anchor.left, viewport.width - width - MARGIN_PX)),
    offset: (side === 'below' ? bottom : viewport.height - top) + GAP_PX,
  }
}

/**
 * Applies the plan. Replaces the base popover's position, which is measured with
 * `getBoundingClientRect`: while the popover inflates that is its scaled-down width, so near the
 * right edge it would end up partly outside the window. `offsetWidth` ignores the scale.
 */
function placeCommentsPopover(doc: Document, pop: HTMLElement, anchor: AnchorRect): void {
  const viewport = {
    width: doc.defaultView?.innerWidth || doc.documentElement.clientWidth || 1024,
    height: doc.defaultView?.innerHeight || doc.documentElement.clientHeight || 768,
  }
  const width = pop.offsetWidth
  const { side, maxHeight, left, offset } = planCommentsPopover(
    { top: anchor.top, bottom: anchor.bottom ?? anchor.top, left: anchor.left },
    viewport,
    width
  )
  pop.style.maxHeight = `${maxHeight}px`
  pop.style.left = `${left}px`
  // Inflates from the button, also when the popover had to move left of it.
  const originX = Math.max(0, Math.min(anchor.left - left + 16, width))
  pop.style.transformOrigin = `${originX}px ${side === 'below' ? 'top' : 'bottom'}`
  // Pinned at the edge next to the row, so the popover grows away from it.
  pop.style.top = side === 'below' ? `${offset}px` : 'auto'
  pop.style.bottom = side === 'above' ? `${offset}px` : 'auto'
}

const toggleId = (entity: EntityRecord): string => `${entityKey(entity)}:comments`

/**
 * Opens `entity`'s comments at `anchor`, its comments button, with the composer focused; closes them
 * when they are already open from there. Also closed by `Esc` (after the page autocomplete and an
 * open comment edit), an outside click, `Open page`, and its view unmounting. `fromPointer`: opened
 * with the mouse, so `Esc` doesn't leave a focus ring on the button (T-21157).
 */
export function openCommentsPopover(
  ctx: UiContext,
  entity: EntityRecord,
  anchor: HTMLElement,
  opts: { fromPointer?: boolean } = {}
): void {
  togglePicker(anchor, toggleId(entity), () => show(ctx, entity, anchor, opts.fromPointer ?? false))
}

function show(ctx: UiContext, entity: EntityRecord, anchor: HTMLElement, fromPointer: boolean): void {
  const { doc, store } = ctx
  let anchorRect = toAnchorRect(anchor)
  // Outlives the button, which is replaced when its row is rendered again.
  const view = anchor.closest<HTMLElement>('[data-latm-mount]')

  const { pop, close, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    anchorRect,
    `Comments on ${entity.ticketId}`,
    'latm-comments-popover',
    {
      key: POPOVER_KEYS.comments,
      mount: 'comments-popover',
      keepOpenOnSelector: '.latm-page-ac',
      // It re-plans its side and height itself (`onResize`).
      selfPlaced: true,
    }
  )
  // Keys on the header's buttons (the thread stops its own) must not reach Logseq's shortcuts.
  stopTypingEvents(pop)

  const thread = createCommentThread(ctx, entity)

  const header = doc.createElement('div')
  header.className = 'latm-comments-popover-header'
  const ticket = doc.createElement('span')
  ticket.className = 'latm-ticket-pill'
  const title = doc.createElement('span')
  title.className = 'latm-comments-popover-title'
  const openBtn = doc.createElement('button')
  openBtn.type = 'button'
  openBtn.className = 'latm-comments-popover-open forbid-edit'
  openBtn.append(createUiIcon(doc, 'openPanel', 12), 'Open page')
  openBtn.addEventListener('click', (e) => {
    e.preventDefault()
    // By its present name: opening an old one would create a page.
    const live = thread.currentEntity()
    if (!live) {
      ctx.showToast('This page no longer exists.', 'warning')
      return
    }
    close()
    ctx.openPage(live.originalName, e.shiftKey)
  })
  header.append(ticket, title, openBtn)
  let shown: Pick<EntityRecord, 'title' | 'ticketId' | 'entityType'> | null = null
  /** Follows a rename, a new ticket ID and a conversion. Keeps the last ones once the page is gone. */
  const drawHeader = () => {
    const next = thread.currentEntity() ?? shown ?? entity
    if (next.title !== shown?.title) {
      title.replaceChildren()
      appendRichTitle(doc, title, next.title, ctx.openPage)
    }
    if (next.ticketId !== shown?.ticketId || next.entityType !== shown.entityType) {
      ticket.textContent = next.ticketId
      openBtn.title = `Open ${next.entityType} page (Shift+Click for right sidebar)`
      pop.setAttribute('aria-label', `Comments on ${next.ticketId}`)
    }
    shown = next
  }
  drawHeader()

  pop.append(header, thread.el)
  const { scrollEl, contentEl } = thread.list
  const shadows = bindScrollShadows(scrollEl, { content: contentEl })
  const unsubscribe = store.subscribe(() => {
    drawHeader()
    followReindex()
  })

  let key = entityKey(entity)
  const setExpanded = (expanded: boolean) => {
    for (const btn of triggersOf(doc, key)) btn.setAttribute('aria-expanded', String(expanded))
  }
  openKey = key
  setExpanded(true)
  /** A re-index gives the page a new uuid, and so its rows' buttons a new key. */
  const followReindex = () => {
    const live = thread.currentEntity()
    if (!live || entityKey(live) === key) return
    // Rows not rendered again yet still have the old key.
    setExpanded(false)
    openKey = key = entityKey(live)
    setExpanded(true)
    const trigger = getPopoverTrigger(POPOVER_KEYS.comments)
    if (trigger) trigger.id = toggleId(live)
  }

  /** The button as rendered now. */
  const currentTrigger = () => (anchor.isConnected ? anchor : view && triggersOf(view, key)[0])
  const onResize = () => {
    const trigger = currentTrigger()
    // Without a box the row is not shown now: stay where it was.
    if (trigger && trigger.getBoundingClientRect().width > 0) anchorRect = toAnchorRect(trigger)
    placeCommentsPopover(doc, pop, anchorRect)
  }
  doc.defaultView?.addEventListener('resize', onResize)

  let returnFocus = false
  onClose(() => {
    doc.defaultView?.removeEventListener('resize', onResize)
    unsubscribe()
    shadows.destroy()
    closePopoversAnchoredIn(pop)
    thread.destroy()
    openKey = null
    // While still expanded: narrow lists hide an empty button that is neither that nor focused.
    if (returnFocus) currentTrigger()?.focus({ preventScroll: true })
    setExpanded(false)
  })
  attachGlobalListeners(() => {
    if (thread.handleEscape()) return true
    returnFocus = !fromPointer
    return false
  })
  placeCommentsPopover(doc, pop, anchorRect)
  thread.focusComposer()
}
