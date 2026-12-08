import { sanitizeTitleForPageName } from '../model/naming'
import type { PluginSettings, Priority, ProjectRecord } from '../model/types'
import { getLabelColor, PRIORITY_ORDER, resolveStatusDefinition,
  setLabelColorOverride,
} from '../model/workflows'
import {
  createLabelColorPalette,
  type LabelColorChangeHandler,
  wrapWithColorButton,
} from './labelColorPalette'
import type { UiContext } from './context'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import {
  createPropertyActionBar,
  createPropertyActionButtons,
  type PropertyDialogActions,
} from './propertyActions'
import { positionAnchoredElement, stopEvents, type AnchorRect } from './popoverPosition'
import { bindScrollShadows } from './scrollShadows'
import { closePopover, isPopoverOpen, POPOVER_KEYS, registerActivePopover } from './popoverManager'

export function hasActivePicker(): boolean {
  return isPopoverOpen(POPOVER_KEYS.picker)
}

export function closeActivePicker(): void {
  closePopover(POPOVER_KEYS.picker)
}

export interface BasePopoverOptions {
  /** `data-latm-mount` value (default `picker-popover`). */
  mount?: string
  /** Optional `.latm-popover-header` title shown at the top. */
  header?: string
  /** Mousedowns inside elements matching this selector do not close the popover (e.g. a page autocomplete dropdown it opened). */
  keepOpenOnSelector?: string
}

/**
 * Shared picker popover shell: closes any other open picker, stops click propagation, closes on
 * outside mousedown / `Esc` once `attachGlobalListeners` runs, and registers under `POPOVER_KEYS.picker`.
 * It is positioned immediately; call `reposition()` after filling it if its size changed.
 */
export function createBasePopover(
  doc: Document,
  anchor: AnchorRect,
  ariaLabel: string,
  extraClass = '',
  options: BasePopoverOptions = {}
): {
  pop: HTMLDivElement
  close: () => void
  reposition: () => void
  attachGlobalListeners: (onEscape?: () => void) => void
  /** Registers `fn` to run once when the popover closes (any way: outside click, Esc, replaced). */
  onClose: (fn: () => void) => void
} {
  closeActivePicker()

  const pop = doc.createElement('div')
  pop.className = `latm-popover ${extraClass} forbid-edit`.trim()
  pop.setAttribute('data-latm-mount', options.mount ?? 'picker-popover')
  pop.setAttribute('role', 'dialog')
  pop.setAttribute('aria-label', ariaLabel)
  stopEvents(pop, ['mousedown', 'mouseup', 'click'])
  if (options.header) {
    const header = doc.createElement('div')
    header.className = 'latm-popover-header'
    header.textContent = options.header
    pop.appendChild(header)
  }

  let closed = false
  let cleanupListeners: (() => void) | null = null

  let unregisterPopover = (): void => {}
  const closeHooks: Array<() => void> = []
  const close = () => {
    if (closed) return
    closed = true
    cleanupListeners?.()
    pop.remove()
    unregisterPopover()
    for (const fn of closeHooks.splice(0)) fn()
  }
  const onClose = (fn: () => void) => {
    if (closed) fn()
    else closeHooks.push(fn)
  }

  const attachGlobalListeners = (onEscape?: () => void) => {
    const onOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null
      if (options.keepOpenOnSelector && target?.closest?.(options.keepOpenOnSelector)) return
      if (!pop.contains(e.target as Node)) close()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onEscape?.()
        close()
      }
    }
    doc.addEventListener('keydown', onKeyDown, true)
    const timer = setTimeout(() => {
      if (!closed) {
        doc.addEventListener('mousedown', onOutside, true)
      }
    }, 0)
    cleanupListeners = () => {
      clearTimeout(timer)
      doc.removeEventListener('mousedown', onOutside, true)
      doc.removeEventListener('keydown', onKeyDown, true)
    }
  }

  pop.style.visibility = 'hidden'
  pop.style.left = '0px'
  pop.style.top = '0px'
  doc.body.appendChild(pop)
  const reposition = () => {
    if (!closed) positionAnchoredElement(doc, pop, anchor)
  }
  reposition()
  pop.style.visibility = 'visible'
  unregisterPopover = registerActivePopover(POPOVER_KEYS.picker, close)

  return { pop, close, reposition, attachGlobalListeners, onClose }
}

