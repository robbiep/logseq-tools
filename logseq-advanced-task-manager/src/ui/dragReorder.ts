import { TASK_LIST_CONTAINER_SELECTOR, TASK_LIST_NARROW_WIDTH_PX } from '../styles'
import { ROW_PROPS_FIT_CLASS } from './rowPropsFit'
import { asHostElement } from './dom'
import { createUiIcon } from './icons'

/**
 * Unified drag-to-reorder engine (F1.7) shared by every reorderable list: the Tasks list
 * (`groupedList.ts` via `taskDragAdapter.ts`, also used by Task Header subtasks and Project
 * Header task lists), the Projects pane (`projectReorder.ts`) and the Hub's saved views
 * (`savedViewsReorder.ts`).
 *
 * `bindDragReorder(container, adapter, opts)` owns everything list-independent:
 * - pointer sessions: 4px threshold, pointer capture, `pointercancel` / `lostpointercapture`,
 *   Escape, one active drag per binding, rAF-coalesced moves (S6.4), post-drag click suppression;
 * - hit-testing: one lazy `elementFromPoint` per resolve plus a per-drag element → item lookup
 *   (`DragContext.itemAt`) and a rect cache invalidated on scroll (`DragContext.rect`);
 * - the lifted ghost (`.latm-drag-ghost` clones, at most 5, plus a "+N more" pill) and its
 *   snap-back animation; source styling (`.latm-drag-source`, `.latm-drag-source-secondary`);
 * - the drop indicator: one fixed line on `doc.body` moved by `transform` (horizontal, or
 *   vertical for grids), the "inside" highlight (`.latm-drop-inside`) and the destination group
 *   highlight (`.latm-group-drop-active`), each written only on change;
 * - edge auto-scroll of the nearest vertically scrollable ancestor;
 * - keyboard grab-move-drop on handles (Space/Enter, arrows, Escape) with aria-live
 *   announcements and refocus of the moved item after the re-render its commit causes (the
 *   grab survives re-renders per document and `scope`, see `flushPendingKeyboardGrabFocus`);
 * - delegated handle `mousedown`/`click` swallowing (keeps Logseq's outliner and row
 *   click-to-select out), handle clicks without a drag (`onHandleClick`), `focusin` reveal and `focusout` grab release, and full cleanup.
 *
 * Lists supply a `DragAdapter` with their items and drop semantics only. Shared behavior
 * (threshold, auto-scroll speed, Escape handling, ghost cap, ...) is changed here alone.
 */

/** Pointer travel (px) before a press on a handle or item becomes a drag. */
export const DRAG_THRESHOLD_PX = 4
/** Most item clones in the pointer-drag ghost; extra dragged items show as a "+N more" pill. */
export const MAX_DRAG_GHOST_ITEMS = 5
/** Auto-scroll edge zone (px, capped at a third of the scroller's size). */
const AUTO_SCROLL_EDGE_PX = 48
/** Auto-scroll speed (px per ms at full intensity; intensity grows to 2 past the edge). */
const AUTO_SCROLL_SPEED = 0.45

/** Generic drag classes (F1.7): shared by every list, styled in `styles.ts`. */
export const DRAG_CLASSES = {
  source: 'latm-drag-source',
  sourceSecondary: 'latm-drag-source-secondary',
  ghost: 'latm-drag-ghost',
  kbdGrabbed: 'latm-drag-kbd-grabbed',
  dropInside: 'latm-drop-inside',
  groupDropActive: 'latm-group-drop-active',
} as const

/** A draggable item: its stable key, element, and drag handle (if it has one). */
export interface DragItem {
  key: string
  el: HTMLElement
  handle: HTMLElement | null
}

export interface DragRect {
  left: number
  right: number
  top: number
  bottom: number
  width: number
  height: number
}

/** What `resolveDrop` may use to hit-test the pointer cheaply. */
export interface DragContext {
  /** The drag's items in display order (read once when the drag starts). */
  items: readonly DragItem[]
  /**
   * The element under the pointer (`elementFromPoint`, ghost and drop line are
   * `pointer-events: none`), computed at most once per resolve. `null` when unavailable
   * (e.g. jsdom) or outside the container: fall back to a rect scan.
   */
  hitElement(): HTMLElement | null
  /** The drag item containing `el` (per-drag lookup, O(depth)), with its display index. */
  itemAt(el: HTMLElement | null): { item: DragItem; index: number } | null
  /** `getBoundingClientRect()` of `el`, cached until the next scroll. */
  rect(el: HTMLElement): DragRect
}

/** Drop feedback, in viewport coordinates. Anything left out is hidden. */
export interface DropIndicator {
  /** Drop line: horizontal from (x, y) over `length`, or vertical from (x, y) down `length`. */
  line?: { x: number; y: number; length: number; vertical?: boolean }
  /** Item highlighted as the target of an "inside" drop. */
  inside?: HTMLElement
  /** Destination group highlighted. */
  group?: HTMLElement
}

export type KeyboardDirection = 'up' | 'down' | 'left' | 'right'

/**
 * Result of an arrow key on a grabbed item: `null` leaves the key alone; otherwise the key is
 * consumed, and `drop` (if any) is committed for the grabbed item, announcing `message` after
 * the re-render, or `message` alone is announced at once (e.g. "at the top of the list").
 */
