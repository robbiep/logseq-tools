/**
 * U-44: configured custom properties in the New Task / New Project modals — rendering by
 * `appliesTo`, per-type controls on the shared header editors (no F1.6 actions), validation,
 * popover interplay with the modal, and persistence in the initial Block 1 write. The editors'
 * own behavior (page-filter / DT-5 checks, link and number rules) is covered by
 * `customPropertiesUi` and `linkProperty`; here only the modal wiring is.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { formatJournalDateLink } from '../model/dates'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { closeActiveDatePicker } from '../ui/datePicker'
import { closeActiveModal, openCreateProjectModal, openCreateTaskModal } from '../ui/modals'
import { closeActivePageAutocomplete } from '../ui/pageAutocomplete'
import { closeActivePicker } from '../ui/pickers'
import {
  createMockMutations,
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { createFakeLogseq, installFakeLogseq } from './helpers/logseqFake'
import { clickValue, pressEnter as pressPickerEnter, type as typeInPicker } from './helpers/optionPicker'

const DEFS: CustomPropertyDef[] = [
  { key: 'phase', label: 'Phase', type: 'select', appliesTo: 'both', options: [{ value: 'Alpha', color: '#ff0000' }, { value: 'Beta' }] },
  { key: 'areas', label: 'Areas', type: 'multi-select', appliesTo: 'task', options: [{ value: 'UI' }, { value: 'API' }] },
  { key: 'budget', label: 'Budget', type: 'number', appliesTo: 'task' },
  { key: 'notes', label: 'Notes', type: 'text', appliesTo: 'task' },
  { key: 'deadline', label: 'Deadline', type: 'date', appliesTo: 'task' },
  { key: 'billable', label: 'Billable', type: 'checkbox', appliesTo: 'task' },
  { key: 'owner', label: 'Owner', type: 'page-link', appliesTo: 'task' },
  { key: 'reviewers', label: 'Reviewers', type: 'page-link', appliesTo: 'task', multiple: true },
  { key: 'spec', label: 'Spec', type: 'link', appliesTo: 'task' },
  { key: 'sponsor', label: 'Sponsor', type: 'text', appliesTo: 'project' },
]

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)
const field = (key: string) => q(`[data-latm-cprop-field="${key}"]`)!
const trigger = (key: string) => q<HTMLButtonElement>(`[data-latm-field="cprop-${key}"]`)!
const input = (key: string) => q<HTMLInputElement>(`[data-latm-cprop-input="${key}"]`)!
const linkTitle = () => q<HTMLInputElement>('[data-latm-cprop-link-title="spec"]')!
const fieldError = (key: string) => field(key).querySelector<HTMLElement>('.latm-form-error')!
const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
const nodePopover = () => q('[data-latm-mount="custom-property-popover"]')
const noActions = (root: ParentNode | null) => expect(root!.querySelector('[data-latm-prop-action]')).toBeNull()
const setValue = (el: HTMLInputElement, value: string) => {
  el.value = value
  el.dispatchEvent(new Event('input'))
}
const pressEnter = (el: HTMLElement) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
/** Types `name` into the open Page link picker of `key` and presses Enter. */
const pickPage = (key: string, name: string) => {
  const el = input(key)
  setValue(el, name)
  pressEnter(el)
}
/** Fills the title and clicks Create. */
const clickCreate = () => {
  q<HTMLInputElement>('.latm-modal input.latm-input')!.value = 'Thing'
  q<HTMLButtonElement>('.latm-modal .latm-btn-primary')!.click()
}

