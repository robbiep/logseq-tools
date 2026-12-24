import type { TaskUpdatedChange } from '../data/store'
import { readTasksUnfurled, saveTasksUnfurled } from '../data/tasksUnfurl'
import type { EntityRecord } from '../model/types'
import { reportFailure } from '../reportFailure'
import type { UiContext } from './context'
import { latestEntity } from './entityPropertyDialogs'
import { observeElementResize } from './fitDom'
import {
  clearGroupedListResources,
  patchGroupedList,
  renderGroupedList,
  type GroupedListOptions,
} from './groupedList'
import { createUiIcon, type UiIconName } from './icons'
import { createBasePopover } from './pickers'
import { POPOVER_KEYS } from './popoverManager'
import { keepPopoverScroll, positionAnchoredElement, stopEvents, toAnchorRect } from './popoverPosition'
import {
  applyRowHeights,
  captureElementAnchor,
  captureRowLayout,
  captureScrollPosition,
  restoreElementAnchor,
  restoreScrollPosition,
  type RowLayoutSnapshot,
  type ScrollPosition,
} from './rowLayout'
import { bindScrollShadows } from './scrollShadows'
import { deferRenderWhileTitleEditing, findOpenTitleEdit } from './titleEditGuard'

/**
 * The Tasks (Project page) / Subtasks (Task page) section of the detail header, shared by
 * `projectHeader.ts` and `taskHeader.ts`.
 *
 * One header row that never wraps (`.latm-tasks-section-header`):
 * - left, the toggle button: chevron + `Tasks` / `Subtasks`, then a progress bar with
 *   `completed / total` (`progress: null` hides both);
 * - right, while expanded, a Search icon button (toggles the inline filter row below the header)
 *   and a `Display` button (anchored popover, its sections supplied by the header), then the
 *   header's Add control, which shows collapsed too.
 * When room runs out CSS shrinks the progress track, then hides the Display / Add labels.
 *
 * Expanded, the list renders into a height-capped scroll box (`.latm-tasks-scroll`,
 * `TASKS_SECTION_MAX_HEIGHT_PX`) with `bindScrollShadows` edge shadows. `destroy()` (registered in
 * the header's controllers) unbinds them and releases the list's own listeners and controllers.
 *
 * Expanded / collapsed is the entity's persisted `tasksExpanded` (Block 1 `latm` metadata), written
 * through `EntityMutations.updateEntityTasksExpanded`. Its optimistic store update re-renders every
 * mounted view of the entity (main view and Right Sidebar), so this module never re-renders itself.
 * A toggle that had keyboard focus when used gets it back once its header (same `owner`) re-renders.
 *
 * Compact / unfurled (T-21242) is a separate state: a list too long for the scroll box has a
 * `Show all N` button below it, which shows it at full height in the page
 * (`data-latm-tasks-unfurled` on the section), and then `Show less`. It is applied in place, without
 * a re-render, and kept while the section is collapsed. It is saved per page in `localStorage`
 * (`data/tasksUnfurl.ts`), never in the graph. Like the Comments section's state, it is per view
 * while the same page is open twice: both start as last saved.
 *
 * The Display popover outlives header re-renders (a sort change persists graph state, whose store
 * notify re-renders the header): each render records its list renderer and Display sections for its
 * `owner` (the header container), and an open popover re-anchors to the new Display button and
 * re-renders from the latest ones. It closes when the section collapses, on `Esc`, an outside
 * mousedown, a second click on Display, when any other popover opens, on `closeAllPopovers()` and on
 * `closeTasksDisplayPopoverIn(owner)` (header unmount), which never closes another header's popover
 * (main view vs. Right Sidebar).
 */

/** Height cap of the expanded Tasks/Subtasks list (mirrored in `styles.ts`). */
export const TASKS_SECTION_MAX_HEIGHT_PX = 300

/** Set on the Display button while its popover is open (mousedowns on it are not "outside"). */
const DISPLAY_OPEN_ATTR = 'data-latm-tasks-display-open'

export interface TasksSectionProgress {
  completed: number
  total: number
  percent: number
}

