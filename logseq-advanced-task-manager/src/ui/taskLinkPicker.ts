import type { CreateTaskInput } from '../data/mutations'
import { createSubtaskLinkCheck, getDescendantTasks } from '../model/hierarchy'
import { formatPageDisplayName, sanitizeTitleForPageName } from '../model/naming'
import { getTaskLinkChoices, isExactTaskQuery, isTaskInProject, matchLinkableTasks } from '../model/query'
import { planTaskLinks, sameRef, type TaskLinkPlan } from '../model/taskLinks'
import type { ProjectRecord, TaskRecord } from '../model/types'
import { resolveStatusDefinition } from '../model/workflows'
import { reportFailure, showFailureToast } from '../reportFailure'
import type { UiContext } from './context'
import { latestEntity } from './entityPropertyDialogs'
import { createTasksActionButton } from './entityTasksSection'
import { createStatusIcon } from './icons'
import { closeActivePicker, openOptionPicker, type OptionPickerChange } from './pickers'
import { toAnchorRect, type AnchorRect } from './popoverPosition'

/** `data-latm-mount` of the open task-linking popover (U-25). */
export const TASK_LINK_PICKER_MOUNT = 'task-link-picker'

/** Rows rendered per section at a time: more are appended as it is scrolled near its end. */
export const TASK_LINK_PICKER_CHUNK = 100