export type KeyboardStep<TDrop> = { drop?: TDrop; message?: string } | null

export interface DragAdapter<TDrop> {
  /** The item an event target belongs to (handle or body), or `null`. Called per event. */
  itemFor(target: HTMLElement): DragItem | null
  /** The rendered item with `key`, or `null` (keyboard grab restore after a re-render). */
  item(key: string): DragItem | null
  /** Draggable items in display order; read once per drag. */
  items(): readonly DragItem[]
  /** Keys moved by dragging `key` (multi-select expansion), in display order. */
  movedKeys(key: string): string[]
  /** Per-drag setup once the threshold is crossed; may name items to dim as invalid targets. */
  onDragStart?(key: string, moved: readonly string[]): { secondaryKeys?: ReadonlySet<string> } | void
  /** Per-drag teardown (drop, cancel or re-render). */
  onDragEnd?(): void
  /** Drop at the pointer, or `null` when there is no valid (or no state-changing) drop. */
  resolveDrop(x: number, y: number, ctx: DragContext): TDrop | null
  /** Feedback for a resolved pointer drop. */
  indicatorFor(drop: TDrop): DropIndicator
  /** Arrow key on the keyboard-grabbed item `key`. */
  keyboardStep(key: string, dir: KeyboardDirection): KeyboardStep<TDrop>
  /** Applies a drop (pointer: `movedKeys`; keyboard: the grabbed key only). */
  commit(drop: TDrop, movedKeys: readonly string[]): void
  /** Announcement label: `id` (e.g. `T-4`) and title. */
  describe(key: string): { id: string; title: string }
}

export interface DragReorderOptions {
  /**
   * Keyboard grab namespace: a grab survives re-renders of every list binding the same scope
   * in the document (keys must be unique within it), and is only cleared by those lists.
   */
  scope: string
  /** Announced after "Picked up <id> <title>." */
  keyboardHelp: string
  /**
   * Lets a pointer drag start on the item body (not only its handle), except over elements
   * matching this selector (buttons, inputs, links, ...). Omit for handle-only dragging.
   */
  itemDragIgnoreSelector?: string
  /** Attributes stripped from ghost clones (and their descendants), e.g. ids and lookup tags. */
  ghostStripAttrs?: readonly string[]
  /**
   * A press on the handle of `key` released without passing the drag threshold (U-21: opens the
   * context menu). Never called for a drag, dropped or canceled, nor for keyboard grabs.
   */
  onHandleClick?: (key: string, handle: HTMLElement) => void
  /** `false` turns off edge auto-scroll of the surrounding scroller (default on). */
  autoScroll?: boolean
  /** Shows the ghost and drop line above popovers, for a list inside one. */
  abovePopovers?: boolean
  /** Called right before a keyboard-grab refocus at bind time (e.g. cancel a scroll anchor). */
  beforeRefocus?: () => void
}

export interface DragReorderBinding {
  /** Cancels a drag in progress and removes every listener (never clears a keyboard grab). */
  destroy(): void
  /** A pointer session (pressed or dragging) is in progress. */
  isActive(): boolean
  /** Re-applies keyboard grab state to re-rendered items (in-place row patches). */
  refreshItems(items: readonly DragItem[]): void
  /** Runs `fn` (e.g. swapping a focused row) without releasing a keyboard grab on focus loss. */
  preservingGrab(fn: () => void): void
}

interface KeyboardGrab {
  scope: string
  key: string
  /** Move committed: focus the item's handle once the list re-renders. */
  refocus: boolean
  /** Announced by the next render. */
  announcement: string | null
  /** Handle to focus once a detached re-render is attached (`flushPendingKeyboardGrabFocus`). */
  focus: { el: HTMLElement; handle: HTMLElement } | null
}

/** One keyboard grab per document; survives the re-render each keyboard move causes. */
const keyboardGrabs = new WeakMap<Document, KeyboardGrab>()

/** Grip button tagged `<attr>="<ticketId>"`, styled by `.latm-drag-handle`. */
export function createDragHandle(
  doc: Document,
  opts: { attr: string; ticketId: string; label: string; title: string; className?: string }
): HTMLButtonElement {
  const handle = doc.createElement('button')
  handle.type = 'button'
  handle.className = `latm-drag-handle forbid-edit${opts.className ? ` ${opts.className}` : ''}`
  handle.setAttribute(opts.attr, opts.ticketId)
  handle.setAttribute('aria-label', `Drag to reorder ${opts.ticketId} ${opts.label}`)
  handle.setAttribute('aria-pressed', 'false')
  handle.title = opts.title
  handle.appendChild(createUiIcon(doc, 'grip', 11))
  return handle
}

/** Mounts the (hidden) drop line, replacing any left over from an earlier drag. */
export function mountDropIndicator(doc: Document, vertical = false): HTMLElement {
  for (const old of Array.from(doc.querySelectorAll('[data-latm-mount="drag-drop-indicator"]'))) {
    old.remove()
  }
  const indicator = doc.createElement('div')
  indicator.className = `latm-drop-indicator forbid-edit${vertical ? ' latm-drop-indicator-vertical' : ''}`
  indicator.setAttribute('data-latm-mount', 'drag-drop-indicator')
  indicator.setAttribute('aria-hidden', 'true')
  indicator.hidden = true
  doc.body.appendChild(indicator)
  return indicator
}

