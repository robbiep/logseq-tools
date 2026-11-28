import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatJournalDateLink, formatShortDateDisplay } from '../model/dates'
import type { ProjectRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveDatePicker } from '../ui/datePicker'
import { closeActiveModal, openCreateTaskModal } from '../ui/modals'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('openCreateTaskModal interactive property pickers', () => {
  let createTaskSpy: ReturnType<typeof vi.fn>
  let createProjectSpy: ReturnType<typeof vi.fn>
  let projects: ProjectRecord[]
  let ctx: UiContext

  beforeEach(() => {
    document.body.innerHTML = ''
    projects = [
      {
        entityType: 'project',
        originalName: 'Projects/(P-1) Alpha Platform',
        lowerName: 'projects/(p-1) alpha platform',
        ticketId: 'P-1',
        numericId: 1,
        title: 'Alpha Platform',
        status: 'Active',
        priority: 'High',
        startDate: null,
        targetDate: null,
        labels: [],
        rawBlock1Content: null,
        hasPropertiesBlock: true,
      },
      {
        entityType: 'project',
        originalName: 'Projects/(P-2) Mobile Redesign',
        lowerName: 'projects/(p-2) mobile redesign',
        ticketId: 'P-2',
        numericId: 2,
        title: 'Mobile Redesign',
        status: 'Planned',
        priority: 'Medium',
        startDate: null,
        targetDate: null,
        labels: [],
        rawBlock1Content: null,
        hasPropertiesBlock: true,
      },
    ]

    createTaskSpy = vi.fn(async (input) => ({
      task: {
        entityType: 'task',
        originalName: `Tasks/(T-1) ${input.title}`,
        lowerName: `tasks/(t-1) ${input.title}`.toLowerCase(),
        ticketId: 'T-1',
        numericId: 1,
        title: input.title,
        status: input.status ?? 'Todo',
        project: input.project ?? null,
        priority: input.priority ?? null,
        scheduled: input.scheduled ?? null,
        due: input.due ?? null,
        parentTask: input.parentTask ?? null,
        labels: input.labels ?? [],
        rawBlock1Content: null,
        hasPropertiesBlock: true,
      },
      titleChanged: false,
    }))

    createProjectSpy = vi.fn(async (input) => {
      const created: ProjectRecord = {
        entityType: 'project',
        originalName: `Projects/(P-3) ${input.title}`,
        lowerName: `projects/(p-3) ${input.title}`.toLowerCase(),
        ticketId: 'P-3',
        numericId: 3,
        title: input.title,
        status: input.status ?? 'Active',
        priority: input.priority ?? null,
        startDate: input.startDate ?? null,
        targetDate: input.targetDate ?? null,
        labels: input.labels ?? [],
        rawBlock1Content: null,
        hasPropertiesBlock: true,
      }
      projects.push(created)
      return { project: created, titleChanged: false }
    })

    ctx = {
      doc: document,
      store: {
        settings: DEFAULT_SETTINGS,
        dateFormat: 'MMM do, yyyy',
        startOfWeek: 0,
        allLabels: new Set<string>(['backend', 'frontend']),
        getAllTasks: () => [],
        getAllProjects: () => projects,
        getProject: (name: string) =>
          projects.find((p) => p.lowerName === name.toLowerCase()) ?? null,
      } as unknown as UiContext['store'],
      mutations: {
        createTask: createTaskSpy,
        createProject: createProjectSpy,
      } as unknown as UiContext['mutations'],
      todoSync: {} as UiContext['todoSync'],
      openPage: vi.fn(),
      showToast: vi.fn(),
      copyToClipboard: vi.fn(),
      isRawPropsShownForPage: () => false,
      toggleRawPropsForPage: vi.fn(),
      openCreateTaskModal: vi.fn(),
      openCreateProjectModal: vi.fn(),
      openPromoteModalForBlock: vi.fn(),
      openPromoteModalForItem: vi.fn(),
      openConfirmDeleteTask: vi.fn(),
      openConfirmDeleteProject: vi.fn(),
      openLegacyDrawer: vi.fn(),
      openSettingsDrawer: vi.fn(),
      openTicketConflictModal: vi.fn(),
    }
  })

  afterEach(() => {
    closeActiveStatusPopover()
    closeActivePicker()
    closeActiveDatePicker()
    closeActiveModal()
    document.body.innerHTML = ''
  })

  const setTitle = (title: string) => {
    const titleInput = document.querySelector('.latm-modal input.latm-input') as HTMLInputElement
    titleInput.value = title
    return titleInput
  }

  const submitModal = async () => {
    const submitBtn = document.querySelector('.latm-modal .latm-btn-primary') as HTMLButtonElement
    submitBtn.click()
    await vi.waitFor(() => {
      expect(createTaskSpy).toHaveBeenCalledTimes(1)
    })
  }

  it('renders no <select> elements and displays all 6 property triggers with defaults', () => {
    openCreateTaskModal(ctx, {
      status: 'In Progress',
      priority: 'High',
      project: 'Projects/(P-2) Mobile Redesign',
    })

    const modal = document.querySelector('.latm-modal') as HTMLElement
    expect(modal).not.toBeNull()
    expect(modal.querySelectorAll('select')).toHaveLength(0)

    const statusBtn = modal.querySelector('[data-latm-field="status"]') as HTMLButtonElement
    const prioBtn = modal.querySelector('[data-latm-field="priority"]') as HTMLButtonElement
    const projBtn = modal.querySelector('[data-latm-field="project"]') as HTMLButtonElement
    const schedBtn = modal.querySelector('[data-latm-field="scheduled"]') as HTMLButtonElement
    const dueBtn = modal.querySelector('[data-latm-field="due"]') as HTMLButtonElement
    const labelsField = modal.querySelector('[data-latm-field="labels"]') as HTMLElement

    expect(statusBtn.textContent).toContain('In Progress')
    expect(prioBtn.textContent).toContain('High')
    expect(projBtn.textContent).toContain('[P-2] Mobile Redesign')
    expect(schedBtn.textContent).toContain('No date')
    expect(dueBtn.textContent).toContain('No date')
    expect(labelsField.textContent).toContain('Add labels...')
  })

  it('opens status context menu, updates trigger, and submits chosen status', async () => {
    openCreateTaskModal(ctx)
    setTitle('Implement status picker')

    const statusBtn = document.querySelector('[data-latm-field="status"]') as HTMLButtonElement
    statusBtn.click()

    const popover = document.querySelector('[data-latm-mount="status-popover"]') as HTMLElement
    expect(popover).not.toBeNull()

    const inProgressOpt = popover.querySelector('[data-status-name="In Progress"]') as HTMLButtonElement
    expect(inProgressOpt).not.toBeNull()
    inProgressOpt.click()

    expect(document.querySelector('[data-latm-mount="status-popover"]')).toBeNull()
    expect(statusBtn.textContent).toContain('In Progress')

    await submitModal()
    expect(createTaskSpy.mock.calls[0][0].status).toBe('In Progress')
  })

  it('opens priority picker, selects and clears priority, and submits', async () => {
    openCreateTaskModal(ctx)
    setTitle('Check priority')

    const prioBtn = document.querySelector('[data-latm-field="priority"]') as HTMLButtonElement
    prioBtn.click()

    let popover = document.querySelector('[data-latm-mount="picker-popover"]') as HTMLElement
    expect(popover).not.toBeNull()
    const urgentOpt = Array.from(popover.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('Urgent')
    ) as HTMLButtonElement
    urgentOpt.click()

    expect(document.querySelector('[data-latm-mount="picker-popover"]')).toBeNull()
    expect(prioBtn.textContent).toContain('Urgent')

    // Re-open and clear to No Priority
    prioBtn.click()
    popover = document.querySelector('[data-latm-mount="picker-popover"]') as HTMLElement
    const noneOpt = Array.from(popover.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('No Priority')
    ) as HTMLButtonElement
    noneOpt.click()

    expect(prioBtn.textContent).toContain('No Priority')

    await submitModal()
    expect(createTaskSpy.mock.calls[0][0].priority).toBeNull()
  })

  it('opens filterable project context menu, filters projects, selects one, and submits', async () => {
    openCreateTaskModal(ctx)
    setTitle('Filter project test')

    const projBtn = document.querySelector('[data-latm-field="project"]') as HTMLButtonElement
    projBtn.click()

    const popover = document.querySelector('[data-latm-mount="picker-popover"]') as HTMLElement
    expect(popover).not.toBeNull()

    const searchInput = popover.querySelector('.latm-popover-search') as HTMLInputElement
    expect(searchInput).not.toBeNull()

    searchInput.value = 'mobile'
    searchInput.dispatchEvent(new Event('input', { bubbles: true }))

    const items = Array.from(popover.querySelectorAll('.latm-popover-item')).filter(
      (el) => (el as HTMLElement).dataset.latmCreateProject !== 'true'
    )
    expect(items).toHaveLength(1)
    expect(items[0].textContent).toContain('[P-2] Mobile Redesign')

    ;(items[0] as HTMLButtonElement).click()
    expect(document.querySelector('[data-latm-mount="picker-popover"]')).toBeNull()
    expect(projBtn.textContent).toContain('[P-2] Mobile Redesign')

    await submitModal()
    expect(createTaskSpy.mock.calls[0][0].project).toBe('Projects/(P-2) Mobile Redesign')
  })

  it('creates a project directly by typed name from the project picker without opening a New Project dialog', async () => {
    openCreateTaskModal(ctx)
    setTitle('Task for inline created project')

    const projBtn = document.querySelector('[data-latm-field="project"]') as HTMLButtonElement
    projBtn.click()

    const popover = document.querySelector('[data-latm-mount="picker-popover"]') as HTMLElement
    const searchInput = popover.querySelector('.latm-popover-search') as HTMLInputElement

    // Clicking "New Project..." when empty focuses the search input without closing the picker
    const emptyNewBtn = Array.from(popover.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('New Project...')
    ) as HTMLButtonElement
    expect(emptyNewBtn).not.toBeUndefined()
    emptyNewBtn.click()
    expect(document.querySelector('[data-latm-mount="picker-popover"]')).not.toBeNull()
    expect(document.querySelectorAll('.latm-modal')).toHaveLength(1)

    // Typing a new project name shows Create "Q1 Roadmap" and creates it directly on click
    searchInput.value = 'Q1 Roadmap'
    searchInput.dispatchEvent(new Event('input', { bubbles: true }))

    const createBtn = Array.from(popover.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('Create "Q1 Roadmap"')
    ) as HTMLButtonElement
    expect(createBtn).not.toBeUndefined()
    createBtn.click()

    await vi.waitFor(() => {
      expect(createProjectSpy).toHaveBeenCalledTimes(1)
      expect(projBtn.textContent).toContain('[P-3] Q1 Roadmap')
    })
    expect(createProjectSpy.mock.calls[0][0].title).toBe('Q1 Roadmap')
    expect(document.querySelectorAll('.latm-modal')).toHaveLength(1)

    await submitModal()
    expect(createTaskSpy.mock.calls[0][0].project).toBe('Projects/(P-3) Q1 Roadmap')
  })

  it('opens date pickers for scheduled and due dates, supports quick buttons & clear, and submits formatted links', async () => {
    openCreateTaskModal(ctx)
    setTitle('Date picker task')

    const today = new Date()
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
    const todayLink = formatJournalDateLink(today, 'MMM do, yyyy')
    const tomorrowLink = formatJournalDateLink(tomorrow, 'MMM do, yyyy')

    const schedBtn = document.querySelector('[data-latm-field="scheduled"]') as HTMLButtonElement
    schedBtn.click()

    let datePop = document.querySelector('[data-latm-mount="date-popover"]') as HTMLElement
    expect(datePop).not.toBeNull()
    const todayBtn = Array.from(datePop.querySelectorAll('.latm-dp-quick-btn')).find(
      (b) => b.textContent === 'Today'
    ) as HTMLButtonElement
    todayBtn.click()
    expect(schedBtn.textContent).toContain(formatShortDateDisplay(todayLink))

    const dueBtn = document.querySelector('[data-latm-field="due"]') as HTMLButtonElement
    dueBtn.click()
    datePop = document.querySelector('[data-latm-mount="date-popover"]') as HTMLElement
    const tomorrowBtn = Array.from(datePop.querySelectorAll('.latm-dp-quick-btn')).find(
      (b) => b.textContent === 'Tomorrow'
    ) as HTMLButtonElement
    tomorrowBtn.click()
    expect(dueBtn.textContent).toContain(formatShortDateDisplay(tomorrowLink))

    // Clear scheduled date
    schedBtn.click()
    datePop = document.querySelector('[data-latm-mount="date-popover"]') as HTMLElement
    const clearBtn = Array.from(datePop.querySelectorAll('.latm-dp-quick-btn')).find(
      (b) => b.textContent === 'Clear'
    ) as HTMLButtonElement
    clearBtn.click()
    expect(schedBtn.textContent).toContain('No date')

    await submitModal()
    expect(createTaskSpy.mock.calls[0][0].scheduled).toBeNull()
    expect(createTaskSpy.mock.calls[0][0].due).toBe(tomorrowLink)
  })

  it('opens labels picker, toggles existing and creates new labels live, and submits array', async () => {
    openCreateTaskModal(ctx)
    setTitle('Labels task')

    const labelsField = document.querySelector('[data-latm-field="labels"]') as HTMLElement
    const triggerBtn = labelsField.querySelector('button') as HTMLButtonElement
    triggerBtn.click()

    const popover = document.querySelector('[data-latm-mount="picker-popover"]') as HTMLElement
    expect(popover).not.toBeNull()

    const backendOpt = Array.from(popover.querySelectorAll('.latm-popover-item')).find((el) =>
      el.textContent?.includes('backend')
    ) as HTMLButtonElement
    backendOpt.click()

    // Create a new label via search + Enter
    const searchInput = popover.querySelector('.latm-popover-search') as HTMLInputElement
    searchInput.value = 'urgent-fix'
    searchInput.dispatchEvent(new Event('input', { bubbles: true }))
    searchInput.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )

    const chips = Array.from(labelsField.querySelectorAll('.latm-label-chip')).map(
      (el) => el.textContent
    )
    expect(chips).toEqual(['backend', 'urgent-fix'])

    await submitModal()
    expect(createTaskSpy.mock.calls[0][0].labels).toEqual(['backend', 'urgent-fix'])
  })

  it('dismisses only the open popover on first Escape or backdrop click, then closes modal on second', async () => {
    openCreateTaskModal(ctx)

    // 1. Escape closes popover first, then modal
    const statusBtn = document.querySelector('[data-latm-field="status"]') as HTMLButtonElement
    statusBtn.click()
    expect(document.querySelector('[data-latm-mount="status-popover"]')).not.toBeNull()

    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
    expect(document.querySelector('[data-latm-mount="status-popover"]')).toBeNull()
    expect(document.querySelector('[data-latm-mount="modal"]')).not.toBeNull()

    // 2. Backdrop click closes open popover without closing modal
    const projBtn = document.querySelector('[data-latm-field="project"]') as HTMLButtonElement
    projBtn.click()
    await tick()
    expect(document.querySelector('[data-latm-mount="picker-popover"]')).not.toBeNull()

    const backdrop = document.querySelector('[data-latm-mount="modal"]') as HTMLElement
    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    expect(document.querySelector('[data-latm-mount="picker-popover"]')).toBeNull()
    expect(document.querySelector('[data-latm-mount="modal"]')).not.toBeNull()

    // Second backdrop click (now with no popover open) closes the modal
    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(document.querySelector('[data-latm-mount="modal"]')).toBeNull()
  })
})
