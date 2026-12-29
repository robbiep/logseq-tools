import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreChange, TaskManagerStore, TaskUpdatedChange } from '../data/store'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { ALL_STATUS_GROUP_TAB, type TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import {
  closeActiveHubPopover,
  patchTasksHub,
  renderTasksHub,
  type TasksHubState,
} from '../ui/tasksHub'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

/** Replaces a task in the store (one notifying upsert) and returns the resulting change. */
function editTask(store: TaskManagerStore, name: string, patch: Partial<TaskRecord>): StoreChange {
  const current = store.getTask(name)
  if (!current) throw new Error(`missing task ${name}`)
  store.upsertLocalEntity({ ...current, ...patch })
  return store.lastChange
}

function asTaskUpdate(change: StoreChange): TaskUpdatedChange {
  if (change.kind !== 'task-updated') throw new Error(`expected task-updated, got ${change.kind}`)
  return change
}

describe('store change metadata (S6.7)', () => {
  const t1 = createTaskRecord({ numericId: 1, title: 'One', status: 'TODO' })
  const t2 = createTaskRecord({ numericId: 2, title: 'Two', status: 'TODO' })

  it('reports one existing task replaced as task-updated, with prev/next and the new version', () => {
    const store = createMockStore({ tasks: [t1, t2] })
    const change = editTask(store, t1.originalName, { priority: 'High' })
    expect(change).toMatchObject({ kind: 'task-updated', lowerName: t1.lowerName, version: store.version })
    const update = asTaskUpdate(change)
    expect(update.prev.priority).toBeNull()
    expect(update.next.priority).toBe('High')
  })

  it('reports creates, removals, renames, plain notifies and multi-record upserts as full', () => {
    const store = createMockStore({ tasks: [t1, t2] })
    store.upsertLocalEntity(createTaskRecord({ numericId: 3, title: 'Three' }))
    expect(store.lastChange.kind).toBe('full')

    editTask(store, t1.originalName, { priority: 'Low' })
    store.notify()
    expect(store.lastChange).toEqual({ kind: 'full', version: store.version })

    store.removeLocalEntity(t2.originalName)
    expect(store.lastChange.kind).toBe('full')

    store.renameLocalEntity(t1.originalName, 'Tasks/(T-1) Renamed')
    expect(store.lastChange.kind).toBe('full')

    const a = store.getTask('Tasks/(T-1) Renamed')!
    const b = store.getTask('Tasks/(T-3) Three')!
    store.upsertLocalEntities([{ ...a, order: 'a0' }, { ...b, order: 'a1' }])
    expect(store.lastChange.kind).toBe('full')

    store.upsertLocalEntities([{ ...a, order: 'a2' }])
    expect(store.lastChange.kind).toBe('task-updated')
  })

  it('merges notes between deliveries: the same task stays task-updated, anything else is full', async () => {
    const store = createMockStore({ tasks: [t1, t2] })

    await store.batch(async () => {
      editTask(store, t1.originalName, { priority: 'Low' })
      editTask(store, t1.originalName, { priority: 'High' })
    })
    const merged = asTaskUpdate(store.lastChange)
    expect(merged.prev.priority).toBeNull()
    expect(merged.next.priority).toBe('High')

    await store.batch(async () => {
      editTask(store, t1.originalName, { priority: 'Low' })
      editTask(store, t2.originalName, { priority: 'Low' })
    })
    expect(store.lastChange.kind).toBe('full')

    // A silent upsert followed by an unrelated plain notify must never look like a patch.
    store.upsertLocalEntity({ ...store.getTask(t1.originalName)!, priority: 'Urgent' }, false)
    store.notify()
    expect(store.lastChange.kind).toBe('full')

    // A silent upsert (e.g. Block 1 reconciliation of another task or project) must leave no
    // pending change that degrades the next unrelated single-task update into `full`.
    const p1 = createProjectRecord({ numericId: 1, title: 'Alpha' })
    store.upsertLocalEntity(p1, false)
    store.upsertLocalEntity({ ...store.getTask(t1.originalName)!, rawBlock1Content: 'status:: TODO' }, false)
    store.upsertLocalEntities(
      [
        { ...store.getTask(t1.originalName)!, order: 'a0' },
        { ...store.getTask(t2.originalName)!, order: 'a1' },
      ],
      false
    )
    const next = editTask(store, t2.originalName, { priority: 'Medium' })
    expect(next).toMatchObject({ kind: 'task-updated', lowerName: t2.lowerName, version: store.version })
  })
})

describe('Tasks Hub delegated row events and in-place patching (S6.7)', () => {
  let container: HTMLDivElement
  let ctx: UiContext
  let store: TaskManagerStore
  let state: TasksHubState

  const p1 = createProjectRecord({ numericId: 1, title: 'Launch', status: 'Active' })
  const parent = createTaskRecord({
    numericId: 1,
    title: 'Parent',
    status: 'In Progress',
    priority: 'High',
    project: p1.originalName,
  })
  const sibling = createTaskRecord({
    numericId: 2,
    title: 'Sibling',
    status: 'TODO',
    priority: 'Low',
    project: p1.originalName,
  })
  const child = createTaskRecord({
    numericId: 3,
    title: 'Child',
    status: 'TODO',
    project: p1.originalName,
    parentTask: parent.originalName,
  })
  const loose = createTaskRecord({ numericId: 4, title: 'Loose', status: 'TODO' })

  const row = (ticket: string) =>
    container.querySelector<HTMLElement>(`.latm-task-row[data-latm-task-ticket="${ticket}"]`)
  const rowsInOrder = () =>
    Array.from(container.querySelectorAll('.latm-task-row')).map((r) => r.getAttribute('data-latm-task-ticket'))
  const presetCount = (key: string) =>
    container.querySelector(`[data-latm-preset="${key}"] .latm-preset-count`)?.textContent

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    store = createMockStore({ tasks: [parent, sibling, child, loose], projects: [p1] })
    ctx = createMockUiContext({ store })
    state = {
      activePane: 'tasks',
      preset: 'active',
      taskViewMode: 'list',
      activeViewId: null,
      activeProjectViewId: null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: 'active',
      projectViewMode: 'table',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: false,
      showSubtasks: true,
      filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'project' },
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set([parent.lowerName]),
      selectedTasks: new Set(),
      selectionAnchor: { current: null },
      legacyCount: 0,
    }
  })

  afterEach(() => {
    closeActiveHubPopover()
    closeActivePicker()
    closeActiveStatusPopover()
    document.body.innerHTML = ''
  })

  it('patches only the edited row (plus its ancestors) and keeps the Hub shell and sibling rows', () => {
    renderTasksHub(container, ctx, state)
    expect(rowsInOrder()).toEqual(['T-1', 'T-3', 'T-2', 'T-4'])
    const hub = container.querySelector('.latm-hub')
    const before = { t1: row('T-1'), t2: row('T-2'), t3: row('T-3'), t4: row('T-4') }

    const change = asTaskUpdate(editTask(store, child.originalName, { priority: 'Urgent' }))
    expect(patchTasksHub(container, state, change)).toBe(true)

    expect(container.querySelector('.latm-hub')).toBe(hub)
    expect(rowsInOrder()).toEqual(['T-1', 'T-3', 'T-2', 'T-4'])
    expect(row('T-2')).toBe(before.t2)
    expect(row('T-4')).toBe(before.t4)
    // The edited row and its parent (subtask progress) are rebuilt from the latest records.
    expect(row('T-3')).not.toBe(before.t3)
    expect(row('T-1')).not.toBe(before.t1)
    expect(row('T-3')?.querySelector('[data-latm-row-action="priority"]')?.getAttribute('title')).toBe(
      'Priority: Urgent'
    )
    // Patched rows still work through the delegated listeners, on the latest record.
    ;(row('T-3')?.querySelector('[data-latm-row-action="priority"]') as HTMLElement).click()
    expect(document.querySelector('.latm-popover, [data-latm-mount="picker-popover"]')).not.toBeNull()
  })

  it('updates only the comment count for a comment, unless the row shows when it was edited', () => {
    renderTasksHub(container, ctx, state)
    const before = { t1: row('T-1'), t3: row('T-3') }
    const comments = () => row('T-3')!.querySelector('[data-latm-row-action="comments"]')!
    const comment = (commentCount: number) =>
      asTaskUpdate(editTask(store, child.originalName, { commentCount, editedAt: `Dec ${commentCount}th, 2026` }))
    expect(patchTasksHub(container, state, comment(4))).toBe(true)
    expect(comments().textContent).toBe('4')
    expect(row('T-3')).toBe(before.t3)
    expect(row('T-1')).toBe(before.t1)

    state.filter.sortBy = 'edited'
    renderTasksHub(container, ctx, state)
    const sorted = row('T-3')
    expect(patchTasksHub(container, state, comment(5))).toBe(true)
    expect(row('T-3')).not.toBe(sorted)
  })

  it('shows the parent left of the project in a flat list, and declines when a title other rows show changes (T-21325)', () => {
    state.showSubtasks = false
    state.filter.groupBy = 'none'
    renderTasksHub(container, ctx, state)
    const slots = Array.from(row('T-3')!.querySelectorAll('[data-latm-row-prop]')).map((el) =>
      el.getAttribute('data-latm-row-prop')
    )
    expect(slots.indexOf('parent')).toBe(slots.indexOf('project') - 1)
    expect(row('T-3')!.querySelector('[data-latm-row-parent]')?.textContent).toBe('T-1 Parent')
    expect(row('T-1')!.querySelector('[data-latm-row-prop="parent"]')).toBeNull()

    // An edit that keeps the title patches the row, which still shows its parent.
    const edit = asTaskUpdate(editTask(store, child.originalName, { priority: 'High' }))
    expect(patchTasksHub(container, state, edit)).toBe(true)
    expect(row('T-3')!.querySelector('[data-latm-row-parent]')?.textContent).toBe('T-1 Parent')

    // A case-only rename keeps the page's lower name, so it arrives as a single-task change.
    const renamed = asTaskUpdate(
      editTask(store, parent.originalName, { title: 'PARENT', originalName: 'Tasks/(T-1) PARENT' })
    )
    expect(patchTasksHub(container, state, renamed)).toBe(false)
    renderTasksHub(container, ctx, state)
    expect(row('T-3')!.querySelector('[data-latm-row-parent]')?.textContent).toBe('T-1 PARENT')
  })

  it('leaves a pane alone when a comment changes an entity of the other one', () => {
    state.activePane = 'projects'
    renderTasksHub(container, ctx, state)
    const change = asTaskUpdate(editTask(store, loose.originalName, { commentCount: 1, editedAt: 'Dec 1st, 2026' }))
    expect(patchTasksHub(container, state, change)).toBe(true)
    // Any other change of a task can change a project's progress.
    const status = asTaskUpdate(editTask(store, loose.originalName, { status: 'Done' }))
    expect(patchTasksHub(container, state, status)).toBe(false)

    state.activePane = 'tasks'
    renderTasksHub(container, ctx, state)
    store.upsertLocalEntity({ ...store.getProject(p1.originalName)!, commentCount: 1, editedAt: 'Dec 1st, 2026' })
    expect(patchTasksHub(container, state, store.lastChange as never)).toBe(true)
  })

  it('restores focus to the same labels control (+N badge or pill) after a patch (U-48)', () => {
    store.upsertLocalEntities([{ ...store.getTask(loose.originalName)!, labels: ['a', 'b', 'c', 'd'] }])
    renderTasksHub(container, ctx, state)
    const more = () => row('T-4')!.querySelector<HTMLElement>('[data-latm-labels-more]')!
    more().focus()
    let change = asTaskUpdate(editTask(store, loose.originalName, { labels: ['a', 'b', 'c'] }))
    expect(patchTasksHub(container, state, change)).toBe(true)
    expect(document.activeElement).toBe(more())
    expect(more().textContent).toBe('+1')

    // A focused pill comes back as the same label's pill, not the row's first labels control.
    row('T-4')!.querySelector<HTMLElement>('[data-latm-label-pill="b"]')!.focus()
    change = asTaskUpdate(editTask(store, loose.originalName, { priority: 'High' }))
    expect(patchTasksHub(container, state, change)).toBe(true)
    expect(document.activeElement?.getAttribute('data-latm-label-pill')).toBe('b')

    // When the +N badge is gone, focus falls back to the first labels control.
    more().focus()
    change = asTaskUpdate(editTask(store, loose.originalName, { labels: ['a', 'b'] }))
    expect(patchTasksHub(container, state, change)).toBe(true)
    expect(document.activeElement?.getAttribute('data-latm-label-pill')).toBe('a')
  })

  it('updates subtask progress, project progress and status-tab counts in place', () => {
    state.preset = ALL_STATUS_GROUP_TAB
    state.showClosedSubtasks = true
    renderTasksHub(container, ctx, state)
    const pill = () => row('T-1')?.querySelector('.latm-progress-pill')?.textContent
    const projectProgress = () =>
      container.querySelector('.latm-group .latm-progress-bar-wrap .latm-tabular-nums')?.textContent
    expect(pill()).toBe('0/1')
    expect(projectProgress()).toBe('0/3')
    const activeBefore = Number(presetCount('active'))
    const closedBefore = Number(presetCount('closed'))
    const siblingRow = row('T-2')

    const change = asTaskUpdate(editTask(store, child.originalName, { status: 'Complete' }))
    expect(patchTasksHub(container, state, change)).toBe(true)

    expect(row('T-2')).toBe(siblingRow)
    expect(pill()).toBe('1/1')
    expect(projectProgress()).toBe('1/3')
    expect(Number(presetCount('active'))).toBe(activeBefore - 1)
    expect(Number(presetCount('closed'))).toBe(closedBefore + 1)
  })

  it('declines (leaving the DOM untouched) when the edit moves a row, re-parents it or leaves the view', () => {
    state.filter.groupBy = 'status'
    renderTasksHub(container, ctx, state)
    const siblingRow = row('T-2')

    // Cross-group: TODO -> In Progress moves T-2 into another status group.
    let change = asTaskUpdate(editTask(store, sibling.originalName, { status: 'In Progress' }))
    expect(patchTasksHub(container, state, change)).toBe(false)
    expect(row('T-2')).toBe(siblingRow)

    renderTasksHub(container, ctx, state)
    // Leaves the Active tab.
    change = asTaskUpdate(editTask(store, sibling.originalName, { status: 'Backlog' }))
    expect(patchTasksHub(container, state, change)).toBe(false)

    renderTasksHub(container, ctx, state)
    // New parent.
    change = asTaskUpdate(editTask(store, loose.originalName, { parentTask: parent.originalName }))
    expect(patchTasksHub(container, state, change)).toBe(false)
  })

  it('declines when the edit changes the sort position, and patches when it does not', () => {
    state.filter.groupBy = 'none'
    state.filter.sortBy = 'priority'
    state.filter.sortDir = 'asc'
    renderTasksHub(container, ctx, state)
    const order = rowsInOrder()

    // Same position: Loose (no priority) keeps sorting last.
    let change = asTaskUpdate(editTask(store, loose.originalName, { labels: ['ux'] }))
    expect(patchTasksHub(container, state, change)).toBe(true)
    expect(rowsInOrder()).toEqual(order)
    expect(order[0]).toBe('T-1')

    // Loose jumps to the top with Urgent priority.
    change = asTaskUpdate(editTask(store, loose.originalName, { priority: 'Urgent' }))
    expect(patchTasksHub(container, state, change)).toBe(false)
  })

  it('keeps the selection and the bulk bar on a patched row', () => {
    state.selectedTasks = new Set([sibling.lowerName])
    renderTasksHub(container, ctx, state)
    expect(row('T-2')?.classList.contains('latm-task-row-selected')).toBe(true)

    const change = asTaskUpdate(editTask(store, sibling.originalName, { priority: 'Medium' }))
    expect(patchTasksHub(container, state, change)).toBe(true)
    const patched = row('T-2')!
    expect(patched.classList.contains('latm-task-row-selected')).toBe(true)
    expect((patched.querySelector('.latm-row-select') as HTMLInputElement).checked).toBe(true)
    expect(container.querySelector('.latm-bulk-count')?.textContent).toBe('1 selected')

    // The new checkbox is wired to the selection controller.
    ;(patched.querySelector('.latm-row-select') as HTMLInputElement).click()
    expect(state.selectedTasks.has(sibling.lowerName)).toBe(false)
  })

  it('declines for other panes and for lists rendered from different options', () => {
    renderTasksHub(container, ctx, state)
    const change = asTaskUpdate(editTask(store, sibling.originalName, { priority: 'Medium' }))
    expect(patchTasksHub(container, { ...state, activePane: 'projects' }, change)).toBe(false)
    // A view option changed in state without a re-render (e.g. layout): full render needed.
    state.taskViewMode = 'table'
    expect(patchTasksHub(container, state, change)).toBe(false)
  })

  it('handles row controls through container-level delegation with the latest task record', () => {
    state.filter.groupBy = 'status'
    renderTasksHub(container, ctx, state)
    const list = container.querySelector('[data-latm-grouped-list="true"]') as HTMLElement
    const outside = vi.fn()
    container.addEventListener('mousedown', outside)
    container.addEventListener('click', outside)

    // mousedown on a control: default prevented and stopped at the list (Logseq never sees it).
    const prioBtn = row('T-2')!.querySelector('[data-latm-row-action="priority"]') as HTMLElement
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    prioBtn.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(outside).not.toHaveBeenCalled()

    // The project pill opens the project dialog (its → opens the page), never navigates.
    const projPill = row('T-2')!.querySelector('[data-latm-row-action="project-pick"]') as HTMLElement
    projPill.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(ctx.openPage).not.toHaveBeenCalled()
    expect(document.querySelector('[data-latm-prop-current]')!.textContent).toBe(
      `${p1.ticketId} ${p1.title}`
    )
    ;(document.querySelector('[data-latm-prop-action="open"]') as HTMLElement).click()
    expect(ctx.openPage).toHaveBeenCalledWith(p1.originalName, false)
    expect(outside).not.toHaveBeenCalled()

    // The subtask toggle re-renders the list collapsed.
    ;(row('T-1')!.querySelector('[data-latm-row-action="subtask-toggle"]') as HTMLElement).click()
    expect(state.expandedSubtasks.has(parent.lowerName)).toBe(false)
    expect(row('T-3')).toBeNull()

    // Delegated listeners live on the list container itself.
    expect(list.classList.contains('latm-grouped-list')).toBe(true)
    expect(row('T-2')!.closest('.latm-grouped-list')).toBe(list)
  })
})
