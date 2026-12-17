import { parseEntityPageName, sanitizeTitleForPageName } from '../model/naming'
import { getLinkableTasks, matchLinkableTasks } from '../model/query'
import type { PluginSettings, ProjectRecord, TaskRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import { showFailureToast } from '../reportFailure'
import type { UiContext } from './context'
import { createStatusIcon, createUiIcon } from './icons'
import { ListNavigation } from './listNavigation'
import { createBasePopover } from './pickers'
import { stopEvents, type AnchorRect } from './popoverPosition'

/** `data-latm-mount` of the open task-linking popover (U-25). */
export const TASK_LINK_PICKER_MOUNT = 'task-link-picker'

/** Rows rendered at a time: more are appended as the list is scrolled near its end. */
export const TASK_LINK_PICKER_CHUNK = 100
const LOAD_MORE_THRESHOLD_PX = 120

/** Creates a task titled `title` in `project`, reporting the outcome as a toast. */
export async function createTaskInline(
  ctx: Pick<UiContext, 'mutations' | 'showToast'>,
  title: string,
  project: string
): Promise<TaskRecord | null> {
  if (!sanitizeTitleForPageName(title).sanitized) {
    ctx.showToast('Please enter a valid task title.', 'warning')
    return null
  }
  try {
    const { task, titleChanged } = await ctx.mutations.createTask({ title, project })
    if (titleChanged) {
      ctx.showToast(`Created ${task.ticketId} (title adjusted to "${task.title}")`, 'info')
    } else {
      ctx.showToast(`Created ${task.ticketId}: ${task.title}`, 'success')
    }
    return task
  } catch (err) {
    showFailureToast(ctx, err, 'Could not create task')
    return null
  }
}

/** `P-2 Alpha` for a `project::` reference, also when that project isn't in the store. */
function projectRefLabel(
  ref: string,
  projectsByLower: ReadonlyMap<string, ProjectRecord>
): string {
  const project = projectsByLower.get(ref.toLowerCase()) ?? parseEntityPageName(ref)
  return project ? `${project.ticketId} ${project.title}` : ref
}

/**
 * Task-linking popover of a Project page (U-25), the task counterpart of `openProjectPicker`:
 * search by ticket ID or title, one row per task that isn't in `project` yet (tagged with its
 * current project, if any), and a create row. The create row is pinned below the scrolling list
 * so it stays reachable however many tasks the graph has.
 */
export function openTaskLinkPicker(
  doc: Document,
  anchor: AnchorRect,
  opts: {
    /** Every task, including the project's own (they hide the create row on an exact match). */
    tasks: TaskRecord[]
    project: ProjectRecord
    projectsByLower: ReadonlyMap<string, ProjectRecord>
    settings: PluginSettings
    onSelect: (task: TaskRecord) => void
    onCreateNewTask: (title: string) => void
  }
): () => void {
  const { pop, close, reposition, attachGlobalListeners } = createBasePopover(
    doc,
    anchor,
    'Add existing task',
    'latm-task-link-picker',
    {
      mount: TASK_LINK_PICKER_MOUNT,
      header: 'Add existing task',
      // The chevron toggles the popover itself; closing here would make its click reopen it.
      keepOpenOnSelector: '[data-latm-link-task-btn]',
    }
  )
  const candidates = getLinkableTasks(
    opts.tasks,
    opts.project.ticketId,
    opts.settings,
    opts.projectsByLower
  )

  const searchWrap = doc.createElement('div')
  searchWrap.className = 'latm-popover-search-wrap'
  const searchInput = doc.createElement('input')
  searchInput.type = 'text'
  searchInput.className = 'latm-popover-search forbid-edit'
  searchInput.placeholder = 'Search tasks...'
  stopEvents(searchInput, ['keydown', 'keyup', 'input'])
  searchWrap.appendChild(searchInput)

  const list = doc.createElement('div')
  list.className = 'latm-popover-list'

  const createWrap = doc.createElement('div')
  createWrap.className = 'latm-task-link-create'
  const createBtn = doc.createElement('button')
  createBtn.type = 'button'
  createBtn.className = 'latm-popover-item forbid-edit'
  createBtn.dataset.latmCreateTask = 'true'
  const createLabel = doc.createElement('span')
  createLabel.className = 'latm-popover-item-label'
  createBtn.append(createUiIcon(doc, 'plus', 13), createLabel)
  createWrap.appendChild(createBtn)
  pop.append(searchWrap, list, createWrap)

  /** Task rows, then the pinned create row while shown (U-66). */
  const nav = new ListNavigation({
    rows: () => [
      ...list.querySelectorAll<HTMLElement>('.latm-popover-item'),
      ...(createWrap.hidden ? [] : [createBtn]),
    ],
  })
  nav.bindHover(list)
  nav.bindHover(createWrap)

  const createRow = (task: TaskRecord): HTMLButtonElement => {
    const status = resolveStatusDefinition('task', task.status, opts.settings)
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-popover-item forbid-edit'
    btn.dataset.latmLinkTask = task.ticketId
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = `[${task.ticketId}] ${task.title}`
    btn.title = label.textContent
    btn.append(createStatusIcon(doc, status.icon, status.color, 13), label)
    if (task.project) {
      const current = projectRefLabel(task.project, opts.projectsByLower)
      const tag = doc.createElement('span')
      tag.className = 'latm-task-link-project'
      tag.textContent = current
      btn.title += `\nMoves from ${current}`
      btn.appendChild(tag)
    }
    btn.addEventListener('click', () => {
      close()
      opts.onSelect(task)
    })
    return btn
  }

  let matched: TaskRecord[] = []
  let rendered = 0
  const appendChunk = () => {
    const next = matched.slice(rendered, rendered + TASK_LINK_PICKER_CHUNK)
    rendered += next.length
    list.append(...next.map(createRow))
  }

  const renderList = () => {
    const rawQuery = searchInput.value.trim()
    const q = rawQuery.toLowerCase()
    matched = matchLinkableTasks(candidates, rawQuery)
    rendered = 0
    list.textContent = ''
    list.scrollTop = 0
    appendChunk()

    const exactExists =
      q.length > 0 &&
      opts.tasks.some((t) => t.title.toLowerCase() === q || t.ticketId.toLowerCase() === q)
    if (matched.length === 0) {
      const empty = doc.createElement('div')
      empty.className = 'latm-task-link-empty'
      // An exact match that isn't a candidate can only be one of the project's own tasks.
      empty.textContent = exactExists ? 'Already in this project' : 'No matching tasks'
      list.appendChild(empty)
    }
    createWrap.hidden = exactExists
    createLabel.textContent = rawQuery ? `Create "${rawQuery}"` : 'New Task...'
  }

  list.addEventListener('scroll', () => {
    if (
      rendered < matched.length &&
      list.scrollTop + list.clientHeight >= list.scrollHeight - LOAD_MORE_THRESHOLD_PX
    ) {
      appendChunk()
    }
  })
  createBtn.addEventListener('click', () => {
    const title = searchInput.value.trim()
    if (!title) {
      searchInput.placeholder = 'Type task title...'
      searchInput.focus()
      return
    }
    close()
    opts.onCreateNewTask(title)
  })
  searchInput.addEventListener('input', () => {
    renderList()
    // A query highlights its first result; an empty one highlights nothing (U-66).
    if (searchInput.value.trim()) nav.highlightFirst()
    else nav.clear()
  })
  searchInput.addEventListener('keydown', (e) => {
    // Moving down off the last rendered task loads the next chunk first, so the highlight
    // reaches every match before it wraps to the create row. ArrowUp deliberately loads
    // nothing: from no highlight (or wrapping up from the first task) it lands on the create
    // row, or the last *loaded* task when that row is hidden, never on an unloaded match.
    const active = nav.activeRow
    if (e.key === 'ArrowDown' && active && active === list.lastElementChild && rendered < matched.length) {
      appendChunk()
    }
    nav.handleKeyDown(e)
  })

  renderList()
  reposition()
  attachGlobalListeners()
  setTimeout(() => searchInput.focus(), 0)
  return close
}