/**
 * A picker list row with a color dot, its label and, when `selected`, a check mark (labels
 * picker, custom select / multi-select editors). The caller adds the click handler.
 */
export function createDotPickerItem(
  doc: Document,
  opts: { label: string; selected: boolean; dotColor: string; dotClass: string }
): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-popover-item forbid-edit'
  if (opts.selected) btn.classList.add('latm-popover-item-selected')

  const dot = doc.createElement('span')
  dot.className = opts.dotClass
  dot.style.backgroundColor = opts.dotColor

  const txt = doc.createElement('span')
  txt.className = 'latm-popover-item-label'
  txt.textContent = opts.label
  btn.append(dot, txt)

  if (opts.selected) {
    const ck = doc.createElement('span')
    ck.className = 'latm-popover-item-check'
    ck.appendChild(createUiIcon(doc, 'check', 13))
    btn.appendChild(ck)
  }
  return btn
}

export function openPriorityPicker(
  doc: Document,
  anchor: AnchorRect,
  currentPriority: Priority | null,
  onSelect: (priority: Priority | null) => void,
  actions?: PropertyDialogActions | null
): () => void {
  const { pop, close, attachGlobalListeners } = createBasePopover(
    doc,
    anchor,
    'Select priority'
  )

  const currentPrioLabel = doc.createElement('span')
  currentPrioLabel.className = 'latm-popover-item-label'
  currentPrioLabel.textContent = currentPriority ?? 'No Priority'
  const actionBar = createPropertyActionBar(doc, 'Priority', actions, () => close(), [
    createPriorityIcon(doc, currentPriority, 13),
    currentPrioLabel,
  ])
  if (actionBar) {
    pop.appendChild(actionBar)
  } else {
    const header = doc.createElement('div')
    header.className = 'latm-popover-header'
    header.textContent = 'Priority'
    pop.appendChild(header)
  }

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  const choices: Array<Priority | null> = [...PRIORITY_ORDER, null]
  for (const prio of choices) {
    const isCurrent = currentPriority === prio
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-popover-item forbid-edit'
    if (isCurrent) btn.classList.add('latm-popover-item-selected')

    btn.appendChild(createPriorityIcon(doc, prio, 13))
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = prio ?? 'No Priority'
    btn.appendChild(label)

    if (isCurrent) {
      const ck = doc.createElement('span')
      ck.className = 'latm-popover-item-check'
      ck.appendChild(createUiIcon(doc, 'check', 13))
      btn.appendChild(ck)
    }

    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      close()
      onSelect(prio)
    })
    list.appendChild(btn)
  }

  attachGlobalListeners()
  return close
}

export async function createProjectInline(
  ctx: Pick<UiContext, 'mutations' | 'showToast'>,
  title: string
): Promise<ProjectRecord | null> {
  const { sanitized } = sanitizeTitleForPageName(title)
  if (!sanitized) {
    ctx.showToast('Please enter a valid project name.', 'warning')
    return null
  }
  try {
    const res = await ctx.mutations.createProject({ title })
    if (res.titleChanged) {
      ctx.showToast(
        `Created ${res.project.ticketId} (title adjusted to "${res.project.title}")`,
        'info'
      )
    } else {
      ctx.showToast(`Created ${res.project.ticketId}: ${res.project.title}`, 'success')
    }
    return res.project
  } catch (err) {
    ctx.showToast((err as Error).message, 'error')
    return null
  }
}

