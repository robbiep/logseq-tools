import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { formatJournalDateLink, formatShortDateDisplay } from '../model/dates'
import type { ProjectRecord } from '../model/types'
import { getDefaultStatusName } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActiveDatePicker } from '../ui/datePicker'
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal, openCreateProjectModal } from '../ui/modals'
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
        { createProject: createProjectSpy },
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

    it('starts with the values it is opened with, and creates the project with them (T-21313)', async () => {
      openCreateProjectModal(ctx, {
        priority: 'High',
        startDate: '[[Dec 28th, 2026]]',
        targetDate: '[[Dec 30th, 2026]]',
        labels: ['web'],
      })
      expect(field('priority').textContent).toContain('High')
      expect(chips()).toEqual(['web'])
      const title = document.querySelector<HTMLInputElement>('.latm-modal input')!
      title.value = 'Site'
      title.dispatchEvent(new Event('input', { bubbles: true }))
      await submitProject()
      expect(createProjectSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          priority: 'High',
          startDate: '[[Dec 28th, 2026]]',
          targetDate: '[[Dec 30th, 2026]]',
          labels: ['web'],
        })
      )
    })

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
      expect(modals()[0].querySelector('[data-latm-create-task-title]')).not.toBeNull()
    })
  })
})
