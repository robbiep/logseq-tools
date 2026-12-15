import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EntityMutations } from '../data/mutations'
import { TaskManagerStore } from '../data/store'
import { TodoSyncManager } from '../data/todoSync'
import { isGraphChangedError } from '../data/graphChanged'
import {
  applyOptionChangeToDefs,
  applyOptionChangeToFilter,
  applyOptionChangeToLabelColors,
  applyOptionChangeToList,
  rewriteViewStateForOptionChange,
  sanitizeLabelValue,
  validateOptionRename,
} from '../model/optionEdits'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { CustomPropertyDef, HubViewState, ProjectSavedView, SavedView } from '../model/types'
import { DEFAULT_SETTINGS, getDefaultLabelColor } from '../model/workflows'
import { applyCustomOptionChange, applyLabelChange, customOptionEditHandlers, labelEditHandlers } from '../ui/optionEditActions'
import { describeOptionUsage } from '../ui/optionEditMenu'
import { closeActivePicker, hasActivePicker, openLabelsPicker, type OptionEditHandlers } from '../ui/pickers'
import { createMockUiContext } from './helpers/factories'
import { createFakeLogseq, installFakeLogseq, type FakeLogseq } from './helpers/logseqFake'

const ANCHOR = { top: 0, left: 0, bottom: 10, right: 10, width: 10, height: 10 }

const savedView = (labels: string[], customFilters?: Record<string, string[]>): SavedView => ({
  id: 'v1',
  name: 'View',
  preset: 'all',
  viewMode: 'list',
  filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), labels, ...(customFilters ? { customFilters } : {}) },
  showSubtasks: true,
  showClosedSubtasks: false,
})
const projectView = (labels: string[]): ProjectSavedView => ({
  id: 'p1',
  name: 'Projects',
  preset: 'all',
  viewMode: 'table',
  filter: { ...createDefaultProjectFilterState(), labels },
})
const hubView = (taskLabels: string[], projectLabels: string[]): HubViewState => ({
  activePane: 'tasks',
  tasks: {
    preset: 'all',
    activeViewId: null,
    viewMode: 'list',
    showSubtasks: true,
    showClosedSubtasks: false,
    filter: { ...createDefaultFilterState(DEFAULT_SETTINGS), labels: taskLabels },
  },
  projects: {
    preset: 'all',
    activeViewId: null,
    viewMode: 'table',
    filter: { ...createDefaultProjectFilterState(), labels: projectLabels },
  },
})

const AREAS: CustomPropertyDef = {
  key: 'areas',
  label: 'Areas',
  type: 'multi-select',
  appliesTo: 'both',
  options: [{ value: 'UI', color: '#22c55e' }, { value: 'API' }, { value: 'Docs' }],
}

