import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { formatJournalDateLink, formatShortDateDisplay } from '../model/dates'
import type { ProjectRecord } from '../model/types'
import { getDefaultStatusName } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveDatePicker } from '../ui/datePicker'
import { closeActiveModal, openCreateProjectModal, openCreateTaskModal } from '../ui/modals'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveStatusPopover } from '../ui/statusPopover'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
} from './helpers/factories'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('create modals: interactive property pickers', () => {
  let createTaskSpy: Mock<UiContext['mutations']['createTask']>
  let createProjectSpy: Mock<UiContext['mutations']['createProject']>
  let ctx: UiContext

  beforeEach(() => {
    document.body.innerHTML = ''
    const projects = [
      createProjectRecord({ numericId: 1, title: 'Alpha Platform', status: 'Active', priority: 'High' }),
      createProjectRecord({ numericId: 2, title: 'Mobile Redesign', status: 'Planned', priority: 'Medium' }),
    ]
    const store = createMockStore({ projects })
    store.allLabels = new Set<string>(['backend', 'frontend'])

    createTaskSpy = vi.fn(async (input) => ({
      task: {
        entityType: 'task',
        order: null,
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
        statusHistory: [],
        propsExpanded: false,
        tasksExpanded: false,
        customProperties: {},
        commentCount: 0,
        commentsBlockUuid: null,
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
        order: null,
        rawBlock1Content: null,
        hasPropertiesBlock: true,
        statusHistory: [],
        propsExpanded: false,
        tasksExpanded: false,
        customProperties: {},
        commentCount: 0,
        commentsBlockUuid: null,
      }
      store.upsertLocalEntity(created)
      return { project: created, titleChanged: false }
    })

    ctx = createMockUiContext({
      store,
      mutations: createMockMutations(
        { createTask: createTaskSpy, createProject: createProjectSpy },
        { store }
      ),
    })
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
    const clearBtn = datePop.querySelector('.latm-dp-input-wrap [data-latm-date-clear]') as HTMLButtonElement
    clearBtn.click()
    expect(schedBtn.textContent).toContain('No date')

    await submitModal()
    expect(createTaskSpy.mock.calls[0][0].scheduled).toBeNull()
    expect(createTaskSpy.mock.calls[0][0].due).toBe(tomorrowLink)
  })

  it('Escape closes the labels edit menu (U-29) first, then the picker, then the modal', () => {
    openCreateTaskModal(ctx)
    const labelsField = document.querySelector('[data-latm-field="labels"]') as HTMLElement
    ;(labelsField.querySelector('button') as HTMLButtonElement).click()
    ;(document.querySelector('[data-latm-option-edit="backend"]') as HTMLButtonElement).click()
    const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(document.querySelector('[data-latm-option-edit-menu]')).not.toBeNull()
    esc()
    expect(document.querySelector('[data-latm-option-edit-menu]')).toBeNull()
    expect(document.querySelector('[data-latm-mount="picker-popover"]')).not.toBeNull()
    expect(document.querySelector('.latm-modal')).not.toBeNull()
    esc()
    expect(document.querySelector('[data-latm-mount="picker-popover"]')).toBeNull()
    expect(document.querySelector('.latm-modal')).not.toBeNull()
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
  describe('openCreateProjectModal (U-49)', () => {
    const modals = () => document.querySelectorAll('.latm-modal')
    const field = <T extends HTMLElement>(name: string, root: ParentNode = document) =>
      root.querySelector(`[data-latm-field="${name}"]`) as T
    const popoverItem = (text: string) =>
      Array.from(document.querySelectorAll('[data-latm-mount="picker-popover"] .latm-popover-item')).find((el) =>
        el.textContent?.includes(text)
      ) as HTMLButtonElement
    const quickBtn = (text: string) =>
      Array.from(document.querySelectorAll('[data-latm-mount="date-popover"] .latm-dp-quick-btn')).find(
        (b) => b.textContent === text
      ) as HTMLButtonElement
    const esc = () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    const chips = () =>
      Array.from(field('labels').querySelectorAll('.latm-label-chip')).map((el) => el.textContent)
    const submitProject = async () => {
      ;(document.querySelector('.latm-modal .latm-btn-primary') as HTMLButtonElement).click()
      await vi.waitFor(() => {
        expect(createProjectSpy).toHaveBeenCalledTimes(1)
      })
      return createProjectSpy.mock.calls[0][0]
    }
    const openLabels = () => (field('labels').querySelector('button') as HTMLButtonElement).click()

    it('renders shared picker triggers (no selects or text inputs) with the default project status', () => {
      openCreateProjectModal(ctx)
      const modal = document.querySelector('.latm-modal') as HTMLElement
      expect(modal.querySelectorAll('select')).toHaveLength(0)
      // Only the title remains a text input.
      expect(modal.querySelectorAll('input')).toHaveLength(1)
      for (const name of ['status', 'priority', 'start-date', 'target-date']) {
        expect(field(name, modal).classList.contains('latm-picker-trigger')).toBe(true)
      }
      expect(field('status').textContent).toContain(getDefaultStatusName('project', ctx.store.settings))
      expect(field('status').querySelector('svg')).not.toBeNull()
      expect(field('priority').textContent).toContain('No Priority')
      expect(field('priority').classList.contains('latm-picker-trigger-muted')).toBe(true)
      expect(field('start-date').textContent).toContain('No date')
      expect(field('target-date').textContent).toContain('No date')
      expect(field('labels').textContent).toContain('Add labels...')
    })

    it('honors defaults.status and submits untouched defaults', async () => {
      openCreateProjectModal(ctx, { status: 'Planned' })
      setTitle('Defaults project')
      expect(field('status').textContent).toContain('Planned')
      const input = await submitProject()
      expect(input).toMatchObject({
        title: 'Defaults project',
        status: 'Planned',
        priority: null,
        startDate: null,
        targetDate: null,
        labels: [],
      })
    })

    it('selects status and priority from the shared popovers and submits them', async () => {
      openCreateProjectModal(ctx)
      setTitle('Picked project')

      field('status').click()
      const statusPop = document.querySelector('[data-latm-mount="status-popover"]') as HTMLElement
      expect(statusPop.getAttribute('aria-label')).toBe('Select project status')
      expect(statusPop.querySelector('[data-status-name="On Hold"]')).not.toBeNull()
      ;(statusPop.querySelector('[data-status-name="Planned"]') as HTMLButtonElement).click()
      expect(document.querySelector('[data-latm-mount="status-popover"]')).toBeNull()
      expect(field('status').textContent).toContain('Planned')

      field('priority').click()
      popoverItem('Urgent').click()
      expect(field('priority').textContent).toContain('Urgent')
      expect(field('priority').classList.contains('latm-picker-trigger-muted')).toBe(false)

      const input = await submitProject()
      expect(input.status).toBe('Planned')
      expect(input.priority).toBe('Urgent')
    })

    it('clears priority back to No Priority', async () => {
      openCreateProjectModal(ctx)
      setTitle('Cleared priority')
      field('priority').click()
      popoverItem('High').click()
      field('priority').click()
      popoverItem('No Priority').click()
      expect(field('priority').textContent).toContain('No Priority')
      expect((await submitProject()).priority).toBeNull()
    })

    it('picks and clears start/target dates and submits journal links', async () => {
      openCreateProjectModal(ctx)
      setTitle('Dated project')
      const today = new Date()
      const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
      const todayLink = formatJournalDateLink(today, 'MMM do, yyyy')
      const tomorrowLink = formatJournalDateLink(tomorrow, 'MMM do, yyyy')

      field('start-date').click()
      quickBtn('Today').click()
      expect(field('start-date').textContent).toContain(formatShortDateDisplay(todayLink))

      field('target-date').click()
      quickBtn('Tomorrow').click()
      expect(field('target-date').textContent).toContain(formatShortDateDisplay(tomorrowLink))

      field('start-date').click()
      document.querySelector<HTMLElement>('.latm-dp-input-wrap [data-latm-date-clear]')!.click()
      expect(field('start-date').textContent).toContain('No date')

      const input = await submitProject()
      expect(input.startDate).toBeNull()
      expect(input.targetDate).toBe(tomorrowLink)
    })

    it('toggles, creates and removes labels as chips and submits them', async () => {
      openCreateProjectModal(ctx)
      setTitle('Labelled project')
      openLabels()
      popoverItem('frontend').click()
      const search = document.querySelector('[data-latm-mount="picker-popover"] .latm-popover-search') as HTMLInputElement
      search.value = 'q4'
      search.dispatchEvent(new Event('input', { bubbles: true }))
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      expect(chips()).toEqual(['frontend', 'q4'])
      expect(field('labels').textContent).toContain('+')

      // Deselect one from the Selected section.
      ;(document.querySelector('[data-latm-labels-selected-row="frontend"] [data-latm-label-remove]') as HTMLButtonElement).click()
      expect(chips()).toEqual(['q4'])

      expect((await submitProject()).labels).toEqual(['q4'])
    })

    it('keeps selected labels in sync when a label is renamed or deleted from the picker', async () => {
      openCreateProjectModal(ctx)
      setTitle('Edited labels')
      openLabels()
      popoverItem('backend').click()
      popoverItem('frontend').click()
      expect(chips()).toEqual(['backend', 'frontend'])

      const menu = () => document.querySelector('[data-latm-option-edit-menu]') as HTMLElement
      ;(document.querySelector('[data-latm-option-edit="backend"]') as HTMLButtonElement).click()
      ;(menu().querySelector('[data-latm-option-rename-input]') as HTMLInputElement).value = 'api'
      ;(menu().querySelector('[data-latm-option-rename-save]') as HTMLButtonElement).click()
      expect(chips()).toEqual(['api', 'frontend'])

      ;(document.querySelector('[data-latm-option-edit="frontend"]') as HTMLButtonElement).click()
      ;(menu().querySelector('[data-latm-option-delete]') as HTMLButtonElement).click()
      ;(menu().querySelector('[data-latm-option-delete-confirm]') as HTMLButtonElement).click()
      expect(chips()).toEqual(['api'])

      expect((await submitProject()).labels).toEqual(['api'])
    })

    it('opening a picker closes the other one; Escape and backdrop clicks dismiss popovers before the modal', async () => {
      openCreateProjectModal(ctx)
      field('status').click()
      expect(document.querySelector('[data-latm-mount="status-popover"]')).not.toBeNull()
      field('start-date').click()
      expect(document.querySelector('[data-latm-mount="status-popover"]')).toBeNull()
      expect(document.querySelector('[data-latm-mount="date-popover"]')).not.toBeNull()

      esc()
      expect(document.querySelector('[data-latm-mount="date-popover"]')).toBeNull()
      expect(modals()).toHaveLength(1)

      // Labels edit menu closes before the picker, the picker before the modal.
      openLabels()
      ;(document.querySelector('[data-latm-option-edit="backend"]') as HTMLButtonElement).click()
      esc()
      expect(document.querySelector('[data-latm-option-edit-menu]')).toBeNull()
      expect(document.querySelector('[data-latm-mount="picker-popover"]')).not.toBeNull()
      esc()
      expect(document.querySelector('[data-latm-mount="picker-popover"]')).toBeNull()
      expect(modals()).toHaveLength(1)

      field('priority').click()
      await tick()
      const backdrop = document.querySelector('[data-latm-mount="modal"]') as HTMLElement
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      expect(document.querySelector('[data-latm-mount="picker-popover"]')).toBeNull()
      expect(modals()).toHaveLength(1)

      esc()
      expect(modals()).toHaveLength(0)
    })

    it('stacks over an open modal with stack: true and closes only itself', async () => {
      openCreateTaskModal(ctx)
      const onCreated = vi.fn()
      openCreateProjectModal(ctx, { stack: true, onCreated })
      expect(modals()).toHaveLength(2)
      const projectModal = modals()[1] as HTMLElement
      ;(field('status', projectModal) as HTMLButtonElement).click()
      esc()
      expect(modals()).toHaveLength(2)

      ;(projectModal.querySelector('input.latm-input') as HTMLInputElement).value = 'Stacked'
      ;(projectModal.querySelector('.latm-btn-primary') as HTMLButtonElement).click()
      await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1))
      expect(modals()).toHaveLength(1)
      expect(field('project', modals()[0]).textContent).toContain('No Project')
    })
  })
})