export interface EntityTasksSectionOptions {
  /** The header container: owns the Display popover across re-renders of the header. */
  owner: HTMLElement
  kind: 'project' | 'task'
  /** The Project / Task the section belongs to: its `tasksExpanded` decides the state. */
  entity: EntityRecord
  /** `null` hides the progress bar and count. */
  progress: TasksSectionProgress | null
  /** The Add control, shown collapsed and expanded (rightmost). */
  addControl: HTMLElement
  search: string
  searchOpen: boolean
  searchPlaceholder: string
  /** Store the query (the section re-renders the list). */
  onSearchChange: (value: string) => void
  /** Store whether the filter row is open (closing also clears the query). */
  onSearchOpenChange: (open: boolean) => void
  /**
   * Fills the Display popover's body; call `refresh()` after a change (list + popover), unless the
   * change already re-rendered the header (which refreshes both).
   */
  renderDisplayBody: (body: HTMLElement, refresh: () => void) => void
  /**
   * The active non-default sort's label, or `null`. While set, the Display button shows the
   * Tasks Hub's blue dot and active style (`.latm-icon-action-dot`, `.latm-hub-icon-action-active`)
   * and names the sort in its title. Re-read on every Display `refresh()`. Omit when there is no sort.
   */
  displaySortLabel?: () => string | null
  /**
   * The options to render the (filtered) list with now, read again for every render and in-place
   * patch. `bulkBarHost` is mounted above the scroller; `rerender` renders the list again.
   */
  listOptions: (bulkBarHost: HTMLElement, rerender: () => void) => GroupedListOptions
}

export interface EntityTasksSection {
  el: HTMLElement
  /** Unbinds the scroll shadows (re-render / unmount). */
  destroy: () => void
}

/** Transient UI state preserved across full header re-renders for the same entity. */
export interface EntityTasksSectionSnapshot {
  entityKey: string
  scrollTop: number | null
  /** The page's own scroll position (the main view or the Right Sidebar). */
  pageScroll: ScrollPosition | null
  rowLayout: RowLayoutSnapshot | null
  searchFocus: {
    selectionStart: number | null
    selectionEnd: number | null
    selectionDirection: 'forward' | 'backward' | 'none' | null
  } | null
}

function tasksSectionEntityKey(entity: Pick<EntityRecord, 'entityType' | 'ticketId'>): string {
  return `${entity.entityType}:${entity.ticketId}`
}

/**
 * Captures the Tasks/Subtasks scroll position and active search input focus/selection from
 * `container` before a header re-render tears down its DOM. Returns `null` when `container` does
 * not currently hold a section for `entity`.
 */
export function captureEntityTasksSectionState(
  container: HTMLElement,
  entity: Pick<EntityRecord, 'entityType' | 'ticketId'>
): EntityTasksSectionSnapshot | null {
  const entityKey = tasksSectionEntityKey(entity)
  const section = container.querySelector<HTMLElement>('[data-latm-tasks-section]')
  if (!section || section.getAttribute('data-latm-tasks-entity') !== entityKey) return null

  const scrollEl = section.querySelector<HTMLElement>('[data-latm-tasks-scroll]')
  const scrollTop = scrollEl ? scrollEl.scrollTop : null
  const listEl = scrollEl?.querySelector<HTMLElement>('[data-latm-grouped-list="true"]') ?? null
  const rowLayout = listEl ? captureRowLayout(listEl) : null

  const doc = container.ownerDocument
  const searchInput = section.querySelector<HTMLInputElement>('[data-latm-tasks-search-input]')
  const searchFocus =
    searchInput && doc.activeElement === searchInput
      ? {
          selectionStart: searchInput.selectionStart,
          selectionEnd: searchInput.selectionEnd,
          selectionDirection: searchInput.selectionDirection,
        }
      : null

  return { entityKey, scrollTop, pageScroll: captureScrollPosition(section), rowLayout, searchFocus }
}

/**
 * Restores a snapshot from `captureEntityTasksSectionState` after the rebuilt header has been
 * attached to `container`, keeping the list's and the page's scroll position, scroll edge shadows,
 * and search input cursor intact across store-triggered re-renders.
 */
