// @vitest-environment jsdom
/**
 * T-21302: an open picker, popover or menu follows its trigger and stays in the window while the
 * window is resized or its content grows (`ui/popoverFollow.ts`). jsdom has no layout: elements get
 * the boxes given with `place`, popovers the size `popSize` at the position the code under test set.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultFilterState, createDefaultProjectFilterState } from '../model/query'
import type { TaskRecord } from '../model/types'
import type { UiContext } from '../ui/context'
import { openDatePicker } from '../ui/datePicker'
import { openEntityContextMenu } from '../ui/entityContextMenu'
import { renderEntityPropertiesTable } from '../ui/entityPropertiesTable'
import { renderGroupedList } from '../ui/groupedList'
import { openIconPicker } from '../ui/iconPicker'
import { createRowLabelsCompactButton } from '../ui/metaPill'
import { closeActiveModal } from '../ui/modals'
import { PageAutocompleteController } from '../ui/pageAutocomplete'
import { openLabelsPicker, openPriorityPicker } from '../ui/pickers'
import { closeAllPopovers } from '../ui/popoverManager'
import { toAnchorRect, type AnchorRect } from '../ui/popoverPosition'
import { openRenamePopover } from '../ui/renamePopover'
import { openStatusPopover } from '../ui/statusPopover'
import { renderTasksHub, type TasksHubState } from '../ui/tasksHub'
import { createMockStore, createMockUiContext, createTaskRecord } from './helpers/factories'
import { FakeResizeObserver } from './helpers/resizeObserver'

const POP = { width: 200, height: 150 }
const TRIGGER = { width: 60, height: 20 }

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
let boxes: Array<[matches: (el: Element) => boolean, box: DOMRect | null]>
let frames: Map<number, FrameRequestCallback>
let popSize: (pop: Element) => { width: number; height: number }

/** Gives the elements matching `target` a trigger-sized box at `left`, `top`; `null` hides them. */
const place = (target: Element | string, at: [left: number, top: number] | null) => {
  const matches = (el: Element) => (typeof target === 'string' ? el.matches(target) : el === target)
  boxes.unshift([matches, at && new DOMRect(at[0], at[1], TRIGGER.width, TRIGGER.height)])
}
const resize = (width: number, height: number) => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(width)
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(height)
  window.dispatchEvent(new Event('resize'))
}
/** Runs the callbacks requested so far, as one animation frame. */
const nextFrame = () => {
  const due = [...frames.values()]
  frames.clear()
  for (const fn of due) fn(0)
}
const popover = (selector = '.latm-popover') => {
  const all = document.querySelectorAll<HTMLElement>(selector)
  if (!all.length) throw new Error(`missing ${selector}`)
  return all[all.length - 1]
}
const at = (el = popover()) => [parseFloat(el.style.left), parseFloat(el.style.top)]
/** Where a popover goes when there is room under its trigger. */
const under = (left: number, top: number) => [left, top + TRIGGER.height + 4]

beforeEach(() => {
  boxes = []
  popSize = () => POP
  FakeResizeObserver.install()
  frames = new Map()
  let id = 0
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => {
    frames.set(++id, fn)
    return id
  })
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((handle) => void frames.delete(handle))
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (!this.isConnected) return new DOMRect()
    if (this.matches('.latm-popover, .latm-page-ac')) {
      const [left, top] = at(this as HTMLElement)
      const { width, height } = popSize(this)
      return new DOMRect(left, top, width, height)
    }
    return boxes.find(([matches]) => matches(this))?.[1] ?? new DOMRect()
  })
  resize(1000, 800)
})