export function openProjectPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: {
    projects: ProjectRecord[]
    currentProject: string | null
    settings: PluginSettings
    onSelect: (projectPageName: string | null) => void
    onCreateNewProject?: (title: string) => void
    /** Filter/open buttons for the current project (F1.6). */
    actions?: PropertyDialogActions | null
  }
): () => void {
  const { pop, close, attachGlobalListeners } = createBasePopover(
    doc,
    anchor,
    'Select project'
  )
  const currentProj = opts.currentProject
    ? opts.projects.find((p) => p.lowerName === opts.currentProject!.toLowerCase()) ?? null
    : null
  const currentProjLabel = doc.createElement('span')
  currentProjLabel.className = 'latm-popover-item-label'
  currentProjLabel.textContent = currentProj
    ? `${currentProj.ticketId} ${currentProj.title}`
    : opts.currentProject ?? 'No Project'
  const currentProjStatus = currentProj
    ? resolveStatusDefinition('project', currentProj.status, opts.settings)
    : null
  const actionBar = createPropertyActionBar(doc, 'Project', opts.actions, () => close(), [
    ...(currentProjStatus
      ? [createStatusIcon(doc, currentProjStatus.icon, currentProjStatus.color, 13)]
      : []),
    currentProjLabel,
  ])
  if (actionBar) pop.appendChild(actionBar)

  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  const searchInput = doc.createElement('input')
  searchInput.type = 'text'
  searchInput.className = 'latm-popover-search forbid-edit'
  searchInput.placeholder = 'Search projects...'
  stopEvents(searchInput, ['keydown', 'keyup', 'input'])
  searchWrap.appendChild(searchInput)
  pop.appendChild(searchWrap)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  const renderList = () => {
    list.textContent = ''
    const rawQuery = searchInput.value.trim()
    const q = rawQuery.toLowerCase()

    if (!q) {
      const noneBtn = doc.createElement('button')
      noneBtn.type = 'button'
      noneBtn.className = 'latm-popover-item forbid-edit'
      if (!opts.currentProject) noneBtn.classList.add('latm-popover-item-selected')
      const noneLabel = doc.createElement('span')
      noneLabel.className = 'latm-popover-item-label'
      noneLabel.textContent = 'No Project'
      noneBtn.appendChild(noneLabel)
      if (!opts.currentProject) {
        const ck = doc.createElement('span')
        ck.className = 'latm-popover-item-check'
        ck.appendChild(createUiIcon(doc, 'check', 13))
        noneBtn.appendChild(ck)
      }
      noneBtn.addEventListener('click', () => {
        close()
        opts.onSelect(null)
      })
      list.appendChild(noneBtn)
    }

    const matched = opts.projects.filter(
      (p) =>
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.ticketId.toLowerCase().includes(q)
    )

    for (const proj of matched) {
      const isCurrent =
        (opts.currentProject ?? '').toLowerCase() === proj.lowerName
      const st = resolveStatusDefinition('project', proj.status, opts.settings)
      const btn = doc.createElement('button')
      btn.type = 'button'
      btn.className = 'latm-popover-item forbid-edit'
      if (isCurrent) btn.classList.add('latm-popover-item-selected')

      btn.appendChild(createStatusIcon(doc, st.icon, st.color, 13))
      const label = doc.createElement('span')
      label.className = 'latm-popover-item-label'
      label.textContent = `[${proj.ticketId}] ${proj.title}`
      btn.appendChild(label)

      if (isCurrent) {
        const ck = doc.createElement('span')
        ck.className = 'latm-popover-item-check'
        ck.appendChild(createUiIcon(doc, 'check', 13))
        btn.appendChild(ck)
      }

      btn.addEventListener('click', () => {
        close()
        opts.onSelect(proj.originalName)
      })
      list.appendChild(btn)
    }

    const exactExists =
      rawQuery.length > 0 &&
      opts.projects.some(
        (p) => p.title.toLowerCase() === q || p.ticketId.toLowerCase() === q
      )
    if (opts.onCreateNewProject && (!rawQuery || !exactExists)) {
      const div = doc.createElement('div')
      div.className = 'latm-popover-divider'
      list.appendChild(div)

      const newBtn = doc.createElement('button')
      newBtn.type = 'button'
      newBtn.className = 'latm-popover-item forbid-edit'
      newBtn.dataset.latmCreateProject = 'true'
      newBtn.appendChild(createUiIcon(doc, 'plus', 13))
      const lbl = doc.createElement('span')
      lbl.className = 'latm-popover-item-label'
      lbl.textContent = rawQuery ? `Create "${rawQuery}"` : 'New Project...'
      newBtn.appendChild(lbl)
      newBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        const title = searchInput.value.trim()
        if (!title) {
          searchInput.placeholder = 'Type project name...'
          searchInput.focus()
          return
        }
        close()
        opts.onCreateNewProject?.(title)
      })
      list.appendChild(newBtn)
    }
  }

  searchInput.addEventListener('input', renderList)
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })

  renderList()
  attachGlobalListeners()
  setTimeout(() => searchInput.focus(), 0)
  return close
}

