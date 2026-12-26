import { sanitizeTitleForPageName } from '../model/naming'
import type { PluginSettings, Priority, ProjectRecord } from '../model/types'
import {
  getLabelColor,
  hasLabelColorOverride,
  PRIORITY_ORDER,
  resolveStatusDefinition,
} from '../model/workflows'
import type { LabelColorChangeHandler } from './labelColorPalette'
import type { UiContext } from './context'
import { createPriorityIcon, createStatusIcon, createUiIcon } from './icons'
import {
  createPropertyActionBar,
  createPropertyActionButtons,
  type PropertyDialogActions,
} from './propertyActions'
import { positionAnchoredElement, stopEvents, stopTypingEvents, type AnchorRect } from './popoverPosition'
import { bindScrollShadows } from './scrollShadows'
import { isEditableElement } from './dom'
import { WordUndoHistory, type TextState } from './textUndo'
import { openOptionEditMenu, type OptionUsage } from './optionEditMenu'
import { openPickerClearConfirm } from './pickerClearConfirm'
import { applyOptionChangeToList, validateOptionRename } from '../model/optionEdits'
import { isTriggerPress } from './pickerToggle'
import {
  closePopover,
  hasOpenChildPopover,
  isPopoverOpen,
  POPOVER_KEY_ATTR,
  POPOVER_KEYS,
  registerActivePopover,
} from './popoverManager'
import { showErrorMessageToast } from '../reportFailure'
import { ListNavigation } from './listNavigation'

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
  /** `popoverManager` key (default `POPOVER_KEYS.picker`); opening replaces the popover there. */
  key?: string
  /**
   * Key of the popover this one is a child of, if not the one its anchor is in
   * (`registerActivePopover`'s `parent`). Every base
   * popover leaves `Esc` and outside mousedowns to an open child (`hasOpenChildPopover`).
   */
  parent?: string
  /** Close this popover when one opens under another key (`registerActivePopover`'s option). */
  closeOnOtherOpen?: boolean
}