export function restoreEntityTasksSectionState(
  container: HTMLElement,
  snapshot: EntityTasksSectionSnapshot | null
): void {
  if (!snapshot) return
  const section = container.querySelector<HTMLElement>('[data-latm-tasks-section]')
  if (!section || section.getAttribute('data-latm-tasks-entity') !== snapshot.entityKey) return

  if (snapshot.scrollTop !== null) {
    const scrollEl = section.querySelector<HTMLElement>('[data-latm-tasks-scroll]')
    if (scrollEl) {
      if (snapshot.rowLayout && snapshot.rowLayout.heights.size > 0) {
        applyRowHeights(scrollEl, snapshot.rowLayout)
      }
      scrollEl.scrollTop = snapshot.scrollTop
    }
  }
  // The list has a layout only now that the header is attached.
  liveSections.get(container)?.syncListSize()
  // After the row heights: an unfurled list's rows make up most of the page's height.
  if (snapshot.pageScroll) restoreScrollPosition(snapshot.pageScroll)

  if (snapshot.searchFocus) {
    const input = section.querySelector<HTMLInputElement>('[data-latm-tasks-search-input]')
    if (input) {
      input.focus({ preventScroll: true })
      const len = input.value.length
      const start = Math.min(snapshot.searchFocus.selectionStart ?? len, len)
      const end = Math.min(snapshot.searchFocus.selectionEnd ?? start, len)
      try {
        input.setSelectionRange(start, end, snapshot.searchFocus.selectionDirection ?? undefined)
      } catch {
        // Ignore selection restoration errors on unsupported inputs
      }
    }
  }
}

interface LiveSection {
  displayBtn: HTMLElement | null
  renderDisplayBody: (body: HTMLElement, refresh: () => void) => void
  refreshList: () => void
  /** Re-applies the Display button's sort indicator (`displaySortLabel`). */
  syncDisplayIndicator: () => void
  /** `patchGroupedList` for the section's list; `false` while it is collapsed. */
  patchList: (change: TaskUpdatedChange) => boolean
  /** Re-syncs what depends on the list's size and scroll position: edge shadows, unfurl button. */
  syncListSize: () => void
}

/**
 * The header container (`owner`) whose toggle had keyboard focus when it was used: that header's
 * next render focuses its new toggle. Keyed by `owner`, not entity, so focus stays in the view
 * the user toggled from when the same entity is also open in the other one.
 */
const pendingToggleFocus = new WeakMap<Document, HTMLElement>()

/**
 * The unfurl state each header container shows, kept across its re-renders. `key` is the page it
 * was read for; a header showing another page reads that one's saved state.
 */
const unfurlStates = new WeakMap<HTMLElement, { key: string; unfurled: boolean }>()

/** The latest rendered section of each header container. */
const liveSections = new WeakMap<HTMLElement, LiveSection>()

/**
 * The open Display popover. `reposition` places it against the CURRENT `anchor`'s rect (the base
 * popover's own `reposition` keeps the rect captured at open, stale once a re-render moves the
 * Display button).
 */
let activeDisplay: {
  owner: HTMLElement
  anchor: HTMLElement
  close: () => void
  render: () => void
  reposition: () => void
} | null = null

/**
 * Applies one task's store change to the list of the header rendered in `owner`, without
 * re-rendering the header (`patchGroupedList`). `false`: the header must be rendered again. Only for
 * changes the rest of the header doesn't show (`isCommentsOnlyChange`).
 */
export function patchEntityTasksSection(owner: HTMLElement, change: TaskUpdatedChange): boolean {
  return liveSections.get(owner)?.patchList(change) ?? false
}

/** Closes the Display popover opened from the header rendered in `owner` (header unmount). */
export function closeTasksDisplayPopoverIn(owner: HTMLElement): void {
  if (activeDisplay && (activeDisplay.owner === owner || owner.contains(activeDisplay.owner))) {
    activeDisplay.close()
  }
}

const stopMouse = (el: HTMLElement) => {
  el.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
}

/**
 * An Add Task / Add Subtask / Link Task button. `label` adds visible text after the icon; without
 * it the button is icon only. Like the section's other controls, a mousedown neither moves focus
 * nor reaches Logseq.
 */
