// @vitest-environment jsdom
/**
 * T-21158: a second click on a property trigger dismisses its open picker (`ui/pickerToggle.ts`),
 * on every surface, also after the trigger re-rendered. Clicks are full mouse presses: the
 * picker's own outside-`mousedown` handling is half of the behavior.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CustomPropertyDef, ProjectRecord, TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { openEntityContextMenu } from '../ui/entityContextMenu'
import { renderEntityPills } from '../ui/entityHeaderShell'
import { renderEntityPillContent } from '../ui/entityPill'
import { renderEntityPropertiesTable } from '../ui/entityPropertiesTable'
import { renderGroupedList } from '../ui/groupedList'
import { closeActiveModal, openCreateProjectModal, openCreateTaskModal } from '../ui/modals'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

const DEFS: CustomPropertyDef[] = [
  { key: 'notes', label: 'Notes', type: 'text', appliesTo: 'both' },
  { key: 'budget', label: 'Budget', type: 'number', appliesTo: 'both' },
  { key: 'area', label: 'Area', type: 'select', appliesTo: 'both', options: [{ value: 'UI' }] },
  { key: 'browsers', label: 'Browsers', type: 'multi-select', appliesTo: 'both', options: [{ value: 'Mac' }, { value: 'Linux' }] },
  { key: 'qa', label: 'QA', type: 'date', appliesTo: 'both' },
  { key: 'owners', label: 'Owners', type: 'page-link', appliesTo: 'both', multiple: true },
  { key: 'spec', label: 'Spec', type: 'link', appliesTo: 'both' },
  { key: 'done', label: 'Done', type: 'checkbox', appliesTo: 'both' },
]
const CUSTOM_VALUES = {
  notes: 'hi',
  budget: '3',
  area: 'UI',
  browsers: 'Mac',
  qa: '[[2026-12-01]]',
  owners: '[[Ada]], [[Bob]]',
  spec: '[Spec](https://example.com)',
  done: 'true',
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const popovers = () => Array.from(document.querySelectorAll<HTMLElement>('.latm-popover'))
const q = <T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document) => {
  const el = root.querySelector<T>(selector)
  if (!el) throw new Error(`missing ${selector}`)
  return el
}

/** A real mouse click: press, release, click, then the timers they start. */
async function press(el: HTMLElement): Promise<void> {
  for (const type of ['mousedown', 'mouseup', 'click']) {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  }
  await tick()
}

/** First click opens one picker, the second dismisses it, a third opens it again. */
async function expectToggles(trigger: () => HTMLElement): Promise<void> {
  await press(trigger())
  expect(popovers()).toHaveLength(1)
  await press(trigger())
  expect(popovers()).toHaveLength(0)
  await press(trigger())
  expect(popovers()).toHaveLength(1)
  closeAllPopovers()
}

let ctx: UiContext
let task: TaskRecord
let other: TaskRecord
let project: ProjectRecord
let container: HTMLElement

beforeEach(() => {
  project = createProjectRecord({ numericId: 1, title: 'Launch', labels: ['ui'], priority: 'High', targetDate: '2026-12-20' })
  const fields = { project: project.originalName, priority: 'High' as const, due: '2026-12-10', labels: ['ui', 'bug'] }
  task = createTaskRecord({ numericId: 1, title: 'Alpha', ...fields, customProperties: CUSTOM_VALUES })
  other = createTaskRecord({ numericId: 2, title: 'Beta', ...fields })
  ctx = createMockUiContext({
    store: createMockStore({
      tasks: [task, other],
      projects: [project],
      settings: { customProperties: DEFS },
      dateFormat: 'yyyy-MM-dd',
    }),
  })
  container = document.createElement('div')
  container.setAttribute('data-latm-mount', 'test')
  document.body.appendChild(container)
})

afterEach(() => {
  closeAllPopovers()
  closeActiveModal()
  document.body.innerHTML = ''
})