/**
 * Shared picker popover shell: replaces the popover open under its key (`options.key`, default
 * `POPOVER_KEYS.picker`), stops click propagation, closes on outside mousedown / `Esc` once
 * `attachGlobalListeners` runs (both left to an open child popover: one registered with this one as
 * its `parent`, or opened from a control inside it), and registers under its key.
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
  /**
   * Starts the outside-mousedown / `Esc` handling. `onEscape` runs before `Esc` closes the popover;
   * returning `true` keeps it open (`Esc` closed something inside it). `onKey` sees every other keydown (document,
   * capture phase) while no child popover is open: pickers without a search input use it for
   * their list navigation (U-66).
   */
  attachGlobalListeners: (onEscape?: () => boolean | void, onKey?: (e: KeyboardEvent) => void) => void
  /** Registers `fn` to run once when the popover closes (any way: outside click, Esc, replaced). */
  onClose: (fn: () => void) => void
} {
  const key = options.key ?? POPOVER_KEYS.picker
  closePopover(key)

  const pop = doc.createElement('div')
  pop.className = `latm-popover ${extraClass} forbid-edit`.trim()
  pop.setAttribute('data-latm-mount', options.mount ?? 'picker-popover')
  pop.setAttribute(POPOVER_KEY_ATTR, key)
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

  const hasOpenChild = () => hasOpenChildPopover(key)
  const attachGlobalListeners = (
    onEscape?: () => boolean | void,
    onKey?: (e: KeyboardEvent) => void
  ) => {
    const onOutside = (e: MouseEvent) => {
      if (hasOpenChild()) return
      const target = e.target as HTMLElement | null
      if (options.keepOpenOnSelector && target?.closest?.(options.keepOpenOnSelector)) return
      if (pop.contains(e.target as Node)) return
      if (isTriggerPress(key, e)) return
      close()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // While composing, Esc belongs to the input method.
        if (e.isComposing || hasOpenChild()) return
        e.preventDefault()
        e.stopPropagation()
        if (onEscape?.() !== true) close()
      } else if (onKey && !hasOpenChild()) {
        onKey(e)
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
  unregisterPopover = registerActivePopover(key, close, {
    doc,
    parent: options.parent,
    closeOnOtherOpen: options.closeOnOtherOpen,
    anchor: anchor.el,
  })

  return { pop, close, reposition, attachGlobalListeners, onClose }
}

/**
 * An option picker row (labels picker, custom select / multi-select editors, U-29): the value as
 * a colored `latm-label-chip` (tinted background, colored text). The caller adds the click handler.
 */
export function createChipPickerItem(doc: Document, opts: { label: string; color: string }): HTMLButtonElement {
  const btn = doc.createElement('button')
  btn.type = 'button'
  btn.className = 'latm-popover-item latm-option-item forbid-edit'
  const chip = doc.createElement('span')
  chip.className = 'latm-label-chip latm-option-chip'
  chip.style.backgroundColor = `${opts.color}20`
  chip.style.color = opts.color
  const txt = doc.createElement('span')
  txt.className = 'latm-popover-item-label'
  txt.textContent = opts.label
  chip.appendChild(txt)
  btn.appendChild(chip)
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
  // No search input: the arrow keys and Enter are caught on the document (U-66).
  const nav = new ListNavigation({ rows: () => Array.from(list.querySelectorAll<HTMLElement>('.latm-popover-item')) })
  nav.bindHover(list)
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

  attachGlobalListeners(undefined, (e) => nav.handleKeyDown(e))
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
    showErrorMessageToast(ctx, err)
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
  const { pop, close, reposition, attachGlobalListeners } = createBasePopover(
    doc,
    anchor,
    'Select project',
    'latm-project-picker'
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
  stopTypingEvents(searchInput)
  searchWrap.appendChild(searchInput)
  pop.appendChild(searchWrap)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)
  // Every row (No Project, projects, Create / New Project...) is reachable with the arrows (U-66).
  const nav = new ListNavigation({ rows: () => Array.from(list.querySelectorAll<HTMLElement>('.latm-popover-item')) })
  nav.bindHover(list)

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

  searchInput.addEventListener('input', () => {
    renderList()
    // A query highlights its first result; an empty one highlights nothing (U-66).
    if (searchInput.value.trim()) nav.highlightFirst()
    else nav.clear()
  })
  searchInput.addEventListener('keydown', (e) => {
    if (nav.handleKeyDown(e)) return
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
    }
  })

  renderList()
  // Placed while empty: fit it to the viewport again now that it has its rows.
  reposition()
  attachGlobalListeners()
  setTimeout(() => searchInput.focus(), 0)
  return close
}

/**
 * Live view of one entity's values for an open option picker: `read()` returns the values as
 * the store has them now (`null` once the entity is gone), `subscribe` reports store changes.
 */
export interface LiveOptionValuesSource {
  read: () => string[] | null
  subscribe: (listener: () => void) => () => void
}

/** `LiveOptionValuesSource` of an entity's labels (the labels picker's `live`). */
export type LiveLabelsSource = LiveOptionValuesSource

/** `LiveLabelsSource` for the Task/Project page `pageName` in `store`. */
export function liveEntityLabels(
  store: {
    subscribe: (listener: () => void) => () => void
    getTask: (name: string) => { labels: string[] } | null
    getProject: (name: string) => { labels: string[] } | null
  },
  entityType: 'task' | 'project',
  /** The page's name; a function when it may be renamed while the picker is open. */
  pageName: string | (() => string)
): LiveLabelsSource {
  return {
    read: () => {
      const name = typeof pageName === 'function' ? pageName() : pageName
      return (entityType === 'task' ? store.getTask(name) : store.getProject(name))?.labels ?? null
    },
    subscribe: (listener) => store.subscribe(listener),
  }
}

/** Case-insensitive, order-insensitive identity of a value list. */
function valueSetKey(values: readonly string[]): string {
  return Array.from(new Set(values.map((v) => v.toLowerCase()))).sort().join('\u0000')
}

/** Case-insensitive A–Z order (the labels picker's `order: 'alpha'`). */
const optionCollator = new Intl.Collator(undefined, { sensitivity: 'base' })
function compareAlpha(a: string, b: string): number {
  return optionCollator.compare(a, b) || a.localeCompare(b)
}

/** Option rows an option picker shows at most, across both sections, before they scroll. */
export const OPTION_PICKER_VISIBLE_ROWS = 8
/** Unselected-list rows kept visible (when it has that many) however many values are selected. */
export const OPTION_PICKER_MIN_UNSELECTED_ROWS = 4
/** Row height used until a real row has laid out (16px picker row in the default theme). */
const OPTION_PICKER_FALLBACK_ROW_PX = 32.5

/**
 * Splits the option picker's `OPTION_PICKER_VISIBLE_ROWS` row budget between its sections: the
 * unselected list keeps up to `OPTION_PICKER_MIN_UNSELECTED_ROWS`, the Selected section takes what
 * is left, and the list gets any rows Selected does not fill. A section given fewer rows scrolls.
 * E.g. 9 values: 4 selected / 5 unselected → 4 + 4; 5 / 4 → 4 + 4; 6 / 3 → 5 + 3; 0 / 9 → 0 + 8.
 */
export function allocateOptionPickerRows(
  selectedRows: number,
  unselectedRows: number
): { selected: number; unselected: number } {
  const reserved = Math.min(unselectedRows, OPTION_PICKER_MIN_UNSELECTED_ROWS)
  const selected = Math.min(selectedRows, OPTION_PICKER_VISIBLE_ROWS - reserved)
  const unselected = Math.min(unselectedRows, OPTION_PICKER_VISIBLE_ROWS - selected)
  return { selected, unselected }
}

/**
 * Graph-wide rename / delete of one value from the option picker's edit menu (U-29). The picker
 * updates its own lists at once (optimistically) and leaves the writes, and reporting their
 * failures, to `rename` / `remove`.
 */
export interface OptionEditHandlers {
  /** Which values get Rename / Delete (default: all). */
  canEdit?: (value: string) => boolean
  /** The value a typed name would be written as, or `null` when nothing valid is left. */
  sanitize: (raw: string) => string | null
  /**
   * Values held on Tasks/Projects that the picker may not list (e.g. a custom property's
   * hand-typed values on other pages); a rename onto one is rejected like one onto a listed value.
   */
  valuesInUse?: () => readonly string[]
  /** Renames `from` to `to` everywhere (validated: not blank, no other value equal ignoring case). */
  rename: (from: string, to: string) => void
  /** Tasks / Projects holding `value`, for the delete confirmation. */
  usage: (value: string) => OptionUsage
  /** Why `value` can't be deleted (e.g. a property's last option), else `null`. */
  deleteBlockedReason?: (value: string) => string | null
  /** Removes `value` everywhere (after the user confirmed). */
  remove: (value: string) => void
  /**
   * The selection after a rename / delete changed it (not a toggle: `onChange` is not called).
   * For callers that keep their own copy of the selection (create modal, bulk bars).
   */
  onSelectionEdited?: (next: string[]) => void
}

/** `'single'`: at most one value, picking one replaces it. `'multi'`: each click toggles one. */
export type OptionPickerMode = 'single' | 'multi'

export interface OptionPickerOptions {
  mode: OptionPickerMode
  /** Property name: Selected header (`<name> · N selected`, or `<name>` in single mode), aria label. */
  name: string
  /** Search input placeholder. */
  placeholder: string
  /** Values selected when the picker opens. */
  selected: string[]
  /** Known values, listed below the Selected section (selected values not in it are added). */
  options: string[]
  /**
   * Called with the full next selection after every change (single mode: `[]` or `[value]`).
   * Writes are not assumed to be optimistic (see `live`).
   */
  onChange: (next: string[]) => void
  /** Offers `Create "<value>"` (and `Enter` on an unknown query adds it as a new value). Default false. */
  allowCreate?: boolean
  /**
   * With `allowCreate`: the value a typed (trimmed) query would create, e.g. sanitized; `null`
   * when it can't be created (invalid, or no room for another option), which hides the Create
   * row. A result equal to a known value ignoring case selects that value instead. Default: the
   * query itself.
   */
  createValue?: (query: string) => string | null
  /**
   * With `allowCreate`: called with a new value right before the change that selects it, and
   * again when `Cmd+Shift+Z` redoes that creation (U-34).
   */
  onCreate?: (value: string) => void
  /**
   * With `allowCreate`: called when `Cmd+Z` undoes the creation of `value` in this picker session
   * (U-34), right after the change that deselects it (e.g. to drop it from a property's saved
   * options). The picker removes it from its own list either way.
   */
  onUndoCreate?: (value: string) => void
  /** Follows changes the picker did not make itself (undo/redo) while open; closes once the entity is gone. */
  live?: LiveOptionValuesSource
  /** Filter/open buttons on each Selected row (F1.6); null hides them for a value. */
  valueActions?: (value: string) => PropertyDialogActions | null
  /** Chip color of a value. */
  colorOf: (value: string) => string
  /** Whether a value's color was picked by the user (highlights its palette swatch). */
  hasCustomColor?: (value: string) => boolean
  /** Saves a picked color; adds the Color section to the edit menu (F1.3, U-29). */
  onColorChange?: (value: string, hex: string) => void
  /** Which values get the Color section when `onColorChange` is set (default: all). */
  canEditColor?: (value: string) => boolean
  /** Rename / Delete sections of the edit menu (U-29); see `OptionEditHandlers`. */
  edit?: OptionEditHandlers
  /** `'alpha'` (default): both sections A–Z ignoring case. `'given'`: the order of `options`. */
  order?: 'alpha' | 'given'
  /** Attribute set to the value on each option button (e.g. `data-latm-cprop-option`). */
  optionAttr?: string
  /** Extra popover class and `data-latm-mount` (default `picker-popover`). */
  popoverClass?: string
  mount?: string
}

/**
 * Searchable option picker (U-17 layout, generalized in U-18-1) behind the labels picker and the
 * custom `select` / `multi-select` editors.
 *
 * Top to bottom: the search input (filters the unselected list; keyboard per U-66, see `nav`
 * below: the arrows move a highlight over the list and its Create row, typing highlights the
 * exact match or else the first row, `Enter` picks the highlighted row; with none highlighted
 * `Enter` selects the value matching ignoring case, else creates it when `allowCreate`), the Selected section
 * (`[data-latm-labels-selected]`, only while values are selected: header + `Clear`
 * (`[data-latm-labels-clear]`), then the selected values with F1.6 actions and a remove `×`
 * (`[data-latm-label-remove]`)), then the unselected list ending in `Create "<query>"`
 * (`[data-latm-label-create]`) when creation is allowed. Each value is in exactly one section, as
 * the same `createChipPickerItem` chip (U-29: a colored `latm-label-chip`, no dot), so a toggle
 * moves one identical row. Both sections share `allocateOptionPickerRows`' row budget, keep
 * `scrollTop` across re-renders and show edge shadows (`bindScrollShadows`); the popover is
 * positioned once. (The `latm-labels-*` hooks predate U-18 and are shared by every option picker.)
 *
 * Edit menu (U-29): values with a Color section (`onColorChange` + `canEditColor`) or Rename /
 * Delete (`edit` + `edit.canEdit`) get an edit (pencil) button `[data-latm-option-edit]`,
 * first of the controls right of the chip (T-21156): on Selected rows before the filter / open
 * actions and the remove `×`, on list rows revealed on row hover / keyboard focus. It
 * opens `openOptionEditMenu` (a floating overlay outside the scroll sections, never clipped);
 * it is the picker's child popover, so while it is open `Esc` and outside clicks close only the
 * menu (`hasOpenChildPopover`). A rename / delete updates the picker's lists at once (`applyEdit`) and
 * hands the graph-wide work to `edit.rename` / `edit.remove`.
 *
 * `Clear` asks first (T-21280, `openPickerClearConfirm`), also a child popover; `×` does not. Only
 * confirming changes the selection, as one undo step. Any press outside the confirmation, the
 * picker's own controls included, only dismisses it; an outside `live` change does too, so a
 * confirmation never clears values it was not opened for.
 *
 * Values match ignoring case: an opening or live value equal to a known option ignoring case is
 * shown (and written back) as that option. In single mode, picking an unselected value writes
 * `[value]` and closes the picker; the Selected row's `×` and `Clear` write `[]` and keep it open.
 * In multi mode every toggle writes the full list and keeps it open.
 *
 * With `live`, the selection follows changes the picker did not make itself, e.g. a Logseq
 * `Cmd+Z` / `Cmd+Shift+Z` while the picker is open (B2.6): writes are not optimistic, so the
 * picker remembers the lists it committed that the store has not shown yet. A store value
 * matching one of them is its own write landing (later commits stay selected); any other new
 * value is an outside change and replaces the selection (and drops the session undo history,
 * see below). The picker closes once the entity is gone.
 *
 * Session undo/redo (U-34): every change made in this open picker (select from the list, `×`,
 * `Clear`, create) is one step. `Cmd+Z` / `Ctrl+Z` reverts the last step through `onChange`, and
 * `Cmd+Shift+Z` / `Ctrl+Shift+Z` reapplies it; a new change clears the redo steps. Undoing a step
 * that created a value also removes that value from the list and calls `onUndoCreate`; redoing it
 * adds it back through `onCreate`. Undo restores a pre-existing value's selection only, so it
 * stays listed. Typing in the search input is on the same timeline, a word at a time
 * (`WordUndoHistory`, replacing the input's native per-character undo): `Cmd+Z` reverts the newest
 * step of either kind and `Cmd+Shift+Z` (or `Cmd+Y`) reapplies the oldest undone one, so filtering
 * then clicking a row undoes the click first, and erasing the query then undoing brings the text
 * back before touching the selection. Any new change (a picker step or typing) clears the redo
 * steps of both. With focus in the search input, on the picker, a non-text control of its edit
 * menu or `<body>`, the keys never reach Logseq, even with nothing to undo; keys aimed at a field
 * (e.g. the edit menu's rename input) or elsewhere on the page are left alone. Undo never restores query text cleared by an add. An edit-menu rename / delete
 * (U-29) is a graph-wide change the picker can't undo, so it drops the session history too.
 */
export function openOptionPicker(doc: Document, anchor: AnchorRect, opts: OptionPickerOptions): () => void {
  const single = opts.mode === 'single'
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    anchor,
    `Select ${opts.name.toLowerCase()}`,
    `latm-option-picker ${opts.popoverClass ?? ''}`,
    { mount: opts.mount }
  )

  /** Known values in `options` order (exact strings; never two equal ignoring case on add). */
  const known: string[] = []
  const findKnown = (value: string) => {
    if (known.includes(value)) return value
    const lower = value.toLowerCase()
    return known.find((v) => v.toLowerCase() === lower)
  }
  for (const v of opts.options) if (!known.includes(v)) known.push(v)
  /** `value` as the known value equal to it ignoring case, adding it when there is none. */
  const canonical = (value: string): string => {
    const hit = findKnown(value)
    if (hit !== undefined) return hit
    known.push(value)
    return value
  }
  /** The value a typed query would create, or null (creation off, or `createValue` refuses it). */
  const createdValue = (query: string): string | null => {
    if (opts.allowCreate !== true) return null
    const value = opts.createValue ? opts.createValue(query) : query
    return value ? value : null
  }
  const fromValues = (values: readonly string[]): string[] => {
    const out = values.map(canonical)
    return single ? out.slice(0, 1) : out
  }

  const selected = new Set<string>(fromValues(opts.selected))
  const compare =
    opts.order === 'given'
      ? (a: string, b: string) => known.indexOf(a) - known.indexOf(b)
      : compareAlpha
  /** Colors picked in this picker, by lowercased value (shown until it closes). */
  const pickedColors = new Map<string, string>()
  const colorOf = (value: string) => pickedColors.get(value.toLowerCase()) ?? opts.colorOf(value)
  const onColorChange = opts.onColorChange
  const canColor = (value: string) => Boolean(onColorChange) && (opts.canEditColor?.(value) ?? true)
  const canEdit = (value: string) => Boolean(opts.edit) && (opts.edit?.canEdit?.(value) ?? true)
  /** The open edit menu (U-29): its `close` and the lowercased value it edits. */
  let editMenu: { close: () => void; lower: string } | null = null
  /** Dismisses the open `Clear` confirmation (T-21280), if any. */
  let closeClearConfirm: (() => void) | null = null

  /** A non-focusing `<button>` (see the popover `mousedown` below) running `onClick`. */
  const button = (className: string, attr: [string, string], onClick: () => void) => {
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = `${className} forbid-edit`
    btn.setAttribute(...attr)
    btn.addEventListener('click', onClick)
    return btn
  }

  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  const input = doc.createElement('input')
  input.type = 'text'
  input.className = 'latm-popover-search forbid-edit'
  input.placeholder = opts.placeholder
  stopTypingEvents(input)
  /** Orders picker steps and search-input steps on one timeline (U-34). */
  let seq = 0
  const stamp = () => ++seq
  /** The search input's own word-grouped undo/redo (U-34), used instead of the native one. */
  const queryHistory = new WordUndoHistory('', stamp)
  searchWrap.appendChild(input)
  pop.appendChild(searchWrap)

  // Selected section: attached right above the list only while values are selected.
  const selectedSection = doc.createElement('div')
  selectedSection.className = 'latm-labels-selected'
  selectedSection.setAttribute('data-latm-labels-selected', '')
  const selectedHeader = doc.createElement('div')
  selectedHeader.className = 'latm-popover-header latm-popover-header-row latm-labels-selected-header'
  const selectedCount = doc.createElement('span')
  selectedCount.className = 'latm-labels-selected-count'
  const clearBtn = button('latm-labels-clear-btn', ['data-latm-labels-clear', ''], () => {
    editMenu?.close()
    closeClearConfirm = openPickerClearConfirm(doc, clearBtn, {
      name: opts.name,
      values: Array.from(selected),
      onConfirm: () => {
        selected.clear()
        commit()
        render()
      },
      onClose: () => {
        closeClearConfirm = null
        if (pop.isConnected) input.focus()
      },
    })
  })
  clearBtn.textContent = 'Clear'
  clearBtn.setAttribute('aria-haspopup', 'dialog')
  clearBtn.title = single ? `Clear ${opts.name}` : `Remove all ${opts.name.toLowerCase()}`
  selectedHeader.append(selectedCount, clearBtn)
  const selectedBody = doc.createElement('div')
  selectedBody.className = 'latm-labels-selected-body'
  selectedSection.append(selectedHeader, selectedBody)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)

  /**
   * Arrow-key highlight over the unselected list and its Create row (U-66; Selected rows are
   * removed with their `×` only). `Enter` on it does what a click does; in multi mode it first
   * clears the query (like `addFromQuery`, never restored by undo) and then leaves no row
   * highlighted, focus staying in the input.
   */
  const nav = new ListNavigation({
    rows: () => Array.from(list.querySelectorAll<HTMLElement>('.latm-option-item, [data-latm-label-create]')),
    onActivate: (row) => {
      if (single) {
        row.click()
        return
      }
      input.value = ''
      queryHistory.reset('')
      row.click()
      if (!pop.isConnected) return
      nav.clear()
      input.focus()
    },
  })
  nav.bindHover(list)
  /**
   * After the query changed: highlights the option equal to it ignoring case (so `Enter` still
   * picks an exact match over a longer one listed first), else the first row; none when empty.
   */
  const highlightForQuery = () => {
    const q = input.value.trim().toLowerCase()
    if (!q) nav.clear()
    else nav.highlightFirst((row) => row.classList.contains('latm-option-item') && row.title.toLowerCase() === q)
  }

  const selectedShadows = bindScrollShadows(selectedBody)
  const listShadows = bindScrollShadows(list)
  onClose(() => {
    selectedShadows.destroy()
    listShadows.destroy()
  })

  // Buttons never take focus, so the search input keeps focus and caret across re-renders.
  pop.addEventListener('mousedown', (e) => {
    if ((e.target as Element | null)?.closest?.('button')) e.preventDefault()
  })

  // A press in the picker while `Clear` is being confirmed only dismisses the confirmation: the
  // click that follows must not toggle a value (or reopen it, on `Clear` itself).
  let swallowClick = false
  pop.addEventListener(
    'mousedown',
    (e) => {
      swallowClick = closeClearConfirm !== null
      if (!closeClearConfirm) return
      closeClearConfirm()
      // Keep the focus just given back to the search input.
      if (e.target !== input) e.preventDefault()
    },
    true
  )
  pop.addEventListener(
    'click',
    (e) => {
      if (!swallowClick) return
      swallowClick = false
      e.preventDefault()
      e.stopPropagation()
    },
    true
  )
  // A press released outside the picker has no click: don't swallow a later keyboard one.
  pop.addEventListener('keydown', () => (swallowClick = false), true)
  onClose(() => closeClearConfirm?.())

  /** Store value last seen by the picker, and committed lists not yet seen in the store. */
  let lastSeenKey = valueSetKey(opts.live?.read() ?? opts.selected)
  let pendingKeys: string[] = []

  /** One undoable change of this picker session (U-34): the selection before/after it, in write order. */
  interface HistoryStep {
    before: string[]
    after: string[]
    /** The value the step created (added to `known` and passed to `onCreate`), if any. */
    created: string | null
    /** Position on the timeline shared with the search input's steps. */
    seq: number
  }
  const undoStack: HistoryStep[] = []
  const redoStack: HistoryStep[] = []
  /** The selection last written (or opened with / synced or edited to): the next step's `before`. */
  let committed = Array.from(selected)
  /** Forgets the session history from `baseline` (outside change, rename / delete). */
  const resetHistory = (baseline = Array.from(selected)) => {
    undoStack.length = 0
    redoStack.length = 0
    committed = baseline
  }

  /** Writes `next` as the selection, remembering it for `live` sync. */
  const write = (next: string[]) => {
    committed = next
    if (opts.live) pendingKeys.push(valueSetKey(next))
    opts.onChange(next)
  }

  /** Writes the current selection as a new undoable step (`created`: the value it created). */
  const commit = (created: string | null = null) => {
    const before = committed
    const next = Array.from(selected)
    undoStack.push({ before, after: next, created, seq: stamp() })
    // A new change: no redo of either history applies, and later typing is a new text step.
    redoStack.length = 0
    queryHistory.endStep()
    write(next)
  }

  /** Replaces the selection with `values` (exact known strings) and writes it, without a new step. */
  const restore = (values: string[]) => {
    editMenu?.close()
    selected.clear()
    for (const value of values) selected.add(value)
    write(values.slice())
  }

  const undo = () => {
    const step = undoStack.pop()
    if (!step) return
    restore(step.before)
    if (step.created !== null) {
      const at = known.indexOf(step.created)
      if (at >= 0) known.splice(at, 1)
      pickedColors.delete(step.created.toLowerCase())
      opts.onUndoCreate?.(step.created)
    }
    redoStack.push(step)
    render()
  }

  const redo = () => {
    const step = redoStack.pop()
    if (!step) return
    if (step.created !== null && findKnown(step.created) === undefined) {
      known.push(step.created)
      opts.onCreate?.(step.created)
    }
    restore(step.after)
    undoStack.push(step)
    render()
  }

  /** One option chip, identical in both sections; only the unselected list's chip is clickable (U-31: Selected removes via `×` only). */
  const optionItem = (value: string): HTMLButtonElement => {
    const item = createChipPickerItem(doc, { label: value, color: colorOf(value) })
    item.title = value
    if (opts.optionAttr) item.setAttribute(opts.optionAttr, value)
    return item
  }

  /** The row's edit (pencil) button opening the edit menu, or null when nothing is editable. */
  const editButton = (value: string): HTMLButtonElement | null => {
    if (!canColor(value) && !canEdit(value)) return null
    const lower = value.toLowerCase()
    const btn = button('latm-prop-action-btn latm-option-edit-btn', ['data-latm-option-edit', value], () => {
      if (editMenu?.lower === lower) {
        editMenu.close()
        return
      }
      openEditMenu(value, btn)
    })
    btn.setAttribute('aria-label', `Edit ${value}`)
    btn.setAttribute('aria-haspopup', 'dialog')
    btn.setAttribute('aria-expanded', String(editMenu?.lower === lower))
    btn.title = `Edit ${value}`
    btn.appendChild(createUiIcon(doc, 'pencil', 12))
    return btn
  }

  /** Opens the edit menu (U-29) for `value` at `trigger`, replacing one already open. */
  const openEditMenu = (value: string, trigger: HTMLElement) => {
    editMenu?.close()
    const lower = value.toLowerCase()
    const edit = opts.edit && canEdit(value) ? opts.edit : null
    const menu = { lower, close: () => {} }
    menu.close = openOptionEditMenu(doc, trigger, {
      value,
      rename: edit
        ? {
            validate: (raw) =>
              validateOptionRename(
                value,
                raw,
                [...known, ...(edit.valuesInUse?.() ?? [])].filter((v) => v.toLowerCase() !== lower),
                edit.sanitize
              ),
            commit: (to) => {
              applyEdit(value, to)
              edit.rename(value, to)
            },
          }
        : undefined,
      color: canColor(value)
        ? {
            current: () => colorOf(value),
            custom: () => pickedColors.has(lower) || (opts.hasCustomColor?.(value) ?? false),
            onPick: (hex) => {
              pickedColors.set(lower, hex)
              onColorChange?.(value, hex)
              render()
            },
          }
        : undefined,
      remove: edit
        ? {
            usage: () => edit.usage(value),
            blockedReason: () => edit.deleteBlockedReason?.(value) ?? null,
            commit: () => {
              applyEdit(value, null)
              edit.remove(value)
            },
          }
        : undefined,
      onClose: () => {
        if (editMenu !== menu) return
        editMenu = null
        // Re-renders replace the buttons, so reset whichever one shows the menu open now.
        for (const b of pop.querySelectorAll('[data-latm-option-edit][aria-expanded="true"]')) {
          b.setAttribute('aria-expanded', 'false')
        }
        // Give the search input its focus back (the rename input had it).
        if (pop.isConnected) input.focus()
      },
    })
    editMenu = menu
    trigger.setAttribute('aria-expanded', 'true')
  }
  onClose(() => editMenu?.close())

  /**
   * Applies a rename (`to`) or delete (`to: null`) of `from` to the picker's own lists at once:
   * known values (a rename keeps the position), the selection and picked colors. Calls
   * `onSelectionEdited` when the selection changed.
   */
  const applyEdit = (from: string, to: string | null) => {
    const fromLower = from.toLowerCase()
    // Merging into another known value keeps that value's spelling.
    const toLower = to?.toLowerCase()
    const merged = to === null ? undefined : known.find((v) => v.toLowerCase() === toLower && v.toLowerCase() !== fromLower)
    const change = { from, to: merged ?? to }
    known.splice(0, known.length, ...applyOptionChangeToList(known, change))

    const before = Array.from(selected)
    const after = applyOptionChangeToList(before, change)
    const wasSelected = after !== before
    if (wasSelected) {
      selected.clear()
      for (const v of after) selected.add(v)
    }

    // A rename keeps the current color, custom or default (U-33): remember it under the new
    // name unless the new name already resolves to it (e.g. a case-only rename of a default).
    const keptColor = to !== null ? colorOf(from) : null
    pickedColors.delete(fromLower)
    if (to !== null) pickedColors.delete(to.toLowerCase())
    if (keptColor !== null && to !== null && opts.colorOf(to) !== keptColor) pickedColors.set(to.toLowerCase(), keptColor)

    // A graph-wide rename / delete is not a picker step and its history no longer applies (U-34).
    resetHistory()
    if (wasSelected) opts.edit?.onSelectionEdited?.(Array.from(selected))
    render()
  }

  /** Row height, measured once from a real row (rows are identical in both sections). */
  let rowPx = 0
  /** Sets `el`'s `max-height` to fit exactly `rows` rows plus its gaps and vertical padding. */
  const fitRows = (el: HTMLElement, rows: number) => {
    if (rowPx <= 0) rowPx = el.firstElementChild?.getBoundingClientRect().height ?? 0
    const style = (doc.defaultView ?? window).getComputedStyle(el)
    const gap = parseFloat(style.rowGap) || 0
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
    const height = rowPx > 0 ? rowPx : OPTION_PICKER_FALLBACK_ROW_PX
    el.style.maxHeight = `${rows * height + Math.max(rows - 1, 0) * gap + padding}px`
  }

  const renderSelected = () => {
    const values = Array.from(selected).sort(compare)
    if (values.length === 0) {
      selectedSection.remove()
      selectedBody.replaceChildren()
      return
    }
    if (!selectedSection.isConnected) list.before(selectedSection)
    selectedCount.textContent = single ? opts.name : `${opts.name} · ${values.length} selected`

    const nodes: HTMLElement[] = []
    for (const value of values) {
      const row = doc.createElement('div')
      row.className = 'latm-popover-item-row latm-labels-selected-row'
      row.setAttribute('data-latm-labels-selected-row', value)
      row.appendChild(optionItem(value))
      const edit = editButton(value)
      if (edit) row.appendChild(edit)
      const actions = createPropertyActionButtons(doc, opts.valueActions?.(value), close)
      if (actions) row.appendChild(actions)
      const remove = button('latm-prop-action-btn latm-labels-remove-btn', ['data-latm-label-remove', value], () =>
        toggle(value)
      )
      remove.setAttribute('aria-label', `Remove ${value}`)
      remove.title = `Remove ${value}`
      remove.appendChild(createUiIcon(doc, 'close', 12))
      row.appendChild(remove)
      nodes.push(row)
    }
    selectedBody.replaceChildren(...nodes)
  }

  /** Renders the unselected list (edit buttons revealed on row hover / focus); returns its row count. */
  const renderList = (): number => {
    const q = input.value.trim()
    const qLower = q.toLowerCase()
    const matching = known
      .filter((v) => !selected.has(v) && (!qLower || v.toLowerCase().includes(qLower)))
      .sort(compare)

    const nodes: HTMLElement[] = []
    for (const value of matching) {
      const item = optionItem(value)
      item.addEventListener('click', () => toggle(value))
      const edit = editButton(value)
      if (!edit) {
        nodes.push(item)
        continue
      }
      const row = doc.createElement('div')
      row.className = 'latm-popover-item-row latm-option-row'
      row.append(item, edit)
      nodes.push(row)
    }

    const created = q !== '' && findKnown(q) === undefined ? createdValue(q) : null
    const showCreate = created !== null && findKnown(created) === undefined
    if (showCreate) {
      const createBtn = button('latm-popover-item', ['data-latm-label-create', created], () => addFromQuery(q))
      const txt = doc.createElement('span')
      txt.className = 'latm-popover-item-label'
      txt.textContent = `Create "${created}"`
      createBtn.append(createUiIcon(doc, 'plus', 13), txt)
      nodes.push(createBtn)
    }
    list.replaceChildren(...nodes)
    return matching.length + (showCreate ? 1 : 0)
  }

  /** Rebuilds both sections, splits the row budget, and restores scroll offsets and shadows. */
  const render = () => {
    const selectedTop = selectedBody.scrollTop
    const listTop = list.scrollTop
    renderSelected()
    const rows = allocateOptionPickerRows(selected.size, renderList())
    if (selected.size > 0) fitRows(selectedBody, rows.selected)
    fitRows(list, rows.unselected)
    selectedBody.scrollTop = selectedTop
    list.scrollTop = listTop
    selectedShadows.update()
    listShadows.update()
    nav.refresh('keep')
  }

  /** Selects an unselected value (single mode: replacing the current one, then closing). */
  const select = (value: string, created: string | null = null) => {
    if (single) {
      selected.clear()
      selected.add(value)
      commit(created)
      close()
      return
    }
    selected.add(value)
    commit(created)
    render()
  }

  /** Moves `value` to the other section and commits. */
  const toggle = (value: string) => {
    if (!selected.has(value)) {
      select(value)
      return
    }
    selected.delete(value)
    commit()
    render()
  }

  /**
   * Selects the known value matching `query` (or the value it would create) ignoring case, else
   * (with `allowCreate`) creates that value (`onCreate`) and selects it; clears the input. Does
   * nothing for an unknown query that can't be created.
   */
  const addFromQuery = (query: string) => {
    let value = findKnown(query)
    let isNew = false
    if (value === undefined) {
      const created = createdValue(query)
      if (created === null) return
      value = findKnown(created)
      if (value === undefined) {
        value = canonical(created)
        isNew = true
        opts.onCreate?.(value)
      }
    }
    input.value = ''
    // Cleared query text is never restored by undo (U-34).
    queryHistory.reset('')
    if (!selected.has(value)) {
      select(value, isNew ? value : null)
      return
    }
    if (single) close()
    else render()
  }

  // Typing re-splits the row budget too: the list's row count changes.
  input.addEventListener('input', () => {
    queryHistory.record(input.value)
    // New typing is a new change: the picker's undone steps can't be redone after it.
    redoStack.length = 0
    render()
    highlightForQuery()
  })
  input.addEventListener('keydown', (e) => {
    if (nav.handleKeyDown(e)) return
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

  // Session undo/redo shortcuts (U-34), caught in the capture phase before Logseq's handlers.
  const keyTarget: Document | Window = doc.defaultView ?? doc
  /** Applies one step of the query's word-grouped history and re-filters the list. */
  const queryUndoRedo = (action: 'undo' | 'redo') => {
    const current: TextState = {
      value: input.value,
      selectionStart: input.selectionStart ?? input.value.length,
      selectionEnd: input.selectionEnd ?? input.value.length,
    }
    const state = action === 'undo' ? queryHistory.undo(current) : queryHistory.redo(current)
    if (!state) return
    input.value = state.value
    input.setSelectionRange(state.selectionStart, state.selectionEnd)
    render()
    highlightForQuery()
  }
  const onUndoKey = (e: Event) => {
    const ke = e as KeyboardEvent
    const action = optionPickerUndoAction(ke)
    if (!action) return
    const target = ke.target as Element | null
    if (target && target !== input) {
      const ours =
        target === doc.body ||
        target === doc.documentElement ||
        pop.contains(target) ||
        target.closest?.('[data-latm-option-edit-menu], [data-latm-picker-clear-confirmation]') != null
      // Aimed at a field (e.g. the edit menu's rename input) or something else on the page.
      if (!ours || isEditableElement(target)) return
    }
    ke.preventDefault()
    ke.stopImmediatePropagation()
    // The confirmation is about the selection as it is now: no steps behind it.
    if (closeClearConfirm) return
    // One timeline: undo the newest step of either history, redo the oldest undone one.
    const pickerSeq = (action === 'undo' ? undoStack : redoStack).at(-1)?.seq ?? null
    const querySeq = action === 'undo' ? queryHistory.undoSeq : queryHistory.redoSeq
    if (pickerSeq === null && querySeq === null) return
    const onQuery =
      pickerSeq === null || (querySeq !== null && (action === 'undo' ? querySeq > pickerSeq : querySeq < pickerSeq))
    if (onQuery) queryUndoRedo(action)
    else (action === 'undo' ? undo : redo)()
  }
  keyTarget.addEventListener('keydown', onUndoKey, true)
  onClose(() => keyTarget.removeEventListener('keydown', onUndoKey, true))

  if (opts.live) {
    const live = opts.live
    const syncFromStore = () => {
      const current = live.read()
      if (current === null) {
        close()
        return
      }
      const key = valueSetKey(current)
      if (key === lastSeenKey) return
      lastSeenKey = key
      const own = pendingKeys.indexOf(key)
      if (own >= 0) {
        pendingKeys = pendingKeys.slice(own + 1)
        if (pendingKeys.length > 0) return
      } else {
        pendingKeys = []
        closeClearConfirm?.()
        // An outside change: the session's undo history no longer describes the value.
        resetHistory(fromValues(current))
      }
      if (valueSetKey(Array.from(selected)) === key) return
      selected.clear()
      for (const value of fromValues(current)) selected.add(value)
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

/**
 * The option picker's session undo/redo shortcut (U-34) a keydown is: `Cmd+Z` / `Ctrl+Z` →
 * `'undo'`, with `Shift` → `'redo'`, and `Cmd+Y` / `Ctrl+Y` (Logseq's other redo key) →
 * `'redo'`; `null` for anything else (incl. `Alt` and IME composition).
 */
export function optionPickerUndoAction(e: KeyboardEvent): 'undo' | 'redo' | null {
  if (e.isComposing || e.altKey || !(e.metaKey || e.ctrlKey)) return null
  const key = e.key.toLowerCase()
  if (key === 'y') return e.shiftKey ? null : 'redo'
  if (key !== 'z') return null
  return e.shiftKey ? 'redo' : 'undo'
}

/**
 * Multi-select labels popover (U-17): `openOptionPicker` in `'multi'` mode, A–Z, with creation
 * (`Enter` adds the highlighted row, U-66; with none, the label matching ignoring case, else creates it). Every toggle calls
 * `onChange` with the full next list. Labels without `onLabelColorChange` get no Color section,
 * without `edit` no Rename / Delete (and no edit button when neither is given).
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
    /** Sets (`color`) or resets (`null`) a label's color; adds the edit menu's Color section (F1.3). */
    onLabelColorChange?: LabelColorChangeHandler
    /** Graph-wide Rename / Delete in the edit menu (U-29, `labelEditHandlers`). */
    edit?: OptionEditHandlers
  }
): () => void {
  const { labelColors } = opts
  return openOptionPicker(doc, anchor, {
    mode: 'multi',
    name: 'Labels',
    placeholder: 'Filter or create label...',
    selected: opts.selectedLabels,
    options: opts.availableLabels,
    onChange: opts.onChange,
    allowCreate: true,
    live: opts.live,
    valueActions: opts.labelActions,
    colorOf: (label) => getLabelColor(label, labelColors),
    hasCustomColor: (label) => hasLabelColorOverride(label, labelColors),
    onColorChange: opts.onLabelColorChange,
    edit: opts.edit,
    popoverClass: 'latm-labels-popover',
  })
}