export function createTasksActionButton(
  doc: Document,
  opts: { icon: UiIconName; title: string; label?: string; onClick: () => void }
): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-btn latm-btn-primary forbid-edit'
  btn.title = opts.title
  btn.setAttribute('aria-label', opts.title)
  btn.appendChild(createUiIcon(doc, opts.icon, 13))
  if (opts.label) {
    const text = doc.createElement('span')
    text.className = 'latm-tasks-btn-label'
    text.textContent = opts.label
    btn.appendChild(text)
  }
  stopMouse(btn)
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    opts.onClick()
  })
  return btn
}

/** The section's toggle: chevron + label, with the progress bar and count beside it. */
function buildToggleButton(ctx: UiContext, opts: EntityTasksSectionOptions, collapsed: boolean): HTMLButtonElement {
  const { doc } = ctx
  const toggle = doc.createElement('button')
  toggle.type = 'button'
  toggle.className = 'latm-tasks-toggle forbid-edit'
  toggle.setAttribute('data-latm-tasks-toggle', opts.kind)
  toggle.setAttribute('aria-expanded', String(!collapsed))
  toggle.appendChild(createUiIcon(doc, collapsed ? 'chevronRight' : 'chevronDown', 13))
  const label = doc.createElement('span')
  label.className = 'latm-tasks-toggle-label'
  label.textContent = opts.kind === 'project' ? 'Tasks' : 'Subtasks'
  toggle.appendChild(label)
  if (opts.progress) {
    const { completed, total, percent } = opts.progress
    const prog = doc.createElement('span')
    prog.className = 'latm-tasks-progress'
    prog.setAttribute('data-latm-tasks-progress', '')
    prog.title = `${percent}% completed`
    const track = doc.createElement('span')
    track.className = 'latm-progress-track latm-tasks-progress-track'
    const fill = doc.createElement('span')
    fill.className = 'latm-progress-fill'
    fill.style.width = `${percent}%`
    track.appendChild(fill)
    const count = doc.createElement('span')
    count.className = 'latm-tasks-progress-count latm-tabular-nums'
    count.textContent = `${completed} / ${total}`
    prog.append(track, count)
    toggle.appendChild(prog)
  }
  stopMouse(toggle)
  toggle.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (doc.activeElement === toggle) pendingToggleFocus.set(doc, opts.owner)
    const write = toggleTasksExpanded(ctx, opts.owner, opts.entity)
    // The optimistic store update re-renders the header (consuming the entry) before the write
    // settles. A no-op re-renders nothing, so drop an entry left once it settles: a stale one
    // would pull focus to the toggle on some later, unrelated re-render.
    const clearStale = () => {
      if (pendingToggleFocus.get(doc) === opts.owner) pendingToggleFocus.delete(doc)
    }
    write.then(clearStale, clearStale)
  })
  if (pendingToggleFocus.get(doc) === opts.owner) {
    pendingToggleFocus.delete(doc)
    // The header is attached when its render finishes: focus once it is in the document.
    queueMicrotask(() => {
      if (toggle.isConnected) toggle.focus()
    })
  }
  return toggle
}

/**
 * The Search button and the inline filter row it toggles right below `header` (mounted at once when
 * `opts.searchOpen`). `header` must already be in the section.
 */
