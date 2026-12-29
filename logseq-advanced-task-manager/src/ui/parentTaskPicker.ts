import { formatPageDisplayName } from '../model/naming'
import { matchLinkableTasks } from '../model/query'
import type { PluginSettings, TaskRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import { createStatusIcon, createUiIcon } from './icons'
import { ListNavigation } from './listNavigation'
import { openPickerClearConfirm } from './pickerClearConfirm'
import { createBasePopover } from './pickers'
import { stopTypingEvents, type AnchorRect } from './popoverPosition'
import { createPropertyActionBar, type PropertyDialogActions } from './propertyActions'

/** Rows rendered at a time: more are appended as the list is scrolled (or arrowed) to its end. */
export const PARENT_TASK_PICKER_CHUNK = 100
/** The next rows are added once the list is scrolled this close to its end. */
const LOAD_MORE_PX = 120

/** The text of a `parent-task::` value; one naming no known task shows its page name. */
export function parentTaskText(parentRef: string, parent: TaskRecord | null): string {
  return parent ? `${parent.ticketId} ${parent.title}` : formatPageDisplayName(parentRef)
}

/**
 * Single-select picker of a task's parent (T-21226), the Project picker's counterpart for tasks:
 * search, `No Parent` (hidden while searching), then `tasks` in the given order with the current
 * parent first and checked. Picking a row closes the picker and calls `onSelect`; when `warningFor`
 * has a warning for it, only after the user confirmed that (cancelling returns to the picker). Tasks
 * can number in the thousands, so rows are rendered in chunks.
 */
export function openParentTaskPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: {
    /** The tasks to offer (`getParentTaskCandidates`). */
    tasks: readonly TaskRecord[]
    /** The current `parent-task::` page name. */
    currentParent: string | null
    settings: PluginSettings
    onSelect: (parent: TaskRecord | null) => void
    /** What to warn about before `parent` is set (`parentOutsideProjectWarning`), if anything. */
    warningFor?: (parent: TaskRecord) => string | null
    /** Open button for the current parent (F1.6). */
    actions?: PropertyDialogActions | null
  }
): () => void {
  const { pop, close, reposition, attachGlobalListeners, onClose } = createBasePopover(
    doc,
    anchor,
    'Select parent task',
    'latm-project-picker latm-parent-task-picker'
  )
  /** Closes the open warning, if any: it must not outlive the picker, or it could still save. */
  let closeWarning: (() => void) | null = null
  onClose(() => closeWarning?.())
  const currentLower = opts.currentParent?.toLowerCase() ?? null
  const current = opts.tasks.find((t) => t.lowerName === currentLower) ?? null
  const tasks = current ? [current, ...opts.tasks.filter((t) => t !== current)] : opts.tasks
  const statusIcon = (task: TaskRecord) => {
    const status = resolveStatusDefinition('task', task.status, opts.settings)
    return createStatusIcon(doc, status.icon, status.color, 13)
  }
  const createLabel = (text: string) => {
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = text
    return label
  }

  const actionBar = createPropertyActionBar(doc, 'Parent', opts.actions, () => close(), [
    ...(current ? [statusIcon(current)] : []),
    createLabel(opts.currentParent ? parentTaskText(opts.currentParent, current) : 'No Parent'),
  ])
  if (actionBar) pop.appendChild(actionBar)

  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  const searchInput = doc.createElement('input')
  searchInput.type = 'text'
  searchInput.className = 'latm-popover-search forbid-edit'
  searchInput.placeholder = 'Search tasks...'
  searchInput.setAttribute('aria-label', 'Search tasks')
  stopTypingEvents(searchInput)
  searchWrap.appendChild(searchInput)
  pop.appendChild(searchWrap)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'
  pop.appendChild(list)
  const nav = new ListNavigation({ rows: () => Array.from(list.querySelectorAll<HTMLElement>('.latm-popover-item')) })
  nav.bindHover(list)

  const createRow = (parent: TaskRecord | null): HTMLButtonElement => {
    const selected = parent ? parent === current : !opts.currentParent
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-popover-item forbid-edit'
    btn.setAttribute('data-latm-parent-task', parent?.ticketId ?? '')
    const text = parent ? `[${parent.ticketId}] ${parent.title}` : 'No Parent'
    if (parent) {
      btn.title = text
      btn.appendChild(statusIcon(parent))
    }
    btn.appendChild(createLabel(text))
    if (selected) {
      btn.classList.add('latm-popover-item-selected')
      btn.setAttribute('aria-current', 'true')
      const check = doc.createElement('span')
      check.className = 'latm-popover-item-check'
      check.appendChild(createUiIcon(doc, 'check', 13))
      btn.appendChild(check)
    }
    btn.addEventListener('click', () => {
      const select = () => {
        close()
        opts.onSelect(parent)
      }
      const warning = parent && opts.warningFor?.(parent)
      if (!warning) {
        select()
        return
      }
      closeWarning = openPickerClearConfirm(doc, btn, {
        name: 'Parent',
        title: 'Set parent',
        confirmLabel: 'Set parent',
        message: warning,
        hidden: 0,
        onConfirm: select,
        onClose: () => {
          if (pop.isConnected) searchInput.focus()
        },
      })
    })
    return btn
  }

  let matches: readonly TaskRecord[] = []
  let loaded = 0
  const loadMore = () => {
    const next = matches.slice(loaded, loaded + PARENT_TASK_PICKER_CHUNK)
    loaded += next.length
    list.append(...next.map(createRow))
  }
  const renderList = () => {
    const query = searchInput.value.trim()
    matches = matchLinkableTasks(tasks, query)
    loaded = 0
    list.replaceChildren(...(query ? [] : [createRow(null)]))
    loadMore()
    if (query && matches.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-option-empty'
      empty.textContent = 'No matching tasks'
      list.appendChild(empty)
    }
    list.scrollTop = 0
  }

  list.addEventListener('scroll', () => {
    if (list.scrollTop + list.clientHeight >= list.scrollHeight - LOAD_MORE_PX) loadMore()
  })
  searchInput.addEventListener('input', () => {
    renderList()
    // A query highlights its first result; an empty one highlights nothing (U-66).
    if (searchInput.value.trim()) nav.highlightFirst()
    else nav.clear()
  })
  searchInput.addEventListener('keydown', (e) => {
    // Load the next rows before moving off the last one, so the highlight reaches every match.
    if (e.key === 'ArrowDown' && nav.activeRow && nav.activeRow === list.lastElementChild) loadMore()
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
