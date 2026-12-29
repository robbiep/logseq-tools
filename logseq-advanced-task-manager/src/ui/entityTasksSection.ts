import { isCommentsOnlyChange, type TaskUpdatedChange } from '../data/store'
import { readTasksUnfurled, saveTasksUnfurled } from '../data/tasksUnfurl'
import type { EntityRecord, HubGroupBy, ViewSubModes } from '../model/types'
import { isDateLayout, resolveViewSubModes } from '../model/views'
import { reportFailure } from '../reportFailure'
import { createCalendarViewState, renderCalendarView } from './calendarView'
import type { UiContext } from './context'
import { latestEntity } from './entityPropertyDialogs'
import {
  buildEntityListOptions,
  getLiveEntityListView,
  saveLiveEntityListView,
  type EntityTaskListScope,
  type EntityTaskListUiState,
} from './entityTaskList'
import { observeElementResize } from './fitDom'
import { bindGroupScrollSync } from './groupScrollSync'
import {
  captureQuickAddInputs,
  clearGroupedListResources,
  emptyGroupedList,
  getListTaskDefaults,
  matchingTasks,
  patchGroupedList,
  renderGroupedList,
  type GroupedListOptions,
} from './groupedList'
import { bindHubSearchEscape } from './hubSearchEscape'
import { createUiIcon, type UiIconName } from './icons'
import { createBasePopover } from './pickers'
import { POPOVER_KEYS } from './popoverManager'
import { stopEvents, toAnchorRect } from './popoverPosition'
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
import { clearScheduleView, findScheduleScroller, restoreScheduleScroll } from './scheduleFrame'
import { bindScrollShadows } from './scrollShadows'
import { createTimelineViewState, renderTimelineView } from './timelineView'
import { HUB_SEARCH_INPUT_ATTR } from './selectionController'
import {
  renderTaskDisplayPopover,
  renderTaskFilterPopover,
  syncTaskDisplayButton,
  syncTaskFilterButton,
} from './taskViewControls'
import { deferRenderWhileTitleEditing, findOpenTitleEdit } from './titleEditGuard'

/**
 * The Tasks (Project page) / Subtasks (Task page) section of the detail header, shared by
 * `projectHeader.ts` and `taskHeader.ts`.
 *
 * One header row that never wraps (`.latm-tasks-section-header`):
 * - left, the toggle button: chevron + `Tasks` / `Subtasks`, then a progress bar with
 *   `completed / total` (`progress: null` hides both);
 * - right, while expanded, a Search icon button (toggles the inline filter row below the header),
 *   and the `Filter` and `Display` buttons (anchored popovers), then the header's Add control, which
 *   shows collapsed too.
 * When room runs out CSS shrinks the progress track, then hides the Filter / Display / Add labels.
 *
 * The list is a small Tasks Hub (T-21283): the same List / Table / Calendar / Timeline rendering, Filter and Display
 * popovers (`taskViewControls.ts`), without status-group tabs, saved views or the row of filter chips
 * (the Filter button's count and popover show what is filtered). Its options
 * are the page's own, saved in `localStorage` (`entityTaskList.ts`); changing them never writes to
 * the graph, so it renders the list again itself instead of waiting for a store update.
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
 * while the same page is open twice: both start as last saved. The Calendar and Timeline layouts scroll inside themselves,
 * in a taller box of their own (`DATE_LAYOUT_MAX_HEIGHT_PX`), and unfurl to their full height the same way.
 *
 * An open Filter / Display popover outlives header re-renders (any store change renders the header
 * again): each render records its section for its `owner` (the header container), and the popover
 * re-anchors to the new button and renders again from the latest one. It closes when the section
 * collapses, on `Esc`, an outside mousedown, a second click on its button, when any other popover
 * opens, on `closeAllPopovers()` and on `closeTasksSectionPopoverIn(owner)` (header unmount), which
 * never closes another header's popover (main view vs. Right Sidebar).
 */