/** Toggles the grabbing cursor / no text selection on the host document during a drag. */
export function setDraggingActive(doc: Document, active: boolean): void {
  doc.documentElement?.classList.toggle('latm-dragging-active', active)
  doc.body?.classList.toggle('latm-dragging-active', active)
}

/** Documents with a pointer session (pressed or dragging) in progress. */
const pointerSessions = new WeakSet<Document>()

/** Marks a pointer session of another engine (`scheduleDrag.ts`), which also takes the `Escape`. */
export function setPointerSession(doc: Document, active: boolean): void {
  if (active) pointerSessions.add(doc)
  else pointerSessions.delete(doc)
}

/** Whether a reorder in `doc` (pointer press/drag, or a keyboard grab) would take an `Escape`. */
export function isReorderActive(doc: Document): boolean {
  return pointerSessions.has(doc) || Boolean(doc.querySelector(`.${DRAG_CLASSES.kbdGrabbed}`))
}

/** Drops the document's keyboard grab if it belongs to `scope` (e.g. a list rendered empty). */
export function clearKeyboardGrab(doc: Document, scope: string): void {
  if (keyboardGrabs.get(doc)?.scope === scope) keyboardGrabs.delete(doc)
}

/**
 * Finishes a keyboard grab-move-drop refocus that `bindDragReorder` had to leave pending
 * because its list was rendered into a detached container (a full Tasks Hub / header
 * re-render builds its DOM before attaching it, e.g. when a reorder's store notify re-renders
 * the mounted view). Call once the rendered view is attached; a no-op when nothing is pending.
 */
export function flushPendingKeyboardGrabFocus(root: HTMLElement): void {
  const pending = keyboardGrabs.get(root.ownerDocument)
  if (!pending?.refocus || !root.isConnected) return
  const target = pending.focus
  if (!target || !root.contains(target.handle)) return
  pending.refocus = false
  pending.focus = null
  target.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  target.handle.focus({ preventScroll: true })
}

/** Nearest vertically scrollable ancestor of `startEl`, else the document scroller. */
export function findScrollContainer(doc: Document, win: Window, startEl: HTMLElement): HTMLElement | null {
  let cur = startEl.parentElement
  while (cur && cur !== doc.body && cur !== doc.documentElement) {
    try {
      const oy = win.getComputedStyle(cur).overflowY
      if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight + 1) {
        return cur
      }
    } catch {
      // Ignore computed style error
    }
    cur = cur.parentElement
  }
  return (doc.scrollingElement as HTMLElement | null) ?? null
}

/**
 * How fast a drag at `pos` scrolls a scroller that goes from `start` to `end`, px per ms; negative
 * towards `start`, 0 away from the edges.
 */
export function edgeScrollSpeed(pos: number, start: number, end: number): number {
  const zone = Math.min(AUTO_SCROLL_EDGE_PX, (end - start) / 3)
  if (zone <= 0) return 0
  if (pos < start + zone) return -Math.min(2, (start + zone - pos) / zone) * AUTO_SCROLL_SPEED
  return pos > end - zone ? Math.min(2, (pos - (end - zone)) / zone) * AUTO_SCROLL_SPEED : 0
}

function toRect(el: HTMLElement): DragRect {
  const r = el.getBoundingClientRect()
  return { left: r.left, right: r.right, width: r.width, top: r.top, bottom: r.bottom, height: r.height }
}

/** Animates the lifted ghost back to where it started, then removes it. */
function animateSnapback(win: Window, overlayEl: HTMLElement | null, fromDx: number, fromDy: number): void {
  if (!overlayEl) return
  const reducedMotion =
    typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reducedMotion || (fromDx === 0 && fromDy === 0) || typeof overlayEl.animate !== 'function') {
    overlayEl.remove()
    return
  }
  overlayEl.style.translate = ''
  try {
    const anim = overlayEl.animate(
      [{ translate: `${fromDx}px ${fromDy}px` }, { translate: '0px 0px' }],
      { duration: 150, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
    )
    if (anim && typeof anim === 'object') {
      anim.onfinish = () => overlayEl.remove()
      anim.oncancel = () => overlayEl.remove()
    } else {
      overlayEl.remove()
    }
  } catch {
    overlayEl.remove()
  }
}

const ARROW_DIRECTIONS: Record<string, KeyboardDirection> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
}

/**
 * Binds drag reordering on `container` (delegated listeners; items may be rendered before or
 * after). Also restores a pending keyboard grab of `opts.scope` onto the rendered items, so
 * bind once per render after the items exist. Call `destroy()` before the next render.
 */