/**
 * Live view of one entity's labels for an open labels picker: `read()` returns the labels as
 * the store has them now (`null` once the entity is gone), `subscribe` reports store changes.
 */
export interface LiveLabelsSource {
  read: () => string[] | null
  subscribe: (listener: () => void) => () => void
}

/** `LiveLabelsSource` for the Task/Project page `pageName` in `store`. */
export function liveEntityLabels(
  store: {
    subscribe: (listener: () => void) => () => void
    getTask: (name: string) => { labels: string[] } | null
    getProject: (name: string) => { labels: string[] } | null
  },
  entityType: 'task' | 'project',
  pageName: string
): LiveLabelsSource {
  return {
    read: () => (entityType === 'task' ? store.getTask(pageName) : store.getProject(pageName))?.labels ?? null,
    subscribe: (listener) => store.subscribe(listener),
  }
}

/** Case-insensitive, order-insensitive identity of a label list. */
function labelSetKey(labels: readonly string[]): string {
  return Array.from(new Set(labels.map((l) => l.toLowerCase()))).sort().join('\u0000')
}


/** Case-insensitive A–Z order shared by both sections of the labels picker. */
function compareLabels(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b)
}

/** Label rows the labels picker shows at most, across both sections, before they scroll. */
export const LABELS_PICKER_VISIBLE_ROWS = 8
/** Unselected-list rows kept visible (when it has that many) however many labels are selected. */
export const LABELS_PICKER_MIN_UNSELECTED_ROWS = 4
/** Row height used until a real row has laid out (16px picker row in the default theme). */
const LABELS_PICKER_FALLBACK_ROW_PX = 32.5

/**
 * Splits the labels picker's `LABELS_PICKER_VISIBLE_ROWS` row budget between its sections, given
 * how many rows each holds: the unselected list keeps up to `LABELS_PICKER_MIN_UNSELECTED_ROWS`,
 * the Selected section takes what is left, and the list gets any rows the Selected section does
 * not fill. A section holding more rows than it is given scrolls.
 *
 * E.g. with 9 labels: 4 selected / 5 unselected → 4 + 4 (list scrolls); 5 / 4 → 4 (scrolls) + 4;
 * 6 / 3 → 5 (scrolls) + 3; 0 / 9 → 0 + 8 (scrolls). With 8 labels, 8 / 0 → 8 + 0.
 */
export function allocateLabelsPickerRows(
  selectedRows: number,
  unselectedRows: number
): { selected: number; unselected: number } {
  const reserved = Math.min(unselectedRows, LABELS_PICKER_MIN_UNSELECTED_ROWS)
  const selected = Math.min(selectedRows, LABELS_PICKER_VISIBLE_ROWS - reserved)
  const unselected = Math.min(unselectedRows, LABELS_PICKER_VISIBLE_ROWS - selected)
  return { selected, unselected }
}

/** The labels picker row whose inline color palette is open: one row of one section at most. */
type LabelColorEditing = { section: 'selected' | 'all'; labelLower: string } | null