afterEach(() => {
  closeAllPopovers()
  closeActiveModal()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const addTrigger = (left: number, top: number) => {
  const el = document.body.appendChild(document.createElement('button'))
  place(el, [left, top])
  return el
}
const openPriority = (anchor: AnchorRect) => openPriorityPicker(document, anchor, null, vi.fn())

const OPENERS: Array<[string, (anchor: AnchorRect) => () => void]> = [
  ['base popover', openPriority],
  [
    'status',
    (a) =>
      openStatusPopover(document, a, {
        entityType: 'task',
        statuses: createMockStore({}).settings.taskStatuses,
        currentStatus: 'TODO',
        onSelect: vi.fn(),
      }),
  ],
  [
    'date',
    (a) =>
      openDatePicker(document, a, {
        currentRaw: null,
        dateFormat: 'yyyy-MM-dd',
        startOfWeek: 0,
        onSelect: vi.fn(),
        onClear: vi.fn(),
      }),
  ],
  [
    'rename',
    (a) => openRenamePopover(document, a, { entityType: 'task', ticketId: 'T-1', currentTitle: 'A', onSave: vi.fn() }),
  ],
  ['icon', (a) => openIconPicker(document, a, { currentIcon: 'circle', currentColor: '#ff0000', onChange: vi.fn() })],
]

describe.each(OPENERS)('%s', (_name, open) => {
  it('follows its trigger, stays in the window, and stops once closed', () => {
    const trigger = addTrigger(700, 100)
    const close = open(toAnchorRect(trigger))
    const pop = popover()
    expect(at()).toEqual(under(700, 100))

    place(trigger, [400, 130])
    resize(700, 800)
    expect(at()).toEqual(under(400, 130))

    place(trigger, [280, 130])
    resize(350, 800)
    expect(at()[0] + POP.width).toBeLessThanOrEqual(350)
    expect(popover()).toBe(pop)

    close()
    expect(frames.size).toBe(0)
    const last = at(pop)
    place(trigger, [10, 10])
    resize(900, 800)
    expect(at(pop)).toEqual(last)
    expect(frames.size).toBe(0)
  })
})

describe('without a visible trigger', () => {
  it('a trigger left below the shrunk window keeps the popover inside it', () => {
    openPriority(toAnchorRect(addTrigger(100, 600)))
    resize(1000, 400)
    expect(at()[1]).toBeGreaterThanOrEqual(0)
    expect(at()[1] + POP.height).toBeLessThanOrEqual(400)
  })

  it.each([
    ['hidden', (el: HTMLElement) => place(el, null)],
    ['removed', (el: HTMLElement) => el.remove()],
  ])('a %s trigger leaves it in place, moved only as far as needed', (_name, lose) => {
    const trigger = addTrigger(500, 300)
    openPriority(toAnchorRect(trigger))
    lose(trigger)
    resize(900, 700)
    expect(at()).toEqual(under(500, 300))
    resize(600, 700)
    expect(at()).toEqual([600 - POP.width - 10, under(500, 300)[1]])
  })

  it('so does a menu opened at the pointer', () => {
    openPriority({ left: 500, top: 300, right: 500, bottom: 300 })
    resize(900, 700)
    expect(at()).toEqual([500, 304])
    resize(900, 400)
    expect(at()).toEqual([500, 400 - POP.height - 10])
  })
})

it('follows a trigger that moves after the resize event, when its row re-fits', () => {
  const trigger = addTrigger(700, 100)
  openPriority(toAnchorRect(trigger))
  resize(900, 800)
  nextFrame()
  // `ResizeObserver`s run here, after the frame's callbacks.
  place(trigger, [300, 100])
  nextFrame()
  expect(at()).toEqual(under(300, 100))
})

describe('a popover that changes size after it was placed', () => {
  it('the priority picker is placed with its rows, above a trigger near the bottom', () => {
    popSize = (pop) => ({ width: 200, height: 20 + 30 * pop.querySelectorAll('.latm-popover-item').length })
    openPriority(toAnchorRect(addTrigger(100, 700)))
    const { height } = popSize(popover())
    expect(height).toBeGreaterThan(100)
    expect(at()).toEqual([100, 700 - height - 4])
  })

  it.each(OPENERS)('%s: moves back into the window once it grows out of it, and not before', (_name, open) => {
    const close = open(toAnchorRect(addTrigger(780, 100)))
    expect(at()).toEqual(under(780, 100))
    popSize = () => ({ width: 205, height: 200 })
    FakeResizeObserver.fireAll()
    expect(at()).toEqual(under(780, 100))

    // e.g. a long label was added.
    popSize = () => ({ width: 290, height: 200 })
    FakeResizeObserver.fireAll()
    expect(at()).toEqual([1000 - 290 - 10, under(780, 100)[1]])

    close()
    expect(FakeResizeObserver.live()).toHaveLength(0)
  })

  it('stays where it is when the page scrolled its trigger away, moved only as far as needed', () => {
    const trigger = addTrigger(780, 400)
    openPriority(toAnchorRect(trigger))
    place(trigger, [780, -300])
    popSize = () => ({ width: 290, height: 150 })
    FakeResizeObserver.fireAll()
    expect(at()).toEqual([1000 - 290 - 10, under(780, 400)[1]])
  })

  it('grows from where a resize left it once its trigger is gone', () => {
    const trigger = addTrigger(700, 300)
    openPriority(toAnchorRect(trigger))
    trigger.remove()
    resize(600, 800)
    resize(1000, 800)
    const [left, top] = at()
    expect(left).toBeLessThan(700)
    popSize = () => ({ width: 200, height: 600 })
    FakeResizeObserver.fireAll()
    expect(at()).toEqual([left, 800 - 600 - 10])
    expect(top).toBeGreaterThan(at()[1])
  })

  it('without its trigger it moves only as far as needed', () => {
    openPriority({ left: 700, top: 500, right: 700, bottom: 500 })
    popSize = () => ({ width: 200, height: 320 })
    FakeResizeObserver.fireAll()
    expect(at()).toEqual([700, 800 - 320 - 10])
  })
})

it('keeps the typed text, focus and selection of a picker, and its edit menu at its button', async () => {
  const trigger = addTrigger(500, 100)
  const onChange = vi.fn()
  openLabelsPicker(document, toAnchorRect(trigger), {
    selectedLabels: ['bug'],
    availableLabels: ['bug', 'build'],
    labelColors: {},
    onChange,
    onLabelColorChange: vi.fn(),
  })
  await tick()
  const picker = popover()
  const input = picker.querySelector('input')!
  input.value = 'bu'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  place(trigger, [300, 100])
  resize(800, 800)
  expect(at(picker)).toEqual(under(300, 100))
  expect(input.value).toBe('bu')
  expect(document.activeElement).toBe(input)
  expect(picker.querySelector('[data-latm-labels-selected-row="bug"]')).not.toBeNull()

  const edit = '[data-latm-option-edit="bug"]'
  place(edit, [350, 200])
  picker.querySelector<HTMLElement>(edit)!.click()
  const menu = popover('[data-latm-mount="option-edit-menu"]')
  // Typing renders the picker's rows, and their edit buttons, again.
  input.dispatchEvent(new Event('input', { bubbles: true }))
  place(edit, [150, 200])
  resize(700, 800)
  expect(at(menu)).toEqual(under(150, 200))
  expect(onChange).not.toHaveBeenCalled()
})

it('page autocomplete follows its input, stays put while that is hidden, and stops once closed', async () => {
  const input = document.body.appendChild(document.createElement('input'))
  place(input, [500, 100])
  const ac = new PageAutocompleteController({
    doc: document,
    input,
    mode: 'whole-value',
    searchPages: async () => [{ name: 'Alice' }],
  })
  input.value = 'Al'
  await ac.refresh()
  const dropdown = popover('.latm-page-ac')
  place(input, [200, 150])
  resize(800, 800)
  expect(at(dropdown)).toEqual(under(200, 150))
  place(input, null)
  resize(780, 800)
  expect(at(dropdown)).toEqual(under(200, 150))
  ac.destroy()
  expect(frames.size).toBe(0)
})

describe('triggers rendered again while their popover is open', () => {
  let ctx: UiContext
  let task: TaskRecord
  let container: HTMLElement

  beforeEach(() => {
    task = createTaskRecord({ numericId: 1, title: 'Alpha', labels: ['ui', 'bug', 'ios'] })
    const other = createTaskRecord({ numericId: 2, title: 'Beta', labels: ['ui'] })
    ctx = createMockUiContext({ store: createMockStore({ tasks: [task, other] }) })
    container = document.body.appendChild(document.createElement('div'))
    container.setAttribute('data-latm-mount', 'test')
  })

  const renderRows = () =>
    renderGroupedList(container, ctx, {
      groupBy: 'status',
      tasks: ctx.store.getAllTasks(),
      projects: [],
      showCompleted: true,
      collapsedGroups: new Set(),
      expandedSubtasks: new Set(),
      viewMode: 'list',
    })
  const rowLabels = (ticket: string) => `[data-latm-task-ticket="${ticket}"] [data-latm-row-action="labels"]`

  it('a task row: the same task’s control, not another row’s', () => {
    renderRows()
    place(rowLabels('T-1'), [500, 100])
    place(rowLabels('T-2'), [500, 140])
    container.querySelector<HTMLElement>(rowLabels('T-1'))!.click()
    container.replaceChildren()
    renderRows()
    place(rowLabels('T-1'), [300, 200])
    resize(800, 800)
    expect(at()).toEqual(under(300, 200))
  })

  it('a task row showing another form of the control once narrower', () => {
    renderRows()
    const wide = container.querySelector<HTMLElement>(rowLabels('T-1'))!
    // What `rowPropsFit.ts` adds on the first narrow fit, which needs a real layout.
    const narrow = createRowLabelsCompactButton(document, task.labels)
    narrow.setAttribute('data-latm-row-action', 'labels')
    wide.after(narrow)
    place(rowLabels('T-1'), [500, 100])
    wide.click()
    place(rowLabels('T-1'), null)
    place(narrow, [350, 100])
    resize(600, 800)
    expect(at()).toEqual(under(350, 100))
  })

  it('a Properties table row: its value cell', () => {
    const cell = '[data-latm-prop-row="labels"] .latm-props-value'
    const render = () => container.replaceChildren(renderEntityPropertiesTable(ctx, task))
    render()
    place('[data-latm-prop-row="labels"]', [10, 100])
    place(cell, [200, 100])
    container.querySelector<HTMLElement>(cell)!.click()
    render()
    place(cell, [150, 300])
    resize(800, 800)
    expect(at()).toEqual(under(150, 300))
  })

  it('the actions menu follows its handle', () => {
    renderRows()
    const handle = container.querySelector<HTMLElement>('[data-latm-task-ticket="T-1"] .latm-drag-handle')!
    place(handle, [400, 100])
    openEntityContextMenu(ctx, task, handle)
    place(handle, [100, 100])
    resize(700, 800)
    expect(at()).toEqual(under(100, 100))
  })

  it('a picker opened from the actions menu: the new handle', () => {
    renderRows()
    const handle = '[data-latm-task-ticket="T-1"] .latm-drag-handle'
    place(handle, [500, 100])
    openEntityContextMenu(ctx, task, container.querySelector<HTMLElement>(handle)!)
    document.querySelector<HTMLElement>('[data-latm-menu-item="edit-properties"]')!.click()
    document.querySelector<HTMLElement>('[data-latm-menu-item="labels"]')!.click()
    expect(popover().querySelector('input')).not.toBeNull()
    container.replaceChildren()
    renderRows()
    place(handle, [300, 200])
    resize(800, 800)
    expect(at()).toEqual(under(300, 200))
  })

  it.each(['filter', 'display'])('the Hub %s popover: the new button', (kind) => {
    const state: TasksHubState = {
      activePane: 'tasks',
      preset: 'all',
      projectPreset: 'all',
      projectViewMode: 'list',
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
    const button = `[data-latm-open-${kind}="true"]`
    renderTasksHub(container, ctx, state)
    place(button, [700, 50])
    container.querySelector<HTMLElement>(button)!.click()
    const pop = popover()
    renderTasksHub(container, ctx, state)
    place(button, [450, 80])
    resize(750, 800)
    expect(popover()).toBe(pop)
    expect(at()).toEqual(under(450, 80))
  })
})