/** Height cap of the expanded Tasks/Subtasks list (mirrored in `styles.ts`). */
export const TASKS_SECTION_MAX_HEIGHT_PX = 300
/** Height of the compact section's Calendar or Timeline, toolbar included (mirrored in `styles.ts`). */
const DATE_LAYOUT_MAX_HEIGHT_PX = 480

/** From this many tasks an unfurled list has `Show less` in the header row too. */
const TOP_SHOW_LESS_MIN_TASKS = 25

type SectionPopoverKind = 'filter' | 'display'

/** Set on the Filter / Display button while its popover is open (mousedowns on it are not "outside"). */
const POPOVER_OPEN_ATTR = 'data-latm-tasks-popover-open'

const SECTION_POPOVERS = {
  filter: {
    key: POPOVER_KEYS.tasksFilter,
    label: 'Filter tasks',
    className: 'latm-hub-filter-popover latm-tasks-filter-popover',
    mount: 'tasks-filter-popover',
  },
  display: {
    key: POPOVER_KEYS.tasksDisplay,
    label: 'Display options',
    className: 'latm-hub-display-popover latm-tasks-display-popover',
    mount: 'tasks-display-popover',
  },
} as const

/** The Display popover's `Group by` choices: the Tasks Hub's, less `Project`. */
const GROUP_CHOICES: ReadonlyArray<readonly [HubGroupBy, string]> = [
  ['status', 'Status'],
  ['statusGroup', 'Status Group'],
  ['priority', 'Priority'],
  ['none', 'None'],
]

export interface TasksSectionProgress {
  completed: number
  total: number
  percent: number
}

export interface EntityTasksSectionOptions {
  /** The header container: owns the open popover and the list's view across re-renders of the header. */
  owner: HTMLElement
  kind: 'project' | 'task'
  /** The Project / Task the section belongs to: its `tasksExpanded` decides the state. */
  entity: EntityRecord
  /** `null` hides the progress bar and count. */
  progress: TasksSectionProgress | null
  /** The Add control, shown collapsed and expanded (rightmost). */
  addControl: HTMLElement
  /** The host's session-only list state (search, expanded rows, selection), edited in place. */
  ui: EntityTaskListUiState
  /** The page's tasks before filtering, read again for every list render and in-place patch. */
  scope: () => EntityTaskListScope
}

export interface EntityTasksSection {
  el: HTMLElement
  /** Unbinds the list's observers and the search's `Escape` listener (re-render / unmount). */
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
  /** Puts unsaved quick-add titles, and the cursor in one, back into the new list. */
  restoreQuickAdds: (section: HTMLElement) => void
}

function tasksSectionEntityKey(entity: Pick<EntityRecord, 'entityType' | 'ticketId'>): string {
  return `${entity.entityType}:${entity.ticketId}`
}

/**
 * Captures the Tasks/Subtasks scroll position, search input cursor and quick-add titles from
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

  return {
    entityKey,
    scrollTop,
    pageScroll: captureScrollPosition(section),
    rowLayout,
    searchFocus,
    restoreQuickAdds: captureQuickAddInputs(section),
  }
}

/**
 * Restores a snapshot from `captureEntityTasksSectionState` after the rebuilt header has been
 * attached to `container`, keeping the list's and the page's scroll position, scroll edge shadows,
 * search input cursor and unsaved quick-add titles intact across store-triggered re-renders.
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
  snapshot.restoreQuickAdds(section)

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
  /** The Filter / Display buttons; `null` while the section is collapsed. */
  buttons: Record<SectionPopoverKind, HTMLElement> | null
  /** (Re)fills an open popover of the section. */
  renderPopover: (kind: SectionPopoverKind, pop: HTMLElement, close: () => void, rerender: () => void) => void
  /** Renders the list and button indicators again; nothing while collapsed. */
  refreshList: () => void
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
 * The open Filter or Display popover (opening one closes the other). `reposition` places it against
 * the CURRENT `anchor`'s rect (the base popover's own `reposition` keeps the rect captured at open,
 * stale once a re-render moves the button).
 */
