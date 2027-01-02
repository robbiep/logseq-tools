import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { LegacyTodoItem, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import { STYLES } from '../styles'
import type { UiContext } from '../ui/context'
import { closeActiveIconPicker } from '../ui/iconPicker'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { closeActiveStatusPopover, openStatusPopover } from '../ui/statusPopover'
import { closeActiveModal } from '../ui/modals'
import { renderProjectHeader } from '../ui/projectHeader'
import { closePopover, POPOVER_KEYS } from '../ui/popoverManager'
import { renderTaskHeader, type TaskViewState } from '../ui/taskHeader'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { syncTicketColumnWidth } from '../ui/ticketColumn'
import {
  createMockStore,
  createMockTodoSync,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

function makePointerEvent(
  type: string,
  init: { clientX?: number; clientY?: number; button?: number; pointerId?: number } = {}
): Event {
  const Ctor = (globalThis as { PointerEvent?: typeof MouseEvent }).PointerEvent ?? MouseEvent
  const ev = new Ctor(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    button: init.button ?? 0,
  })
  if (init.pointerId !== undefined) {
    Object.defineProperty(ev, 'pointerId', { value: init.pointerId, configurable: true })
  }
  return ev
}

function mockRect(el: HTMLElement, top: number, height: number, width = 500): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: width,
    width,
    x: 0,
    y: top,
    toJSON: () => ({}),
  })
}

function makeProject(id: number, title: string, overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return createProjectRecord({
    numericId: id,
    title,
    status: 'Active',
    priority: 'High',
    targetDate: 'Dec 10th, 2026',
    labels: ['design'],
    ...overrides,
  })
}

function makeTask(id: number, title: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  return createTaskRecord({ numericId: id, title, status: 'TODO', ...overrides })
}

/**
 * Makes the mocked `updateTaskOrders` apply ranks in memory (like the real optimistic path,
 * synchronously) and re-renders on every store notify, as `pageViews.refreshMounted` does.
 */
function applyOrdersInMemory(ctx: UiContext, rerender: () => void): () => void {
  vi.mocked(ctx.mutations.updateTaskOrders).mockImplementation(async (updates) => {
    ctx.store.upsertLocalEntities(
      updates.map((u) => ({
        ...(ctx.store.getEntitiesByTicketId(u.ticketId).find((e) => e.entityType === 'task') as TaskRecord),
        order: u.order,
      }))
    )
  })
  return ctx.store.subscribe(rerender)
}

function rowTickets(root: ParentNode): Array<string | null> {
  return Array.from(root.querySelectorAll('.latm-task-row')).map((r) => r.getAttribute('data-latm-task-ticket'))
}

function orderedCalls(ctx: UiContext): string[][] {
  return vi.mocked(ctx.mutations.updateTaskOrders).mock.calls.map(([u]) => u.map((x) => x.ticketId))
}