/**
 * Multi-select labels popover (U-17). Every toggle calls `onChange` with the full next list.
 *
 * Each label is either selected or not, and is listed in exactly one of two sections. Rows of
 * both sections are the same `createDotPickerItem` row (same font, padding and height), so
 * selecting or removing a label moves one identical row from one section to the other.
 *
 * Layout, top to bottom (the popover itself never scrolls):
 * 1. Search/create input (`.latm-popover-search-wrap`): filters the unselected list; `Enter`
 *    selects the existing label matching the query ignoring case, else creates and selects it.
 * 2. Selected section (`[data-latm-labels-selected]`, only while labels are selected): a
 *    `Labels · N selected` header with `Clear` (deselects all, one `onChange`), then the selected
 *    labels A–Z, NOT filtered by the search. Each `.latm-labels-selected-row` has the color dot
 *    button (with `onLabelColorChange`), the label (clicking it removes the label), the F1.6
 *    filter/open buttons (`labelActions`) and a remove `×` (`[data-latm-label-remove]`).
 * 3. Unselected list (`.latm-popover-list`): the matching labels that are not selected, A–Z;
 *    clicking one selects it. `Create "<query>"` is the last row.
 *
 * The two sections share one budget of `LABELS_PICKER_VISIBLE_ROWS` (8) rows, split by
 * `allocateLabelsPickerRows` on every render (toggles and typing): each section's `max-height`
 * fits exactly its share of rows (row height measured from a real row, since it follows the host
 * font) and it scrolls past that.
 *
 * Re-renders keep both containers' `scrollTop`, and the popover is positioned once, on open.
 * Both scroll areas show edge shadows while rows are hidden above / below (`bindScrollShadows`).
 *
 * With `live`, the selection follows changes the picker did not make itself, e.g. a Logseq
 * `Cmd+Z` / `Cmd+Shift+Z` while the picker is open (B2.6): label writes are not optimistic,
 * so the picker remembers the lists it committed that the store has not shown yet. A store
 * value matching one of them is its own write landing (later commits stay selected); any other
 * new value is an outside change and replaces the selection. The picker closes once the entity
 * is gone.
 */
