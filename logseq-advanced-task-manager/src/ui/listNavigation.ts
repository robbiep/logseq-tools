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
 * - Hovering a row moves the highlight there (`bindHover`), so the mouse and the arrows never
 *   show two highlighted rows and the arrows continue from the hovered row.
 *
 * The highlight is the `latm-popover-item-active` class (same look as `:hover`). Rows are found
 * again on every call, so re-rendering is fine: `refresh('keep')` re-highlights the row with the
 * same key (its text by default), or nothing when that row is gone.
 */

export const ACTIVE_ROW_CLASS = 'latm-popover-item-active'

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
   * Moves the highlight to the row under the mouse (delegated `mouseover` on `container`, so
   * re-rendered rows need no new listeners). Hover never scrolls the list.
   */
  bindHover(container: HTMLElement): void {
    container.addEventListener('mouseover', (e) => {
      const target = e.target as Node | null
      if (!target) return
      const row = this.rowsOf().find((r) => r.contains(target))
      if (row && row !== this.active) this.set(row, { scroll: false })
    })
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
   * returns whether it did (the event is then prevented and stopped). Modified keys (incl.
   * `Shift`, so `Shift+Arrow` still selects text in a search input) and IME composition are
   * left alone.
   */
  handleKeyDown(e: KeyboardEvent): boolean {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      e.stopPropagation()
      this.move(e.key === 'ArrowDown' ? 1 : -1)
      return true
    }
    if (e.key === 'Enter') {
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