describe('create modals: custom properties (U-44)', () => {
  let ctx: UiContext
  let createSpy: Mock

  const buildCtx = (defs: CustomPropertyDef[], extra: Partial<UiContext> = {}) => {
    const store = createMockStore({ settings: { customProperties: defs } })
    createSpy = vi.fn(async (inp: { title: string }) => ({
      task: createTaskRecord({ numericId: 1, title: inp.title }) as TaskRecord,
      project: createProjectRecord({ numericId: 1, title: inp.title }) as ProjectRecord,
      titleChanged: false,
    }))
    ctx = createMockUiContext({
      store,
      mutations: createMockMutations({ createTask: createSpy, createProject: createSpy }, { store }),
      ...extra,
    })
  }

  /** Creates, returning the `extraProperties` passed to `createTask` / `createProject`. */
  const submit = async () => {
    clickCreate()
    await vi.waitFor(() => expect(createSpy).toHaveBeenCalledTimes(1))
    return createSpy.mock.calls[0][0].extraProperties
  }

  beforeEach(() => {
    document.body.innerHTML = ''
    buildCtx(DEFS)
  })

  afterEach(() => {
    closeActivePicker()
    closeActiveDatePicker()
    closeActivePageAutocomplete()
    closeActiveModal()
    document.body.innerHTML = ''
  })

  describe('rendering by appliesTo', () => {
    it('New Task lists task and both definitions in definition order, each with its control', () => {
      openCreateTaskModal(ctx)
      const section = q('[data-latm-custom-properties]')!
      expect(Array.from(section.querySelectorAll('.latm-form-label')).map((l) => l.textContent)).toEqual([
        'Phase', 'Areas', 'Budget', 'Notes', 'Deadline', 'Billable', 'Owner', 'Reviewers', 'Spec',
      ])
      expect(field('spec').closest('.latm-form-field')!.classList.contains('latm-form-field-wide')).toBe(true)
      expect(input('notes').tagName).toBe('INPUT')
      expect(input('budget').inputMode).toBe('decimal')
      expect(input('spec').placeholder).toBe('URL')
      expect(trigger('phase').textContent).toContain('Select...')
      expect(trigger('areas').textContent).toContain('Select...')
      expect(trigger('deadline').textContent).toContain('No date')
      expect(trigger('owner').textContent).toContain('No page')
      expect(trigger('reviewers').textContent).toContain('No pages')
      expect(trigger('billable').getAttribute('role')).toBe('checkbox')
      expect(trigger('billable').getAttribute('aria-checked')).toBe('false')
    })

    it('New Project lists project and both definitions; no section when none applies', () => {
      openCreateProjectModal(ctx)
      expect(Array.from(document.querySelectorAll('[data-latm-cprop-field]')).map((el) => el.getAttribute('data-latm-cprop-field'))).toEqual(['phase', 'sponsor'])
      closeActiveModal()
      buildCtx(DEFS.filter((d) => d.appliesTo === 'task'))
      openCreateProjectModal(ctx)
      expect(q('[data-latm-custom-properties]')).toBeNull()
    })
  })

  describe('pickers and values', () => {
    it('submits every populated type as raw Block 1 values, without F1.6 actions in the pickers', async () => {
      buildCtx(DEFS, { searchPages: vi.fn(async (query: string) => (query ? [{ name: query, isNew: true }] : [])) })
      openCreateTaskModal(ctx)

      trigger('phase').click()
      noActions(q('.latm-option-picker'))
      clickValue('Alpha')
      expect(field('phase').textContent).toContain('Alpha')

      trigger('areas').click()
      clickValue('UI')
      clickValue('API')
      closeActivePicker()
      expect(Array.from(field('areas').querySelectorAll('[data-latm-cprop-option]')).map((c) => c.textContent)).toEqual(['UI', 'API'])

      setValue(input('notes'), '  hello  ')
      setValue(input('budget'), '12.5')

      trigger('deadline').click()
      const dateInput = q<HTMLInputElement>('[data-latm-mount="date-popover"] input')!
      noActions(q('[data-latm-mount="date-popover"]'))
      setValue(dateInput, 'today')
      pressEnter(dateInput)
      expect(trigger('deadline').textContent).not.toContain('No date')

      trigger('billable').click()
      expect(trigger('billable').getAttribute('aria-checked')).toBe('true')

      trigger('owner').click()
      noActions(nodePopover())
      pickPage('owner', 'Ada')
      await vi.waitFor(() => expect(nodePopover()).toBeNull())
      expect(trigger('owner').textContent).toContain('Ada')

      trigger('reviewers').click()
      for (const name of ['Bob', 'Cy', 'Dee']) pickPage('reviewers', name)
      q<HTMLButtonElement>('[data-latm-cprop-page="Cy"] button')!.click()
      esc()
      expect(nodePopover()).toBeNull()
      expect(trigger('reviewers').textContent).not.toContain('Cy')

      setValue(input('spec'), 'https://example.com/spec')
      setValue(linkTitle(), 'Spec doc')

      expect(await submit()).toEqual({
        phase: 'Alpha',
        areas: 'UI, API',
        budget: '12.5',
        notes: 'hello',
        deadline: formatJournalDateLink(new Date(), ctx.store.dateFormat),
        billable: 'true',
        owner: '[[Ada]]',
        reviewers: '[[Bob]], [[Dee]]',
        spec: '[Spec doc](https://example.com/spec)',
      })
    })

    it('omits unchecked checkboxes and untouched fields', async () => {
      openCreateTaskModal(ctx)
      trigger('billable').click()
      trigger('billable').click()
      expect(trigger('billable').getAttribute('aria-checked')).toBe('false')
      expect(await submit()).toEqual({})
    })

    it('New Project submits its custom properties', async () => {
      openCreateProjectModal(ctx)
      trigger('phase').click()
      clickValue('Beta')
      setValue(input('sponsor'), 'Ada')
      expect(await submit()).toEqual({ phase: 'Beta', sponsor: 'Ada' })
    })

    it('mirrors a graph-wide option rename into the field', () => {
      openCreateTaskModal(ctx)
      trigger('phase').click()
      clickValue('Alpha')
      trigger('phase').click()
      q<HTMLButtonElement>('[data-latm-option-edit="Alpha"]')!.click()
      const menu = q('[data-latm-option-edit-menu]')!
      ;(menu.querySelector('[data-latm-option-rename-input]') as HTMLInputElement).value = 'Gamma'
      ;(menu.querySelector('[data-latm-option-rename-save]') as HTMLButtonElement).click()
      expect(field('phase').textContent).toContain('Gamma')
      expect(field('phase').textContent).not.toContain('Alpha')
    })

    it('creates a new select option from the picker and selects it', async () => {
      openCreateTaskModal(ctx)
      trigger('phase').click()
      typeInPicker('Delta')
      pressPickerEnter()
      expect(ctx.store.settings.customProperties.find((d) => d.key === 'phase')!.options!.map((o) => o.value)).toContain('Delta')
      expect(await submit()).toEqual({ phase: 'Delta' })
    })
  })

  describe('validation', () => {
    it('blocks Create on a non-numeric number until it is cleared, also checked on leaving the field', async () => {
      openCreateTaskModal(ctx)
      setValue(input('budget'), '1,2x')
      input('budget').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      expect(fieldError('budget').textContent).toBe('Enter a number.')

      setValue(input('budget'), 'abc')
      expect(fieldError('budget').hidden).toBe(true)
      clickCreate()
      await Promise.resolve()
      expect(createSpy).not.toHaveBeenCalled()
      expect(fieldError('budget').textContent).toBe('Enter a number.')
      expect(q('.latm-modal > div > .latm-form-error')!.textContent).toContain('custom property')
      expect(document.activeElement).toBe(input('budget'))

      setValue(input('budget'), '')
      expect(await submit()).toEqual({})
    })

    it('shows every invalid field on Create and focuses the first', async () => {
      buildCtx([...DEFS, { key: 'hours', label: 'Hours', type: 'number', appliesTo: 'task' }])
      openCreateTaskModal(ctx)
      setValue(input('budget'), 'abc')
      setValue(input('hours'), 'xyz')
      clickCreate()
      await Promise.resolve()
      expect(createSpy).not.toHaveBeenCalled()
      expect(fieldError('budget').textContent).toBe('Enter a number.')
      expect(fieldError('hours').textContent).toBe('Enter a number.')
      expect(document.activeElement).toBe(input('budget'))
    })

    it('blocks Create on a title without a URL or an unsafe URL', async () => {
      openCreateTaskModal(ctx)
      setValue(linkTitle(), 'Only a title')
      // Moving from the title to the URL input is not leaving the field.
      linkTitle().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: input('spec') }))
      expect(fieldError('spec').hidden).toBe(true)
      clickCreate()
      expect(fieldError('spec').textContent).toBe('Enter a URL.')

      setValue(input('spec'), 'javascript:alert(1)')
      clickCreate()
      expect(fieldError('spec').textContent).toBe('Enter a valid web (http, https) or mailto link.')
      expect(createSpy).not.toHaveBeenCalled()

      setValue(input('spec'), 'mailto:ada@example.com')
      setValue(linkTitle(), '')
      expect(await submit()).toEqual({ spec: 'mailto:ada@example.com' })
    })

    it('keeps a Page link unset when the page picker refuses the page', async () => {
      const prepare = ctx.mutations.prepareNodePage as unknown as Mock
      prepare.mockResolvedValueOnce('T-4 already exists as [[Tasks/(T-4) Real]].')
      openCreateTaskModal(ctx)
      trigger('owner').click()
      pickPage('owner', 'Tasks/(T-4) Old')
      await vi.waitFor(() =>
        expect(nodePopover()!.querySelector('.latm-rename-error')!.textContent).toContain('T-4 already exists')
      )
      expect(trigger('owner').textContent).toContain('No page')
    })
  })

  it('opening one picker closes the other; Escape and backdrop close popovers before the modal', async () => {
    openCreateTaskModal(ctx)
    trigger('deadline').click()
    expect(q('[data-latm-mount="date-popover"]')).not.toBeNull()
    trigger('phase').click()
    expect(q('[data-latm-mount="date-popover"]')).toBeNull()
    expect(q('.latm-option-picker')).not.toBeNull()

    // Option edit menu (child) closes before the picker, the picker before the modal.
    q<HTMLButtonElement>('[data-latm-option-edit="Alpha"]')!.click()
    esc()
    expect(q('[data-latm-option-edit-menu]')).toBeNull()
    expect(q('.latm-option-picker')).not.toBeNull()
    esc()
    expect(q('.latm-option-picker')).toBeNull()
    expect(document.querySelectorAll('.latm-modal')).toHaveLength(1)

    trigger('owner').click()
    expect(nodePopover()).not.toBeNull()
    await new Promise((r) => setTimeout(r, 0))
    const backdrop = q('[data-latm-mount="modal"]')!
    backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    backdrop.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(nodePopover()).toBeNull()
    expect(document.querySelectorAll('.latm-modal')).toHaveLength(1)

    esc()
    expect(document.querySelectorAll('.latm-modal')).toHaveLength(0)
  })
})