function createInlineSearchController(
  doc: Document,
  opts: EntityTasksSectionOptions,
  header: HTMLElement,
  refreshList: () => void
): { button: HTMLButtonElement } {
  const label = `Filter ${opts.kind === 'project' ? 'tasks' : 'subtasks'}`
  let query = opts.search
  let openRow: HTMLElement | null = null

  const button = doc.createElement('button')
  button.type = 'button'
  button.className = 'latm-tasks-ctl forbid-edit'
  button.setAttribute('data-latm-tasks-search-btn', '')
  button.title = label
  button.setAttribute('aria-label', label)
  button.appendChild(createUiIcon(doc, 'search', 13))
  stopMouse(button)

  const syncButton = () => {
    button.classList.toggle('latm-tasks-ctl-active', openRow !== null)
    button.setAttribute('aria-pressed', String(openRow !== null))
  }

  /** Adds the filter row and returns its input. */
  const mountRow = (): HTMLInputElement => {
    const row = doc.createElement('div')
    row.className = 'latm-search-box latm-tasks-search-row'
    row.setAttribute('data-latm-tasks-search-row', '')
    row.appendChild(createUiIcon(doc, 'search', 13))
    const input = doc.createElement('input')
    input.type = 'text'
    input.className = 'latm-search-input forbid-edit'
    input.setAttribute('data-latm-tasks-search-input', '')
    input.placeholder = opts.searchPlaceholder
    input.setAttribute('aria-label', label)
    input.value = query
    stopEvents(input, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup'])
    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'latm-link-btn latm-tasks-search-clear forbid-edit'
    clearBtn.setAttribute('data-latm-tasks-search-clear', '')
    clearBtn.textContent = 'Clear'
    clearBtn.hidden = !query
    stopMouse(clearBtn)
    const setQuery = (value: string) => {
      query = value
      opts.onSearchChange(value)
      clearBtn.hidden = !value
      refreshList()
    }
    input.addEventListener('input', () => setQuery(input.value))
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      close()
    })
    clearBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      input.value = ''
      setQuery('')
      input.focus()
    })
    row.append(input, clearBtn)
    openRow = row
    header.after(row)
    syncButton()
    return input
  }

  // Closing resets the query: the list shows every task again.
  const close = () => {
    const hadQuery = Boolean(query)
    query = ''
    opts.onSearchOpenChange(false)
    if (hadQuery) opts.onSearchChange('')
    openRow?.remove()
    openRow = null
    syncButton()
    if (hadQuery) refreshList()
    button.focus()
  }

  button.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (openRow) close()
    else {
      opts.onSearchOpenChange(true)
      mountRow().focus()
    }
  })

  if (opts.searchOpen) mountRow()
  else syncButton()
  return { button }
}

/**
 * The compact / unfurled state of an expanded section (T-21242) and the `Show all N` / `Show less`
 * button below its list. `scroller` is the list's scroll box, already in `section`; `header` is kept
 * in view by `Show less`. `sync` updates the button to the list's current size and rows, and
 * `onChange` runs once a click changed the height.
 */
function createUnfurlController(
  ctx: UiContext,
  opts: EntityTasksSectionOptions,
  els: { section: HTMLElement; header: HTMLElement; scroller: HTMLElement },
  onChange: () => void
): { isUnfurled: () => boolean; sync: () => void } {
  const { doc } = ctx
  const { section, header, scroller } = els
  const { ticketId } = opts.entity
  // Read once per render: a click must not save this page's state under a graph switched to since.
  const graphUrl = ctx.store.lastHydratedGraphUrl
  const key = `${ticketId} ${graphUrl ?? ''}`
  const known = unfurlStates.get(opts.owner)
  const state =
    known?.key === key
      ? known
      : { key, unfurled: graphUrl ? readTasksUnfurled(doc, graphUrl, ticketId) : false }
  unfurlStates.set(opts.owner, state)

  const footer = doc.createElement('div')
  footer.className = 'latm-tasks-unfurl-footer'
  const button = doc.createElement('button')
  button.type = 'button'
  button.className = 'latm-link-btn latm-tasks-unfurl-btn forbid-edit'
  button.setAttribute('data-latm-tasks-unfurl', '')
  footer.appendChild(button)

  /** Whether the list is longer than the compact box. `false` without layout (detached). */
  const isLong = () =>
    state.unfurled
      ? scroller.offsetHeight > TASKS_SECTION_MAX_HEIGHT_PX
      : scroller.scrollHeight > scroller.clientHeight + 1

  /** The list's tasks, once each; rows shown only as a match's parent don't count. */
  const countTasks = () => {
    const rows = scroller.querySelectorAll('.latm-task-row[data-latm-task-ticket]:not([data-latm-context-row])')
    return new Set(Array.from(rows, (row) => row.getAttribute('data-latm-task-ticket'))).size
  }

  const sync = () => {
    if (!isLong()) {
      footer.remove()
      return
    }
    const label = state.unfurled ? 'Show less' : `Show all ${countTasks()}`
    if (button.textContent !== label) button.textContent = label
    if (!footer.isConnected) scroller.after(footer)
  }

  const applyState = () => section.toggleAttribute('data-latm-tasks-unfurled', state.unfurled)

  stopMouse(button)
  button.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    // Show all: the list grows down from where it is. Show less: the button and what follows it
    // stay put, unless that leaves the section's header above the visible area.
    const pinned = state.unfurled ? button : scroller
    const anchor = captureElementAnchor(pinned)
    state.unfurled = !state.unfurled
    if (graphUrl) saveTasksUnfurled(doc, graphUrl, ticketId, state.unfurled)
    applyState()
    onChange()
    const cancelAnchor = anchor ? restoreElementAnchor(pinned, anchor) : null
    if (state.unfurled) return
    cancelAnchor?.()
    header.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  })

  applyState()
  return { isUnfurled: () => state.unfurled, sync }
}

