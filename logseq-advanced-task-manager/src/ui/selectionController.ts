import { asHostElement } from './dom'
import { hasAnyActivePopover } from './popoverManager'

/**
 * Entity-agnostic checkbox multi-select engine shared by the Tasks list (`groupedList.ts`) and
 * the Projects pane (`projectSelection.ts`). Callers keep their own bulk-edit bars and pass
 * `onChange` to re-render them.
 *
 * Interaction contract:
 * - Checkbox click toggles one item and sets the range anchor; `Shift+Click` (with an anchor)
 *   adds the contiguous range of rendered items between the anchor and the target.
 * - Checkbox `mousedown` toggles immediately and starts a pointer sweep: moving over other items
 *   applies the same select/deselect to the range from the start item (the synthetic `click`
 *   that follows is swallowed).
 * - Group checkboxes select every item of their group, or clear the group when all are selected.
 * - `selectAll()` (the bulk bars' **Select all**) selects every rendered item, across groups.
 * - With `rowClickSelect`, clicking anywhere on an item while a selection exists adds it to the
 *   selection (capture phase) instead of triggering the clicked control.
 * - `Escape` clears the selection. The event is consumed only when no popover, modal or drawer is
 *   open (`hasOpenPluginOverlay`), focus is not in a text field (Hub and card searches aside), and
 *   `shouldYieldEscape` says nothing else needs it, so those still get their own Escape. A comment's
 *   edit form or delete confirmation with focus goes first: the selection stays until the next `Escape`.
 * - With `dismissOnOutsideClick`, a pointer down outside the items, group checkboxes, the bulk bar
 *   and overlay dialogs clears the selection.
 * - While a bulk bar's `...` menu is open, `Escape` and an outside press only close the menu.
 *
 * Selection state (`selected`, `anchor`) is owned by the caller so it can survive re-renders.
 * Items are re-registered on every render between `beginRender()` and `endRender()`.
 */

/** Plugin overlays (modals, popovers, drawers, autocomplete) that own their own Escape / clicks. */
export const OVERLAY_CONTEXT_SELECTOR =
  '[data-latm-mount="modal"], [data-latm-mount="hub-popover"], [data-latm-mount="status-popover"], [data-latm-mount="date-popover"], [data-latm-mount="picker-popover"], .latm-popover, .latm-modal-backdrop, .latm-drawer-backdrop, .latm-settings-drawer, .latm-autocomplete-menu'
/** `data-latm-mount` of the bulk bars' `...` menu (`bulkBar.ts`). */
export const BULK_MENU_MOUNT = 'bulk-bar-menu'
/** Pointer targets that never dismiss a selection: the bulk bar plus overlay dialogs. */
export const SELECTION_CONTEXT_SELECTOR = `[data-latm-bulk-bar="true"], ${OVERLAY_CONTEXT_SELECTOR}`

/**
 * Marks the search input of a Hub topbar or a detail page's Tasks / Subtasks card. It leaves
 * `Escape` to the window listeners (`hubSearchEscape.ts`, T-21236, T-21284), so unlike other text
 * fields it does not own the key.
 */
export const HUB_SEARCH_INPUT_ATTR = 'data-latm-hub-search'

/** Text fields that own their `Escape`. */
export const TEXT_INPUT_SELECTOR = `input:not([type="checkbox"]):not([${HUB_SEARCH_INPUT_ATTR}]), textarea, select`

/**
 * A comment's inline delete confirmation (`ui/commentThread.ts`): holds focus on its buttons while
 * open and cancels on `Escape`.
 */
export const COMMENT_CONFIRM_SELECTOR = '.latm-comment-confirm'

/** A comment's open edit form (`ui/commentThread.ts`): cancels on `Escape`. */
export const COMMENT_EDIT_SELECTOR = '.latm-comment-edit'

/**
 * The comment edit form an `Escape` is for: the focused one, else the last one shown. One in a
 * collapsed section (ours or Logseq's) only counts while focused.
 */
export function findOpenCommentEdit(doc: Document): HTMLElement | null {
  const focused = asHostElement(doc.activeElement)?.closest<HTMLElement>(COMMENT_EDIT_SELECTOR)
  if (focused) return focused
  const shown = Array.from(doc.querySelectorAll<HTMLElement>(COMMENT_EDIT_SELECTOR)).filter(
    (el) => !el.closest('[hidden], .hidden')
  )
  return shown.at(-1) ?? null
}

