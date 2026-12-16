import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { closeActivePageAutocomplete } from '../ui/pageAutocomplete'
import { renderProjectHeader } from '../ui/projectHeader'
import { renderTaskHeader } from '../ui/taskHeader'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'

const DEFS: CustomPropertyDef[] = [
  {
    key: 'phase',
    label: 'Phase',
    type: 'select',
    appliesTo: 'both',
    options: [{ value: 'Alpha' }, { value: 'Beta' }],
  },
  { key: 'budget', label: 'Budget', type: 'number', appliesTo: 'task' },
  { key: 'billable', label: 'Billable', type: 'checkbox', appliesTo: 'task' },
  { key: 'sponsor', label: 'Sponsor', type: 'text', appliesTo: 'project' },
  { key: 'client', label: 'Client', type: 'page-link', appliesTo: 'project' },
]

function makeTask(id: number, title: string, customProperties: Record<string, string>): TaskRecord {
  return createTaskRecord({
    numericId: id,
    title,
    status: 'Todo',
    customProperties,
  })
}

function makeState(): TasksHubState {
  return {
    activePane: 'tasks',
    preset: 'all',
    activeViewId: null,
    activeProjectViewId: null,
    searchExpanded: false,
    viewsScrollLeft: 0,
    projectPreset: 'active',
    projectViewMode: 'table',
    projectFilter: createDefaultProjectFilterState(),
    showCompletedProjects: false,
    showSubtasks: true,
    filter: createDefaultFilterState(DEFAULT_SETTINGS),
    legacySearch: '',
    legacyMarkerFilter: null,
    legacyItems: null,
    legacyLoading: false,
    collapsedGroups: new Set(),
    expandedSubtasks: new Set(),
    legacyCount: 0,
  }
}