export function createEntityTasksSection(ctx: UiContext, opts: EntityTasksSectionOptions): EntityTasksSection {
  const { doc } = ctx
  const collapsed = !opts.entity.tasksExpanded

  const section = doc.createElement('div')
  section.className = 'latm-subtasks-card latm-tasks-section'
  section.setAttribute('data-latm-tasks-section', opts.kind)
  section.setAttribute('data-latm-tasks-entity', tasksSectionEntityKey(opts.entity))

  const header = doc.createElement('div')
  header.className = 'latm-tasks-section-header forbid-edit'

  header.appendChild(buildToggleButton(ctx, opts, collapsed))
  section.appendChild(header)

  let refreshList = () => {}
  // Right: Search + Display (expanded only), then Add.
  const controls = doc.createElement('div')
  controls.className = 'latm-tasks-controls'
  let displayBtn: HTMLButtonElement | null = null
  if (!collapsed) {
    const search = createInlineSearchController(doc, opts, header, () => refreshList())

    displayBtn = doc.createElement('button')
    displayBtn.type = 'button'
    displayBtn.className = 'latm-tasks-ctl forbid-edit'
    displayBtn.setAttribute('data-latm-tasks-display-btn', '')
    displayBtn.setAttribute('aria-haspopup', 'dialog')
    displayBtn.setAttribute('aria-expanded', 'false')
    displayBtn.appendChild(createUiIcon(doc, 'sliders', 13))
    const displayLbl = doc.createElement('span')
    displayLbl.className = 'latm-tasks-btn-label'
    displayLbl.textContent = 'Display'
    displayBtn.appendChild(displayLbl)
    const sortDot = doc.createElement('span')
    sortDot.className = 'latm-icon-action-dot'
    sortDot.setAttribute('data-latm-tasks-display-sort-indicator', '')
    displayBtn.appendChild(sortDot)
    stopMouse(displayBtn)
    displayBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      toggleDisplayPopover(ctx, opts.owner)
    })
    controls.append(search.button, displayBtn)
  }
  controls.appendChild(opts.addControl)
  header.appendChild(controls)

  let patchList: LiveSection['patchList'] = () => false
  let syncListSize = () => {}
  let destroy = () => {}

  if (!collapsed) {
    // Mounted outside `.latm-tasks-scroll` so selecting rows in a short (1-2 task) list never
    // clips the bulk bar or covers the rows inside the scroll box.
    const bulkBarHost = doc.createElement('div')
    bulkBarHost.className = 'latm-bulk-bar-host latm-tasks-bulk-bar-host'
    bulkBarHost.style.display = 'none'
    const shell = doc.createElement('div')
    shell.className = 'latm-tasks-scroll'
    shell.setAttribute('data-latm-tasks-scroll', '')
    const listWrap = doc.createElement('div')
    shell.appendChild(listWrap)
    const shadows = bindScrollShadows(shell, { content: listWrap })
    section.append(bulkBarHost, shell)
    const unfurl = createUnfurlController(ctx, opts, { section, header, scroller: shell }, () => syncListSize())
    syncListSize = () => {
      shadows.update()
      unfurl.sync()
    }
    // The list's own re-renders, and its first layout: it is built detached.
    const listObserver = observeElementResize(listWrap, unfurl.sync)
    refreshList = () => {
      renderGroupedList(listWrap, ctx, listOptions())
      syncListSize()
    }
    const listOptions = (): GroupedListOptions => ({
      ...opts.listOptions(bulkBarHost, () => {
        if (listWrap.isConnected) refreshList()
      }),
      // Unfurled, the page is the list's scroll container.
      keepScrollPosition: unfurl.isUnfurled,
    })
    patchList = (change) => patchGroupedList(listWrap, listOptions(), change)

    refreshList()
    destroy = () => {
      shadows.destroy()
      listObserver?.disconnect()
      clearGroupedListResources(listWrap)
    }
  }

  const syncDisplayIndicator = () => {
    if (!displayBtn) return
    const sortLabel = opts.displaySortLabel?.() ?? null
    displayBtn.classList.toggle('latm-hub-icon-action-active', sortLabel !== null)
    const dot = displayBtn.querySelector<HTMLElement>('[data-latm-tasks-display-sort-indicator]')
    if (dot) dot.style.display = sortLabel !== null ? 'inline-block' : 'none'
    const base = opts.kind === 'project' ? 'Group, sort & completed' : 'Show completed'
    displayBtn.title = sortLabel !== null ? `${base} (Sort: ${sortLabel})` : base
    displayBtn.setAttribute('aria-label', sortLabel !== null ? `Display options (Sort: ${sortLabel})` : 'Display options')
  }
  syncDisplayIndicator()

  const live: LiveSection = {
    displayBtn,
    renderDisplayBody: opts.renderDisplayBody,
    refreshList,
    syncDisplayIndicator,
    patchList,
    syncListSize,
  }
  liveSections.set(opts.owner, live)
  adoptDisplayPopover(opts.owner, displayBtn)

  return {
    el: section,
    destroy: () => {
      destroy()
      if (liveSections.get(opts.owner) === live) liveSections.delete(opts.owner)
    },
  }
}