/** Creates a task titled `title` with `fields` (its project and parent), reporting the outcome as a toast. */
async function createTaskInline(
  ctx: Pick<UiContext, 'mutations' | 'showToast'>,
  title: string,
  fields: Pick<CreateTaskInput, 'project' | 'parentTask'>
): Promise<TaskRecord | null> {
  if (!sanitizeTitleForPageName(title).sanitized) {
    ctx.showToast('Please enter a valid task title.', 'warning')
    return null
  }
  try {
    const { task, titleChanged } = await ctx.mutations.createTask({ title, ...fields })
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

/**
 * Task-linking popover of a Project page (U-25) or Task page: `openOptionPicker` (T-21262) over the
 * tasks that `initialTarget` can hold, by ticket ID. Selected are the Project's tasks / the Task's
 * direct subtasks; picking a task links it, `×` and (once confirmed) `Clear` unlink, and the picker stays open.
 *
 * - Every write goes through `mutations.updateTaskLinks`, one step after another. A step's plan
 *   (`planTaskLinks`) is made when its turn comes, so it sees the links earlier steps wrote, and is
 *   kept for undo / redo, which puts each task's own previous project and parent back.
 * - On a Project, a task's subtasks move with it (they are selected and removed together).
 * - The pinned create row is always offered, also when the query names an existing task; then it
 *   isn't highlighted by typing, so `Enter` never creates a duplicate by accident. Undoing a
 *   creation unlinks the new task but keeps its page.
 * - Rows follow the store: renames, status changes, and tasks that became (in)eligible.
 */
export function openTaskLinkPicker(
  ctx: UiContext,
  anchor: AnchorRect,
  initialTarget: ProjectRecord | TaskRecord
): () => void {
  const { doc, store, mutations } = ctx
  const getTarget = () => latestEntity(ctx, initialTarget)
  const isTask = initialTarget.entityType === 'task'

  /** Last known record of every listed task, by ticket ID. */
  const records = new Map<string, TaskRecord>()
  const readChoices = () => {
    const next = getTaskLinkChoices(store.getAllTasks(), getTarget(), store.settings, store.projectsByLower)
    // If two pages share a ticket ID, the linked one wins.
    for (const task of [...next.options, ...next.linked]) records.set(task.ticketId, task)
    return next
  }
  let choices = readChoices()
  /** The Task's own project, which decides the rows' project tags. */
  const targetProject = () => {
    const target = getTarget()
    return target.entityType === 'task' ? target.project : null
  }
  /** What the rows were last built from (`live.readOptions`). */
  let shown = { options: choices.options, settings: store.settings, project: targetProject() }
  const idsOf = (tasks: readonly TaskRecord[]) => tasks.map((t) => t.ticketId)
  /** The current records of `ids`; tasks deleted meanwhile are left out. */
  const tasksOf = (ids: readonly string[]): TaskRecord[] =>
    ids.flatMap((id) => {
      const known = records.get(id)
      const live = known && store.getTask(latestEntity(ctx, known).originalName)
      return live ? [live] : []
    })

  const epoch = store.graphEpoch
  const plans = new WeakMap<object, TaskLinkPlan>()
  let queue: Promise<void> = Promise.resolve()
  const applyChange = (next: string[], { kind, before, step }: OptionPickerChange): Promise<void> => {
    const run = async (): Promise<void> => {
      if (store.graphEpoch !== epoch) return
      let plan = plans.get(step)
      if (!plan) {
        const [was, is] = [new Set(before), new Set(next)]
        const added = tasksOf(next.filter((id) => !was.has(id)))
        const removed = tasksOf(before.filter((id) => !is.has(id)))
        plan = planTaskLinks(store.getAllTasks(), getTarget(), added, removed)
        // A creation linked its task itself, so its step is first seen when it is undone.
        if (kind === 'undo') plan = { apply: plan.revert, revert: plan.apply }
        plans.set(step, plan)
      }
      await mutations.updateTaskLinks(kind === 'undo' ? plan.revert : plan.apply)
    }
    const work = queue.then(run)
    queue = work.catch(() => {})
    reportFailure(ctx, work)
    return work
  }

  /** Re-checked on selection: the task may be gone or an ancestor by now. */
  const canSelect = (id: string): boolean => {
    const [task] = tasksOf([id])
    const target = getTarget()
    if (!task) {
      ctx.showToast('Could not link the task: it no longer exists.', 'warning')
      return false
    }
    if (target.entityType === 'project') return true
    const block = createSubtaskLinkCheck(target, store.getAllTasks())(task)
    if (block !== 'self' && block !== 'ancestor') return true
    ctx.showToast(`${task.ticketId} is now a parent of ${target.ticketId}, so it cannot be its subtask.`, 'warning')
    return false
  }

  const renderItem = (id: string, selected: boolean): HTMLButtonElement => {
    const task = records.get(id)!
    const target = getTarget()
    const status = resolveStatusDefinition('task', task.status, store.settings)
    const btn = doc.createElement('button')
    btn.type = 'button'
    btn.className = 'latm-popover-item forbid-edit'
    const label = doc.createElement('span')
    label.className = 'latm-popover-item-label'
    label.textContent = `[${task.ticketId}] ${task.title}`
    btn.title = label.textContent
    btn.append(createStatusIcon(doc, status.icon, status.color, 13), label)
    const staysInProject =
      target.entityType === 'project'
        ? isTaskInProject(task, target.ticketId, store.projectsByLower)
        : sameRef(task.project, target.project)
    if (!selected && task.project && !staysInProject) {
      const current = formatPageDisplayName(store.projectsByLower.get(task.project.toLowerCase())?.originalName ?? task.project)
      const tag = doc.createElement('span')
      tag.className = 'latm-task-link-project'
      tag.textContent = current
      btn.title += `\nMoves from ${current}`
      btn.appendChild(tag)
    }
    return btn
  }

  /** Says why a task named by the query can't be listed; linked ones show in Selected. */
  const emptyMessage = (query: string, selectedMatch: boolean): string => {
    if (!query) return 'No other tasks'
    const target = getTarget()
    if (target.entityType === 'task') {
      const tasks = store.getAllTasks()
      const blockOf = createSubtaskLinkCheck(target, tasks)
      const blocks = tasks.filter((t) => isExactTaskQuery(t, query)).map(blockOf)
      if (blocks.includes('self')) return 'This is the current task'
      if (blocks.includes('ancestor')) return 'A parent of this task cannot be its subtask'
    }
    return selectedMatch ? 'No other matching tasks' : 'No matching tasks'
  }

  return openOptionPicker(doc, anchor, {
    mode: 'multi',
    name: isTask ? 'Subtasks' : 'Tasks',
    header: 'Link to existing task',
    placeholder: 'Search tasks...',
    selected: idsOf(choices.linked),
    options: idsOf(choices.options),
    applyChange,
    canSelect,
    clearMessage: (ids) => {
      const noun = isTask ? 'subtask' : 'task'
      const what = ids.length === 1 ? `this ${noun}` : `all ${ids.length} ${noun}s`
      return `Unlink ${what} from this ${isTask ? 'task' : 'project'}? The ${ids.length === 1 ? 'task is' : 'tasks are'} not deleted.`
    },
    companions: (id) => {
      if (isTask) return []
      return tasksOf([id]).flatMap((task) => idsOf(getDescendantTasks(task.lowerName, store.getAllTasks())))
    },
    live: {
      read: () => {
        const { originalName } = getTarget()
        if (!(isTask ? store.getTask(originalName) : store.getProject(originalName))) return null
        choices = readChoices()
        return idsOf(choices.linked)
      },
      readOptions: () => {
        const { options } = choices
        const before = shown
        shown = { options, settings: store.settings, project: targetProject() }
        // Records are replaced on every change, so the same ones render the same rows.
        const unchanged =
          before.settings === shown.settings &&
          before.project === shown.project &&
          before.options.length === options.length &&
          options.every((t, i) => t === before.options[i])
        return unchanged ? null : idsOf(options)
      },
      subscribe: (listener) => store.subscribe(listener),
    },
    labelOf: (id) => {
      const task = records.get(id)
      return task ? `[${id}] ${task.title}` : id
    },
    renderItem,
    search: (ids, query) => idsOf(matchLinkableTasks(ids.map((id) => records.get(id)!), query)),
    isExact: (id, query) => isExactTaskQuery(records.get(id)!, query),
    emptyMessage,
    pinnedCreate: {
      attr: 'data-latm-create-task',
      label: (query) => (query ? `Create "${query}"` : 'New Task...'),
      emptyPlaceholder: 'Type task title...',
      highlight: (query) => !store.getAllTasks().some((t) => isExactTaskQuery(t, query)),
      run: async (title) => {
        const target = getTarget()
        const task = await createTaskInline(
          ctx,
          title,
          target.entityType === 'task'
            ? { parentTask: target.originalName, project: target.project }
            : { project: target.originalName }
        )
        if (task) records.set(task.ticketId, task)
        return task?.ticketId ?? null
      },
    },
    order: 'given',
    chunkSize: TASK_LINK_PICKER_CHUNK,
    fitViewport: true,
    optionAttr: 'data-latm-link-task',
    popoverClass: 'latm-task-link-picker',
    mount: TASK_LINK_PICKER_MOUNT,
    // The chevron toggles the popover itself; closing here would make its click reopen it.
    keepOpenOnSelector: '[data-latm-link-task-btn]',
  })
}

/** The picker last opened from each header container (which, unlike the chevron, survives re-renders). */
const pickerByOwner = new WeakMap<HTMLElement, Element>()

/**
 * The split button of a page's Tasks / Subtasks section: `primary` opens the Create Task modal,
 * the chevron toggles the task-linking popover anchored to the whole button. A picker opened from
 * another header (main view vs. Right Sidebar) is replaced, not just closed.
 */
export function createAddTaskSplitButton(
  ctx: UiContext,
  opts: {
    /** The header's container. */
    owner: HTMLElement
    primary: HTMLButtonElement
    /** The page's entity; its current record is looked up whenever the popover needs it. */
    target: ProjectRecord | TaskRecord
  }
): HTMLElement {
  const { doc } = ctx
  const split = doc.createElement('div')
  split.className = 'latm-split-btn'
  const linkBtn = createTasksActionButton(doc, {
    icon: 'chevronDown',
    title: 'Add existing task',
    onClick: () => {
      const openPicker = () => doc.querySelector(`[data-latm-mount="${TASK_LINK_PICKER_MOUNT}"]`)
      const current = openPicker()
      if (current && pickerByOwner.get(opts.owner) === current) {
        closeActivePicker()
        return
      }
      openTaskLinkPicker(ctx, toAnchorRect(split), opts.target)
      const opened = openPicker()
      if (opened) pickerByOwner.set(opts.owner, opened)
    },
  })
  linkBtn.setAttribute('data-latm-link-task-btn', 'true')
  linkBtn.setAttribute('aria-haspopup', 'dialog')
  split.append(opts.primary, linkBtn)
  return split
}