/** Whether a plugin popover, modal, drawer or autocomplete is open and owns `Escape`. */
export function hasOpenPluginOverlay(doc: Document): boolean {
  return hasAnyActivePopover() || Boolean(doc.querySelector(OVERLAY_CONTEXT_SELECTOR))
}

/** The host window plus the plugin iframe's own, so `Escape` works wherever focus is. */
export function escapeKeyTargets(doc: Document): Array<Window | Document> {
  const win = doc.defaultView || window
  const targets: Array<Window | Document> = [win]
  if (typeof window !== 'undefined' && window !== win) targets.push(window)
  if (!doc.defaultView) targets.push(doc)
  return targets
}

export interface SelectionControllerOptions {
  doc: Document
  /** Element that hosts the items; gets `latm-has-selection` (+ `latm-selection-row-click`). */
  rootEl: HTMLElement
  selected: Set<string>
  anchor: { current: string | null }
  /** Class toggled on each selected item element. */
  selectedClass: string
  /** Item elements (matched with `closest`) that count as "inside" for outside-click dismissal. */
  itemSelector: string
  /** Click-to-select rows while a selection exists (also toggles `latm-selection-row-click`). */
  rowClickSelect: boolean
  /** Targets inside an item that keep their own click while selecting (with `rowClickSelect`). */
  rowClickIgnoreSelector?: string
  dismissOnOutsideClick: boolean
  /**
   * Pointer-sweep hit test: `'rows'` picks the first item whose bottom edge is below the pointer
   * (vertical lists; past the end = last item), `'rects'` the item whose rect contains the pointer
   * (wrapping grids; misses are ignored).
   */
  sweepHitTest: 'rows' | 'rects'
  /** Extra reason to let an `Escape` through unconsumed (the selection still clears). */
  shouldYieldEscape?: () => boolean
  /** Runs after every DOM sync (re-render the bulk bar, notify listeners). */
  onChange: () => void
}

interface SelectionItem {
  key: string
  itemEl: HTMLElement
  checkboxEl: HTMLInputElement
}

interface SelectionGroup {
  keys: readonly string[]
  checkboxEl: HTMLInputElement
}

const controllersByOwner = new WeakMap<object, SelectionController>()
/**
 * The newest controller for each caller-owned `selected` Set. Callers keep that Set across
 * re-renders and build a fresh controller per render, so an async action started from an older
 * render (e.g. a bulk Clone whose created pages re-render the list before it resolves) may still
 * hold a destroyed controller; its `clear()` is forwarded here (see `clear`).
 */
const liveControllerBySelection = new WeakMap<Set<string>, SelectionController>()

/**
 * Binds `controller` to `owner` (e.g. a Hub or list container), destroying the controller bound
 * there before. Pair with `destroySelectionController(owner)` in the owner's resource cleanup.
 */
export function bindSelectionController(owner: object, controller: SelectionController): void {
  const previous = controllersByOwner.get(owner)
  if (previous && previous !== controller) previous.destroy()
  controllersByOwner.set(owner, controller)
}

export function destroySelectionController(owner: object): void {
  const controller = controllersByOwner.get(owner)
  if (!controller) return
  controllersByOwner.delete(owner)
  controller.destroy()
}

export class SelectionController {
  private readonly opts: SelectionControllerOptions
  private readonly doc: Document
  private readonly win: Window
  private items: SelectionItem[] = []
  private groups: SelectionGroup[] = []
  private readonly cleanups: Array<() => void> = []
  private sweepCleanup: (() => void) | null = null
  private destroyed = false

  constructor(opts: SelectionControllerOptions) {
    this.opts = opts
    this.doc = opts.doc
    this.win = (opts.doc.defaultView || window) as Window
    liveControllerBySelection.set(opts.selected, this)
    this.attachEscapeListener()
    if (opts.dismissOnOutsideClick) this.attachOutsideClickListener()
  }

  get selected(): Set<string> {
    return this.opts.selected
  }

  get size(): number {
    return this.opts.selected.size
  }