/** Resolves once the open inline title edit inside `owner` ends (at once if none is open). */
function waitForOpenTitleEdit(owner: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    if (!deferRenderWhileTitleEditing(owner, resolve)) resolve()
  })
}

/**
 * Flips the entity's persisted `tasksExpanded`. The store update re-renders the header,
 * title input included, so an open title edit in `owner` ends first (as clicking elsewhere would:
 * a blur commits it) and its deferred re-renders still run rather than being dropped with the
 * detached input (T-03). When that blur starts an async rename, wait for the edit and rename to
 * settle before toggling so the toggle writes to the renamed page instead of racing with it.
 */
function toggleTasksExpanded(ctx: UiContext, owner: HTMLElement, entity: EntityRecord): Promise<void> {
  const openEdit = findOpenTitleEdit(owner)
  if (openEdit) {
    if (ctx.doc.activeElement === openEdit) openEdit.blur()
    else openEdit.dispatchEvent(new FocusEvent('blur'))
  }
  const epoch = ctx.store.graphEpoch
  const runToggle = (): Promise<void> => {
    if (ctx.store.graphEpoch !== epoch) return Promise.resolve()
    // The closure's record may predate a rename, field edit or another view's toggle.
    const current = latestEntity(ctx, entity)
    const write = ctx.mutations.updateEntityTasksExpanded(current, !current.tasksExpanded)
    reportFailure(ctx, write, `Could not save the ${current.entityType === 'project' ? 'Tasks' : 'Subtasks'} toggle`)
    return write
  }
  const stillEditing = findOpenTitleEdit(owner) !== null
  const renaming = ctx.mutations.isRenaming(entity.ticketId)
  if (stillEditing || renaming) {
    const waits: Promise<void>[] = []
    if (stillEditing) waits.push(waitForOpenTitleEdit(owner))
    if (renaming) waits.push(ctx.mutations.whenRenameSettled(entity.ticketId))
    return Promise.all(waits).then(runToggle)
  }
  return runToggle()
}

