/**
 * Shared keyboard highlight for picker lists (U-66): the priority, status, project, task link and
 * option (labels, custom select / multi-select) pickers all move one "active" row with the arrow
 * keys and pick it with `Enter`. (The Page link picker's inline results use
 * `PageAutocompleteController`, which follows the same rules with its own `latm-page-ac-selected`
 * class.)
 *
 * Rules every picker follows:
 * - It opens with no row highlighted (`ListNavigation` starts empty).
 * - `ArrowDown` / `ArrowUp` move the highlight through `rows()`, wrapping at both ends; from no
 *   highlight, `ArrowDown` starts at the first row and `ArrowUp` at the last. A picker with a
 *   search input handles the keys on that input, so focus never leaves it.
 * - Typing re-renders the rows and calls `highlightFirst()` (a non-empty query) or `clear()`
 *   (an empty one).
 * - `Enter` with a row highlighted runs `onActivate` (default: the row's `click()`, i.e. exactly
 *   what a mouse click does); with none highlighted it is left to the picker's own handler.
 *
 * - Moving the mouse over a row moves the highlight there (`bindHover`), and the arrows continue
 *   from it. An arrow key puts the bound containers in keyboard mode (`KEYBOARD_NAV_ATTR`): the
 *   CSS then drops the plain `:hover` look, so the row still under a resting mouse no longer
 *   looks highlighted; the next real mouse move ends keyboard mode. Only a mousemove that changed
 *   the pointer position counts, so rows scrolled under a resting mouse never take the highlight.
 * - `Shift+ArrowDown` / `Shift+ArrowUp` move the highlight like the plain arrows (they never
 *   select text in the search input); `Shift+Enter` is left alone.
 *
 * The highlight is the `latm-popover-item-active` class (same look as `:hover`). Rows are found
 * again on every call, so re-rendering is fine: `refresh('keep')` re-highlights the row with the
 * same key (its text by default), or nothing when that row is gone.
 */

export const ACTIVE_ROW_CLASS = 'latm-popover-item-active'
/** Set on hover containers while the arrow keys, not the mouse, drive the highlight (styles.ts). */
export const KEYBOARD_NAV_ATTR = 'data-latm-kbd-nav'

/**
 * Calls `onMove(target)` for mousemoves inside `container` that actually moved the pointer
 * (browsers may send a mousemove / mouseover when content scrolls under a resting mouse).
 */
export function onRealMouseMove(container: HTMLElement, onMove: (target: Node) => void): void {
  let last: { x: number; y: number } | null = null
  container.addEventListener('mousemove', (e) => {
    if (last && last.x === e.clientX && last.y === e.clientY) return
    last = { x: e.clientX, y: e.clientY }
    if (e.target) onMove(e.target as Node)
  })
}

export interface ListNavigationOptions {
  /** The selectable rows, top to bottom, as currently rendered. */
  rows: () => HTMLElement[]
  /** Runs for `Enter` on the highlighted row. Default: `row.click()`. */
  onActivate?: (row: HTMLElement) => void
  /** Identifies a row across re-renders for `refresh('keep')`. Default: its `textContent`. */
  keyOf?: (row: HTMLElement) => string
}

export class ListNavigation {
  private readonly rowsOf: () => HTMLElement[]
  private readonly onActivate: (row: HTMLElement) => void
  private readonly keyOf: (row: HTMLElement) => string
  private active: HTMLElement | null = null
  private readonly hoverContainers: HTMLElement[] = []
  private activeKey: string | null = null

  constructor(opts: ListNavigationOptions) {
    this.rowsOf = opts.rows
    this.onActivate = opts.onActivate ?? ((row) => row.click())
    this.keyOf = opts.keyOf ?? ((row) => row.textContent ?? '')
  }

  /** The highlighted row, or null (also once it was re-rendered away). */
  get activeRow(): HTMLElement | null {
    return this.active && this.rowsOf().includes(this.active) ? this.active : null
  }

  /**
   * Moves the highlight to the row under a moving mouse (delegated on `container`, so
   * re-rendered rows need no new listeners) and ends keyboard mode. Hover never scrolls the list.
   */
  bindHover(container: HTMLElement): void {
    this.hoverContainers.push(container)
    onRealMouseMove(container, (target) => {
      this.setKeyboardMode(false)
      const row = this.rowsOf().find((r) => r.contains(target))
      if (row && row !== this.active) this.set(row, { scroll: false })
    })
  }

  private setKeyboardMode(on: boolean): void {
    for (const c of this.hoverContainers) c.toggleAttribute(KEYBOARD_NAV_ATTR, on)
  }

  /** Highlights `row` (null: none), scrolling it into view unless `scroll` is false. */
  set(row: HTMLElement | null, opts: { scroll?: boolean } = {}): void {
    if (this.active && this.active !== row) this.active.classList.remove(ACTIVE_ROW_CLASS)
    this.active = row
    this.activeKey = row ? this.keyOf(row) : null
    if (!row) return
    row.classList.add(ACTIVE_ROW_CLASS)
    // Not in jsdom; `nearest` keeps a visible row where it is.
    if (opts.scroll !== false) row.scrollIntoView?.({ block: 'nearest' })
  }

  clear(): void {
    this.set(null)
  }

  /** Highlights the first row matching `prefer` if any, else the first row (none when empty). */
  highlightFirst(prefer?: (row: HTMLElement) => boolean): void {
    const rows = this.rowsOf()
    this.set((prefer && rows.find(prefer)) ?? rows[0] ?? null)
  }

  /** After a re-render: `'keep'` re-highlights the row with the same key (or none), `'none'` clears. */
  refresh(mode: 'keep' | 'none'): void {
    const key = this.activeKey
    if (mode === 'none' || key === null) {
      this.clear()
      return
    }
    this.set(this.rowsOf().find((row) => this.keyOf(row) === key) ?? null)
  }

  /** Moves the highlight one row down (`1`) or up (`-1`), wrapping. */
  move(delta: 1 | -1): void {
    const rows = this.rowsOf()
    if (rows.length === 0) {
      this.clear()
      return
    }
    const at = this.activeRow ? rows.indexOf(this.activeRow) : -1
    const next = at < 0 ? (delta > 0 ? 0 : rows.length - 1) : (at + delta + rows.length) % rows.length
    this.set(rows[next] ?? null)
  }

  /**
   * Handles `ArrowDown` / `ArrowUp` (always, even with no rows) and `Enter` on a highlighted row;
   * returns whether it did (the event is then prevented and stopped). `Shift` arrows count as
   * plain arrows; `Shift+Enter`, `Alt` / `Ctrl` / `Cmd` keys and IME composition are left alone.
   */
  handleKeyDown(e: KeyboardEvent): boolean {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      this.setKeyboardMode(true)
      this.move(e.key === 'ArrowDown' ? 1 : -1)
      return true
    }
    if (e.key === 'Enter') {
      if (e.shiftKey) return false
      const row = this.activeRow
      if (!row) return false
      e.preventDefault()
      e.stopPropagation()
      this.onActivate(row)
      return true
    }
    return false
  }
}