let activePopover: {
  owner: HTMLElement
  kind: SectionPopoverKind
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

/** Closes the Filter / Display popover opened from the header rendered in `owner` (header unmount). */
export function closeTasksSectionPopoverIn(owner: HTMLElement): void {
  if (activePopover && (activePopover.owner === owner || owner.contains(activePopover.owner))) {
    activePopover.close()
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
 * `ui` says so). `header` must already be in `section`. `Escape` closes an open row wherever focus is,
 * once nothing else needs the key (`bindHubSearchEscape`), until `destroy`.
 */
function createInlineSearchController(
  doc: Document,
  opts: EntityTasksSectionOptions,
  { section, header }: { section: HTMLElement; header: HTMLElement },
  refreshList: () => void
): { button: HTMLButtonElement; destroy: () => void } {
  const { ui } = opts
  const noun = opts.kind === 'project' ? 'tasks' : 'subtasks'
  const label = `Search ${noun}`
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
    input.setAttribute(HUB_SEARCH_INPUT_ATTR, 'true')
    input.placeholder = `Search ${noun}...`
    input.setAttribute('aria-label', label)
    input.value = ui.search ?? ''
    stopEvents(input, ['mousedown', 'mouseup', 'click', 'keydown', 'keyup'])
    const clearBtn = doc.createElement('button')
    clearBtn.type = 'button'
    clearBtn.className = 'latm-link-btn latm-tasks-search-clear forbid-edit'
    clearBtn.setAttribute('data-latm-tasks-search-clear', '')
    clearBtn.textContent = 'Clear'
    clearBtn.hidden = !ui.search
    stopMouse(clearBtn)
    const setQuery = (value: string) => {
      ui.search = value
      clearBtn.hidden = !value
      refreshList()
    }
    input.addEventListener('input', () => setQuery(input.value))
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
  const close = (focusButton: boolean) => {
    const hadQuery = Boolean(ui.search)
    ui.search = ''
    ui.searchOpen = false
    openRow?.remove()
    openRow = null
    syncButton()
    if (hadQuery) refreshList()
    if (focusButton) button.focus()
  }

  button.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (openRow) close(true)
    else {
      ui.searchOpen = true
      mountRow().focus()
    }
  })

  if (ui.searchOpen || ui.search) mountRow()
  else syncButton()

  const destroy = bindHubSearchEscape(doc, {
    owner: opts.owner,
    searchEl: section,
    isActive: () => openRow !== null,
    // Focus outside the row stays put: moving it could scroll the page away from where the user is.
    clear: () => close(openRow?.contains(doc.activeElement) ?? false),
  })
  return { button, destroy }
}

/**
 * The compact / unfurled state of an expanded section (T-21242) and the `Show all N` / `Show less`
 * button below its list. An unfurled list of `TOP_SHOW_LESS_MIN_TASKS` or more also has `Show less`
 * in the middle of the header row, as the one below is far away. `scroller` is the list's scroll box, already in `section`; `header` is kept
 * in view by `Show less`. A Calendar or Timeline (`isDateView`) counts no tasks and always has both. `sync` updates the buttons to the list's current size and rows, and
 * `onChange` runs once a click changed the height.
 */