export function openLabelsPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: {
    selectedLabels: string[]
    availableLabels: string[]
    labelColors: Record<string, string>
    onChange: (nextLabels: string[]) => void
    live?: LiveLabelsSource
    /** Filter/open buttons on each label row of the Selected section (F1.6); null hides them for a label. */
    labelActions?: (label: string) => PropertyDialogActions | null
    /** Sets (`color`) or resets (`null`) a label's color; enables the per-row color control (F1.3). */
    onLabelColorChange?: LabelColorChangeHandler
  }
): () => void {
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    anchor,
    'Select labels',
    'latm-labels-popover'
  )

  const selected = new Set<string>(opts.selectedLabels)
  const known = new Set<string>([...opts.availableLabels, ...opts.selectedLabels])
  /** Colors as the picker shows them, updated on each color edit made here. */
  let labelColors = opts.labelColors
  let colorEditing: LabelColorEditing = null
  const onLabelColorChange = opts.onLabelColorChange

  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-popover-search forbid-edit'
  input.placeholder = 'Filter or create label...'
  stopEvents(input, ['keydown', 'keyup', 'input'])
  searchWrap.appendChild(input)
  pop.appendChild(searchWrap)

  // Selected section: attached right above the list only while labels are selected.
  const selectedSection = doc.createElement('div')
  selectedSection.className = 'latm-labels-selected'
  selectedSection.setAttribute('data-latm-labels-selected', '')
  const selectedHeader = doc.createElement('div')
  selectedHeader.className = 'latm-popover-header latm-labels-selected-header'
  const selectedCount = doc.createElement('span')
  selectedCount.className = 'latm-labels-selected-count'
  const clearBtn = doc.createElement('button')
  clearBtn.type = 'button'
  clearBtn.className = 'latm-labels-clear-btn forbid-edit'
  clearBtn.setAttribute('data-latm-labels-clear', '')
  clearBtn.textContent = 'Clear'
  clearBtn.title = 'Remove all labels'
  selectedHeader.append(selectedCount, clearBtn)
  const selectedBody = doc.createElement('div')
  selectedBody.className = 'latm-labels-selected-body'
  selectedSection.append(selectedHeader, selectedBody)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  // Edge shadows while either scroll area has rows hidden above / below.
  const selectedShadows = bindScrollShadows(selectedBody)
  const listShadows = bindScrollShadows(list)
  onClose(() => {
    selectedShadows.destroy()
    listShadows.destroy()
  })

  // Row buttons never take focus, so the search input keeps focus and caret across toggles
  // (a focused row button would be replaced by the re-render). Palette inputs still focus.
  pop.addEventListener('mousedown', (e) => {
    const target = e.target as Element | null
    if (target?.closest?.('button') && !target.closest('input')) e.preventDefault()
  })

  /** Store value last seen by the picker, and committed lists not yet seen in the store. */
  let lastSeenKey = labelSetKey(opts.live?.read() ?? opts.selectedLabels)
  let pendingKeys: string[] = []

  const commit = () => {
    const next = Array.from(selected)
    if (opts.live) pendingKeys.push(labelSetKey(next))
    opts.onChange(next)
  }

  const isColorEditing = (section: 'selected' | 'all', lower: string) =>
    onLabelColorChange !== undefined &&
    colorEditing?.section === section &&
    colorEditing.labelLower === lower

  /**
   * One label row, identical in both sections: the dot picker item (clicking it toggles the
   * label), wrapped with its color dot button (F1.3) when colors are editable, plus its inline
   * palette when expanded.
   */
  const labelRow = (
    section: 'selected' | 'all',
    label: string
  ): { row: HTMLElement; palette: HTMLElement | null } => {
    const item = createDotPickerItem(doc, {
      label,
      selected: false,
      dotColor: getLabelColor(label, labelColors),
      dotClass: 'latm-label-dot',
    })
    item.title = label
    item.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      toggle(label)
    })
    if (!onLabelColorChange) return { row: item, palette: null }
    const lower = label.toLowerCase()
    const expanded = isColorEditing(section, lower)
    const row = wrapWithColorButton(doc, item, {
      name: label,
      dotSelector: '.latm-label-dot',
      expanded,
      onToggle: () => {
        colorEditing = expanded ? null : { section, labelLower: lower }
        render()
      },
    })
    const palette = expanded
      ? createLabelColorPalette(doc, {
          label,
          labelColors,
          onChange: (l, color) => {
            labelColors = setLabelColorOverride(labelColors, l, color)
            onLabelColorChange(l, color)
            render()
          },
        })
      : null
    return { row, palette }
  }

  /** Row height per section, measured once from a real row (0 until one has laid out). */
  const rowHeights = { selected: 0, list: 0 }
  const rowHeight = (section: keyof typeof rowHeights, row: Element | null): number => {
    if (rowHeights[section] <= 0) rowHeights[section] = row?.getBoundingClientRect().height ?? 0
    return rowHeights[section] > 0 ? rowHeights[section] : LABELS_PICKER_FALLBACK_ROW_PX
  }
  /** Sets `el`'s `max-height` to fit exactly `rows` rows plus its gaps and vertical padding. */
  const fitRows = (el: HTMLElement, rows: number, height: number) => {
    const style = (doc.defaultView ?? window).getComputedStyle(el)
    const gap = parseFloat(style.rowGap) || 0
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
    el.style.maxHeight = `${rows * height + Math.max(rows - 1, 0) * gap + padding}px`
  }

  /** Rows (not palettes) currently rendered in each section. */
  let selectedRowCount = 0
  let listRowCount = 0

  const renderSelected = () => {
    const labels = Array.from(selected).sort(compareLabels)
    selectedRowCount = labels.length
    if (labels.length === 0) {
      selectedSection.remove()
      selectedBody.replaceChildren()
      return
    }
    if (!selectedSection.isConnected) list.before(selectedSection)
    selectedCount.textContent = `Labels · ${labels.length} selected`

    const nodes: HTMLElement[] = []
    for (const label of labels) {
      const row = doc.createElement('div')
      row.className = 'latm-popover-item-row latm-labels-selected-row'
      row.setAttribute('data-latm-labels-selected-row', label)
      const { row: lead, palette } = labelRow('selected', label)
      row.appendChild(lead)
      const actions = createPropertyActionButtons(doc, opts.labelActions?.(label), close)
      if (actions) row.appendChild(actions)

      const remove = doc.createElement('button')
      remove.type = 'button'
      remove.className = 'latm-labels-remove-btn forbid-edit'
      remove.setAttribute('data-latm-label-remove', label)
      remove.setAttribute('aria-label', `Remove ${label}`)
      remove.title = `Remove ${label}`
      remove.appendChild(createUiIcon(doc, 'close', 12))
      remove.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        toggle(label)
      })
      row.appendChild(remove)

      nodes.push(row)
      if (palette) nodes.push(palette)
    }
    selectedBody.replaceChildren(...nodes)
  }

  const renderList = () => {
    const q = input.value.trim()
    const qLower = q.toLowerCase()

    const sorted = Array.from(known).sort(compareLabels)
    const matching = sorted.filter(
      (l) => !selected.has(l) && (!qLower || l.toLowerCase().includes(qLower))
    )

    const nodes: HTMLElement[] = []
    for (const labelName of matching) {
      const { row, palette } = labelRow('all', labelName)
      nodes.push(row)
      if (palette) nodes.push(palette)
    }

    const exactExists = sorted.some((l) => l.toLowerCase() === qLower)
    const showCreate = q !== '' && !exactExists
    listRowCount = matching.length + (showCreate ? 1 : 0)
    if (showCreate) {
      const createBtn = doc.createElement('button')
      createBtn.type = 'button'
      createBtn.className = 'latm-popover-item forbid-edit'
      createBtn.setAttribute('data-latm-label-create', q)
      createBtn.appendChild(createUiIcon(doc, 'plus', 13))
      const txt = doc.createElement('span')
      txt.className = 'latm-popover-item-label'
      txt.textContent = `Create "${q}"`
      createBtn.appendChild(txt)
      createBtn.addEventListener('click', (e) => {
        e.preventDefault()
        e.stopPropagation()
        addFromQuery(q)
      })
      nodes.push(createBtn)
    }
    list.replaceChildren(...nodes)
  }

  /**
   * Rebuilds both sections, sizes them to their share of the row budget, then puts back their
   * scroll offsets (one replace per section, no `textContent = ''` collapse) and edge shadows.
   */
  const render = () => {
    const selectedTop = selectedBody.scrollTop
    const listTop = list.scrollTop
    renderSelected()
    renderList()
    const rows = allocateLabelsPickerRows(selectedRowCount, listRowCount)
    if (selectedRowCount > 0) {
      const row = selectedBody.querySelector('.latm-labels-selected-row')
      fitRows(selectedBody, rows.selected, rowHeight('selected', row))
    }
    fitRows(list, rows.unselected, rowHeight('list', list.firstElementChild))
    selectedBody.scrollTop = selectedTop
    list.scrollTop = listTop
    selectedShadows.update()
    listShadows.update()
  }

  /** Moves `label` to the other section and commits. */
  const toggle = (label: string) => {
    if (selected.has(label)) selected.delete(label)
    else selected.add(label)
    // A palette never follows its label into the other section.
    if (colorEditing?.labelLower === label.toLowerCase()) colorEditing = null
    commit()
    render()
  }

  /** Selects the known label matching `query` ignoring case, else creates it; clears the input. */
  const addFromQuery = (query: string) => {
    const qLower = query.toLowerCase()
    const label = Array.from(known).find((l) => l.toLowerCase() === qLower) ?? query
    input.value = ''
    if (!selected.has(label)) {
      known.add(label)
      selected.add(label)
      commit()
    }
    render()
  }

  clearBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    if (selected.size > 0) {
      selected.clear()
      commit()
    }
    render()
  })

  // Typing re-splits the row budget too: the list's row count changes.
  input.addEventListener('input', render)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = input.value.trim()
      if (q) {
        e.preventDefault()
        e.stopPropagation()
        addFromQuery(q)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })

  if (opts.live) {
    const live = opts.live
    const syncFromStore = () => {
      const current = live.read()
      if (current === null) {
        close()
        return
      }
      const key = labelSetKey(current)
      if (key === lastSeenKey) return
      lastSeenKey = key
      const own = pendingKeys.indexOf(key)
      if (own >= 0) {
        pendingKeys = pendingKeys.slice(own + 1)
        if (pendingKeys.length > 0) return
      } else {
        pendingKeys = []
      }
      if (labelSetKey(Array.from(selected)) === key) return
      selected.clear()
      for (const label of current) {
        selected.add(label)
        known.add(label)
      }
      render()
    }
    onClose(live.subscribe(syncFromStore))
  }

  render()
  // Positioned once, now that it has its content; toggles never move it.
  reposition()
  attachGlobalListeners()
  setTimeout(() => input.focus(), 0)
  return close
}
