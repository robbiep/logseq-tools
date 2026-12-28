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
import { stopEvents, stopTypingEvents, type AnchorRect } from './popoverPosition'
import { anchorPopover, type AnchorPopoverOptions } from './popoverFollow'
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

export interface BasePopoverOptions extends Pick<AnchorPopoverOptions, 'findTrigger' | 'selfPlaced'> {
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
 * It is positioned immediately; call `reposition()` after filling it if its size changed. It follows
 * its trigger when the window is resized or it grows out of the window (`anchorPopover`).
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
  /** `at`: where the trigger is now, for a caller that re-rendered it. */
  reposition: (at?: AnchorRect) => void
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
    placement.destroy()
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
      // The progress dialog of a bulk write (often this popover's own) lies over it.
      if (target?.closest?.('[data-latm-mount="bulk-progress"]')) return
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
  const placement = anchorPopover(doc, pop, anchor, {
    key,
    findTrigger: options.findTrigger,
    selfPlaced: options.selfPlaced,
  })
  const reposition = (at?: AnchorRect) => {
    if (!closed) placement.reposition(at)
  }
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
  const { pop, close, reposition, attachGlobalListeners } = createBasePopover(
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

  reposition()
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
  /**
   * The picker's `options` as they are now, or `null` when nothing shown in a row changed since
   * the last call. Omitted: the options stay as given.
   */
  readOptions?: () => string[] | null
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
/** Selected rows shown at most; more scroll inside the Selected section. */
export const OPTION_PICKER_MAX_SELECTED_ROWS = 4
/** Row height used until a real row has laid out (16px picker row in the default theme). */
const OPTION_PICKER_FALLBACK_ROW_PX = 32.5
/** `chunkSize`: the next rows are added once a section is scrolled this close to its end. */
const OPTION_PICKER_LOAD_MORE_PX = 120

/**
 * Splits the option picker's `OPTION_PICKER_VISIBLE_ROWS` row budget between its sections: the
 * Selected section shows up to `OPTION_PICKER_MAX_SELECTED_ROWS`, the unselected list gets the
 * rest. A section given fewer rows than it has scrolls.
 * E.g. 9 values: 4 selected / 5 unselected → 4 + 4; 6 / 3 → 4 + 3; 2 / 7 → 2 + 6; 0 / 9 → 0 + 8.
 */
export function allocateOptionPickerRows(
  selectedRows: number,
  unselectedRows: number
): { selected: number; unselected: number } {
  const selected = Math.min(selectedRows, OPTION_PICKER_MAX_SELECTED_ROWS)
  return { selected, unselected: Math.min(unselectedRows, OPTION_PICKER_VISIBLE_ROWS - selected) }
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

/** One write of an option picker (`OptionPickerOptions.applyChange`). */
export interface OptionPickerChange {
  kind: 'commit' | 'undo' | 'redo'
  /** The selection before this change. */
  before: string[]
  /**
   * The history step being made, undone or redone: the same object each time, so callers can key
   * what they need to revert it on it (`WeakMap`). A step made by `pinnedCreate` is first seen on `undo`.
   */
  step: object
}

/** The row pinned below the list (`OptionPickerOptions.pinnedCreate`). */
export interface OptionPickerPinnedCreate {
  /** Attribute set to `true` on the row's button. */
  attr: string
  /** Row text for the trimmed query (`''` when empty). */
  label: (query: string) => string
  /** Search placeholder shown when the row is picked with nothing typed. */
  emptyPlaceholder: string
  /** False: typing `query` doesn't highlight the row, even as the only one (default: true). */
  highlight?: (query: string) => boolean
  /**
   * Creates an item from the (non-empty) query and returns its value, already selected in the
   * store, or `null` when nothing was created (reported by the callee; must not reject).
   */
  run: (query: string) => Promise<string | null>
}

/** What an option picker offers the list that replaces its own (`OptionPickerOptions.customList`). */
export interface OptionPickerListHost {
  input: HTMLInputElement
  /** The box around the input (e.g. for an error line below it). */
  searchWrap: HTMLElement
  /** The empty element below the Selected section the list renders into. */
  container: HTMLElement
  /** The selected values, in the order they were picked. */
  selected: () => string[]
  /**
   * Selects `values` as one step and clears the search (single mode: replaces the value with the
   * first one and closes). Values already selected are skipped; nothing new writes nothing.
   */
  addValues: (values: readonly string[]) => void
  /** Call after setting `input.value` from code: records it like typing and filters Selected. */
  syncQuery: () => void
  /** Fits the popover to the viewport again after the list changed size. */
  reposition: () => void
  close: () => void
}

/** A list replacing the option picker's own; it listens to typing in `host.input` itself. */
export interface OptionPickerCustomList {
  /** The selection changed, or undo / redo changed the query. */
  refresh: () => void
  /** Sees every keydown of the search input; true when it handled it. */
  handleKeyDown: (e: KeyboardEvent) => boolean
  destroy: () => void
}

export interface OptionPickerOptions {
  mode: OptionPickerMode
  /** Property name: Selected header (`<name> · N selected`, or `<name>` in single mode), aria label. */
  name: string
  /** Title row above the search input; also the dialog's label instead of `Select <name>`. */
  header?: string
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
  onChange?: (next: string[]) => void
  /**
   * Replaces `onChange` when one change is several writes: returns when they are done. While any is
   * running the picker ignores the store; then the selection follows `live` if it differs (a write
   * failed, or something else changed). Reports its own failures.
   */
  applyChange?: (next: string[], change: OptionPickerChange) => Promise<unknown>
  /** Asked before `value` is selected from the list; false refuses it (the callee says why). */
  canSelect?: (value: string) => boolean
  /** The `Clear` confirmation's text for `count` (2 or more) values (default: `Remove all N selected values?`). */
  clearMessage?: (count: number) => string
  /** Values selected / removed together with `value` (e.g. a task's subtasks). */
  companions?: (value: string) => readonly string[]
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
  /** Text of a value where it isn't its own label: tooltips, `Remove <label>`, the default search. */
  labelOf?: (value: string) => string
  /** A value's row button, instead of its colored chip. Must fit the picker's one-line row height. */
  renderItem?: (value: string, selected: boolean) => HTMLButtonElement
  /**
   * The `values` matching a non-empty trimmed `query`, in the order to show them; filters both
   * sections. Default: the label contains the query, ignoring case.
   */
  search?: (values: string[], query: string) => string[]
  /** Whether a non-empty trimmed `query` names exactly `value`. Default: it is the label, ignoring case. */
  isExact?: (value: string, query: string) => boolean
  /** Text shown in the list when it has no rows (`selectedMatch`: Selected still shows some). */
  emptyMessage?: (query: string, selectedMatch: boolean) => string
  /** A create row pinned below the list, always shown (instead of `allowCreate`). */
  pinnedCreate?: OptionPickerPinnedCreate
  /** Rows rendered per section at a time; more are added as it is scrolled (default: all). */
  chunkSize?: number
  /** Builds the list below Selected itself (e.g. asynchronous results) instead of from `options`. */
  customList?: (host: OptionPickerListHost) => OptionPickerCustomList
  /** `BasePopoverOptions.keepOpenOnSelector`. */
  keepOpenOnSelector?: string
  /** Chip color of a value (default: derived from its name). */
  colorOf?: (value: string) => string
  /** Whether a value's color was picked by the user (highlights its palette swatch). */
  hasCustomColor?: (value: string) => boolean
  /** Saves a picked color; adds the Color section to the edit menu (F1.3, U-29). */
  onColorChange?: (value: string, hex: string) => void
  /** Which values get the Color section when `onColorChange` is set (default: all). */
  canEditColor?: (value: string) => boolean
  /** Rename / Delete sections of the edit menu (U-29); see `OptionEditHandlers`. */
  edit?: OptionEditHandlers
  /**
   * `'alpha'` (default): both sections A–Z ignoring case. `'given'`: the order of `options`.
   * `'picked'`: Selected in the order picked, the list in the order of `options`.
   */
  order?: 'alpha' | 'given' | 'picked'
  /** Attribute set to the value on each option button (e.g. `data-latm-cprop-option`). */
  optionAttr?: string
  /** Extra popover class and `data-latm-mount` (default `picker-popover`). */
  popoverClass?: string
  mount?: string
}

/**
 * Searchable option picker (U-17 layout, generalized in U-18-1 and T-21262) behind the labels
 * picker, the custom `select` / `multi-select` and Page link editors (`customPropertyFields.ts`)
 * and the task-linking picker (`taskLinkPicker.ts`).
 *
 * Top to bottom: the search input (filters both sections; keyboard per U-66, see `nav`
 * below: the arrows move a highlight over the list and its Create row, typing highlights the
 * exact match or else the first row, `Enter` picks the highlighted row; with none highlighted
 * `Enter` selects the value matching ignoring case, else creates it when `allowCreate`), the Selected section
 * (`[data-latm-labels-selected]`, only while selected values match the search: header + `Clear`
 * (`[data-latm-labels-clear]`, removes all of them, also those the search hides), then the values with F1.6 actions and a remove `×`
 * (`[data-latm-label-remove]`)), then the unselected list ending in `Create "<query>"`
 * (`[data-latm-label-create]`) when creation is allowed. Each value is in exactly one section, as
 * the same `createChipPickerItem` chip (U-29: a colored `latm-label-chip`, no dot), so a toggle
 * moves one identical row. Both sections share `allocateOptionPickerRows`' row budget (Selected
 * never shows more than 4 rows), keep `scrollTop` across re-renders except when the search changes
 * and show edge shadows (`bindScrollShadows`); edits move the popover only when it would leave the window.
 * (The `latm-labels-*` hooks predate U-18 and are shared by every option picker.)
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
 * `Clear` of two or more values asks first (T-21280, `openPickerClearConfirm`), also a child
 * popover; with one value, and on `×`, nothing is asked. Only
 * confirming changes the selection, as one undo step. Any press outside the confirmation, the
 * picker's own controls included, only dismisses it. So does any other change of the selection (an
 * outside `live` change, a custom list's or `pinnedCreate`'s late result), so a confirmation never
 * clears values it did not count.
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
    opts.header ?? `Select ${opts.name.toLowerCase()}`,
    `latm-option-picker ${opts.popoverClass ?? ''}`,
    { header: opts.header, mount: opts.mount, keepOpenOnSelector: opts.keepOpenOnSelector }
  )

  /** Known values in `options` order (exact strings; never two equal ignoring case on add). */
  let known: string[] = []
  /** Position of each known value, and the first one per lowercased value. */
  const knownAt = new Map<string, number>()
  const knownByLower = new Map<string, string>()
  const addKnown = (value: string) => {
    if (knownAt.has(value)) return
    knownAt.set(value, known.length)
    known.push(value)
    const lower = value.toLowerCase()
    if (!knownByLower.has(lower)) knownByLower.set(lower, value)
  }
  const setKnown = (values: readonly string[]) => {
    known = []
    knownAt.clear()
    knownByLower.clear()
    for (const value of values) addKnown(value)
  }
  const findKnown = (value: string) => (knownAt.has(value) ? value : knownByLower.get(value.toLowerCase()))
  setKnown(opts.options)
  /** `value` as the known value equal to it ignoring case, adding it when there is none. */
  const canonical = (value: string): string => {
    const hit = findKnown(value)
    if (hit !== undefined) return hit
    addKnown(value)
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
  const labelOf = opts.labelOf ?? ((value: string) => value)
  /** `values` (Selected in the order picked, the list in `options` order) as shown for `query`. */
  const arrange = (values: string[], query: string, section: 'selected' | 'list'): string[] => {
    const order = opts.order ?? 'alpha'
    if (order === 'alpha') values.sort(compareAlpha)
    else if (order === 'given' && section === 'selected') {
      values.sort((a, b) => (knownAt.get(a) ?? 0) - (knownAt.get(b) ?? 0))
    }
    if (!query) return values
    if (opts.search) return opts.search(values, query)
    const lower = query.toLowerCase()
    return values.filter((v) => labelOf(v).toLowerCase().includes(lower))
  }
  const baseColorOf = opts.colorOf ?? ((value: string) => getLabelColor(value, {}))
  /** Colors picked in this picker, by lowercased value (shown until it closes). */
  const pickedColors = new Map<string, string>()
  const colorOf = (value: string) => pickedColors.get(value.toLowerCase()) ?? baseColorOf(value)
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
    const values = Array.from(selected)
    const clear = () => {
      selected.clear()
      commit()
      render()
    }
    // One value: the same as its `×`, which doesn't ask either.
    if (values.length <= 1) {
      if (values.length === 1) clear()
      // Pressed from the keyboard, the button had the focus and is gone now.
      input.focus()
      return
    }
    const shown = arrange(values.slice(), input.value.trim(), 'selected').length
    closeClearConfirm = openPickerClearConfirm(doc, clearBtn, {
      name: opts.name,
      message: opts.clearMessage?.(values.length) ?? `Remove all ${values.length} selected values?`,
      hidden: values.length - shown,
      onConfirm: clear,
      onClose: () => {
        closeClearConfirm = null
        if (!pop.isConnected) return
        input.focus()
        // Dismissed by a press on the page: the browser then drops the focus, unless it was on a field.
        setTimeout(() => {
          if (pop.isConnected && doc.activeElement === doc.body) input.focus()
        }, 0)
      },
    })
  })
  clearBtn.textContent = 'Clear'
  clearBtn.title = single ? `Clear ${opts.name}` : `Remove all ${opts.name.toLowerCase()}`
  selectedHeader.append(selectedCount, clearBtn)
  const selectedBody = doc.createElement('div')
  selectedBody.className = 'latm-labels-selected-body'
  selectedSection.append(selectedHeader, selectedBody)

  const list = doc.createElement('div')
  list.className = opts.customList ? 'latm-option-custom-list' : 'latm-popover-list'
  pop.appendChild(list)

  /** The pinned create row (`pinnedCreate`), below the list so it stays reachable. */
  const pinned = opts.pinnedCreate
  const pinnedWrap = doc.createElement('div')
  pinnedWrap.className = 'latm-option-pinned-create'
  const pinnedLabel = doc.createElement('span')
  pinnedLabel.className = 'latm-popover-item-label'
  const pinnedBtn = pinned ? button('latm-popover-item', [pinned.attr, 'true'], () => runPinnedCreate()) : null
  if (pinnedBtn) {
    pinnedBtn.append(createUiIcon(doc, 'plus', 13), pinnedLabel)
    pinnedWrap.appendChild(pinnedBtn)
    pop.appendChild(pinnedWrap)
  }

  /** The query was cleared from code and the sections still show its matches. */
  let queryCleared = false
  /** Empties the search for good: undo never brings this text back (U-34). */
  const clearQuery = () => {
    queryCleared ||= input.value !== ''
    input.value = ''
    queryHistory.reset('')
  }

  /**
   * Arrow-key highlight over the unselected list and its Create row (U-66; Selected rows are
   * removed with their `×` only). `Enter` on it does what a click does; in multi mode it first
   * clears the query (like `addFromQuery`, never restored by undo) and then leaves no row
   * highlighted, focus staying in the input.
   */
  const nav = new ListNavigation({
    rows: () => [
      ...list.querySelectorAll<HTMLElement>('.latm-option-item, [data-latm-label-create]'),
      ...(pinnedBtn ? [pinnedBtn] : []),
    ],
    onActivate: (row) => {
      // The pinned create row reads the query itself.
      if (single || row === pinnedBtn) {
        row.click()
        return
      }
      clearQuery()
      row.click()
      if (!pop.isConnected) return
      // The row was refused (`canSelect`): nothing rendered the full list yet.
      if (queryCleared) render()
      nav.clear()
      input.focus()
    },
  })
  nav.bindHover(list)
  if (pinnedBtn) nav.bindHover(pinnedWrap)
  /**
   * After the query changed: highlights the option equal to it ignoring case (so `Enter` still
   * picks an exact match over a longer one listed first), else the first row (the pinned create row
   * only where it allows that); none when empty, or when the query names a selected value, so
   * `Enter` doesn't add a longer match instead.
   */
  const highlightForQuery = () => {
    const query = input.value.trim()
    const q = query.toLowerCase()
    if (!q) {
      nav.clear()
      return
    }
    const isExact = opts.isExact ?? ((value: string) => labelOf(value).toLowerCase() === q)
    if (Array.from(selected).some((value) => isExact(value, query))) {
      nav.clear()
      return
    }
    nav.highlightFirst((row) => row.classList.contains('latm-option-item') && row.title.toLowerCase() === q)
    if (pinnedBtn && nav.activeRow === pinnedBtn && pinned?.highlight?.(query) === false) nav.clear()
  }

  const selectedShadows = bindScrollShadows(selectedBody)
  const listShadows = opts.customList ? null : bindScrollShadows(list)
  onClose(() => {
    selectedShadows.destroy()
    listShadows?.destroy()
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
      e.stopPropagation()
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
  /** `applyChange` / `pinnedCreate` calls still running: the store is behind the picker. */
  let running = 0
  /** Runs `start`, counted as running from before its first write; the store is compared again once nothing is. */
  const track = (start: () => Promise<unknown>) => {
    running++
    const settled = () => {
      running--
      if (running === 0 && pop.isConnected) syncFromStore()
    }
    start().then(settled, settled)
  }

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
  const write = (next: string[], kind: OptionPickerChange['kind'], step: HistoryStep) => {
    const before = committed
    committed = next
    const { applyChange } = opts
    if (applyChange) {
      track(() => applyChange(next, { kind, before, step }))
      return
    }
    if (opts.live) pendingKeys.push(valueSetKey(next))
    opts.onChange?.(next)
  }

  /** Adds an undoable step: no redo of either history applies, and later typing is a new text step. */
  const pushStep = (step: HistoryStep) => {
    // Not made by the `Clear` confirmation (it closes first): what it asks about is outdated.
    closeClearConfirm?.()
    undoStack.push(step)
    redoStack.length = 0
    queryHistory.endStep()
  }

  /** Writes the current selection as a new undoable step (`created`: the value it created). */
  const commit = (created: string | null = null) => {
    const next = Array.from(selected)
    const step: HistoryStep = { before: committed, after: next, created, seq: stamp() }
    pushStep(step)
    write(next, 'commit', step)
  }

  /** Puts back the selection `step` had before (`undo`) / after (`redo`) it and writes it. */
  const restore = (kind: 'undo' | 'redo', step: HistoryStep) => {
    const values = kind === 'undo' ? step.before : step.after
    editMenu?.close()
    selected.clear()
    for (const value of values) selected.add(value)
    write(values.slice(), kind, step)
  }

  const undo = () => {
    const step = undoStack.pop()
    if (!step) return
    restore('undo', step)
    if (step.created !== null) {
      setKnown(known.filter((v) => v !== step.created))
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
      addKnown(step.created)
      opts.onCreate?.(step.created)
    }
    restore('redo', step)
    undoStack.push(step)
    render()
  }

  /** One option (a chip by default), the same in both sections; only the unselected list's is clickable (U-31: Selected removes via `×` only). */
  const optionItem = (value: string, isSelected: boolean): HTMLButtonElement => {
    let item: HTMLButtonElement
    if (opts.renderItem) {
      item = opts.renderItem(value, isSelected)
      item.classList.add('latm-option-item')
    } else {
      item = createChipPickerItem(doc, { label: labelOf(value), color: colorOf(value) })
    }
    if (!item.title) item.title = labelOf(value)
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
    // Its rename / delete would change what the confirmation counted.
    closeClearConfirm?.()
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
    setKnown(applyOptionChangeToList(known, change))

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
    if (keptColor !== null && to !== null && baseColorOf(to) !== keptColor) pickedColors.set(to.toLowerCase(), keptColor)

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

  /**
   * The rows of one section, `chunkSize` at a time: `show` renders the first ones (as many as were
   * loaded before, unless `reset`) followed by `tail`, `more` appends the next chunk if there is one.
   */
  const rowChunks = (el: HTMLElement, rowOf: (value: string) => HTMLElement) => {
    const size = opts.chunkSize ?? Infinity
    let values: readonly string[] = []
    let loaded = 0
    const more = (): boolean => {
      if (loaded >= values.length) return false
      el.append(...values.slice(loaded, loaded + size).map(rowOf))
      loaded = Math.min(loaded + size, values.length)
      return true
    }
    if (opts.chunkSize) {
      el.addEventListener('scroll', () => {
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - OPTION_PICKER_LOAD_MORE_PX) more()
      })
    }
    return {
      more,
      show: (next: readonly string[], reset: boolean, tail: readonly HTMLElement[] = []) => {
        values = next
        loaded = Math.min(Math.max(reset ? 0 : loaded, size), next.length)
        el.replaceChildren(...next.slice(0, loaded).map(rowOf), ...tail)
      },
    }
  }

  const selectedRow = (value: string): HTMLElement => {
    const row = doc.createElement('div')
    row.className = 'latm-popover-item-row latm-labels-selected-row'
    row.setAttribute('data-latm-labels-selected-row', value)
    row.appendChild(optionItem(value, true))
    const edit = editButton(value)
    if (edit) row.appendChild(edit)
    const actions = createPropertyActionButtons(doc, opts.valueActions?.(value), close)
    if (actions) row.appendChild(actions)
    const remove = button('latm-prop-action-btn latm-labels-remove-btn', ['data-latm-label-remove', value], () =>
      toggle(value)
    )
    remove.setAttribute('aria-label', `Remove ${labelOf(value)}`)
    remove.title = `Remove ${labelOf(value)}`
    remove.appendChild(createUiIcon(doc, 'close', 12))
    row.appendChild(remove)
    return row
  }
  /** A list row; its edit button is revealed on row hover / focus. */
  const listRow = (value: string): HTMLElement => {
    const item = optionItem(value, false)
    item.addEventListener('click', () => toggle(value))
    const edit = editButton(value)
    if (!edit) return item
    const row = doc.createElement('div')
    row.className = 'latm-popover-item-row latm-option-row'
    row.append(item, edit)
    return row
  }
  const selectedRows = rowChunks(selectedBody, selectedRow)
  const listRows = rowChunks(list, listRow)

  /** Renders the selected values matching the query; returns how many do. */
  const renderSelected = (reset: boolean): number => {
    const values = arrange(Array.from(selected), input.value.trim(), 'selected')
    if (values.length === 0) {
      selectedSection.remove()
      selectedBody.replaceChildren()
      return 0
    }
    if (!selectedSection.isConnected) list.before(selectedSection)
    const count = values.length < selected.size ? `${values.length} of ${selected.size}` : String(selected.size)
    selectedCount.textContent = single ? opts.name : `${opts.name} · ${count} selected`
    // Only `Clear` of several values asks (T-21280).
    if (selected.size > 1) clearBtn.setAttribute('aria-haspopup', 'dialog')
    else clearBtn.removeAttribute('aria-haspopup')
    selectedRows.show(values, reset)
    return values.length
  }

  /** Renders the unselected list and the pinned create row; returns the list's row count. */
  const renderList = (reset: boolean, selectedMatches: number): number => {
    const q = input.value.trim()
    pinnedLabel.textContent = pinned?.label(q) ?? ''
    if (opts.customList) return 0
    const matching = arrange(known.filter((v) => !selected.has(v)), q, 'list')
    const tail: HTMLElement[] = []

    const created = q !== '' && findKnown(q) === undefined ? createdValue(q) : null
    const showCreate = created !== null && findKnown(created) === undefined
    if (showCreate) {
      const createBtn = button('latm-popover-item', ['data-latm-label-create', created], () => addFromQuery(q))
      const txt = doc.createElement('span')
      txt.className = 'latm-popover-item-label'
      txt.textContent = `Create "${created}"`
      createBtn.append(createUiIcon(doc, 'plus', 13), txt)
      tail.push(createBtn)
    } else if (matching.length === 0 && opts.emptyMessage) {
      const empty = doc.createElement('div')
      empty.className = 'latm-option-empty'
      empty.textContent = opts.emptyMessage(q, selectedMatches > 0)
      tail.push(empty)
    }
    listRows.show(matching, reset, tail)
    return matching.length + (showCreate ? 1 : 0)
  }

  /**
   * Rebuilds both sections, splits the row budget, and restores scroll offsets (back to the top
   * when the query changed) and shadows.
   */
  const renderSections = (typed = false) => {
    const queryChanged = typed || queryCleared
    queryCleared = false
    // The keyboard can still reach the picker behind it: how many values the search hides changed.
    if (queryChanged) closeClearConfirm?.()
    const selectedTop = queryChanged ? 0 : selectedBody.scrollTop
    const listTop = queryChanged ? 0 : list.scrollTop
    const selectedMatches = renderSelected(queryChanged)
    const listCount = renderList(queryChanged, selectedMatches)
    const rows = allocateOptionPickerRows(selectedMatches, listCount)
    if (selectedMatches > 0) fitRows(selectedBody, rows.selected)
    if (!opts.customList) {
      // Without rows there may be a message, which isn't as tall as a row.
      if (listCount > 0 || !list.firstElementChild) fitRows(list, rows.unselected)
      else list.style.maxHeight = ''
      list.scrollTop = listTop
    }
    selectedBody.scrollTop = selectedTop
    selectedShadows.update()
    listShadows?.update()
    nav.refresh('keep')
  }

  let customList: OptionPickerCustomList | null = null
  /** `renderSections`, and lets a custom list follow (it sees typing itself). */
  const render = (queryChanged = false) => {
    renderSections(queryChanged)
    customList?.refresh()
  }

  /** Selects an unselected value (single mode: replacing the current one, then closing). */
  const select = (value: string, created: string | null = null) => {
    if (opts.canSelect?.(value) === false) return
    if (single) {
      selected.clear()
      selected.add(value)
      commit(created)
      close()
      return
    }
    for (const v of [value, ...(opts.companions?.(value) ?? [])]) selected.add(canonical(v))
    commit(created)
    render()
  }

  /** Moves `value` to the other section and commits. */
  const toggle = (value: string) => {
    if (!selected.has(value)) {
      select(value)
      return
    }
    for (const v of [value, ...(opts.companions?.(value) ?? [])]) selected.delete(v)
    commit()
    render()
  }

  /** `OptionPickerListHost.addValues`. */
  const addValues = (values: readonly string[]) => {
    const fresh = Array.from(new Set(fromValues(values))).filter((v) => !selected.has(v))
    clearQuery()
    if (single) {
      if (fresh[0] !== undefined) select(fresh[0])
      else close()
      return
    }
    for (const value of fresh) selected.add(value)
    if (fresh.length > 0) commit()
    render(true)
    input.focus()
  }

  /** Runs `pinnedCreate` on the query; the created value becomes one undoable step once it exists. */
  const runPinnedCreate = () => {
    if (!pinned) return
    const query = input.value.trim()
    if (!query) {
      input.placeholder = pinned.emptyPlaceholder
      input.focus()
      return
    }
    clearQuery()
    render(true)
    nav.clear()
    input.focus()
    track(() =>
      pinned.run(query).then((value) => {
        if (!pop.isConnected) return
        if (value === null) {
          // Nothing was created: give the text back unless something else was typed meanwhile.
          if (input.value) return
          input.value = query
          syncQuery()
          return
        }
        refreshOptions()
        const before = committed
        selected.add(canonical(value))
        committed = Array.from(selected)
        pushStep({ before, after: committed, created: null, seq: stamp() })
        render()
      })
    )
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
    clearQuery()
    if (!selected.has(value)) {
      select(value, isNew ? value : null)
      return
    }
    if (single) close()
    else render()
  }

  /** After the input's text changed (typed, or set by a custom list): records it and filters. */
  const syncQuery = () => {
    queryHistory.record(input.value)
    // New typing is a new change: the picker's undone steps can't be redone after it.
    redoStack.length = 0
    // Re-splits the row budget too: both sections' row counts change.
    renderSections(true)
    highlightForQuery()
  }
  input.addEventListener('input', syncQuery)
  input.addEventListener('keydown', (e) => {
    if (customList?.handleKeyDown(e)) return
    // Moving down off the last loaded row loads the next chunk first, so the highlight reaches
    // every match before it wraps. ArrowUp loads nothing: wrapping up from the first row lands on
    // the pinned create row (or the last loaded one), never on a row that isn't loaded.
    if (e.key === 'ArrowDown' && nav.activeRow && list.lastElementChild?.contains(nav.activeRow)) {
      if (listRows.more()) listShadows?.update()
    }
    if (nav.handleKeyDown(e)) return
    if (e.key === 'Enter') {
      const q = input.value.trim()
      // With a pinned create row nothing highlighted means nothing to pick.
      if (q && !pinned) {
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
    render(true)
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

  /** Takes over `live.readOptions`; returns whether anything shown changed. */
  const refreshOptions = (): boolean => {
    const options = opts.live?.readOptions?.()
    if (!options) return false
    setKnown(options)
    for (const value of selected) canonical(value)
    return true
  }
  /** Follows the store: outside changes, the picker's own writes landing, changed options. */
  const syncFromStore = () => {
    const current = opts.live?.read()
    if (current === undefined) return
    if (current === null) {
      close()
      return
    }
    const optionsChanged = refreshOptions()
    if (syncSelection(current) || optionsChanged) render()
  }
  /** Applies the store's selection `current`; returns whether the picker's changed. */
  const syncSelection = (current: string[]): boolean => {
    if (running > 0) return false
    const key = valueSetKey(current)
    // `applyChange` writes are all done here, so any difference is one the picker must follow.
    if (key === lastSeenKey && !opts.applyChange) return false
    lastSeenKey = key
    const same = valueSetKey(Array.from(selected)) === key
    if (opts.applyChange) {
      if (same) return false
      closeClearConfirm?.()
      resetHistory(fromValues(current))
    } else {
      const own = pendingKeys.indexOf(key)
      if (own >= 0) {
        pendingKeys = pendingKeys.slice(own + 1)
        if (pendingKeys.length > 0) return false
      } else {
        pendingKeys = []
        closeClearConfirm?.()
        // An outside change: the session's undo history no longer describes the value.
        resetHistory(fromValues(current))
      }
      if (same) return false
    }
    selected.clear()
    for (const value of fromValues(current)) selected.add(value)
    return true
  }
  if (opts.live) onClose(opts.live.subscribe(syncFromStore))

  if (opts.customList) {
    customList = opts.customList({
      input,
      searchWrap,
      container: list,
      selected: () => Array.from(selected),
      addValues,
      syncQuery,
      reposition,
      close,
    })
    onClose(customList.destroy)
  }

  render()
  // Now that it has its content. Toggles move it only when it would leave the window.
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