  /** Forgets the previous render's items and groups and ends any pointer sweep. */
  beginRender(): void {
    this.sweepCleanup?.()
    this.items = []
    this.groups = []
  }

  /** Drops selections (and the anchor) not rendered since `beginRender()`, then syncs the DOM. */
  endRender(): void {
    const rendered = new Set(this.items.map((it) => it.key))
    const { selected, anchor } = this.opts
    for (const key of Array.from(selected)) {
      if (!rendered.has(key)) selected.delete(key)
    }
    if (anchor.current && !rendered.has(anchor.current)) anchor.current = null
    this.sync()
  }

  /** Selected keys in rendered order. */
  getSelectedKeys(): string[] {
    return this.items.filter((it) => this.opts.selected.has(it.key)).map((it) => it.key)
  }

  /**
   * Registers a rendered item (in visual order) and wires its checkbox: toggle, `Shift+Click`
   * range, pointer sweep, and, with `rowClickSelect`, click-to-select on the item element.
   */
  registerItem(key: string, itemEl: HTMLElement, checkboxEl: HTMLInputElement): void {
    this.items.push({ key, itemEl, checkboxEl })
    this.wireItem(key, itemEl, checkboxEl)
  }

  /**
   * Swaps the elements of an already registered item (an in-place row patch) and wires the
   * new ones, keeping its position, selection and anchor. Returns `false` when `key` is not
   * registered. Call `sync()` afterwards to apply the selected state to the new elements.
   */
  replaceItem(key: string, itemEl: HTMLElement, checkboxEl: HTMLInputElement): boolean {
    const item = this.items.find((it) => it.key === key)
    if (!item) return false
    item.itemEl = itemEl
    item.checkboxEl = checkboxEl
    this.wireItem(key, itemEl, checkboxEl)
    return true
  }

  private wireItem(key: string, itemEl: HTMLElement, checkboxEl: HTMLInputElement): void {
    const { selected, anchor } = this.opts

    if (this.opts.rowClickSelect) {
      const ignore = this.opts.rowClickIgnoreSelector
      itemEl.addEventListener(
        'click',
        (e) => {
          if (selected.size === 0) return
          if (ignore && asHostElement(e.target)?.closest(ignore)) return
          e.preventDefault()
          e.stopPropagation()
          this.selectForRowClick(key, e.shiftKey)
        },
        true
      )
    }

    let skipClick = false
    checkboxEl.addEventListener('mousedown', (downEv) => {
      if (downEv.button !== 0) return
      downEv.preventDefault()
      downEv.stopPropagation()
      skipClick = true
      if (downEv.shiftKey && anchor.current) {
        this.selectRange(anchor.current, key, true)
        this.sync()
        return
      }
      this.startSweep(key)
    })
    checkboxEl.addEventListener('click', (e) => {
      e.stopPropagation()
      if (skipClick) {
        skipClick = false
        e.preventDefault()
        return
      }
      if (e.shiftKey && anchor.current) {
        this.selectRange(anchor.current, key, true)
      } else {
        this.toggleKey(key)
      }
      this.sync()
    })
  }