describe('TasksHub & Workflow Settings (Fixed Backlog/Active/Closed + DnD + Visual Icon Picker)', () => {
  let container: HTMLDivElement
  let state: TasksHubState
  let ctx: UiContext
  let legacyItems: LegacyTodoItem[]
  let openPageSpy: Mock<UiContext['openPage']>
  let createTaskModalSpy: Mock<UiContext['openCreateTaskModal']>
  let createProjectModalSpy: Mock<UiContext['openCreateProjectModal']>
  let queryLegacySpy: Mock<UiContext['todoSync']['queryLegacyTodos']>

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)

    const p1 = makeProject(1, 'Linear Redesign', { status: 'Active' })
    const p2 = makeProject(2, 'Archive Project', { status: 'Complete' })
    const p3 = makeProject(3, 'Upcoming Initiative', { status: 'Planned' })
    const p4 = makeProject(4, 'Someday Idea', { status: 'Backlog' })
    const projects = [p1, p2, p3, p4]

    const t1 = makeTask(1, 'Build top segmented bar', {
      status: 'In Progress',
      priority: 'High',
      project: p1.originalName,
      labels: ['ux'],
    })
    const t2 = makeTask(2, 'Idea in backlog', {
      status: 'Backlog',
      priority: 'Low',
    })
    const t3 = makeTask(3, 'Shipped task', {
      status: 'Complete',
      project: p1.originalName,
    })
    const t4 = makeTask(4, 'Todo active task', {
      status: 'TODO',
      project: p1.originalName,
    })
    const tasks = [t1, t2, t3, t4]

    legacyItems = [
      {
        uuid: 'blk-1',
        marker: 'TODO',
        content: 'TODO Buy coffee beans',
        pageOriginalName: 'Nov 26th, 2026',
        pageLowerName: 'nov 26th, 2026',
      },
      {
        uuid: 'blk-2',
        marker: 'DOING',
        content: 'DOING Review PR feedback',
        pageOriginalName: 'Work Notes',
        pageLowerName: 'work notes',
      },
    ]

    openPageSpy = vi.fn()
    createTaskModalSpy = vi.fn()
    createProjectModalSpy = vi.fn()
    queryLegacySpy = vi.fn().mockResolvedValue(legacyItems)

    const store = createMockStore({ tasks, projects })
    ctx = createMockUiContext({
      store,
      todoSync: createMockTodoSync({ queryLegacyTodos: queryLegacySpy }, store),
      openPage: openPageSpy,
      openCreateTaskModal: createTaskModalSpy,
      openCreateProjectModal: createProjectModalSpy,
    })

    state = {
      activePane: 'tasks',
      preset: 'active',
      activeViewId: null,
      activeProjectViewId: null,
      searchExpanded: false,
      viewsScrollLeft: 0,
      projectPreset: 'active',
      projectViewMode: 'table',
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: false,
      showSubtasks: true,
      filter: {
        ...createDefaultFilterState(DEFAULT_SETTINGS),
        groupBy: 'status',
      },
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      legacyCount: legacyItems.length,
    }
  })

  afterEach(() => {
    closeActiveHubPopover()
    closePopover(POPOVER_KEYS.tasksDisplay)
    closeActivePicker()
    closeActiveStatusPopover()
    closeActiveIconPicker()
    closeActiveSettingsDrawer()
    closeActiveModal()
    document.body.innerHTML = ''
  })

  it('renders Active | Backlog | Closed | All tabs for Tasks with Todo in Active', () => {
    renderTasksHub(container, ctx, state)

    const tabs = Array.from(container.querySelectorAll('[data-latm-pane]')).map((el) =>
      el.textContent?.trim()
    )
    expect(tabs).toEqual(['Tasks', 'Projects', 'Logseq TODOs2'])

    const presetLabels = Array.from(container.querySelectorAll('[data-latm-preset]')).map((el) =>
      el.textContent?.trim()
    )
    expect(presetLabels).toEqual(['Active2', 'Backlog1', 'Closed1', 'All4'])

    const taskTitles = Array.from(container.querySelectorAll('.latm-task-row-title')).map(
      (el) => el.textContent
    )
    expect(taskTitles).toEqual(['Build top segmented bar', 'Todo active task'])

    const backlogBtn = container.querySelector('[data-latm-preset="backlog"]') as HTMLButtonElement
    backlogBtn.click()
    const backlogTitles = Array.from(container.querySelectorAll('.latm-task-row-title')).map(
      (el) => el.textContent
    )
    expect(backlogTitles).toEqual(['Idea in backlog'])

    const primaryCta = container.querySelector('.latm-btn-primary') as HTMLButtonElement
    expect(primaryCta.textContent).toContain('New Task')
    primaryCta.click()
    expect(createTaskModalSpy).toHaveBeenCalledWith({ status: 'Backlog' })

    const allBtn = container.querySelector('[data-latm-preset="all"]') as HTMLButtonElement
    allBtn.click()
    expect(container.querySelectorAll('.latm-task-row-title').length).toBe(4)
  })

  it('renders Active | Backlog | Closed | All tabs for Projects with Planned in Active and Backlog in Backlog', () => {
    renderTasksHub(container, ctx, state)

    const projectsTab = container.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement
    projectsTab.click()

    const projTabLabels = Array.from(container.querySelectorAll('[data-latm-project-preset]')).map(
      (el) => el.textContent?.trim()
    )
    expect(projTabLabels).toEqual(['Active2', 'Backlog1', 'Closed1', 'All4'])

    const tableTitles = Array.from(container.querySelectorAll('.latm-proj-title')).map(
      (el) => el.textContent
    )
    expect(tableTitles).toEqual(['Linear Redesign', 'Upcoming Initiative'])

    const projBacklogBtn = container.querySelector(
      '[data-latm-project-preset="backlog"]'
    ) as HTMLButtonElement
    projBacklogBtn.click()
    expect(
      Array.from(container.querySelectorAll('.latm-proj-title')).map((el) => el.textContent)
    ).toEqual(['Someday Idea'])

    const primaryCta = container.querySelector('.latm-btn-primary') as HTMLButtonElement
    expect(primaryCta.textContent).toContain('New Project')
    primaryCta.click()
    expect(createProjectModalSpy).toHaveBeenCalledWith({ status: 'Backlog' })

    state.projectFilter.priorities = ['High']
    state.projectFilter.labels = ['web']
    primaryCta.click()
    expect(createProjectModalSpy).toHaveBeenLastCalledWith({ status: 'Backlog', priority: 'High', labels: ['web'] })
    state.projectFilter.priorities = []
    state.projectFilter.labels = []

    const projAllBtn = container.querySelector(
      '[data-latm-project-preset="all"]'
    ) as HTMLButtonElement
    projAllBtn.click()
    const gridBtn = container.querySelector('[data-latm-proj-view="grid"]') as HTMLButtonElement
    gridBtn.click()
    expect(container.querySelectorAll('.latm-proj-card-title').length).toBe(4)
  })

  it('opens Display and Filter popovers supporting Status Group grouping and filtering', () => {
    state.preset = 'all'
    renderTasksHub(container, ctx, state)

    const displayBtn = container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement
    displayBtn.click()

    const pop = document.querySelector('[data-latm-mount="hub-popover"]')
    expect(pop).toBeTruthy()

    const byStatusGroupBtn = pop!.querySelector(
      '[data-latm-group-opt="statusGroup"]'
    ) as HTMLButtonElement
    byStatusGroupBtn.click()
    expect(state.filter.groupBy).toBe('statusGroup')
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()

    const groupLabels = Array.from(container.querySelectorAll('.latm-group-label')).map(
      (el) => el.textContent
    )
    expect(groupLabels).toEqual(['Active', 'Backlog', 'Closed'])

    // Grouping by Status on All tab also orders groups Active -> Backlog -> Closed
    // while preserving inverse status order within each group
    const displayBtn2 = container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement
    displayBtn2.click()
    const pop2 = document.querySelector('[data-latm-mount="hub-popover"]')
    const byStatusBtn = pop2!.querySelector('[data-latm-group-opt="status"]') as HTMLButtonElement
    byStatusBtn.click()
    expect(state.filter.groupBy).toBe('status')
    expect(
      Array.from(container.querySelectorAll('.latm-group-label')).map((el) => el.textContent)
    ).toEqual(['In Progress', 'TODO', 'Backlog', 'Complete'])

    const filterBtn = container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement
    filterBtn.click()
    const filterPop = document.querySelector('[data-latm-mount="hub-popover"]')
    const backlogFilterPill = filterPop!.querySelector(
      '[data-latm-filter-group="backlog"]'
    ) as HTMLButtonElement
    backlogFilterPill.click()
    expect(state.filter.statusGroups).toEqual(['backlog'])
    expect(
      Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)
    ).toEqual(['Idea in backlog'])
  })

  it('stores project filters as immutable ticket IDs and keeps chips/results correct after a rename', () => {
    renderTasksHub(container, ctx, state)
    const filterBtn = container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement
    filterBtn.click()
    const filterPop = document.querySelector('[data-latm-mount="hub-popover"]')!
    const p1Row = Array.from(filterPop.querySelectorAll('.latm-hub-pop-check-row')).find((row) =>
      row.textContent?.includes('Linear Redesign')
    )!
    const p1Chk = p1Row.querySelector('input[type="checkbox"]') as HTMLInputElement
    p1Chk.click()
    expect(state.filter.projects).toEqual(['P-1'])
    closeActiveHubPopover()

    // Rename P-1; tasks keep their old `project::` page-name reference.
    ctx.store.renameLocalEntity('Projects/(P-1) Linear Redesign', 'Projects/(P-1) FY27 Redesign')
    renderTasksHub(container, ctx, state)

    const chipLabels = Array.from(container.querySelectorAll('.latm-filter-chip')).map(
      (el) => el.textContent
    )
    expect(chipLabels).toContain('Project: P-1 FY27 Redesign')
    const titles = Array.from(container.querySelectorAll('.latm-task-row-title')).map(
      (el) => el.textContent
    )
    expect(titles).toEqual(expect.arrayContaining(['Build top segmented bar', 'Todo active task']))
    expect(titles).not.toContain('Idea in backlog')

    // A lowercase ticket-ID entry shows as checked and is removed on toggle.
    state.filter.projects = ['p-1']
    renderTasksHub(container, ctx, state)
    ;(container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
    const pop2 = document.querySelector('[data-latm-mount="hub-popover"]')!
    const renamedRow = Array.from(pop2.querySelectorAll('.latm-hub-pop-check-row')).find((row) =>
      row.textContent?.includes('FY27 Redesign')
    )!
    const renamedChk = renamedRow.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(renamedChk.checked).toBe(true)
    renamedChk.click()
    expect(state.filter.projects).toEqual([])
  })

  it('keeps the Filter and Display popover scroll position when a toggle rebuilds the popover body', () => {
    renderTasksHub(container, ctx, state)
    ;(container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
    const filterPop = document.querySelector('[data-latm-mount="hub-popover"]')!
    const filterBody = filterPop.querySelector('.latm-hub-pop-body') as HTMLElement
    filterBody.scrollTop = 140
    const urgentPill = Array.from(filterPop.querySelectorAll('.latm-pop-pill')).find(
      (el) => el.textContent === 'Urgent'
    ) as HTMLButtonElement
    urgentPill.click()
    expect(state.filter.priorities).toEqual(['Urgent'])
    const rebuiltFilterBody = filterPop.querySelector('.latm-hub-pop-body') as HTMLElement
    expect(rebuiltFilterBody).not.toBe(filterBody)
    expect(rebuiltFilterBody.scrollTop).toBe(140)
    closeActiveHubPopover()

    ;(container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
    const displayPop = document.querySelector('[data-latm-mount="hub-popover"]')!
    const displayBody = displayPop.querySelector('.latm-hub-pop-body') as HTMLElement
    displayBody.scrollTop = 90
    ;(displayPop.querySelector('[data-latm-sort-opt="priority"]') as HTMLButtonElement).click()
    expect(state.filter.sortBy).toBe('priority')
    const rebuiltDisplayBody = displayPop.querySelector('.latm-hub-pop-body') as HTMLElement
    expect(rebuiltDisplayBody).not.toBe(displayBody)
    expect(rebuiltDisplayBody.scrollTop).toBe(90)
  })

  it('renders the status popover sequentially as Backlog -> Active -> Closed preserving internal order', () => {
    const onSelect = vi.fn()
    // Pass out-of-order statuses (with Backlog at the end) to verify canonical ordering
    const outOfOrder = [
      ...DEFAULT_SETTINGS.projectStatuses.filter((s) => s.group === 'active'),
      ...DEFAULT_SETTINGS.projectStatuses.filter((s) => s.group === 'closed'),
      ...DEFAULT_SETTINGS.projectStatuses.filter((s) => s.group === 'backlog'),
    ]
    openStatusPopover(
      document,
      { top: 10, bottom: 30, left: 10, right: 100 },
      {
        entityType: 'project',
        statuses: outOfOrder,
        statusGroups: DEFAULT_SETTINGS.projectStatusGroups,
        currentStatus: 'Planned',
        onSelect,
      }
    )

    const pop = document.querySelector('[data-latm-mount="status-popover"]')!
    expect(pop.querySelector('.latm-popover-header')).toBeNull()

    const optionNames = Array.from(pop.querySelectorAll('[role="option"]')).map(
      (el) => (el as HTMLElement).dataset.statusName
    )
    expect(optionNames).toEqual(['Backlog', 'Planned', 'Active', 'On Hold', 'Complete', 'Canceled'])
  })

  it('sorts nested subtasks by status with Active reversed, Backlog and Closed as configured', () => {
    const parent = makeTask(1, 'Build top segmented bar', { status: 'In Progress' })
    const subtasks = ['Complete', 'TODO', 'In Review', 'Backlog', 'Canceled', 'In Progress'].map((status, i) =>
      makeTask(10 + i, `Sub ${i}`, { status, parentTask: parent.originalName })
    )
    ctx.store.upsertLocalEntities([parent, ...subtasks])
    state.preset = 'all'
    state.filter.groupBy = 'none'
    state.filter.sortBy = 'status'
    state.filter.sortDir = 'asc'
    state.expandedSubtasks.add(parent.lowerName)
    renderTasksHub(container, ctx, state)

    const statusByTicket = new Map(subtasks.map((t) => [t.ticketId, t.status]))
    const shown = rowTickets(container).flatMap((id) => statusByTicket.get(id ?? '') ?? [])
    expect(shown).toEqual(['Backlog', 'In Review', 'In Progress', 'TODO', 'Complete', 'Canceled'])
  })

  it('enforces fixed groups, prevents duplicate status names, supports drag-and-drop between groups, and uses visual icon picker', () => {
    openSettingsDrawer(ctx)
    const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!
    expect(drawer).toBeTruthy()

    // 1. Fixed 3 groups: Backlog, Active, Closed (no add/delete group controls)
    const groupCards = Array.from(drawer.querySelectorAll('[data-latm-settings-group]')).map((el) =>
      el.getAttribute('data-latm-settings-group')
    )
    expect(groupCards).toEqual(['backlog', 'active', 'closed'])
    expect(drawer.querySelector('[data-latm-add-group]')).toBeNull()

    // 2. Duplicate prevention when adding a new status
    const addActiveBtn = drawer.querySelector(
      '[data-latm-add-status-in="active"]'
    ) as HTMLButtonElement
    addActiveBtn.click()

    const addInput = drawer.querySelector('[data-latm-add-input="active"]') as HTMLInputElement
    const confirmAddBtn = drawer.querySelector(
      '[data-latm-confirm-add="active"]'
    ) as HTMLButtonElement

    // Add a duplicate ("todo", case-insensitive against "TODO") -> blocked
    addInput.value = 'todo'
    addInput.dispatchEvent(new Event('input'))
    confirmAddBtn.click()
    const addErr = drawer.querySelector('[data-latm-add-error="active"]') as HTMLElement
    expect(addErr.textContent).toContain('already exists')
    // Still only 7 default statuses
    expect(drawer.querySelectorAll('[data-latm-status-row]').length).toBe(7)

    // Pick a custom icon via the visual icon picker (no text dropdown!)
    const addIconBtn = drawer.querySelector(
      '[data-latm-add-icon-btn="active"]'
    ) as HTMLButtonElement
    addIconBtn.click()
    const iconPicker = document.querySelector('[data-latm-mount="icon-picker"]')!
    expect(iconPicker).toBeTruthy()
    const flameBtn = iconPicker.querySelector('[data-latm-icon-opt="flame"]') as HTMLButtonElement
    flameBtn.click()
    expect(document.querySelector('[data-latm-mount="icon-picker"]')).toBeNull()

    // Now add unique status "Blocked"
    addInput.value = 'Blocked'
    addInput.dispatchEvent(new Event('input'))
    confirmAddBtn.click()
    expect(drawer.querySelectorAll('[data-latm-status-row]').length).toBe(8)

    // 3. Duplicate prevention when renaming an existing status disables Save
    const blockedRow = drawer.querySelector('[data-latm-status-row="Blocked"]')!
    const blockedInput = blockedRow.querySelector('input[type="text"]') as HTMLInputElement
    const saveBtn = drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement
    blockedInput.value = 'In Review'
    blockedInput.dispatchEvent(new Event('input'))
    expect(saveBtn.disabled).toBe(true)

    // Restore unique name
    blockedInput.value = 'Blocked'
    blockedInput.dispatchEvent(new Event('input'))
    expect(saveBtn.disabled).toBe(false)

    // 4. Drag and drop "In Review" from Active to Backlog
    const reviewRow = drawer.querySelector('[data-latm-status-row="In Review"]') as HTMLElement
    const backlogCard = drawer.querySelector('[data-latm-settings-group="backlog"]') as HTMLElement
    reviewRow.dispatchEvent(new Event('dragstart', { bubbles: true }))
    backlogCard.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
    backlogCard.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))

    // Save and verify store updated with Blocked (flame icon) and In Review moved to backlog
    const saveBtnAfterDnd = drawer.querySelector(
      '[data-latm-save-settings="true"]'
    ) as HTMLButtonElement
    saveBtnAfterDnd.click()

    const blocked = ctx.store.settings.taskStatuses.find((s) => s.name === 'Blocked')
    expect(blocked?.group).toBe('active')
    expect(blocked?.icon).toBe('flame')

    const inReview = ctx.store.settings.taskStatuses.find((s) => s.name === 'In Review')
    expect(inReview?.group).toBe('backlog')
  })

  it('renders Logseq TODOs tab, loads unpromoted items, and supports search filtering', async () => {
    renderTasksHub(container, ctx, state)

    const legacyTab = container.querySelector('[data-latm-pane="legacy"]') as HTMLButtonElement
    legacyTab.click()

    await vi.waitFor(() => {
      expect(container.querySelectorAll('.latm-legacy-row').length).toBe(2)
    })

      ; (container.querySelector('[data-latm-open-search="true"]') as HTMLButtonElement).click()
    const searchInput = container.querySelector('.latm-search-input') as HTMLInputElement
    searchInput.value = 'coffee'
    searchInput.dispatchEvent(new Event('input'))

    const visibleContents = Array.from(container.querySelectorAll('.latm-legacy-content')).map(
      (el) => el.textContent
    )
    expect(visibleContents).toEqual(['TODO Buy coffee beans'])
  })

  it('creates and saves a custom view from active filters and display options with name validation', () => {
    state.preset = 'all'
    renderTasksHub(container, ctx, state)

    // Set groupBy = priority and showSubtasks = false via Display popover
    const displayBtn = container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement
    displayBtn.click()
    const displayPop = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (displayPop.querySelector('[data-latm-group-opt="priority"]') as HTMLButtonElement).click()

    displayBtn.click()
    const flatBtn = document.querySelector(
      '[data-latm-mount="hub-popover"] [data-latm-subtasks-opt="flat"]'
    ) as HTMLButtonElement
    flatBtn.focus()
    flatBtn.click()
    expect(document.activeElement).toBe(flatBtn)
    expect(flatBtn.getAttribute('aria-pressed')).toBe('true')
    closeActiveHubPopover()

    // Apply backlog statusGroup filter -> reveals "Save view" button in chips strip
    const filterBtn = container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement
    filterBtn.click()
    const filterPop = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (filterPop.querySelector('[data-latm-filter-group="backlog"]') as HTMLButtonElement).click()
    closeActiveHubPopover()

    const saveViewBtn = container.querySelector(
      '[data-latm-save-view-btn="true"]'
    ) as HTMLButtonElement
    expect(saveViewBtn).toBeTruthy()
    saveViewBtn.click()

    const viewsPop = document.querySelector('[data-latm-mount="hub-popover"]')!
    const nameInput = viewsPop.querySelector('[data-latm-view-name-input="true"]') as HTMLInputElement
    const confirmBtn = viewsPop.querySelector(
      '[data-latm-confirm-save-view="true"]'
    ) as HTMLButtonElement

    // Empty name validation
    nameInput.value = '   '
    nameInput.dispatchEvent(new Event('input'))
    confirmBtn.click()
    expect(
      viewsPop.querySelector('[data-latm-view-name-error="true"]')?.textContent
    ).toContain('cannot be empty')

    // Valid name saves and activates view
    nameInput.value = 'Backlog Priority'
    nameInput.dispatchEvent(new Event('input'))
    confirmBtn.click()

    expect(ctx.store.settings.savedViews).toHaveLength(1)
    const saved = ctx.store.settings.savedViews[0]
    expect(saved.name).toBe('Backlog Priority')
    expect(saved.preset).toBe('all')
    expect(saved.showSubtasks).toBe(false)
    expect(saved.filter.groupBy).toBe('priority')
    expect(saved.filter.statusGroups).toEqual(['backlog'])
    expect(state.activeViewId).toBe(saved.id)

    // Built-in preset tabs stay untouched while saved view tab renders with count
    expect(container.querySelectorAll('[data-latm-preset]').length).toBe(4)
    const savedTab = container.querySelector(
      `[data-latm-saved-view="${saved.id}"]`
    ) as HTMLButtonElement
    expect(savedTab).toBeTruthy()
    expect(savedTab.classList.contains('latm-preset-tab-active')).toBe(true)
    expect(savedTab.textContent).toContain('Backlog Priority')
    expect(savedTab.textContent).toContain('1')

      // Duplicate name validation when saving another view
      ; (container.querySelector('[data-latm-open-views="true"]') as HTMLButtonElement).click()
    const pop2 = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (pop2.querySelector('[data-latm-popover-save-view="true"]') as HTMLButtonElement).click()
    const nameInput2 = pop2.querySelector('[data-latm-view-name-input="true"]') as HTMLInputElement
    nameInput2.value = 'backlog priority'
    nameInput2.dispatchEvent(new Event('input'))
      ; (pop2.querySelector('[data-latm-confirm-save-view="true"]') as HTMLButtonElement).click()
    expect(pop2.querySelector('[data-latm-view-name-error="true"]')?.textContent).toContain(
      'already exists'
    )
  })

  it('switches between built-in tabs and saved views restoring all filter and display criteria', () => {
    ctx.store.updateGraphState({
      savedViews: [
        {
          id: 'view-backlog',
          name: 'Backlog Focus',
          preset: 'all',
          viewMode: 'list' as const,
          showSubtasks: false,
          showClosedSubtasks: false,
          filter: {
            ...createDefaultFilterState(DEFAULT_SETTINGS),
            groupBy: 'priority',
            statusGroups: ['backlog'],
            search: 'Idea',
          },
        },
      ],
    })

    renderTasksHub(container, ctx, state)

    // Activate saved view tab
    const savedTab = container.querySelector('[data-latm-saved-view="view-backlog"]') as HTMLButtonElement
    savedTab.click()

    expect(state.activeViewId).toBe('view-backlog')
    expect(state.preset).toBe('all')
    expect(state.showSubtasks).toBe(false)
    expect(state.filter.groupBy).toBe('priority')
    expect(state.filter.statusGroups).toEqual(['backlog'])
    expect(state.filter.search).toBe('Idea')
    expect(
      Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)
    ).toEqual(['Idea in backlog'])

    // Switching to a built-in preset tab clears activeViewId and filters
    const activeTab = container.querySelector('[data-latm-preset="active"]') as HTMLButtonElement
    activeTab.click()
    expect(state.activeViewId).toBeNull()
    expect(state.preset).toBe('active')
    expect(state.filter.statusGroups).toEqual([])
    expect(state.filter.search).toBe('')
    expect(
      Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)
    ).toEqual(['Build top segmented bar', 'Todo active task'])

      // Clicking saved view tab again restores everything
      ; (container.querySelector('[data-latm-saved-view="view-backlog"]') as HTMLButtonElement).click()
    expect(state.activeViewId).toBe('view-backlog')
    expect(
      Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)
    ).toEqual(['Idea in backlog'])
  })

  it('marks modified active views, supports Reset and Update view, and supports rename/delete', () => {
    ctx.store.updateGraphState({
      savedViews: [
        {
          id: 'view-high',
          name: 'High Priority',
          preset: 'active',
          viewMode: 'list' as const,
          showSubtasks: true,
          showClosedSubtasks: false,
          filter: {
            ...createDefaultFilterState(DEFAULT_SETTINGS),
            groupBy: 'status',
            priorities: ['High'],
          },
        },
      ],
    })

    renderTasksHub(container, ctx, state)
      ; (container.querySelector('[data-latm-saved-view="view-high"]') as HTMLButtonElement).click()

    // Selecting view does NOT show "View: <name>" badge, while filter strip shows active filter chip
    expect(container.querySelector('[data-latm-active-view-badge="true"]')).toBeNull()
    expect(container.querySelector('.latm-hub-filters-strip')?.textContent).toContain('Priority: High')
    expect(container.querySelector('[data-latm-update-view-btn="true"]')).toBeNull()

      // Modify search -> marks modified and reveals Update/Save as new/Reset without losing input focus
      ; (container.querySelector('[data-latm-open-search="true"]') as HTMLButtonElement).click()
    const searchInput = container.querySelector('.latm-search-input') as HTMLInputElement
    searchInput.value = 'segmented'
    searchInput.dispatchEvent(new Event('input'))

    expect(
      container.querySelector('[data-latm-saved-view="view-high"]')?.classList.contains(
        'latm-view-tab-dirty'
      )
    ).toBe(true)
    expect(container.querySelector('[data-latm-active-view-badge="true"]')).toBeNull()
    expect(container.querySelector('[data-latm-update-view-btn="true"]')).toBeTruthy()

      // Reset reverts search back to saved view state
      ; (container.querySelector('[data-latm-reset-view-btn="true"]') as HTMLButtonElement).click()
    expect(state.filter.search).toBe('')
    expect(container.querySelector('[data-latm-update-view-btn="true"]')).toBeNull()

      // Modify again and click Update view -> persists updated criteria
      ; (container.querySelector('[data-latm-open-search="true"]') as HTMLButtonElement).click()
    const searchInputAfterReset = container.querySelector('.latm-search-input') as HTMLInputElement
    searchInputAfterReset.value = 'segmented'
    searchInputAfterReset.dispatchEvent(new Event('input'))
      ; (container.querySelector('[data-latm-update-view-btn="true"]') as HTMLButtonElement).click()

    expect(ctx.store.settings.savedViews[0].filter.search).toBe('segmented')
    expect(container.querySelector('[data-latm-update-view-btn="true"]')).toBeNull()

      // Rename & Delete from Views dialog via row "..." context menu
      ; (container.querySelector('[data-latm-open-views="true"]') as HTMLButtonElement).click()
    const pop = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (pop.querySelector('[data-latm-view-row-menu="view-high"]') as HTMLButtonElement).click()
    const subPop = document.querySelector('[data-latm-mount="hub-subpopover"]')!
      ; (subPop.querySelector('[data-latm-ctx-rename-view="view-high"]') as HTMLButtonElement).click()
    const renameInput = pop.querySelector(
      '[data-latm-rename-view-input="view-high"]'
    ) as HTMLInputElement
    renameInput.value = 'Top Priority'
    renameInput.dispatchEvent(new Event('input'))
      ; (pop.querySelector('[data-latm-confirm-rename-view="view-high"]') as HTMLButtonElement).click()

    expect(ctx.store.settings.savedViews[0].name).toBe('Top Priority')
    expect(
      container.querySelector('[data-latm-saved-view="view-high"]')?.textContent
    ).toContain('Top Priority')

      // Delete active view via row "..." context menu
      ; (pop.querySelector('[data-latm-view-row-menu="view-high"]') as HTMLButtonElement).click()
    const subPop2 = document.querySelector('[data-latm-mount="hub-subpopover"]')!
      ; (subPop2.querySelector('[data-latm-ctx-delete-view="view-high"]') as HTMLButtonElement).click()
    expect(ctx.store.settings.savedViews).toEqual([])
    expect(state.activeViewId).toBeNull()
    expect(container.querySelector('[data-latm-saved-view="view-high"]')).toBeNull()
  })

  it('places Search, Filter, Display, and Settings icons in the top row adjacent to New Task and inflates search on click', () => {
    renderTasksHub(container, ctx, state)

    const topActions = container.querySelector('.latm-hub-topbar .latm-hub-actions')!
    expect(topActions).toBeTruthy()
    expect(topActions.querySelector('[data-latm-open-search="true"]')).toBeTruthy()
    expect(topActions.querySelector('[data-latm-open-filter="true"]')).toBeTruthy()
    expect(topActions.querySelector('[data-latm-open-display="true"]')).toBeTruthy()
    expect(topActions.querySelector('[data-latm-open-settings="true"]')).toBeTruthy()
    expect(topActions.querySelector('.latm-btn-primary')?.textContent).toContain('New Task')

    // Search starts collapsed as an icon and inflates on click
    expect(container.querySelector('.latm-topbar-search')).toBeNull()
    const searchBtn = topActions.querySelector('[data-latm-open-search="true"]') as HTMLButtonElement
    searchBtn.click()
    const inflatedBox = topActions.querySelector('.latm-topbar-search')
    const input = inflatedBox?.querySelector('.latm-search-input') as HTMLInputElement
    expect(inflatedBox).toBeTruthy()
    expect(input).toBeTruthy()

    // Typing filters tasks, clear button resets & collapses back to icon
    input.value = 'segmented'
    input.dispatchEvent(new Event('input'))
    expect(
      Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)
    ).toEqual(['Build top segmented bar'])

    const clearBtn = inflatedBox!.querySelector(
      '[data-latm-clear-search="true"]'
    ) as HTMLButtonElement
    clearBtn.click()
    expect(state.filter.search).toBe('')
    expect(container.querySelector('.latm-topbar-search')).toBeNull()
    expect(topActions.querySelector('[data-latm-open-search="true"]')).toBeTruthy()

      // Escape also collapses inflated search
      ; (topActions.querySelector('[data-latm-open-search="true"]') as HTMLButtonElement).click()
    const input2 = topActions.querySelector('.latm-search-input') as HTMLInputElement
    input2.value = 'todo'
    input2.dispatchEvent(new Event('input'))
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(state.filter.search).toBe('')
    expect(container.querySelector('.latm-topbar-search')).toBeNull()

      // Active filter updates badge on topbar Filter icon button
      ; (topActions.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
    const filterPop = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (filterPop.querySelector('[data-latm-filter-group="active"]') as HTMLButtonElement).click()
    const badge = topActions.querySelector(
      '[data-latm-open-filter="true"] .latm-icon-action-badge'
    ) as HTMLElement
    expect(badge.textContent).toBe('1')
    expect(badge.style.display).toBe('inline-flex')
  })

  it('always shows separator and inline "+ Save View" without counter, and supports right-click rename/delete on view tabs', () => {
    renderTasksHub(container, ctx, state)

    // Separator and "+ Save View" (no counter, no bookmark icon) are present even with 0 saved views
    const divider = container.querySelector('.latm-hub-subbar-tasks .latm-preset-divider')
    expect(divider).toBeTruthy()
    const inlineSave = container.querySelector(
      '[data-latm-inline-save-view="true"]'
    ) as HTMLButtonElement
    expect(inlineSave).toBeTruthy()
    expect(inlineSave.textContent?.trim()).toBe('Save View')
    expect(inlineSave.querySelector('.latm-preset-count')).toBeNull()
    expect(inlineSave.querySelector('svg')).toBeTruthy()

    // Seed two saved views
    ctx.store.updateGraphState({
      savedViews: [
        {
          id: 'view-one',
          name: 'Sprint One',
          preset: 'active',
          viewMode: 'list' as const,
          showSubtasks: true,
          showClosedSubtasks: false,
          filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'status' },
        },
        {
          id: 'view-two',
          name: 'Sprint Two',
          preset: 'backlog',
          viewMode: 'list' as const,
          showSubtasks: true,
          showClosedSubtasks: false,
          filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'status' },
        },
      ],
    })
    renderTasksHub(container, ctx, state)
      ; (container.querySelector('[data-latm-saved-view="view-one"]') as HTMLButtonElement).click()
    expect(state.activeViewId).toBe('view-one')

    // Right-click view-one -> opens context menu with Rename and Delete
    const tabOne = container.querySelector('[data-latm-saved-view="view-one"]') as HTMLButtonElement
    tabOne.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50 }))
    const ctxMenu = document.querySelector('[data-latm-mount="hub-popover"].latm-view-context-menu')!
    expect(ctxMenu).toBeTruthy()
    expect(ctxMenu.querySelector('[data-latm-ctx-rename-view="view-one"]')).toBeTruthy()
    expect(ctxMenu.querySelector('[data-latm-ctx-delete-view="view-one"]')).toBeTruthy()

      // Rename validation: empty and duplicate rejected
      ; (ctxMenu.querySelector('[data-latm-ctx-rename-view="view-one"]') as HTMLButtonElement).click()
    const renameInput = ctxMenu.querySelector(
      '[data-latm-ctx-rename-input="view-one"]'
    ) as HTMLInputElement
    const confirmRename = ctxMenu.querySelector(
      '[data-latm-ctx-confirm-rename="view-one"]'
    ) as HTMLButtonElement

    renameInput.value = '   '
    renameInput.dispatchEvent(new Event('input'))
    confirmRename.click()
    expect(
      ctxMenu.querySelector('[data-latm-ctx-rename-error="view-one"]')?.textContent
    ).toContain('cannot be empty')

    renameInput.value = 'sprint two'
    renameInput.dispatchEvent(new Event('input'))
    confirmRename.click()
    expect(
      ctxMenu.querySelector('[data-latm-ctx-rename-error="view-one"]')?.textContent
    ).toContain('already exists')

    // Valid rename persists and closes context menu
    renameInput.value = 'Renamed Sprint'
    renameInput.dispatchEvent(new Event('input'))
    confirmRename.click()
    expect(ctx.store.settings.savedViews.find((v) => v.id === 'view-one')?.name).toBe('Renamed Sprint')
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
    expect(
      container.querySelector('[data-latm-saved-view="view-one"]')?.textContent
    ).toContain('Renamed Sprint')

    // Right-click view-one -> Delete removes view and clears activeViewId
    const tabOneUpdated = container.querySelector(
      '[data-latm-saved-view="view-one"]'
    ) as HTMLButtonElement
    tabOneUpdated.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    const ctxMenu2 = document.querySelector('[data-latm-mount="hub-popover"].latm-view-context-menu')!
      ; (ctxMenu2.querySelector('[data-latm-ctx-delete-view="view-one"]') as HTMLButtonElement).click()
    expect(ctx.store.settings.savedViews.map((v) => v.id)).toEqual(['view-two'])
    expect(state.activeViewId).toBeNull()
    expect(container.querySelector('[data-latm-saved-view="view-one"]')).toBeNull()
  })

  it('renders Notion-style "N more..." overflow, promotes active overflowed views to last slot, truncates long names to keep >= 3 views, and supports search + context menu in the more dialog', async () => {
    const manyViews = Array.from({ length: 10 }, (_, idx) => ({
      id: `v-${idx + 1}`,
      name: idx === 9 ? 'View 10 With A Very Long Descriptive Title' : `View ${idx + 1}`,
      preset: 'active' as const,
      viewMode: 'list' as const,
      showSubtasks: true,
      showClosedSubtasks: false,
      filter: createDefaultFilterState(DEFAULT_SETTINGS),
    }))
    ctx.store.updateGraphState({
      savedViews: manyViews,
    })

    // Mock clientWidth / offsetWidth before renderTasksHub so syncLayout sees 400px
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    const origOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains('latm-custom-views-shell') ? 420 : 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() {
        const el = this as HTMLElement
        if (el.hasAttribute('data-latm-saved-view')) {
          return el.getAttribute('data-latm-saved-view') === 'v-10' ? 95 : 75
        }
        if (el.hasAttribute('data-latm-inline-save-view')) return 88
        if (el.hasAttribute('data-latm-views-more')) return 78
        return 0
      },
    })

    try {
      renderTasksHub(container, ctx, state)

      const visibleTabIds = () =>
        Array.from(container.querySelectorAll('[data-latm-saved-view]')).map((el) =>
          el.getAttribute('data-latm-saved-view')
        )

      expect(visibleTabIds()).toEqual(['v-1', 'v-2', 'v-3'])
      const moreBtn = container.querySelector('[data-latm-views-more="true"]') as HTMLButtonElement
      expect(moreBtn).toBeTruthy()
      expect(moreBtn.textContent).toBe('7 more...')

      // Open "7 more..." dialog -> search for View 10 and select it
      moreBtn.click()
      const pop = document.querySelector('[data-latm-mount="hub-popover"]')!
      expect(pop).toBeTruthy()
      const searchInput = pop.querySelector('[data-latm-view-search-input="true"]') as HTMLInputElement
      expect(searchInput).toBeTruthy()

      searchInput.value = 'View 10'
      searchInput.dispatchEvent(new Event('input'))
      const rows = pop.querySelectorAll('[data-latm-view-row]')
      expect(rows).toHaveLength(1)
      expect(rows[0].getAttribute('data-latm-view-row')).toBe('v-10')

        // Select View 10 -> closes dialog, promotes View 10 to last visible tab slot, marks active, and truncates long name only
        ; (pop.querySelector('[data-latm-select-view="v-10"]') as HTMLButtonElement).click()
      expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
      expect(state.activeViewId).toBe('v-10')
      expect(visibleTabIds()).toEqual(['v-1', 'v-2', 'v-10'])
      const v1Tab = container.querySelector('[data-latm-saved-view="v-1"]') as HTMLButtonElement
      expect(v1Tab.querySelector('.latm-saved-view-label')?.textContent).toBe('View 1')
      const v10Tab = container.querySelector('[data-latm-saved-view="v-10"]') as HTMLButtonElement
      expect(v10Tab.classList.contains('latm-preset-tab-active')).toBe(true)
      expect(v10Tab.querySelector('.latm-saved-view-label')?.textContent).toBe(
        'View 10 With A Very…'
      )
      expect(v10Tab.style.maxWidth).toBe('')
      expect(STYLES).toMatch(/\.latm-saved-view-tab\s*\{[^}]*flex:\s*0 0 auto;/s)
      expect(container.querySelector('[data-latm-views-more="true"]')?.textContent).toBe('7 more...')

        // Re-open "7 more..." -> interact with "..." context menu on View 4 to rename and then delete
        ; (container.querySelector('[data-latm-views-more="true"]') as HTMLButtonElement).click()
      const pop2 = document.querySelector('[data-latm-mount="hub-popover"]')!
        ; (pop2.querySelector('[data-latm-view-row-menu="v-4"]') as HTMLButtonElement).click()
      const subPop = document.querySelector('[data-latm-mount="hub-subpopover"]')!
      expect(subPop).toBeTruthy()
        ; (subPop.querySelector('[data-latm-ctx-rename-view="v-4"]') as HTMLButtonElement).click()

      const rInput = pop2.querySelector('[data-latm-rename-view-input="v-4"]') as HTMLInputElement
      rInput.value = 'View Four Renamed'
      rInput.dispatchEvent(new Event('input'))
        ; (pop2.querySelector('[data-latm-confirm-rename-view="v-4"]') as HTMLButtonElement).click()
      expect(ctx.store.settings.savedViews.find((v) => v.id === 'v-4')?.name).toBe(
        'View Four Renamed'
      )

        ; (pop2.querySelector('[data-latm-view-row-menu="v-4"]') as HTMLButtonElement).click()
      const subPop2 = document.querySelector('[data-latm-mount="hub-subpopover"]')!
        ; (subPop2.querySelector('[data-latm-ctx-duplicate-view="v-4"]') as HTMLButtonElement).click()
      const duplicatedV4 = ctx.store.settings.savedViews.find(
        (v) => v.name === 'View Four Renamed (1)'
      )
      expect(duplicatedV4).toBeTruthy()
      expect(state.activeViewId).toBe(duplicatedV4!.id)
      expect(pop2.querySelector(`[data-latm-view-row="${duplicatedV4!.id}"]`)).toBeTruthy()
      expect(container.querySelector('[data-latm-views-more="true"]')?.textContent).toBe('8 more...')

        ; (pop2.querySelector('[data-latm-view-row-menu="v-4"]') as HTMLButtonElement).click()
      const subPop3 = document.querySelector('[data-latm-mount="hub-subpopover"]')!
        ; (subPop3.querySelector('[data-latm-ctx-delete-view="v-4"]') as HTMLButtonElement).click()
      expect(ctx.store.settings.savedViews.some((v) => v.id === 'v-4')).toBe(false)
      expect(container.querySelector('[data-latm-views-more="true"]')?.textContent).toBe('7 more...')
    } finally {
      if (origClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth)
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
      }
      if (origOffsetWidth) {
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetWidth)
      } else {
        delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth
      }
    }
  })

  it('keeps 6 short saved views collapsed to 4 full views + "2 more..." regardless of which visible tab is active', () => {
    const names = ['sdfadsf', 'COW', 'COW (1)', 'COW (2)', 'COW (3)', 'COW (4)']
    ctx.store.updateGraphState({
      savedViews: names.map((name, idx) => ({
        id: `sv-${idx + 1}`,
        name,
        preset: 'active' as const,
        viewMode: 'list' as const,
        showSubtasks: true,
        showClosedSubtasks: false,
        filter: createDefaultFilterState(DEFAULT_SETTINGS),
      })),
    })

    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    const origOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).classList.contains('latm-custom-views-shell') ? 540 : 0
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get() {
        const el = this as HTMLElement
        if (el.hasAttribute('data-latm-saved-view')) return 92
        if (el.hasAttribute('data-latm-inline-save-view')) return 88
        if (el.hasAttribute('data-latm-views-more')) return 78
        return 0
      },
    })

    try {
      state.activeViewId = 'sv-3'
      renderTasksHub(container, ctx, state)
      expect(
        Array.from(container.querySelectorAll('.latm-saved-view-label')).map((el) => el.textContent)
      ).toEqual(['sdfadsf', 'COW', 'COW (1)', 'COW (2)'])
      expect(container.querySelector('[data-latm-views-more="true"]')?.textContent).toBe('2 more...')

        // Switching active tab to COW must still show 4 untruncated views + "2 more..."
        ; (container.querySelector('[data-latm-saved-view="sv-2"]') as HTMLButtonElement).click()
      expect(state.activeViewId).toBe('sv-2')
      expect(
        Array.from(container.querySelectorAll('.latm-saved-view-label')).map((el) => el.textContent)
      ).toEqual(['sdfadsf', 'COW', 'COW (1)', 'COW (2)'])
      expect(container.querySelector('[data-latm-views-more="true"]')?.textContent).toBe('2 more...')
    } finally {
      if (origClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth)
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
      }
      if (origOffsetWidth) {
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetWidth)
      } else {
        delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth
      }
    }
  })

  it('left-clicking an already-selected saved view opens rename/delete menu and hides filter strip when no filters/sort are active', () => {
    ctx.store.updateGraphState({
      savedViews: [
        {
          id: 'view-plain',
          name: 'Clean View',
          preset: 'active',
          viewMode: 'list' as const,
          showSubtasks: true,
          showClosedSubtasks: false,
          filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'status' },
        },
        {
          id: 'view-sorted',
          name: 'Sorted View',
          preset: 'active',
          viewMode: 'list' as const,
          showSubtasks: true,
          showClosedSubtasks: false,
          filter: {
            ...createDefaultFilterState(DEFAULT_SETTINGS),
            groupBy: 'status',
            sortBy: 'priority',
            sortDir: 'asc',
          },
        },
      ],
    })

    renderTasksHub(container, ctx, state)

    // 1. Click inactive view -> activates it, no "View: ..." row shown, strip stays hidden
    const plainTab = container.querySelector('[data-latm-saved-view="view-plain"]') as HTMLButtonElement
    plainTab.click()
    expect(state.activeViewId).toBe('view-plain')
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
    expect(container.querySelector('[data-latm-active-view-badge="true"]')).toBeNull()
    const strip1 = container.querySelector('.latm-hub-filters-strip') as HTMLElement
    expect(strip1.style.display).toBe('none')

    // 2. Left-click already-selected view -> inflates rename/duplicate/delete dialog
    const activePlainTab = container.querySelector(
      '[data-latm-saved-view="view-plain"]'
    ) as HTMLButtonElement
    activePlainTab.click()
    const ctxMenu = document.querySelector('[data-latm-mount="hub-popover"].latm-view-context-menu')!
    expect(ctxMenu).toBeTruthy()
    expect(ctxMenu.querySelector('[data-latm-ctx-rename-view="view-plain"]')).toBeTruthy()
    expect(ctxMenu.querySelector('[data-latm-ctx-duplicate-view="view-plain"]')).toBeTruthy()
    expect(ctxMenu.querySelector('[data-latm-ctx-delete-view="view-plain"]')).toBeTruthy()

    // Clicking active tab again closes it
    activePlainTab.click()
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()

      // Left-click active view -> Duplicate creates "Clean View (1)" and activates it
      ; (container.querySelector('[data-latm-saved-view="view-plain"]') as HTMLButtonElement).click()
    const dupMenu = document.querySelector('[data-latm-mount="hub-popover"].latm-view-context-menu')!
      ; (dupMenu.querySelector('[data-latm-ctx-duplicate-view="view-plain"]') as HTMLButtonElement).click()
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
    const dupTaskView = ctx.store.settings.savedViews.find((v) => v.name === 'Clean View (1)')
    expect(dupTaskView).toBeTruthy()
    expect(state.activeViewId).toBe(dupTaskView!.id)
    expect(
      container
        .querySelector(`[data-latm-saved-view="${dupTaskView!.id}"]`)
        ?.classList.contains('latm-preset-tab-active')
    ).toBe(true)

      // 3. Selecting view with active sort shows filter/sort strip WITHOUT "View: Sorted View" badge
      ; (container.querySelector('[data-latm-saved-view="view-sorted"]') as HTMLButtonElement).click()
    const strip2 = container.querySelector('.latm-hub-filters-strip') as HTMLElement
    expect(strip2.style.display).toBe('flex')
    expect(strip2.textContent).toContain('Sort: Priority ↑')
    expect(strip2.textContent).not.toContain('View:')
    expect(container.querySelector('[data-latm-active-view-badge="true"]')).toBeNull()
  })

  it('supports saved views, filtering, sorting, left-click rename/delete, and dirty tracking on the Projects pane', () => {
    renderTasksHub(container, ctx, state)

    const projectsTab = container.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement
    projectsTab.click()

      // Filter projects by Status Group = closed on All preset, and sort by Name desc
      ; (container.querySelector('[data-latm-project-preset="all"]') as HTMLButtonElement).click()
      ; (container.querySelector('[data-latm-proj-view="grid"]') as HTMLButtonElement).click()

      ; (container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
    const dispPop = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (dispPop.querySelector('[data-latm-sort-opt="name"]') as HTMLButtonElement).click()
      ; (dispPop.querySelector('[data-latm-sort-dir="desc"]') as HTMLButtonElement).click()
    closeActiveHubPopover()

      ; (container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
    const filterPop = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (filterPop.querySelector('[data-latm-filter-group="active"]') as HTMLButtonElement).click()
    closeActiveHubPopover()

    // Save project view
    const saveViewBtn = container.querySelector('[data-latm-save-view-btn="true"]') as HTMLButtonElement
    expect(saveViewBtn).toBeTruthy()
    saveViewBtn.click()
    const savePop = document.querySelector('[data-latm-mount="hub-popover"]')!
    const nameInput = savePop.querySelector('[data-latm-view-name-input="true"]') as HTMLInputElement
    nameInput.value = 'Active Reverse Grid'
    nameInput.dispatchEvent(new Event('input'))
      ; (savePop.querySelector('[data-latm-confirm-save-view="true"]') as HTMLButtonElement).click()

    expect(ctx.store.settings.projectSavedViews).toHaveLength(1)
    const saved = ctx.store.settings.projectSavedViews[0]
    expect(saved.name).toBe('Active Reverse Grid')
    expect(saved.preset).toBe('all')
    expect(saved.viewMode).toBe('grid')
    expect(saved.filter.sortBy).toBe('name')
    expect(saved.filter.sortDir).toBe('desc')
    expect(saved.filter.statusGroups).toEqual(['active'])
    expect(state.activeProjectViewId).toBe(saved.id)

    // No "View: ..." badge in filter strip; sort + filter chips present; cards ordered descending
    expect(container.querySelector('[data-latm-active-view-badge="true"]')).toBeNull()
    expect(container.querySelector('.latm-hub-filters-strip')?.textContent).toContain('Sort: Name ↓')
    expect(
      Array.from(container.querySelectorAll('.latm-proj-card-title')).map((el) => el.textContent)
    ).toEqual(['Upcoming Initiative', 'Linear Redesign'])

      // Switching to built-in project tab clears activeProjectViewId and filters
      ; (container.querySelector('[data-latm-project-preset="backlog"]') as HTMLButtonElement).click()
    expect(state.activeProjectViewId).toBeNull()
    expect(
      Array.from(container.querySelectorAll('.latm-proj-card-title')).map((el) => el.textContent)
    ).toEqual(['Someday Idea'])

      // Clicking saved project view restores Grid + filters + sort
      ; (container.querySelector(`[data-latm-saved-view="${saved.id}"]`) as HTMLButtonElement).click()
    expect(state.activeProjectViewId).toBe(saved.id)
    expect(state.projectViewMode).toBe('grid')
    expect(
      Array.from(container.querySelectorAll('.latm-proj-card-title')).map((el) => el.textContent)
    ).toEqual(['Upcoming Initiative', 'Linear Redesign'])

      // Switching layout to List marks view dirty -> Reset restores Grid
      ; (container.querySelector('[data-latm-proj-view="list"]') as HTMLButtonElement).click()
    expect(container.querySelector('[data-latm-update-view-btn="true"]')).toBeTruthy()
      ; (container.querySelector('[data-latm-reset-view-btn="true"]') as HTMLButtonElement).click()
    expect(state.projectViewMode).toBe('grid')
    expect(container.querySelector('[data-latm-update-view-btn="true"]')).toBeNull()

      // Left-clicking already-active project view opens rename/delete context menu
      ; (container.querySelector(`[data-latm-saved-view="${saved.id}"]`) as HTMLButtonElement).click()
    const ctxMenu = document.querySelector('[data-latm-mount="hub-popover"].latm-view-context-menu')!
    expect(ctxMenu).toBeTruthy()
      ; (ctxMenu.querySelector(`[data-latm-ctx-rename-view="${saved.id}"]`) as HTMLButtonElement).click()
    const rInput = ctxMenu.querySelector(
      `[data-latm-ctx-rename-input="${saved.id}"]`
    ) as HTMLInputElement
    rInput.value = 'Renamed Project View'
    rInput.dispatchEvent(new Event('input'))
      ; (ctxMenu.querySelector(`[data-latm-ctx-confirm-rename="${saved.id}"]`) as HTMLButtonElement).click()

    expect(ctx.store.settings.projectSavedViews[0].name).toBe('Renamed Project View')
    expect(
      container.querySelector(`[data-latm-saved-view="${saved.id}"]`)?.textContent
    ).toContain('Renamed Project View')

      // Left-clicking active project view -> Duplicate creates "Renamed Project View (1)" and activates it
      ; (container.querySelector(`[data-latm-saved-view="${saved.id}"]`) as HTMLButtonElement).click()
    const ctxMenuDup = document.querySelector('[data-latm-mount="hub-popover"].latm-view-context-menu')!
    expect(ctxMenuDup.querySelector(`[data-latm-ctx-duplicate-view="${saved.id}"]`)).toBeTruthy()
      ; (ctxMenuDup.querySelector(`[data-latm-ctx-duplicate-view="${saved.id}"]`) as HTMLButtonElement).click()
    const dupProjView = ctx.store.settings.projectSavedViews.find(
      (v) => v.name === 'Renamed Project View (1)'
    )
    expect(dupProjView).toBeTruthy()
    expect(state.activeProjectViewId).toBe(dupProjView!.id)
    expect(dupProjView!.viewMode).toBe('grid')

      // Right-clicking non-active original view tab -> Delete removes original view while keeping duplicate active
      ; (container.querySelector(`[data-latm-saved-view="${saved.id}"]`) as HTMLButtonElement).dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      )
    const ctxMenu2 = document.querySelector('[data-latm-mount="hub-popover"].latm-view-context-menu')!
      ; (ctxMenu2.querySelector(`[data-latm-ctx-delete-view="${saved.id}"]`) as HTMLButtonElement).click()
    expect(ctx.store.settings.projectSavedViews.map((v) => v.id)).toEqual([dupProjView!.id])
    expect(state.activeProjectViewId).toBe(dupProjView!.id)
  })

  it('edits task title inline when clicking anywhere in the title area, opens via hover Open button, and preserves [[Page]] links and property clicks', async () => {
    const richTask = makeTask(5, 'Review [[Architecture Doc]] before launch', {
      status: 'TODO',
    })
    const tasks = [...ctx.store.getAllTasks(), richTask]
    ctx.store.getAllTasks = () => tasks
    ctx.store.tasksByLower.set(richTask.lowerName, richTask)
    const renameSpy = vi.fn().mockResolvedValue({
      renamed: true,
      newPageName: 'Tasks/(T-5) Ship updated architecture',
    })
    ctx.mutations.renameEntity = renameSpy

    renderTasksHub(container, ctx, state)

    const targetRow = Array.from(container.querySelectorAll('.latm-task-row')).find((el) =>
      el.textContent?.includes('T-5')
    ) as HTMLElement
    expect(targetRow).toBeTruthy()

    const titleArea = targetRow.querySelector('[data-latm-row-title-area="T-5"]') as HTMLElement
    const openBtn = targetRow.querySelector('[data-latm-row-open="T-5"]') as HTMLButtonElement
    const pageLink = targetRow.querySelector('.latm-title-page-link') as HTMLElement
    const checkbox = targetRow.querySelector('[data-latm-row-select="T-5"]') as HTMLInputElement
    const statusBtn = targetRow.querySelector('.latm-pill-status-btn') as HTMLButtonElement
    expect(titleArea).toBeTruthy()
    expect(openBtn).toBeTruthy()
    expect(openBtn.textContent).toBe('Open')
    expect(pageLink.textContent).toBe('Architecture Doc')

    // 1. Clicking [[Page]] inside the task title opens that page without entering edit mode
    pageLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(openPageSpy).toHaveBeenCalledTimes(1)
    expect(openPageSpy).toHaveBeenLastCalledWith('Architecture Doc', false)
    expect(targetRow.querySelector('[data-latm-row-title-input="T-5"]')).toBeNull()

    pageLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(openPageSpy).toHaveBeenCalledTimes(2)
    expect(openPageSpy).toHaveBeenLastCalledWith('Architecture Doc', true)

    // 2. Clicking the hover "Open" button opens the task detail page (and Shift+Click opens right sidebar)
    openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(openPageSpy).toHaveBeenCalledTimes(3)
    expect(openPageSpy).toHaveBeenLastCalledWith(richTask.originalName, false)

    openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(openPageSpy).toHaveBeenCalledTimes(4)
    expect(openPageSpy).toHaveBeenLastCalledWith(richTask.originalName, true)
    expect(targetRow.querySelector('[data-latm-row-title-input="T-5"]')).toBeNull()

    // 3. Clicking interactable properties or checkbox does not open task or enter inline edit mode
    statusBtn.click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    checkbox.click()
    expect(openPageSpy).toHaveBeenCalledTimes(4)
    expect(targetRow.querySelector('[data-latm-row-title-input="T-5"]')).toBeNull()
    checkbox.click()

    // 4. Clicking trailing empty area of the title area opens inline input; Escape cancels
    titleArea.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    const input1 = targetRow.querySelector('[data-latm-row-title-input="T-5"]') as HTMLInputElement
    expect(input1).toBeTruthy()
    expect(input1.value).toBe('Review [[Architecture Doc]] before launch')
    expect(targetRow.classList.contains('latm-row-editing')).toBe(true)

    input1.value = 'Canceled edit'
    input1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(renameSpy).not.toHaveBeenCalled()
    expect(targetRow.querySelector('[data-latm-row-title-input="T-5"]')).toBeNull()
    expect(targetRow.classList.contains('latm-row-editing')).toBe(false)

    // 5. Clicking the title text opens inline input; Enter commits rename
    const titleSpan = targetRow.querySelector('.latm-task-row-title') as HTMLElement
    titleSpan.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    const input2 = targetRow.querySelector('[data-latm-row-title-input="T-5"]') as HTMLInputElement
    expect(input2).toBeTruthy()
    input2.value = 'Ship updated architecture'
    input2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await Promise.resolve()
    await Promise.resolve()

    expect(renameSpy).toHaveBeenCalledWith(richTask.originalName, 'Ship updated architecture')
    expect(targetRow.querySelector('.latm-task-row-title')?.textContent).toBe('Ship updated architecture')
  })

  it('edits project title inline when clicking anywhere in the title area on the Projects tab and opens via hover Open button', async () => {
    const richProj = makeProject(5, 'Ship [[API v2]] Platform', { status: 'In Progress' })
    const projs = [...ctx.store.getAllProjects(), richProj]
    ctx.store.getAllProjects = () => projs
    ctx.store.projectsByLower.set(richProj.lowerName, richProj)
    const renameSpy = vi.fn().mockResolvedValue({
      renamed: true,
      newPageName: 'Projects/(P-5) Ship API v3 Platform',
    })
    ctx.mutations.renameEntity = renameSpy

    renderTasksHub(container, ctx, state)
      ; (container.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement).click()

    const projRow = Array.from(container.querySelectorAll('.latm-proj-row')).find((el) =>
      el.textContent?.includes('P-5')
    ) as HTMLElement
    expect(projRow).toBeTruthy()

    const titleArea = projRow.querySelector('[data-latm-row-title-area="P-5"]') as HTMLElement
    const openBtn = projRow.querySelector('[data-latm-row-open="P-5"]') as HTMLButtonElement
    const pageLink = projRow.querySelector('.latm-title-page-link') as HTMLElement
    const statusPill = projRow.querySelector('.latm-proj-status-pill') as HTMLButtonElement
    expect(titleArea).toBeTruthy()
    expect(openBtn).toBeTruthy()
    expect(openBtn.textContent).toBe('Open')

    // 1. Clicking [[Page]] inside project title opens that page instead of editing
    pageLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(openPageSpy).toHaveBeenCalledTimes(1)
    expect(openPageSpy).toHaveBeenLastCalledWith('API v2', false)
    expect(projRow.querySelector('[data-latm-row-title-input="P-5"]')).toBeNull()

    // 2. Clicking Open button opens the project detail page (and Shift+Click opens right sidebar)
    openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(openPageSpy).toHaveBeenCalledTimes(2)
    expect(openPageSpy).toHaveBeenLastCalledWith(richProj.originalName, false)

    openBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(openPageSpy).toHaveBeenCalledTimes(3)
    expect(openPageSpy).toHaveBeenLastCalledWith(richProj.originalName, true)

    // 3. Clicking interactable property buttons does not open project or enter edit mode
    statusPill.click()
    expect(openPageSpy).toHaveBeenCalledTimes(3)
    expect(projRow.querySelector('[data-latm-row-title-input="P-5"]')).toBeNull()

    // 4. Clicking trailing empty area of project title cell enters inline edit; blur commits rename
    titleArea.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    const input = projRow.querySelector('[data-latm-row-title-input="P-5"]') as HTMLInputElement
    expect(input).toBeTruthy()
    expect(input.value).toBe('Ship [[API v2]] Platform')
    input.value = 'Ship API v3 Platform'
    input.dispatchEvent(new FocusEvent('blur'))
    await Promise.resolve()
    await Promise.resolve()

    expect(renameSpy).toHaveBeenCalledWith(richProj.originalName, 'Ship API v3 Platform')
    expect(projRow.querySelector('.latm-proj-title')?.textContent).toBe('Ship API v3 Platform')
  })

  it('list view dates control (U-67, RED-14): none while both are unset; one unset side carries the calendar', () => {
    const t1 = ctx.store.getTask('Tasks/(T-1) Build top segmented bar')!
    ctx.store.upsertLocalEntity({ ...t1, due: '2026-01-05', scheduled: null })
    renderTasksHub(container, ctx, state)

    const dateBtnFor = (ticket: string) =>
      container.querySelector(
        `[data-latm-task-ticket="${ticket}"] [data-latm-row-action="date"]`
      ) as HTMLButtonElement

    // RED-14: no dates control (nor its slot) on a row without dates.
    expect(dateBtnFor('T-4')).toBeNull()
    expect(container.querySelector('[data-latm-task-ticket="T-4"] [data-latm-row-prop="dates"]')).toBeNull()

    const populated = dateBtnFor('T-1')
    expect(populated.classList.contains('latm-row-date-btn')).toBe(true)
    expect(populated.classList.contains('latm-hover-reveal')).toBe(false)
    // The icon marks the empty Scheduled side only, not the whole control.
    expect(populated.querySelectorAll('svg')).toHaveLength(1)
    expect(populated.querySelector('[data-latm-date-side="first"] svg')).toBeTruthy()
    expect(populated.querySelector('[data-latm-date-side="first"]')!.textContent).toBe('—')
    expect(populated.querySelector('[data-latm-date-side="second"]')!.textContent).toContain('Jan 5')
    // No whole-control tooltip once a date is set: each half shows its own on hover.
    expect(populated.hasAttribute('title')).toBe(false)
    expect(populated.getAttribute('aria-label')).toMatch(/^Scheduled: — → Due: Jan 5/)
    expect(populated.querySelector('[data-latm-date-side="second"]')!.getAttribute('data-latm-date-label')).toBe('Due Date')

    // A click on the unset Scheduled side opens the dual picker there; elsewhere → Due.
    ;(populated.querySelector('[data-latm-date-side="first"]') as HTMLElement).click()
    const active = () => document.querySelector('.latm-dp-side-active')?.getAttribute('data-latm-date-side')
    expect(active()).toBe('first')
    // Both halves are one trigger: a second click dismisses the picker (T-21158).
    const second = populated.querySelector('[data-latm-date-side="second"]') as HTMLElement
    second.click()
    expect(active()).toBeUndefined()
    second.click()
    expect(active()).toBe('second')
  })

  it('clicking the assigned project pill opens the project dialog (like the Task page); unassigned List rows show no + Project ghost', () => {
    renderTasksHub(container, ctx, state)

    // Task T-1 has project P-1 ("Linear Redesign")
    const assignedRow = Array.from(container.querySelectorAll('.latm-task-row')).find((el) =>
      el.textContent?.includes('T-1')
    ) as HTMLElement
    expect(assignedRow).toBeTruthy()

    const projBtn = assignedRow.querySelector('.latm-row-proj-link') as HTMLButtonElement
    expect(projBtn).toBeTruthy()
    expect(projBtn.textContent).toBe('Linear Redesign')
    // No hover edit icon: the whole pill is the dialog trigger.
    expect(assignedRow.querySelector('.latm-row-proj-edit-btn')).toBeNull()

    // Clicking (Shift too) opens the project dialog without navigating.
    projBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }))
    expect(openPageSpy).not.toHaveBeenCalled()
    const picker = document.querySelector('[data-latm-mount="picker-popover"]') as HTMLElement
    expect(picker).toBeTruthy()
    expect(picker.getAttribute('aria-label')).toBe('Select project')

    // The dialog's → opens the project page.
    ;(picker.querySelector('[data-latm-prop-action="open"]') as HTMLElement).click()
    expect(openPageSpy).toHaveBeenLastCalledWith('Projects/(P-1) Linear Redesign', false)

    projBtn.click()
    const reopened = document.querySelector('[data-latm-mount="picker-popover"]') as HTMLElement
    const proj3Option = Array.from(reopened.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('Upcoming Initiative')
    ) as HTMLButtonElement
    expect(proj3Option).toBeTruthy()
    proj3Option.click()
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith('Tasks/(T-1) Build top segmented bar', {
      project: 'Projects/(P-3) Upcoming Initiative',
    })

    // RED-14: an unassigned List row shows no `+ Project` ghost (set it from the handle menu,
    // bulk bar, Table view or the Task page).
    state.preset = 'backlog'
    renderTasksHub(container, ctx, state)
    const unassignedRow = Array.from(container.querySelectorAll('.latm-task-row')).find((el) =>
      el.textContent?.includes('T-2')
    ) as HTMLElement
    expect(unassignedRow).toBeTruthy()
    expect(unassignedRow.querySelector('[data-latm-row-action="project-pick"]')).toBeNull()
    expect(unassignedRow.querySelector('.latm-row-ghost-btn')).toBeNull()
    expect(STYLES).not.toContain('latm-row-proj-edit-btn')
  })

  it('shows the project resolved status icon on task rows (List + Table) and in the Projects table status column', () => {
    const iconOf = (el: Element | null) => {
      const svg = el?.querySelector('svg[data-latm-icon]')
      return {
        icon: svg?.getAttribute('data-latm-icon') ?? null,
        color: svg?.querySelector('[stroke]')?.getAttribute('stroke') ?? null,
      }
    }
    const projLink = () =>
      container.querySelector('[data-latm-task-ticket="T-1"] .latm-row-proj-link') as HTMLButtonElement

    // List view: P-1 is "Active" -> circle-half, #3b82f6, no plain dot; label/tooltip unchanged.
    renderTasksHub(container, ctx, state)
    expect(iconOf(projLink())).toEqual({ icon: 'circle-half', color: '#3b82f6' })
    expect(projLink().querySelector('.latm-dot')).toBeNull()
    expect(projLink().textContent).toBe('Linear Redesign')
    expect(projLink().getAttribute('aria-label')).toBe('Project: P-1 Linear Redesign')

    // Table view: Project column badge shows the same icon.
    state.taskViewMode = 'table'
    renderTasksHub(container, ctx, state)
    const tableLink = container.querySelector(
      '[data-latm-task-ticket="T-1"] .latm-table-col-project .latm-row-proj-link'
    )
    expect(iconOf(tableLink)).toEqual({ icon: 'circle-half', color: '#3b82f6' })
    expect(tableLink?.querySelector('.latm-dot')).toBeNull()

    // Changing the project's status is reflected on the task row.
    ctx.store.getProject('Projects/(P-1) Linear Redesign')!.status = 'On Hold'
    renderTasksHub(container, ctx, state)
    expect(iconOf(projLink())).toEqual({ icon: 'pause-circle', color: '#f59e0b' })

    // Editing the status's icon/color in Settings is reflected too.
    ctx.store.updateGraphState(
      {
        projectStatuses: ctx.store.settings.projectStatuses.map((st) =>
          st.name === 'On Hold' ? { ...st, icon: 'hourglass', color: '#ef4444' } : st
        ),
      },
      { persist: false }
    )
    renderTasksHub(container, ctx, state)
    expect(iconOf(projLink())).toEqual({ icon: 'hourglass', color: '#ef4444' })

    // Projects pane Table view: the Status column pill uses the status icon, not a dot.
    state.activePane = 'projects'
    state.projectViewMode = 'table'
    renderTasksHub(container, ctx, state)
    const statusPill = container.querySelector(
      '[data-latm-project-ticket="P-3"] .latm-table-col-status .latm-proj-status-pill'
    )
    expect(iconOf(statusPill)).toEqual({ icon: 'circle', color: '#94a3b8' })
    expect(statusPill?.querySelector('.latm-dot')).toBeNull()
    expect(statusPill?.textContent).toBe('Planned')
  })

  it('renders entity labels as header-style pills (no dot) in Tasks List/Table and Projects List/Grid (U-48)', () => {
    const longLabel = 'an-extremely-long-label-name-for-narrow-columns'
    ctx.store.getTask('Tasks/(T-1) Build top segmented bar')!.labels = ['ux', 'bug', longLabel]
    ctx.store.getProject('Projects/(P-1) Linear Redesign')!.labels = ['design', 'q4', 'infra']
    ctx.store.updateGraphState({ labelColors: { UX: '#123456' } }, { persist: false })

    const pillsIn = (root: Element | null) =>
      Array.from(root?.querySelectorAll<HTMLElement>('[data-latm-label-pill]') ?? [])
    const expectPill = (pill: HTMLElement, label: string) => {
      expect(pill.classList.contains('latm-label-chip')).toBe(true)
      expect(pill.querySelector('.latm-dot')).toBeNull()
      expect(pill.title).toBe(label)
      expect(pill.querySelector('.latm-truncate')?.textContent).toBe(label)
      expect(pill.style.color).not.toBe('')
      expect(pill.style.backgroundColor).not.toBe('')
    }
    const taskRow = () => container.querySelector('[data-latm-task-ticket="T-1"]')
    const projRow = () => container.querySelector('[data-latm-project-ticket="P-1"]')

    // Tasks List: two pills, then "+1"; the case-insensitive color override applies.
    renderTasksHub(container, ctx, state)
    let pills = pillsIn(taskRow())
    expect(pills.map((p) => p.title)).toEqual(['ux', 'bug'])
    pills.forEach((p) => expectPill(p, p.title))
    expect(pills[0].style.color).toBe('rgb(18, 52, 86)')
    expect(pills[0].getAttribute('data-latm-row-action')).toBe('labels')
    // The "+1" badge is a button that opens the Labels dialog, naming the hidden label.
    const taskMore = taskRow()!.querySelector<HTMLButtonElement>('.latm-task-row-right [data-latm-labels-more]')!
    expect(taskMore.tagName).toBe('BUTTON')
    expect(taskMore.textContent).toBe('+1')
    expect(taskMore.title).toBe(longLabel)
    taskMore.click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()

    // A color change re-renders the pill in the new color.
    ctx.store.updateGraphState({ labelColors: { ux: '#22c55e' } }, { persist: false })
    renderTasksHub(container, ctx, state)
    expect(pillsIn(taskRow())[0].style.color).toBe('rgb(34, 197, 94)')

    // Tasks Table (U-53, List-view style): each label is its own pill button directly in the
    // cell, fitted to its fixed width (jsdom has no canvas, so widths come from the per-character
    // estimate): "ux" and "bug" fit whole, the long label is cut short as the last (shrinking)
    // pill, and nothing is left for "+N".
    state.taskViewMode = 'table'
    renderTasksHub(container, ctx, state)
    const cell = taskRow()!.querySelector<HTMLElement>('.latm-table-col-labels')!
    pills = pillsIn(cell)
    expect(pills.map((p) => p.tagName)).toEqual(['BUTTON', 'BUTTON', 'BUTTON'])
    expect(Array.from(cell.children)).toEqual(pills)
    pills.forEach((p) => expectPill(p, p.title))
    pills.forEach((p) => expect(p.getAttribute('data-latm-row-action')).toBe('labels'))
    expect(pills.map((p) => p.classList.contains('latm-label-pill-shrink'))).toEqual([false, false, true])
    expect(cell.querySelector('[data-latm-labels-more]')).toBeNull()
    pills[1].click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()

    // `Short`, `Long label name`, `QA` → (Short) (Long lab…) (+1); the "+1" pill opens the dialog.
    ctx.store.getTask('Tasks/(T-1) Build top segmented bar')!.labels = ['Short', 'Long label name', 'QA']
    renderTasksHub(container, ctx, state)
    const cell2 = taskRow()!.querySelector('.latm-table-col-labels')
    expect(pillsIn(cell2).map((p) => p.title)).toEqual(['Short', 'Long label name'])
    expect(cell2?.querySelector('.latm-label-pill-shrink')?.getAttribute('title')).toBe('Long label name')
    const tableMore = cell2!.querySelector<HTMLButtonElement>('[data-latm-labels-more]')!
    expect(tableMore.tagName).toBe('BUTTON')
    expect(tableMore.textContent).toBe('+1')
    expect(tableMore.title).toBe('QA')
    expect(tableMore.getAttribute('data-latm-row-action')).toBe('labels')
    tableMore.click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()
    // A task without labels keeps the empty-state dash, a padded cell button.
    const emptyCell = container.querySelector<HTMLButtonElement>(
      '[data-latm-task-ticket="T-4"] .latm-table-col-labels > .latm-proj-cell-btn'
    )!
    expect(emptyCell.textContent).toBe('—')
    expect(emptyCell.title).toBe('Add labels')
    expect(emptyCell.getAttribute('data-latm-row-action')).toBe('labels')

    // Projects List: two clickable pills + "+1"; clicking one opens the Labels dialog.
    state.activePane = 'projects'
    state.projectViewMode = 'list'
    renderTasksHub(container, ctx, state)
    pills = pillsIn(projRow())
    expect(pills.map((p) => p.title)).toEqual(['design', 'q4'])
    pills.forEach((p) => expectPill(p, p.title))
    const projMore = projRow()!.querySelector<HTMLButtonElement>('.latm-task-row-right [data-latm-labels-more]')!
    expect(projMore.tagName).toBe('BUTTON')
    expect(projMore.textContent).toBe('+1')
    expect(projMore.title).toBe('infra')
    projMore.click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()
    pills[0].click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()

    // Projects Table (U-53): the same labels cell as the Tasks Table (no colored dots): fitted
    // pill buttons, last one shrinking, "+N" pill, each click opens the Labels dialog, "—" when empty.
    ctx.store.getProject('Projects/(P-1) Linear Redesign')!.labels = ['Short', 'Long label name', 'QA']
    state.projectViewMode = 'table'
    renderTasksHub(container, ctx, state)
    const projCell = projRow()!.querySelector<HTMLElement>('.latm-table-col-labels')!
    expect(projCell.querySelector('.latm-label-dot-md')).toBeNull()
    pills = pillsIn(projCell)
    expect(pills.map((p) => p.tagName)).toEqual(['BUTTON', 'BUTTON'])
    pills.forEach((p) => expectPill(p, p.title))
    expect(projCell.querySelector('.latm-label-pill-shrink')?.getAttribute('title')).toBe('Long label name')
    const projTableMore = projCell.querySelector<HTMLButtonElement>('[data-latm-labels-more]')!
    expect(projTableMore.textContent).toBe('+1')
    for (const control of [pills[0], projTableMore]) {
      control.click()
      expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
      closeActivePicker()
    }
    ctx.store.getProject('Projects/(P-1) Linear Redesign')!.labels = []
    renderTasksHub(container, ctx, state)
    const emptyProjCell = projRow()!.querySelector<HTMLButtonElement>('.latm-table-col-labels > .latm-proj-cell-btn')!
    expect(emptyProjCell.textContent).toBe('—')
    expect(emptyProjCell.title).toBe('Add labels')
    emptyProjCell.click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()
    ctx.store.getProject('Projects/(P-1) Linear Redesign')!.labels = ['design', 'q4', 'infra']

    // Projects Grid: every label as a pill on the card.
    state.projectViewMode = 'grid'
    renderTasksHub(container, ctx, state)
    pills = pillsIn(projRow())
    expect(pills.map((p) => p.title)).toEqual(['design', 'q4', 'infra'])
    pills.forEach((p) => expectPill(p, p.title))
  })

  it('shows hover-only tag icon on unlabeled Tasks/Projects List rows and transitions to/from pills (T-21213)', () => {
    const task = ctx.store.getAllTasks().find((t) => t.ticketId === 'T-4')!
    task.labels = []
    const proj = ctx.store.getAllProjects().find((p) => p.ticketId === 'P-3')!
    proj.labels = []
    const taskRow = () => container.querySelector('[data-latm-task-ticket="T-4"]')!
    const projRow = () => container.querySelector('[data-latm-project-ticket="P-3"]')!

    // Tasks List: unlabeled row shows hover-reveal tag icon button opening Labels picker.
    state.activePane = 'tasks'
    state.taskViewMode = 'list'
    renderTasksHub(container, ctx, state)
    const taskEmptyBtn = taskRow().querySelector<HTMLButtonElement>('.latm-task-row-right [data-latm-labels-empty]')!
    expect(taskEmptyBtn).not.toBeNull()
    expect(taskEmptyBtn.classList.contains('latm-hover-reveal')).toBe(true)
    expect(taskEmptyBtn.getAttribute('aria-label')).toBe('Add labels')
    expect(taskEmptyBtn.getAttribute('data-latm-row-action')).toBe('labels')
    expect(taskEmptyBtn.querySelector('svg')).not.toBeNull()
    expect(taskRow().querySelector('[data-latm-label-pill]')).toBeNull()
    taskEmptyBtn.click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()

    // Adding a label transitions to always-visible pill without the empty-state button.
    task.labels = ['urgent']
    renderTasksHub(container, ctx, state)
    expect(taskRow().querySelector('[data-latm-labels-empty]')).toBeNull()
    const taskPill = taskRow().querySelector<HTMLButtonElement>('.latm-task-row-right [data-latm-label-pill="urgent"]')!
    expect(taskPill).not.toBeNull()
    expect(taskPill.classList.contains('latm-hover-reveal')).toBe(false)

    // Removing the last label reverts to the hover-only icon button.
    task.labels = []
    renderTasksHub(container, ctx, state)
    expect(taskRow().querySelector('[data-latm-label-pill]')).toBeNull()
    expect(taskRow().querySelector('[data-latm-labels-empty]')).not.toBeNull()

    // Projects List: unlabeled row shows hover-reveal tag icon button opening Labels picker.
    state.activePane = 'projects'
    state.projectViewMode = 'list'
    renderTasksHub(container, ctx, state)
    const projEmptyBtn = projRow().querySelector<HTMLButtonElement>('.latm-task-row-right [data-latm-labels-empty]')!
    expect(projEmptyBtn).not.toBeNull()
    expect(projEmptyBtn.classList.contains('latm-hover-reveal')).toBe(true)
    expect(projEmptyBtn.getAttribute('aria-label')).toBe('Add labels')
    expect(projEmptyBtn.querySelector('svg')).not.toBeNull()
    expect(projRow().querySelector('[data-latm-label-pill]')).toBeNull()
    projEmptyBtn.click()
    expect(document.querySelector('.latm-labels-popover')).not.toBeNull()
    closeActivePicker()

    // Populated Projects List row shows always-visible pill without the empty-state button.
    proj.labels = ['roadmap']
    renderTasksHub(container, ctx, state)
    expect(projRow().querySelector('[data-latm-labels-empty]')).toBeNull()
    const projPill = projRow().querySelector<HTMLButtonElement>('.latm-task-row-right [data-latm-label-pill="roadmap"]')!
    expect(projPill).not.toBeNull()
    expect(projPill.classList.contains('latm-hover-reveal')).toBe(false)

    // Removing the last label reverts Projects List row to the hover-only icon button.
    proj.labels = []
    renderTasksHub(container, ctx, state)
    expect(projRow().querySelector('[data-latm-label-pill]')).toBeNull()
    expect(projRow().querySelector('[data-latm-labels-empty]')).not.toBeNull()
  })

  it('toggles (inflates and deflates) Filter and Display popovers when clicking their buttons repeatedly', async () => {
    renderTasksHub(container, ctx, state)

    const simulatePointerClick = (el: Element) => {
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }))
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    }

    const filterBtn = container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement
    const displayBtn = container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement
    expect(filterBtn.getAttribute('aria-expanded')).toBe('false')
    expect(displayBtn.getAttribute('aria-expanded')).toBe('false')

    // 1. Click Filter -> opens popover
    simulatePointerClick(filterBtn)
    await new Promise((r) => setTimeout(r, 0))
    expect(document.querySelector('[data-latm-mount="hub-popover"].latm-hub-filter-popover')).toBeTruthy()
    expect(filterBtn.getAttribute('aria-expanded')).toBe('true')

    // 2. Click Filter again (including inner icon) -> closes/deflates popover
    simulatePointerClick(filterBtn.querySelector('svg') ?? filterBtn)
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
    expect(filterBtn.getAttribute('aria-expanded')).toBe('false')

    // 3. Click Filter third time -> opens again, then clicking Display switches directly to Display
    simulatePointerClick(filterBtn)
    await new Promise((r) => setTimeout(r, 0))
    expect(document.querySelector('[data-latm-mount="hub-popover"].latm-hub-filter-popover')).toBeTruthy()

    simulatePointerClick(displayBtn)
    await new Promise((r) => setTimeout(r, 0))
    expect(document.querySelector('[data-latm-mount="hub-popover"].latm-hub-display-popover')).toBeTruthy()
    expect(filterBtn.getAttribute('aria-expanded')).toBe('false')
    expect(displayBtn.getAttribute('aria-expanded')).toBe('true')

    // 4. Click Display again -> closes/deflates Display popover
    simulatePointerClick(displayBtn.querySelector('svg') ?? displayBtn)
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
    expect(displayBtn.getAttribute('aria-expanded')).toBe('false')

    // 5. Projects pane Display button also toggles open and closed
    const projectsTab = container.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement
    projectsTab.click()
    const projDisplayBtn = container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement
    expect(projDisplayBtn.getAttribute('aria-expanded')).toBe('false')

    simulatePointerClick(projDisplayBtn)
    await new Promise((r) => setTimeout(r, 0))
    expect(document.querySelector('[data-latm-mount="hub-popover"].latm-hub-display-popover')).toBeTruthy()
    expect(projDisplayBtn.getAttribute('aria-expanded')).toBe('true')

    simulatePointerClick(projDisplayBtn)
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBeNull()
    expect(projDisplayBtn.getAttribute('aria-expanded')).toBe('false')
  })

  it('offsets expanded subtasks further to the right than parent tasks on the Tasks Hub homepage', () => {
    const parent = makeTask(10, 'Parent task', { status: 'TODO' })
    const child = makeTask(11, 'Child task', {
      status: 'TODO',
      parentTask: parent.originalName,
    })
    const grandchild = makeTask(12, 'Grandchild task', {
      status: 'TODO',
      parentTask: child.originalName,
    })

    for (const item of [parent, child, grandchild]) {
      ctx.store.getAllTasks().push(item)
      ctx.store.tasksByLower.set(item.lowerName, item)
    }
    state.expandedSubtasks.add(parent.lowerName)
    state.expandedSubtasks.add(child.lowerName)

    renderTasksHub(container, ctx, state)

    const rows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    const parentRow = rows.find((el) => el.textContent?.includes('Parent task'))!
    const childRow = rows.find((el) => el.textContent?.includes('Child task'))!
    const grandchildRow = rows.find((el) => el.textContent?.includes('Grandchild task'))!

    expect(parentRow).toBeTruthy()
    expect(childRow).toBeTruthy()
    expect(grandchildRow).toBeTruthy()

    // Parent row has no inline depth indent; child and grandchild are progressively offset past parent's leading controls
    expect(parentRow.getAttribute('data-latm-subtask-depth')).toBeNull()
    expect(childRow.getAttribute('data-latm-subtask-depth')).toBe('1')
    expect(grandchildRow.getAttribute('data-latm-subtask-depth')).toBe('2')

    const childPad = parseInt(childRow.style.paddingLeft, 10)
    const grandchildPad = parseInt(grandchildRow.style.paddingLeft, 10)
    expect(childPad).toBe(41)
    expect(grandchildPad).toBe(66)
    expect(grandchildPad).toBeGreaterThan(childPad)
    expect(childRow.classList.contains('latm-task-row-subtask')).toBe(true)
    expect(grandchildRow.classList.contains('latm-task-row-subtask')).toBe(true)
    expect(childRow.querySelector('[data-latm-row-select="T-11"]')).toBeTruthy()
    expect(childRow.querySelector('[data-latm-drag-handle="T-11"]')).toBeTruthy()
    expect(childRow.querySelector('[data-latm-subtask-toggle="T-11"]')).toBeTruthy()
    expect(grandchildRow.querySelector('[data-latm-subtask-toggle="T-12"]')).toBeTruthy()
  })

  it('preserves hierarchy across status tabs: mismatched parents and children both show, Closed rows de-emphasized', () => {
    const parent = makeTask(20, 'Finished parent', { status: 'Complete' })
    const child = makeTask(21, 'Active child', {
      status: 'In Progress',
      parentTask: parent.originalName,
    })
    const doneSibling = makeTask(22, 'Done sibling', {
      status: 'Complete',
      parentTask: parent.originalName,
    })
    const backlogGrandchild = makeTask(23, 'Backlog grandchild', {
      status: 'Backlog',
      parentTask: child.originalName,
    })
    for (const item of [parent, child, doneSibling, backlogGrandchild]) {
      ctx.store.getAllTasks().push(item)
      ctx.store.tasksByLower.set(item.lowerName, item)
    }
    state.expandedSubtasks.add(child.lowerName)

    renderTasksHub(container, ctx, state)

    const rowFor = (ticket: string) =>
      container.querySelector(`.latm-task-row[data-latm-task-ticket="${ticket}"]`) as HTMLElement | null
    const parentRow = rowFor('T-20')!
    const childRow = rowFor('T-21')!
    const grandchildRow = rowFor('T-23')!
    expect(parentRow).toBeTruthy()
    expect(childRow).toBeTruthy()
    // Backlog descendant of an Active match is shown on the Active tab
    expect(grandchildRow).toBeTruthy()
    // Closed sub-tasks are hidden by default
    expect(rowFor('T-22')).toBeNull()

    // Mismatched parent is a normal, interactive row; only its Closed status de-emphasizes it
    expect(parentRow.classList.contains('latm-task-row-context')).toBe(false)
    expect(parentRow.classList.contains('latm-task-row-closed')).toBe(true)
    expect(childRow.classList.contains('latm-task-row-closed')).toBe(false)
    expect(parentRow.querySelector('[data-latm-drag-handle="T-20"]')).toBeTruthy()
    const parentToggle = parentRow.querySelector('[data-latm-subtask-toggle="T-20"]') as HTMLButtonElement
    expect(parentToggle.getAttribute('aria-expanded')).toBe('true')

    // Hierarchy and order are preserved
    const rows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    expect(rows.indexOf(childRow)).toBe(rows.indexOf(parentRow) + 1)
    expect(rows.indexOf(grandchildRow)).toBe(rows.indexOf(childRow) + 1)
    expect(childRow.getAttribute('data-latm-subtask-depth')).toBe('1')
    expect(grandchildRow.getAttribute('data-latm-subtask-depth')).toBe('2')

    // Parent is grouped with its matching child; count reflects direct matches only
    const group = parentRow.closest('.latm-group') as HTMLElement
    expect(group.querySelector('.latm-group-label')?.textContent).toBe('In Progress')
    expect(group.querySelector('.latm-group-count')?.textContent).toBe('2')
    expect(
      Array.from(container.querySelectorAll('.latm-group-label')).map((el) => el.textContent)
    ).not.toContain('Complete')

      // Backlog tab shows the same family via the Backlog grandchild
      ; (container.querySelector('[data-latm-preset="backlog"]') as HTMLButtonElement).click()
    expect(rowFor('T-20')).toBeTruthy()
    expect(rowFor('T-21')).toBeTruthy()
    expect(rowFor('T-23')).toBeTruthy()
    expect(rowFor('T-22')).toBeNull()

    // Closed tab always shows Closed sub-tasks (the parent matches here, so it follows the user's expand toggle)
    state.expandedSubtasks.add(parent.lowerName)
      ; (container.querySelector('[data-latm-preset="closed"]') as HTMLButtonElement).click()
    expect(rowFor('T-20')).toBeTruthy()
    expect(rowFor('T-22')).toBeTruthy()
  })

  it('toggles and persists "Show Closed sub-tasks" from Display options', () => {
    const parent = makeTask(30, 'Open parent', { status: 'In Progress' })
    const closedChild = makeTask(31, 'Closed child', {
      status: 'Complete',
      parentTask: parent.originalName,
    })
    for (const item of [parent, closedChild]) {
      ctx.store.getAllTasks().push(item)
      ctx.store.tasksByLower.set(item.lowerName, item)
    }
    state.expandedSubtasks.add(parent.lowerName)
    renderTasksHub(container, ctx, state)

    const closedRow = () => container.querySelector('.latm-task-row[data-latm-task-ticket="T-31"]')
    expect(closedRow()).toBeNull()

      ; (container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
    const toggle = document.body.querySelector(
      '[data-latm-show-closed-subtasks="true"]'
    ) as HTMLInputElement
    expect(toggle).toBeTruthy()
    expect(toggle.checked).toBe(false)
    toggle.checked = true
    toggle.dispatchEvent(new Event('change'))

    expect(state.showClosedSubtasks).toBe(true)
    expect(closedRow()).toBeTruthy()
    expect(closedRow()!.classList.contains('latm-task-row-closed')).toBe(true)
  })

  it('keeps an ancestor failing explicit filters as a read-only context row', () => {
    const parent = makeTask(40, 'Unrelated parent', { status: 'In Progress' })
    const child = makeTask(41, 'Needle child', {
      status: 'In Progress',
      parentTask: parent.originalName,
    })
    for (const item of [parent, child]) {
      ctx.store.getAllTasks().push(item)
      ctx.store.tasksByLower.set(item.lowerName, item)
    }
    state.filter.search = 'needle'
    renderTasksHub(container, ctx, state)

    const parentRow = container.querySelector('.latm-task-row[data-latm-task-ticket="T-40"]') as HTMLElement
    const childRow = container.querySelector('.latm-task-row[data-latm-task-ticket="T-41"]') as HTMLElement
    expect(parentRow.classList.contains('latm-task-row-context')).toBe(true)
    expect(parentRow.querySelector('[data-latm-drag-handle="T-40"]')).toBeNull()
    expect((parentRow.querySelector('[data-latm-row-select="T-40"]') as HTMLInputElement).disabled).toBe(true)
    expect(container.querySelector('[data-latm-add-subtask-for="T-40"]')).toBeNull()
      ; (parentRow.querySelector('.latm-row-title-area') as HTMLElement).click()
    expect(parentRow.querySelector('.latm-row-title-input')).toBeNull()
    expect(childRow.getAttribute('data-latm-subtask-depth')).toBe('1')
    expect(childRow.querySelector('[data-latm-drag-handle="T-41"]')).toBeTruthy()
  })

  it('omits Custom (Manual) from sort list, reflects active sort in Display Options, and reverts to manual on cancel', () => {
    state.filter.groupBy = 'none'
    renderTasksHub(container, ctx, state)

    // Default manual order uses priority/id fallback: T-1 (High) before T-4 (None)
    expect(
      Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)
    ).toEqual(['Build top segmented bar', 'Todo active task'])

    const getDisplayBtn = () =>
      container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement
    const getDisplayDot = () =>
      container.querySelector('[data-latm-display-sort-indicator="true"]') as HTMLElement

    // By default no sort is selected and Display Options has no active sort indicator
    expect(getDisplayBtn().classList.contains('latm-hub-icon-action-active')).toBe(false)
    expect(getDisplayDot().style.display).toBe('none')

    getDisplayBtn().click()

    // "Custom (Manual)" is removed from the sort list and no option is active
    expect(document.body.querySelector('[data-latm-sort-opt="custom"]')).toBeNull()
    expect(document.body.textContent).not.toContain('Custom (Manual)')
    expect(document.body.querySelectorAll('.latm-sort-item-active')).toHaveLength(0)

    // Select Name sort -> Ascending ('Build top segmented bar', 'Todo active task'), then Descending
    const nameSortBtn = document.body.querySelector('[data-latm-sort-opt="name"]') as HTMLButtonElement
    expect(nameSortBtn).toBeTruthy()
    nameSortBtn.click()

    expect(getDisplayBtn().classList.contains('latm-hub-icon-action-active')).toBe(true)
    expect(getDisplayDot().style.display).toBe('inline-block')
    expect(
      document.body.querySelector('[data-latm-sort-opt="name"]')?.classList.contains('latm-sort-item-active')
    ).toBe(true)

    const descBtn = document.body.querySelector('[data-latm-sort-dir="desc"]') as HTMLButtonElement
    expect(descBtn).toBeTruthy()
    descBtn.click()

    expect(
      Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)
    ).toEqual(['Todo active task', 'Build top segmented bar'])
    expect(ctx.store.settings.viewSorts['preset:active']).toMatchObject({
      sortBy: 'name',
      sortDir: 'desc',
    })

      // 1) Re-clicking the active sort option cancels and reverts to default
      ; (document.body.querySelector('[data-latm-sort-opt="name"]') as HTMLButtonElement).click()
    expect(state.filter.sortBy).toBe('custom')
    expect(ctx.store.settings.viewSorts['preset:active']).toBeUndefined()
    expect(document.body.querySelectorAll('.latm-sort-item-active')).toHaveLength(0)
    expect(getDisplayBtn().classList.contains('latm-hub-icon-action-active')).toBe(false)
    expect(getDisplayDot().style.display).toBe('none')

      // 2) Selecting ID sort and clicking "Remove sort" reverts to default
      ; (document.body.querySelector('[data-latm-sort-opt="id"]') as HTMLButtonElement).click()
    expect(state.filter.sortBy).toBe('id')
    expect(getDisplayBtn().classList.contains('latm-hub-icon-action-active')).toBe(true)
      ; (document.body.querySelector('[data-latm-remove-sort-btn="true"]') as HTMLButtonElement).click()
    expect(state.filter.sortBy).toBe('custom')
    expect(ctx.store.settings.viewSorts['preset:active']).toBeUndefined()
    expect(getDisplayBtn().classList.contains('latm-hub-icon-action-active')).toBe(false)

      // 3) Selecting ID sort and clicking Sort chip remove button reverts to default
      ; (document.body.querySelector('[data-latm-sort-opt="id"]') as HTMLButtonElement).click()
    getDisplayBtn().click() // close popover
    const sortChipRm = container.querySelector(
      '.latm-filter-chip button[aria-label*="Sort:"]'
    ) as HTMLButtonElement
    expect(sortChipRm).toBeTruthy()
    sortChipRm.click()
    expect(state.filter.sortBy).toBe('custom')
    expect(ctx.store.settings.viewSorts['preset:active']).toBeUndefined()
    expect(getDisplayBtn().classList.contains('latm-hub-icon-action-active')).toBe(false)

    // 4) Selecting ID sort and clicking "Clear" in chips strip also clears the sort
    getDisplayBtn().click()
      ; (document.body.querySelector('[data-latm-sort-opt="id"]') as HTMLButtonElement).click()
    getDisplayBtn().click() // close popover
    const clearBtn = container.querySelector('.latm-clear-filters-btn') as HTMLButtonElement
    expect(clearBtn).toBeTruthy()
    clearBtn.click()
    expect(state.filter.sortBy).toBe('custom')
    expect(ctx.store.settings.viewSorts['preset:active']).toBeUndefined()
    expect(getDisplayBtn().classList.contains('latm-hub-icon-action-active')).toBe(false)
  })

  it('sorts Project header tasks from the Display popover without touching the graph state (RED-5, T-21283)', () => {
    // Saved expanded (RED-12 `tasksExpanded`), so the Display button shows.
    const proj = { ...ctx.store.getAllProjects()[0], tasksExpanded: true }
    const projContainer = document.createElement('div')
    document.body.appendChild(projContainer)
    const viewSorts = JSON.stringify(ctx.store.settings.viewSorts)

    renderProjectHeader(projContainer, ctx, proj, { expandedSubtasks: new Set<string>() })
    const displayBtn = projContainer.querySelector('[data-latm-tasks-display-btn]') as HTMLButtonElement
    displayBtn.click()
    expect(document.body.querySelector('[data-latm-sort-opt="custom"]')).toBeNull()
    expect(document.body.querySelectorAll('.latm-sort-item-active')).toHaveLength(0)

      ; (document.body.querySelector('[data-latm-sort-opt="name"]') as HTMLButtonElement).click()
    expect(document.body.querySelector('.latm-sort-item-active')?.getAttribute('data-latm-sort-opt')).toBe('name')

      // Clicking the active option again removes the sort; the popover stays open.
      ; (document.body.querySelector('[data-latm-sort-opt="name"]') as HTMLButtonElement).click()
    expect(document.body.querySelectorAll('.latm-sort-item-active')).toHaveLength(0)
    expect(document.body.querySelector('[data-latm-mount="tasks-display-popover"]')).not.toBeNull()
    expect(JSON.stringify(ctx.store.settings.viewSorts)).toBe(viewSorts)

    projContainer.remove()
  })

  it('reorders tasks via pointer drag-and-drop, handles Remove Sort prompt, Escape cancel, multi-select, and keyboard reorder', () => {
    state.filter.groupBy = 'none'
    state.filter.sortBy = 'id'
    state.filter.sortDir = 'desc'
    renderTasksHub(container, ctx, state)

    // Initial ID desc: T-4 then T-1
    const rows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    expect(rows.map((r) => r.getAttribute('data-latm-task-ticket'))).toEqual(['T-4', 'T-1'])
    const groupEl = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(groupEl, 0, 80)
    mockRect(rows[0], 0, 40)
    mockRect(rows[1], 40, 40)

    // Pointer drag T-4 handle down past T-1 midpoint (clientY 70)
    const handle0 = rows[0].querySelector('[data-latm-drag-handle="T-4"]') as HTMLButtonElement
    expect(handle0).toBeTruthy()
    handle0.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 20, pointerId: 1 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 70, pointerId: 1 }))
    expect(document.documentElement.classList.contains('latm-dragging-active')).toBe(true)
    expect(container.querySelector('[data-latm-grouped-list]')?.getAttribute('data-drop')).toBe('true')
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 70, pointerId: 1 }))
    expect(document.documentElement.classList.contains('latm-dragging-active')).toBe(false)

    const modal = document.body.querySelector('[data-latm-modal="remove-sort"]') as HTMLElement
    expect(modal).toBeTruthy()
    expect(modal.textContent).toContain('Would you like to remove sorting?')

      // Clicking "Don't remove" preserves sort
      ; (modal.querySelector('[data-latm-remove-sort-cancel="true"]') as HTMLButtonElement).click()
    expect(state.filter.sortBy).toBe('id')
    expect(document.body.querySelector('[data-latm-modal="remove-sort"]')).toBeNull()

    // Drag again and click "Remove" -> reverts to manual order, unhighlights Display button, materializes order, selects dragged task
    const rowsAgain = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    const groupAgain = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(groupAgain, 0, 80)
    mockRect(rowsAgain[0], 0, 40)
    mockRect(rowsAgain[1], 40, 40)
    const handleAgain = rowsAgain[0].querySelector('[data-latm-drag-handle="T-4"]') as HTMLButtonElement
    handleAgain.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 20, pointerId: 2 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 70, pointerId: 2 }))
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 70, pointerId: 2 }))

    const confirmBtn = document.body.querySelector(
      '[data-latm-remove-sort-confirm="true"]'
    ) as HTMLButtonElement
    const unsubscribe = applyOrdersInMemory(ctx, () => renderTasksHub(container, ctx, state))
    confirmBtn.click()

    // Removing the sort persists only `{ sortBy: 'custom', sortDir: 'asc' }` (the default,
    // so the preset key disappears); no task is ranked yet, so the global custom order's
    // fallback (priority) shows T-1 before T-4.
    expect(state.filter.sortBy).toBe('custom')
    expect(ctx.store.settings.viewSorts['preset:active']).toBeUndefined()
    expect(ctx.mutations.updateTaskOrders).not.toHaveBeenCalled()
    expect(rowTickets(container)).toEqual(['T-1', 'T-4'])
    expect(
      container
        .querySelector('[data-latm-open-display="true"]')
        ?.classList.contains('latm-hub-icon-action-active')
    ).toBe(false)
    const t4Checkbox = container.querySelector(
      '[data-latm-row-select="T-4"]'
    ) as HTMLInputElement
    expect(t4Checkbox.checked).toBe(true)

    // Escape mid-drag cancels cleanly without writing any order
    const rowsEsc = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    const groupEsc = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(groupEsc, 0, 80)
    mockRect(rowsEsc[0], 0, 40)
    mockRect(rowsEsc[1], 40, 40)
    const handleEsc = rowsEsc[0].querySelector('[data-latm-drag-handle="T-1"]') as HTMLButtonElement
    handleEsc.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 20, pointerId: 3 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 70, pointerId: 3 }))
    expect(document.documentElement.classList.contains('latm-dragging-active')).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.documentElement.classList.contains('latm-dragging-active')).toBe(false)
    expect(ctx.mutations.updateTaskOrders).not.toHaveBeenCalled()

    // Now dragging T-1 after T-4 in manual mode reorders without a modal. T-4 is unranked
    // and above the drop point, so it is ranked too (else it would fall below ranked T-1).
    const customRows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    const customGroup = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(customGroup, 0, 80)
    mockRect(customRows[0], 0, 40)
    mockRect(customRows[1], 40, 40)
    const customHandle = customRows[0].querySelector(
      '[data-latm-drag-handle="T-1"]'
    ) as HTMLButtonElement
    customHandle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 20, pointerId: 4 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 70, pointerId: 4 }))
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 70, pointerId: 4 }))

    expect(document.body.querySelector('[data-latm-modal="remove-sort"]')).toBeNull()
    expect(orderedCalls(ctx)).toEqual([['T-4', 'T-1']])
    expect(rowTickets(container)).toEqual(['T-4', 'T-1'])
    expect(ctx.store.settings.viewSorts['preset:active']).toBeUndefined()

    // Keyboard grab-move-drop: Space on T-4 handle -> ArrowDown -> Space drops at index 1
    const kbdHandle = container.querySelector('[data-latm-drag-handle="T-4"]') as HTMLButtonElement
    kbdHandle.focus()
    kbdHandle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(kbdHandle.getAttribute('aria-pressed')).toBe('true')
    kbdHandle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))

    expect(orderedCalls(ctx)).toEqual([['T-4', 'T-1'], ['T-4']])
    expect(rowTickets(container)).toEqual(['T-1', 'T-4'])
    const movedHandle = container.querySelector('[data-latm-drag-handle="T-4"]') as HTMLButtonElement
    expect(document.activeElement).toBe(movedHandle)
    expect(movedHandle.getAttribute('aria-pressed')).toBe('true')
    movedHandle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(movedHandle.getAttribute('aria-pressed')).toBe('false')
    unsubscribe()
  })

  it('allows cross-group pointer drag while sorted without removing sort, and updates both order and group in manual mode', async () => {
    state.filter.groupBy = 'status'
    state.filter.sortBy = 'name'
    renderTasksHub(container, ctx, state)

    const t1Row = container.querySelector('[data-latm-task-ticket="T-1"]') as HTMLElement
    const t4Row = container.querySelector('[data-latm-task-ticket="T-4"]') as HTMLElement
    const inProgGroup = container.querySelector('[data-latm-group-key="status:In Progress"]') as HTMLElement
    const todoGroup = container.querySelector('[data-latm-group-key="status:TODO"]') as HTMLElement
    mockRect(inProgGroup, 0, 80)
    mockRect(t1Row, 30, 40)
    mockRect(todoGroup, 100, 80)
    mockRect(t4Row, 130, 40)

    const t1Handle = t1Row.querySelector('[data-latm-drag-handle="T-1"]') as HTMLButtonElement
    t1Handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 50, pointerId: 5 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 165, pointerId: 5 }))
    expect(todoGroup.classList.contains('latm-group-drop-active')).toBe(true)
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 165, pointerId: 5 }))

    expect(document.body.querySelector('[data-latm-modal="remove-sort"]')).toBeNull()
    expect(state.filter.sortBy).toBe('name')
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith('Tasks/(T-1) Build top segmented bar', {
      status: 'TODO',
    })

    // In manual mode, cross-group drag writes the moved task's order block and its group property
    state.filter.sortBy = 'custom'
    renderTasksHub(container, ctx, state)
    const t1Row2 = container.querySelector('[data-latm-task-ticket="T-1"]') as HTMLElement
    const t4Row2 = container.querySelector('[data-latm-task-ticket="T-4"]') as HTMLElement
    const inProgGroup2 = container.querySelector('[data-latm-group-key="status:In Progress"]') as HTMLElement
    const todoGroup2 = container.querySelector('[data-latm-group-key="status:TODO"]') as HTMLElement
    mockRect(inProgGroup2, 0, 80)
    mockRect(t1Row2, 30, 40)
    mockRect(todoGroup2, 100, 80)
    mockRect(t4Row2, 130, 40)

    const t1Handle2 = t1Row2.querySelector('[data-latm-drag-handle="T-1"]') as HTMLButtonElement
    t1Handle2.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 50, pointerId: 6 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 135, pointerId: 6 }))
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 135, pointerId: 6 }))

    // Group property first, then the rank (sequential, never concurrent page writes).
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => expect(orderedCalls(ctx)).toEqual([['T-1']]))
    expect(ctx.store.settings.viewSorts['preset:active']).toBeUndefined()
  })

  it('reorders multiple selected tasks together in manual mode via pointer drag', () => {
    state.preset = 'all'
    state.filter.groupBy = 'none'
    renderTasksHub(container, ctx, state)
    const unsubscribe = applyOrdersInMemory(ctx, () => renderTasksHub(container, ctx, state))

    // Initial manual order in All with nothing ranked: ticket order only (never priority/status)
    const initialRows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    expect(initialRows.map((r) => r.getAttribute('data-latm-task-ticket'))).toEqual([
      'T-1',
      'T-2',
      'T-3',
      'T-4',
    ])

      // Select T-1 and T-2, then drag T-1 handle past T-4
      ; (container.querySelector('[data-latm-row-select="T-1"]') as HTMLInputElement).click()
      ; (container.querySelector('[data-latm-row-select="T-2"]') as HTMLInputElement).click()

    const groupEl = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(groupEl, 0, 160)
    mockRect(initialRows[0], 0, 40)
    mockRect(initialRows[1], 40, 40)
    mockRect(initialRows[2], 80, 40)
    mockRect(initialRows[3], 120, 40)

    const t1Handle = initialRows[0].querySelector('[data-latm-drag-handle="T-1"]') as HTMLButtonElement
    t1Handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 20, pointerId: 7 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 150, pointerId: 7 }))

    // All selected items remain visible on the table at 30% opacity (non-interactive) while lifted copies float freely
    expect(initialRows[0].classList.contains('latm-drag-source')).toBe(true)
    expect(initialRows[1].classList.contains('latm-drag-source')).toBe(true)
    expect(initialRows[1].classList.contains('latm-drag-source-secondary')).toBe(false)
    expect(initialRows[2].classList.contains('latm-drag-source')).toBe(false)
    const dragOverlay = document.body.querySelector('[data-latm-mount="drag-overlay"]') as HTMLElement
    expect(dragOverlay).toBeTruthy()
    expect(dragOverlay.style.translate).toBe('0px 130px')
    expect(dragOverlay.querySelectorAll('.latm-drag-ghost').length).toBe(2)

    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 150, pointerId: 7 }))
    expect(document.body.querySelector('[data-latm-mount="drag-overlay"]')).toBeNull()

    // Dropped after the unranked T-4: the unranked rows above the drop point (T-3, T-4) are
    // seeded with the moved pair so no other row moves; nothing is written to [[Tasks]].
    expect(orderedCalls(ctx)).toEqual([['T-3', 'T-4', 'T-1', 'T-2']])
    expect(ctx.store.settings.viewSorts['preset:all']).toBeUndefined()
    expect(rowTickets(container)).toEqual(['T-3', 'T-4', 'T-1', 'T-2'])
    unsubscribe()
  })

  it('animates all selected rows back cleanly on Escape cancel and styles drag overlay transparently with thicker drop indicator', () => {
    state.preset = 'all'
    state.filter.groupBy = 'none'
    renderTasksHub(container, ctx, state)

    const rows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
      ; (container.querySelector('[data-latm-row-select="T-1"]') as HTMLInputElement).click()
      ; (container.querySelector('[data-latm-row-select="T-3"]') as HTMLInputElement).click()

    const groupEl = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(groupEl, 0, 160)
    mockRect(rows[0], 0, 40)
    mockRect(rows[1], 40, 40)
    mockRect(rows[2], 80, 40)
    mockRect(rows[3], 120, 40)

    const t1Handle = rows[0].querySelector('[data-latm-drag-handle="T-1"]') as HTMLButtonElement
    t1Handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 20, pointerId: 17 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 650, clientY: 125, pointerId: 17 }))

    expect(rows[0].classList.contains('latm-drag-source')).toBe(true)
    expect(rows[2].classList.contains('latm-drag-source')).toBe(true)
    expect(rows[1].classList.contains('latm-drag-source')).toBe(false)
    const overlay = document.body.querySelector('[data-latm-mount="drag-overlay"]') as HTMLElement
    expect(overlay).toBeTruthy()
    expect(overlay.style.translate).toBe('640px 105px')
    expect(overlay.querySelectorAll('.latm-drag-ghost').length).toBe(2)
    expect(container.querySelector('.latm-grouped-list')?.getAttribute('data-drop')).toBe('true')

    const animSpy = vi.fn(() => ({ onfinish: null, oncancel: null }))
    overlay.animate = animSpy as unknown as HTMLElement['animate']

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(rows[0].classList.contains('latm-drag-source')).toBe(false)
    expect(rows[2].classList.contains('latm-drag-source')).toBe(false)
    expect(animSpy).toHaveBeenCalledWith(
      [{ translate: '640px 105px' }, { translate: '0px 0px' }],
      expect.objectContaining({ duration: 150 })
    )

    // Drag animation renders source rows at 30% opacity, floats transparent clones outside table shells, and uses thicker drop indicator
    expect(STYLES).toMatch(
      /\.latm-drag-source\s*\{[^}]*opacity:\s*0\.3;\s*pointer-events:\s*none;/s
    )
    expect(STYLES).toMatch(
      /\.latm-dragging-active \.latm-hub-shell\s*\{[^}]*overflow:\s*visible;/s
    )
    expect(STYLES).toMatch(
      /\.latm-drag-ghost[^{]*\.latm-drag-ghost\.latm-task-row-selected[^{]*\{[^}]*background:\s*transparent\s*!important;/s
    )
    expect(STYLES).toMatch(/\.latm-drop-indicator\s*\{[^}]*height:\s*4px;/s)
    expect(STYLES).toMatch(/\.latm-drop-indicator::before\s*\{[^}]*width:\s*10px;\s*height:\s*10px;/s)
    // S6.4: no document-wide universal selector while dragging, no inherited drop vars.
    expect(STYLES).not.toMatch(/\.latm-dragging-active \*/)
    expect(STYLES).not.toMatch(/--latm-drop-[xyw]/)
  })

  it('positions a body-mounted drop indicator without touching list custom properties, and batches cross-group drops', () => {
    state.filter.groupBy = 'status'
    state.filter.sortBy = 'name'
    renderTasksHub(container, ctx, state)

    const t1Row = container.querySelector('[data-latm-task-ticket="T-1"]') as HTMLElement
    const t4Row = container.querySelector('[data-latm-task-ticket="T-4"]') as HTMLElement
    const inProgGroup = container.querySelector('[data-latm-group-key="status:In Progress"]') as HTMLElement
    const todoGroup = container.querySelector('[data-latm-group-key="status:TODO"]') as HTMLElement
    mockRect(inProgGroup, 0, 80)
    mockRect(t1Row, 30, 40)
    mockRect(todoGroup, 100, 80)
    mockRect(t4Row, 130, 40)

    const list = container.querySelector('.latm-grouped-list') as HTMLElement
    const t1Handle = t1Row.querySelector('[data-latm-drag-handle="T-1"]') as HTMLButtonElement
    t1Handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 50, pointerId: 31 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 135, pointerId: 31 }))

    const indicator = document.body.querySelector('[data-latm-mount="drag-drop-indicator"]') as HTMLElement
    expect(indicator).toBeTruthy()
    expect(indicator.hidden).toBe(false)
    expect(indicator.style.transform).toBe('translate3d(12px, 130px, 0)')
    expect(indicator.style.width).toBe('476px')
    expect(list.getAttribute('style') ?? '').not.toContain('--latm-drop')
    expect(todoGroup.classList.contains('latm-group-drop-active')).toBe(true)
    expect(inProgGroup.classList.contains('latm-group-drop-active')).toBe(false)

    const batchSpy = vi.mocked(ctx.store.batch)
    batchSpy.mockClear()
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 135, pointerId: 31 }))
    expect(document.body.querySelector('[data-latm-mount="drag-drop-indicator"]')).toBeNull()
    expect(todoGroup.classList.contains('latm-group-drop-active')).toBe(false)
    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith('Tasks/(T-1) Build top segmented bar', {
      status: 'TODO',
    })
  })

  it('hit-tests pointer drags with elementFromPoint, reading only the hovered row rect', () => {
    const many = Array.from({ length: 8 }, (_, i) => makeTask(i + 1, `Hit task ${i + 1}`, { status: 'TODO' }))
    const hitCtx = createMockUiContext({ store: createMockStore({ tasks: many, projects: [] }) })
    state.preset = 'all'
    state.filter.groupBy = 'none'
    state.filter.sortBy = 'custom'
    renderTasksHub(container, hitCtx, state)

    const rows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    const groupEl = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(groupEl, 0, 320)
    rows.forEach((r, i) => mockRect(r, i * 40, 40))
    const fromPoint = vi.fn(() => rows[2].querySelector('.latm-task-title, span') ?? rows[2])
    Object.defineProperty(document, 'elementFromPoint', { value: fromPoint, configurable: true })
    try {
      const handle = rows[7].querySelector('[data-latm-drag-handle]') as HTMLButtonElement
      handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 300, pointerId: 33 }))
      document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 82, pointerId: 33 }))

      expect(fromPoint).toHaveBeenCalledWith(10, 82)
      for (const [i, r] of rows.entries()) {
        if (i === 2 || i === 7) continue // hovered row, and the dragged row's ghost
        expect(vi.mocked(r.getBoundingClientRect)).not.toHaveBeenCalled()
      }
      const indicator = document.body.querySelector('[data-latm-mount="drag-drop-indicator"]') as HTMLElement
      expect(indicator.style.transform).toBe('translate3d(12px, 80px, 0)')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    } finally {
      delete (document as { elementFromPoint?: unknown }).elementFromPoint
    }
  })

  it('caps the drag ghost at 5 row clones plus a "+N more" pill while still moving every selected task', () => {
    const many = Array.from({ length: 8 }, (_, i) => makeTask(i + 1, `Bulk task ${i + 1}`, { status: 'TODO' }))
    const bulkStore = createMockStore({ tasks: many, projects: [] })
    const bulkCtx = createMockUiContext({ store: bulkStore })
    state.preset = 'all'
    state.filter.groupBy = 'none'
    state.filter.sortBy = 'custom'
    renderTasksHub(container, bulkCtx, state)

    const rows = Array.from(container.querySelectorAll('.latm-task-row')) as HTMLElement[]
    expect(rows).toHaveLength(8)
    const groupEl = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(groupEl, 0, 320)
    rows.forEach((r, i) => mockRect(r, i * 40, 40))
    for (const r of rows.slice(0, 7)) {
      ; (r.querySelector('[data-latm-row-select]') as HTMLInputElement).click()
    }

    const handle = rows[0].querySelector('[data-latm-drag-handle]') as HTMLButtonElement
    handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 10, clientY: 20, pointerId: 32 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 10, clientY: 310, pointerId: 32 }))

    const overlay = document.body.querySelector('[data-latm-mount="drag-overlay"]') as HTMLElement
    expect(overlay.querySelectorAll('.latm-drag-ghost')).toHaveLength(5)
    expect(overlay.querySelector('.latm-drag-ghost-more')?.textContent).toBe('+2 more')

    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 10, clientY: 310, pointerId: 32 }))
    const [order] = orderedCalls(bulkCtx)
    expect(order.slice(-7)).toEqual(['T-1', 'T-2', 'T-3', 'T-4', 'T-5', 'T-6', 'T-7'])
  })

  it.each(['tasks', 'projects'] as const)(
    'dismisses the %s bulk bar after Clone even when the Hub re-renders while cloning (U-19)',
    async (pane) => {
      state.filter.groupBy = 'none'
      if (pane === 'projects') {
        state.activePane = 'projects'
        state.projectPreset = 'all'
      }
      renderTasksHub(container, ctx, state)
      const bulkBar = () => container.querySelector('[data-latm-bulk-bar="true"]')
      const rowSelector = pane === 'tasks' ? '[data-latm-row-select]' : '[data-latm-project-select]'
      const [chkA, chkB] = Array.from(container.querySelectorAll(rowSelector)) as HTMLInputElement[]
      chkA.click()
      chkB.click()
      expect(bulkBar()?.textContent).toContain('2 selected')

      // Creating the clones notifies the store, which re-renders the Hub mid-operation and
      // replaces the selection controller the Clone button was bound to.
      const clone = pane === 'tasks' ? ctx.mutations.bulkCloneTasks : ctx.mutations.bulkCloneProjects
      vi.mocked(clone).mockImplementation(async () => {
        renderTasksHub(container, ctx, state)
        return []
      })
      ;(bulkBar()!.querySelector('[data-latm-bulk-action="clone"]') as HTMLButtonElement).click()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()

      expect(clone).toHaveBeenCalledTimes(1)
      expect(bulkBar()).toBeNull()
      expect(container.querySelector('.latm-has-selection')).toBeNull()

      // Selecting again still works and Escape dismisses it.
      ;(container.querySelector(rowSelector) as HTMLInputElement).click()
      expect(bulkBar()?.textContent).toContain('1 selected')
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(bulkBar()).toBeNull()
    }
  )

  it('supports checkbox multi-select, Shift+Click range, group select-all, Escape clear, and Bulk Action Bar', async () => {
    state.filter.groupBy = 'none'
    renderTasksHub(container, ctx, state)

    const chk1 = container.querySelector('[data-latm-row-select="T-1"]') as HTMLInputElement
    const chk4 = container.querySelector('[data-latm-row-select="T-4"]') as HTMLInputElement

    // Select T-1, then Shift+Click T-4
    chk1.click()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('1 selected')

    const shiftClick = new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true })
    chk4.dispatchEvent(shiftClick)
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('2 selected')

    // Duplicate sits after the divider, immediately left of Delete (F1.8).
    const taskActions = Array.from(
      container.querySelectorAll('[data-latm-bulk-bar="true"] [data-latm-bulk-action], [data-latm-bulk-bar="true"] .latm-bulk-sep')
    ).map((el) => el.getAttribute('data-latm-bulk-action') ?? 'sep')
    expect(taskActions.slice(-3)).toEqual(['sep', 'clone', 'delete'])

    // Bulk priority update
    const bulkPrioBtn = container.querySelector(
      '[data-latm-bulk-action="priority"]'
    ) as HTMLButtonElement
    bulkPrioBtn.click()
    const urgentOpt = Array.from(document.body.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('Urgent')
    ) as HTMLButtonElement
    expect(urgentOpt).toBeTruthy()
    urgentOpt.click()
    expect(ctx.mutations.bulkUpdateTaskFields).toHaveBeenCalledWith(
      ['Tasks/(T-1) Build top segmented bar', 'Tasks/(T-4) Todo active task'],
      { priority: 'Urgent' }
    )

    // Bulk day pick computes each task's own value (T-21308).
    ;(container.querySelector('[data-latm-bulk-action="dates"]') as HTMLButtonElement).click()
    ;(document.querySelector('.latm-dp-quick-btn') as HTMLButtonElement).click()
    const [, datesPatch] = vi.mocked(ctx.mutations.bulkUpdateTaskFields).mock.lastCall!
    const patchFor = datesPatch as (t: TaskRecord) => { due?: string | null }
    const base = ctx.store.getAllTasks()[0]
    expect(patchFor({ ...base, due: '2026-12-01 09:00' }).due).toMatch(/^\[\[.+\]\] 09:00$/)
    expect(patchFor({ ...base, due: null }).due).toMatch(/^\[\[.+\]\]$/)

    // Bulk label toggle adds label cleanly without clobbering individual labels
    const bulkLblBtn = container.querySelector(
      '[data-latm-bulk-action="labels"]'
    ) as HTMLButtonElement
    bulkLblBtn.click()
    const designOpt = Array.from(document.body.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('design')
    ) as HTMLButtonElement
    expect(designOpt).toBeTruthy()
    designOpt.click()
    expect(ctx.mutations.bulkModifyTaskLabels).toHaveBeenCalledWith(
      ['Tasks/(T-1) Build top segmented bar', 'Tasks/(T-4) Todo active task'],
      { add: 'design' }
    )

    // Escape clears selection even while the label popover is open.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()

    // Group select-all checkbox selects all and toggles off
    const grpChk = container.querySelector('[data-latm-group-select="all"]') as HTMLInputElement
    grpChk.click()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('2 selected')
    grpChk.click()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()
  })

  it('dismisses hub checkbox selection outside the table, preserves it in dialogs, and selects rows while active', () => {
    state.filter.groupBy = 'none'
    renderTasksHub(container, ctx, state)

    const chk1 = container.querySelector('[data-latm-row-select="T-1"]') as HTMLInputElement
    const t4Row = container.querySelector('[data-latm-row-select="T-4"]')!.closest('.latm-task-row')!
    const t4Title = t4Row.querySelector('.latm-task-row-title') as HTMLElement
    const t4StatusBtn = t4Row.querySelector('.latm-pill-status-btn') as HTMLButtonElement
    chk1.click()

    // Clicking another row's interactive item selects the row instead of triggering the item.
    t4StatusBtn.click()
    expect(document.body.querySelector('.latm-status-popover')).toBeNull()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('2 selected')

    t4Title.click()
    expect(openPageSpy).not.toHaveBeenCalled()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('2 selected')

    // Clicking inside the bulk action bar preserves selection.
    const bulkBar = container.querySelector('[data-latm-bulk-bar="true"]') as HTMLElement
    bulkBar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeTruthy()

    // Selection remains available while choosing a bulk action in its contextual dialog.
    const contextDialog = document.createElement('div')
    contextDialog.className = 'latm-popover'
    document.body.appendChild(contextDialog)
    contextDialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeTruthy()
    contextDialog.remove()

    // Clicking empty space inside the hub body (outside rows/context dialog) dismisses selection.
    const hubBody = container.querySelector('.latm-hub-body') as HTMLElement
    hubBody.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()

    // Clicking outside the hub entirely also dismisses selection.
    chk1.click()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeTruthy()
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()

    // Pressing Escape dismisses selection cleanly.
    chk1.click()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeTruthy()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()
  })

  it('expands and collapses subtasks via the caret while checkbox multi-select is active', () => {
    state.filter.groupBy = 'none'
    const parent = makeTask(50, 'Caret parent', { status: 'TODO' })
    const child = makeTask(51, 'Caret child', { status: 'TODO', parentTask: parent.originalName })
    for (const item of [parent, child]) {
      ctx.store.getAllTasks().push(item)
      ctx.store.tasksByLower.set(item.lowerName, item)
    }
    renderTasksHub(container, ctx, state)

    ; (container.querySelector('[data-latm-row-select="T-1"]') as HTMLInputElement).click()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('1 selected')
    expect(container.querySelector('[data-latm-row-select="T-51"]')).toBeNull()

    ; (container.querySelector('[data-latm-subtask-toggle="T-50"]') as HTMLButtonElement).click()
    expect(state.expandedSubtasks.has(parent.lowerName)).toBe(true)
    expect(container.querySelector('[data-latm-row-select="T-51"]')).toBeTruthy()
    // Caret click must not add its row to the selection.
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('1 selected')

    ; (container.querySelector('[data-latm-subtask-toggle="T-50"]') as HTMLButtonElement).click()
    expect(state.expandedSubtasks.has(parent.lowerName)).toBe(false)
    expect(container.querySelector('[data-latm-row-select="T-51"]')).toBeNull()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('1 selected')
  })

  it.each(['list', 'table', 'grid'] as const)(
    'supports project checkbox multi-select, Shift+Click range, Escape clear, and Bulk Action Bar in %s layout',
    (layout) => {
      state.activePane = 'projects'
      state.projectPreset = 'all'
      state.projectViewMode = layout
      renderTasksHub(container, ctx, state)

      const bulkBar = () => container.querySelector('[data-latm-bulk-bar="true"]')
      const chk = (id: string) =>
        container.querySelector(`[data-latm-project-select="${id}"]`) as HTMLInputElement
      expect(container.querySelectorAll('[data-latm-project-select]').length).toBe(4)
      const order = Array.from(container.querySelectorAll('[data-latm-project-select]')).map((el) =>
        el.getAttribute('data-latm-project-select')
      )
      expect(bulkBar()).toBeNull()

      chk(order[0]!).click()
      expect(bulkBar()?.textContent).toContain('1 selected')
      expect(bulkBar()?.getAttribute('aria-label')).toBe('Bulk edit selected projects')
      expect(chk(order[0]!).checked).toBe(true)
      expect(container.querySelector('.latm-proj-item-selected')).toBeTruthy()

      chk(order[2]!).dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true })
      )
      expect(bulkBar()?.textContent).toContain('3 selected')

      const actions = Array.from(bulkBar()!.querySelectorAll('[data-latm-bulk-action]')).map((el) =>
        el.getAttribute('data-latm-bulk-action')
      )
      expect(actions).toEqual(['status', 'priority', 'dates', 'labels', 'clone', 'delete'])

      const projByTicket = new Map(
        ctx.store.getAllProjects().map((p) => [p.ticketId, p.originalName])
      )
      const expectedNames = order.slice(0, 3).map((id) => projByTicket.get(id!))

      ; (bulkBar()!.querySelector('[data-latm-bulk-action="priority"]') as HTMLButtonElement).click()
      const urgentOpt = Array.from(document.body.querySelectorAll('.latm-popover-item')).find((el) =>
        el.textContent?.includes('Urgent')
      ) as HTMLButtonElement
      urgentOpt.click()
      expect(ctx.mutations.bulkUpdateProjectFields).toHaveBeenCalledWith(expectedNames, {
        priority: 'Urgent',
      })

      ; (bulkBar()!.querySelector('[data-latm-bulk-action="labels"]') as HTMLButtonElement).click()
      const uxOpt = Array.from(document.body.querySelectorAll('.latm-popover-item')).find((el) =>
        el.textContent?.includes('ux')
      ) as HTMLButtonElement
      uxOpt.click()
      expect(ctx.mutations.bulkModifyProjectLabels).toHaveBeenCalledWith(expectedNames, { add: 'ux' })

      // Escape clears selection even while the labels popover is open.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(bulkBar()).toBeNull()
      expect(chk(order[0]!).checked).toBe(false)
    }
  )

  describe('U-46 unified Table view layout', () => {
    it('U-53: Tasks and Projects tables share column classes, layouts and cell presentation', () => {
      const cellsOf = (row: Element) => Array.from(row.children).map((c) => c.className)
      // Control classes, ignoring the overdue and empty states, which depend on the data.
      const controlOf = (row: Element, kind: string) =>
        Array.from(row.querySelector(`:scope > .latm-table-col-${kind} > button`)?.classList ?? [])
          .filter((c) => c !== 'latm-text-danger' && c !== 'latm-table-cell-empty')
          .join(' ')

      state.activePane = 'tasks'
      state.taskViewMode = 'table'
      renderTasksHub(container, ctx, state)
      const taskWrap = container.querySelector('.latm-table-scroll-wrap')!
      expect(taskWrap.classList.contains('latm-table-layout-task')).toBe(true)
      const taskHeader = taskWrap.querySelector('.latm-task-table-header')!
      expect(taskHeader.classList.contains('latm-table-header')).toBe(true)
      expect(taskHeader.classList.contains('latm-table-layout-task')).toBe(true)
      expect(Array.from(taskHeader.children).map((c) => c.textContent)).toEqual([
        'Task', 'Status', 'Priority', 'Project', 'Dates', 'Labels',
      ])
      const taskRow = taskWrap.querySelector('.latm-task-row-table')!
      expect(taskRow.classList.contains('latm-table-row')).toBe(true)
      expect(taskRow.classList.contains('latm-table-layout-task')).toBe(true)
      expect(cellsOf(taskRow)).toEqual([
        'latm-table-col-name', 'latm-table-col-status', 'latm-table-col-priority',
        'latm-table-col-project', 'latm-table-col-date', 'latm-table-col-labels',
      ])

      state.activePane = 'projects'
      state.projectPreset = 'all'
      state.projectViewMode = 'table'
      renderTasksHub(container, ctx, state)
      const projWrap = container.querySelector('.latm-table-scroll-wrap')!
      expect(projWrap.classList.contains('latm-table-layout-project')).toBe(true)
      const projHeader = projWrap.querySelector('.latm-proj-table-header')!
      expect(projHeader.classList.contains('latm-table-header')).toBe(true)
      expect(Array.from(projHeader.children).map((c) => c.textContent)).toEqual([
        'Project', 'Status', 'Priority', 'Progress', 'Dates', 'Labels',
      ])
      const projRow = projWrap.querySelector('.latm-proj-row')!
      expect(projRow.classList.contains('latm-table-row')).toBe(true)
      expect(projRow.classList.contains('latm-table-layout-project')).toBe(true)
      expect(cellsOf(projRow)).toEqual([
        'latm-table-col-name', 'latm-table-col-status', 'latm-table-col-priority',
        'latm-table-col-progress', 'latm-table-col-date', 'latm-table-col-labels',
      ])
      // Shared cells render the same controls in both tables.
      for (const kind of ['status', 'priority', 'date', 'labels']) {
        expect(controlOf(projRow, kind)).toBe(controlOf(taskRow, kind))
      }

      // One grid rule for both tables, no per-table column templates, compact parity.
      expect(STYLES).toMatch(/\.latm-table-header,\s*\.latm-table-row\s*\{[^}]*grid-template-columns:\s*var\(--latm-table-columns\)/s)
      expect(STYLES).not.toMatch(/\.latm-proj-row\s*\{[^}]*grid-template-columns/s)
      expect(STYLES).not.toMatch(/\.latm-task-row-table\s*\{[^}]*grid-template-columns/s)
      expect(STYLES).toMatch(/\.latm-hub-compact\s*\{\s*--latm-table-pad-inline:\s*10px;/s)
      // Header titles after the first share one class (inset in CSS to line up with content).
      for (const header of [taskHeader, projHeader]) {
        expect(Array.from(header.children).slice(1).every((c) => c.className === 'latm-table-header-cell')).toBe(true)
      }
    })

    it('U-53: the Tasks table without its Project column uses the task-no-project layout', () => {
      state.activePane = 'tasks'
      state.taskViewMode = 'table'
      state.filter = { ...createDefaultFilterState(DEFAULT_SETTINGS), groupBy: 'project' }
      renderTasksHub(container, ctx, state)
      const header = container.querySelector('.latm-task-table-header')!
      expect(header.classList.contains('latm-table-layout-task-no-project')).toBe(true)
      expect(Array.from(header.children).map((c) => c.getAttribute('data-latm-column'))).toEqual([
        'name', 'status', 'priority', 'date', 'labels',
      ])
      const row = container.querySelector('.latm-task-row-table')!
      expect(row.classList.contains('latm-table-layout-task-no-project')).toBe(true)
      expect(row.querySelector('.latm-table-col-project')).toBeNull()
    })

    /** First-column children of a header row, by their first class name. */
    const leadOf = (header: Element, nameCls: string) =>
      Array.from(header.querySelector(nameCls)!.children).map((k) => k.className.split(' ')[0])
    /** Index of the ticket pill among a row's first-column children. */
    const ticketIndex = (row: Element) =>
      Array.from(row.children).findIndex((k) => k.matches('.latm-task-row-ticket-col'))

    it('Tasks grouped: each expanded group has an aligned table header holding the select-all', () => {
      state.preset = 'all'
      state.taskViewMode = 'table'
      renderTasksHub(container, ctx, state)

      const groups = Array.from(container.querySelectorAll<HTMLElement>('.latm-group'))
      expect(groups.length).toBeGreaterThan(1)
      for (const group of groups) {
        // Groups are not nested inside a shared table scroll region.
        expect(group.parentElement!.closest('.latm-table-scroll-wrap')).toBeNull()
        const header = group.querySelector('.latm-group-header')!
        expect(header.querySelector('.latm-row-select')).toBeNull()
        const tableHeaders = group.querySelectorAll('.latm-task-table-header')
        expect(tableHeaders.length).toBe(1)
        const wrap = tableHeaders[0].parentElement!
        expect(wrap.classList.contains('latm-table-scroll-wrap')).toBe(true)
        expect(wrap.firstElementChild).toBe(tableHeaders[0])
        expect(header.nextElementSibling).toBe(wrap)
        // Select-all, handle + chevron spacers, then the label over the ticket pills.
        const lead = leadOf(tableHeaders[0], '.latm-table-col-name')
        expect(lead).toEqual([
          'latm-row-select',
          'latm-table-header-spacer',
          'latm-table-header-spacer',
          'latm-table-header-label',
        ])
        const row = group.querySelector('.latm-task-row-table .latm-table-col-name')!
        expect(ticketIndex(row)).toBe(lead.length - 1)
      }

      // The table header's select-all selects that group's rows.
      const firstChk = groups[0].querySelector('.latm-task-table-header .latm-group-select') as HTMLInputElement
      const rowCount = groups[0].querySelectorAll('[data-latm-row-select]').length
      firstChk.click()
      expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain(
        `${rowCount} selected`
      )

      // Collapsing a group removes its table header.
      const key = groups[0].getAttribute('data-latm-group-key')!
      state.collapsedGroups.add(key)
      renderTasksHub(container, ctx, state)
      const collapsed = container.querySelector(`.latm-group[data-latm-group-key="${key}"]`)!
      expect(collapsed.querySelector('.latm-task-table-header')).toBeNull()
    })

    it('Tasks ungrouped: one header row holds the select-all, aligned with the row checkboxes', () => {
      state.preset = 'all'
      state.taskViewMode = 'table'
      state.filter.groupBy = 'none'
      renderTasksHub(container, ctx, state)
      const headers = container.querySelectorAll('.latm-task-table-header')
      expect(headers.length).toBe(1)
      const nameCol = headers[0].querySelector('.latm-table-col-name')!
      expect(nameCol.firstElementChild!.matches('[data-latm-group-select="all"]')).toBe(true)
      expect(container.querySelector('.latm-group-header .latm-group-select')).toBeNull()
      const lead = leadOf(headers[0], '.latm-table-col-name')
      expect(ticketIndex(container.querySelector('.latm-task-row-table .latm-table-col-name')!)).toBe(
        lead.length - 1
      )

      // List view (no table header) keeps the select-all in the group header.
      state.taskViewMode = 'list'
      renderTasksHub(container, ctx, state)
      expect(container.querySelector('.latm-group-header .latm-group-select')).toBeTruthy()
    })

    it('Projects: select-all in every table header row (grouped or not); label aligned', () => {
      state.activePane = 'projects'
      state.projectPreset = 'all'
      state.projectViewMode = 'table'
      state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'statusGroup' }
      renderTasksHub(container, ctx, state)

      const groups = Array.from(container.querySelectorAll<HTMLElement>('.latm-proj-group'))
      expect(groups.length).toBeGreaterThan(1)
      for (const group of groups) {
        expect(group.querySelector('.latm-group-header .latm-row-select')).toBeNull()
        const headers = group.querySelectorAll('.latm-proj-table-header')
        expect(headers.length).toBe(1)
        // Mirrors the row (same order as Tasks): checkbox, drag handle, then ticket/label.
        expect(leadOf(headers[0], '.latm-table-col-name')).toEqual([
          'latm-row-select',
          'latm-table-header-spacer',
          'latm-table-header-label',
        ])
        const rowKids = Array.from(group.querySelector('.latm-proj-row .latm-table-col-name')!.children)
        expect(rowKids[0].matches('.latm-row-select')).toBe(true)
        expect(rowKids[1].matches('.latm-drag-handle')).toBe(true)
        expect(rowKids[2].matches('.latm-task-row-ticket-col')).toBe(true)
      }
      const chk = groups[0].querySelector('[data-latm-project-group-select]') as HTMLInputElement
      chk.click()
      expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain(
        `${groups[0].querySelectorAll('.latm-proj-row').length} selected`
      )

      // Collapsed project groups render no table.
      const key = groups[0].getAttribute('data-latm-project-group-key')!
      state.collapsedGroups.add(`project-group:${key}`)
      renderTasksHub(container, ctx, state)
      const collapsed = container.querySelector(`[data-latm-project-group-key="${key}"]`)!
      expect(collapsed.querySelector('.latm-proj-table-header')).toBeNull()

      // Ungrouped: the single header row holds the select-all, then the handle spacer.
      state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'none' }
      renderTasksHub(container, ctx, state)
      const headers = container.querySelectorAll('.latm-proj-table-header')
      expect(headers.length).toBe(1)
      expect(leadOf(headers[0], '.latm-table-col-name')).toEqual([
        'latm-row-select',
        'latm-table-header-spacer',
        'latm-table-header-label',
      ])
      expect(headers[0].querySelector('[data-latm-project-group-select="all"]')).toBeTruthy()

      // List view keeps the select-all in the group header.
      state.projectViewMode = 'list'
      state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'statusGroup' }
      renderTasksHub(container, ctx, state)
      expect(container.querySelector('.latm-group-header [data-latm-project-group-select]')).toBeTruthy()
    })

  describe('U-57 ungrouped "All Tasks" / "All Projects" headers', () => {
    const bulkBar = () => container.querySelector('[data-latm-bulk-bar="true"]')

    it('Tasks Table view drops the "All Tasks" header; table select-all and quick-add still work', () => {
      state.preset = 'all'
      state.taskViewMode = 'table'
      state.filter.groupBy = 'none'
      renderTasksHub(container, ctx, state)
      const group = container.querySelector('.latm-group[data-latm-group-key="all"]')!
      expect(group.querySelector('.latm-group-header')).toBeNull()
      expect(group.querySelector('.latm-group-toggle')).toBeNull()
      expect(group.firstElementChild!.matches('.latm-table-scroll-wrap')).toBe(true)
      expect(group.querySelector('.latm-quick-add-row .latm-quick-add-input')).toBeTruthy()

      const rows = group.querySelectorAll('[data-latm-row-select]').length
      expect(rows).toBeGreaterThan(1)
      const chk = group.querySelector('.latm-task-table-header [data-latm-group-select="all"]') as HTMLInputElement
      chk.click()
      expect(bulkBar()?.textContent).toContain(`${rows} selected`)
      chk.click()
      expect(bulkBar()).toBeNull()
    })

    it('Tasks List view keeps the "All Tasks" header; collapse there never empties Table view', () => {
      state.preset = 'all'
      state.taskViewMode = 'list'
      state.filter.groupBy = 'none'
      renderTasksHub(container, ctx, state)
      const header = container.querySelector('.latm-group[data-latm-group-key="all"] > .latm-group-header')!
      expect(header.querySelector('.latm-group-label')!.textContent).toBe('All Tasks')
      const rows = container.querySelectorAll('[data-latm-row-select]').length
      expect(rows).toBeGreaterThan(1)

      // Select-all in the header: all, then partial (indeterminate), then none.
      let chk = header.querySelector('[data-latm-group-select="all"]') as HTMLInputElement
      chk.click()
      expect(bulkBar()?.textContent).toContain(`${rows} selected`)
      ;(container.querySelector('[data-latm-row-select]') as HTMLInputElement).click()
      expect(chk.indeterminate).toBe(true)
      ;(container.querySelector('[data-latm-row-select]') as HTMLInputElement).click()
      chk.click()
      expect(bulkBar()).toBeNull()

      ;(header.querySelector('.latm-group-toggle') as HTMLButtonElement).click()
      expect(state.collapsedGroups.has('all')).toBe(true)
      expect(container.querySelectorAll('[data-latm-row-select]').length).toBe(0)
      chk = container.querySelector('.latm-group-header [data-latm-group-select="all"]') as HTMLInputElement
      expect(chk.disabled).toBe(true)

      state.taskViewMode = 'table'
      renderTasksHub(container, ctx, state)
      expect(container.querySelector('.latm-group-collapsed')).toBeNull()
      expect(container.querySelectorAll('[data-latm-row-select]').length).toBe(rows)
      expect(container.querySelector('.latm-task-table-header [data-latm-group-select="all"]')).toBeTruthy()
    })

    it('Projects List view adds a collapsible "All Projects" header with select-all', () => {
      state.activePane = 'projects'
      state.projectPreset = 'all'
      state.projectViewMode = 'list'
      state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'none' }
      renderTasksHub(container, ctx, state)
      const group = container.querySelector('[data-latm-project-group-key="all"]')!
      const header = group.querySelector('.latm-group-header')!
      expect(header.querySelector('.latm-group-label')!.textContent).toBe('All Projects')
      const rows = group.querySelectorAll('.latm-proj-list-row').length
      expect(rows).toBeGreaterThan(1)
      expect(header.querySelector('.latm-group-count')!.textContent).toBe(String(rows))

      let chk = header.querySelector('[data-latm-project-group-select="all"]') as HTMLInputElement
      chk.click()
      expect(bulkBar()?.textContent).toContain(`${rows} selected`)
      ;(group.querySelector('[data-latm-project-select]') as HTMLInputElement).click()
      chk = container.querySelector('[data-latm-project-group-select="all"]') as HTMLInputElement
      expect(chk.indeterminate).toBe(true)
      expect(bulkBar()?.textContent).toContain(`${rows - 1} selected`)
      ;(container.querySelector('[data-latm-project-select]') as HTMLInputElement).click()
      chk = container.querySelector('[data-latm-project-group-select="all"]') as HTMLInputElement
      chk.click()
      expect(bulkBar()).toBeNull()

      ;(container.querySelector('.latm-group-toggle') as HTMLButtonElement).click()
      expect(state.collapsedGroups.has('project-group:all')).toBe(true)
      expect(container.querySelectorAll('.latm-proj-list-row').length).toBe(0)
      chk = container.querySelector('[data-latm-project-group-select="all"]') as HTMLInputElement
      expect(chk.disabled).toBe(true)

      // Table and Grid have no "All Projects" header, so the List collapse never hides them.
      state.projectViewMode = 'table'
      renderTasksHub(container, ctx, state)
      expect(container.querySelector('.latm-proj-group')).toBeNull()
      expect(container.querySelectorAll('.latm-proj-row').length).toBe(rows)
      const tableChk = container.querySelector(
        '.latm-proj-table-header [data-latm-project-group-select="all"]'
      ) as HTMLInputElement
      tableChk.click()
      expect(bulkBar()?.textContent).toContain(`${rows} selected`)
      tableChk.click()

      state.projectViewMode = 'grid'
      renderTasksHub(container, ctx, state)
      expect(container.querySelector('.latm-proj-group')).toBeNull()
      expect(container.querySelectorAll('.latm-proj-card').length).toBe(rows)
    })
  })

    it('Projects list and card grid put the checkbox before the drag handle, as on Tasks', () => {
      state.activePane = 'projects'
      state.projectPreset = 'all'
      for (const mode of ['list', 'grid'] as const) {
        state.projectViewMode = mode
        renderTasksHub(container, ctx, state)
        const chk = container.querySelector('[data-latm-project-select]') as HTMLElement
        const handle = chk.nextElementSibling as HTMLElement
        expect(handle.matches('.latm-drag-handle')).toBe(true)
      }
    })

    it('Table view group headers center the collapse chevron over the checkbox column', () => {
      state.preset = 'all'
      state.taskViewMode = 'table'
      renderTasksHub(container, ctx, state)
      expect(container.querySelector('.latm-group-header.latm-group-header-table')).toBeTruthy()
      state.activePane = 'projects'
      state.projectPreset = 'all'
      state.projectViewMode = 'table'
      state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'statusGroup' }
      renderTasksHub(container, ctx, state)
      expect(container.querySelector('.latm-proj-group > .latm-group-header-table')).toBeTruthy()
      expect(STYLES).toMatch(/\.latm-group-header-table \.latm-group-toggle\s*\{[^}]*margin-inline-start:\s*-2px;/)
    })

    it('styles: Projects grips are always visible like Tasks grips (no opacity: 0 override)', () => {
      expect(STYLES).not.toMatch(/\.latm-proj-drag-handle\s*\{[^}]*opacity:\s*0;/)
      expect(STYLES).toMatch(/\.latm-drag-handle\s*\{[^}]*opacity:\s*0\.35;/)
    })

    it('styles: header hover reveals the select-all; no rule hides later project headers', () => {
      expect(STYLES).toMatch(/\.latm-table-header:hover \.latm-row-select/)
      expect(STYLES).not.toMatch(/\.latm-proj-group \+ \.latm-proj-group \.latm-proj-table-header/)
    })
  })

  describe('U-51 synchronized horizontal scroll across groupings', () => {
    /** Flushes pending MutationObserver callbacks. */
    const flushMutations = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
    const wrapsIn = (root: ParentNode) =>
      Array.from(root.querySelectorAll<HTMLElement>('.latm-table-scroll-wrap'))
    /** jsdom stores `scrollLeft` but fires no event: simulate a user scroll. */
    const userScroll = (wrap: HTMLElement, left: number) => {
      wrap.scrollLeft = left
      wrap.dispatchEvent(new Event('scroll'))
    }

    it('Tasks grouped table: scrolling one group scrolls all; expand and re-render keep alignment', async () => {
      state.preset = 'all'
      state.taskViewMode = 'table'
      state.filter.groupBy = 'status'
      renderTasksHub(container, ctx, state)
      await flushMutations()
      const wraps = wrapsIn(container)
      expect(wraps.length).toBeGreaterThan(1)

      userScroll(wraps[1]!, 140)
      expect(wrapsIn(container).map((w) => w.scrollLeft)).toEqual(wraps.map(() => 140))

      // Collapse then expand a group through its chevron: the re-shown table joins at 140.
      const groupKey = () =>
        container.querySelector('.latm-group')!.getAttribute('data-latm-group-key')!
      const key = groupKey()
      const toggle = () =>
        (container.querySelector(
          `.latm-group[data-latm-group-key="${key}"] .latm-group-toggle`
        ) as HTMLButtonElement).click()
      toggle()
      await flushMutations()
      expect(
        container.querySelector(`.latm-group[data-latm-group-key="${key}"] .latm-table-scroll-wrap`)
      ).toBeNull()
      toggle()
      await flushMutations()
      const after = wrapsIn(container)
      expect(after.length).toBe(wraps.length)
      expect(after.map((w) => w.scrollLeft)).toEqual(after.map(() => 140))

      // A full Hub re-render (e.g. rows updated by a store change) keeps the position.
      renderTasksHub(container, ctx, state)
      await flushMutations()
      const rerendered = wrapsIn(container)
      expect(rerendered.map((w) => w.scrollLeft)).toEqual(rerendered.map(() => 140))
      // Toolbar controls are not scroll-synced.
      expect(container.querySelector('.latm-hub-topbar .latm-table-scroll-wrap')).toBeNull()
    })

    it('Tasks: ungrouped table and List view are unaffected', async () => {
      state.preset = 'all'
      state.taskViewMode = 'table'
      state.filter.groupBy = 'status'
      renderTasksHub(container, ctx, state)
      userScroll(wrapsIn(container)[0]!, 90)

      state.filter.groupBy = 'none'
      renderTasksHub(container, ctx, state)
      await flushMutations()
      const [lone] = wrapsIn(container)
      expect(wrapsIn(container).length).toBe(1)
      expect(lone!.scrollLeft).toBe(0)

      state.taskViewMode = 'list'
      state.filter.groupBy = 'status'
      renderTasksHub(container, ctx, state)
      await flushMutations()
      expect(wrapsIn(container).length).toBe(0)
    })

    it('Projects grouped table: scrolling one group scrolls all; positions are kept per pane', async () => {
      state.preset = 'all'
      state.taskViewMode = 'table'
      state.filter.groupBy = 'status'
      renderTasksHub(container, ctx, state)
      userScroll(wrapsIn(container)[0]!, 70)

      state.activePane = 'projects'
      state.projectPreset = 'all'
      state.projectViewMode = 'table'
      state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'statusGroup' }
      renderTasksHub(container, ctx, state)
      await flushMutations()
      const wraps = wrapsIn(container)
      expect(wraps.length).toBeGreaterThan(1)
      // The Tasks pane's position does not leak into Projects.
      expect(wraps.map((w) => w.scrollLeft)).toEqual(wraps.map(() => 0))

      userScroll(wraps[wraps.length - 1]!, 55)
      expect(wraps.map((w) => w.scrollLeft)).toEqual(wraps.map(() => 55))

      renderTasksHub(container, ctx, state)
      await flushMutations()
      const rerendered = wrapsIn(container)
      expect(rerendered.map((w) => w.scrollLeft)).toEqual(rerendered.map(() => 55))

      // Ungrouped Projects table keeps its own scrolling.
      state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'none' }
      renderTasksHub(container, ctx, state)
      await flushMutations()
      expect(wrapsIn(container).map((w) => w.scrollLeft)).toEqual([0])

      // Back on Tasks, its own position is restored.
      state.activePane = 'tasks'
      renderTasksHub(container, ctx, state)
      await flushMutations()
      const tasksWraps = wrapsIn(container)
      expect(tasksWraps.map((w) => w.scrollLeft)).toEqual(tasksWraps.map(() => 70))
    })
  })

  describe('bulk bar Select all (T-21291)', () => {
    const bulkBar = () => container.querySelector('[data-latm-bulk-bar="true"]')
    const selectAllBtn = () => container.querySelector<HTMLButtonElement>('[data-latm-bulk-select-all]')!
    const press = (el: HTMLElement) => {
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      el.click()
    }
    const checkedIds = (attr: string) =>
      Array.from(container.querySelectorAll<HTMLInputElement>(`[${attr}]`))
        .filter((chk) => chk.checked)
        .map((chk) => chk.getAttribute(attr))
        .sort()
    const idsOf = (names: string[]) => names.map((name) => /\((\w-\d+)\)/.exec(name)![1]).sort()

    it.each(['list', 'table'] as const)(
      'Tasks %s: selects the shown tasks of every group, not filtered-out or collapsed ones',
      (viewMode) => {
        // The Active tab leaves out T-2 (Backlog) and T-3 (Complete).
        const parent = makeTask(5, 'Collapsed parent', { priority: 'Low' })
        ctx.store.upsertLocalEntity(parent)
        ctx.store.upsertLocalEntity(makeTask(6, 'Hidden subtask', { parentTask: parent.originalName }))
        ctx.store.upsertLocalEntity(makeTask(7, 'In a collapsed group', { priority: 'Urgent' }))
        state.taskViewMode = viewMode
        state.filter.groupBy = 'priority'
        renderTasksHub(container, ctx, state)
        const urgent = container.querySelector('[data-latm-row-select="T-7"]')!.closest('.latm-group')!
        state.collapsedGroups.add(urgent.getAttribute('data-latm-group-key')!)
        renderTasksHub(container, ctx, state)

        ;(container.querySelector('[data-latm-row-select="T-1"]') as HTMLInputElement).click()
        expect(selectAllBtn().disabled).toBe(false)
        press(selectAllBtn())

        expect(bulkBar()?.textContent).toContain('3 selected')
        expect(checkedIds('data-latm-row-select')).toEqual(['T-1', 'T-4', 'T-5'])
        expect(selectAllBtn().disabled).toBe(true)

        ;(bulkBar()!.querySelector('[data-latm-bulk-action="clone"]') as HTMLButtonElement).click()
        const [names] = vi.mocked(ctx.mutations.bulkCloneTasks).mock.calls[0]
        expect(idsOf(names)).toEqual(['T-1', 'T-4', 'T-5'])
      }
    )

    it.each(['tasks', 'projects'] as const)(
      '%s: moves focus to the first action after a keyboard press, not after a mouse click',
      (pane) => {
        state.activePane = pane
        renderTasksHub(container, ctx, state)
        const firstRow = () =>
          container.querySelector<HTMLInputElement>('[data-latm-row-select], [data-latm-project-select]')!

        firstRow().click()
        selectAllBtn().focus()
        // A keyboard press fires `click` on the focused button without a `mousedown`.
        selectAllBtn().click()
        expect(selectAllBtn().disabled).toBe(true)
        expect(document.activeElement).toBe(bulkBar()!.querySelector('[data-latm-bulk-action]'))

        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
        expect(bulkBar()).toBeNull()
        firstRow().click()
        press(selectAllBtn())
        expect(selectAllBtn().disabled).toBe(true)
        expect(bulkBar()!.contains(document.activeElement)).toBe(false)
      }
    )

    it.each(['list', 'table', 'grid'] as const)(
      'Projects %s: selects the shown projects of every group, not filtered-out or collapsed ones',
      (viewMode) => {
        // The Active tab leaves out P-2 (Complete) and P-4 (Backlog).
        ctx.store.upsertLocalEntity(makeProject(5, 'Low priority', { priority: 'Low' }))
        ctx.store.upsertLocalEntity(makeProject(6, 'In a collapsed group', { priority: 'Urgent' }))
        state.activePane = 'projects'
        state.projectViewMode = viewMode
        state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'priority' }
        renderTasksHub(container, ctx, state)
        const urgent = container
          .querySelector('[data-latm-project-select="P-6"]')!
          .closest('[data-latm-project-group-key]')!
        state.collapsedGroups.add(`project-group:${urgent.getAttribute('data-latm-project-group-key')}`)
        renderTasksHub(container, ctx, state)

        ;(container.querySelector('[data-latm-project-select="P-1"]') as HTMLInputElement).click()
        expect(selectAllBtn().disabled).toBe(false)
        press(selectAllBtn())

        expect(bulkBar()?.textContent).toContain('3 selected')
        expect(checkedIds('data-latm-project-select')).toEqual(['P-1', 'P-3', 'P-5'])
        expect(selectAllBtn().disabled).toBe(true)

        ;(bulkBar()!.querySelector('[data-latm-bulk-action="clone"]') as HTMLButtonElement).click()
        const [names] = vi.mocked(ctx.mutations.bulkCloneProjects).mock.calls[0]
        expect(idsOf(names)).toEqual(['P-1', 'P-3', 'P-5'])
      }
    )
  })

  it('selects project rows on click while selecting, supports group select-all, outside-click dismissal, and bulk delete', async () => {
    state.activePane = 'projects'
    state.projectPreset = 'all'
    state.projectViewMode = 'list'
    state.projectFilter = { ...createDefaultProjectFilterState(), groupBy: 'statusGroup' }
    renderTasksHub(container, ctx, state)

    const bulkBar = () => container.querySelector('[data-latm-bulk-bar="true"]')
    const p1Chk = container.querySelector('[data-latm-project-select="P-1"]') as HTMLInputElement
    const p4Row = container.querySelector('[data-latm-project-ticket="P-4"]') as HTMLElement
    p1Chk.click()
    expect(bulkBar()?.textContent).toContain('1 selected')

    // Clicking another row's control selects that row instead of opening its status popover.
    ; (p4Row.querySelector('.latm-pill-status-btn') as HTMLButtonElement).click()
    expect(document.body.querySelector('.latm-status-popover')).toBeNull()
    expect(bulkBar()?.textContent).toContain('2 selected')

    // Selection survives a full hub re-render (e.g. after a store change).
    renderTasksHub(container, ctx, state)
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain('2 selected')

    // Clicking empty hub space dismisses selection.
    const hubBody = container.querySelector('.latm-hub-body') as HTMLElement
    hubBody.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()

    // Group select-all toggles every project in the group.
    const groupChks = Array.from(
      container.querySelectorAll('[data-latm-project-group-select]')
    ) as HTMLInputElement[]
    expect(groupChks.length).toBeGreaterThan(1)
    const firstGroup = groupChks[0].closest('.latm-proj-group') as HTMLElement
    const groupCount = firstGroup.querySelectorAll('[data-latm-project-select]').length
    groupChks[0].click()
    expect(container.querySelector('[data-latm-bulk-bar="true"]')?.textContent).toContain(
      `${groupCount} selected`
    )
    expect(groupChks[0].checked).toBe(true)
    const selectedNames = Array.from(
      firstGroup.querySelectorAll('[data-latm-project-ticket]')
    ).map((el) =>
      ctx.store.getAllProjects().find((p) => p.ticketId === el.getAttribute('data-latm-project-ticket'))!
        .originalName
    )

    // Duplicate sits after the divider, immediately left of Delete (F1.8).
    const actions = Array.from(
      container.querySelectorAll('[data-latm-bulk-bar="true"] [data-latm-bulk-action], [data-latm-bulk-bar="true"] .latm-bulk-sep')
    ).map((el) => el.getAttribute('data-latm-bulk-action') ?? 'sep')
    expect(actions.slice(-3)).toEqual(['sep', 'clone', 'delete'])

    // Bulk delete goes through the confirm modal.
    ; (container.querySelector('[data-latm-bulk-action="delete"]') as HTMLButtonElement).click()
    const confirmBtn = document.body.querySelector('.latm-btn-danger') as HTMLButtonElement
    expect(confirmBtn.textContent).toBe(`Delete ${groupCount} Project${groupCount === 1 ? '' : 's'}`)
    confirmBtn.click()
    await Promise.resolve()
    await Promise.resolve()
    expect(ctx.mutations.bulkDeleteProjects).toHaveBeenCalledWith(selectedNames)
    expect(container.querySelector('[data-latm-bulk-bar="true"]')).toBeNull()

    // Leaving the Projects pane tears down the selection listeners.
    groupChks[0].click()
    ; (container.querySelector('[data-latm-pane="tasks"]') as HTMLButtonElement).click()
    expect(state.selectedProjects?.size).toBeGreaterThan(0)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(state.selectedProjects?.size).toBeGreaterThan(0)
  })

  it('keeps the bulk selection overlay floating (zero-height sticky) without breaking scroll stickiness', () => {
    expect(STYLES).toMatch(/\.latm-hub-shell\s*\{[^}]*overflow:\s*clip;/s)
    expect(STYLES).toMatch(
      /\.latm-bulk-bar-host\s*\{[^}]*position:\s*sticky;[^}]*height:\s*0;[^}]*overflow:\s*visible;/s
    )

    state.filter.groupBy = 'none'
    renderTasksHub(container, ctx, state)
    const host = container.querySelector('.latm-bulk-bar-host') as HTMLElement
    expect(host.style.display).toBe('none')

    const chk1 = container.querySelector('[data-latm-row-select="T-1"]') as HTMLInputElement
    chk1.click()
    expect(host.style.display).toBe('flex')
    expect(host.querySelector('[data-latm-bulk-bar="true"]')).toBeTruthy()
  })

  it('renders subtask dropdown toggle on all tasks (including 0-subtask and subtask rows) and creates subtasks via inline "Add subtask to T-1..." row', async () => {
    let nextId = 20
      ; (ctx.mutations.createTask as ReturnType<typeof vi.fn>).mockImplementation(
        async (input: { title: string; parentTask?: string | null; project?: string | null; status?: string }) => {
          const created = makeTask(nextId++, input.title, {
            status: input.status ?? 'TODO',
            parentTask: input.parentTask ?? null,
            project: input.project ?? null,
          })
          ctx.store.getAllTasks().push(created)
          ctx.store.tasksByLower.set(created.lowerName, created)
          renderTasksHub(container, ctx, state)
          return { task: created, titleChanged: false }
        }
      )

    renderTasksHub(container, ctx, state)

    // T-1 and T-4 have 0 subtasks initially, yet both display the subtask dropdown toggle
    const t1Toggle = container.querySelector('[data-latm-subtask-toggle="T-1"]') as HTMLButtonElement
    const t4Toggle = container.querySelector('[data-latm-subtask-toggle="T-4"]') as HTMLButtonElement
    expect(t1Toggle).toBeTruthy()
    expect(t4Toggle).toBeTruthy()
    expect(t1Toggle.getAttribute('aria-expanded')).toBe('false')
    expect(t1Toggle.classList.contains('latm-subtask-toggle-empty')).toBe(true)
    expect(STYLES).toMatch(/\.latm-subtask-toggle\s*\{[^}]*color:\s*var\(--ls-primary-text-color/s)
    expect(STYLES).toMatch(/\.latm-subtask-toggle-empty,\s*\.latm-subtask-toggle-empty:hover\s*\{[^}]*color:\s*var\(--ls-secondary-text-color/s)
    expect(STYLES).toMatch(/\.latm-subtask-toggle-empty\s*\{[^}]*opacity:\s*10%;/s)
    expect(STYLES).toContain('.latm-task-row:hover .latm-subtask-toggle-empty')

    // Expanding T-1 reveals an "Add subtask to T-1..." row directly underneath
    t1Toggle.click()
    expect(state.expandedSubtasks.has('tasks/(t-1) build top segmented bar')).toBe(true)
    const addSubRow = container.querySelector('[data-latm-add-subtask-for="T-1"]') as HTMLElement
    expect(addSubRow).toBeTruthy()
    const addSubInput = container.querySelector(
      '[data-latm-add-subtask-input="T-1"]'
    ) as HTMLInputElement
    expect(addSubInput.placeholder).toBe('Add subtask to T-1...')

    addSubInput.value = 'Draft API contract'
    addSubInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((r) => setTimeout(r, 0))

    expect(ctx.mutations.createTask).toHaveBeenCalledWith({
      title: 'Draft API contract',
      parentTask: 'Tasks/(T-1) Build top segmented bar',
      project: 'Projects/(P-1) Linear Redesign',
      status: 'TODO', // the Hub is on the Active tab
    })

    // Newly created subtask T-20 appears above the "Add subtask to T-1..." row, T-1 loses empty-caret class, and T-20 has its own empty toggle
    const t1ToggleAfter = container.querySelector('[data-latm-subtask-toggle="T-1"]') as HTMLButtonElement
    expect(t1ToggleAfter.classList.contains('latm-subtask-toggle-empty')).toBe(false)
    const rowsAfterFirst = Array.from(container.querySelectorAll('.latm-task-row'))
    const t20Row = rowsAfterFirst.find((r) => r.getAttribute('data-latm-task-ticket') === 'T-20')!
    const addSubAfter = container.querySelector('[data-latm-add-subtask-for="T-1"]')!
    expect(
      Boolean(t20Row.compareDocumentPosition(addSubAfter) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    const t20Toggle = t20Row.querySelector('[data-latm-subtask-toggle="T-20"]') as HTMLButtonElement
    expect(t20Toggle).toBeTruthy()
    t20Toggle.click()
    const t20AddInput = container.querySelector(
      '[data-latm-add-subtask-input="T-20"]'
    ) as HTMLInputElement
    expect(t20AddInput).toBeTruthy()
    t20AddInput.value = 'Nested grandchild'
    t20AddInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await new Promise((r) => setTimeout(r, 0))

    expect(ctx.mutations.createTask).toHaveBeenLastCalledWith({
      title: 'Nested grandchild',
      parentTask: 'Tasks/(T-20) Draft API contract',
      project: 'Projects/(P-1) Linear Redesign',
      status: 'TODO', // the Hub is on the Active tab
    })
  })

  it('supports drag-and-drop for subtasks on Task Hub (reorder, nest, promote to top-level, reparent, cycle guard, and keyboard)', () => {
    const p1 = makeTask(10, 'Parent Alpha', { status: 'TODO', project: 'Projects/(P-1) Linear Redesign' })
    const c1 = makeTask(11, 'Child One', {
      status: 'TODO',
      project: 'Projects/(P-1) Linear Redesign',
      parentTask: p1.originalName,
    })
    const c2 = makeTask(12, 'Child Two', {
      status: 'TODO',
      project: 'Projects/(P-1) Linear Redesign',
      parentTask: p1.originalName,
    })
    const topOther = makeTask(13, 'Top Sibling', {
      status: 'TODO',
      project: 'Projects/(P-1) Linear Redesign',
    })

    const tasks = [p1, c1, c2, topOther]
    ctx.store.getAllTasks = () => tasks
    ctx.store.tasksByLower.clear()
    for (const t of tasks) ctx.store.tasksByLower.set(t.lowerName, t)

      ; (ctx.mutations.updateTaskFields as ReturnType<typeof vi.fn>).mockImplementation(
        async (pageName: string, patch: Partial<TaskRecord>) => {
          const rec = ctx.store.getTask(pageName)
          if (!rec) return
          if (patch.parentTask !== undefined) rec.parentTask = patch.parentTask
          if (patch.project !== undefined) rec.project = patch.project
          if (patch.status !== undefined) rec.status = patch.status
          renderTasksHub(container, ctx, state)
        }
      )
    vi.mocked(ctx.mutations.updateTaskOrders).mockImplementation(async (updates) => {
      for (const u of updates) {
        const rec = tasks.find((t) => t.ticketId === u.ticketId)
        if (rec) rec.order = u.order
      }
      renderTasksHub(container, ctx, state)
    })

    state.filter.groupBy = 'none'
    state.expandedSubtasks.add(p1.lowerName)
    renderTasksHub(container, ctx, state)

    const setupRects = () => {
      const grp = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
      const rP1 = container.querySelector('[data-latm-task-ticket="T-10"]') as HTMLElement
      const rC1 = container.querySelector('[data-latm-task-ticket="T-11"]') as HTMLElement
      const rC2 = container.querySelector('[data-latm-task-ticket="T-12"]') as HTMLElement
      const addP1 = container.querySelector('[data-latm-add-subtask-for="T-10"]') as HTMLElement
      const rOther = container.querySelector('[data-latm-task-ticket="T-13"]') as HTMLElement
      const domOrder = Array.from(
        grp.querySelectorAll('.latm-task-row, .latm-subtask-quick-add-row')
      ) as HTMLElement[]
      mockRect(grp, 0, Math.max(240, domOrder.length * 40))
      domOrder.forEach((el, idx) => mockRect(el, idx * 40, 40))
      return { rP1, rC1, rC2, addP1, rOther }
    }

    // 1. Reorder subtasks: drag C2 (y=100) into top zone of C1 (y=45) -> T-12 before T-11
    let rects = setupRects()
    const c2Handle = rects.rC2.querySelector('[data-latm-drag-handle="T-12"]') as HTMLButtonElement
    c2Handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 20, clientY: 100, pointerId: 10 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 45, pointerId: 10 }))
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 20, clientY: 45, pointerId: 10 }))

    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()
    expect(
      Array.from(container.querySelectorAll('.latm-task-row')).map((r) =>
        r.getAttribute('data-latm-task-ticket')
      )
    ).toEqual(['T-10', 'T-12', 'T-11', 'T-13'])

    // 2. Cycle guard: dragging P1 onto C1 (its own child) must not drop or mutate
    rects = setupRects()
    const p1Handle = rects.rP1.querySelector('[data-latm-drag-handle="T-10"]') as HTMLButtonElement
    p1Handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 20, clientY: 20, pointerId: 11 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 100, pointerId: 11 }))
    expect(rects.rC1.classList.contains('latm-drop-inside')).toBe(false)
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 20, clientY: 100, pointerId: 11 }))
    expect(ctx.mutations.updateTaskFields).not.toHaveBeenCalled()

    // 3. Nest top-level task T-13 into middle of C1 (y=100, relY=0.5) -> becomes subtask of T-11, which stays collapsed
    rects = setupRects()
    const otherHandle = rects.rOther.querySelector('[data-latm-drag-handle="T-13"]') as HTMLButtonElement
    otherHandle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 20, clientY: 180, pointerId: 12 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 100, pointerId: 12 }))
    expect(rects.rC1.classList.contains('latm-drop-inside')).toBe(true)
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 20, clientY: 100, pointerId: 12 }))

    expect(ctx.mutations.updateTaskFields).toHaveBeenCalledWith('Tasks/(T-13) Top Sibling', {
      parentTask: 'Tasks/(T-11) Child One',
    })
    expect(state.expandedSubtasks.has(c1.lowerName)).toBe(false)
    expect(container.querySelector('[data-latm-task-ticket="T-13"]')).toBeNull()
    ;(container.querySelector('[data-latm-subtask-toggle="T-11"]') as HTMLButtonElement).click()

    // 4. Drag subtask T-13 out of T-11 to top-level (above T-10 at y=5) -> clears parentTask to null
    const rT10Now = container.querySelector('[data-latm-task-ticket="T-10"]') as HTMLElement
    const rT12Now = container.querySelector('[data-latm-task-ticket="T-12"]') as HTMLElement
    const rT11Now = container.querySelector('[data-latm-task-ticket="T-11"]') as HTMLElement
    const rT13Now = container.querySelector('[data-latm-task-ticket="T-13"]') as HTMLElement
    const grpNow = container.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(grpNow, 0, 200)
    mockRect(rT10Now, 0, 40)
    mockRect(rT12Now, 40, 40)
    mockRect(rT11Now, 80, 40)
    mockRect(rT13Now, 120, 40)

    const t13Handle = rT13Now.querySelector('[data-latm-drag-handle="T-13"]') as HTMLButtonElement
    t13Handle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 20, clientY: 140, pointerId: 13 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 5, pointerId: 13 }))
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 20, clientY: 5, pointerId: 13 }))

    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith('Tasks/(T-13) Top Sibling', {
      parentTask: null,
    })

    // 5. Keyboard ArrowRight nests T-11 under T-12, and ArrowLeft promotes T-11 back out
    const kbdT11 = container.querySelector('[data-latm-drag-handle="T-11"]') as HTMLButtonElement
    kbdT11.focus()
    kbdT11.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    kbdT11.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith('Tasks/(T-11) Child One', {
      parentTask: 'Tasks/(T-12) Child Two',
    })

    const kbdT11Nested = container.querySelector('[data-latm-drag-handle="T-11"]') as HTMLButtonElement
    kbdT11Nested.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith('Tasks/(T-11) Child One', {
      parentTask: 'Tasks/(T-10) Parent Alpha',
    })

    // 6. Dragging a subtask cross-group (status grouping) clears parentTask AND updates status
    state.filter.groupBy = 'status'
    p1.status = 'In Progress'
    c2.status = 'In Progress'
    topOther.status = 'TODO'
    renderTasksHub(container, ctx, state)

    const inProgGrp = container.querySelector('[data-latm-group-key="status:In Progress"]') as HTMLElement
    const todoGrp = container.querySelector('[data-latm-group-key="status:TODO"]') as HTMLElement
    const rC2Cross = container.querySelector('[data-latm-task-ticket="T-12"]') as HTMLElement
    const rOtherCross = container.querySelector('[data-latm-task-ticket="T-13"]') as HTMLElement
    mockRect(inProgGrp, 0, 120)
    mockRect(rC2Cross, 60, 40)
    mockRect(todoGrp, 140, 80)
    mockRect(rOtherCross, 170, 40)

    const c2CrossHandle = rC2Cross.querySelector('[data-latm-drag-handle="T-12"]') as HTMLButtonElement
    c2CrossHandle.dispatchEvent(makePointerEvent('pointerdown', { clientX: 20, clientY: 80, pointerId: 14 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 205, pointerId: 14 }))
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 20, clientY: 205, pointerId: 14 }))

    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith('Tasks/(T-12) Child Two', {
      parentTask: null,
      status: 'TODO',
    })
  })

  it('renders Task Page subtasks using shared GroupedList with subtask dropdowns, quick-add rows, and drag-and-drop', () => {
    const parentTask = makeTask(10, 'Task 2', {
      tasksExpanded: true,
      status: 'In Progress',
      project: 'Projects/(P-1) Linear Redesign',
    })
    const sub1 = makeTask(80, 'Get to the chopper', {
      status: 'TODO',
      project: 'Projects/(P-1) Linear Redesign',
      parentTask: parentTask.originalName,
    })
    const sub2 = makeTask(81, 'Call dad', {
      status: 'TODO',
      project: 'Projects/(P-1) Linear Redesign',
      parentTask: parentTask.originalName,
    })
    const subSub = makeTask(82, 'sub sub', {
      status: 'TODO',
      project: 'Projects/(P-1) Linear Redesign',
      parentTask: sub1.originalName,
    })

    const tasks = [parentTask, sub1, sub2, subSub]
    ctx.store.getAllTasks = () => tasks
    ctx.store.tasksByLower.clear()
    for (const t of tasks) ctx.store.tasksByLower.set(t.lowerName, t)

    let nextId = 83
      ; (ctx.mutations.createTask as ReturnType<typeof vi.fn>).mockImplementation(
        async (input: { title: string; parentTask?: string | null; project?: string | null }) => {
          const created = makeTask(nextId++, input.title, {
            status: 'TODO',
            parentTask: input.parentTask ?? null,
            project: input.project ?? null,
          })
          tasks.push(created)
          ctx.store.tasksByLower.set(created.lowerName, created)
          renderTaskHeader(taskContainer, ctx, parentTask, uiState)
          return { task: created, titleChanged: false }
        }
      )
      ; (ctx.mutations.updateTaskFields as ReturnType<typeof vi.fn>).mockImplementation(
        async (pageName: string, patch: Partial<TaskRecord>) => {
          const rec = ctx.store.getTask(pageName)
          if (!rec) return
          if (patch.parentTask !== undefined) rec.parentTask = patch.parentTask
          if (patch.project !== undefined) rec.project = patch.project
          renderTaskHeader(taskContainer, ctx, parentTask, uiState)
        }
      )

    const taskContainer = document.createElement('div')
    document.body.appendChild(taskContainer)
    const uiState: TaskViewState = {
      expandedSubtasks: new Set(),
      selectedTasks: new Set(),
      selectionAnchor: { current: null },
    }

    renderTaskHeader(taskContainer, ctx, parentTask, uiState)

    // Uses shared GroupedList without duplicate group header, keeping .latm-task-row-left + right
    let grouped = taskContainer.querySelector('.latm-tasks-scroll [data-latm-grouped-list="true"]') as HTMLElement
    expect(grouped).toBeTruthy()
    expect(grouped.querySelector('.latm-group-header')).toBeNull()

    const initialRows = Array.from(grouped.querySelectorAll('.latm-task-row'))
    expect(initialRows.map((r) => r.getAttribute('data-latm-task-ticket'))).toEqual(['T-80', 'T-81'])
    expect(initialRows[0].querySelector('.latm-task-row-left')).toBeTruthy()
    expect(initialRows[0].querySelector('.latm-task-row-right')).toBeTruthy()

    // One quick-add row at the end of the list.
    expect(grouped.querySelectorAll('.latm-quick-add-row')).toHaveLength(1)

    // Subtask T-80 has subtask dropdown chevron; clicking expands T-82 and its "Add subtask to T-80..." row
    const t80Toggle = grouped.querySelector('[data-latm-subtask-toggle="T-80"]') as HTMLButtonElement
    expect(t80Toggle).toBeTruthy()
    expect(t80Toggle.getAttribute('aria-expanded')).toBe('false')
    t80Toggle.click()

    const expandedRows = Array.from(grouped.querySelectorAll('.latm-task-row'))
    expect(expandedRows.map((r) => r.getAttribute('data-latm-task-ticket'))).toEqual([
      'T-80',
      'T-82',
      'T-81',
    ])
    expect(grouped.querySelector('[data-latm-add-subtask-for="T-80"]')).not.toBeNull()

    // `+ Add Subtask` opens the New Task dialog for a direct subtask of Task 2, in its project.
    ;(taskContainer.querySelector('[data-latm-add-subtask-btn]') as HTMLButtonElement).click()
    expect(ctx.openCreateTaskModal).toHaveBeenCalledWith({
      parentTask: 'Tasks/(T-10) Task 2',
      project: 'Projects/(P-1) Linear Redesign',
    })
    renderTaskHeader(taskContainer, ctx, parentTask, uiState)

    // Dragging sub-subtask T-82 out of T-80 to top level of Task 2 sets parentTask to T-10 (NOT null).
    // The header re-rendered: drag in the live list (row events are delegated to the list
    // container, so the detached old list no longer reacts).
    grouped = taskContainer.querySelector('.latm-tasks-scroll [data-latm-grouped-list="true"]') as HTMLElement
    const grp = grouped.querySelector('[data-latm-group-key="all"]') as HTMLElement
    const r80 = grouped.querySelector('[data-latm-task-ticket="T-80"]') as HTMLElement
    const r82 = grouped.querySelector('[data-latm-task-ticket="T-82"]') as HTMLElement
    const r81 = grouped.querySelector('[data-latm-task-ticket="T-81"]') as HTMLElement
    mockRect(grp, 0, 200)
    mockRect(r80, 0, 40)
    mockRect(r82, 40, 40)
    mockRect(r81, 120, 40)

    const h82 = r82.querySelector('[data-latm-drag-handle="T-82"]') as HTMLButtonElement
    h82.dispatchEvent(makePointerEvent('pointerdown', { clientX: 20, clientY: 60, pointerId: 20 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 5, pointerId: 20 }))
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 20, clientY: 5, pointerId: 20 }))

    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith('Tasks/(T-82) sub sub', {
      parentTask: 'Tasks/(T-10) Task 2',
    })

    // Dragging T-81 onto middle of T-80 nests T-81 under T-80 (in the re-rendered live list)
    grouped = taskContainer.querySelector('.latm-tasks-scroll [data-latm-grouped-list="true"]') as HTMLElement
    const r80b = grouped.querySelector('[data-latm-task-ticket="T-80"]') as HTMLElement
    const r81b = grouped.querySelector('[data-latm-task-ticket="T-81"]') as HTMLElement
    const grpb = grouped.querySelector('[data-latm-group-key="all"]') as HTMLElement
    mockRect(grpb, 0, 200)
    mockRect(r80b, 40, 40)
    mockRect(r81b, 120, 40)

    const h81 = r81b.querySelector('[data-latm-drag-handle="T-81"]') as HTMLButtonElement
    h81.dispatchEvent(makePointerEvent('pointerdown', { clientX: 20, clientY: 140, pointerId: 21 }))
    document.dispatchEvent(makePointerEvent('pointermove', { clientX: 20, clientY: 60, pointerId: 21 }))
    expect(r80b.classList.contains('latm-drop-inside')).toBe(true)
    document.dispatchEvent(makePointerEvent('pointerup', { clientX: 20, clientY: 60, pointerId: 21 }))

    expect(ctx.mutations.updateTaskFields).toHaveBeenLastCalledWith('Tasks/(T-81) Call dad', {
      parentTask: 'Tasks/(T-80) Get to the chopper',
    })

    taskContainer.remove()
  })

  it('aligns group caret, drag handles, and quick-add plus button cleanly, matches task row dimensions, and opens New Task dialog from the + button', () => {
    state.filter.groupBy = 'status'
    renderTasksHub(container, ctx, state)

    // 1. Group caret, drag handle, and quick-add + button share aligned 18x22 dimensions at x=37px
    const groupCaret = container.querySelector('.latm-group-toggle') as HTMLButtonElement
    expect(groupCaret).toBeTruthy()
    expect(STYLES).toMatch(/\.latm-group-toggle\s*\{[^}]*width:\s*18px;[^}]*height:\s*22px;[^}]*padding:\s*0;/s)
    expect(STYLES).toMatch(/\.latm-quick-add-row\s*\{[^}]*gap:\s*7px;[^}]*padding:\s*7px 16px 7px 37px;[^}]*font-size:\s*16px;/s)
    expect(STYLES).toMatch(/\.latm-quick-add-icon\s*\{[^}]*width:\s*18px;[^}]*height:\s*22px;[^}]*padding:\s*0;/s)
    expect(STYLES).toMatch(/\.latm-quick-add-input\s*\{[^}]*height:\s*22px;[^}]*padding:\s*0 !important;[^}]*font-size:\s*16px;[^}]*line-height:\s*22px;/s)
    // U-32: typed text is fully opaque; only the placeholder is faded to 35%.
    expect(STYLES).not.toMatch(/\.latm-quick-add-input\s*\{[^}]*opacity/s)
    expect(STYLES).toMatch(/\.latm-quick-add-input::placeholder\s*\{[^}]*opacity:\s*35%;/s)

    // 2. Clicking the + button on the group "Add task to..." row opens the New Task modal with group defaults
    const inProgPlus = container.querySelector(
      '[data-latm-quick-add-modal-btn="status:In Progress"]'
    ) as HTMLButtonElement
    expect(inProgPlus).toBeTruthy()
    inProgPlus.click()
    expect(createTaskModalSpy).toHaveBeenCalledWith({
      project: undefined,
      status: 'In Progress',
      priority: undefined,
      parentTask: undefined,
    })

    // 3. Expanding a task and clicking the + button on its "Add subtask to T-1..." row opens New Task modal with parentTask & inherited project
    const t1Toggle = container.querySelector('[data-latm-subtask-toggle="T-1"]') as HTMLButtonElement
    t1Toggle.click()
    const subPlus = container.querySelector(
      '[data-latm-add-subtask-modal-btn="T-1"]'
    ) as HTMLButtonElement
    expect(subPlus).toBeTruthy()
    subPlus.click()
    expect(createTaskModalSpy).toHaveBeenLastCalledWith({
      parentTask: 'Tasks/(T-1) Build top segmented bar',
      project: 'Projects/(P-1) Linear Redesign',
      status: 'TODO', // the Hub is on the Active tab
    })
  })

  it('blurs add-task and add-subtask inputs when pressing Escape or clicking outside the task table', () => {
    state.filter.groupBy = 'status'
    renderTasksHub(container, ctx, state)

    const quickInput = container.querySelector(
      '[data-latm-group-key="status:In Progress"] .latm-quick-add-input'
    ) as HTMLInputElement
    expect(quickInput).toBeTruthy()

    // 1. Escape blurs group add-task input
    quickInput.focus()
    expect(document.activeElement).toBe(quickInput)
    quickInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.activeElement).not.toBe(quickInput)

    // 2. Clicking outside the task table blurs group add-task input
    quickInput.focus()
    expect(document.activeElement).toBe(quickInput)
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(document.activeElement).not.toBe(quickInput)

      // 3. Escape and outside click also blur inline add-subtask input
      ; (container.querySelector('[data-latm-subtask-toggle="T-1"]') as HTMLButtonElement).click()
    const subInput = container.querySelector('[data-latm-add-subtask-input="T-1"]') as HTMLInputElement
    expect(subInput).toBeTruthy()

    subInput.focus()
    expect(document.activeElement).toBe(subInput)
    subInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.activeElement).not.toBe(subInput)

    subInput.focus()
    expect(document.activeElement).toBe(subInput)
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(document.activeElement).not.toBe(subInput)
  })

  it('offers List and Table views (no Grid) on Tasks and List, Table, and Grid views on Projects with hubViewState persistence', () => {
    const saveGraphStateSpy = vi.fn<NonNullable<UiContext['saveGraphState']>>((patch, opts) =>
      ctx.store.updateGraphState(patch, opts)
    )
    ctx.saveGraphState = saveGraphStateSpy
    const t4 = ctx.store.getTask('Tasks/(T-4) Todo active task')!
    t4.parentTask = 'Tasks/(T-1) Build top segmented bar'

    renderTasksHub(container, ctx, state)

    // Tasks pane has List and Table view toggles, and NO Grid toggle
    expect(container.querySelector('[data-latm-task-view="list"]')).toBeTruthy()
    expect(container.querySelector('[data-latm-task-view="table"]')).toBeTruthy()
    expect(container.querySelector('[data-latm-task-view="grid"]')).toBeNull()
    expect(container.querySelector('.latm-task-table-header')).toBeNull()

      // Switch Tasks to Table view via subbar toggle
      ; (container.querySelector('[data-latm-task-view="table"]') as HTMLButtonElement).click()
    expect(state.taskViewMode).toBe('table')
    expect(container.querySelector('.latm-task-table-header')).toBeTruthy()
    expect(container.querySelectorAll('.latm-task-row-table').length).toBe(1)

      // Grouping by Project omits the Project column header
      ; (container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
    const taskDispPop = document.querySelector('[data-latm-mount="hub-popover"]')!
    expect(taskDispPop.querySelector('[data-latm-task-layout-opt="list"]')).toBeTruthy()
    expect(taskDispPop.querySelector('[data-latm-task-layout-opt="table"]')).toBeTruthy()
    expect(taskDispPop.querySelector('[data-latm-task-layout-opt="grid"]')).toBeNull()
      ; (taskDispPop.querySelector('[data-latm-group-opt="project"]') as HTMLButtonElement).click()
    const colHeaders = Array.from(
      container.querySelector('.latm-task-table-header')!.querySelectorAll('[role="columnheader"]')
    ).map((el) => el.textContent)
    expect(colHeaders).toEqual(['Task', 'Status', 'Priority', 'Dates', 'Labels'])

    // Verify interactive cell picker works in Table mode and subtasks indent on .latm-table-col-name
    const t1Row = container.querySelector('[data-latm-task-ticket="T-1"]') as HTMLElement
    const statusPill = t1Row.querySelector('.latm-table-col-status .latm-proj-status-pill') as HTMLButtonElement
    expect(statusPill).toBeTruthy()
    statusPill.click()
    expect(document.querySelector('[data-latm-mount="status-popover"]')).toBeTruthy()
    closeActiveStatusPopover()
    const t1Toggle = t1Row.querySelector('[data-latm-subtask-toggle="T-1"]') as HTMLButtonElement
    t1Toggle.click()
    const childRow = container.querySelector('[data-latm-task-ticket="T-4"]') as HTMLElement
    expect(container.querySelectorAll('.latm-task-row-table').length).toBe(2)
    expect(childRow.style.paddingLeft).toBe('')
    expect((childRow.querySelector('.latm-table-col-name') as HTMLElement).style.paddingLeft).toBe('24px')

      // Saved view captures and restores taskViewMode
      ; (container.querySelector('[data-latm-inline-save-view="true"]') as HTMLButtonElement).click()
    const savePop = document.querySelector('[data-latm-mount="hub-popover"]')!
    const nameInput = savePop.querySelector('[data-latm-view-name-input="true"]') as HTMLInputElement
    nameInput.value = 'Tasks Table View'
    nameInput.dispatchEvent(new Event('input'))
      ; (savePop.querySelector('[data-latm-confirm-save-view="true"]') as HTMLButtonElement).click()
    expect(ctx.store.settings.savedViews[0].viewMode).toBe('table')

      // Switch back to List via Display popover -> marks saved view dirty
      ; (container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
      ; (
        document.querySelector('[data-latm-task-layout-opt="list"]') as HTMLButtonElement
      ).click()
    expect(state.taskViewMode).toBe('list')
    expect(container.querySelector('[data-latm-update-view-btn="true"]')).toBeTruthy()
      ; (container.querySelector('[data-latm-reset-view-btn="true"]') as HTMLButtonElement).click()
    expect(state.taskViewMode).toBe('table')

      // Switch to Projects pane -> offers List, Table, and Grid
      ; (container.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement).click()
    expect(container.querySelector('[data-latm-proj-view="list"]')).toBeTruthy()
    expect(container.querySelector('[data-latm-proj-view="table"]')).toBeTruthy()
    expect(container.querySelector('[data-latm-proj-view="grid"]')).toBeTruthy()

    // Default is Table
    expect(container.querySelector('.latm-proj-table-header')).toBeTruthy()
    expect(container.querySelectorAll('.latm-proj-row').length).toBe(2)

      // Switch Projects to List -> renders .latm-proj-list-row
      ; (container.querySelector('[data-latm-proj-view="list"]') as HTMLButtonElement).click()
    expect(state.projectViewMode).toBe('list')
    expect(container.querySelectorAll('.latm-proj-list-row').length).toBe(2)
    expect(container.querySelector('.latm-proj-table-header')).toBeNull()

      // Switch Projects to Backlog + Grid via Display popover
      ; (container.querySelector('[data-latm-project-preset="backlog"]') as HTMLButtonElement).click()
      ; (container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
    const projDispPop = document.querySelector('[data-latm-mount="hub-popover"]')!
    expect(projDispPop.querySelector('[data-latm-proj-layout-opt="list"]')).toBeTruthy()
    expect(projDispPop.querySelector('[data-latm-proj-layout-opt="table"]')).toBeTruthy()
    expect(projDispPop.querySelector('[data-latm-proj-layout-opt="grid"]')).toBeTruthy()
      ; (projDispPop.querySelector('[data-latm-proj-layout-opt="grid"]') as HTMLButtonElement).click()
    expect(state.projectViewMode).toBe('grid')
    expect(container.querySelectorAll('.latm-proj-card').length).toBe(1)

    // Verify hubViewState was persisted silently (notify: false)
    const lastHubCall = saveGraphStateSpy.mock.calls.filter((c) => Boolean(c[0]?.hubViewState)).pop()
    expect(lastHubCall).toBeTruthy()
    expect(lastHubCall![1]).toEqual({ persist: true, notify: false })
    expect(lastHubCall![0].hubViewState).toMatchObject({
      activePane: 'projects',
      tasks: { viewMode: 'table' },
      projects: { preset: 'backlog', viewMode: 'grid' },
    })

      // Opening Filter popover and clicking a filter keeps popover open while persisting hubViewState
      ; (container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
    const filterPop = document.querySelector('[data-latm-mount="hub-popover"]')!
      ; (filterPop.querySelector('[data-latm-filter-group="backlog"]') as HTMLButtonElement).click()
    expect(document.querySelector('[data-latm-mount="hub-popover"]')).toBe(filterPop)
  })

  it('widens the hub table container, prioritizes task title space, and truncates project/status labels over 20 chars with ...', () => {
    ctx.store.settings = {
      ...ctx.store.settings,
      taskStatuses: [
        ...ctx.store.settings.taskStatuses,
        {
          name: 'Waiting for External Review',
          category: 'started',
          group: 'active',
          icon: 'clock',
          color: '#f59e0b',
        },
      ],
      projectStatuses: [
        ...ctx.store.settings.projectStatuses,
        {
          name: 'Pending Executive Approval',
          category: 'started',
          group: 'active',
          icon: 'clock',
          color: '#f59e0b',
        },
      ],
    }

    const longProj = makeProject(9, 'Platform Infrastructure Redesign', {
      status: 'Pending Executive Approval',
    })
    const exactProj = makeProject(10, '12345678901234567890', {
      status: 'In Progress',
    })
    const allProjs = [...ctx.store.getAllProjects(), longProj, exactProj]
    ctx.store.getAllProjects = () => allProjs
    ctx.store.projectsByLower.set(longProj.lowerName, longProj)
    ctx.store.projectsByLower.set(exactProj.lowerName, exactProj)

    const longTask = makeTask(20, 'Audit database connection pooling across workers', {
      status: 'Waiting for External Review',
      project: longProj.originalName,
    })
    const exactTask = makeTask(21, 'Verify exact 20-char project pill', {
      status: 'In Progress',
      project: exactProj.originalName,
    })
    const allTasks = [...ctx.store.getAllTasks(), longTask, exactTask]
    ctx.store.getAllTasks = () => allTasks
    ctx.store.tasksByLower.set(longTask.lowerName, longTask)
    ctx.store.tasksByLower.set(exactTask.lowerName, exactTask)

    state.taskViewMode = 'table'
    state.activePane = 'tasks'
    renderTasksHub(container, ctx, state)

    const longTaskRow = container.querySelector('[data-latm-task-ticket="T-20"]') as HTMLElement
    expect(longTaskRow).toBeTruthy()
    const taskProjText = longTaskRow.querySelector('.latm-table-col-project .latm-row-proj-link .latm-truncate')?.textContent
    const taskProjTitle = longTaskRow.querySelector('.latm-table-col-project .latm-row-proj-link')?.getAttribute('title')
    expect(taskProjText).toBe('Platform Infrastr...')
    expect(taskProjTitle).toContain('Platform Infrastructure Redesign')

    const taskStatusPill = longTaskRow.querySelector('.latm-table-col-status .latm-proj-status-pill') as HTMLElement
    expect(taskStatusPill.querySelector('.latm-truncate')?.textContent).toBe('Waiting for Exter...')
    expect(taskStatusPill.getAttribute('title')).toBe('Status: Waiting for External Review')

    const exactTaskRow = container.querySelector('[data-latm-task-ticket="T-21"]') as HTMLElement
    expect(exactTaskRow.querySelector('.latm-table-col-project .latm-row-proj-link .latm-truncate')?.textContent).toBe(
      '12345678901234567890'
    )

      // Projects table also truncates status > 20 chars with ... and keeps full tooltip
      ; (container.querySelector('[data-latm-pane="projects"]') as HTMLButtonElement).click()
    const longProjRow = Array.from(container.querySelectorAll('.latm-proj-row')).find((el) =>
      el.textContent?.includes('P-9')
    ) as HTMLElement
    expect(longProjRow).toBeTruthy()
    const projStatusPill = longProjRow.querySelector('.latm-table-col-status .latm-proj-status-pill') as HTMLElement
    expect(projStatusPill.querySelector('.latm-truncate')?.textContent).toBe('Pending Executive...')
    expect(projStatusPill.getAttribute('title')).toBe('Status: Pending Executive Approval')

    // Styles widen Hub container and give 1fr to title while keeping fixed Status/Project columns & nowrap
    expect(STYLES).toMatch(/\.latm-hub-main-container\s+\.cp__sidebar-main-content\s*\{[^}]*max-width:\s*min\(1280px,\s*100%\)/s)
    // Shared table layouts (U-53): shared columns have the same tracks in both tables.
    expect(STYLES).toMatch(/\.latm-table-layout-task\s*\{[^}]*--latm-table-columns:\s*minmax\(360px,\s*1fr\)\s+160px\s+74px\s+154px\s+200px\s+168px;/s)
    expect(STYLES).toMatch(/\.latm-table-layout-project\s*\{[^}]*--latm-table-columns:\s*minmax\(360px,\s*1fr\)\s+160px\s+74px\s+118px\s+200px\s+168px;/s)
    expect(STYLES).toMatch(/\.latm-proj-status-pill\s*\{[^}]*white-space:\s*nowrap/s)
    expect(STYLES).toMatch(/\.latm-proj-cell-btn\s*\{[^}]*white-space:\s*nowrap/s)
  })

  it('groups the Projects pane via Display options across list, table, and grid layouts', () => {
    state.activePane = 'projects'
    state.projectPreset = 'all'
    state.projectViewMode = 'list'
    renderTasksHub(container, ctx, state)
    // U-57: ungrouped List view renders the single "All Projects" group.
    expect(
      Array.from(container.querySelectorAll('.latm-proj-group')).map((el) =>
        el.getAttribute('data-latm-project-group-key')
      )
    ).toEqual(['all'])

    ;(container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
    const pop = document.querySelector('[data-latm-mount="hub-popover"]')!
    expect(pop.querySelector('[data-latm-proj-group-opt="none"]')!.className).toContain(
      'latm-pop-grid-btn-active'
    )
    expect(pop.querySelector('[data-latm-proj-group-opt="project"]')).toBeNull()
    ;(pop.querySelector('[data-latm-proj-group-opt="statusGroup"]') as HTMLButtonElement).click()

    expect(state.projectFilter!.groupBy).toBe('statusGroup')
    const groupKeys = Array.from(container.querySelectorAll('.latm-proj-group')).map((el) =>
      el.getAttribute('data-latm-project-group-key')
    )
    expect(groupKeys).toEqual(['statusGroup:active', 'statusGroup:backlog', 'statusGroup:closed'])
    expect(container.querySelectorAll('.latm-proj-list-row').length).toBe(4)

    // Collapsing a group hides its rows and uses a key that cannot collide with Tasks groups
    const closedGroup = container.querySelector(
      '[data-latm-project-group-key="statusGroup:closed"]'
    ) as HTMLElement
    ;(closedGroup.querySelector('.latm-group-toggle') as HTMLButtonElement).click()
    expect(state.collapsedGroups.has('project-group:statusGroup:closed')).toBe(true)
    expect(container.querySelectorAll('.latm-proj-list-row').length).toBe(3)

    state.projectViewMode = 'table'
    renderTasksHub(container, ctx, state)
    expect(container.querySelectorAll('.latm-proj-group .latm-proj-row').length).toBe(3)

    state.projectViewMode = 'grid'
    renderTasksHub(container, ctx, state)
    expect(container.querySelectorAll('.latm-proj-group .latm-proj-card').length).toBe(3)
  })

  it('orders ticket number, status, and title as <Ticket Number> <Status> <Title> across Hub views (Projects table: status column only)', () => {
    state.activePane = 'tasks'
    state.taskViewMode = 'list'
    state.filter.groupBy = 'project'
    renderTasksHub(container, ctx, state)

    // Task row in list view: priority icon, ticket column, status, title area
    const taskRowLeft = container.querySelector('.latm-task-row .latm-task-row-left') as HTMLElement
    expect(taskRowLeft).toBeTruthy()
    const taskClasses = Array.from(taskRowLeft.children).map((el) => el.className.split(' ')[0])
    expect(taskClasses.indexOf('latm-task-row-ticket-col')).toBeLessThan(
      taskClasses.indexOf('latm-pill-status-btn')
    )
    expect(taskClasses.indexOf('latm-pill-status-btn')).toBeLessThan(
      taskClasses.indexOf('latm-row-title-area')
    )
    expect(taskRowLeft.querySelector('.latm-task-row-ticket-col .latm-task-row-ticket')).toBeTruthy()
    expect(taskRowLeft.querySelector('.latm-row-title-area .latm-task-row-title')).toBeTruthy()

    // Project group header: ticket, status, title
    const projGroupLeft = container.querySelector('.latm-group-header-left') as HTMLElement
    expect(projGroupLeft).toBeTruthy()
    const groupClasses = Array.from(projGroupLeft.children).map((el) => el.className.split(' ')[0])
    expect(groupClasses.indexOf('latm-group-ticket')).toBeLessThan(
      groupClasses.indexOf('latm-pill-status-btn')
    )
    expect(groupClasses.indexOf('latm-pill-status-btn')).toBeLessThan(
      groupClasses.indexOf('latm-group-title-btn')
    )

    // Projects table view: ticket column, title area; status only in the Status column
    state.activePane = 'projects'
    state.projectViewMode = 'table'
    renderTasksHub(container, ctx, state)
    const projTableCol = container.querySelector('.latm-proj-row .latm-table-col-name') as HTMLElement
    expect(projTableCol).toBeTruthy()
    expect(
      Array.from(projTableCol.children).map((el) => el.className.split(' ')[0])
    ).toEqual([
      'latm-row-select',
      'latm-drag-handle',
      'latm-task-row-ticket-col',
      'latm-row-title-area',
      'latm-row-comments-btn',
    ])
    const projTableRow = projTableCol.closest('.latm-proj-row') as HTMLElement
    expect(projTableRow.querySelector('.latm-pill-status-btn')).toBeNull()
    expect(projTableRow.querySelector('.latm-table-col-status .latm-proj-status-pill')).toBeTruthy()
    expect(projTableCol.querySelector('.latm-task-row-ticket-col .latm-task-row-ticket')).toBeTruthy()
    expect(projTableCol.querySelector('.latm-row-title-area .latm-proj-title')).toBeTruthy()

    // Projects list view: priority icon, ticket column, status, title area
    state.projectViewMode = 'list'
    renderTasksHub(container, ctx, state)
    const projListLeft = container.querySelector('.latm-proj-list-row .latm-task-row-left') as HTMLElement
    expect(projListLeft).toBeTruthy()
    const projListClasses = Array.from(projListLeft.children).map((el) => el.className.split(' ')[0])
    expect(projListClasses.indexOf('latm-task-row-ticket-col')).toBeLessThan(
      projListClasses.indexOf('latm-pill-status-btn')
    )
    expect(projListClasses.indexOf('latm-pill-status-btn')).toBeLessThan(
      projListClasses.indexOf('latm-row-title-area')
    )
    expect(projListLeft.querySelector('.latm-task-row-ticket-col .latm-task-row-ticket')).toBeTruthy()
    expect(projListLeft.querySelector('.latm-row-title-area .latm-proj-title')).toBeTruthy()

    // Projects grid view: ticket, status
    state.projectViewMode = 'grid'
    renderTasksHub(container, ctx, state)
    const projCardId = container.querySelector('.latm-proj-card-id') as HTMLElement
    expect(projCardId).toBeTruthy()
    expect(
      Array.from(projCardId.children).map((el) => el.className.split(' ')[0])
    ).toEqual(['latm-row-select', 'latm-drag-handle', 'latm-task-row-ticket', 'latm-pill-status-btn'])

    // Task ID styles match inline pill badge style and define uniform ticket column width
    expect(STYLES).toMatch(
      /\.latm-task-row-ticket-col\s*\{[^}]*width:\s*var\(--latm-ticket-col-width,\s*auto\);/s
    )
    expect(STYLES).toMatch(/\.latm-task-row-ticket\s*\{[^}]*border-radius:\s*4px;[^}]*background:\s*var\(--ls-primary-background-color/s)
    expect(STYLES).toMatch(/\.latm-group-ticket\s*\{[^}]*border-radius:\s*4px;[^}]*background:\s*var\(--ls-primary-background-color/s)
  })

  it('sizes --latm-ticket-col-width to the widest ticket pill without stretching narrower pills', () => {
    const customTasks = [makeTask(1, 'Short ID'), makeTask(10000, 'Long ID')]
    ctx.store.getAllTasks = () => customTasks
    state.activePane = 'tasks'
    state.taskViewMode = 'list'
    renderTasksHub(container, ctx, state)

    const listBody = container.querySelector('.latm-hub-body') as HTMLElement
    expect(listBody).toBeTruthy()
    // In jsdom (no layout engine), fallback uses the widest ticket string length (7 chars for "T-10000")
    expect(listBody.style.getPropertyValue('--latm-ticket-col-width')).toBe('max(34px, calc(7ch + 12px))')

    // When layout widths are available, --latm-ticket-col-width uses the widest measured pill in px
    const pills = Array.from(listBody.querySelectorAll<HTMLElement>('.latm-task-row-ticket'))
    expect(pills.length).toBe(2)
    pills[0]!.getBoundingClientRect = () => ({ width: 34 }) as DOMRect
    pills[1]!.getBoundingClientRect = () => ({ width: 63.4 }) as DOMRect

    syncTicketColumnWidth(listBody)
    expect(listBody.style.getPropertyValue('--latm-ticket-col-width')).toBe('64px')
    expect(pills[0]!.parentElement?.className).toBe('latm-task-row-ticket-col')
    expect(pills[1]!.parentElement?.className).toBe('latm-task-row-ticket-col')
  })

  describe('row heights across re-renders (content-visibility scroll stability)', () => {
    const rowSizes = (root: ParentNode) =>
      Object.fromEntries(
        Array.from(root.querySelectorAll<HTMLElement>('.latm-task-row[data-latm-task-ticket]')).map((r) => [
          r.getAttribute('data-latm-task-ticket'),
          r.style.getPropertyValue('contain-intrinsic-size'),
        ])
      )

    beforeEach(() => {
      // jsdom has no layout: give T-1 a taller "real" height than the other rows.
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const t = this.isConnected ? this.getAttribute('data-latm-task-ticket') : null
        const height = t === 'T-1' ? 54 : t ? 39 : 0
        return { top: 0, bottom: height, height, left: 0, right: 0, width: 0 } as DOMRect
      })
    })

    afterEach(() => vi.restoreAllMocks())

    it('renderTasksHub carries each row height onto its replacement row', () => {
      state.activePane = 'tasks'
      state.preset = 'all'
      renderTasksHub(container, ctx, state)
      expect(Object.values(rowSizes(container)).every((v) => v === '')).toBe(true)

      renderTasksHub(container, ctx, state)
      const sizes = rowSizes(container)
      expect(sizes['T-1']).toBe('auto 54px')
      expect(sizes['T-4']).toBe('auto 39px')
    })

    it('a subtask toggle re-render keeps existing row heights and leaves new subtask rows on the default', () => {
      const parent = makeTask(10, 'Parent task', { status: 'TODO' })
      const child = makeTask(11, 'Child task', { status: 'TODO', parentTask: parent.originalName })
      for (const item of [parent, child]) {
        ctx.store.getAllTasks().push(item)
        ctx.store.tasksByLower.set(item.lowerName, item)
      }
      state.activePane = 'tasks'
      renderTasksHub(container, ctx, state)

      const toggle = container.querySelector<HTMLElement>('[data-latm-subtask-toggle="T-10"]')!
      toggle.click()

      const sizes = rowSizes(container)
      expect(container.querySelector('[data-latm-task-ticket="T-11"]')).toBeTruthy()
      expect(sizes['T-1']).toBe('auto 54px')
      expect(sizes['T-10']).toBe('auto 39px')
      expect(sizes['T-11']).toBe('')
    })
  })
})
