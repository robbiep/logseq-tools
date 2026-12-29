import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serializeCustomPropertyValue } from '../model/customProperties'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import { DEFAULT_SETTINGS } from '../model/workflows'
import type { UiContext } from '../ui/context'
import { closeActivePicker } from '../ui/pickers'
import { closeActiveSettingsDrawer, openSettingsDrawer } from '../ui/settingsDrawer'
import { closeActivePageAutocomplete } from '../ui/pageAutocomplete'
import { renderProjectHeader } from '../ui/projectHeader'
import { fitPropsRow, PROPS_FIT_SHRINK_CLASS } from '../ui/propsRowFit'
import { renderTaskHeader } from '../ui/taskHeader'
import { closeActiveHubPopover, renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import {
  createMockStore,
  createMockUiContext,
  createProjectRecord,
  createTaskRecord,
} from './helpers/factories'
import { CH, GAP, setWidth, shownBadge, shownItems, SLACK } from './helpers/propsFit'
import { FakeResizeObserver } from './helpers/resizeObserver'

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
    // RED-3: custom properties are edited from the header's expanded Properties table.
    propsExpanded: true,
    tasksExpanded: false,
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
      propsExpanded: true,
      tasksExpanded: false,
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

  describe('entity header editors (expanded Properties table, RED-3)', () => {
    const value = (key: string) =>
      container.querySelector(`[data-latm-cprop-row="${key}"] .latm-props-value`)!.textContent

    it('lists task-applicable definitions as table rows and writes through updateCustomProperty', () => {
      const task = tasks[0]
      renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set(), propsShowEmpty: true })
      // No header custom property pills any more: only the table rows.
      expect(container.querySelector('[data-latm-cprop-pill]')).toBeNull()
      const rows = Array.from(container.querySelectorAll('[data-latm-cprop-row]')).map((el) =>
        el.getAttribute('data-latm-cprop-row')
      )
      expect(rows).toEqual(['phase', 'budget', 'billable'])
      expect(value('phase')).toBe('Alpha')

      // Checkbox: an (unchecked) box; the row toggles immediately.
      const billable = container.querySelector('[data-latm-cprop-row="billable"]') as HTMLElement
      expect(billable.querySelector('.latm-props-label')!.getAttribute('aria-checked')).toBe('false')
      expect(billable.querySelector('.latm-cprop-checkbox')).toBeTruthy()
      expect(billable.querySelector('.latm-cprop-checkbox-checked')).toBeNull()
      billable.click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'billable', true)

      // Select opens an options popover.
      ;(container.querySelector('[data-latm-cprop-row="phase"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      ;(pop.querySelector('[data-latm-cprop-option="Beta"]') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'phase', 'Beta')
    })

    it('recolors a select option from its dialog without closing it or changing the value (F1.3)', () => {
      const task = tasks[0]
      renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set(), propsShowEmpty: true })
      ;(container.querySelector('[data-latm-cprop-row="phase"]') as HTMLButtonElement).click()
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
      renderTaskHeader(container, ctx, tasks[1], { expandedSubtasks: new Set(), propsShowEmpty: true })
      const billable = container.querySelector('[data-latm-cprop-row="billable"]') as HTMLElement
      expect(billable.querySelector('.latm-props-label')!.getAttribute('aria-checked')).toBe('true')
      expect(billable.querySelector('.latm-cprop-checkbox-checked svg')).toBeTruthy()
    })

    it('validates number input before saving', () => {
      const task = tasks[0]
      renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set(), propsShowEmpty: true })
      ;(container.querySelector('[data-latm-cprop-row="budget"]') as HTMLButtonElement).click()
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
      renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set(), propsShowEmpty: true })
    const pillKeys = () =>
      Array.from(container.querySelectorAll('[data-latm-cprop-row]')).map((el) => [
        el.getAttribute('data-latm-cprop-row'),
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
      const notes = container.querySelector('[data-latm-cprop-row="notes"]')!
      expect(notes.querySelector('.latm-props-label')!.textContent).toBe('notes')
      expect(notes.querySelector('.latm-props-value')!.textContent).toBe('hand typed')
      // Not registered, and other tasks don't get it.
      expect(ctx.store.settings.customProperties).toEqual(DEFS)
      renderTask(tasks[0])
      expect(container.querySelector('[data-latm-cprop-unmapped]')).toBeNull()
    })

    it('lists unmapped properties when no definition applies', () => {
      ctx.store.updateGraphState({ customProperties: [] }, { persist: false })
      const task = makeTask(4, 'Odd task', { notes: 'x' })
      renderTask(task)
      expect(pillKeys()).toEqual([['notes', true]])
    })

    it('opens the Text editor without the Hub filter button; saves and clears through updateCustomProperty', () => {
      ctx = createMockUiContext({ store: ctx.store, openHubTempView: vi.fn() })
      const task = makeTask(4, 'Odd task', { budget: '5', notes: 'old' })
      renderTask(task)
      // A configured value gets the filter button...
      ;(container.querySelector('[data-latm-cprop-row="budget"]') as HTMLButtonElement).click()
      let pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      expect(pop.querySelector('[data-latm-prop-action="filter"]')).toBeTruthy()
      // ...an unmapped one doesn't.
      ;(container.querySelector('[data-latm-cprop-row="notes"]') as HTMLButtonElement).click()
      pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      expect(pop.querySelector('[data-latm-cprop-input="notes"]')).toBeTruthy()
      expect(pop.querySelector('[data-latm-prop-action]')).toBeNull()
      const input = pop.querySelector('[data-latm-cprop-input="notes"]') as HTMLInputElement
      expect(input.value).toBe('old')
      input.value = 'new'
      ;(Array.from(pop.querySelectorAll('button')).find((b) => b.textContent === 'Save') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(task, 'notes', 'new')

      ;(container.querySelector('[data-latm-cprop-row="notes"]') as HTMLButtonElement).click()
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
      const rows = container.querySelectorAll('[data-latm-cprop-row="notes"]')
      expect(rows.length).toBe(1)
      expect(rows[0].hasAttribute('data-latm-cprop-unmapped')).toBe(false)
      expect(rows[0].querySelector('.latm-props-label')!.textContent).toBe('Notes')
      expect(rows[0].querySelector('.latm-props-value')!.textContent).toBe('x')
    })
  })

  describe('retired customPropertiesLayout setting (RED-3)', () => {
    it('is gone from the Settings drawer and is never saved', () => {
      ctx.store.updateSettings({ customPropertiesLayout: 'Vertical' })
      expect(ctx.store.settings).not.toHaveProperty('customPropertiesLayout')
      openSettingsDrawer(ctx)
      expect(document.querySelector('[data-latm-setting="customPropertiesLayout"]')).toBeNull()
      expect(document.querySelector('[data-latm-setting="defaultHubGroupBy"]')).toBeTruthy()
      ;(document.querySelector('[data-latm-save-settings]') as HTMLButtonElement).click()
      expect(ctx.store.settings).not.toHaveProperty('customPropertiesLayout')
    })
  })

  describe('Page links in the expanded header Properties table (U-62, RED-3)', () => {
    const OWNERS: CustomPropertyDef = {
      key: 'owners',
      label: 'Owners',
      type: 'page-link',
      appliesTo: 'both',
      multiple: true,
    }
    const PROJECT_OPTS = {
      search: '',
      collapsedGroups: new Set<string>(),
      expandedSubtasks: new Set<string>(),
      propsShowEmpty: true,
    }
    const render = (type: 'task' | 'project', props: Record<string, string>) => {
      const task = makeTask(9, 'Linked task', props)
      const proj = createProjectRecord({
        numericId: 9,
        title: 'Linked',
        status: 'Active',
        customProperties: props,
        propsExpanded: true,
        tasksExpanded: false,
      })
      const store = createMockStore({
        tasks: [task],
        projects: [proj],
        settings: { customProperties: [...DEFS, OWNERS] },
      })
      ctx = createMockUiContext({ store })
      container.textContent = ''
      if (type === 'task') {
        renderTaskHeader(container, ctx, task, { expandedSubtasks: new Set(), propsShowEmpty: true })
        return task
      }
      renderProjectHeader(container, ctx, proj, PROJECT_OPTS)
      return proj
    }
    const row = (key = 'owners') => container.querySelector(`[data-latm-cprop-row="${key}"]`) as HTMLElement
    const links = (key = 'owners') =>
      Array.from(row(key).querySelectorAll<HTMLAnchorElement>('[data-latm-cprop-page-link]'))
    const popover = () => document.querySelector('[data-latm-mount="custom-property-popover"]')
    const click = (el: Element, init: MouseEventInit = {}) =>
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))

    it.each(['task', 'project'] as const)('renders each page as a link that opens it on a %s header', (type) => {
      render(type, { owners: '[[Ada Lovelace]], [[Tasks/(T-3) Ship it]]' })
      expect(links().map((a) => [a.getAttribute('data-latm-cprop-page-link'), a.textContent])).toEqual([
        ['Ada Lovelace', 'Ada Lovelace'],
        ['Tasks/(T-3) Ship it', 'T-3 Ship it'],
      ])
      expect(links()[1]!.title).toBe('Tasks/(T-3) Ship it')
      expect(row().querySelector('.latm-props-value')!.textContent).toBe('Ada LovelaceT-3 Ship it')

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

    it('opens the editor from the label and from the row background', () => {
      render('project', { client: '[[Acme Corp]]' })
      expect(links('client').map((a) => a.textContent)).toEqual(['Acme Corp'])
      click(row('client').querySelector('.latm-props-label')!)
      expect(popover()!.querySelector('[data-latm-cprop-page="Acme Corp"]')).toBeTruthy()
      closeActivePicker()
      click(row('client'))
      expect(popover()).toBeTruthy()
      expect(ctx.openPage).not.toHaveBeenCalled()
    })

    it('prints a long single page name in full, cut by CSS only at the row edge (RED-8)', () => {
      render('project', { client: '[[A very long client page name indeed]]' })
      const [a] = links('client')
      expect(a!.textContent).toBe('A very long client page name indeed')
      expect(a!.title).toBe('A very long client page name indeed')
      expect(a!.classList.contains(PROPS_FIT_SHRINK_CLASS)).toBe(true)
      expect(row('client').querySelector('[data-latm-cprop-page-more]')).toBeNull()
    })

    it('collapses pages past the row width into +N, which opens the editor (RED-8)', () => {
      render('task', {
        owners: '[[Long name truncated in the header]], [[Another name truncated too]], [[Tracking page]], [[Fourth]], [[Fifth]]',
      })
      // Whole display names, no character budget.
      expect(links().map((a) => a.textContent)).toEqual([
        'Long name truncated in the header',
        'Another name truncated too',
        'Tracking page',
        'Fourth',
        'Fifth',
      ])
      // Room for the first link, 10 characters of the second and `+3`.
      const cell = row().querySelector<HTMLElement>('.latm-props-value')!
      setWidth(cell, Math.ceil(33 * CH + GAP + 11 * CH + GAP + 2 * CH + SLACK))
      fitPropsRow(cell.querySelector<HTMLElement>('[data-latm-props-fit]')!)
      expect(shownItems(cell)).toEqual(['Long name truncated in the header', 'Another name truncated too'])
      expect(links()[1]!.classList.contains(PROPS_FIT_SHRINK_CLASS)).toBe(true)
      expect(links()[1]!.title).toBe('Another name truncated too')
      const more = shownBadge(cell)!
      expect(more.textContent).toBe('+3')
      expect(more.title).toBe('Tracking page\nFourth\nFifth')
      click(more)
      expect(popover()!.querySelector('[data-latm-cprop-page="Fifth"]')).toBeTruthy()
      expect(ctx.openPage).not.toHaveBeenCalled()
    })

    it('shows a muted Empty row that opens the editor when empty', () => {
      render('task', {})
      expect(row().hasAttribute('data-latm-cprop-empty')).toBe(true)
      expect(row().querySelector('.latm-props-value')!.textContent).toBe('Empty')
      expect(links()).toEqual([])
      click(row())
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
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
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
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(project, 'client', ['Acme Corp'])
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
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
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
        ['Recent A']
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
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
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
        expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(project, 'client', ['Person 1'])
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
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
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
      expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledWith(project, 'client', ['Person 1'])
      expect(prepare).toHaveBeenCalledTimes(1)
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
    })
  })

  describe('Page link editor page checks (M-11)', () => {
    const openClientEditor = () => {
      renderProjectHeader(container, ctx, project, {
        search: '',
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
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
      ctx.store.upsertLocalEntity(held, false)
      renderProjectHeader(container, ctx, held, {
        search: '',
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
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

    it('shows the page as a removable Selected row and a blank, focused search with recent pages', async () => {
      const { pop, input, searchPages } = await openSingle()
      expect(chips(pop)).toEqual(['Acme'])
      expect(pop.querySelector('[data-latm-label-remove="Acme"]')).toBeTruthy()
      expect(input.value).toBe('')
      expect(document.activeElement).toBe(input)
      expect(searchPages).toHaveBeenCalledWith('', { pageFilter: undefined, limit: 6 })
      // The held page is not suggested again.
      expect(suggestions()).toEqual(['Recent A'])
    })

    it('× clears the page and keeps the picker open with the page suggested again', async () => {
      const { pop, input, held } = await openSingle()
      ;(pop.querySelector('[data-latm-label-remove="Acme"]') as HTMLButtonElement).click()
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
      expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(held, 'client', ['Globex'])
      expect(document.querySelector('[data-latm-mount="custom-property-popover"]')).toBeNull()
    })
  })

  describe('page names with commas or nested links (T-21276)', () => {
    const NAMES = ['Dec 28th, 2026', 'Page [[Nested Page]]', '[[Ann]], Bob']
    const EXISTING = [...NAMES, 'Tasks/(T-4) Call [[Ann]], Bob']

    const openPicker = async (multiple: boolean, client = '') => {
      const defs = DEFS.map((d) => (d.key === 'client' && multiple ? { ...d, multiple: true as const } : d))
      ctx.store.updateGraphState({ customProperties: defs }, { persist: false })
      const searchPages = async (q: string) => {
        const found = EXISTING.filter((name) => name.toLowerCase().includes(q.toLowerCase())).map((name) => ({ name }))
        return q && !EXISTING.includes(q) ? [...found, { name: q, isNew: true }] : found
      }
      ctx = createMockUiContext({ store: ctx.store, searchPages })
      const held = { ...project, customProperties: { ...project.customProperties, client } }
      ctx.store.upsertLocalEntity(held, false)
      container.textContent = ''
      renderProjectHeader(container, ctx, held, {
        search: '',
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
      const pop = document.querySelector('[data-latm-mount="custom-property-popover"]')!
      return { pop, input: pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement }
    }
    const row = (text: string) =>
      vi.waitFor(() => {
        const found = Array.from(document.querySelectorAll<HTMLButtonElement>('.latm-page-ac-item')).find((el) =>
          el.textContent!.startsWith(text)
        )
        expect(found).toBeTruthy()
        return found!
      })
    const type = (input: HTMLInputElement, text: string) => {
      input.value = text
      input.setSelectionRange(text.length, text.length)
      input.dispatchEvent(new Event('input'))
    }
    /** The Block 1 value the last save writes. */
    const saved = (multiple: boolean) => {
      const value = vi.mocked(ctx.mutations.updateCustomProperty).mock.lastCall![2]
      return serializeCustomPropertyValue({ type: 'page-link', multiple: multiple || undefined }, value)
    }

    it.each([false, true])('links a chosen page by its whole name (multiple: %s)', async (multiple) => {
      for (const name of NAMES) {
        const byClick = await openPicker(multiple)
        ;(await row(name)).click()
        expect(saved(multiple)).toBe(`[[${name}]]`)
        if (multiple) {
          const held = Array.from(byClick.pop.querySelectorAll('[data-latm-cprop-page]'))
          expect(held.map((el) => el.getAttribute('data-latm-cprop-page'))).toEqual([name])
        }
        closeActivePicker()

        const { input } = await openPicker(multiple)
        type(input, name)
        await vi.waitFor(() => {
          expect(document.querySelector('.latm-page-ac-item[aria-selected="true"]')?.textContent).toBe(name)
        })
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        expect(saved(multiple)).toBe(`[[${name}]]`)
        closeActivePicker()
      }
    })

    it.each([false, true])('creates one page from the create-page result (multiple: %s)', async (multiple) => {
      for (const name of ['Jan 3rd, 2027', 'New [[Nested Page]]']) {
        const { input } = await openPicker(multiple)
        type(input, name)
        ;(await row('Create page: ')).click()
        expect(saved(multiple)).toBe(`[[${name}]]`)
        closeActivePicker()
      }
    })

    it('keeps held names whole when pages are added, and still reads a typed list of links', async () => {
      const { pop, input } = await openPicker(true, '[[Dec 28th, 2026]], [[Page [[Nested Page]]]]')
      const held = () =>
        Array.from(pop.querySelectorAll('[data-latm-cprop-page]')).map((el) => el.getAttribute('data-latm-cprop-page'))
      expect(held()).toEqual(['Dec 28th, 2026', 'Page [[Nested Page]]'])
      type(input, '[[A]], [[B]]')
      ;(await row('Create page: ')).click()
      expect(saved(true)).toBe('[[Dec 28th, 2026]], [[Page [[Nested Page]]]], [[A]], [[B]]')
      ;(pop.querySelector('[data-latm-label-remove="A"]') as HTMLButtonElement).click()
      expect(saved(true)).toBe('[[Dec 28th, 2026]], [[Page [[Nested Page]]]], [[B]]')
    })

    it('adds nothing when the name of a held page is typed again', async () => {
      const { pop, input } = await openPicker(true, '[[[[Ann]], Bob]]')
      type(input, '[[ann]], Bob')
      await row('Create page: ')
      expect(document.querySelector('.latm-page-ac-item[aria-selected="true"]')).toBeNull()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      const held = Array.from(pop.querySelectorAll('[data-latm-cprop-page]'))
      expect(held.map((el) => el.getAttribute('data-latm-cprop-page'))).toEqual(['[[Ann]], Bob'])
      expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
      expect(input.value).toBe('')
    })

    it('runs the page check on the whole name only', async () => {
      const name = 'Tasks/(T-4) Call [[Ann]], Bob'
      const { input } = await openPicker(true)
      const prepare = vi.mocked(ctx.mutations.prepareNodePage)
      type(input, name)
      ;(await row('Tasks/')).click()
      await vi.waitFor(() => expect(ctx.mutations.updateCustomProperty).toHaveBeenCalled())
      expect(prepare.mock.calls).toEqual([[name, undefined]])
      expect(saved(true)).toBe(`[[${name}]]`)
    })
  })

  describe('multiple-page Page link editor', () => {
    it('adds pages to Selected, writes each change and stays open', async () => {
      const defs = DEFS.map((d) => (d.key === 'client' ? { ...d, multiple: true as const } : d))
      ctx.store.updateGraphState({ customProperties: defs }, { persist: false })
      const multiProject = { ...project, customProperties: { ...project.customProperties, client: '[[Acme]]' } }
      ctx.store.upsertLocalEntity(multiProject, false)
      renderProjectHeader(container, ctx, multiProject, {
        search: '',
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })
      ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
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

      ;(pop.querySelector('[data-latm-label-remove="Acme"]') as HTMLButtonElement).click()
      expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(multiProject, 'client', ['Globex'])
      expect(chips()).toEqual(['Globex'])
    })

    it('normalizes multi-link lists and #tags without nested brackets, deduplicates case-insensitively, and repositions', () => {
      const multiDef: CustomPropertyDef = { key: 'client', label: 'Client', type: 'page-link', appliesTo: 'project', multiple: true }
      const defs = DEFS.map((d) => (d.key === 'client' ? multiDef : d))
      ctx.store.updateGraphState({ customProperties: defs }, { persist: false })
      const multiProject = { ...project, customProperties: { ...project.customProperties, client: '' } }
      ctx.store.upsertLocalEntity(multiProject, false)
      renderProjectHeader(container, ctx, multiProject, {
        search: '',
        collapsedGroups: new Set<string>(),
        expandedSubtasks: new Set<string>(),
        propsShowEmpty: true,
      })

      // Anchor in the lower half so initial popover fits below, and growing it with chips forces a reposition upward.
      const prevInnerHeight = window.innerHeight
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 400 })
      let popHeight = 80
      FakeResizeObserver.install()
      const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.matches('[data-latm-mount="custom-property-popover"]')) return new DOMRect(40, 250, 220, popHeight)
        if (this.closest('[data-latm-cprop-row="client"]')) return new DOMRect(40, 250, 120, 24)
        return new DOMRect(0, 0, 0, 0)
      })
      try {
        ;(container.querySelector('[data-latm-cprop-row="client"]') as HTMLButtonElement).click()
        const pop = document.querySelector<HTMLElement>('[data-latm-mount="custom-property-popover"]')!
        const chips = () =>
          Array.from(pop.querySelectorAll('[data-latm-cprop-page]')).map((el) => el.getAttribute('data-latm-cprop-page'))
        const input = pop.querySelector('[data-latm-cprop-input="client"]') as HTMLInputElement
        const topBefore = parseFloat(pop.style.top)

        // Adding chips increases the popover height; reposition must move it upward to stay in-viewport.
        popHeight = 220
        input.value = '[[Page A]], [[Page B]]'
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(multiProject, 'client', ['Page A', 'Page B'])
        expect(serializeCustomPropertyValue(multiDef, ['Page A', 'Page B'])).toBe('[[Page A]], [[Page B]]')
        expect(chips()).toEqual(['Page A', 'Page B'])
        FakeResizeObserver.fireAll()
        expect(parseFloat(pop.style.top)).toBeLessThan(topBefore)

        // Duplicate (case-insensitive) plus `#Tag` adds only normalized `Tag`.
        input.value = '[[page a]], #Tag'
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        expect(ctx.mutations.updateCustomProperty).toHaveBeenLastCalledWith(multiProject, 'client', [
          'Page A',
          'Page B',
          'Tag',
        ])
        expect(serializeCustomPropertyValue(multiDef, ['Page A', 'Page B', 'Tag'])).toBe(
          '[[Page A]], [[Page B]], [[Tag]]'
        )
        expect(chips()).toEqual(['Page A', 'Page B', 'Tag'])

        // Submitting only an already-held page (case-insensitive) does not trigger a redundant write.
        vi.mocked(ctx.mutations.updateCustomProperty).mockClear()
        input.value = '#tag'
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
        expect(ctx.mutations.updateCustomProperty).not.toHaveBeenCalled()
        expect(input.value).toBe('')
      } finally {
        rectSpy.mockRestore()
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevInnerHeight })
        vi.unstubAllGlobals()
      }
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

    it('has "Hide when empty" on every property, checked by default, and saves it (T-21318)', () => {
      const boxes = (root: Element) =>
        Array.from(root.querySelectorAll<HTMLInputElement>('.latm-cprop-card [data-latm-cprop-hide-empty]'))
      const save = (root: Element) =>
        (root.querySelector('[data-latm-save-settings="true"]') as HTMLButtonElement).click()

      let drawer = openTab()
      ;(drawer.querySelector('[data-latm-add-custom-property]') as HTMLButtonElement).click()
      expect(boxes(drawer).map((b) => b.checked)).toEqual([...DEFS, 'new'].map(() => true))
      const cards = drawer.querySelectorAll('.latm-cprop-card')
      ;(cards[cards.length - 1].querySelector('[aria-label="Delete property"]') as HTMLButtonElement).click()

      boxes(drawer)[1].click()
      // Changing the type keeps the choice.
      const type = drawer.querySelector('[data-latm-cprop-index="1"] [aria-label="Property type"]') as HTMLSelectElement
      type.value = 'text'
      type.dispatchEvent(new Event('change'))
      expect(boxes(drawer)[1].checked).toBe(false)
      save(drawer)
      const saved = ctx.store.getGraphState().customProperties
      expect(saved.map((d) => d.hideWhenEmpty)).toEqual(DEFS.map((_, i) => (i === 1 ? false : undefined)))
      expect(ctx.mutations.renameCustomPropertyKeys).not.toHaveBeenCalled()

      drawer = openTab()
      expect(boxes(drawer)[1].checked).toBe(false)
      boxes(drawer)[1].click()
      save(drawer)
      expect(ctx.store.getGraphState().customProperties[1]).not.toHaveProperty('hideWhenEmpty')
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