  /**
   * Registers a group select-all checkbox. `keys` is read on every toggle/sync, so a caller may
   * pass an array it fills while rendering the group's items.
   */
  registerGroup(keys: readonly string[], checkboxEl: HTMLInputElement): void {
    this.groups.push({ keys, checkboxEl })
    let skipClick = false
    checkboxEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      skipClick = true
      this.toggleGroup(keys)
    })
    checkboxEl.addEventListener('click', (e) => {
      e.stopPropagation()
      if (skipClick) {
        skipClick = false
        e.preventDefault()
        return
      }
      this.toggleGroup(keys)
    })
  }

  /** Toggles one key and makes it the range anchor (no DOM sync). */
  toggleKey(key: string): void {
    const { selected, anchor } = this.opts
    if (selected.has(key)) selected.delete(key)
    else selected.add(key)
    anchor.current = key
  }

  /** Adds (or removes) every rendered item between two keys, inclusive (no DOM sync). */
  selectRange(fromKey: string, toKey: string, select = true): void {
    const fromIdx = this.items.findIndex((it) => it.key === fromKey)
    const toIdx = this.items.findIndex((it) => it.key === toKey)
    if (fromIdx === -1 || toIdx === -1) return
    this.applyRange(fromIdx, toIdx, select)
  }

  /**
   * Selects all `keys`, or clears them when every one is already selected; then syncs.
   * Selecting moves the anchor to the first key.
   */
  toggleGroup(keys: readonly string[]): void {
    if (keys.length === 0) return
    const { selected, anchor } = this.opts
    if (keys.every((key) => selected.has(key))) {
      for (const key of keys) selected.delete(key)
    } else {
      for (const key of keys) selected.add(key)
      anchor.current = keys[0]
    }
    this.sync()
  }

  /** Whether every registered item is selected (`false` when there are none). */
  isAllSelected(): boolean {
    return this.items.length > 0 && this.items.every((it) => this.opts.selected.has(it.key))
  }

  /**
   * Selects every registered item, across groups; then syncs. Only rendered, selectable items are
   * registered, so filtered-out items, those in collapsed groups or under collapsed parents, and
   * dimmed context rows are left out. An existing range anchor is kept.
   */
  selectAll(): void {
    if (this.items.length === 0) return
    const { selected, anchor } = this.opts
    for (const it of this.items) selected.add(it.key)
    anchor.current ??= this.items[0].key
    this.sync()
  }

  /**
   * Row click while selecting: `Shift` extends from the anchor, otherwise adds the row and makes it
   * the anchor. Returns `false` (doing nothing) when there is no selection.
   */
  selectForRowClick(key: string, shiftKey: boolean): boolean {
    const { selected, anchor } = this.opts
    if (selected.size === 0) return false
    if (shiftKey && anchor.current) {
      this.selectRange(anchor.current, key, true)
    } else {
      selected.add(key)
      anchor.current = key
    }
    this.sync()
    return true
  }

  /**
   * Clears the selection and syncs the DOM. On a destroyed controller this clears through the
   * live controller of the same `selected` Set, so the bulk bar and row state that are on screen
   * update; clearing only the Set would leave them showing while the live controller's Escape and
   * outside-click handlers ignore the now-empty selection.
   */
  clear(): void {
    const live = liveControllerBySelection.get(this.opts.selected)
    if (this.destroyed && live && live !== this) {
      live.clear()
      return
    }
    this.opts.selected.clear()
    this.opts.anchor.current = null
    this.sync()
  }

  /** Syncs checkboxes, selected classes, group tri-states and root classes, then `onChange`. */
  sync(): void {
    const { selected, rootEl, selectedClass } = this.opts
    const hasSelection = selected.size > 0
    rootEl.classList.toggle('latm-has-selection', hasSelection)
    rootEl.classList.toggle('latm-selection-row-click', this.opts.rowClickSelect && hasSelection)
    for (const it of this.items) {
      const isSel = selected.has(it.key)
      it.checkboxEl.checked = isSel
      it.itemEl.classList.toggle(selectedClass, isSel)
    }
    for (const grp of this.groups) {
      const total = grp.keys.length
      let selCount = 0
      for (const key of grp.keys) {
        if (selected.has(key)) selCount++
      }
      grp.checkboxEl.disabled = total === 0
      grp.checkboxEl.checked = total > 0 && selCount === total
      grp.checkboxEl.indeterminate = selCount > 0 && selCount < total
    }
    this.opts.onChange()
  }

  /** Runs `fn` when the controller is destroyed. */
  onDestroy(fn: () => void): void {
    this.cleanups.push(fn)
  }

  /** Removes every document/window listener (idempotent). */
  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    if (liveControllerBySelection.get(this.opts.selected) === this) {
      liveControllerBySelection.delete(this.opts.selected)
    }
    this.sweepCleanup?.()
    for (const fn of this.cleanups.splice(0)) {
      try {
        fn()
      } catch {
        // Ignore cleanup error
      }
    }
  }

  private applyRange(fromIdx: number, toIdx: number, select: boolean): void {
    const { selected } = this.opts
    for (let i = Math.min(fromIdx, toIdx); i <= Math.max(fromIdx, toIdx); i++) {
      const key = this.items[i].key
      if (select) selected.add(key)
      else selected.delete(key)
    }
  }

  /** Toggles `key`, then extends that same select/deselect over the items the pointer sweeps. */
  private startSweep(key: string): void {
    const { selected } = this.opts
    const startIdx = this.items.findIndex((it) => it.key === key)
    const willSelect = !selected.has(key)
    const baseSelected = new Set(selected)
    this.toggleKey(key)
    this.sync()

    const onMove = (moveEv: MouseEvent) => {
      if (startIdx === -1 || this.items.length === 0) return
      const hoverIdx = this.hitTest(moveEv.clientX, moveEv.clientY)
      if (hoverIdx === -1) return
      selected.clear()
      for (const k of baseSelected) selected.add(k)
      this.applyRange(startIdx, hoverIdx, willSelect)
      this.sync()
    }
    const win = this.win
    const cleanup = () => {
      win.removeEventListener('mousemove', onMove, true)
      win.removeEventListener('mouseup', cleanup, true)
      if (this.sweepCleanup === cleanup) this.sweepCleanup = null
    }
    this.sweepCleanup?.()
    this.sweepCleanup = cleanup
    win.addEventListener('mousemove', onMove, true)
    win.addEventListener('mouseup', cleanup, true)
  }

  private hitTest(clientX: number, clientY: number): number {
    if (this.opts.sweepHitTest === 'rects') {
      return this.items.findIndex((it) => {
        const r = it.itemEl.getBoundingClientRect()
        return clientY >= r.top && clientY <= r.bottom && clientX >= r.left && clientX <= r.right
      })
    }
    for (let i = 0; i < this.items.length; i++) {
      if (clientY <= this.items[i].itemEl.getBoundingClientRect().bottom) return i
    }
    return this.items.length - 1
  }

  /** These listeners run before the menu's own, which close it. */
  private isBulkMenuOpen(): boolean {
    return this.doc.querySelector(`[data-latm-mount="${BULK_MENU_MOUNT}"]`) !== null
  }

  private attachEscapeListener(): void {
    const { doc } = this
    const keyTargets = escapeKeyTargets(doc)
    const onEscape = (e: KeyboardEvent) => {
      if (this.opts.selected.size === 0) return
      if (e.key !== 'Escape' && e.key !== 'Esc' && e.code !== 'Escape') return
      if (this.isBulkMenuOpen()) return
      const activeEl = asHostElement(doc.activeElement)
      if (activeEl?.closest(`${COMMENT_CONFIRM_SELECTOR}, ${COMMENT_EDIT_SELECTOR}`)) return
      const hasOpenOverlay = hasOpenPluginOverlay(doc)
      const inTextInput = Boolean(activeEl?.matches(TEXT_INPUT_SELECTOR))
      if (!hasOpenOverlay && !inTextInput && !this.opts.shouldYieldEscape?.()) {
        e.preventDefault()
        e.stopPropagation()
      }
      this.clear()
    }
    for (const target of keyTargets) {
      target.addEventListener('keydown', onEscape as EventListener, true)
    }
    this.cleanups.push(() => {
      for (const target of keyTargets) {
        target.removeEventListener('keydown', onEscape as EventListener, true)
      }
    })
  }

  private attachOutsideClickListener(): void {
    const { rootEl, itemSelector } = this.opts
    const pointerTarget: Window | Document = this.doc.defaultView || this.doc
    const insideSelector = `${itemSelector}, .latm-group-select`
    const onPointerDown = (e: Event) => {
      if (this.opts.selected.size === 0 || this.isBulkMenuOpen()) return
      const targetEl = asHostElement(e.target)
      const inItems = Boolean(
        targetEl && rootEl.contains(targetEl) && targetEl.closest(insideSelector)
      )
      const inContextDialog = Boolean(targetEl?.closest(SELECTION_CONTEXT_SELECTOR))
      if (inItems || inContextDialog) return
      this.clear()
    }
    pointerTarget.addEventListener('pointerdown', onPointerDown, true)
    pointerTarget.addEventListener('mousedown', onPointerDown, true)
    this.cleanups.push(() => {
      pointerTarget.removeEventListener('pointerdown', onPointerDown, true)
      pointerTarget.removeEventListener('mousedown', onPointerDown, true)
    })
  }
}