describe('option edit model (U-29)', () => {
  it('validates renames: blank, duplicates ignoring case, unchanged, case-only', () => {
    const sanitize = (raw: string) => sanitizeLabelValue(raw) || null
    const known = ['UI', 'Docs']
    expect(validateOptionRename('Bug', '  ', known, sanitize).error).toBe('Enter a name.')
    expect(validateOptionRename('Bug', 'docs', known, sanitize).error).toBe('"docs" already exists.')
    expect(validateOptionRename('Bug', 'Bug', known, sanitize)).toEqual({ value: 'Bug', error: null, unchanged: true })
    expect(validateOptionRename('Bug', 'BUG', known, sanitize)).toEqual({ value: 'BUG', error: null, unchanged: false })
    expect(validateOptionRename('Bug', ' [[Defect]], x ', known, sanitize).value).toBe('Defect x')
  })

  it('renames in place, de-duplicates and removes, matching ignoring case', () => {
    const list = ['UI', 'bug', 'Docs']
    expect(applyOptionChangeToList(list, { from: 'Bug', to: 'Defect' })).toEqual(['UI', 'Defect', 'Docs'])
    expect(applyOptionChangeToList(list, { from: 'BUG', to: 'docs' })).toEqual(['UI', 'docs'])
    expect(applyOptionChangeToList(list, { from: 'bug', to: null })).toEqual(['UI', 'Docs'])
    expect(applyOptionChangeToList(list, { from: 'Nope', to: 'X' })).toBe(list)
  })

  it('moves or drops a label color override', () => {
    const map = { bug: '#111111', UI: '#222222' }
    expect(applyOptionChangeToLabelColors(map, { from: 'Bug', to: 'Defect' })).toEqual({ Defect: '#111111', UI: '#222222' })
    expect(applyOptionChangeToLabelColors(map, { from: 'Bug', to: null })).toEqual({ UI: '#222222' })
    // A stale override for the new name (no label holds it) is replaced by the moved color.
    expect(applyOptionChangeToLabelColors({ bug: '#111111', defect: '#333333' }, { from: 'Bug', to: 'Defect' })).toEqual({
      Defect: '#111111',
    })
  })

  it('keeps a default label color across renames (U-33)', () => {
    const map = { UI: '#222222' }
    const docs = getDefaultLabelColor('Docs')
    expect(getDefaultLabelColor('Manual')).not.toBe(docs)
    // A default color is saved under the new name; a second rename carries it on.
    const once = applyOptionChangeToLabelColors(map, { from: 'Docs', to: 'Manual' })
    expect(once).toEqual({ UI: '#222222', Manual: docs })
    expect(applyOptionChangeToLabelColors(once, { from: 'Manual', to: 'Guide' })).toEqual({ UI: '#222222', Guide: docs })
    // Case-only: the new name derives the same color, so nothing is saved.
    expect(applyOptionChangeToLabelColors(map, { from: 'Docs', to: 'DOCS' })).toBe(map)
    // A stale override at the new name is replaced by the current (default) color.
    expect(applyOptionChangeToLabelColors({ manual: '#333333' }, { from: 'Docs', to: 'Manual' })).toEqual({ Manual: docs })
    expect(applyOptionChangeToLabelColors({ docs: '#333333' }, { from: 'Docs', to: 'DOCS' })).toEqual({ DOCS: '#333333' })
  })

  it('keeps a default option color when renaming an option without a saved color (U-33)', () => {
    const api = getDefaultLabelColor('API')
    expect(getDefaultLabelColor('Backend')).not.toBe(api)
    const once = applyOptionChangeToDefs([AREAS], 'areas', { from: 'API', to: 'Backend' })!
    expect(once[0].options![1]).toEqual({ value: 'Backend', color: api })
    const twice = applyOptionChangeToDefs(once, 'areas', { from: 'Backend', to: 'Server' })!
    expect(twice[0].options![1]).toEqual({ value: 'Server', color: api })
    // Case-only: same derived color, nothing saved.
    expect(applyOptionChangeToDefs([AREAS], 'areas', { from: 'API', to: 'api' })![0].options![1]).toEqual({ value: 'api' })
  })

  it('rewrites custom filter tokens, keeping special tokens and dropping empty keys', () => {
    const target = { kind: 'custom', key: 'areas', appliesTo: 'both' } as const
    const filter = { ...createDefaultFilterState(DEFAULT_SETTINGS), customFilters: { areas: ['UI', '__empty__'], other: ['UI'] } }
    expect(applyOptionChangeToFilter(filter, 'task', target, { from: 'ui', to: 'Design' }).customFilters).toEqual({
      areas: ['Design', '__empty__'],
      other: ['UI'],
    })
    const only = { ...createDefaultFilterState(DEFAULT_SETTINGS), customFilters: { areas: ['UI'] } }
    expect(applyOptionChangeToFilter(only, 'task', target, { from: 'UI', to: null })).not.toHaveProperty('customFilters')
    expect(applyOptionChangeToFilter(filter, 'task', target, { from: 'API', to: null })).toBe(filter)
    expect(applyOptionChangeToFilter(filter, 'task', target, { from: '__empty__', to: null })).toBe(filter)
  })

  it('rewrites label filters in saved views and the Hub view, only where they change', () => {
    const out = rewriteViewStateForOptionChange(
      { savedViews: [savedView(['Bug'])], projectSavedViews: [projectView(['UI'])], hubViewState: hubView([], ['bug']) },
      { kind: 'label' },
      { from: 'Bug', to: 'Defect' }
    )
    expect(out.savedViews![0].filter.labels).toEqual(['Defect'])
    expect(out.projectSavedViews).toBeUndefined()
    expect(out.hubViewState!.projects.filter.labels).toEqual(['Defect'])
  })

  it('limits custom filter rewrites to the panes the definition applies to', () => {
    const out = rewriteViewStateForOptionChange(
      { savedViews: [savedView([], { areas: ['UI'] })], projectSavedViews: [] },
      { kind: 'custom', key: 'areas', appliesTo: 'project' },
      { from: 'UI', to: null }
    )
    expect(out.savedViews).toBeUndefined()
  })

  it('renames (keeping color/position) and deletes options; refuses deleting the last one', () => {
    const defs = [AREAS]
    expect(applyOptionChangeToDefs(defs, 'areas', { from: 'ui', to: 'Design' })![0].options).toEqual([
      { value: 'Design', color: '#22c55e' },
      { value: 'API' },
      { value: 'Docs' },
    ])
    expect(applyOptionChangeToDefs(defs, 'areas', { from: 'API', to: null })![0].options!.map((o) => o.value)).toEqual([
      'UI',
      'Docs',
    ])
    expect(applyOptionChangeToDefs(defs, 'areas', { from: 'Legacy', to: 'X' })).toBe(defs)
    const single: CustomPropertyDef[] = [{ ...AREAS, options: [{ value: 'UI' }] }]
    expect(applyOptionChangeToDefs(single, 'areas', { from: 'UI', to: null })).toBeNull()
    expect(AREAS.options![0]).toEqual({ value: 'UI', color: '#22c55e' })
  })

  it('describes usage counts', () => {
    expect(describeOptionUsage({ tasks: 0, projects: 0 })).toBe('no tasks or projects')
    expect(describeOptionUsage({ tasks: 1, projects: 0 })).toBe('1 task')
    expect(describeOptionUsage({ tasks: 2, projects: 1 })).toBe('2 tasks and 1 project')
  })
})