describe('create modals write custom properties in the initial Block 1 write (U-44)', () => {
  let restore: (() => void) | null = null
  afterEach(() => {
    closeActiveModal()
    restore?.()
    restore = null
  })

  it.each([
    ['task', openCreateTaskModal, 'notes'],
    ['project', openCreateProjectModal, 'sponsor'],
  ] as const)('New %s', async (type, open, key) => {
    const fake = createFakeLogseq({ pages: [{ name: 'Some note', uuid: 'page-note', blocks: ['hello'] }] })
    restore = installFakeLogseq(fake)
    const store = new TaskManagerStore()
    await store.hydrate()
    store.updateGraphState({ customProperties: DEFS }, { persist: false })
    const mutations = new EntityMutations(store, new TodoSyncManager(store))
    const ctx = createMockUiContext({ store, mutations })

    open(ctx)
    setValue(input(key), 'Ada')
    clickCreate()
    const entities = () => (type === 'task' ? store.getAllTasks() : store.getAllProjects())
    await vi.waitFor(() => expect(entities()).toHaveLength(1))
    const entity = entities()[0]
    expect(fake.inspect.contents(entity.originalName)[0]).toMatch(new RegExp(`^${key}:: Ada$`, 'm'))
    expect(entity.customProperties[key]).toBe('Ada')
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(1)
  })
})
