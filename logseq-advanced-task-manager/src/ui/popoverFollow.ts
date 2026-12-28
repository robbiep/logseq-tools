/**
 * Keeps an open popover at its trigger, and inside the window, while the window is resized or its own
 * content changes size (T-21302).
 *
 * Every anchored picker, popover and menu is placed with `anchorPopover` (page autocomplete, which
 * also sizes itself, uses `onWindowResize`). An edit made in a popover (a long label added) moves it
 * only when it would otherwise leave the window. The Comments popover plans its own side and height
 * (`ui/commentsPopover.ts`).
 */
import { observeElementResize } from './fitDom'
import { findCurrentTrigger } from './pickerToggle'
import {
  isInViewport,
  keepInViewport,
  positionAnchoredElement,
  visibleAnchorRect,
  type AnchorRect,
} from './popoverPosition'

/**
 * Runs `fn` on every resize of `doc`'s window, and once more a frame after the last one: rows,
 * header pills and tabs re-fit from `ResizeObserver`s, which run after the `resize` event and may
 * move or swap the trigger. Returns the teardown.
 */
export function onWindowResize(doc: Document, fn: () => void): () => void {
  const win = doc.defaultView
  if (!win) return () => {}
  let frame = 0
  const onResize = () => {
    fn()
    win.cancelAnimationFrame(frame)
    // A frame requested here still runs before this frame's observers, hence the second one.
    frame = win.requestAnimationFrame(() => {
      frame = win.requestAnimationFrame(fn)
    })
  }
  win.addEventListener('resize', onResize)
  return () => {
    win.removeEventListener('resize', onResize)
    win.cancelAnimationFrame(frame)
  }
}

export interface AnchorPopoverOptions {
  /** Its `popoverManager` key, to find a trigger opened through `togglePicker` once re-rendered. */
  key?: string
  /** The element now standing for the trigger, for popovers that know how to find it. */
  findTrigger?: () => HTMLElement | null | undefined
  /** Only placed when opened: the popover then keeps itself in the window. */
  selfPlaced?: boolean
}

export interface AnchoredPopover {
  /** Places the popover again, e.g. once filled: at `at` if given, else where its trigger last was. */
  reposition: (at?: AnchorRect) => void
  /** Stops following. Call it when the popover closes. */
  destroy: () => void
}

/**
 * Places `pop` (already in the document) at `anchor` and has it follow its trigger on window resizes.
 * While the trigger can't be found, has no box (hidden), or never existed (`anchor` without `el`: a
 * menu opened at the pointer), the popover stays put, moved only as far as the window needs.
 *
 * When it grows out of the window (filled after it was placed, or edited) it is placed again where
 * its trigger last was, not where it is now: the page may have scrolled under the open popover.
 */
export function anchorPopover(
  doc: Document,
  pop: HTMLElement,
  anchor: AnchorRect,
  opts: AnchorPopoverOptions = {}
): AnchoredPopover {
  let current = anchor
  /** A resize found no trigger, so `current` is out of date: only keep the popover in the window. */
  let lost = false
  const reposition = (at?: AnchorRect) => {
    if (at) {
      current = at
      lost = false
    }
    if (lost) keepInViewport(doc, pop)
    else positionAnchoredElement(doc, pop, current)
  }

  const follow = () => {
    const next =
      (anchor.el &&
        (visibleAnchorRect(anchor.el) ??
          visibleAnchorRect(opts.findTrigger?.()) ??
          visibleAnchorRect(opts.key === undefined ? null : findCurrentTrigger(opts.key)))) ??
      undefined
    lost = !next
    reposition(next)
  }

  reposition()
  if (opts.selfPlaced) return { reposition, destroy: () => {} }
  const stopFollowing = onWindowResize(doc, follow)
  // Reported before the new size is painted, so the popover never shows outside the window.
  const sizeObserver = observeElementResize(pop, () => {
    if (isInViewport(doc, pop)) return
    if (anchor.el) reposition()
    else keepInViewport(doc, pop)
  })
  return {
    reposition,
    destroy: () => {
      stopFollowing()
      sizeObserver?.disconnect()
    },
  }
}