describe('option picker chips + edit menu (U-29)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })
  afterEach(() => {
    closeActivePicker()
    document.body.innerHTML = ''
  })

  const pop = () => document.querySelector<HTMLElement>('.latm-option-picker')!
  const menu = () => document.querySelector<HTMLElement>('[data-latm-option-edit-menu]')
  const editBtn = (v: string) => document.querySelector<HTMLButtonElement>(`[data-latm-option-edit="${v}"]`)!
  const item = (v: string) => document.querySelector<HTMLButtonElement>(`.latm-option-item[title="${v}"]`)!
  const names = (root: Element | null) =>
    root ? Array.from(root.querySelectorAll('.latm-option-item')).map((el) => el.getAttribute('title')) : []
  const selectedNames = () => names(document.querySelector('[data-latm-labels-selected]'))
  const listNames = () => names(pop().querySelector('.latm-popover-list'))
  const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
  const mousedown = (el: Element) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  const flush = () => new Promise((r) => setTimeout(r, 0))

  function open(selected: string[], available: string[], edit: Partial<OptionEditHandlers> = {}) {
    const onChange = vi.fn()
    const handlers: OptionEditHandlers = {
      sanitize: (raw) => sanitizeLabelValue(raw) || null,
      rename: vi.fn(),
      usage: vi.fn(() => ({ tasks: 3, projects: 1 })),
      remove: vi.fn(),
      onSelectionEdited: vi.fn(),
      ...edit,
    }
    const onLabelColorChange = vi.fn()
    openLabelsPicker(document, ANCHOR, {
      selectedLabels: selected,
      availableLabels: available,
      labelColors: {},
      onChange,
      onLabelColorChange,
      edit: handlers,
    })
    return { onChange, handlers, onLabelColorChange }
  }

  it('renders values as colored label chips without dots', () => {
    open(['UI'], ['Bug'])
    expect(document.querySelector('.latm-label-dot')).toBeNull()
    for (const v of ['UI', 'Bug']) {
      const chip = item(v).querySelector<HTMLElement>('.latm-option-chip')!
      expect(chip.classList.contains('latm-label-chip')).toBe(true)
      expect(chip.style.backgroundColor).not.toBe('')
      expect(chip.textContent).toBe(v)
    }
  })

  it('puts the edit button beside × on Selected rows and in a hover row in the list', () => {
    open(['UI'], ['Bug'])
    const selectedRow = document.querySelector('[data-latm-labels-selected-row="UI"]')!
    const buttons = Array.from(selectedRow.querySelectorAll('button'))
    const edit = buttons.indexOf(editBtn('UI'))
    expect(edit).toBeGreaterThan(0)
    expect(buttons[edit + 1].hasAttribute('data-latm-label-remove')).toBe(true)
    expect(editBtn('Bug').closest('.latm-option-row')).not.toBeNull()
    expect(editBtn('Bug').closest('.latm-option-row')!.contains(item('Bug'))).toBe(true)
  })

  it('edit opens a body-level overlay without toggling; rows still toggle without opening it', async () => {
    const { onChange } = open([], ['Bug', 'UI'])
    editBtn('Bug').click()
    expect(onChange).not.toHaveBeenCalled()
    expect(menu()).not.toBeNull()
    expect(menu()!.parentElement).toBe(document.body)
    expect(pop().contains(menu())).toBe(false)
    expect(menu()!.style.left).not.toBe('')
    await flush()
    // A click on another row closes the menu (outside mousedown) and toggles as before.
    mousedown(item('UI'))
    item('UI').click()
    expect(menu()).toBeNull()
    expect(onChange).toHaveBeenCalledWith(['UI'])
    expect(hasActivePicker()).toBe(true)
  })

  it('Escape and outside clicks close only the menu, keeping the picker and its state', async () => {
    open(['UI'], ['Bug'])
    editBtn('Bug').click()
    await flush()
    key('Escape')
    expect(menu()).toBeNull()
    expect(hasActivePicker()).toBe(true)
    expect(selectedNames()).toEqual(['UI'])

    editBtn('Bug').click()
    await flush()
    mousedown(document.body)
    expect(menu()).toBeNull()
    expect(hasActivePicker()).toBe(true)

    // With no menu open, Escape closes the picker again.
    key('Escape')
    expect(hasActivePicker()).toBe(false)
  })

  it('changes color live from the menu without toggling', () => {
    const { onChange, onLabelColorChange } = open([], ['Bug'])
    editBtn('Bug').click()
    menu()!.querySelector<HTMLButtonElement>('[data-swatch-color="#22c55e"]')!.click()
    expect(onLabelColorChange).toHaveBeenCalledWith('Bug', '#22c55e')
    expect(item('Bug').querySelector<HTMLElement>('.latm-option-chip')!.style.color).toBe('rgb(34, 197, 94)')
    expect(menu()).not.toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('validates renames and applies a valid one at once', () => {
    const { onChange, handlers } = open(['Bug', 'UI'], ['Docs'])
    editBtn('Bug').click()
    const input = menu()!.querySelector<HTMLInputElement>('[data-latm-option-rename-input]')!
    const save = menu()!.querySelector<HTMLButtonElement>('[data-latm-option-rename-save]')!
    expect(input.value).toBe('Bug')

    input.value = '   '
    save.click()
    expect(menu()!.querySelector('.latm-option-edit-error')!.textContent).toBe('Enter a name.')
    input.value = 'docs'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(menu()!.querySelector('.latm-option-edit-error')!.textContent).toBe('"docs" already exists.')
    expect(handlers.rename).not.toHaveBeenCalled()

    input.value = 'Defect'
    save.click()
    expect(menu()).toBeNull()
    expect(handlers.rename).toHaveBeenCalledWith('Bug', 'Defect')
    expect(selectedNames()).toEqual(['Defect', 'UI'])
    expect(handlers.onSelectionEdited).toHaveBeenCalledWith(['Defect', 'UI'])
    expect(onChange).not.toHaveBeenCalled()
    expect(hasActivePicker()).toBe(true)
  })

  const chipColor = (v: string) => item(v).querySelector<HTMLElement>('.latm-option-chip')!.style.color
  const rename = (from: string, to: string) => {
    if (menu()?.getAttribute('data-latm-option-edit-menu') !== from) editBtn(from).click()
    menu()!.querySelector<HTMLInputElement>('[data-latm-option-rename-input]')!.value = to
    menu()!.querySelector<HTMLButtonElement>('[data-latm-option-rename-save]')!.click()
  }

  it('keeps the default and picked colors across renames in the open picker (U-33)', () => {
    open(['Docs'], ['Bug'])
    const docs = chipColor('Docs')
    rename('Docs', 'Manual')
    expect(chipColor('Manual')).toBe(docs)
    rename('Manual', 'Guide')
    expect(chipColor('Guide')).toBe(docs)
    // A color picked earlier in this session is kept too.
    editBtn('Bug').click()
    menu()!.querySelector<HTMLButtonElement>('[data-swatch-color="#22c55e"]')!.click()
    rename('Bug', 'Defect')
    expect(chipColor('Defect')).toBe('rgb(34, 197, 94)')
  })

  it('confirms a delete with the usage count before removing', () => {
    const { handlers } = open(['UI'], ['Bug'])
    editBtn('Bug').click()
    menu()!.querySelector<HTMLButtonElement>('[data-latm-option-delete]')!.click()
    expect(menu()!.textContent).toContain('It will be removed from 3 tasks and 1 project.')
    menu()!.querySelector<HTMLButtonElement>('[data-latm-option-delete-cancel]')!.click()
    expect(menu()!.querySelector('[data-latm-option-rename-input]')).not.toBeNull()
    expect(handlers.remove).not.toHaveBeenCalled()

    menu()!.querySelector<HTMLButtonElement>('[data-latm-option-delete]')!.click()
    menu()!.querySelector<HTMLButtonElement>('[data-latm-option-delete-confirm]')!.click()
    expect(handlers.remove).toHaveBeenCalledWith('Bug')
    expect(menu()).toBeNull()
    expect(listNames()).toEqual([])
    expect(selectedNames()).toEqual(['UI'])
    expect(hasActivePicker()).toBe(true)
  })

  it('disables Delete with the reason when it is blocked', () => {
    open([], ['Bug'], { deleteBlockedReason: () => 'Needs one option.' })
    editBtn('Bug').click()
    const del = menu()!.querySelector<HTMLButtonElement>('[data-latm-option-delete]')!
    expect(del.disabled).toBe(true)
    expect(menu()!.textContent).toContain('Needs one option.')
  })
})

describe('graph-wide rename / delete (U-29)', () => {
  let fake: FakeLogseq
  let restore: () => void
  let store: TaskManagerStore
  let mutations: EntityMutations

  const T1 = 'Tasks/(T-1) Alpha'
  const T2 = 'Tasks/(T-2) Beta'
  const P1 = 'Projects/(P-1) Launch'

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0))
    fake = createFakeLogseq()
    restore = installFakeLogseq(fake)
    store = new TaskManagerStore()
    await store.hydrate()
    store.updateGraphState(
      {
        customProperties: [AREAS],
        labelColors: { bug: '#111111' },
        savedViews: [savedView(['Bug'], { areas: ['UI'] })],
        hubViewState: hubView(['bug'], []),
      },
      { persist: false }
    )
    mutations = new EntityMutations(store, new TodoSyncManager(store))
    await mutations.createTask({ title: 'Alpha', labels: ['UI', 'Bug', 'Ops'], priority: 'High' })
    await mutations.createTask({ title: 'Beta', labels: ['Docs'] })
    await mutations.createProject({ title: 'Launch', labels: ['bug'] })
    await mutations.updateCustomProperty(store.getTask(T1)!, 'areas', ['API', 'UI', 'Docs'])
    await mutations.updateCustomProperty(store.getProject(P1)!, 'areas', ['UI'])
    fake.Editor.updateBlock.mockClear()
  })

  afterEach(() => {
    restore()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const block1 = (page: string) => fake.inspect.contents(page)[0]

  it('renames a label on every page, its color and saved/Hub/live filters, keeping everything else', async () => {
    const ctx = createMockUiContext({ store, mutations, rewriteLiveHubFilters: vi.fn() })
    const before = block1(T1)
    vi.setSystemTime(new Date(2026, 11, 4, 11, 0))
    await applyLabelChange(ctx, { from: 'Bug', to: 'Defect' })

    expect(block1(T1)).toBe(before.replace(/^labels:: .*$/m, 'labels:: UI, Defect, Ops'))
    expect(block1(P1)).toMatch(/^labels:: Defect$/m)
    expect(block1(T2)).toMatch(/^labels:: Docs$/m)
    expect(fake.Editor.updateBlock).toHaveBeenCalledTimes(2)
    expect(store.getTask(T1)!.labels).toEqual(['UI', 'Defect', 'Ops'])
    expect(store.getTask(T1)!.priority).toBe('High')
    expect(store.settings.labelColors).toEqual({ Defect: '#111111' })
    expect(store.settings.savedViews[0].filter.labels).toEqual(['Defect'])
    expect(store.settings.hubViewState!.tasks.filter.labels).toEqual(['Defect'])
    const [liveTask] = vi.mocked(ctx.rewriteLiveHubFilters!).mock.calls[0]
    expect(liveTask({ ...createDefaultFilterState(DEFAULT_SETTINGS), labels: ['bug'] }).labels).toEqual(['Defect'])
    expect(ctx.showToast).toHaveBeenCalledWith('Renamed "Bug" to "Defect" on 2 tasks/projects', 'success')
  })

  it('saves a default label color under the new name on rename (U-33)', async () => {
    const ctx = createMockUiContext({ store, mutations })
    await applyLabelChange(ctx, { from: 'Docs', to: 'Manual' })
    expect(store.settings.labelColors).toEqual({ bug: '#111111', Manual: getDefaultLabelColor('Docs') })
  })

  it('deletes a label everywhere after confirmation counts its holders', async () => {
    const ctx = createMockUiContext({ store, mutations })
    expect(labelEditHandlers(ctx).usage('BUG')).toEqual({ tasks: 1, projects: 1 })
    await applyLabelChange(ctx, { from: 'Bug', to: null })
    expect(block1(T1)).toMatch(/^labels:: UI, Ops$/m)
    expect(block1(P1)).not.toMatch(/^labels::/m)
    expect(store.getProject(P1)!.labels).toEqual([])
    expect(store.settings.labelColors).toEqual({})
    expect(store.allLabels.has('Bug')).toBe(false)
    expect(store.settings.savedViews[0].filter.labels).toEqual([])
  })

  it('renames a multi-select option in the definition, pages and filters, keeping other values', async () => {
    const ctx = createMockUiContext({ store, mutations })
    await applyCustomOptionChange(ctx, 'areas', { from: 'UI', to: 'Design' })
    expect(store.settings.customProperties[0].options![0]).toEqual({ value: 'Design', color: '#22c55e' })
    expect(block1(T1)).toMatch(/^areas:: API, Design, Docs$/m)
    expect(block1(P1)).toMatch(/^areas:: Design$/m)
    expect(store.getTask(T1)!.customProperties.areas).toBe('API, Design, Docs')
    expect(store.settings.savedViews[0].filter.customFilters).toEqual({ areas: ['Design'] })
  })

  it('deletes an option from the definition and pages; refuses the last option', async () => {
    const ctx = createMockUiContext({ store, mutations })
    await applyCustomOptionChange(ctx, 'areas', { from: 'UI', to: null })
    expect(store.settings.customProperties[0].options!.map((o) => o.value)).toEqual(['API', 'Docs'])
    expect(block1(T1)).toMatch(/^areas:: API, Docs$/m)
    expect(block1(P1)).not.toMatch(/^areas::/m)

    store.updateGraphState({ customProperties: [{ ...AREAS, options: [{ value: 'API' }] }] }, { persist: false })
    fake.Editor.updateBlock.mockClear()
    await expect(applyCustomOptionChange(ctx, 'areas', { from: 'API', to: null })).rejects.toThrow(
      'A property needs at least one option'
    )
    expect(fake.Editor.updateBlock).not.toHaveBeenCalled()
  })

  it('renames hand-typed values on pages without touching the definition', async () => {
    const ctx = createMockUiContext({ store, mutations })
    await mutations.updateCustomProperty(store.getTask(T2)!, 'areas', ['Legacy'])
    await applyCustomOptionChange(ctx, 'areas', { from: 'legacy', to: 'Old' })
    expect(block1(T2)).toMatch(/^areas:: Old$/m)
    expect(store.settings.customProperties[0].options!.map((o) => o.value)).toEqual(['UI', 'API', 'Docs'])
  })

  it('counts hand-typed values on any page as taken for a rename', async () => {
    const ctx = createMockUiContext({ store, mutations })
    await mutations.updateCustomProperty(store.getTask(T2)!, 'areas', ['Legacy'])
    expect(customOptionEditHandlers(ctx, AREAS).valuesInUse!()).toContain('Legacy')
  })

  it('re-renders mounted Hubs even when nothing is saved', async () => {
    const ctx = createMockUiContext({ store, mutations, rewriteLiveHubFilters: vi.fn() })
    const notify = vi.spyOn(store, 'notify')
    await applyLabelChange(ctx, { from: 'Unused', to: 'Other' })
    expect(ctx.rewriteLiveHubFilters).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalled()
  })

  it('aborts once the graph changes mid-way', async () => {
    let writes = 0
    const original = fake.Editor.updateBlock.getMockImplementation()!
    fake.Editor.updateBlock.mockImplementation(async (...args: Parameters<typeof original>) => {
      const res = await original(...args)
      if (++writes === 1) store.resetForGraphChange()
      return res
    })
    const err = await mutations.rewriteLabelOnEntities({ from: 'Bug', to: 'Defect' }).catch((e: unknown) => e)
    expect(isGraphChangedError(err)).toBe(true)
    expect(writes).toBe(1)
  })
})
