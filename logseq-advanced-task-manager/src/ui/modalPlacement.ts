/**
 * Places a create dialog beside what it was opened from, the slot selected on the Calendar or Timeline
 * (T-21313), instead of in the middle of the window. Without room next to the slot it goes above or
 * below it, and without that either it stays in the middle, over the slot.
 */
import { observeElementResize } from './fitDom'
import { onWindowResize } from './popoverFollow'
import { isInViewport, keepInViewport, viewportSize, type Box } from './popoverPosition'

/** Between the dialog and the slot, px. */
const SLOT_GAP_PX = 12
/** Between the dialog and the edges of the window, px. */
const WINDOW_MARGIN_PX = 10
/** A dialog next to its slot may get this narrow, px. */
const MIN_BESIDE_WIDTH_PX = 440

/** On the backdrop of a dialog that is not in the middle; `styles.ts` lets the dialog be placed then. */
const BESIDE_ATTR = 'data-latm-modal-beside'

/**
 * Where a dialog of `size` goes to leave `slot` uncovered in a window of `win`; `null` without room.
 * On the right if it fits, else on the left, else narrower on the side with more room, else below or
 * above. Its top is the slot's, or higher where it would leave the window.
 */
export function placeBeside(
  slot: Box,
  size: { width: number; height: number },
  win: { vw: number; vh: number }
): { left: number; top: number; width: number } | null {
  const clamp = (pos: number, length: number, end: number) =>
    Math.max(WINDOW_MARGIN_PX, Math.min(pos, end - WINDOW_MARGIN_PX - length))
  const taken = SLOT_GAP_PX + WINDOW_MARGIN_PX
  const right = win.vw - slot.right - taken
  const left = slot.left - taken
  const isRight = right >= size.width || (left < size.width && right >= left)
  const width = Math.min(size.width, isRight ? right : left)
  if (width >= Math.min(size.width, MIN_BESIDE_WIDTH_PX)) {
    return {
      left: isRight ? slot.right + SLOT_GAP_PX : slot.left - SLOT_GAP_PX - width,
      top: clamp(slot.top, size.height, win.vh),
      width,
    }
  }
  const isBelow = win.vh - slot.bottom - taken >= size.height
  if (!isBelow && slot.top - taken < size.height) return null
  return {
    left: clamp((slot.left + slot.right - size.width) / 2, size.width, win.vw),
    top: isBelow ? slot.bottom + SLOT_GAP_PX : slot.top - SLOT_GAP_PX - size.height,
    width: size.width,
  }
}

export interface ModalPlacement {
  /** Places the dialog, once it has its content. */
  place: () => void
  /** The slot may be elsewhere: moves the dialog if it is over it, once no mouse button is down. */
  follow: () => void
  destroy: () => void
}

/** Keeps `modal` beside `slot()`, which is `null` while there is none to see. */
export function bindModalPlacement(
  doc: Document,
  backdrop: HTMLElement,
  modal: HTMLElement,
  slot: () => Box | null
): ModalPlacement {
  let isPressed = false
  let isWaiting = false
  let isDestroyed = false

  const place = () => {
    const box = slot()
    // Measured in the middle, where it has its own width.
    backdrop.removeAttribute(BESIDE_ATTR)
    for (const prop of ['left', 'top', 'width']) modal.style.removeProperty(prop)
    const at = box && placeBeside(box, modal.getBoundingClientRect(), viewportSize(doc))
    if (!at) return
    backdrop.setAttribute(BESIDE_ATTR, '')
    modal.style.width = `${at.width}px`
    modal.style.left = `${at.left}px`
    modal.style.top = `${at.top}px`
    // Narrower, it can be higher than measured.
    fit()
  }
  const fit = () => {
    if (backdrop.hasAttribute(BESIDE_ATTR) && !isInViewport(doc, modal)) keepInViewport(doc, modal)
  }
  const moveOff = () => {
    if (isDestroyed) return
    // A press that closes the date picker may be on a button of the dialog, which must not move away.
    if (isPressed) {
      isWaiting = true
      return
    }
    isWaiting = false
    const box = slot()
    if (!box) return
    const own = modal.getBoundingClientRect()
    const isOver = own.left < box.right && own.right > box.left && own.top < box.bottom && own.bottom > box.top
    if (isOver) place()
  }
  const onDown = () => {
    isPressed = true
  }
  const onUp = () => {
    isPressed = false
    // After the click.
    if (isWaiting) setTimeout(moveOff, 0)
  }
  doc.addEventListener('mousedown', onDown, true)
  doc.addEventListener('mouseup', onUp, true)
  const stopFollowing = onWindowResize(doc, place)
  const observer = observeElementResize(modal, fit)
  return {
    place,
    // The date picker closes before it saves what was picked.
    follow: () => queueMicrotask(moveOff),
    destroy: () => {
      isDestroyed = true
      doc.removeEventListener('mousedown', onDown, true)
      doc.removeEventListener('mouseup', onUp, true)
      stopFollowing()
      observer?.disconnect()
    },
  }
}