export function bindDragReorder<TDrop>(
  container: HTMLElement,
  adapter: DragAdapter<TDrop>,
  opts: DragReorderOptions
): DragReorderBinding {
  const doc = container.ownerDocument
  const win = doc.defaultView || window
  const { scope } = opts
  const stripAttrs = opts.ghostStripAttrs ?? ['id']
  const stripSelector = stripAttrs.map((a) => `[${a}]`).join(', ')
  /** Cancels the pointer session in progress (pressed or dragging), silently. */
  let cancelSession: (() => void) | null = null
  let preserveGrab = false
  /**
   * The latest press became a drag: the click ending it is not a handle click. Kept until the
   * next press, as a drag canceled with Escape only gets its click once the button is released.
   */
  let lastPressDragged = false

  // ---------------------------------------------------------------------------------------
  // Announcements: one polite live region per binding, first child of the container.
  // ---------------------------------------------------------------------------------------
  const liveRegion = doc.createElement('div')
  liveRegion.className = 'latm-sr-only'
  liveRegion.setAttribute('aria-live', 'polite')
  liveRegion.setAttribute('aria-atomic', 'true')
  container.insertBefore(liveRegion, container.firstChild)
  let announceTimer: ReturnType<typeof setTimeout> | null = null
  const announce = (message: string) => {
    if (announceTimer !== null) clearTimeout(announceTimer)
    liveRegion.textContent = ''
    // Cleared first and set a tick later so a repeated message is still read out.
    announceTimer = setTimeout(() => {
      announceTimer = null
      if (liveRegion.isConnected) liveRegion.textContent = message
    }, 30)
  }

  /** Handle shown as grabbed. Kept here because `destroy` can run after the list dropped its rows. */
  let grabbedHandle: HTMLElement | null = null
  const setGrabbed = (item: DragItem, grabbed: boolean) => {
    if (grabbed) grabbedHandle = item.handle
    else if (grabbedHandle === item.handle) grabbedHandle = null
    item.handle?.setAttribute('aria-pressed', String(grabbed))
    item.el.classList.toggle(DRAG_CLASSES.kbdGrabbed, grabbed)
  }
  const grabFor = (key: string): KeyboardGrab | null => {
    const grab = keyboardGrabs.get(doc)
    return grab && grab.scope === scope && grab.key === key ? grab : null
  }
  /** The item whose handle contains `target`, if any. */
  const handleItemFor = (target: HTMLElement | null): DragItem | null => {
    const item = target ? adapter.itemFor(target) : null
    return item?.handle && target && item.handle.contains(target) ? item : null
  }

  // ---------------------------------------------------------------------------------------
  // Pointer session.
  // ---------------------------------------------------------------------------------------
  const startPointerDrag = (downEv: PointerEvent, pressed: DragItem, fromHandle: boolean) => {
    if (downEv.button !== 0 || cancelSession) return
    if (!fromHandle) {
      if (opts.itemDragIgnoreSelector === undefined) return
      if (asHostElement(downEv.target)?.closest(opts.itemDragIgnoreSelector)) return
    }
    downEv.stopPropagation()
    if (fromHandle) downEv.preventDefault()

    const activePointerId = typeof downEv.pointerId === 'number' ? downEv.pointerId : null
    const captureEl: HTMLElement = fromHandle && pressed.handle ? pressed.handle : pressed.el
    if (fromHandle && activePointerId !== null && typeof captureEl.setPointerCapture === 'function') {
      try {
        captureEl.setPointerCapture(activePointerId)
      } catch {
        // Ignore capture failure on detached/synthetic nodes
      }
    }

    const startX = typeof downEv.clientX === 'number' ? downEv.clientX : 0
    const startY = typeof downEv.clientY === 'number' ? downEv.clientY : 0
    let lastClientX = startX
    let lastClientY = startY
    const scrollEl = opts.autoScroll === false ? null : findScrollContainer(doc, win, container)

    let dragging = false
    let currentDx = 0
    let currentDy = 0
    let moved: string[] = []
    let items: readonly DragItem[] = []
    let itemIndex = new WeakMap<HTMLElement, number>()
    let overlayEl: HTMLElement | null = null
    let currentDrop: TDrop | null = null
    let rafId: number | null = null
    let lastFrameTime = 0
    // rAF coalescing (S6.4): the first `pointermove` of a frame resolves the drop target at
    // once; later moves in the same frame only move the ghost and set `pendingDropUpdate`,
    // which the per-frame `stepAutoScroll` (or `pointerup`) flushes with the latest position.
    const hasRaf = typeof win.requestAnimationFrame === 'function'
    let dropComputedThisFrame = false
    let pendingDropUpdate = false

    // Drop feedback, tracked so updates and clearing are O(1) and write only on change (S6.4).
    let indicatorEl: HTMLElement | null = null
    let indicatorVertical = false
    let insideEl: HTMLElement | null = null
    let groupEl: HTMLElement | null = null

    // Per-drag rect cache: items don't change mid-drag (a re-render ends the drag), so rects
    // only move on scroll.
    let rectCache = new Map<HTMLElement, DragRect>()
    const invalidateRects = () => {
      if (rectCache.size > 0) rectCache = new Map()
    }

    const isSamePointer = (ev: PointerEvent): boolean =>
      activePointerId === null || typeof ev.pointerId !== 'number' || ev.pointerId === activePointerId

    const hitTest = (x: number, y: number): HTMLElement | null => {
      if (typeof doc.elementFromPoint !== 'function') return null
      let hitEl: HTMLElement | null
      try {
        hitEl = asHostElement(doc.elementFromPoint(x, y))
      } catch {
        return null
      }
      return hitEl && container.contains(hitEl) ? hitEl : null
    }

    const itemAt = (el: HTMLElement | null): { item: DragItem; index: number } | null => {
      for (let cur = el; cur && cur !== container; cur = cur.parentElement) {
        const index = itemIndex.get(cur)
        if (index !== undefined) return { item: items[index], index }
      }
      return null
    }

    const rect = (el: HTMLElement): DragRect => {
      let r = rectCache.get(el)
      if (!r) {
        r = toRect(el)
        rectCache.set(el, r)
      }
      return r
    }

    const applyIndicator = (ind: DropIndicator | null) => {
      const line = ind?.line
      if (line) {
        // `data-drop` is a cheap "line shown" flag on the list.
        if (!container.hasAttribute('data-drop')) container.setAttribute('data-drop', 'true')
        if (indicatorEl) {
          const vertical = Boolean(line.vertical)
          if (vertical !== indicatorVertical) {
            indicatorVertical = vertical
            indicatorEl.classList.toggle('latm-drop-indicator-vertical', vertical)
            indicatorEl.style.width = ''
            indicatorEl.style.height = ''
          }
          indicatorEl.style.transform = `translate3d(${line.x}px, ${line.y}px, 0)`
          if (vertical) indicatorEl.style.height = `${line.length}px`
          else indicatorEl.style.width = `${line.length}px`
          if (indicatorEl.hidden) indicatorEl.hidden = false
        }
      } else {
        if (container.hasAttribute('data-drop')) container.removeAttribute('data-drop')
        if (indicatorEl && !indicatorEl.hidden) indicatorEl.hidden = true
      }
      const nextInside = ind?.inside ?? null
      if (nextInside !== insideEl) {
        insideEl?.classList.remove(DRAG_CLASSES.dropInside)
        nextInside?.classList.add(DRAG_CLASSES.dropInside)
        insideEl = nextInside
      }
      const nextGroup = ind?.group ?? null
      if (nextGroup !== groupEl) {
        groupEl?.classList.remove(DRAG_CLASSES.groupDropActive)
        nextGroup?.classList.add(DRAG_CLASSES.groupDropActive)
        groupEl = nextGroup
      }
    }

    const moveOverlay = (x: number, y: number) => {
      if (dragging && overlayEl) {
        currentDx = x - startX
        currentDy = y - startY
        overlayEl.style.translate = `${currentDx}px ${currentDy}px`
      }
    }

    const updateDropTarget = (x: number, y: number) => {
      moveOverlay(x, y)
      pendingDropUpdate = false
      let hitDone = false
      let hitEl: HTMLElement | null = null
      const ctx: DragContext = {
        items,
        hitElement: () => {
          if (!hitDone) {
            hitDone = true
            hitEl = hitTest(x, y)
          }
          return hitEl
        },
        itemAt,
        rect,
      }
      currentDrop = adapter.resolveDrop(x, y, ctx)
      applyIndicator(currentDrop === null ? null : adapter.indicatorFor(currentDrop))
    }

    const stepAutoScroll = (now: number) => {
      if (!dragging) return
      if (lastFrameTime === 0) lastFrameTime = now
      const dt = Math.min(48, Math.max(0, now - lastFrameTime))
      lastFrameTime = now
      dropComputedThisFrame = false
      let scrolled = false
      if (scrollEl && scrollEl.scrollHeight > scrollEl.clientHeight + 1) {
        const sr = scrollEl.getBoundingClientRect()
        const delta = edgeScrollSpeed(lastClientY, sr.top, sr.bottom) * dt
        if (delta !== 0) {
          const prevTop = scrollEl.scrollTop
          scrollEl.scrollTop += delta
          scrolled = scrollEl.scrollTop !== prevTop
          if (scrolled) invalidateRects()
        }
      }
      if (scrolled || pendingDropUpdate) {
        updateDropTarget(lastClientX, lastClientY)
        dropComputedThisFrame = true
      }
      if (hasRaf) rafId = win.requestAnimationFrame(stepAutoScroll)
    }

    /** Lifts the dragged items: ghost overlay, drop line, source classes, auto-scroll. */
    const beginDrag = () => {
      dragging = true
      lastPressDragged = true
      moved = adapter.movedKeys(pressed.key)
      const movedSet = new Set(moved)
      items = adapter.items()
      itemIndex = new WeakMap()
      items.forEach((item, i) => itemIndex.set(item.el, i))
      const secondaryKeys = adapter.onDragStart?.(pressed.key, moved)?.secondaryKeys

      if (activePointerId !== null && typeof captureEl.setPointerCapture === 'function') {
        try {
          if (typeof captureEl.hasPointerCapture !== 'function' || !captureEl.hasPointerCapture(activePointerId)) {
            captureEl.setPointerCapture(activePointerId)
          }
        } catch {
          // Ignore capture failure
        }
      }

      for (const old of Array.from(doc.querySelectorAll('[data-latm-mount="drag-overlay"]'))) old.remove()
      const overlay = doc.createElement('div')
      overlay.className = 'latm-drag-overlay forbid-edit'
      overlay.setAttribute('data-latm-mount', 'drag-overlay')
      overlay.setAttribute('aria-hidden', 'true')
      // Propagate compact, selection, ticket-column, narrow-list and fitted-row context onto the overlay:
      // ghosts mount on `doc.body` outside those ancestor classes and `@container latm-task-list`.
      if (container.closest('.latm-hub-compact')) overlay.classList.add('latm-hub-compact')
      if (container.closest('.latm-entity-compact')) overlay.classList.add('latm-entity-compact')
      if (container.closest('.latm-has-selection')) overlay.classList.add('latm-has-selection')
      // The List view's list element: `container` itself for tasks, the pane body around the
      // group bodies for projects.
      const taskListEl = container.closest<HTMLElement>(TASK_LIST_CONTAINER_SELECTOR)
      const ticketColWidth = (taskListEl ?? container).style.getPropertyValue('--latm-ticket-col-width')
      if (ticketColWidth) overlay.style.setProperty('--latm-ticket-col-width', ticketColWidth)
      if (taskListEl) {
        // The list element has no border/padding, so border-box width matches `@container latm-task-list`.
        const listRectWidth = taskListEl.getBoundingClientRect().width
        const listWidth = listRectWidth > 0 ? listRectWidth : taskListEl.clientWidth
        if (listWidth > 0 && listWidth < TASK_LIST_NARROW_WIDTH_PX) {
          overlay.classList.add('latm-task-list-narrow')
        }
        // RED-14: fitted rows (>= 460px) keep their one-line layout in the ghost; the cloned slots
        // already carry their fit state and inline max-width.
        if (taskListEl.classList.contains(ROW_PROPS_FIT_CLASS)) overlay.classList.add(ROW_PROPS_FIT_CLASS)
      }
      // Cap the ghost at MAX_DRAG_GHOST_ITEMS clones plus a "+N more" pill, so a large
      // multi-select drag never deep-clones hundreds of rows (all still move on drop).
      const ghostItems: DragItem[] = []
      for (const item of items) {
        if (ghostItems.length >= MAX_DRAG_GHOST_ITEMS) break
        if (movedSet.has(item.key)) ghostItems.push(item)
      }
      let lastGhostRect: DOMRect | null = null
      for (const item of ghostItems) {
        const r = item.el.getBoundingClientRect()
        lastGhostRect = r
        const ghost = item.el.cloneNode(true) as HTMLElement
        if (stripSelector) {
          for (const attr of stripAttrs) ghost.removeAttribute(attr)
          for (const el of Array.from(ghost.querySelectorAll(stripSelector))) {
            for (const attr of stripAttrs) el.removeAttribute(attr)
          }
        }
        ghost.classList.remove(DRAG_CLASSES.source, DRAG_CLASSES.sourceSecondary, DRAG_CLASSES.kbdGrabbed)
        ghost.classList.add(DRAG_CLASSES.ghost)
        ghost.style.position = 'fixed'
        ghost.style.left = `${r.left}px`
        ghost.style.top = `${r.top}px`
        ghost.style.width = `${r.width}px`
        ghost.style.height = `${r.height}px`
        ghost.style.margin = '0'
        ghost.style.boxSizing = 'border-box'
        overlay.appendChild(ghost)
      }
      const hiddenCount = moved.length - ghostItems.length
      if (hiddenCount > 0) {
        const more = doc.createElement('div')
        more.className = 'latm-drag-ghost-more'
        more.setAttribute('data-latm-drag-ghost-more', String(hiddenCount))
        more.textContent = `+${hiddenCount} more`
        if (lastGhostRect) {
          more.style.left = `${lastGhostRect.left + 12}px`
          more.style.top = `${lastGhostRect.bottom + 4}px`
        }
        overlay.appendChild(more)
      }
      doc.body.appendChild(overlay)
      overlayEl = overlay

      indicatorEl = mountDropIndicator(doc)
      if (opts.abovePopovers) {
        overlay.classList.add('latm-drag-above-popovers')
        indicatorEl.classList.add('latm-drag-above-popovers')
      }
      indicatorVertical = false
      setDraggingActive(doc, true)
      for (const item of items) {
        if (movedSet.has(item.key)) item.el.classList.add(DRAG_CLASSES.source)
        else if (secondaryKeys?.has(item.key)) item.el.classList.add(DRAG_CLASSES.sourceSecondary)
      }
      doc.addEventListener('scroll', invalidateRects, true)

      if (hasRaf) {
        lastFrameTime = 0
        rafId = win.requestAnimationFrame(stepAutoScroll)
      }
    }

    const cleanup = (keepOverlayForSnapback = false) => {
      doc.removeEventListener('pointermove', onPointerMove as EventListener, true)
      doc.removeEventListener('pointerup', onPointerUp as EventListener, true)
      doc.removeEventListener('pointercancel', onPointerCancel as EventListener, true)
      doc.removeEventListener('keydown', onDragEscape, true)
      doc.removeEventListener('scroll', invalidateRects, true)
      captureEl.removeEventListener('lostpointercapture', onLostCapture)
      if (rafId !== null && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId)
        rafId = null
      }
      if (
        activePointerId !== null &&
        typeof captureEl.hasPointerCapture === 'function' &&
        typeof captureEl.releasePointerCapture === 'function'
      ) {
        try {
          if (captureEl.hasPointerCapture(activePointerId)) captureEl.releasePointerCapture(activePointerId)
        } catch {
          // Ignore release failure
        }
      }
      setDraggingActive(doc, false)
      pendingDropUpdate = false
      for (const item of items) {
        item.el.classList.remove(DRAG_CLASSES.source, DRAG_CLASSES.sourceSecondary)
      }
      if (!keepOverlayForSnapback) overlayEl?.remove()
      overlayEl = null
      applyIndicator(null)
      indicatorEl?.remove()
      indicatorEl = null
      rectCache = new Map()
      if (dragging) adapter.onDragEnd?.()
      if (cancelSession === cancel) {
        cancelSession = null
        pointerSessions.delete(doc)
      }
    }

    /** Ends the session with a snap-back of the ghost and an announcement, when lifted. */
    const abort = () => {
      const wasDragging = dragging
      const snapOverlay = overlayEl
      cleanup(wasDragging)
      if (wasDragging) {
        animateSnapback(win, snapOverlay, currentDx, currentDy)
        announce('Reorder canceled.')
      }
    }

    const onPointerMove = (moveEv: PointerEvent) => {
      if (!isSamePointer(moveEv)) return
      const cx = typeof moveEv.clientX === 'number' ? moveEv.clientX : startX
      const cy = typeof moveEv.clientY === 'number' ? moveEv.clientY : startY
      lastClientX = cx
      lastClientY = cy

      if (!dragging) {
        if (Math.hypot(cx - startX, cy - startY) < DRAG_THRESHOLD_PX) return
        moveEv.preventDefault()
        beginDrag()
      }

      moveEv.preventDefault()
      if (hasRaf && dropComputedThisFrame) {
        moveOverlay(cx, cy)
        pendingDropUpdate = true
        return
      }
      updateDropTarget(cx, cy)
      dropComputedThisFrame = hasRaf
    }

    const onPointerUp = (upEv: PointerEvent) => {
      if (!isSamePointer(upEv)) return
      // Flush a coalesced move so a fast flick never drops at a stale target.
      if (dragging) {
        if (typeof upEv.clientX === 'number') lastClientX = upEv.clientX
        if (typeof upEv.clientY === 'number') lastClientY = upEv.clientY
        if (pendingDropUpdate || lastClientX !== startX + currentDx || lastClientY !== startY + currentDy) {
          updateDropTarget(lastClientX, lastClientY)
        }
      }
      const wasDragging = dragging
      const finalDrop = currentDrop
      const finalMoved = [...moved]
      const snapOverlay = overlayEl
      cleanup(wasDragging && finalDrop === null)
      if (!wasDragging) return

      upEv.preventDefault()
      upEv.stopPropagation()

      // Swallow the click that follows the drag's pointerup on the pressed item.
      let suppressNextClick = true
      const onPostDragClick = (clickEv: MouseEvent) => {
        if (!suppressNextClick) return
        suppressNextClick = false
        clickEv.preventDefault()
        clickEv.stopPropagation()
        pressed.el.removeEventListener('click', onPostDragClick, true)
      }
      pressed.el.addEventListener('click', onPostDragClick, true)
      setTimeout(() => {
        suppressNextClick = false
        pressed.el.removeEventListener('click', onPostDragClick, true)
      }, 0)

      if (finalDrop === null) {
        animateSnapback(win, snapOverlay, currentDx, currentDy)
        return
      }
      adapter.commit(finalDrop, finalMoved)
    }

    const onPointerCancel = (cancelEv: PointerEvent) => {
      if (!isSamePointer(cancelEv)) return
      abort()
    }

    const onDragEscape = (keyEv: KeyboardEvent) => {
      if (keyEv.key !== 'Escape') return
      keyEv.preventDefault()
      keyEv.stopPropagation()
      abort()
    }

    const onLostCapture = () => {
      if (cancelSession !== cancel) return
      const wasDragging = dragging
      cleanup()
      if (wasDragging) announce('Reorder canceled.')
    }

    const cancel = () => cleanup()
    cancelSession = cancel
    pointerSessions.add(doc)
    doc.addEventListener('pointermove', onPointerMove as EventListener, true)
    doc.addEventListener('pointerup', onPointerUp as EventListener, true)
    doc.addEventListener('pointercancel', onPointerCancel as EventListener, true)
    doc.addEventListener('keydown', onDragEscape, true)
    captureEl.addEventListener('lostpointercapture', onLostCapture)
  }

  // ---------------------------------------------------------------------------------------
  // Keyboard grab-move-drop on handles.
  // ---------------------------------------------------------------------------------------
  const onHandleKeyDown = (e: KeyboardEvent, item: DragItem) => {
    const handle = item.handle
    if (!handle) return
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      e.stopPropagation()
      const { id, title } = adapter.describe(item.key)
      if (grabFor(item.key)) {
        keyboardGrabs.delete(doc)
        setGrabbed(item, false)
        announce(`Dropped ${id} ${title}.`)
      } else {
        keyboardGrabs.set(doc, { scope, key: item.key, refocus: false, announcement: null, focus: null })
        setGrabbed(item, true)
        announce(`Picked up ${id} ${title}. ${opts.keyboardHelp}`)
      }
      return
    }

    const grab = grabFor(item.key)
    if (!grab) return

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      keyboardGrabs.delete(doc)
      setGrabbed(item, false)
      announce(`Reorder canceled for ${adapter.describe(item.key).id}.`)
      return
    }

    const dir = ARROW_DIRECTIONS[e.key]
    if (!dir) return
    const step = adapter.keyboardStep(item.key, dir)
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    if (step.drop === undefined) {
      if (step.message) announce(step.message)
      return
    }

    // Committing usually re-renders the list synchronously: the new binding refocuses this
    // item's handle and announces the move (see the restore at the end of `bindDragReorder`).
    grab.refocus = true
    grab.announcement = step.message ?? null
    adapter.commit(step.drop, [item.key])
    if (doc.querySelector('[data-latm-modal]')) {
      // The commit asked first (e.g. remove the sort): end the grab.
      keyboardGrabs.delete(doc)
      setGrabbed(item, false)
    } else if (handle.isConnected) {
      grab.refocus = false
    }
  }

  // ---------------------------------------------------------------------------------------
  // Delegated listeners.
  // ---------------------------------------------------------------------------------------
  // Keep focus where it is and Logseq's outliner (and row click-to-select) out of handles.
  const onSwallow = (e: Event) => {
    if (!handleItemFor(asHostElement(e.target))) return
    e.preventDefault()
    e.stopPropagation()
  }

  const onClick = (e: MouseEvent) => {
    onSwallow(e)
    const item = handleItemFor(asHostElement(e.target))
    if (item?.handle && !lastPressDragged) opts.onHandleClick?.(item.key, item.handle)
  }

  const onPointerDown = (e: PointerEvent) => {
    if (!cancelSession) lastPressDragged = false
    const target = asHostElement(e.target)
    const item = target ? adapter.itemFor(target) : null
    if (!target || !item) return
    startPointerDrag(e, item, Boolean(item.handle && item.handle.contains(target)))
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const item = handleItemFor(asHostElement(e.target))
    if (item) onHandleKeyDown(e, item)
  }

  // A handle losing focus drops an un-moved keyboard grab.
  const onFocusOut = (e: FocusEvent) => {
    if (preserveGrab) return
    const item = handleItemFor(asHostElement(e.target))
    const grab = item ? grabFor(item.key) : null
    if (!item || !grab || grab.refocus) return
    keyboardGrabs.delete(doc)
    setGrabbed(item, false)
  }

  // Reveal the whole item when keyboard focus enters its handle.
  const onFocusIn = (e: FocusEvent) => {
    const target = asHostElement(e.target)
    if (!target || typeof target.matches !== 'function') return
    try {
      if (!target.matches(':focus-visible')) return
    } catch {
      // `:focus-visible` unsupported: reveal on any focus.
    }
    const item = handleItemFor(target)
    if (item && item.handle === target) item.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  container.addEventListener('mousedown', onSwallow)
  container.addEventListener('click', onClick)
  container.addEventListener('pointerdown', onPointerDown)
  container.addEventListener('keydown', onKeyDown)
  container.addEventListener('focusout', onFocusOut)
  container.addEventListener('focusin', onFocusIn)

  // ---------------------------------------------------------------------------------------
  // Restore a keyboard grab across the re-render a keyboard move caused.
  // ---------------------------------------------------------------------------------------
  const grab = keyboardGrabs.get(doc)
  if (grab && grab.scope === scope) {
    const grabbed = adapter.item(grab.key)
    if (grabbed?.handle) setGrabbed(grabbed, true)
    if (grabbed && grab.refocus) {
      if (container.isConnected) {
        if (grabbed.handle) {
          // Keep the moved item in view; don't let a scroll anchor pass scroll it back.
          opts.beforeRefocus?.()
          grabbed.el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
          grabbed.handle.focus({ preventScroll: true })
        }
        grab.refocus = false
        grab.focus = null
      } else {
        // Detached (full view re-render): `flushPendingKeyboardGrabFocus` finishes it.
        grab.focus = grabbed.handle ? { el: grabbed.el, handle: grabbed.handle } : null
      }
    } else if (!grabbed) {
      keyboardGrabs.delete(doc)
    }
    if (grab.announcement) {
      const message = grab.announcement
      grab.announcement = null
      announce(message)
    }
  }

  return {
    destroy() {
      cancelSession?.()
      // A keyboard move can re-render after `commit` returned (writes are async), and more than
      // once (parent, then rank). While the grabbed handle has focus, ask the next binding to
      // refocus it. A re-render is synchronous, so drop the request when none follows (the view
      // was closed).
      const current = keyboardGrabs.get(doc)
      if (current?.scope === scope && !current.refocus && grabbedHandle && grabbedHandle === doc.activeElement) {
        current.refocus = true
        queueMicrotask(() => {
          current.refocus = false
          current.focus = null
        })
      }
      if (announceTimer !== null) {
        clearTimeout(announceTimer)
        announceTimer = null
      }
      container.removeEventListener('mousedown', onSwallow)
      container.removeEventListener('click', onClick)
      container.removeEventListener('pointerdown', onPointerDown)
      container.removeEventListener('keydown', onKeyDown)
      container.removeEventListener('focusout', onFocusOut)
      container.removeEventListener('focusin', onFocusIn)
      container.removeAttribute('data-drop')
      liveRegion.remove()
    },
    isActive: () => cancelSession !== null,
    refreshItems(changed) {
      const current = keyboardGrabs.get(doc)
      for (const item of changed) {
        if (item.handle) setGrabbed(item, current?.scope === scope && current.key === item.key)
      }
    },
    preservingGrab(fn) {
      const prev = preserveGrab
      preserveGrab = true
      try {
        fn()
      } finally {
        preserveGrab = prev
      }
    },
  }
}