describe('custom properties UI', () => {
  let container: HTMLElement
  let ctx: UiContext
  let tasks: TaskRecord[]
  let project: ProjectRecord

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    tasks = [
      makeTask(1, 'Alpha task', { phase: 'Alpha', budget: '10' }),
      makeTask(2, 'Beta task', { phase: 'Beta', budget: '200', billable: 'true' }),
      makeTask(3, 'Unset task', {}),
    ]
    project = createProjectRecord({
      numericId: 1,
      title: 'Launch',
      status: 'Active',
      customProperties: { sponsor: 'Ada' },
    })
    const store = createMockStore({
      tasks,
      projects: [project],
      settings: { customProperties: DEFS },
    })
    ctx = createMockUiContext({ store })
  })

  afterEach(() => {
    closeActiveHubPopover()
    closeActivePicker()
    closeActivePageAutocomplete()
    closeActiveSettingsDrawer()
    document.body.innerHTML = ''
  })

  const rowTitles = () =>
    Array.from(container.querySelectorAll('.latm-task-row-title')).map((el) => el.textContent)

  describe('Hub filter and sort', () => {
    it('filters tasks by a custom property and shows a removable chip', () => {
      const state = makeState()
      renderTasksHub(container, ctx, state)
      ;(container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="hub-popover"]')!
      // Only task-applicable definitions get a section.
      const sections = Array.from(pop.querySelectorAll('[data-latm-cprop-filter]')).map((el) =>
        el.getAttribute('data-latm-cprop-filter')
      )
      expect(sections).toEqual(['phase', 'budget', 'billable'])

      ;(
        pop.querySelector(
          '[data-latm-cprop-filter="phase"] [data-latm-cprop-filter-token="Beta"]'
        ) as HTMLButtonElement
      ).click()
      expect(state.filter.customFilters).toEqual({ phase: ['Beta'] })
      closeActiveHubPopover()

      renderTasksHub(container, ctx, state)
      expect(rowTitles()).toEqual(['Beta task'])
      const chip = Array.from(container.querySelectorAll('.latm-filter-chip')).find((el) =>
        el.textContent?.includes('Phase')
      ) as HTMLElement
      expect(chip).toBeTruthy()
      ;(chip.querySelector('.latm-filter-chip-remove') as HTMLButtonElement).click()
      expect(state.filter.customFilters).toBeUndefined()
    })

    it('offers custom property sorts in the Display popover', () => {
      const state = makeState()
      renderTasksHub(container, ctx, state)
      ;(container.querySelector('[data-latm-open-display="true"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="hub-popover"]')!
      expect(pop.querySelector('[data-latm-sort-opt="prop:sponsor"]')).toBeNull()
      ;(pop.querySelector('[data-latm-sort-opt="prop:budget"]') as HTMLButtonElement).click()
      expect(state.filter.sortBy).toBe('prop:budget')
      closeActiveHubPopover()

      state.filter.groupBy = 'none'
      renderTasksHub(container, ctx, state)
      // Empty values sort last regardless of direction.
      expect(rowTitles().slice(-1)).toEqual(['Unset task'])
      expect(rowTitles().indexOf('Alpha task')).toBeLessThan(rowTitles().indexOf('Beta task'))
    })

    it('filters projects by a project-applicable property', () => {
      const state = makeState()
      state.activePane = 'projects'
      renderTasksHub(container, ctx, state)
      ;(container.querySelector('[data-latm-open-filter="true"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="hub-popover"]')!
      const sections = Array.from(pop.querySelectorAll('[data-latm-cprop-filter]')).map((el) =>
        el.getAttribute('data-latm-cprop-filter')
      )
      expect(sections).toEqual(['phase', 'sponsor', 'client'])
      ;(
        pop.querySelector(
          '[data-latm-cprop-filter="sponsor"] [data-latm-cprop-filter-token="__empty__"]'
        ) as HTMLButtonElement
      ).click()
      expect(state.projectFilter.customFilters).toEqual({ sponsor: ['__empty__'] })
    })
  })

  describe('entity header editors', () => {
    it('renders pills for task-applicable definitions and writes through updateCustomProperty', () => {
      const task = tasks[0]
      renderTaskHeader(container, ctx, task, { subtasksCollapsed: false, expandedSubtasks: new Set() })
      const pills = Array.from(container.querySelectorAll('[data-latm-cprop-pill]')).map((el) =>
        el.getAttribute('data-latm-cprop-pill')
      )
      expect(pills).toEqual(['phase', 'budget', 'billable'])
      expect(container.querySelector('[data-latm-cprop-pill="phase"]')!.textContent).toContain(
        'Phase: Alpha'
      )

      // Checkbox: the name and an (unchecked) box, no "Yes"/"No"; toggles immediately.
      const billable = container.querySelector('[data-latm-cprop-pill="billable"]') as HTMLButtonElement
      expect(billable.textContent).toBe('Billable:')
      expect(billable.lastElementChild!.classList.contains('latm-cprop-checkbox')).toBe(true)
      expect(billable.getAttribute('aria-checked')).toBe('false')
      expect(billable.querySelector('.latm-cprop-checkbox-checked')).toBeNull()
      billable.click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'billable', true)

      // Select opens an options popover.
      ;(container.querySelector('[data-latm-cprop-pill="phase"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      ;(pop.querySelector('[data-latm-cprop-option="Beta"]') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'phase', 'Beta')
    })

    it('recolors a select option from its dialog without closing it or changing the value (F1.3)', () => {
      const task = tasks[0]
      renderTaskHeader(container, ctx, task, { subtasksCollapsed: false, expandedSubtasks: new Set() })
      ;(container.querySelector('[data-latm-cprop-pill="phase"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      ;(pop.querySelector('[data-latm-option-edit="Beta"]') as HTMLButtonElement).click()
      const palette = document.querySelector('[data-latm-label-color-palette="Beta"]')!
      ;(palette.querySelector('[data-swatch-color="#22c55e"]') as HTMLButtonElement).click()

      expect(ctx.store.settings.customProperties.find((d) => d.key === 'phase')!.options).toEqual([
        { value: 'Alpha' },
        { value: 'Beta', color: '#22c55e' },
      ])
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBe(pop)
      expect(
        document.querySelector('[data-latm-label-color-palette="Beta"] [data-swatch-color="#22c55e"]')!
          .classList.contains('latm-color-swatch-active')
      ).toBe(true)
    })

    it('shows a checked box for a checked checkbox property', () => {
      renderTaskHeader(container, ctx, tasks[1], { subtasksCollapsed: false, expandedSubtasks: new Set() })
      const billable = container.querySelector('[data-latm-cprop-pill="billable"]') as HTMLButtonElement
      expect(billable.textContent).toBe('Billable:')
      expect(billable.lastElementChild!.classList.contains('latm-cprop-checkbox')).toBe(true)
      expect(billable.getAttribute('aria-checked')).toBe('true')
      expect(billable.querySelector('.latm-cprop-checkbox-checked svg')).toBeTruthy()
    })

    it('validates number input before saving', () => {
      const task = tasks[0]
      renderTaskHeader(container, ctx, task, { subtasksCollapsed: false, expandedSubtasks: new Set() })
      ;(container.querySelector('[data-latm-cprop-pill="budget"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      const input = pop.querySelector('[data-latm-cprop-input="budget"]') as HTMLInputElement
      expect(input.value).toBe('10')
      const saveBtn = Array.from(pop.querySelectorAll('button')).find(
        (b) => b.textContent === 'Save'
      ) as HTMLButtonElement
      input.value = 'lots'
      saveBtn.click()
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
      expect(pop.querySelector('.latm-rename-error')!.textContent).toBe('Enter a number.')
      input.value = '42'
      saveBtn.click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'budget', '42')
    })
  })

  describe('unmapped page properties (U-43)', () => {
    const renderTask = (task: TaskRecord) =>
      renderTaskHeader(container, ctx, task, { subtasksCollapsed: false, expandedSubtasks: new Set() })
    const pillKeys = () =>
      Array.from(container.querySelectorAll('[data-latm-cprop-pill]')).map((el) => [
        el.getAttribute('data-latm-cprop-pill'),
        el.hasAttribute('data-latm-cprop-unmapped'),
      ])

    it('shows unmapped properties as Text after the configured ones, on this page only', () => {
      // `sponsor` is a Project-only definition: unmapped on a Task.
      const task = makeTask(4, 'Odd task', { budget: '5', sponsor: 'Ada', notes: 'hand typed' })
      renderTask(task)
      expect(pillKeys()).toEqual([
        ['phase', false],
        ['budget', false],
        ['billable', false],
        ['sponsor', true],
        ['notes', true],
      ])
      const notes = container.querySelector('[data-latm-cprop-pill="notes"]')!
      expect(notes.textContent).toBe('notes: hand typed')
      // Not registered, and other tasks don't get it.
      expect(ctx.store.settings.customProperties).toEqual(DEFS)
      renderTask(tasks[0])
      expect(container.querySelector('[data-latm-cprop-unmapped]')).toBeNull()
    })

    it('renders the bar when only unmapped properties exist, in either layout', () => {
      ctx.store.updateGraphState({ customProperties: [] }, { persist: false })
      const task = makeTask(4, 'Odd task', { notes: 'x' })
      renderTask(task)
      expect(pillKeys()).toEqual([['notes', true]])
      ctx.store.updateSettings({ customPropertiesLayout: 'Vertical' })
      renderTask(task)
      const bar = container.querySelector('[data-latm-custom-properties]')!
      expect(bar.classList.contains('latm-cprop-bar-column')).toBe(true)
      expect(bar.querySelector('[data-latm-cprop-pill="notes"]')).toBeTruthy()
    })

    it('opens the Text editor without the Hub filter button; saves and clears through updateCustomProperty', () => {
      ctx = createMockUiContext({ store: ctx.store, openHubTempView: vi.fn() })
      const task = makeTask(4, 'Odd task', { budget: '5', notes: 'old' })
      renderTask(task)
      // A configured value gets the filter button...
      ;(container.querySelector('[data-latm-cprop-pill="budget"]') as HTMLButtonElement).click()
      let pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      expect(pop.querySelector('[data-latm-prop-action="filter"]')).toBeTruthy()
      // ...an unmapped one doesn't.
      ;(container.querySelector('[data-latm-cprop-pill="notes"]') as HTMLButtonElement).click()
      pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      expect(pop.querySelector('[data-latm-cprop-input="notes"]')).toBeTruthy()
      expect(pop.querySelector('[data-latm-prop-action]')).toBeNull()
      const input = pop.querySelector('[data-latm-cprop-input="notes"]') as HTMLInputElement
      expect(input.value).toBe('old')
      input.value = 'new'
      ;(Array.from(pop.querySelectorAll('button')).find((b) => b.textContent === 'Save') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'notes', 'new')

      ;(container.querySelector('[data-latm-cprop-pill="notes"]') as HTMLButtonElement).click()
      pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      ;(Array.from(pop.querySelectorAll('button')).find((b) => b.textContent === 'Clear') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(task, 'notes', null)
    })

    it('uses a matching definition once one applies', () => {
      const task = makeTask(4, 'Odd task', { notes: 'x' })
      ctx.store.updateGraphState(
        { customProperties: [...DEFS, { key: 'notes', label: 'Notes', type: 'text', appliesTo: 'task' }] },
        { persist: false }
      )
      renderTask(task)
      const pills = container.querySelectorAll('[data-latm-cprop-pill="notes"]')
      expect(pills.length).toBe(1)
      expect(pills[0].hasAttribute('data-latm-cprop-unmapped')).toBe(false)
      expect(pills[0].textContent).toBe('Notes: x')
    })
  })

  describe('header layout setting (U-26)', () => {
    const renderTask = () =>
      renderTaskHeader(container, ctx, tasks[0], { subtasksCollapsed: false, expandedSubtasks: new Set() })
    const bar = () => container.querySelector('[data-latm-custom-properties]')

    it('keeps pills inline by default and stacks them after the built-in ones in Vertical mode', () => {
      renderTask()
      expect(bar()!.classList.contains('latm-cprop-bar-column')).toBe(false)

      ctx.store.updateSettings({ customPropertiesLayout: 'Vertical' })
      renderTask()
      expect(bar()!.classList.contains('latm-cprop-bar-column')).toBe(true)
      // Last in the meta bar, whose built-in pills stay its direct children.
      const metaBar = bar()!.parentElement!
      expect(metaBar.classList.contains('latm-cprop-bar-column')).toBe(false)
      expect(metaBar.lastElementChild).toBe(bar())
      expect(metaBar.querySelectorAll(':scope > .latm-meta-pill').length).toBeGreaterThan(0)

      // Pills keep their editors.
      ;(bar()!.querySelector('[data-latm-cprop-pill="billable"]') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(tasks[0], 'billable', true)
    })

    it('renders no bar in Vertical mode when no definition applies and no property is unmapped', () => {
      ctx.store.updateSettings({ customPropertiesLayout: 'Vertical' })
      ctx.store.updateGraphState(
        { customProperties: DEFS.filter((d) => d.appliesTo === 'project') },
        { persist: false }
      )
      renderTaskHeader(container, ctx, tasks[2], { subtasksCollapsed: false, expandedSubtasks: new Set() })
      expect(bar()).toBeNull()
    })

    it('is saved from the Settings drawer, and Reset Defaults restores the inline layout', () => {
      const select = () =>
        document.querySelector('[data-latm-setting="customPropertiesLayout"]') as HTMLSelectElement
      openSettingsDrawer(ctx)
      expect(select().value).toBe('Wrap')
      select().value = 'Vertical'
      select().dispatchEvent(new Event('change'))
      ;(document.querySelector('[data-latm-save-settings]') as HTMLButtonElement).click()
      expect(ctx.store.settings.customPropertiesLayout).toBe('Vertical')

      closeActiveSettingsDrawer()
      openSettingsDrawer(ctx)
      expect(select().value).toBe('Vertical')
      const reset = Array.from(document.querySelectorAll('button')).find(
        (b) => b.textContent === 'Reset Defaults'
      )!
      reset.click()
      expect(select().value).toBe('Wrap')
    })
  })

  describe('Page link header pill (U-62)', () => {
    const OWNERS: CustomPropertyDef = {
      key: 'owners',
      label: 'Owners',
      type: 'page-link',
      appliesTo: 'both',
      multiple: true,
    }
    const PROJECT_OPTS = {
      search: '',
      groupBy: 'status' as const,
      sortBy: 'custom' as const,
      sortDir: 'asc' as const,
      showCompleted: false,
      collapsedGroups: new Set<string>(),
      expandedSubtasks: new Set<string>(),
    }
    const render = (
      type: 'task' | 'project',
      props: Record<string, string>,
      layout: 'Wrap' | 'Vertical' = 'Wrap'
    ) => {
      const task = makeTask(9, 'Linked task', props)
      const proj = createProjectRecord({ numericId: 9, title: 'Linked', status: 'Active', customProperties: props })
      const store = createMockStore({
        tasks: [task],
        projects: [proj],
        settings: { customProperties: [...DEFS, OWNERS], customPropertiesLayout: layout },
      })
      ctx = createMockUiContext({ store })
      container.textContent = ''
      if (type === 'task') {
        renderTaskHeader(container, ctx, task, { subtasksCollapsed: false, expandedSubtasks: new Set() })
        return task
      }
      renderProjectHeader(container, ctx, proj, PROJECT_OPTS)
      return proj
    }
    const pill = (key = 'owners') => container.querySelector(`[data-latm-cprop-pill="${key}"]`) as HTMLElement
    const links = (key = 'owners') =>
      Array.from(pill(key).querySelectorAll<HTMLAnchorElement>('[data-latm-cprop-page-link]'))
    const popover = () => document.querySelector('[data-latm-mount="custom-property-popover"]')
    const click = (el: Element, init: MouseEventInit = {}) =>
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))

    it.each([
      ['task', 'Wrap'],
      ['task', 'Vertical'],
      ['project', 'Wrap'],
      ['project', 'Vertical'],
    ] as const)('renders each page as a link that opens it on a %s header (%s)', (type, layout) => {
      render(type, { owners: '[[Ada Lovelace]], [[Tasks/(T-3) Ship it]]' }, layout)
      expect(pill().parentElement!.classList.contains('latm-cprop-bar-column')).toBe(layout === 'Vertical')
      expect(links().map((a) => [a.getAttribute('data-latm-cprop-page-link'), a.textContent])).toEqual([
        ['Ada Lovelace', 'Ada Lovelace'],
        ['Tasks/(T-3) Ship it', 'T-3 Ship it'],
      ])
      expect(links()[1]!.title).toBe('Tasks/(T-3) Ship it')
      expect(pill().textContent).toBe('Owners:Ada LovelaceT-3 Ship it')

      const outer = vi.fn()
      container.addEventListener('click', outer)
      click(links()[1]!)
      expect(ctx.openPage).toHaveBeenCalledWith('Tasks/(T-3) Ship it', false)
      click(links()[0]!, { shiftKey: true })
      expect(ctx.openPage).toHaveBeenLastCalledWith('Ada Lovelace', true)
      expect(outer).not.toHaveBeenCalled()
      expect(popover()).toBeNull()
    })

    it('opens a link with Enter', () => {
      render('task', { owners: '[[Ada]]' })
      links()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      expect(ctx.openPage).toHaveBeenCalledWith('Ada', false)
      expect(popover()).toBeNull()
    })

    it('opens the editor from the label and from the pill background', () => {
      render('project', { client: '[[Acme Corp]]' })
      expect(links('client').map((a) => a.textContent)).toEqual(['Acme Corp'])
      click(pill('client').querySelector('.latm-cprop-link-edit')!)
      expect(popover()!.querySelector('[data-latm-cprop-page="Acme Corp"]')).toBeTruthy()
      closeActivePicker()
      click(pill('client'))
      expect(popover()).toBeTruthy()
      expect(ctx.openPage).not.toHaveBeenCalled()
    })

    it('cuts a long single page name and keeps its full name in the tooltip', () => {
      render('project', { client: '[[A very long client page name indeed]]' })
      const [a] = links('client')
      expect(a!.textContent).toBe('A very long client p…')
      expect(a!.title).toBe('A very long client page name indeed')
      expect(pill('client').querySelector('[data-latm-cprop-page-more]')).toBeNull()
    })

    it('collapses pages past the width budget into +N, which opens the editor', () => {
      render('task', {
        owners: '[[Long name truncated in the header]], [[Another name truncated too]], [[Tracking page]], [[Fourth]], [[Fifth]]',
      })
      expect(links().map((a) => a.textContent)).toEqual(['Long name truncated…', 'Another name truncat…', 'Tra…'])
      expect(links()[2]!.title).toBe('Tracking page')
      const more = pill().querySelector('[data-latm-cprop-page-more]') as HTMLButtonElement
      expect(more.textContent).toBe('+2')
      expect(more.title).toBe('Fourth\nFifth')
      click(more)
      expect(popover()!.querySelector('[data-latm-cprop-page="Fifth"]')).toBeTruthy()
      expect(ctx.openPage).not.toHaveBeenCalled()
    })

    it('keeps the muted pill that opens the editor when empty', () => {
      render('task', {})
      expect(pill().tagName).toBe('BUTTON')
      expect(pill().classList.contains('latm-meta-pill-muted')).toBe(true)
      expect(pill().textContent).toBe('Owners')
      expect(links()).toEqual([])
      click(pill())
      expect(popover()).toBeTruthy()
    })
  })

  describe('Page link (`page-link`) editor', () => {
    it('suggests pages from bare text and saves the chosen page without typing [[', async () => {
      const searchPages = vi.fn(async (q: string, _opts?: unknown) => [
        { name: 'Acme Corp' },
        { name: q, isNew: true },
      ])
      ctx = createMockUiContext({ store: ctx.store, searchPages })
      renderProjectHeader(container, ctx, project, {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: false,
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
      })
      ;(container.querySelector('[data-latm-cprop-pill="client"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      const input = pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
      expect(input.value).toBe('')
      input.value = 'Acm'
      input.setSelectionRange(3, 3)
      input.dispatchEvent(new Event('input'))
      await vi.waitFor(() => {
        expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).toBeTruthy()
      })
      expect(searchPages).toHaveBeenCalledWith('Acm', { pageFilter: undefined })
      const dd = document.querySelector('[data-latm-mount="page-autocomplete"]')!
      expect(dd.textContent).toContain('Create page: Acm')
      // No Save/Clear row: picking a page with Enter saves it at once and closes the popover.
      expect(pop.querySelector('.latm-popover-actions')).toBeNull()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledTimes(1)
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(project, 'client', 'Acme Corp')
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
    })
  })

  describe('Page link recent suggestions', () => {
    it('suggests the 5 most recently updated pages before typing, without preselecting one', async () => {
      const searchPages = vi.fn(async (q: string, _opts?: unknown) =>
        q ? [{ name: q, isNew: true }] : [{ name: 'Recent A' }, { name: 'Recent B' }]
      )
      ctx = createMockUiContext({ store: ctx.store, searchPages })
      renderProjectHeader(container, ctx, { ...project, customProperties: {} }, {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: false,
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
      })
      ;(container.querySelector('[data-latm-cprop-pill="client"]') as HTMLButtonElement).click()
      await vi.waitFor(() => {
        expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).toBeTruthy()
      })
      expect(searchPages).toHaveBeenCalledWith('', { pageFilter: undefined, limit: 5 })
      const dd = document.querySelector('[data-latm-mount="page-autocomplete"]')!
      // One dialog: the results are embedded below the search field, not a floating layer.
      const nodePop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      expect(nodePop.contains(dd)).toBe(true)
      expect(dd.classList.contains('latm-page-ac-inline')).toBe(true)
      expect(nodePop.querySelector('.latm-popover-search-wrap [data-latm-cprop-input="client"]')).toBeTruthy()
      expect(dd.querySelector('.latm-page-ac-header')!.textContent).toBe('Recently updated')
      expect(Array.from(dd.querySelectorAll('.latm-page-ac-item')).map((el) => el.textContent)).toEqual([
        'Recent A',
        'Recent B',
      ])
      expect(dd.querySelector('.latm-page-ac-selected')).toBeNull()

      // Arrow down picks the first one; Enter saves it.
      const input = document.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(
        expect.objectContaining({ numericId: 1 }),
        'client',
        'Recent A'
      )
    })
  })

  describe('filtered Page link editor', () => {
    it('checks the page against the filter before saving and shows the mismatch', async () => {
      const filtered = DEFS.map((d) =>
        d.key === 'client' ? { ...d, pageFilter: { kind: 'tag' as const, operator: 'is' as const, values: ['Person'] } } : d
      )
      ctx.store.updateGraphState({ customProperties: filtered }, { persist: false })
      const prepare = ctx.mutations.prepareNodePage as unknown as ReturnType<typeof vi.fn>
      prepare.mockResolvedValueOnce('Page [[SomePage]] does not match tag #Person')
      renderProjectHeader(container, ctx, project, {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: false,
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
      })
      ;(container.querySelector('[data-latm-cprop-pill="client"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      const input = pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
      input.value = 'SomePage'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await vi.waitFor(() => {
        expect(pop.querySelector('.latm-rename-error')!.textContent).toBe('Page [[SomePage]] does not match tag #Person')
      })
      expect(prepare).toHaveBeenCalledWith('SomePage', { kind: 'tag', operator: 'is', values: ['Person'] })
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeTruthy()

      input.value = 'Person 1'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await vi.waitFor(() => {
        expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(project, 'client', 'Person 1')
      })
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
    })
  })

  describe('unfiltered Page link editor (DT-5)', () => {
    it('refuses a stale Task name whose ticket already exists, and saves plain pages unchecked', async () => {
      const prepare = ctx.mutations.prepareNodePage as unknown as ReturnType<typeof vi.fn>
      prepare.mockResolvedValueOnce('T-4 already exists as [[Tasks/(T-4) Real]]. Pick it instead of creating a duplicate page.')
      renderProjectHeader(container, ctx, project, {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: false,
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
      })
      ;(container.querySelector('[data-latm-cprop-pill="client"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      const input = pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
      input.value = 'Tasks/(T-4) Old title'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await vi.waitFor(() => {
        expect(pop.querySelector('.latm-rename-error')!.textContent).toBe(
          'T-4 already exists as [[Tasks/(T-4) Real]]. Pick it instead of creating a duplicate page.'
        )
      })
      expect(prepare).toHaveBeenCalledWith('Tasks/(T-4) Old title', undefined)
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeTruthy()

      input.value = 'Person 1'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      // Not a Task/Project name: saved at once, without a check.
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(project, 'client', 'Person 1')
      expect(prepare).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
    })
  })

  describe('Page link editor page checks (M-11)', () => {
    const openClientEditor = () => {
      renderProjectHeader(container, ctx, project, {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: false,
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
      })
      ;(container.querySelector('[data-latm-cprop-pill="client"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      return pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
    }

    it('checks a #-prefixed or comma-listed Task name as the page the save would link', async () => {
      const prepare = ctx.mutations.prepareNodePage as unknown as ReturnType<typeof vi.fn>
      prepare.mockResolvedValue('T-4 already exists as [[Tasks/(T-4) Real]]. Pick it instead of creating a duplicate page.')
      const input = openClientEditor()
      input.value = '#Tasks/(T-4) Old title'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledWith('Tasks/(T-4) Old title', undefined))
      await vi.waitFor(() => expect(document.querySelector('.latm-rename-error')!.textContent).toContain('T-4'))

      input.value = '[[Tasks/(T-4) Old title]], [[Alice]]'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
      expect(prepare).toHaveBeenLastCalledWith('Tasks/(T-4) Old title', undefined)
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
    })

    it('never saves when the popover was dismissed while the check ran', async () => {
      const prepare = ctx.mutations.prepareNodePage as unknown as ReturnType<typeof vi.fn>
      let resolveCheck!: (v: string | null) => void
      prepare.mockReturnValueOnce(new Promise<string | null>((r) => (resolveCheck = r)))
      const input = openClientEditor()
      input.value = 'Tasks/(T-9) New'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await vi.waitFor(() => expect(prepare).toHaveBeenCalled())

      closeActivePicker()
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
      resolveCheck(null)
      await new Promise((r) => setTimeout(r, 0))

      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
    })
  })

  describe('single-page Page link editor (U-59)', () => {
    const openSingle = async (searchPages = vi.fn(async (q: string, _opts?: unknown) =>
      q ? [{ name: q, isNew: true }] : [{ name: 'Acme' }, { name: 'Recent A' }]
    )) => {
      ctx = createMockUiContext({ store: ctx.store, searchPages })
      const held = { ...project, customProperties: { ...project.customProperties, client: '[[Acme]]' } }
      renderProjectHeader(container, ctx, held, {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: false,
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
      })
      ;(container.querySelector('[data-latm-cprop-pill="client"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      const input = pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
      await vi.waitFor(() => {
        expect(document.querySelector('[data-latm-mount="page-autocomplete"]')).toBeTruthy()
      })
      return { pop, input, held, searchPages }
    }
    const chips = (pop: Element) =>
      Array.from(pop.querySelectorAll('[data-latm-cprop-page]')).map((el) => el.getAttribute('data-latm-cprop-page'))
    const suggestions = () =>
      Array.from(document.querySelectorAll('[data-latm-mount="page-autocomplete"] .latm-page-ac-item')).map(
        (el) => el.textContent
      )

    it('shows the page as a removable chip over a blank, focused search with recent pages', async () => {
      const { pop, input, searchPages } = await openSingle()
      expect(chips(pop)).toEqual(['Acme'])
      expect(pop.querySelector('[data-latm-cprop-page="Acme"] .latm-cprop-option-remove')).toBeTruthy()
      expect(input.value).toBe('')
      expect(document.activeElement).toBe(input)
      expect(searchPages).toHaveBeenCalledWith('', { pageFilter: undefined, limit: 6 })
      // The held page is not suggested again.
      expect(suggestions()).toEqual(['Recent A'])
    })

    it('× clears the page and keeps the picker open with the page suggested again', async () => {
      const { pop, input, held } = await openSingle()
      ;(pop.querySelector('[data-latm-cprop-page="Acme"] .latm-cprop-option-remove') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(held, 'client', null)
      expect(chips(pop)).toEqual([])
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeTruthy()
      expect(document.activeElement).toBe(input)
      await vi.waitFor(() => expect(suggestions()).toEqual(['Acme', 'Recent A']))
    })

    it('choosing a page replaces it and closes; Enter on the empty input closes without saving', async () => {
      const first = await openSingle()
      first.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()

      const { input, held } = await openSingle()
      input.value = 'Globex'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(held, 'client', 'Globex')
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
    })
  })

  describe('multiple-page Page link editor', () => {
    it('adds pages as chips, writes each change and stays open', async () => {
      const defs = DEFS.map((d) => (d.key === 'client' ? { ...d, multiple: true as const } : d))
      ctx.store.updateGraphState({ customProperties: defs }, { persist: false })
      const multiProject = { ...project, customProperties: { ...project.customProperties, client: '[[Acme]]' } }
      renderProjectHeader(container, ctx, multiProject, {
        search: '',
        groupBy: 'status',
        sortBy: 'custom',
        sortDir: 'asc',
        showCompleted: false,
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
      })
      ;(container.querySelector('[data-latm-cprop-pill="client"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      const chips = () => Array.from(pop.querySelectorAll('[data-latm-cprop-page]')).map((el) => el.getAttribute('data-latm-cprop-page'))
      expect(chips()).toEqual(['Acme'])
      const input = pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
      expect(input.value).toBe('')
      input.value = 'Globex'
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(multiProject, 'client', ['Acme', 'Globex'])
      expect(chips()).toEqual(['Acme', 'Globex'])
      expect(input.value).toBe('')
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeTruthy()

      ;(pop.querySelector('[data-latm-cprop-page="Acme"] .latm-cprop-option-remove') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(multiProject, 'client', ['Globex'])
      expect(chips()).toEqual(['Globex'])
    })
  })

  describe('Settings tab', () => {
    const openTab = () => {
      openSettingsDrawer(ctx)
      const drawer = document.querySelector('[data-latm-mount="settings-drawer"]')!
      ;(drawer.querySelector('[data-latm-settings-tab="properties"]') as HTMLButtonElement).click()
      return document.querySelector('[data-latm-mount="settings-drawer"]')!
    }

    it('adds a property with a derived key and saves it into graph state', () => {
      const drawer = openTab()
      expect(drawer.querySelectorAll('.latm-cprop-card').length).toBe(DEFS.length)
      ;(drawer.querySelector('[data-latm-add-custom-property]') as HTMLButtonElement).click()
      const cards = drawer.querySelectorAll('.latm-cprop-card')
      const card = cards[cards.length - 1]
      const label = card.querySelector('[data-latm-cprop-label]') as HTMLInputElement
      label.value = 'Cost Center'
      label.dispatchEvent(new Event('input'))
      const key = card.querySelector('[data-latm-cprop-key]') as HTMLElement
      // Read-only: shown, not editable.
      expect(key.tagName).toBe('CODE')
      expect(key.textContent).toBe('cost-center::')
      ;(drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement).click()
      const saved = ctx.store.settings.customProperties.map((d) => d.key)
      expect(saved).toEqual(['phase', 'budget', 'billable', 'sponsor', 'client', 'cost-center'])
      expect(ctx.store.getGraphState().customProperties.at(-1)).toMatchObject({
        key: 'cost-center',
        label: 'Cost Center',
        type: 'text',
      })
    })

    it('renaming a property shows the key change and renames it on Task/Project pages on save', async () => {
      const drawer = openTab()
      const card = drawer.querySelector('[data-latm-cprop-index="3"]')!
      const label = card.querySelector('[data-latm-cprop-label]') as HTMLInputElement
      expect(card.querySelector('[data-latm-cprop-key]')!.textContent).toBe('sponsor::')
      label.value = 'Backer'
      label.dispatchEvent(new Event('input'))
      expect(card.querySelector('[data-latm-cprop-key]')!.textContent).toBe('sponsor:: → backer::')
      ;(drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement).click()
      expect(ctx.store.settings.customProperties[3]).toMatchObject({ key: 'backer', label: 'Backer' })
      await vi.waitFor(() => {
        expect(ctx.mutations.renameCustomPropertyKeys).toHaveBeenCalledWith([
          { from: 'sponsor', to: 'backer', appliesTo: 'project' },
        ])
      })
    })

    it('configures a Page link page filter by tag or by page property', async () => {
      ctx = createMockUiContext({
        store: ctx.store,
        listPagePropertyKeys: async () => ['company-type', 'tags'],
      })
      const drawer = openTab()
      const saveBtn = drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement
      const cardSel = '[data-latm-cprop-index="4"]'
      const kind = () => drawer.querySelector(`${cardSel} [data-latm-cprop-node-kind]`) as HTMLSelectElement
      kind().value = 'tag'
      kind().dispatchEvent(new Event('change'))
      // A tag is required before saving.
      expect(saveBtn.disabled).toBe(true)
      const valueInput = () =>
        drawer.querySelector(`${cardSel} [data-latm-cprop-node-value-input]`) as HTMLInputElement | null
      valueInput()!.value = '#Client'
      valueInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
      // "is" takes a single tag.
      expect(valueInput()).toBeNull()
      expect(drawer.querySelector(`${cardSel} [data-latm-cprop-node-value]`)!.textContent).toContain('#Client')
      expect(saveBtn.disabled).toBe(false)

      kind().value = 'property'
      kind().dispatchEvent(new Event('change'))
      const prop = drawer.querySelector(`${cardSel} [data-latm-cprop-node-property]`) as HTMLInputElement
      await vi.waitFor(() => {
        const opts = Array.from(drawer.querySelectorAll(`${cardSel} datalist option`)).map((o) => (o as HTMLOptionElement).value)
        expect(opts).toEqual(['company-type', 'tags'])
      })
      prop.value = 'company-type'
      prop.dispatchEvent(new Event('input'))
      const op = drawer.querySelector(`${cardSel} [data-latm-cprop-node-operator]`) as HTMLSelectElement
      op.value = 'one-of'
      op.dispatchEvent(new Event('change'))
      for (const v of ['Agency', 'Vendor']) {
        valueInput()!.value = v
        valueInput()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
      }
      const multiBox = drawer.querySelector(`${cardSel} [data-latm-cprop-node-multiple]`) as HTMLInputElement
      multiBox.checked = true
      multiBox.dispatchEvent(new Event('change'))
      saveBtn.click()
      expect(ctx.store.settings.customProperties.find((d) => d.key === 'client')!.multiple).toBe(true)
      expect(ctx.store.settings.customProperties.find((d) => d.key === 'client')!.pageFilter).toEqual({
        kind: 'property',
        property: 'company-type',
        operator: 'one-of',
        values: ['Agency', 'Vendor'],
      })
    })

    it('blocks saving a reserved or duplicate key', () => {
      const drawer = openTab()
      ;(drawer.querySelector('[data-latm-add-custom-property]') as HTMLButtonElement).click()
      const saveBtn = drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement
      const cards = drawer.querySelectorAll('.latm-cprop-card')
      const card = cards[cards.length - 1]
      const label = card.querySelector('[data-latm-cprop-label]') as HTMLInputElement
      const error = () => card.querySelector('.latm-form-error')?.textContent ?? ''
      label.value = 'Priority'
      label.dispatchEvent(new Event('input'))
      expect(saveBtn.disabled).toBe(true)
      expect(error()).toBe('"Priority" is reserved by Logseq or this plugin (priority::). Choose another name.')
      label.value = 'Budget'
      label.dispatchEvent(new Event('input'))
      expect(saveBtn.disabled).toBe(true)
      expect(error()).toBe('Another property already uses the name "Budget" (budget::).')
      label.value = '2026 Goal'
      label.dispatchEvent(new Event('input'))
      expect(saveBtn.disabled).toBe(true)
      expect(error()).toMatch(/^"2026 Goal" can't be used as a property name: names must start with a letter/)
      label.value = 'Region'
      label.dispatchEvent(new Event('input'))
      expect(saveBtn.disabled).toBe(false)
    })

    it('deleting a definition removes it from settings only', () => {
      const drawer = openTab()
      const del = drawer.querySelector(
        '[data-latm-cprop-index="3"] [aria-label="Delete property"]'
      ) as HTMLButtonElement
      del.click()
      ;(drawer.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement).click()
      expect(ctx.store.settings.customProperties.map((d) => d.key)).toEqual([
        'phase',
        'budget',
        'billable',
        'client',
      ])
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
      // The record's raw value stays untouched.
      expect(ctx.store.getAllProjects().find((p) => p.numericId === 1)?.customProperties).toEqual({ sponsor: 'Ada' })
    })
  })
})