function createUnfurlController(
  ctx: UiContext,
  opts: EntityTasksSectionOptions,
  els: { section: HTMLElement; header: HTMLElement; scroller: HTMLElement },
  isDateView: () => boolean,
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
  const topButton = doc.createElement('button')
  topButton.type = 'button'
  topButton.className = 'latm-link-btn latm-tasks-unfurl-btn latm-tasks-unfurl-top forbid-edit'
  topButton.setAttribute('data-latm-tasks-unfurl-top', '')
  topButton.textContent = 'Show less'

  /** Whether the list is longer than the compact box. `false` without layout (detached). */
  const isLong = () => {
    if (isDateView()) {
      const grid = findScheduleScroller(scroller)
      if (!state.unfurled) return grid !== null && grid.scrollHeight > grid.clientHeight + 1
      return scroller.offsetHeight > DATE_LAYOUT_MAX_HEIGHT_PX
    }
    return state.unfurled
      ? scroller.offsetHeight > TASKS_SECTION_MAX_HEIGHT_PX
      : scroller.scrollHeight > scroller.clientHeight + 1
  }

  /** The list's tasks, once each; rows shown only as a match's parent don't count. */
  const countTasks = () => {
    const rows = scroller.querySelectorAll('.latm-task-row[data-latm-task-ticket]:not([data-latm-context-row])')
    return new Set(Array.from(rows, (row) => row.getAttribute('data-latm-task-ticket'))).size
  }

  const sync = () => {
    if (!isLong()) {
      footer.remove()
      topButton.remove()
      return
    }
    const dateView = isDateView()
    const count = dateView ? 0 : countTasks()
    if (!state.unfurled || (!dateView && count < TOP_SHOW_LESS_MIN_TASKS)) topButton.remove()
    // After the toggle, before the controls.
    else if (!topButton.isConnected) header.firstElementChild!.after(topButton)
    const label = state.unfurled ? 'Show less' : dateView ? 'Show all' : `Show all ${count}`
    if (button.textContent !== label) button.textContent = label
    if (!footer.isConnected) scroller.after(footer)
  }

  const applyState = () => section.toggleAttribute('data-latm-tasks-unfurled', state.unfurled)

  /**
   * Keeps `pinned` where it is on screen. Show all: the list grows down from where it is. Show less:
   * the clicked button and what follows it stay put, unless that leaves the section's header above
   * the visible area.
   */
  const toggle = (pinned: HTMLElement) => {
    const anchor = captureElementAnchor(pinned)
    state.unfurled = !state.unfurled
    if (graphUrl) saveTasksUnfurled(doc, graphUrl, ticketId, state.unfurled)
    applyState()
    onChange()
    const cancelAnchor = anchor ? restoreElementAnchor(pinned, anchor) : null
    if (state.unfurled) return
    cancelAnchor?.()
    header.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  const onClick = (btn: HTMLElement, run: () => void) => {
    stopMouse(btn)
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      run()
    })
  }
  onClick(button, () => toggle(state.unfurled ? button : scroller))
  onClick(topButton, () => {
    const hadFocus = doc.activeElement === topButton
    toggle(header)
    // The clicked button is gone: keep keyboard focus on the one that undoes it.
    if (hadFocus) button.focus({ preventScroll: true })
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

  const live = getLiveEntityListView(ctx, opts.owner, opts.entity)
  let refreshList = () => {}
  /**
   * A filter or display option changed: save it for the page and show it, in the header's latest
   * render (this one may have been replaced since, e.g. while the remove-sort dialog was open).
   */
  const onViewChanged = () => {
    saveLiveEntityListView(doc, live)
    liveSections.get(opts.owner)?.refreshList()
  }

  // Right: Search, Filter and Display (expanded only), then Add.
  const controls = doc.createElement('div')
  controls.className = 'latm-tasks-controls'
  let patchList: LiveSection['patchList'] = () => false
  let syncListSize = () => {}
  let destroy = () => {}
  let buttons: LiveSection['buttons'] = null

  if (!collapsed) {
    const search = createInlineSearchController(doc, opts, { section, header }, () => refreshList())
    const badge = doc.createElement('span')
    badge.className = 'latm-icon-action-badge latm-tabular-nums'
    badge.setAttribute('data-latm-tasks-filter-count', '')
    const filterBtn = createPopoverButton(ctx, opts.owner, 'filter', badge)
    const sortDot = doc.createElement('span')
    sortDot.className = 'latm-icon-action-dot'
    sortDot.setAttribute('data-latm-tasks-display-sort-indicator', '')
    const displayBtn = createPopoverButton(ctx, opts.owner, 'display', sortDot)
    buttons = { filter: filterBtn, display: displayBtn }
    controls.append(search.button, filterBtn, displayBtn)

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
    const dateWrap = doc.createElement('div')
    shell.appendChild(dateWrap)
    const isDateView = () => isDateLayout(live.view.taskViewMode)
    const unfurl = createUnfurlController(ctx, opts, { section, header, scroller: shell }, isDateView, () => {
      if (isDateView()) restoreScheduleScroll(dateWrap)
      syncListSize()
    })
    syncListSize = () => {
      shadows.update()
      unfurl.sync()
    }
    // The list's own re-renders, and its first layout: it is built detached.
    const listObserver = observeElementResize(listWrap, unfurl.sync)
    listObserver?.observe(dateWrap)
    // Also when ungrouped, unlike the Hub: the header renders again on every store change, which
    // would otherwise scroll a Table back to its first column.
    const tableScroll = bindGroupScrollSync(listWrap, {
      initialScrollLeft: live.tableScrollLeft,
      isEnabled: () => live.view.taskViewMode === 'table',
      onScroll: (left) => {
        live.tableScrollLeft = left
      },
    })
    const listOptions = (): GroupedListOptions => ({
      ...buildEntityListOptions(ctx, live, opts.ui, opts.scope(), { bulkBarHost, onViewChanged }),
      // Unfurled, the page is the list's scroll container.
      keepScrollPosition: unfurl.isUnfurled,
    })
    const syncControls = () => {
      const defs = ctx.store.settings.customProperties
      const noun = opts.kind === 'project' ? 'tasks' : 'subtasks'
      syncTaskFilterButton(filterBtn, badge, `Filter ${noun}`, live.view, defs)
      syncTaskDisplayButton(displayBtn, sortDot, live.view, defs)
    }
    const renderDateLayout = () => {
      emptyGroupedList(listWrap)
      // These layouts have no selection: one kept would come back with the List.
      bulkBarHost.replaceChildren()
      bulkBarHost.style.display = 'none'
      opts.ui.selectedTasks?.clear()
      if (opts.ui.selectionAnchor) opts.ui.selectionAnchor.current = null
      const list = listOptions()
      const subModes = resolveViewSubModes(live.view, 'task')
      const onSubModeChange = (change: ViewSubModes) => {
        Object.assign(live.view, change)
        onViewChanged()
      }
      if (live.view.taskViewMode === 'timeline') {
        renderTimelineView(dateWrap, ctx, {
          source: { entityType: 'task', list },
          zoom: subModes.timelineZoom,
          state: (opts.ui.timeline ??= createTimelineViewState()),
          collapsedGroups: list.collapsedGroups,
          onZoomChange: (timelineZoom) => onSubModeChange({ timelineZoom }),
          onGroupToggle: () => syncListSize(),
        })
        return
      }
      renderCalendarView(dateWrap, ctx, {
        entityType: 'task',
        entities: matchingTasks(list),
        mode: subModes.calendarMode,
        state: (opts.ui.calendar ??= createCalendarViewState()),
        onModeChange: (calendarMode) => onSubModeChange({ calendarMode }),
        creationDefaults: () => getListTaskDefaults(list, ctx.store.settings),
      })
    }
    refreshList = () => {
      syncControls()
      section.toggleAttribute('data-latm-tasks-date-layout', isDateView())
      if (isDateView()) renderDateLayout()
      else {
        clearScheduleView(dateWrap)
        dateWrap.replaceChildren()
        renderGroupedList(listWrap, ctx, listOptions())
      }
      syncListSize()
    }
    // The Calendar and Timeline show nothing of a task's comments and are drawn again for any other change.
    patchList = (change) =>
      isDateView() ? isCommentsOnlyChange(change) : patchGroupedList(listWrap, listOptions(), change)

    refreshList()
    destroy = () => {
      search.destroy()
      shadows.destroy()
      listObserver?.disconnect()
      tableScroll.destroy()
      clearGroupedListResources(listWrap)
      clearScheduleView(dateWrap)
    }
  }
  controls.appendChild(opts.addControl)
  header.appendChild(controls)

  const current: LiveSection = {
    buttons,
    renderPopover: (kind, pop, close, rerender) => {
      if (kind === 'filter') {
        renderTaskFilterPopover(pop, ctx, live.view, { hideProjects: true, onChanged: onViewChanged, rerender, close })
      } else {
        renderTaskDisplayPopover(pop, ctx, live.view, {
          groupChoices: GROUP_CHOICES,
          onChanged: onViewChanged,
          onChoice: rerender,
          rerender,
          hasDateLayouts: true,
        })
      }
    },
    refreshList,
    patchList,
    syncListSize,
  }
  liveSections.set(opts.owner, current)
  adoptPopover(opts.owner)

  return {
    el: section,
    destroy: () => {
      destroy()
      if (liveSections.get(opts.owner) === current) liveSections.delete(opts.owner)
    },
  }
}

/** The section's Filter / Display button, with `indicator` (count badge, sort dot) in its corner. */
function createPopoverButton(
  ctx: UiContext,
  owner: HTMLElement,
  kind: SectionPopoverKind,
  indicator: HTMLElement
): HTMLButtonElement {
  const { doc } = ctx
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-tasks-ctl forbid-edit'
  btn.setAttribute(`data-latm-tasks-${kind}-btn`, '')
  btn.setAttribute('aria-haspopup', 'dialog')
  btn.setAttribute('aria-expanded', 'false')
  btn.appendChild(createUiIcon(doc, kind === 'filter' ? 'filter' : 'sliders', 13))
  const label = doc.createElement('span')
  label.className = 'latm-tasks-btn-label'
  label.textContent = kind === 'filter' ? 'Filter' : 'Display'
  btn.append(label, indicator)
  stopMouse(btn)
  btn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    toggleSectionPopover(ctx, owner, kind)
  })
  return btn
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