describe('detail header pills', () => {
  const render = () => container.replaceChildren(renderEntityPills(ctx, task, []))
  const pill = (name: string) => q(`[data-latm-header-pill="${name}"]`)

  it.each(['status', 'priority', 'dates', 'labels'])('%s toggles', async (name) => {
    render()
    await expectToggles(() => pill(name))
  })

  it('still dismisses after the header re-rendered under the open picker', async () => {
    render()
    await press(pill('labels'))
    render()
    await press(pill('labels'))
    expect(popovers()).toHaveLength(0)
  })

  it('switches to another property with one click', async () => {
    render()
    await press(pill('status'))
    await press(pill('priority'))
    expect(popovers().map((p) => p.getAttribute('aria-label'))).toEqual(['Select priority'])
  })

  it('a keyboard click (no mousedown) dismisses too', async () => {
    render()
    pill('status').click()
    pill('status').click()
    expect(popovers()).toHaveLength(0)
  })

  it('Esc and an outside click close the picker, and the next click opens it', async () => {
    render()
    await press(pill('dates'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(popovers()).toHaveLength(0)
    await press(pill('dates'))
    expect(popovers()).toHaveLength(1)
    await press(document.body)
    expect(popovers()).toHaveLength(0)
    await press(pill('dates'))
    expect(popovers()).toHaveLength(1)
  })

  it('a press released elsewhere does not swallow a later click', async () => {
    render()
    await press(pill('status'))
    pill('status').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(popovers()).toHaveLength(0)
    await press(pill('status'))
    expect(popovers()).toHaveLength(1)
  })
})

describe('Properties table', () => {
  const render = () => container.replaceChildren(renderEntityPropertiesTable(ctx, task))
  const label = (key: string) => q(`[data-latm-prop-row="${key}"] .latm-props-label`)
  const value = (key: string) => q(`[data-latm-prop-row="${key}"] .latm-props-value`)
  const rows = ['status', 'priority', 'project', 'dates', 'labels', 'notes', 'budget', 'area', 'browsers', 'qa', 'owners', 'spec']
    .map((key) => (key in CUSTOM_VALUES ? `cprop:${key}` : key))

  it.each(rows)('%s toggles from its label, its value, or one after the other', async (key) => {
    render()
    await expectToggles(() => label(key))
    await expectToggles(() => value(key))
    await press(label(key))
    await press(value(key))
    expect(popovers()).toHaveLength(0)
  })

  it.each(['labels', 'dates', 'cprop:browsers', 'cprop:owners', 'cprop:qa'])(
    '%s still dismisses after the table re-rendered',
    async (key) => {
      render()
      await press(value(key))
      render()
      await press(label(key))
      expect(popovers()).toHaveLength(0)
    }
  )

  it('links keep their click while their row’s editor is open', async () => {
    render()
    await press(label('cprop:owners'))
    await press(q('[data-latm-prop-row="cprop:owners"] .latm-props-value button, [data-latm-prop-row="cprop:owners"] .latm-props-value a'))
    expect(ctx.openPage).toHaveBeenCalledTimes(1)
    // The link's press is over: the row opens its editor again.
    await press(label('cprop:owners'))
    expect(popovers()).toHaveLength(1)
  })

  it('a checkbox row toggles its value on every click', async () => {
    render()
    await press(label('cprop:done'))
    await press(label('cprop:done'))
    expect(ctx.mutations.updateCustomProperty).toHaveBeenCalledTimes(2)
  })
})

describe('task rows, group headers and the bulk bar', () => {
  const render = (viewMode: 'list' | 'table', selectedTasks?: Set<string>) =>
    renderGroupedList(container, ctx, {
      groupBy: 'project',
      tasks: ctx.store.getAllTasks(),
      projects: [project],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode,
      selectedTasks,
    })
  const control = (ticket: string, action: string) =>
    q(`[data-latm-task-ticket="${ticket}"] [data-latm-row-action="${action}"]`)

  it.each(['list', 'table'] as const)('%s row controls toggle', async (mode) => {
    render(mode)
    for (const action of ['status', 'priority', 'date', 'labels']) await expectToggles(() => control('T-1', action))
  })

  it('the same property of another task opens for that task', async () => {
    render('list')
    await press(control('T-1', 'labels'))
    await press(control('T-2', 'labels'))
    expect(popovers()).toHaveLength(1)
    await press(control('T-2', 'labels'))
    expect(popovers()).toHaveLength(0)
  })

  it('dismisses after a label edit re-rendered the row', async () => {
    render('list')
    await press(control('T-1', 'labels'))
    ctx.store.upsertLocalEntity({ ...task, labels: ['ui'] })
    render('list')
    expect(popovers()).toHaveLength(1)
    await press(control('T-1', 'labels'))
    expect(popovers()).toHaveLength(0)
  })

  it('the project group header status toggles', async () => {
    render('list')
    await expectToggles(() => q('.latm-group-header .latm-pill-status-btn'))
  })

  it('every bulk action toggles, also after the bar re-rendered', async () => {
    const selected = new Set([task.lowerName, other.lowerName])
    render('list', selected)
    const action = (name: string) => q(`[data-latm-bulk-action="${name}"]`)
    for (const name of ['status', 'priority', 'project', 'dates', 'labels']) await expectToggles(() => action(name))
    await press(action('labels'))
    render('list', selected)
    await press(action('labels'))
    expect(popovers()).toHaveLength(0)
  })

  it('a picker opened from the actions menu does not block the menu or the row’s own trigger', async () => {
    render('list')
    const handle = q('[data-latm-task-ticket="T-1"] .latm-drag-handle')
    openEntityContextMenu(ctx, task, handle)
    await tick()
    await press(q('[data-latm-menu-item="edit-properties"]'))
    await press(q('[data-latm-menu-item="status"]'))
    expect(popovers()).toHaveLength(1)
    await press(control('T-1', 'status'))
    expect(popovers()).toHaveLength(1)
    openEntityContextMenu(ctx, task, handle)
    expect(q('[data-latm-mount="entity-context-menu"]')).toBeTruthy()
  })
})

describe('Projects pane', () => {
  it.each(['list', 'table', 'grid'] as const)('%s controls toggle', async (projectViewMode) => {
    const state: TasksHubState = {
      activePane: 'projects',
      preset: 'all',
      projectPreset: 'all',
      projectViewMode,
      projectFilter: createDefaultProjectFilterState(),
      showCompletedProjects: true,
      showSubtasks: true,
      filter: createDefaultFilterState(ctx.store.settings),
      legacySearch: '',
      legacyMarkerFilter: null,
      legacyItems: null,
      legacyLoading: false,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      legacyCount: 0,
    }
    renderTasksHub(container, ctx, state)
    const controls = Array.from(q('[data-latm-project-ticket="P-1"]').querySelectorAll<HTMLElement>('button')).filter(
      (b) => !b.matches('[data-latm-row-open], .latm-proj-card-title, .latm-drag-handle') && !/New task/.test(b.title)
    )
    expect(controls.length).toBeGreaterThanOrEqual(4)
    for (const c of controls) await expectToggles(() => c)
  })
})

describe('Create modals', () => {
  it.each([
    ['task', openCreateTaskModal],
    ['project', openCreateProjectModal],
  ] as const)('%s fields toggle', async (_type, open) => {
    open(ctx)
    const names = Array.from(document.querySelectorAll<HTMLElement>('[data-latm-field]'))
      .filter((el) => el.getAttribute('role') !== 'checkbox')
      .map((el) => el.dataset.latmField!)
    expect(names).toEqual(expect.arrayContaining(['status', 'priority', 'labels', 'cprop-area', 'cprop-browsers', 'cprop-qa', 'cprop-owners']))
    for (const name of names) {
      const trigger = () => {
        const el = q(`[data-latm-field="${name}"]`)
        return el.matches('button') ? el : q('button', el)
      }
      await expectToggles(trigger)
    }
  })

  it('a chip field dismisses after an edit replaced its chips', async () => {
    openCreateTaskModal(ctx)
    const add = () => q('[data-latm-field="labels"] button:last-child')
    await press(add())
    await press(q('.latm-popover .latm-option-item'))
    expect(document.querySelectorAll('[data-latm-field="labels"] .latm-label-chip')).toHaveLength(1)
    await press(add())
    expect(popovers()).toHaveLength(0)
  })
})

it('the inline pill status toggles', async () => {
  const pillEl = document.createElement('span')
  pillEl.setAttribute('data-latm-mount', 'inline-pill')
  container.appendChild(pillEl)
  renderEntityPillContent(pillEl, {
    doc: document,
    entity: task,
    fallback: task,
    settings: ctx.store.settings,
    onUpdateStatus: vi.fn(),
    onOpenPage: vi.fn(),
  })
  await expectToggles(() => q('.latm-pill-status-btn', pillEl))
})