/** A re-rendered header keeps an open Display popover: re-anchor it, or close it once collapsed. */
function adoptDisplayPopover(owner: HTMLElement, displayBtn: HTMLElement | null): void {
  if (!activeDisplay || activeDisplay.owner !== owner) return
  if (!displayBtn) {
    activeDisplay.close()
    return
  }
  if (activeDisplay.anchor !== displayBtn) {
    activeDisplay.anchor.removeAttribute(DISPLAY_OPEN_ATTR)
    activeDisplay.anchor = displayBtn
  }
  displayBtn.setAttribute(DISPLAY_OPEN_ATTR, 'true')
  displayBtn.setAttribute('aria-expanded', 'true')
  activeDisplay.render()
  // The re-render may have moved the button (Properties table toggled, title or labels edited).
  // A re-rendered header is built detached and attached when its render finishes: measuring the
  // button before then reads an all-zero rect and flung the popover to the viewport's corner
  // (e.g. after a sort change's store notify). Measure once it is in the document.
  const state = activeDisplay
  if (displayBtn.isConnected) state.reposition()
  else
    queueMicrotask(() => {
      if (activeDisplay === state && state.anchor === displayBtn) state.reposition()
    })
}

function toggleDisplayPopover(ctx: UiContext, owner: HTMLElement): void {
  if (activeDisplay?.owner === owner) {
    activeDisplay.close()
    return
  }
  const anchorBtn = liveSections.get(owner)?.displayBtn
  if (!anchorBtn) return
  const { pop, close, attachGlobalListeners, onClose } = createBasePopover(
    ctx.doc,
    toAnchorRect(anchorBtn),
    'Display options',
    'latm-hub-display-popover latm-tasks-display-popover',
    {
      key: POPOVER_KEYS.tasksDisplay,
      mount: 'tasks-display-popover',
      keepOpenOnSelector: `[${DISPLAY_OPEN_ATTR}]`,
      closeOnOtherOpen: true,
    }
  )
  const render = () => {
    const live = liveSections.get(owner)
    if (!live?.displayBtn) {
      close()
      return
    }
    const restoreScroll = keepPopoverScroll(pop)
    pop.textContent = ''
    const hdr = ctx.doc.createElement('div')
    hdr.className = 'latm-popover-header'
    hdr.textContent = 'Display Options'
    pop.appendChild(hdr)
    const body = ctx.doc.createElement('div')
    body.className = 'latm-hub-pop-body'
    live.renderDisplayBody(body, () => {
      const current = liveSections.get(owner)
      current?.refreshList()
      current?.syncDisplayIndicator()
      if (activeDisplay?.close === close) render()
    })
    pop.appendChild(body)
    restoreScroll()
  }
  const state = {
    owner,
    anchor: anchorBtn,
    close,
    render,
    // Never against a detached or hidden button (all-zero rect): keep the last position.
    reposition: () => {
      if (!pop.isConnected || !state.anchor.isConnected) return
      const rect = state.anchor.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      positionAnchoredElement(ctx.doc, pop, toAnchorRect(state.anchor))
    },
  }
  activeDisplay = state
  anchorBtn.setAttribute(DISPLAY_OPEN_ATTR, 'true')
  anchorBtn.setAttribute('aria-expanded', 'true')
  onClose(() => {
    if (activeDisplay === state) activeDisplay = null
    state.anchor.removeAttribute(DISPLAY_OPEN_ATTR)
    state.anchor.setAttribute('aria-expanded', 'false')
  })
  render()
  state.reposition()
  attachGlobalListeners()
}

/**
 * The Display popover's `Show Completed` row (Project and Task pages): a checkbox toggle that
 * calls `onChange` with the new value.
 */
export function createShowCompletedToggle(
  doc: Document,
  checked: boolean,
  onChange: (next: boolean) => void
): HTMLElement {
  const row = doc.createElement('label')
  row.className = 'latm-pop-toggle-row'
  const txt = doc.createElement('span')
  txt.textContent = 'Show Completed'
  const chk = doc.createElement('input')
  chk.type = 'checkbox'
  chk.className = 'forbid-edit'
  chk.setAttribute('data-latm-tasks-show-completed', '')
  chk.checked = checked
  chk.addEventListener('change', () => onChange(chk.checked))
  row.append(txt, chk)
  return row
}