/** A re-rendered header keeps its open popover: re-anchor it, or close it once collapsed. */
function adoptPopover(owner: HTMLElement): void {
  const state = activePopover
  if (!state || state.owner !== owner) return
  const btn = liveSections.get(owner)?.buttons?.[state.kind]
  if (!btn) {
    state.close()
    return
  }
  if (state.anchor !== btn) {
    state.anchor.removeAttribute(POPOVER_OPEN_ATTR)
    state.anchor = btn
  }
  btn.setAttribute(POPOVER_OPEN_ATTR, 'true')
  btn.setAttribute('aria-expanded', 'true')
  state.render()
  // The re-render may have moved the button (Properties table toggled, title or labels edited).
  // A re-rendered header is built detached and attached when its render finishes: measuring the
  // button before then reads an all-zero rect and flung the popover to the viewport's corner.
  // Measure once it is in the document.
  if (btn.isConnected) state.reposition()
  else
    queueMicrotask(() => {
      if (activePopover === state && state.anchor === btn) state.reposition()
    })
}

function toggleSectionPopover(ctx: UiContext, owner: HTMLElement, kind: SectionPopoverKind): void {
  if (activePopover?.owner === owner && activePopover.kind === kind) {
    activePopover.close()
    return
  }
  const anchorBtn = liveSections.get(owner)?.buttons?.[kind]
  if (!anchorBtn) return
  const def = SECTION_POPOVERS[kind]
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    ctx.doc,
    toAnchorRect(anchorBtn),
    def.label,
    def.className,
    {
      key: def.key,
      mount: def.mount,
      keepOpenOnSelector: `[${POPOVER_OPEN_ATTR}]`,
      closeOnOtherOpen: true,
      findTrigger: () => state.anchor,
    }
  )
  const render = () => {
    const section = liveSections.get(owner)
    if (!section?.buttons) {
      close()
      return
    }
    section.renderPopover(kind, pop, close, () => {
      if (activePopover === state) render()
    })
  }
  const state = {
    owner,
    kind,
    anchor: anchorBtn,
    close,
    render,
    // Never against a detached or hidden button (all-zero rect): keep the last position.
    reposition: () => {
      if (!pop.isConnected || !state.anchor.isConnected) return
      const rect = state.anchor.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) return
      reposition(toAnchorRect(state.anchor))
    },
  }
  activePopover = state
  anchorBtn.setAttribute(POPOVER_OPEN_ATTR, 'true')
  anchorBtn.setAttribute('aria-expanded', 'true')
  onClose(() => {
    if (activePopover === state) activePopover = null
    state.anchor.removeAttribute(POPOVER_OPEN_ATTR)
    state.anchor.setAttribute('aria-expanded', 'false')
  })
  render()
  state.reposition()
  attachGlobalListeners()
}
