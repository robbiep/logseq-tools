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
import { openCreateTaskModal } from '../ui/createTaskDialog'
import { closeActiveModal, openCreateProjectModal } from '../ui/modals'
import { closeAllPopovers } from '../ui/popoverManager'
import { renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import { createMockStore, createMockUiContext, createProjectRecord, createTaskRecord } from './helpers/factories'

const DEFS: CustomPropertyDef[] = [
  { key: 'browsers', label: 'Browsers', type: 'multi-select', appliesTo: 'both', options: [{ value: 'Mac' }] },
  { key: 'qa', label: 'QA', type: 'date', appliesTo: 'both' },
  { key: 'owners', label: 'Owners', type: 'page-link', appliesTo: 'both', multiple: true },
]
const CUSTOM_VALUES = { browsers: 'Mac', qa: '[[2026-12-01]]', owners: '[[Ada]], [[Bob]]' }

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

  it('toggles, and switches to another property with one click', async () => {
    render()
    await expectToggles(() => pill('status'))
    await press(pill('status'))
    await press(pill('priority'))
    expect(popovers().map((p) => p.getAttribute('aria-label'))).toEqual(['Select priority'])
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
})

describe('Properties table', () => {
  const render = () => container.replaceChildren(renderEntityPropertiesTable(ctx, task))
  const label = (key: string) => q(`[data-latm-prop-row="${key}"] .latm-props-label`)
  const value = (key: string) => q(`[data-latm-prop-row="${key}"] .latm-props-value`)

  // One per picker shell: status, date, base popover.
  it.each(['status', 'cprop:qa', 'cprop:browsers'])('%s: label then value dismisses, also after a re-render', async (key) => {
    render()
    await press(label(key))
    await press(value(key))
    expect(popovers()).toHaveLength(0)
    await press(label(key))
    render()
    await press(value(key))
    expect(popovers()).toHaveLength(0)
  })

  it('links keep their click while their row’s editor is open', async () => {
    render()
    await press(label('cprop:owners'))
    await press(q('[data-latm-prop-row="cprop:owners"] .latm-props-value button, [data-latm-prop-row="cprop:owners"] .latm-props-value a'))
    expect(ctx.openPage).toHaveBeenCalledTimes(1)
    expect(popovers()).toHaveLength(0)
    await press(label('cprop:owners'))
    expect(popovers()).toHaveLength(1)
  })
})

describe('task rows, group headers and the bulk bar', () => {
  const render = (selectedTasks?: Set<string>) =>
    renderGroupedList(container, ctx, {
      groupBy: 'project',
      tasks: ctx.store.getAllTasks(),
      projects: [project],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
      selectedTasks,
    })
  const control = (ticket: string, action: string) =>
    q(`[data-latm-task-ticket="${ticket}"] [data-latm-row-action="${action}"]`)

  it('a row dismisses after an edit re-rendered it; another task’s row opens its own picker', async () => {
    render()
    await press(control('T-1', 'labels'))
    ctx.store.upsertLocalEntity({ ...task, labels: ['ui'] })
    render()
    expect(popovers()).toHaveLength(1)
    await press(control('T-1', 'labels'))
    expect(popovers()).toHaveLength(0)
    await press(control('T-1', 'labels'))
    await press(control('T-2', 'labels'))
    expect(popovers()).toHaveLength(1)
    // Also when a re-render replaced both rows.
    render()
    await press(control('T-1', 'labels'))
    expect(popovers()).toHaveLength(1)
    await press(control('T-1', 'labels'))
    expect(popovers()).toHaveLength(0)
  })

  it('the project group header status toggles, also after a re-render', async () => {
    render()
    const status = () => q('.latm-group-header .latm-pill-status-btn')
    await expectToggles(status)
    await press(status())
    render()
    await press(status())
    expect(popovers()).toHaveLength(0)
  })

  it('a bulk action toggles, also after the bar re-rendered', async () => {
    const selected = new Set([task.lowerName, other.lowerName])
    render(selected)
    const action = (name: string) => q(`[data-latm-bulk-action="${name}"]`)
    await expectToggles(() => action('status'))
    await press(action('labels'))
    render(selected)
    await press(action('labels'))
    expect(popovers()).toHaveLength(0)
  })

  it('a picker opened from the actions menu does not block the menu or the row’s own trigger', async () => {
    render()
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
  it.each(['list', 'table', 'grid'] as const)('%s controls toggle, also after a re-render', async (projectViewMode) => {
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
    for (const property of ['status', 'priority', 'dates', 'labels']) {
      const control = () => q(`[data-latm-project-ticket="P-1"] [data-latm-picker="${property}"]`)
      await expectToggles(control)
      await press(control())
      renderTasksHub(container, ctx, state)
      expect(popovers()).toHaveLength(1)
      await press(control())
      expect(popovers()).toHaveLength(0)
    }
  })
})

describe('Create dialogs', () => {
  it('a New Project button field toggles', async () => {
    openCreateProjectModal(ctx)
    await expectToggles(() => q('[data-latm-field="status"]'))
  })

  it('a New Project chip field dismisses after an edit replaced its chips', async () => {
    openCreateProjectModal(ctx)
    const add = () => q('[data-latm-field="labels"] button:last-child')
    await press(add())
    await press(q('.latm-popover .latm-option-item'))
    expect(document.querySelectorAll('[data-latm-field="labels"] .latm-label-chip')).toHaveLength(1)
    await press(add())
    expect(popovers()).toHaveLength(0)
  })

  it('a Create Task row toggles, also after an edit re-rendered the table', async () => {
    openCreateTaskModal(ctx)
    const labels = () => q('.latm-modal [data-latm-prop-row="labels"] .latm-props-value')
    await expectToggles(labels)
    await press(labels())
    await press(q('.latm-popover .latm-option-item'))
    expect(popovers()).toHaveLength(1)
    await press(labels())
    expect(popovers()).toHaveLength(0)
  })
})

it('the inline pill status toggles, also after a re-render', async () => {
  const pillEl = document.createElement('span')
  pillEl.setAttribute('data-latm-mount', 'inline-pill')
  container.appendChild(pillEl)
  const render = () =>
    renderEntityPillContent(pillEl, {
      doc: document,
      entity: task,
      fallback: task,
      getSettings: () => ctx.store.settings,
      onUpdateStatus: vi.fn(),
      onOpenPage: vi.fn(),
    })
  const status = () => q('.latm-pill-status-btn', pillEl)
  render()
  await expectToggles(status)
  await press(status())
  render()
  await press(status())
  expect(popovers()).toHaveLength(0)
})
